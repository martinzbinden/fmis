// Tiere dieser Instanz für Herdengruppen und Standorte (core/frontend/src/
// animals.ts, Wiesenjournal → Herden): aktive Tiere mit Laktationszahl und
// Trocken-Status; Trockenstellen beim Zügeln aus einer gemolkenen Gruppe.

import { AUTO_LIST_ID, autoListName, loadAutoList } from './breedingChoice'
import type { AnimalProvider, AnimalRef, ReaderFacts } from '@fmis/core/animals'
import { getCurrentUserEmail } from '@fmis/core/auth'
import { shortEarTag } from '@fmis/core/earTag'
import { getDb } from '../db/pglite'
import { getDairySyncClient } from '../db/sync'
import { upsertRow } from '../db/write'
import { inTransaction } from '../db/transaction'
import { isDrySql } from './dryOff'
import { isoDate, localTodayIso, num } from './format'
import { loadHerdContext } from './herdContext'
import { companionsByDam, loadLambs, loadNursingDams, sucklingLambsByDam, type Lamb } from './lambs'
import { captureActions } from './captureEntries'
import { speciesOf } from './species'
import { animalSearchLinks } from './search'

export function createDairyAnimalProvider(moduleKey: string, title: string): AnimalProvider {
  const species = speciesOf(moduleKey) === 'sheep' ? 'schafe' : 'rinder'
  // Jungtierliste für die Erfassungen je Tier (Suche): kurz zwischenspeichern, die Suche fragt bei jedem Tastendruck
  let lambCache: { at: number; list: Promise<Lamb[]> } | null = null
  const lambs = () => {
    if (!lambCache || Date.now() - lambCache.at > 30_000) lambCache = { at: Date.now(), list: getDb(moduleKey).then((pg) => loadLambs(pg, localTodayIso())) }
    return lambCache.list.catch(() => [] as Lamb[])
  }
  const provider: AnimalProvider = {
    title,
    species,
    async listAnimals(): Promise<AnimalRef[]> {
      const pg = await getDb(moduleKey)
      const { rows } = await pg.query<Record<string, unknown>>(
        `select a.id, a.ear_tag, a.lauf_nr, a.name, a.sex, a.birth_date,
           greatest(
             coalesce((select max(l.lactation_number) from lactations l where l.animal_id = a.id and l.deleted_at is null), 0),
             coalesce((select count(*) from births b where b.dam_id = a.id and b.deleted_at is null), 0)
           ) as parity,
           ${isDrySql('a')} as dry
         from animals a where a.deleted_at is null and a.status = 'aktiv'
         order by a.lauf_nr nulls last, a.ear_tag`,
      )
      return rows.map((r) => {
        const ear = String(r.ear_tag)
        const lauf = (r.lauf_nr as string | null) ?? null
        return {
          moduleKey,
          id: String(r.id),
          ear_tag: ear,
          lauf_nr: lauf,
          name: (r.name as string | null) ?? null,
          label: [lauf, shortEarTag(ear)].filter(Boolean).join(' · '),
          sex: (r.sex as AnimalRef['sex']) ?? null,
          birth_date: isoDate(r.birth_date),
          species,
          parity: num(r.parity),
          dry: Boolean(r.dry),
        }
      })
    },
    // Gruppenwechsel (Modul Tiere): saugende Lämmer/Kälber mit Ohrmarke ziehen mit der Mutter mit — gleiche
    // Auswertung wie Lämmerliste und Dashboard (lib/lambs.ts: nicht abgesetzt, nicht am Eimer, Stand `date`);
    // nur aktive Tiere (listAnimals). Jungtiere ohne Ohrmarke sind dort Anzahlen und bleiben unberührt.
    // Vorerst nur Schafe: Kälber werden meist gleich nach der Geburt getrennt, ohne Eimer-Eintrag gälten sie
    // sonst bis 120 Tage als saugend und kämen mit der Kuh in die Melkgruppe.
    async companionsOf(animalIds, date) {
      if (species !== 'schafe') return new Map()
      const pg = await getDb(moduleKey)
      const [lambs, refs] = await Promise.all([loadLambs(pg, date), provider.listAnimals()])
      return companionsByDam(animalIds, sucklingLambsByDam(lambs), refs)
    },
    // Absetzen beim Zügeln vorschlagen (Modul Tiere, lib/weaning.ts); Eimer-Lämmer zählen mit, sie sind nicht abgesetzt
    async nursingOf(animalIds, date) {
      const ids = new Set(animalIds)
      const out = new Map<string, string>()
      for (const l of await loadLambs(await getDb(moduleKey), date)) if (l.nursing && l.animalId && l.damId && ids.has(l.animalId)) out.set(l.animalId, l.damId)
      return out
    },
    async wean(animalIds, date, group) {
      const pg = await getDb(moduleKey)
      const ids = new Set(animalIds)
      const list = (await loadLambs(pg, date)).filter((l) => l.nursing && l.animalId && ids.has(l.animalId))
      await inTransaction(pg, async (tx) => {
        for (const l of list) {
          await upsertRow(tx, 'weanings', {
            id: crypto.randomUUID(),
            offspring_id: l.offspringId,
            animal_id: l.animalId,
            wean_date: date,
            herd_group: group,
            notes: null,
            reason: 'abgesetzt',
            created_by: getCurrentUserEmail(),
          })
        }
      })
      void getDairySyncClient(moduleKey).syncNow()
    },
    searchLinks: (a) => animalSearchLinks(moduleKey, a.id),
    captureLinks: async (a) => captureActions(moduleKey, a, species === 'schafe', await lambs()),
    async listWatchlists() {
      const pg = await getDb(moduleKey)
      const { rows } = await pg.query<{ id: string; name: string; animal_ids: string[] | null }>(
        `select l.id, l.name,
           array_agg(e.animal_id::text order by e.added_at) filter (where e.id is not null) as animal_ids
         from watchlists l
         left join watchlist_entries e on e.list_id = l.id and e.deleted_at is null and e.done_at is null
         where l.deleted_at is null and l.archived_at is null
         group by l.id, l.name order by l.name`,
      )
      const lists = rows.map((r) => ({ id: String(r.id), name: r.name, animalIds: r.animal_ids ?? [] }))
      // automatisch nachgeführt: zur Zucht gewählte Jungtiere (lib/breedingChoice.ts)
      const auto = await loadAutoList(pg, localTodayIso())
      return auto.length ? [{ id: AUTO_LIST_ID, name: `${autoListName(speciesOf(moduleKey))} (automatisch)`, animalIds: auto.map((a) => a.id) }, ...lists] : lists
    },
    async readerFacts() {
      // gleiche Auswertung wie Tierdetail und Ausmerzliste: letzte Geburt, Untersuchung seit dieser Geburt
      const pg = await getDb(moduleKey)
      const today = localTodayIso()
      const [context, nursing] = await Promise.all([loadHerdContext(pg, speciesOf(moduleKey), today), loadNursingDams(pg, today)])
      const out = new Map<string, ReaderFacts>()
      for (const [id, c] of context) {
        out.set(id, {
          lastBirth: c.fertility.last_birth,
          pregnancy: c.pregnancy ? { date: c.pregnancy.date, result: c.pregnancy.result } : null,
          lastService: c.fertility.services_since_birth > 0 ? (c.fertility.last_service?.service_date ?? null) : null,
          nursing: nursing.get(id) ?? 0,
          idxPerformance: c.performance?.idx_performance ?? null,
          performanceRel: c.performance?.performance_rel_stage ?? c.performance?.performance_rel ?? null,
        })
      }
      return out
    },
    async addJournal(animalIds, e) {
      const pg = await getDb(moduleKey)
      await inTransaction(pg, async (tx) => {
        for (const id of animalIds) {
          await upsertRow(tx, 'animal_journal', {
            id: crypto.randomUUID(),
            animal_id: id,
            entry_date: e.date,
            source: 'manual',
            text: e.text,
            // Arbeit aus dem Arbeitsplan (Modul Betrieb): deren Fotos zeigt die Tierseite beim Eintrag
            ref_id: e.refId ?? null,
            category: e.category,
            medication: e.medication ?? null,
            dose: e.dose ?? null,
            administered_by: e.administered_by ?? null,
          })
        }
      })
      void getDairySyncClient(moduleKey).syncNow()
    },
    async dryOff(animalIds, date, note) {
      const pg = await getDb(moduleKey)
      await inTransaction(pg, async (tx) => {
        for (const id of animalIds) {
          await upsertRow(tx, 'animal_journal', {
            id: crypto.randomUUID(),
            animal_id: id,
            entry_date: date,
            source: 'manual',
            text: note,
            ref_id: null,
            category: 'trocken',
          })
        }
      })
      void getDairySyncClient(moduleKey).syncNow()
    },
  }
  return provider
}

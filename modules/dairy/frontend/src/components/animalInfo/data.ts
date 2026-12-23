// Daten der Tier-Info (pages/AnimalInfo.tsx)

import type { PGlite } from '@electric-sql/pglite'
import { animalLink, animalProvider } from '@fmis/core/animals'
import { animalKey, shortEarTag } from '@fmis/core/earTag'
import { loadAnimalEvents } from '../../lib/animalWarnings'
import { clawStatusByAnimal, loadClawExams } from '../../lib/clawHealth'
import { loadCullingMarks } from '../../lib/cullingMarks'
import { isoDate, localTodayIso, num } from '../../lib/format'
import { bucketByDam, nursingByDam } from '../../lib/lambs'
import { rankLambs, type SelectionSettings } from '../../lib/lambSelection'
import { loadLambSelection, recommendationsFor } from '../../lib/lambSelectionData'
import { loadMilkFeedData } from '../../lib/milkFeed'
import type { DamYoung } from '../../lib/provisional'
import { herdByKeyOf, provisionalNumbers, type RelBirth } from '../../lib/relatives'
import { loadWeights } from '../../lib/weights'
import type { AnimalJournalEntry } from '../../types'
import { loadPedigreeData } from '../PedigreeTree'

/** Alles für die Tier-Info in einem Durchgang; je Tier rechnet danach nur noch lib/animalSummary.ts. */
export async function loadInfo(pg: PGlite, species: 'cattle' | 'sheep', selection: SelectionSettings) {
  const today = localTodayIso()
  const sel = await loadLambSelection(pg, species, today)
  const [pedigree, events, journal, claws, young, mast, milk, weights, marks] = await Promise.all([
    loadPedigreeData(pg, sel.context, species),
    loadAnimalEvents(pg),
    pg.query<AnimalJournalEntry>(
      "select * from animal_journal where deleted_at is null and (category in ('krankheit', 'behandlung') or withdrawal_milk_days is not null or withdrawal_meat_days is not null) order by entry_date desc",
    ),
    loadClawExams(pg),
    // alle Jungtiere aus Geburten: provisorische Nummer der noch nicht markierten (Nummer im Wurf zählt alle)
    pg.query<Record<string, unknown>>(
      `select o.id, o.birth_id, o.import_key, o.sex, o.stillborn, o.died_24h, o.died_on, o.ear_tag, b.dam_id
       from birth_offspring o join births b on b.id = o.birth_id where o.deleted_at is null and b.deleted_at is null`,
    ),
    loadMast(species),
    loadMilkFeedData(pg, today),
    loadWeights(pg, today),
    loadCullingMarks(pg),
  ])
  const lambs = rankLambs({
    candidates: sel.candidates,
    dams: sel.dams,
    sireValues: sel.sireValues,
    inbreeding: (dam, sire) => sel.inbreeding.offspring(dam, sire),
    decisions: new Map([...sel.decisions].map(([k, d]) => [k, d.purpose])),
    settings: selection,
    today,
  })
  const journalByAnimal = new Map<string, AnimalJournalEntry[]>()
  for (const j of journal.rows) {
    const e = {
      ...j,
      entry_date: isoDate(j.entry_date)!,
      last_date: isoDate(j.last_date),
      release_milk_date: isoDate(j.release_milk_date),
      release_meat_date: isoDate(j.release_meat_date),
      withdrawal_milk_days: num(j.withdrawal_milk_days),
      withdrawal_meat_days: num(j.withdrawal_meat_days),
      withdrawal_factor: num(j.withdrawal_factor),
    }
    if (!e.animal_id) continue
    journalByAnimal.set(e.animal_id, [...(journalByAnimal.get(e.animal_id) ?? []), e])
  }
  const youngRows: (DamYoung & { dam_id: string })[] = young.rows.map((o) => ({
    id: String(o.id),
    birth_id: String(o.birth_id),
    dam_id: String(o.dam_id),
    import_key: o.import_key == null ? null : String(o.import_key),
    sex: (o.sex as 'w' | 'm' | null) ?? null,
    stillborn: Boolean(o.stillborn),
    died_24h: Boolean(o.died_24h),
    died_on: isoDate(o.died_on),
    ear_tag: o.ear_tag == null ? null : String(o.ear_tag),
  }))
  // Geburten aller Mütter (für Nachkommen eines Vaters und Wurfgeschwister)
  const births: RelBirth[] = [...sel.context.values()].flatMap((c) => c.births.map((b) => ({ ...b, dam_id: c.animal.id })))
  return {
    today,
    births,
    herdByKey: herdByKeyOf([...sel.context.values()].map((c) => c.animal)),
    provNr: provisionalNumbers(youngRows, (damId) => {
      const d = sel.context.get(damId)?.animal
      return d ? (d.lauf_nr ?? shortEarTag(d.ear_tag)) : null
    }),
    mast,
    context: sel.context,
    animals: [...sel.context.values()].map((c) => c.animal),
    lambByAnimal: new Map(lambs.filter((l) => l.animal_id).map((l) => [l.animal_id!, l])),
    sel,
    recommendations: recommendationsFor(lambs, sel, selection, species),
    pedigree,
    events,
    journalByAnimal,
    claws: clawStatusByAnimal(claws, species, today),
    milk,
    nursing: nursingByDam(milk.lambs),
    bucket: bucketByDam(milk.lambs),
    lambEntry: new Map(milk.lambs.filter((l) => l.animalId).map((l) => [l.animalId!, l])),
    weights,
    marks,
  }
}

/** Masttiere im Mastplaner (nur Schafe, nur wenn das Modul aktiv ist): Schlüssel → Ziel ihrer Tierseite. */
async function loadMast(species: 'cattle' | 'sheep'): Promise<Map<string, string>> {
  const p = species === 'sheep' ? animalProvider('livestock') : undefined
  if (!p) return new Map()
  const list = await p.listAnimals().catch(() => [])
  const out = new Map<string, string>()
  for (const a of list) {
    const k = animalKey(a.ear_tag)
    const to = animalLink(a)
    if (k && to) out.set(k, to)
  }
  return out
}

export type InfoData = Awaited<ReturnType<typeof loadInfo>>

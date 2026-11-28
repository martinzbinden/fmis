// Nachkommen (oder eine ganze Geburt) nach einem Eingabefehler entfernen (components/BirthEdit.tsx).
// Nur Soft-Delete. Mit entfernt wird, was die Erfassung angelegt hat (lib/recordBirth.ts, lib/earTagPending.ts):
// das Tier im Bestand (addOffspringAnimal), sein Stammbaum-Eintrag und die Vorauswahl (lamb_selection).
// Hängt am Nachkommen oder am Tier schon etwas anderes (Gewicht, Journal, Absetzen, TVD-Meldung …), wird nichts
// entfernt: dann gilt der Abgang auf der Tierseite, oder die Einträge müssen zuerst weg.
// Stammbaum von Mutter und Vater bleibt: er beschreibt echte Tiere und lässt sich der Geburt nicht zuordnen.

import type { PGlite } from '@electric-sql/pglite'
import { animalKey } from '@fmis/core/earTag'
import { softDeleteRow } from '../db/write'
import type { SyncTable } from '../db/tables'
import { fmtDate, isoDate } from './format'

/** Tabellen mit Bezug auf ein Tier (animals.id); ein Eintrag verhindert das Entfernen. */
export const ANIMAL_REFS: [SyncTable, string, string][] = [
  ['milk_tests', 'animal_id', 'Milchproben'],
  ['lactations', 'animal_id', 'Laktationen'],
  ['milking_slots', 'animal_id', 'Milchwägungen'],
  ['animal_journal', 'animal_id', 'Journal-Einträge'],
  ['journal_photos', 'animal_id', 'Fotos'],
  ['matings', 'animal_id', 'Belegungen'],
  ['births', 'dam_id', 'eigene Geburten'],
  ['breeding_values', 'animal_id', 'Zuchtwerte'],
  ['pregnancy_checks', 'animal_id', 'Trächtigkeitsbefunde'],
  ['watchlist_entries', 'animal_id', 'Merklisten'],
  ['claw_exams', 'animal_id', 'Klauenpflege'],
  ['claw_findings', 'animal_id', 'Klauenbefunde'],
  ['reminders', 'animal_id', 'Pendenzen'],
  ['weanings', 'animal_id', 'Absetzen'],
  ['animal_weights', 'animal_id', 'Gewichte'],
  ['stall_decisions', 'animal_id', 'Stall-Entscheide'],
  ['culling_marks', 'animal_id', 'Ausmerz-Markierungen'],
  ['carcass_estimates', 'animal_id', 'Schlachtwert-Schätzungen'],
]

/** Tabellen mit Bezug auf den Nachkommen selbst (vor der Ohrmarke erfasst, schema/0027–0029). */
export const OFFSPRING_REFS: [SyncTable, string, string][] = [
  ['animal_journal', 'offspring_id', 'Journal-Einträge'],
  ['animal_weights', 'offspring_id', 'Gewichte'],
  ['weanings', 'offspring_id', 'Absetzen'],
  ['stall_decisions', 'offspring_id', 'Stall-Entscheide'],
]

/** Tabellen mit Zuchtdaten aus Importen (Schlüssel = Ohrmarke). */
const KEY_REFS: [SyncTable, string][] = [
  ['pedigree_breeding_values', 'Zuchtwerte (Import)'],
  ['pedigree_info', 'Abstammungsangaben (Import)'],
  ['conformation_scores', 'Exterieur (Import)'],
  ['pedigree_performance', 'Leistungen (Import)'],
]

export interface OffspringRemoval {
  offspringId: string
  ear_tag: string | null
  sex: 'w' | 'm' | null
  /** tot geboren / verendet; sonst null */
  death: string | null
  /** das mit entfernte Tier im Bestand (nur, wenn es zu dieser Geburt gehört und an keiner anderen hängt) */
  animal: { id: string; ear_tag: string } | null
  /** Gründe, warum es nicht geht (leer = es geht) */
  blockers: string[]
  /** Hinweis, was zuerst zu tun ist (nur mit blockers) */
  todo: string | null
  /** was beim Entfernen weich gelöscht wird, in dieser Reihenfolge */
  deletes: { table: SyncTable; id: string }[]
}

export interface BirthRemoval {
  birthId: string
  manual: boolean
  offspring: OffspringRemoval[]
  /** Gründe über alle Nachkommen, mit Ohrmarke/Nummer davor; dazu «aus dem Herdebuch-Import» */
  blockers: string[]
  deletes: { table: SyncTable; id: string }[]
}

/** Zählt die Bezüge je Bezeichnung (eine Zeile mit animal_id und offspring_id zählt einmal). */
export function summarizeRefs(found: { label: string; id: string }[]): string[] {
  const byLabel = new Map<string, Set<string>>()
  for (const f of found) byLabel.set(f.label, (byLabel.get(f.label) ?? new Set()).add(f.id))
  return [...byLabel].map(([label, ids]) => `${label} (${ids.size})`)
}

/** Hat das Tier Spuren über die Erfassung hinaus (Abgang, Name, Laufnummer, Notiz)? */
export function animalEdits(a: { status: unknown; exit_date: unknown; name: unknown; lauf_nr: unknown; notes: unknown }): string[] {
  const out: string[] = []
  if (a.status !== 'aktiv' || a.exit_date) out.push('Abgang erfasst')
  if (a.name || a.lauf_nr || a.notes) out.push('Name, Laufnummer oder Notiz auf der Tierseite')
  return out
}

/** Prüft einen Nachkommen und plant, was beim Entfernen weich gelöscht wird. Liest nur. */
export async function planOffspringRemoval(pg: PGlite, offspringId: string): Promise<OffspringRemoval> {
  const { rows: offRows } = await pg.query<Record<string, unknown>>(
    `select o.*, b.birth_date, b.dam_id, a.ear_tag as dam_ear_tag
     from birth_offspring o join births b on b.id = o.birth_id left join animals a on a.id = b.dam_id
     where o.id = $1 and o.deleted_at is null`,
    [offspringId],
  )
  const o = offRows[0]
  if (!o) throw new Error('Nachkomme nicht gefunden (schon entfernt?).')
  const earTag = (o.ear_tag as string | null) ?? null
  const key = (o.animal_key as string | null) ?? animalKey(earTag)
  const birthDate = isoDate(o.birth_date)
  const death = o.stillborn ? 'tot geboren' : o.died_24h ? 'verendet < 24 h' : o.died_on ? `verendet ${fmtDate(isoDate(o.died_on))}` : null
  const blockers: string[] = []
  const found: { label: string; id: string }[] = []
  const deletes: { table: SyncTable; id: string }[] = []

  if (o.tvd_reported_on) blockers.push(`an die TVD gemeldet (abgehakt am ${fmtDate(isoDate(o.tvd_reported_on))})`)

  for (const [table, col, label] of OFFSPRING_REFS) {
    const { rows } = await pg.query<{ id: string }>(`select id from "${table}" where ${col} = $1 and deleted_at is null`, [offspringId])
    for (const r of rows) found.push({ label, id: String(r.id) })
  }

  // Tier im Bestand: gleiche Ohrmarke und gleiches Geburtsdatum (so legt es addOffspringAnimal an)
  let animal: OffspringRemoval['animal'] = null
  let pedigreeId: string | null = null
  if (key) {
    const [animals, siblings] = await Promise.all([
      pg.query<Record<string, unknown>>('select * from animals where deleted_at is null'),
      pg.query<{ id: string; ear_tag: string | null; animal_key: string | null }>(
        'select id, ear_tag, animal_key from birth_offspring where deleted_at is null and id <> $1 and ear_tag is not null',
        [offspringId],
      ),
    ])
    const shared = siblings.rows.some((s) => (s.animal_key ?? animalKey(s.ear_tag)) === key)
    const a = animals.rows.find((x) => animalKey(x.ear_tag as string | null) === key && isoDate(x.birth_date) === birthDate)
    if (a && !shared) {
      const id = String(a.id)
      animal = { id, ear_tag: String(a.ear_tag) }
      blockers.push(...animalEdits(a as never))
      for (const [table, col, label] of ANIMAL_REFS) {
        const { rows } = await pg.query<{ id: string }>(`select id from "${table}" where ${col} = $1 and deleted_at is null`, [id])
        for (const r of rows) found.push({ label, id: String(r.id) })
      }
      const like = `%${id}%`
      const [docs, yogurt] = await Promise.all([
        pg.query<{ id: string }>('select id from movement_docs where animals like $1 and deleted_at is null', [like]),
        pg.query<{ id: string }>('select id from yogurt_batches where cows like $1 and deleted_at is null', [like]),
      ])
      for (const r of docs.rows) found.push({ label: 'Begleitdokumente', id: String(r.id) })
      for (const r of yogurt.rows) found.push({ label: 'Joghurt-Milch', id: String(r.id) })
      deletes.push({ table: 'animals', id })
    }
    // als Elterntier eingetragen (Stammbaum, Geburten, Belegungen)
    const [parent, sireOf, matedBy] = await Promise.all([
      pg.query<{ id: string }>('select id from pedigree where deleted_at is null and (sire_key = $1 or dam_key = $1)', [key]),
      pg.query<{ id: string }>('select id from births where deleted_at is null and sire_key = $1', [key]),
      pg.query<{ id: string }>('select id from matings where deleted_at is null and sire_key = $1', [key]),
    ])
    for (const r of parent.rows) found.push({ label: 'als Elterntier im Stammbaum', id: String(r.id) })
    for (const r of sireOf.rows) found.push({ label: 'als Vater einer Geburt', id: String(r.id) })
    for (const r of matedBy.rows) found.push({ label: 'als Vater einer Belegung', id: String(r.id) })
    for (const [table, label] of KEY_REFS) {
      const { rows } = await pg.query<{ id: string }>(`select id from "${table}" where animal_key = $1 and deleted_at is null`, [key])
      for (const r of rows) found.push({ label, id: String(r.id) })
    }
    // eigener Stammbaum-Eintrag: nur der von Hand angelegte dieser Geburt (Mutter und Datum stimmen), nicht geteilt
    if (!shared) {
      const damKey = animalKey(o.dam_ear_tag as string | null)
      const { rows: ped } = await pg.query<Record<string, unknown>>('select * from pedigree where animal_key = $1 and deleted_at is null', [key])
      const p = ped[0]
      if (p && p.source === 'manual' && (p.dam_key ?? null) === damKey && (isoDate(p.birth_date) ?? birthDate) === birthDate) pedigreeId = String(p.id)
    }
  }
  blockers.push(...summarizeRefs(found))

  // Vorauswahl nach der Geburt (lib/birthFollowUp.ts): gehört zum Nachkommen, geht mit
  const { rows: sel } = animal
    ? await pg.query<{ id: string }>('select id from lamb_selection where deleted_at is null and (offspring_id = $1 or animal_key = $2)', [offspringId, key])
    : await pg.query<{ id: string }>('select id from lamb_selection where deleted_at is null and offspring_id = $1', [offspringId])
  for (const r of sel) deletes.push({ table: 'lamb_selection', id: String(r.id) })
  if (pedigreeId) deletes.push({ table: 'pedigree', id: pedigreeId })
  deletes.push({ table: 'birth_offspring', id: offspringId })

  const todo =
    blockers.length === 0
      ? null
      : animal || o.tvd_reported_on
        ? 'Ist es ein echtes Tier, den Abgang auf der Tierseite erfassen (bzw. die TVD-Meldung korrigieren). War es ein Eingabefehler, zuerst diese Einträge entfernen.'
        : 'Zuerst diese Einträge entfernen.'
  return {
    offspringId,
    ear_tag: earTag,
    sex: (o.sex as 'w' | 'm' | null) ?? null,
    death,
    animal,
    blockers,
    todo,
    deletes,
  }
}

/** Plant das Entfernen einer ganzen Geburt: alle Nachkommen wie oben, dazu die Geburt selbst. Liest nur.
 * Nur bei selbst erfassten Geburten: eine Import-Geburt ist im Herdebuch zu korrigieren (gelöscht bliebe sie auch
 * nach einer Korrektur dort weg, lib/importAdis.ts belebt gelöschte Zeilen nicht wieder). */
export async function planBirthRemoval(pg: PGlite, birthId: string): Promise<BirthRemoval> {
  const [{ rows: b }, { rows: off }] = await Promise.all([
    pg.query<{ source: string }>('select source from births where id = $1 and deleted_at is null', [birthId]),
    pg.query<{ id: string }>('select id from birth_offspring where birth_id = $1 and deleted_at is null order by import_key', [birthId]),
  ])
  if (!b[0]) throw new Error('Geburt nicht gefunden (schon entfernt?).')
  const manual = b[0].source === 'manual'
  const offspring: OffspringRemoval[] = []
  for (const o of off) offspring.push(await planOffspringRemoval(pg, o.id))
  const blockers: string[] = manual ? [] : ['aus dem Herdebuch-Import: dort korrigieren']
  for (const [i, o] of offspring.entries()) {
    const who = o.ear_tag ? o.ear_tag : `Nr. ${i + 1}`
    for (const x of o.blockers) blockers.push(`${who}: ${x}`)
  }
  return { birthId, manual, offspring, blockers, deletes: [...offspring.flatMap((o) => o.deletes), { table: 'births', id: birthId }] }
}

async function apply(pg: PGlite, deletes: { table: SyncTable; id: string }[]) {
  for (const d of deletes) await softDeleteRow(pg, d.table, d.id)
}

/** Entfernt einen Nachkommen (Soft-Delete). Prüft im selben Zug nochmals; `extraBlockers` z.B. Tiergruppen aus
 * einem anderen Modul. In einer Transaktion aufrufen (inTransaction), damit es ganz oder gar nicht geschieht. */
export async function removeOffspring(pg: PGlite, offspringId: string, extraBlockers: string[] = []): Promise<OffspringRemoval> {
  const plan = await planOffspringRemoval(pg, offspringId)
  const blockers = [...plan.blockers, ...extraBlockers]
  if (blockers.length) throw new Error(`Nicht entfernt: ${blockers.join(', ')}.`)
  const { rows } = await pg.query<{ n: number }>(
    'select count(*)::int as n from birth_offspring o join birth_offspring x on x.birth_id = o.birth_id where o.id = $1 and x.deleted_at is null',
    [offspringId],
  )
  if ((rows[0]?.n ?? 0) <= 1) throw new Error('Der letzte Nachkomme bleibt; sonst die ganze Geburt entfernen.')
  await apply(pg, plan.deletes)
  return plan
}

/** Entfernt eine ganze Geburt mit allen Nachkommen (Soft-Delete). In einer Transaktion aufrufen. */
export async function removeBirth(pg: PGlite, birthId: string, extraBlockers: string[] = []): Promise<BirthRemoval> {
  const plan = await planBirthRemoval(pg, birthId)
  const blockers = [...plan.blockers, ...extraBlockers]
  if (blockers.length) throw new Error(`Nicht entfernt: ${blockers.join(', ')}.`)
  await apply(pg, plan.deletes)
  return plan
}

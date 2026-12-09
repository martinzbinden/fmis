// Ohrmarken nachtragen (pages/EarTagPending.tsx): lebende Nachkommen, die bei der
// Geburtserfassung noch keine Ohrmarke hatten (schema/0018).

import { litterIndexOf } from './lambs'
import type { PGlite } from '@electric-sql/pglite'
import { animalKey, earTagProblem } from '@fmis/core/earTag'
import { softDeleteRow, upsertRow } from '../db/write'
import { notSupersededSql } from './journal'
import { fmtDate, isoDate, num } from './format'
import { addOffspringAnimal, compactEarTag, pedigreeEnsurer } from './recordBirth'
import type { Preselection } from './lambRecommendation'
import type { Animal } from '../types'

export interface PendingOffspring {
  id: string
  birth_id: string
  birth_date: string
  birth_import_key: string | null
  dam_id: string
  sire_key: string | null
  sex: 'w' | 'm' | null
  /** Wurfgrösse (inkl. tote), davon tot, und Ohrmarken der schon markierten Geschwister */
  litter: number
  dead: number
  siblings: string[]
  /** der ganze Wurf (inkl. dieses Tiers) für die Querverweise */
  members: LitterMember[]
  /** Nummer im Wurf (1 …), gleich wie lib/lambs.ts: ergibt die provisorische Nummer «Mutter-Nummer» */
  litterIndex: number
}

export interface LitterMember {
  id: string
  ear_tag: string | null
  sex: 'w' | 'm' | null
  /** Verbleib, falls tot (sonst null) */
  death: string | null
  /** lebend, noch ohne Ohrmarke (hat eine eigene Karte) */
  pending: boolean
}

function memberOf(o: Record<string, unknown>): LitterMember {
  const death = o.stillborn ? 'tot geboren' : o.died_24h ? 'verendet < 24 h' : o.died_on ? `verendet ${fmtDate(isoDate(o.died_on))}` : null
  return { id: String(o.id), ear_tag: (o.ear_tag as string | null) ?? null, sex: (o.sex as 'w' | 'm' | null) ?? null, death, pending: !o.ear_tag && !death }
}

/** Markierfrist nach der Geburt (TVD): Schafe 30 Tage, Rinder 20 Tage. */
export const MARKING_DAYS: Record<'sheep' | 'cattle', number> = { sheep: 30, cattle: 20 }

/** Lebende Nachkommen ohne Ohrmarke, älteste Geburt zuerst. Pendenz ist nur, was bei
 * der Geburtserfassung offen blieb: Das Herdebuch führt auch Nachkommen ohne Nummer und
 * ohne Vermerk zum Verbleib. Ein solcher erscheint nur auf ausdrücklichen Wunsch
 * (`requestedId`, Link aus der Liste der letzten Geburten). Der gewünschte steht zuoberst. */
export async function loadPendingOffspring(pg: PGlite, requestedId?: string | null): Promise<PendingOffspring[]> {
  const { rows } = await pg.query<Record<string, unknown>>(
    `select o.id, o.birth_id, o.ear_tag, o.sex, o.stillborn, o.died_24h, o.died_on, o.import_key,
            b.birth_date, b.import_key as birth_import_key, b.dam_id, b.sire_key, b.source
     from birth_offspring o join births b on b.id = o.birth_id
     where o.deleted_at is null and b.deleted_at is null
     order by b.birth_date, b.dam_id, o.import_key`,
  )
  const byBirth = new Map<string, Record<string, unknown>[]>()
  for (const r of rows) byBirth.set(String(r.birth_id), [...(byBirth.get(String(r.birth_id)) ?? []), r])
  const out: PendingOffspring[] = []
  for (const litter of byBirth.values()) {
    const order = [...litter].sort((a, b) => String(a.import_key ?? a.id).localeCompare(String(b.import_key ?? b.id))).map((o) => String(o.id))
    for (const r of litter) {
      if (r.ear_tag || r.stillborn || r.died_24h || r.died_on) continue
      if (r.source === 'import' && r.id !== requestedId) continue
      out.push({
        id: String(r.id),
        birth_id: String(r.birth_id),
        birth_date: isoDate(r.birth_date)!,
        birth_import_key: (r.birth_import_key as string | null) ?? null,
        dam_id: String(r.dam_id),
        sire_key: (r.sire_key as string | null) ?? null,
        sex: (r.sex as 'w' | 'm' | null) ?? null,
        litter: litter.length,
        dead: litter.filter((o) => o.stillborn || o.died_24h || o.died_on).length,
        siblings: litter.filter((o) => o.ear_tag).map((o) => String(o.ear_tag)),
        members: litter.map(memberOf),
        litterIndex: litterIndexOf(r.import_key as string | null, order.indexOf(String(r.id)) + 1),
      })
    }
  }
  return [...out.filter((p) => p.id === requestedId), ...out.filter((p) => p.id !== requestedId)]
}

export interface RecentOffspring {
  id: string
  ear_tag: string | null
  sex: 'w' | 'm' | null
  /** Text zum Verbleib, falls tot; sonst null */
  death: string | null
  /** lebend ohne Ohrmarke */
  untagged: boolean
  loss_cause: string | null
  preselection: Preselection | null
  /** Geburtsgewicht kg, falls erfasst */
  birth_weight_kg: number | null
  /** nur Schafe: Farbe (TVD-Liste) und Schwanzlänge cm, falls erfasst */
  color: string | null
  tail_length_cm: number | null
}

export interface RecentBirth {
  id: string
  birth_date: string
  source: 'import' | 'manual'
  dam_id: string
  dam_ear_tag: string | null
  dam_lauf_nr: string | null
  dam_name: string | null
  sire_name: string | null
  sire_ear_tag: string | null
  offspring: RecentOffspring[]
}

/** Die letzten Geburten mit ihren Nachkommen, neueste zuerst. */
export async function loadRecentBirths(pg: PGlite, limit: number): Promise<RecentBirth[]> {
  const recent = `select id from births where deleted_at is null order by birth_date desc, updated_at desc limit ${limit}`
  const [births, offspring, selection] = await Promise.all([
    pg.query<Record<string, unknown>>(
      `select b.id, b.birth_date, b.source, b.dam_id, b.sire_name, b.sire_ear_tag,
              a.ear_tag as dam_ear_tag, a.lauf_nr as dam_lauf_nr, a.name as dam_name
       from births b left join animals a on a.id = b.dam_id
       where b.id in (${recent}) order by b.birth_date desc, b.updated_at desc`,
    ),
    pg.query<Record<string, unknown>>(
      `select id, birth_id, ear_tag, animal_key, sex, stillborn, died_24h, died_on, loss_cause, birth_weight_kg, color, tail_length_cm from birth_offspring
       where deleted_at is null and birth_id in (${recent}) order by import_key`,
    ),
    pg.query<{ animal_key: string | null; offspring_id: string | null; purpose: Preselection | null; leaning: Preselection | null }>(
      'select animal_key, offspring_id, purpose, leaning from lamb_selection where deleted_at is null order by updated_at',
    ),
  ])
  // neueste Zeile gewinnt (aufsteigend geladen)
  const chosen = new Map<string, Preselection | null>()
  for (const s of selection.rows) {
    if (s.offspring_id) chosen.set(s.offspring_id, s.purpose ?? s.leaning)
    if (s.animal_key) chosen.set(s.animal_key, s.purpose ?? s.leaning)
  }
  return births.rows.map((b) => ({
    id: String(b.id),
    birth_date: isoDate(b.birth_date)!,
    source: b.source as 'import' | 'manual',
    dam_id: String(b.dam_id),
    dam_ear_tag: (b.dam_ear_tag as string | null) ?? null,
    dam_lauf_nr: (b.dam_lauf_nr as string | null) ?? null,
    dam_name: (b.dam_name as string | null) ?? null,
    sire_name: (b.sire_name as string | null) ?? null,
    sire_ear_tag: (b.sire_ear_tag as string | null) ?? null,
    offspring: offspring.rows
      .filter((o) => o.birth_id === b.id)
      .map((o) => {
        const death = o.stillborn ? 'tot geboren' : o.died_24h ? 'verendet < 24 h' : o.died_on ? `verendet ${fmtDate(isoDate(o.died_on))}` : null
        const preselection = chosen.get(String(o.id)) ?? chosen.get(String(o.animal_key ?? '')) ?? null
        return { id: String(o.id), ear_tag: (o.ear_tag as string | null) ?? null, sex: (o.sex as 'w' | 'm' | null) ?? null, death, untagged: !o.ear_tag && !death, loss_cause: (o.loss_cause as string | null) ?? null, preselection, birth_weight_kg: num(o.birth_weight_kg), color: (o.color as string | null) ?? null, tail_length_cm: num(o.tail_length_cm) }
      }),
  }))
}

/** Prüft die nachgetragene Ohrmarke. Gibt es das Tier schon mit demselben Geburtsdatum
 * (z.B. aus dem TVD-Import), wird der Nachkomme damit verknüpft statt neu angelegt. */
export function checkEarTag(p: Pick<PendingOffspring, 'birth_date'>, earTag: string, animals: Animal[]): { error: string } | { existing: Animal | null } {
  const key = animalKey(earTag)
  const problem = earTagProblem(earTag)
  if (!key || problem) return { error: problem ?? 'Ohrmarke ungültig.' }
  const existing = animals.find((a) => animalKey(a.ear_tag) === key) ?? null
  if (existing && isoDate(existing.birth_date) !== p.birth_date) {
    return { error: `Ohrmarke ${earTag} gibt es schon (${existing.lauf_nr ?? existing.name ?? existing.ear_tag}).` }
  }
  return { existing }
}

/** Ohrmarke eintragen: Nachkomme ergänzen, Tier im Bestand anlegen (falls noch nicht vorhanden). */
export async function assignEarTag(
  pg: PGlite,
  p: PendingOffspring,
  input: { earTag: string; sex: 'w' | 'm' | null },
  dam: Animal,
  animals: Animal[],
): Promise<{ animalId: string; created: boolean }> {
  const check = checkEarTag(p, input.earTag, animals)
  if ('error' in check) throw new Error(check.error)
  const earTag = compactEarTag(input.earTag)
  const key = animalKey(earTag)!
  const { rows } = await pg.query<Record<string, unknown>>('select * from birth_offspring where id = $1', [p.id])
  if (!rows[0]) throw new Error('Nachkomme nicht gefunden.')
  const importKey = p.birth_import_key ? `${p.birth_import_key}|${key}` : rows[0].import_key
  // Hat ein Herdebuch-Import dieselbe Geburt schon mit Ohrmarke gebracht, die Pendenz dort zusammenführen.
  const { rows: dup } = await pg.query<{ id: string }>(
    'select id from birth_offspring where import_key = $1 and id <> $2 and deleted_at is null',
    [importKey, p.id],
  )
  if (dup.length > 0) await softDeleteRow(pg, 'birth_offspring', p.id)
  else await upsertRow(pg, 'birth_offspring', { ...rows[0], id: p.id, ear_tag: earTag, animal_key: key, sex: input.sex, import_key: importKey })
  // Vorauswahl nach der Geburt (lib/birthFollowUp.ts) gilt jetzt für das Tier
  const { rows: chosen } = await pg.query<Record<string, unknown>>('select * from lamb_selection where offspring_id = $1 and deleted_at is null', [p.id])
  for (const s of chosen) await upsertRow(pg, 'lamb_selection', { ...s, id: String(s.id), animal_key: key })
  let result: { animalId: string; created: boolean }
  if (check.existing) result = { animalId: check.existing.id, created: false }
  else {
    const ensurePedigree = await pedigreeEnsurer(pg)
    result = { animalId: await addOffspringAnimal(pg, ensurePedigree, { earTag, key, sex: input.sex, birth_date: p.birth_date, dam, sireKey: p.sire_key }), created: true }
  }
  await adoptJournal(pg, p.id, result.animalId, earTag)
  await adoptWeights(pg, p.id, result.animalId)
  return result
}

/** Gewichte, die vor der Ohrmarke nur für das Lamm (offspring_id) erfasst wurden, gehen ans Tier: Es wird nur
 * `animal_id` ergänzt; Datum, Gewicht und Notiz bleiben unverändert. */
export async function adoptWeights(pg: PGlite, offspringId: string, animalId: string): Promise<number> {
  const { rows } = await pg.query<Record<string, unknown>>('select * from animal_weights where offspring_id = $1 and animal_id is null and deleted_at is null', [offspringId])
  for (const r of rows) await upsertRow(pg, 'animal_weights', { ...r, id: String(r.id), animal_id: animalId, weigh_date: isoDate(r.weigh_date), weight_kg: num(r.weight_kg) } as never)
  return rows.length
}

export interface PendingWeight {
  date: string
  kg: number
}

/** Gewichte der Lämmer ohne Ohrmarke (nur offspring_id), je Nachkomme, älteste zuerst. */
export async function loadPendingWeights(pg: PGlite): Promise<Map<string, PendingWeight[]>> {
  const { rows } = await pg.query<Record<string, unknown>>(
    'select offspring_id, weigh_date, weight_kg from animal_weights where offspring_id is not null and animal_id is null and deleted_at is null order by weigh_date, updated_at',
  )
  const m = new Map<string, PendingWeight[]>()
  for (const r of rows) m.set(String(r.offspring_id), [...(m.get(String(r.offspring_id)) ?? []), { date: isoDate(r.weigh_date)!, kg: num(r.weight_kg)! }])
  return m
}

/** Gewicht eines Lamms ohne Ohrmarke speichern (nur offspring_id). Bestehende Gewichte bleiben. */
export async function saveWeightOnly(pg: PGlite, offspringId: string, kg: number, date: string, createdBy: string | null): Promise<void> {
  if (!(kg > 0)) throw new Error('Gewicht eingeben.')
  await upsertRow(pg, 'animal_weights', {
    id: crypto.randomUUID(),
    animal_id: null,
    offspring_id: offspringId,
    weigh_date: date,
    weight_kg: Math.round(kg * 10) / 10,
    notes: 'ohne Ohrmarke',
    created_by: createdBy,
  })
}

/** Einträge, die vor der Ohrmarke für das Lamm erfasst wurden (schema/0028), gehen ans Tier —
 * als Korrektur (neuer Eintrag mit corrects_id), der alte bleibt unverändert. So zählen
 * Behandlungen und Absetzfristen beim Tier, und die Korrekturfrist bleibt gewahrt. */
export async function adoptJournal(pg: PGlite, offspringId: string, animalId: string, earTag: string): Promise<number> {
  const { rows } = await pg.query<Record<string, unknown>>(
    `select * from animal_journal j where j.offspring_id = $1 and j.animal_id is null and j.deleted_at is null and ${notSupersededSql('j')}`,
    [offspringId],
  )
  for (const r of rows) {
    await upsertRow(pg, 'animal_journal', {
      ...r,
      id: crypto.randomUUID(),
      animal_id: animalId,
      ear_tag: earTag,
      entry_date: isoDate(r.entry_date),
      last_date: isoDate(r.last_date),
      release_milk_date: isoDate(r.release_milk_date),
      release_meat_date: isoDate(r.release_meat_date),
      corrects_id: String(r.id),
    } as never)
  }
  return rows.length
}

/** Vor dem Markieren verendet: schliesst die Pendenz. */
export async function markDied(pg: PGlite, p: Pick<PendingOffspring, 'id'>, date: string): Promise<void> {
  const { rows } = await pg.query<Record<string, unknown>>('select * from birth_offspring where id = $1', [p.id])
  if (!rows[0]) throw new Error('Nachkomme nicht gefunden.')
  await upsertRow(pg, 'birth_offspring', { ...rows[0], id: p.id, died_on: date })
}

/** Geschlecht eines Nachkommen sofort speichern (auch ohne Ohrmarke, z.B. für die TVD-Meldung). */
export async function setOffspringSex(pg: PGlite, offspringId: string, sex: 'w' | 'm' | null): Promise<void> {
  const { rows } = await pg.query<Record<string, unknown>>('select * from birth_offspring where id = $1', [offspringId])
  if (!rows[0]) throw new Error('Nachkomme nicht gefunden.')
  if ((rows[0].sex ?? null) === sex) return
  await upsertRow(pg, 'birth_offspring', { ...rows[0], id: offspringId, sex })
}

/** Ein bei der Geburt vergessenes Geschwister nachtragen (lebend, ohne Ohrmarke → erscheint als eigene Karte). */
export async function addSibling(pg: PGlite, birthId: string, sex: 'w' | 'm' | null): Promise<string> {
  const [birth, litter] = await Promise.all([
    pg.query<{ import_key: string | null }>('select import_key from births where id = $1', [birthId]),
    pg.query<{ import_key: string | null }>('select import_key from birth_offspring where birth_id = $1', [birthId]),
  ])
  const base = birth.rows[0]?.import_key ?? birthId
  const used = new Set(litter.rows.map((r) => r.import_key))
  let i = litter.rows.length
  while (used.has(`${base}|#${i}`)) i++
  const id = crypto.randomUUID()
  await upsertRow(pg, 'birth_offspring', {
    id,
    birth_id: birthId,
    ear_tag: null,
    animal_key: null,
    sex,
    stillborn: false,
    died_24h: false,
    birth_weight_kg: null,
    import_key: `${base}|#${i}`,
    died_on: null,
  })
  return id
}

/** Tage seit der Geburt (Ortszeit-Datum). */
export function daysSince(birthIso: string, todayIso: string): number {
  return Math.round((Date.parse(todayIso) - Date.parse(birthIso)) / 86_400_000)
}

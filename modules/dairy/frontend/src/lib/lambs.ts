// Lämmer (pages/Lambs.tsx): Alter, Gewichte, saugend oder abgesetzt (schema/0027).
// «Mit Lämmern» ist ein Zustand der Mutter, keine Tiergruppe: Aue und Lämmer können
// in der Melkgruppe stehen und trotzdem als saugend gelten, bis abgesetzt ist.

import type { PGlite } from '@electric-sql/pglite'
import { animalKey } from '@fmis/core/earTag'
import { daysBetween, isoDate, num } from './format'

/** Absetzen vorschlagen ab diesem Alter (Tage). */
export const WEAN_FROM_DAYS = 40
/** Ohne Absetz-Eintrag gilt ein Jungtier mit bekannter Mutter bis zu diesem Alter als saugend; ältere aus früheren
 * Jahren (Herdebuch) wären sonst ewig «saugend». */
export const NURSING_MAX_DAYS = 120
/** Bis zu diesem Alter steht ein Jungtier in der Lämmerliste. */
export const LAMB_MAX_DAYS = 365

export interface LambInput {
  /** reported_at: wann die Ablammung gemeldet wurde (Erfassung), für Lämmer ohne Ohrmarke */
  births: { id: string; dam_id: string; birth_date: string; reported_at?: string | null }[]
  offspring: {
    id: string
    birth_id: string
    /** Reihenfolge im Wurf */
    import_key?: string | null
    animal_key: string | null
    sex: 'w' | 'm' | null
    stillborn: boolean
    died_24h: boolean
    died_on: string | null
    birth_weight_kg: number | null
  }[]
  animals: { id: string; ear_tag: string; lauf_nr: string | null; name: string | null; birth_date: string | null; sex: 'w' | 'm' | null; status: string }[]
  weanings: { offspring_id: string | null; animal_id: string | null; wean_date: string }[]
  /** updated_at: Erfassungszeit der Wägung (ISO), für «zuletzt erfasst» */
  weights: { offspring_id: string | null; animal_id: string | null; weigh_date: string; weight_kg: number; updated_at?: string | null; id?: string }[]
  /** Stall-Entscheide Schritt «eimer» (Eimer oder wieder bei der Mutter), der neueste gilt */
  bucket?: { offspring_id: string | null; animal_id: string | null; decision: string; decided_on: string }[]
}

/** Geschätztes Geburtsgewicht: Median erfasster Geburtsgewichte derselben Klasse (Geschlecht + Wurfgrösse, ab
 * `MIN_CLASS_N` Werten), sonst aller erfassten, sonst die Vorgabe (`fallbackBirthKg`, z.B. Annahme der Mastauswertung). */
export interface BirthEstimate {
  kg: number
  source: 'klasse' | 'alle' | 'vorgabe'
  /** Anzahl Werte, aus denen der Median stammt (0 bei Vorgabe) */
  n: number
}
export const MIN_CLASS_N = 5

export interface BirthWeightSample {
  kg: number
  sex: 'w' | 'm' | null
  litter: number
}

export function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export function estimateBirthWeight(samples: BirthWeightSample[], who: { sex: 'w' | 'm' | null; litter: number }, fallbackBirthKg?: number | null): BirthEstimate | null {
  const cls = samples.filter((s) => s.sex === who.sex && s.litter === who.litter)
  if (who.sex && cls.length >= MIN_CLASS_N) return { kg: Math.round(median(cls.map((s) => s.kg)) * 100) / 100, source: 'klasse', n: cls.length }
  if (samples.length > 0) return { kg: Math.round(median(samples.map((s) => s.kg)) * 100) / 100, source: 'alle', n: samples.length }
  if (fallbackBirthKg != null && fallbackBirthKg > 0) return { kg: fallbackBirthKg, source: 'vorgabe', n: 0 }
  return null
}

/** Erfasste Geburtsgewichte (lebend geboren) als Grundlage der Schätzung; `litter` = Wurfgrösse inkl. toter. */
export function birthWeightSamples(offspring: { birth_id: string; sex: 'w' | 'm' | null; stillborn: boolean; birth_weight_kg: number | null }[]): BirthWeightSample[] {
  const litters = new Map<string, number>()
  for (const o of offspring) litters.set(o.birth_id, (litters.get(o.birth_id) ?? 0) + 1)
  return offspring
    .filter((o) => !o.stillborn && o.birth_weight_kg != null && o.birth_weight_kg > 0)
    .map((o) => ({ kg: o.birth_weight_kg!, sex: o.sex, litter: litters.get(o.birth_id) ?? 1 }))
}

/** Tageszunahme bis zu einer Wägung (`date`, `kg`) und ihre Grundlage: erfasstes Geburtsgewicht, sonst die früheste
 * frühere Wägung, sonst das geschätzte Geburtsgewicht (`basis: 'geschaetzt'`). Null, wenn keine Grundlage oder kein Tag dazwischen. */
export interface GainResult {
  gain: number
  basis: 'geburt' | 'waegung' | 'geschaetzt'
  fromDate: string
  fromKg: number
  estimate: BirthEstimate | null
}
export function gainAt(l: Pick<Lamb, 'birthDate' | 'birthWeight' | 'birthEstimate' | 'weights'>, date: string, kg: number): GainResult | null {
  let from: { date: string; kg: number }
  let basis: GainResult['basis']
  let estimate: BirthEstimate | null = null
  const earlier = l.weights.find((w) => w.date < date)
  if (l.birthWeight != null) {
    from = { date: l.birthDate, kg: l.birthWeight }
    basis = 'geburt'
  } else if (earlier) {
    from = earlier
    basis = 'waegung'
  } else if (l.birthEstimate) {
    from = { date: l.birthDate, kg: l.birthEstimate.kg }
    basis = 'geschaetzt'
    estimate = l.birthEstimate
  } else return null
  const days = daysBetween(from.date, date)
  if (days <= 0) return null
  return { gain: Math.round(((kg - from.kg) * 1000) / days), basis, fromDate: from.date, fromKg: from.kg, estimate }
}

export interface Lamb {
  /** offspring_id, sonst animal_id (Tier ohne erfasste Geburt) */
  key: string
  offspringId: string | null
  animalId: string | null
  earTag: string | null
  lauf_nr: string | null
  name: string | null
  sex: 'w' | 'm' | null
  birthDate: string
  ageDays: number
  damId: string | null
  /** Wurf inkl. toter */
  litter: number
  /** Nummer im Wurf (1 …), für Lämmer ohne Ohrmarke */
  litterIndex: number
  /** Meldung der Ablammung (Zeitpunkt der Erfassung), ISO */
  reportedAt: string | null
  birthWeight: number | null
  /** älteste zuerst */
  weights: { date: string; kg: number; /** Erfassungszeit (updated_at), ISO */ at?: string; /** Zeile in animal_weights */ id?: string }[]
  /** Tageszunahme in g vom Geburts- (oder ersten) bis zum letzten Gewicht (echte Grundlage, nie geschätzt) */
  gainPerDay: number | null
  /** ohne erfasstes Geburtsgewicht: Schätzung dafür (Median, siehe `estimateBirthWeight`), sonst null */
  birthEstimate?: BirthEstimate | null
  /** Tageszunahme bis zum letzten Gewicht, wenn `gainPerDay` fehlt und mit geschätztem Geburtsgewicht gerechnet werden kann */
  gainEstimated?: GainResult | null
  weanDate: string | null
  /** lebt bei der Mutter (noch nicht abgesetzt) */
  nursing: boolean
  /** saugt nicht bei der Mutter (Stall-Entscheid «Eimer») seit … (null = saugt bei der Mutter) */
  bucketFrom: string | null
  /** saugt bei der Mutter: nicht abgesetzt und nicht auf Eimer */
  suckling: boolean
}

export function buildLambs(input: LambInput, today: string, fallbackBirthKg?: number | null): Lamb[] {
  const animalByKey = new Map(input.animals.map((a) => [animalKey(a.ear_tag), a]))
  const birthById = new Map(input.births.map((b) => [b.id, b]))
  const litters = new Map<string, string[]>()
  for (const o of [...input.offspring].sort((a, b) => (a.import_key ?? a.id).localeCompare(b.import_key ?? b.id))) litters.set(o.birth_id, [...(litters.get(o.birth_id) ?? []), o.id])
  const wean = (offspringId: string | null, animalId: string | null) =>
    input.weanings
      .filter((w) => (offspringId && w.offspring_id === offspringId) || (animalId && w.animal_id === animalId))
      .map((w) => w.wean_date)
      .sort()[0] ?? null
  const weighings = (offspringId: string | null, animalId: string | null) =>
    input.weights
      .filter((w) => (offspringId && w.offspring_id === offspringId) || (animalId && w.animal_id === animalId))
      .map((w) => ({ date: w.weigh_date, kg: w.weight_kg, at: w.updated_at ?? undefined, id: w.id }))
      .sort((a, b) => a.date.localeCompare(b.date) || (a.at ?? '').localeCompare(b.at ?? ''))

  // neuester Eimer-Entscheid je Lamm: «eimer» → seit dann am Eimer, «mutter» → wieder bei der Mutter
  const bucketDecisions = [...(input.bucket ?? [])].sort((a, b) => a.decided_on.localeCompare(b.decided_on))
  const bucketFrom = (offspringId: string | null, animalId: string | null) => {
    let from: string | null = null
    for (const d of bucketDecisions) {
      if (!((offspringId && d.offspring_id === offspringId) || (animalId && d.animal_id === animalId))) continue
      if (d.decided_on > today) continue
      if (d.decision === 'eimer') from ??= d.decided_on
      else if (d.decision === 'mutter') from = null
    }
    return from
  }

  // erfasste Geburtsgewichte dieser Instanz (lebend geboren) für die Schätzung fehlender
  const samples = birthWeightSamples(input.offspring)

  const out: Lamb[] = []
  const seen = new Set<string>()
  const add = (l0: Omit<Lamb, 'ageDays' | 'weights' | 'gainPerDay' | 'birthEstimate' | 'gainEstimated' | 'weanDate' | 'nursing' | 'bucketFrom' | 'suckling'>) => {
    const ageDays = daysBetween(l0.birthDate, today)
    if (ageDays < 0 || ageDays > LAMB_MAX_DAYS) return
    const weights = weighings(l0.offspringId, l0.animalId)
    // Ohne Geburtsgewicht am Wurf gilt eine Wägung am Geburtstag (auch ohne Ohrmarke erfasst) als Geburtsgewicht
    const l = l0.birthWeight == null ? { ...l0, birthWeight: weights.find((w) => w.date === l0.birthDate)?.kg ?? null } : l0
    const first = l.birthWeight != null ? { date: l.birthDate, kg: l.birthWeight } : weights[0]
    const last = weights[weights.length - 1]
    const days = first && last ? daysBetween(first.date, last.date) : 0
    const weanDate = wean(l.offspringId, l.animalId)
    const nursing = !weanDate && ageDays <= NURSING_MAX_DAYS && l.damId != null
    const bucket = bucketFrom(l.offspringId, l.animalId)
    const gainPerDay = first && last && days > 0 ? Math.round(((last.kg - first.kg) * 1000) / days) : null
    const birthEstimate = l.birthWeight == null ? estimateBirthWeight(samples, l, fallbackBirthKg) : null
    const est = gainPerDay == null && last ? gainAt({ ...l, birthEstimate, weights }, last.date, last.kg) : null
    out.push({
      ...l,
      ageDays,
      weights,
      gainPerDay,
      birthEstimate,
      gainEstimated: est?.basis === 'geschaetzt' ? est : null,
      weanDate,
      // ohne bekannte Mutter (Zukauf) nicht saugend
      nursing,
      bucketFrom: bucket,
      suckling: nursing && !bucket,
    })
  }

  for (const o of input.offspring) {
    if (o.stillborn || o.died_24h || o.died_on) continue
    const b = birthById.get(o.birth_id)
    if (!b) continue
    // nur dasselbe Tier, wenn das Geburtsdatum passt (wie beim Nachtragen der Ohrmarke)
    const found = o.animal_key ? animalByKey.get(o.animal_key) : undefined
    const a = found && (!found.birth_date || found.birth_date === b.birth_date) ? found : undefined
    if (a && a.status !== 'aktiv') continue
    if (a) seen.add(a.id)
    add({
      key: o.id,
      offspringId: o.id,
      animalId: a?.id ?? null,
      earTag: a?.ear_tag ?? null,
      lauf_nr: a?.lauf_nr ?? null,
      name: a?.name ?? null,
      sex: o.sex ?? a?.sex ?? null,
      birthDate: b.birth_date,
      damId: b.dam_id,
      litter: litters.get(o.birth_id)?.length ?? 1,
      litterIndex: litterIndexOf(o.import_key, (litters.get(o.birth_id)?.indexOf(o.id) ?? 0) + 1),
      reportedAt: b.reported_at ?? null,
      birthWeight: o.birth_weight_kg,
    })
  }
  // Jungtiere ohne erfasste Geburt (z.B. nur aus dem TVD-Bestand)
  for (const a of input.animals) {
    if (seen.has(a.id) || a.status !== 'aktiv' || !a.birth_date) continue
    add({ key: a.id, offspringId: null, animalId: a.id, earTag: a.ear_tag, lauf_nr: a.lauf_nr, name: a.name, sex: a.sex, birthDate: a.birth_date, damId: null, litter: 1, litterIndex: 1, reportedAt: null, birthWeight: null })
  }
  return out.sort((a, b) => a.birthDate.localeCompare(b.birthDate) || (a.lauf_nr ?? a.earTag ?? '').localeCompare(b.lauf_nr ?? b.earTag ?? '', 'de', { numeric: true }))
}

/** Mütter mit Lämmern am Eimer (bei der Mutter, nicht abgesetzt, saugen aber nicht) → Anzahl. */
export function bucketByDam(lambs: Lamb[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const l of lambs) if (l.nursing && !l.suckling && l.damId) m.set(l.damId, (m.get(l.damId) ?? 0) + 1)
  return m
}

/** Mütter mit saugenden Lämmern → Anzahl. */
export function nursingByDam(lambs: Lamb[]): Map<string, number> {
  const m = new Map<string, number>()
  // nur, wer bei der Mutter saugt (Eimer-Lämmer laufen nicht mehr an der Mutter)
  for (const l of lambs) if (l.suckling && l.damId) m.set(l.damId, (m.get(l.damId) ?? 0) + 1)
  return m
}

/** Saugende Lämmer je Mutter (wie `nursingByDam`): mit Ohrmarke als Tier-IDs, ohne Ohrmarke als Anzahl.
 * Eimer-Lämmer fehlen: sie werden getrennt von der Mutter aufgezogen (Stall: «Auf Eimer» oder «bei der Mutter aufziehen»). */
export interface DamLambs {
  ids: string[]
  untagged: number
}
export function sucklingLambsByDam(lambs: Lamb[]): Map<string, DamLambs> {
  const m = new Map<string, DamLambs>()
  for (const l of lambs) {
    if (!l.suckling || !l.damId) continue
    const e = m.get(l.damId) ?? { ids: [], untagged: 0 }
    if (l.animalId) e.ids.push(l.animalId)
    else e.untagged++
    m.set(l.damId, e)
  }
  return m
}

/** Begleiter beim Gruppenwechsel (AnimalProvider.companionsOf): je Mutter aus `animalIds` ihre saugenden Jungtiere
 * mit Ohrmarke, soweit aktiv (in `refs`, den aktiven Tieren). */
export function companionsByDam<T extends { id: string }>(animalIds: readonly string[], byDam: ReadonlyMap<string, DamLambs>, refs: readonly T[]): Map<string, T[]> {
  const refById = new Map(refs.map((r) => [r.id, r]))
  const out = new Map<string, T[]>()
  for (const dam of new Set(animalIds)) {
    const young = (byDam.get(dam)?.ids ?? []).map((id) => refById.get(id)).filter((r): r is T => !!r)
    if (young.length) out.set(dam, young)
  }
  return out
}

/** `fallbackBirthKg`: Vorgabe für das Geburtsgewicht, wenn in dieser Instanz keines erfasst ist (nur Schafe). */
export async function loadLambs(pg: PGlite, today: string, fallbackBirthKg?: number | null): Promise<Lamb[]> {
  const [births, offspring, animals, weanings, weights, bucket] = await Promise.all([
    // Meldung = erste Erfassung im Verlauf, sonst letzte Änderung der Geburt
    pg.query<Record<string, unknown>>(
      `select b.id, b.dam_id, b.birth_date, coalesce(h.first_at, b.updated_at) as reported_at from births b
       left join (select row_id, min(changed_at) as first_at from data_history where table_name = 'births' group by row_id) h on h.row_id = b.id
       where b.deleted_at is null`,
    ),
    pg.query<Record<string, unknown>>(
      'select id, birth_id, import_key, animal_key, sex, stillborn, died_24h, died_on, birth_weight_kg from birth_offspring where deleted_at is null',
    ),
    pg.query<Record<string, unknown>>('select id, ear_tag, lauf_nr, name, birth_date, sex, status from animals where deleted_at is null'),
    pg.query<Record<string, unknown>>('select offspring_id, animal_id, wean_date from weanings where deleted_at is null'),
    pg.query<Record<string, unknown>>('select id, offspring_id, animal_id, weigh_date, weight_kg, updated_at from animal_weights where deleted_at is null'),
    pg.query<Record<string, unknown>>("select offspring_id, animal_id, decision, decided_on from stall_decisions where deleted_at is null and step = 'eimer' order by decided_on, updated_at"),
  ])
  const s = (v: unknown) => (v == null ? null : String(v))
  return buildLambs(
    {
      births: births.rows.map((b) => ({
        id: String(b.id),
        dam_id: String(b.dam_id),
        birth_date: isoDate(b.birth_date)!,
        reported_at: b.reported_at instanceof Date ? b.reported_at.toISOString() : s(b.reported_at),
      })),
      offspring: offspring.rows.map((o) => ({
        id: String(o.id),
        birth_id: String(o.birth_id),
        import_key: s(o.import_key),
        animal_key: s(o.animal_key),
        sex: (o.sex as 'w' | 'm' | null) ?? null,
        stillborn: Boolean(o.stillborn),
        died_24h: Boolean(o.died_24h),
        died_on: isoDate(o.died_on),
        birth_weight_kg: num(o.birth_weight_kg),
      })),
      animals: animals.rows.map((a) => ({
        id: String(a.id),
        ear_tag: String(a.ear_tag),
        lauf_nr: s(a.lauf_nr),
        name: s(a.name),
        birth_date: isoDate(a.birth_date),
        sex: (a.sex as 'w' | 'm' | null) ?? null,
        status: String(a.status),
      })),
      weanings: weanings.rows.map((w) => ({ offspring_id: s(w.offspring_id), animal_id: s(w.animal_id), wean_date: isoDate(w.wean_date)! })),
      weights: weights.rows.map((w) => ({ id: String(w.id), offspring_id: s(w.offspring_id), animal_id: s(w.animal_id), weigh_date: isoDate(w.weigh_date)!, weight_kg: num(w.weight_kg)!, updated_at: w.updated_at instanceof Date ? w.updated_at.toISOString() : s(w.updated_at) })),
      bucket: bucket.rows.map((d) => ({ offspring_id: s(d.offspring_id), animal_id: s(d.animal_id), decision: String(d.decision), decided_on: isoDate(d.decided_on)! })),
    },
    today,
    fallbackBirthKg,
  )
}

/** Mütter mit saugenden Lämmern (für Kennzeichen 🍼 und Filter in anderen Listen). */
export async function loadNursingDams(pg: PGlite, today: string): Promise<Map<string, number>> {
  return nursingByDam(await loadLambs(pg, today))
}

/** Kennung eines Lamms ohne Ohrmarke: Meldezeitpunkt der Ablammung (Tag, Uhrzeit), Nummer im
 * Wurf und Mutter — z.B. «gemeldet 2.11. 14:32 · 2/3 · Mutter 101». */
/** Nummer im Wurf aus der Erfassung der Geburt: import_key endet auf «|#<Position>» (lib/recordBirth.ts, addSibling),
 * solange keine Ohrmarke da ist. Bleibt fest, auch wenn ein Geschwister vorher seine Ohrmarke bekommt (dessen
 * Schlüssel ändert sich, die Reihenfolge also auch). Ohne «#»: Position in der Liste. */
export function litterIndexOf(importKey: string | null | undefined, fallback: number): number {
  const m = /\|#(\d+)$/.exec(importKey ?? '')
  return m ? Number(m[1]) + 1 : fallback
}

/** Provisorische Nummer eines Jungtiers ohne Ohrmarke: Laufnummer (sonst kurze Ohrmarke) der Mutter und Nummer im
 * Wurf, z.B. «101-2». Bleibt gleich, bis die Ohrmarke erfasst ist (Nummer im Wurf aus der Erfassung der Geburt). */
export const provisionalNr = (damLabel: string | null, litterIndex: number) => `${damLabel ?? '?'}-${litterIndex}`

/** Kennung eines Jungtiers ohne Ohrmarke. `dam: false` lässt «Mutter …» weg, wo die Mutter gleich daneben als Link steht. */
export function unmarkedLabel(l: Pick<Lamb, 'reportedAt' | 'birthDate' | 'litter' | 'litterIndex'>, damLabel: string | null, opts: { dam?: boolean } = {}): string {
  const d = l.reportedAt ? new Date(l.reportedAt) : null
  const when = d
    ? `gemeldet ${d.getDate()}.${d.getMonth() + 1}. ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    : `geboren ${Number(l.birthDate.slice(8, 10))}.${Number(l.birthDate.slice(5, 7))}.`
  return [damLabel ? `prov. ${provisionalNr(damLabel, l.litterIndex)}` : null, when, l.litter > 1 ? `${l.litterIndex}/${l.litter}` : null, damLabel && opts.dam !== false ? `Mutter ${damLabel}` : null].filter(Boolean).join(' · ')
}

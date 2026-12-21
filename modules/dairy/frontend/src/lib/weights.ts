// Lebendgewichte beim Rindvieh: Waage (animal_weights, auch Wägungen vor der Ohrmarke) und Messband bzw. von Auge
// (carcass_estimates kind 'gewicht'). Gemeinsam für die Maske «Rinder messen» (pages/Messen.tsx), den Dialog
// «Gewicht schätzen» (components/CarcassSection.tsx) und das Kartenfeld «Gewicht» im Dashboard.
// Schlachtgewichte von Auge (basis 'sg') zählen hier nirgends mit.

import type { PGlite } from '@electric-sql/pglite'
import { getCurrentUserEmail } from '@fmis/core/auth'
import { animalKey } from '@fmis/core/earTag'
import { inTransaction } from '../db/transaction'
import { upsertRow } from '../db/write'
import { offspringIdsOf } from './animalRecords'
import { GIRTH_MAX_CM, GIRTH_MIN_CM, girthToLiveKg, type WeightMethod } from './carcassValue'
import { isoDate, num } from './format'
import { birthWeightSamples, estimateBirthWeight, gainAt, type BirthEstimate, type GainResult } from './lambs'

// ---------- Eingabe ----------

/** Lebendgewicht (Waage, Auge): plausible Grenzen beim Rindvieh */
export const KG_MIN = 15
export const KG_MAX = 2000

export interface WeightInput {
  /** eingegebener Wert, auf eine Stelle gerundet: cm (Messband) bzw. kg */
  value: number
  /** Lebendgewicht in kg */
  kg: number
  girthCm: number | null
}

/** Getippten Wert prüfen: null = nichts eingegeben, `error` = nicht speicherbar (mit Grund). */
export function parseWeightInput(method: WeightMethod, text: string): WeightInput | { error: string } | null {
  const raw = text.trim().replace(',', '.')
  if (!raw) return null
  const n = /^\d+(\.\d*)?$|^\.\d+$/.test(raw) ? Math.round(Number(raw) * 10) / 10 : NaN
  if (!Number.isFinite(n)) return { error: 'Keine Zahl' }
  if (method === 'messband') {
    const live = girthToLiveKg(n)
    return live == null ? { error: `Brustumfang ${GIRTH_MIN_CM}–${GIRTH_MAX_CM} cm` } : { value: n, kg: live, girthCm: n }
  }
  return n < KG_MIN || n > KG_MAX ? { error: `Gewicht ${KG_MIN}–${KG_MAX} kg` } : { value: n, kg: n, girthCm: null }
}

// ---------- Speichern ----------

export interface SaveWeight {
  animalId: string
  date: string
  method: WeightMethod
  /** cm (Messband) bzw. kg */
  value: number
  /** nur «von Auge»: Lebend- (Vorgabe) oder Schlachtgewicht */
  basis?: 'lg' | 'sg'
}

/** Gewicht speichern. Gibt es für Tier, Datum und Methode (bei «Auge» auch Lebend-/Schlachtgewicht) schon einen
 * Eintrag, wird dieser geändert (der zuletzt erfasste), sonst entsteht ein neuer. */
export async function saveWeight(db: PGlite, e: SaveWeight): Promise<{ kg: number; updated: boolean }> {
  const input = parseWeightInput(e.method, String(e.value))
  if (!input || 'error' in input) throw new Error(input?.error ?? 'Kein Wert')
  const basis = e.method === 'auge' ? (e.basis ?? 'lg') : 'lg'
  return inTransaction(db, async (tx) => {
    if (e.method === 'waage') {
      const offspring = await offspringIdsOf(tx, e.animalId)
      const { rows } = await tx.query<{ id: string }>(
        `select id from animal_weights where deleted_at is null and weigh_date = $2 and (animal_id = $1 or offspring_id = any($3::uuid[]))
         order by updated_at desc limit 1`,
        [e.animalId, e.date, offspring],
      )
      const old = rows[0]?.id
      await upsertRow(
        tx,
        'animal_weights',
        old
          ? { id: String(old), animal_id: e.animalId, weight_kg: input.kg }
          : { id: crypto.randomUUID(), animal_id: e.animalId, offspring_id: null, weigh_date: e.date, weight_kg: input.kg, notes: 'Waage', created_by: getCurrentUserEmail() },
      )
      return { kg: input.kg, updated: !!old }
    }
    const { rows } = await tx.query<{ id: string }>(
      `select id from carcass_estimates where deleted_at is null and animal_id = $1 and estimate_date = $2 and kind = 'gewicht'
         and method = $3 and coalesce(basis, 'lg') = $4 order by updated_at desc limit 1`,
      [e.animalId, e.date, e.method, basis],
    )
    const old = rows[0]?.id
    const values = { method: e.method, basis, weight_kg: input.kg, girth_cm: input.girthCm }
    await upsertRow(
      tx,
      'carcass_estimates',
      old
        ? { id: String(old), ...values }
        : { id: crypto.randomUUID(), animal_id: e.animalId, estimate_date: e.date, kind: 'gewicht', ...values, fleshiness: null, fat_class: null, notes: null, created_by: getCurrentUserEmail() },
    )
    return { kg: input.kg, updated: !!old }
  })
}

// ---------- Gewichte je Tier und Tageszunahme ----------

export interface Measurement {
  date: string
  method: WeightMethod
  /** Lebendgewicht */
  kg: number
  girthCm: number | null
  /** Erfassungszeit (updated_at), ISO */
  at: string
}

export interface CardWeight {
  /** älteste zuerst; am selben Tag die genaueste Methode zuletzt (Auge, Messband, Waage) */
  measurements: Measurement[]
  latest: Measurement
  birthDate: string | null
  /** erfasstes Geburtsgewicht (Geburt oder Wägung am Geburtstag) */
  birthWeight: number | null
  /** ohne erfasstes Geburtsgewicht: Median erfasster Geburtsgewichte wie bei den Wägungen (lib/lambs.ts), keine Vorgabe */
  birthEstimate: BirthEstimate | null
  /** Tageszunahme bis zum letzten Gewicht */
  gain: GainResult | null
}

export interface WeightData {
  animals: { id: string; ear_tag: string; birth_date: string | null; sex: 'w' | 'm' | null }[]
  births: { id: string; birth_date: string }[]
  offspring: { id: string; birth_id: string; animal_key: string | null; sex: 'w' | 'm' | null; stillborn: boolean; birth_weight_kg: number | null }[]
  weights: { animal_id: string | null; offspring_id: string | null; weigh_date: string; weight_kg: number; updated_at: string }[]
  estimates: { animal_id: string; estimate_date: string; method: 'messband' | 'auge' | null; basis: 'lg' | 'sg' | null; weight_kg: number | null; girth_cm: number | null; updated_at: string }[]
}

const RANK: Record<WeightMethod, number> = { auge: 0, messband: 1, waage: 2 }

/** Ein Gewicht je Tag (das letzte der Sortierung: genaueste Methode), für die Tageszunahme. */
const perDay = (m: readonly Measurement[]) => m.filter((x, i) => m[i + 1]?.date !== x.date)

/** Tageszunahme bis zum Gewicht eines Tages, wie bei den Wägungen der Jungtiere (lib/lambs.ts gainAt): ab erfasstem
 * Geburtsgewicht, sonst ab der ersten früheren Messung, sonst ab geschätztem Geburtsgewicht («≈»), sonst null. */
export function gainTo(w: Pick<CardWeight, 'measurements' | 'birthDate' | 'birthWeight' | 'birthEstimate'>, date: string): GainResult | null {
  const days = perDay(w.measurements)
  const m = days.find((x) => x.date === date)
  if (!m) return null
  return gainAt({ birthDate: w.birthDate ?? '', birthWeight: w.birthWeight, birthEstimate: w.birthEstimate, weights: days }, m.date, m.kg)
}

/** Gewichte je Tier (ID); Tiere ohne Lebendgewicht fehlen. */
export function buildWeights(d: WeightData, today: string): Map<string, CardWeight> {
  const birthDate = new Map(d.births.map((b) => [b.id, b.birth_date]))
  const litter = new Map<string, number>()
  for (const o of d.offspring) litter.set(o.birth_id, (litter.get(o.birth_id) ?? 0) + 1)
  const samples = birthWeightSamples(d.offspring)
  const byKey = new Map<string, WeightData['offspring']>()
  for (const o of d.offspring) if (o.animal_key) byKey.set(o.animal_key, [...(byKey.get(o.animal_key) ?? []), o])

  const scale = new Map<string, WeightData['weights']>()
  for (const w of d.weights) {
    const k = w.animal_id ?? w.offspring_id
    if (k) scale.set(k, [...(scale.get(k) ?? []), w])
  }
  const estimates = new Map<string, WeightData['estimates']>()
  for (const e of d.estimates) estimates.set(e.animal_id, [...(estimates.get(e.animal_id) ?? []), e])

  const out = new Map<string, CardWeight>()
  for (const a of d.animals) {
    const key = animalKey(a.ear_tag)
    // Nachkommen-Eintrag nur, wenn das Geburtsdatum passt (wie buildLambs)
    const own = (key ? (byKey.get(key) ?? []) : []).filter((o) => !a.birth_date || !birthDate.get(o.birth_id) || birthDate.get(o.birth_id) === a.birth_date)
    const all: Measurement[] = [
      // vor der Ohrmarke erfasst: am Nachkommen statt am Tier
      ...[a.id, ...own.map((o) => o.id)].flatMap((id) => scale.get(id) ?? []).map((w): Measurement => ({ date: w.weigh_date, method: 'waage', kg: w.weight_kg, girthCm: null, at: w.updated_at })),
      ...(estimates.get(a.id) ?? []).flatMap((e): Measurement[] =>
        e.method && e.basis !== 'sg' && e.weight_kg != null ? [{ date: e.estimate_date, method: e.method, kg: e.weight_kg, girthCm: e.girth_cm, at: e.updated_at }] : [],
      ),
    ]
    const measurements = all.filter((m) => m.kg > 0 && m.date <= today).sort((x, y) => x.date.localeCompare(y.date) || RANK[x.method] - RANK[y.method] || x.at.localeCompare(y.at))
    const latest = measurements.at(-1)
    if (!latest) continue
    const o = own[0]
    const bd = a.birth_date ?? (o ? (birthDate.get(o.birth_id) ?? null) : null)
    const birthWeight = o?.birth_weight_kg ?? (bd ? (perDay(measurements).find((m) => m.date === bd)?.kg ?? null) : null)
    const birthEstimate = bd && birthWeight == null ? estimateBirthWeight(samples, { sex: o?.sex ?? a.sex, litter: o ? (litter.get(o.birth_id) ?? 1) : 1 }) : null
    const w = { measurements, latest, birthDate: bd, birthWeight, birthEstimate }
    out.set(a.id, { ...w, gain: gainTo(w, latest.date) })
  }
  return out
}

const stamp = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ''))

export async function loadWeights(pg: PGlite, today: string): Promise<Map<string, CardWeight>> {
  const q = (sql: string) => pg.query<Record<string, unknown>>(sql).then((r) => r.rows)
  const [animals, births, offspring, weights, estimates] = await Promise.all([
    q('select id, ear_tag, birth_date, sex from animals where deleted_at is null'),
    q('select id, birth_date from births where deleted_at is null'),
    q('select id, birth_id, animal_key, sex, stillborn, birth_weight_kg from birth_offspring where deleted_at is null'),
    q('select animal_id, offspring_id, weigh_date, weight_kg, updated_at from animal_weights where deleted_at is null'),
    q("select animal_id, estimate_date, method, basis, weight_kg, girth_cm, updated_at from carcass_estimates where deleted_at is null and kind = 'gewicht'"),
  ])
  const s = (v: unknown) => (v == null ? null : String(v))
  return buildWeights(
    {
      animals: animals.map((a) => ({ id: String(a.id), ear_tag: String(a.ear_tag), birth_date: isoDate(a.birth_date), sex: (a.sex as 'w' | 'm' | null) ?? null })),
      births: births.map((b) => ({ id: String(b.id), birth_date: isoDate(b.birth_date)! })),
      offspring: offspring.map((o) => ({ id: String(o.id), birth_id: String(o.birth_id), animal_key: s(o.animal_key), sex: (o.sex as 'w' | 'm' | null) ?? null, stillborn: Boolean(o.stillborn), birth_weight_kg: num(o.birth_weight_kg) })),
      weights: weights.map((w) => ({ animal_id: s(w.animal_id), offspring_id: s(w.offspring_id), weigh_date: isoDate(w.weigh_date)!, weight_kg: num(w.weight_kg) ?? 0, updated_at: stamp(w.updated_at) })),
      estimates: estimates.map((e) => ({
        animal_id: String(e.animal_id),
        estimate_date: isoDate(e.estimate_date)!,
        method: (e.method as 'messband' | 'auge' | null) ?? null,
        basis: (e.basis as 'lg' | 'sg' | null) ?? null,
        weight_kg: num(e.weight_kg),
        girth_cm: num(e.girth_cm),
        updated_at: stamp(e.updated_at),
      })),
    },
    today,
  )
}

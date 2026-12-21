// Maske «Rinder messen» (pages/Messen.tsx): welche Tiere stehen in der Liste, und was beim Zurückkommen (z.B. von der
// Tier-Info) noch da ist. Rein, damit es sich testen lässt.

import type { PGlite } from '@electric-sql/pglite'
import type { Animal } from '../types'
import type { WeightMethod } from './carcassValue'
import type { Measurement } from './weights'

/** Tiere mit Abkalbung oder Laktation (Geburt erfasst, Laktationsabschluss oder Milchprüfung). */
export async function loadCalvedIds(pg: PGlite): Promise<Set<string>> {
  const { rows } = await pg.query<{ id: string }>(
    `select dam_id as id from births where deleted_at is null
     union select animal_id from lactations where deleted_at is null and animal_id is not null
     union select animal_id from milk_tests where deleted_at is null and animal_id is not null and (calving_date is not null or lactation_number is not null)`,
  )
  return new Set(rows.map((r) => String(r.id)))
}

const collator = new Intl.Collator('de', { numeric: true })
const byNr = (a: Animal, b: Animal) => collator.compare(a.lauf_nr ?? '￿', b.lauf_nr ?? '￿') || collator.compare(a.ear_tag, b.ear_tag)

/** Zeilen der Maske: zuerst die von Hand oder mit dem Lesegerät dazugenommenen (neuestes zuoberst), dann ohne Gruppe
 * alle weiblichen Tiere ohne Abkalbung, sonst alle Tiere der Gruppe, nach Laufnummer. `animals` = aktive Tiere. */
export function measureList(animals: readonly Animal[], o: { group: string; calved: ReadonlySet<string>; groupOf: (id: string) => string | null; extra: readonly string[] }): Animal[] {
  const byId = new Map(animals.map((a) => [a.id, a]))
  const added = o.extra.flatMap((id) => byId.get(id) ?? [])
  const rest = animals.filter((a) => !o.extra.includes(a.id) && (o.group ? o.groupOf(a.id) === o.group : a.sex === 'w' && !o.calved.has(a.id))).sort(byNr)
  return [...added, ...rest]
}

/** Eintrag dieses Tags und dieser Methode (den speichern ändert), sonst null. */
export function entryFor(measurements: readonly Measurement[] | undefined, date: string, method: WeightMethod): Measurement | null {
  // sortiert nach Erfassungszeit innerhalb von Tag und Methode: der letzte zählt
  return measurements?.filter((m) => m.date === date && m.method === method).at(-1) ?? null
}

/** Letztes bekanntes Gewicht ausser dem, das gerade erfasst oder geändert wird. */
export function previousWeight(measurements: readonly Measurement[] | undefined, date: string, method: WeightMethod): Measurement | null {
  return measurements?.filter((m) => !(m.date === date && m.method === method)).at(-1) ?? null
}

/** Wert, wie er im Eingabefeld steht: cm beim Messband, sonst kg. */
export const fieldText = (m: Measurement, method: WeightMethod): string => String(method === 'messband' ? (m.girthCm ?? '') : m.kg)

export const draftKey = (date: string, method: WeightMethod, animalId: string) => `${date}|${method}|${animalId}`

export interface MeasureSession {
  date: string
  method: WeightMethod
  /** Tiergruppe oder '' (Rinder ohne Abkalbung) */
  group: string
  extra: string[]
  /** Getipptes, noch nicht Gespeichertes (draftKey) */
  drafts: Record<string, string>
}

type Store = Pick<Storage, 'getItem' | 'setItem'>
const browser = (): Store | null => {
  try {
    return sessionStorage
  } catch {
    return null
  }
}
const sessionKey = (moduleKey: string) => `fmis_${moduleKey}_messen`

/** Stand der Maske von heute, sonst die Vorgaben (ein neuer Tag beginnt mit dem heutigen Datum). */
export function readMeasureSession(moduleKey: string, today: string, store: Store | null = browser()): MeasureSession {
  const fresh: MeasureSession = { date: today, method: 'messband', group: '', extra: [], drafts: {} }
  try {
    const v = JSON.parse(store?.getItem(sessionKey(moduleKey)) ?? 'null') as (Partial<MeasureSession> & { day?: string }) | null
    if (!v || v.day !== today) return fresh
    return {
      date: typeof v.date === 'string' && v.date <= today ? v.date : today,
      method: v.method === 'waage' || v.method === 'auge' ? v.method : 'messband',
      group: typeof v.group === 'string' ? v.group : '',
      extra: Array.isArray(v.extra) ? v.extra.filter((x): x is string => typeof x === 'string') : [],
      drafts: v.drafts && typeof v.drafts === 'object' ? Object.fromEntries(Object.entries(v.drafts).filter((e) => typeof e[1] === 'string')) : {},
    }
  } catch {
    return fresh
  }
}

export function writeMeasureSession(moduleKey: string, today: string, s: MeasureSession, store: Store | null = browser()): void {
  try {
    store?.setItem(sessionKey(moduleKey), JSON.stringify({ day: today, ...s }))
  } catch {
    // nur bis zum Verlassen der Seite
  }
}

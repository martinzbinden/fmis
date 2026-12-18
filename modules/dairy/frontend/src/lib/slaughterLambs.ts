// Lämmer zum Schlachttermin (pages/SlaughterLambs.tsx): wer am Termin noch als
// Lamm zählt (jünger als 420 Tage) und was es als Lamm bzw. später als Schaf
// bringen würde — gegenübergestellt dem Abstammungsindex aus der Lämmer-Selektion.

import { normalizeWith, parseDeviceObject, type CalcSpec } from './calcSpec'

export interface SlaughterSettings {
  /** Preis Lämmer (LA T3), CHF je kg Schlachtgewicht */
  priceLamb: number
  /** Preis Schafe (SM T3), CHF je kg Schlachtgewicht */
  priceSheep: number
  /** erwartetes Schlachtgewicht ab dem Mindestalter, kg */
  carcassKg: number
  /** Mindestalter für das Schlachtgewicht, Monate */
  minAgeMonths: number
  /** Alter, ab dem ein Tier nicht mehr als Lamm zählt, Tage */
  lambMaxDays: number
  /** eigene Preise statt der Proviande-Wochenpreise (lib/proviandePrices.ts) */
  ownPrices?: boolean
}

export const DEFAULT_SLAUGHTER_SETTINGS: SlaughterSettings = {
  priceLamb: 13.4,
  priceSheep: 6.4,
  carcassKg: 22,
  minAgeMonths: 8,
  lambMaxDays: 420,
}

/** Rechenwerte (Modul tiere, lib/calcSettings.ts): «eigene Preise» als Feld mit Vorgabe nein. Gleiche Bedeutung wie in
 * lib/groupCompare.ts (eigener Satz, nicht zusammengelegt): priceLamb ≙ priceYoung, priceSheep ≙ priceAdult, carcassKg ≙
 * carcassYoung, minAgeMonths, lambMaxDays ≙ youngMaxDays, ownPrices. */
export type SlaughterCalc = Required<SlaughterSettings>
export const DEFAULT_SLAUGHTER_CALC: SlaughterCalc = { ...DEFAULT_SLAUGHTER_SETTINGS, ownPrices: false }

const acceptSlaughter = (key: string, v: unknown): boolean => (key === 'ownPrices' ? typeof v === 'boolean' : typeof v === 'number' && Number.isFinite(v) && v >= 0)

/** Bis 12.2026 lagen die Werte je Gerät unter diesem Schlüssel; nur noch für die einmalige Übernahme gelesen. */
export const deviceSlaughterKey = (moduleKey: string) => `${moduleKey}_slaughter_lambs`

export function parseDeviceSlaughter(raw: string | null): SlaughterCalc | null {
  const v = parseDeviceObject(raw)
  if (!v) return null
  const out = { ...DEFAULT_SLAUGHTER_CALC }
  for (const k of Object.keys(out) as (keyof SlaughterCalc)[]) if (acceptSlaughter(k, v[k])) (out as Record<string, unknown>)[k] = v[k]
  return out
}

/** Nur Grundwert der Tierart (eine Liste, ein Preis für alle). */
export const SLAUGHTER_SPEC: CalcSpec<SlaughterCalc> = {
  kind: 'slaughterLambs',
  label: 'Preise Schlachtlämmer',
  defaults: { sheep: DEFAULT_SLAUGHTER_CALC, cattle: DEFAULT_SLAUGHTER_CALC },
  accept: acceptSlaughter,
  normalize: normalizeWith<SlaughterCalc>(acceptSlaughter),
  baseOnly: true,
  deviceKey: deviceSlaughterKey,
  parseDevice: parseDeviceSlaughter,
}

const DAY = 86_400_000
const DAYS_PER_MONTH = 30.4375

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)

export interface SlaughterValue {
  /** Alter am Schlachttermin in Tagen */
  ageDays: number
  /** zählt am Termin als Lamm (jünger als lambMaxDays) */
  isLamb: boolean
  /** letzter Tag als Lamm */
  lambUntil: string
  /** Tage vom Termin bis zum Ende der Lamm-Zeit (negativ = schon vorbei) */
  daysLeftAsLamb: number
  /** Mindestalter erreicht (Schlachtgewicht ca. carcassKg) */
  ready: boolean
  /** Datum, an dem das Mindestalter erreicht ist */
  readyFrom: string
  /** Erlös am Termin (null = noch zu jung) */
  revenue: number | null
  /** Erlös als Schaf, falls das Tier über die Lamm-Zeit hinaus behalten wird */
  revenueAsSheep: number
}

export function slaughterValue(birthDate: string, slaughterDate: string, s: SlaughterSettings): SlaughterValue {
  const ageDays = daysBetween(birthDate, slaughterDate)
  const isLamb = ageDays < s.lambMaxDays
  const lambUntil = addDays(birthDate, s.lambMaxDays - 1)
  const readyDays = Math.ceil(s.minAgeMonths * DAYS_PER_MONTH)
  const ready = ageDays >= readyDays
  const asLamb = s.carcassKg * s.priceLamb
  const asSheep = s.carcassKg * s.priceSheep
  return {
    ageDays,
    isLamb,
    lambUntil,
    daysLeftAsLamb: daysBetween(slaughterDate, lambUntil),
    ready,
    readyFrom: addDays(birthDate, readyDays),
    revenue: ready ? round2(isLamb ? asLamb : asSheep) : null,
    revenueAsSheep: round2(asSheep),
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100
}

/** Für rankLambs: Altersgrenze in Monaten, die genau «jünger als lambMaxDays» abdeckt. */
export function lambMaxMonths(s: Pick<SlaughterSettings, 'lambMaxDays'>): number {
  return (s.lambMaxDays - 0.5) / DAYS_PER_MONTH
}

// Ampel der Tageszunahme (g/Tag) bei Lämmern und Kälbern (Seite Jungtiere, Tätigkeit «Wägen»): grün ab der Grenze
// «gut», rot unter der Grenze «tief», dazwischen gelb. Auf allen Geräten gleich: Grundwert der Tierart und Abweichung je
// Tiergruppe (Modul tiere, lib/calcSettings.ts); je Jungtier gelten die Werte seiner Gruppe (hooks/useCalcSet.ts).

import type { CalcSpec } from './calcSpec'

export interface GainLimits {
  /** ab hier grün (g/Tag) */
  good: number
  /** darunter rot (g/Tag) */
  low: number
}

export type GainSpecies = 'sheep' | 'cattle'

/** VORGABE UNBESTÄTIGT: Richtwerte, noch nicht mit dem Betrieb oder einer Beratungsstelle abgestimmt.
 * Schafe 250 / 150 g/Tag, Kälber 800 / 500 g/Tag. */
export const DEFAULT_GAIN_LIMITS: Record<GainSpecies, GainLimits> = {
  sheep: { good: 250, low: 150 },
  cattle: { good: 800, low: 500 },
}

export type GainLevel = 'gut' | 'mittel' | 'tief'

export function gainLevel(gain: number, limits: GainLimits): GainLevel {
  return gain >= limits.good ? 'gut' : gain < limits.low ? 'tief' : 'mittel'
}

/** Gespeicherte Werte prüfen: Zahlen 0–3000, «tief» höchstens «gut»; sonst die Vorgabe. */
export function normalizeLimits(raw: unknown, species: GainSpecies): GainLimits {
  const d = DEFAULT_GAIN_LIMITS[species]
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const n = (k: 'good' | 'low', fallback: number) => {
    const v = Number(o[k])
    return o[k] != null && o[k] !== '' && Number.isFinite(v) && v >= 0 && v <= 3000 ? Math.round(v) : fallback
  }
  const good = n('good', d.good)
  const low = n('low', d.low)
  return low <= good ? { good, low } : { ...d }
}

/** Gespeicherter Wert einer Grenze: ganze Zahl 0–3000. */
const acceptLimit = (_key: string, v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3000

/** Entwurf: gerundet, unbrauchbare Felder aus `fallback`; «tief» über «gut» → `fallback` (der Editor sperrt das schon). */
export function normalizeGainDraft(draft: GainLimits, fallback: GainLimits): GainLimits {
  const n = (v: number, f: number) => (Number.isFinite(v) && v >= 0 && v <= 3000 ? Math.round(v) : f)
  const good = n(draft.good, fallback.good)
  const low = n(draft.low, fallback.low)
  return low <= good ? { good, low } : { ...fallback }
}

export const gainLimitsInvalid = (l: GainLimits): string | null =>
  !Number.isFinite(l.good) || !Number.isFinite(l.low) ? 'Beide Grenzen ausfüllen.' : l.low > l.good ? '«rot unter» darf nicht höher sein als «grün ab».' : null

/** Bis 12.2026 lagen die Werte je Gerät unter diesem Schlüssel (je Tierart, für beide Module); nur noch für die
 * einmalige Übernahme gelesen. */
export const deviceGainKey = (species: GainSpecies) => `fmis.dairy.jungtiere.zunahme.${species}`

export function parseDeviceGain(raw: string | null, species: GainSpecies): GainLimits | null {
  if (raw == null) return null
  try {
    return normalizeLimits(JSON.parse(raw), species)
  } catch {
    return null
  }
}

export const GAIN_LIMITS_SPEC: CalcSpec<GainLimits> = {
  kind: 'gainLimits',
  label: 'Ampel Tageszunahme',
  defaults: DEFAULT_GAIN_LIMITS,
  accept: acceptLimit,
  normalize: normalizeGainDraft,
  invalid: gainLimitsInvalid,
  deviceKey: (_moduleKey, species) => deviceGainKey(species),
  parseDevice: parseDeviceGain,
}

export const isDefaultLimits = (l: GainLimits, species: GainSpecies) => l.good === DEFAULT_GAIN_LIMITS[species].good && l.low === DEFAULT_GAIN_LIMITS[species].low

/** Farben der Ampel: Tailwind-Klassen für Zahlen, Hex für die Grafik. */
export const LEVEL_CLASS: Record<GainLevel, string> = {
  gut: 'bg-green-100 text-green-900',
  mittel: 'bg-amber-100 text-amber-900',
  tief: 'bg-red-100 text-red-900',
}
export const LEVEL_COLOR: Record<GainLevel, string> = { gut: '#15803d', mittel: '#d97706', tief: '#dc2626' }

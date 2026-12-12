// Ampel der Tageszunahme (g/Tag) bei Lämmern und Kälbern (Seite Jungtiere, Tätigkeit «Wägen»): grün ab der Grenze
// «gut», rot unter der Grenze «tief», dazwischen gelb. Einstellung je Art, nur auf diesem Gerät (localStorage), wie die
// Einstellungen der Mastauswertung (livestock/lib/fattening.ts).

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

const key = (species: GainSpecies) => `fmis.dairy.jungtiere.zunahme.${species}`

export function loadGainLimits(species: GainSpecies): GainLimits {
  try {
    const raw = localStorage.getItem(key(species))
    return normalizeLimits(raw ? JSON.parse(raw) : null, species)
  } catch {
    return { ...DEFAULT_GAIN_LIMITS[species] }
  }
}

export function saveGainLimits(species: GainSpecies, l: GainLimits): void {
  try {
    localStorage.setItem(key(species), JSON.stringify(normalizeLimits(l, species)))
  } catch {
    // ohne Speicher (privates Fenster): gilt nur bis zum Neuladen
  }
}

export const isDefaultLimits = (l: GainLimits, species: GainSpecies) => l.good === DEFAULT_GAIN_LIMITS[species].good && l.low === DEFAULT_GAIN_LIMITS[species].low

/** Farben der Ampel: Tailwind-Klassen für Zahlen, Hex für die Grafik. */
export const LEVEL_CLASS: Record<GainLevel, string> = {
  gut: 'bg-green-100 text-green-900',
  mittel: 'bg-amber-100 text-amber-900',
  tief: 'bg-red-100 text-red-900',
}
export const LEVEL_COLOR: Record<GainLevel, string> = { gut: '#15803d', mittel: '#d97706', tief: '#dc2626' }

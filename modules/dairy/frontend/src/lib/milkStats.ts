// Laufende Statistik der Milchwägung eines Tages: Kennzahlen und Histogramm.

export type MilkDayStats = {
  /** Anzahl Plätze (Länge der Liste) */
  slots: number
  /** Anzahl gewogene Tiere (Wert > 0) */
  weighed: number
  /** Summe, auf 0.1 kg gerundet */
  totalKg: number
  /** Schnitt der gewogenen, auf 0.01 kg gerundet */
  avgKg: number | null
  minKg: number | null
  maxKg: number | null
}

export type MilkBin = {
  /** untere Grenze (inklusive) */
  from: number
  /** obere Grenze (exklusive) */
  to: number
  count: number
  /** kurze Beschriftung für die Achse, z.B. «1.0–1.5» oder «10–12» */
  label: string
}

/** Gewogen wie auf der Seite: Wert vorhanden und > 0. */
function weighedKg(v: number | string | null | undefined): number | null {
  if (v == null) return null
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}

export function milkDayStats(kgs: (number | string | null | undefined)[]): MilkDayStats {
  const vals = kgs.map(weighedKg).filter((n): n is number => n != null)
  const sum = vals.reduce((t, n) => t + n, 0)
  return {
    slots: kgs.length,
    weighed: vals.length,
    totalKg: Math.round(sum * 10) / 10,
    avgKg: vals.length ? Math.round((sum / vals.length) * 100) / 100 : null,
    minKg: vals.length ? Math.min(...vals) : null,
    maxKg: vals.length ? Math.max(...vals) : null,
  }
}

// Klassenbreiten in Hundertsteln kg: 0.1, 0.2, 0.5, 1, 2, 5, 10, 20
const WIDTHS = [10, 20, 50, 100, 200, 500, 1000, 2000]

/** Histogramm mit runden Klassenbreiten; Klassen sind [from, to). Gerechnet
 * wird in ganzen Hundertsteln, damit 0.1-Schritte nicht an Gleitkomma scheitern. */
export function milkHistogram(values: number[], maxBins = 8): MilkBin[] {
  const cents = values.filter((v) => Number.isFinite(v)).map((v) => Math.round(v * 100))
  if (!cents.length) return []
  const lo = Math.min(...cents)
  const hi = Math.max(...cents)
  // kleinste Breite mit höchstens maxBins Klassen, sonst die grösste
  const width = WIDTHS.find((w) => Math.floor(hi / w) - Math.floor(lo / w) + 1 <= maxBins) ?? WIDTHS[WIDTHS.length - 1]
  const first = Math.floor(lo / width)
  const last = Math.floor(hi / width)
  const counts = new Array<number>(last - first + 1).fill(0)
  for (const c of cents) counts[Math.floor(c / width) - first]++
  const digits = width % 100 === 0 ? 0 : 1
  return counts.map((count, i) => {
    const from = ((first + i) * width) / 100
    const to = ((first + i + 1) * width) / 100
    return { from, to, count, label: `${from.toFixed(digits)}–${to.toFixed(digits)}` }
  })
}

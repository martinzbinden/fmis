// Wägungen eines Tages (Jungtiere, Aktion «Wägen»): Gewicht, Tageszunahme mit Grundlage, Summe, Sortierung und
// Filter «ab … kg». Die Tageszunahme rechnet `gainAt` (lib/lambs.ts), mit Schätzung nur ohne echte Grundlage.

import { daysBetween } from './format'
import { gainAt, type GainResult, type Lamb } from './lambs'
import { segmentGainAt, type CurveSegment } from './lambCurve'

export interface WeighingRow<L extends Lamb = Lamb> {
  lamb: L
  date: string
  kg: number
  /** Erfassungszeit der Wägung (updated_at), sonst null */
  at: string | null
  /** Alter am Tag der Wägung */
  ageDays: number
  /** Zunahme seit Geburt bzw. der Grundlage von `gainAt` (Nebenangabe) */
  gain: GainResult | null
  /** Zunahme des letzten Abschnitts (vorherige Wägung bzw. Geburt → diese Wägung): Hauptzahl, wie die Grafik */
  seg: CurveSegment | null
}

/** Tage mit mindestens einer Wägung eines Jungtiers, neueste zuerst. */
export function weighingDates(lambs: Lamb[]): string[] {
  return [...new Set(lambs.flatMap((l) => l.weights.map((w) => w.date)))].sort().reverse()
}

/** Wägungen dieses Tages, je Tier die letzte (mehrere am selben Tag zählen nicht doppelt). */
export function weighingsOfDay<L extends Lamb>(lambs: L[], date: string): WeighingRow<L>[] {
  const rows: WeighingRow<L>[] = []
  for (const l of lambs) {
    const same = l.weights.filter((w) => w.date === date)
    const w = same[same.length - 1]
    if (!w) continue
    const ageDays = daysBetween(l.birthDate, date)
    if (ageDays < 0) continue
    rows.push({ lamb: l, date, kg: w.kg, at: w.at ?? null, ageDays, gain: gainAt(l, date, w.kg), seg: segmentGainAt(l, date) })
  }
  return rows
}

export type WeighingSort = 'kg' | 'gain' | 'recent'

/** Absteigend (schwerste / stärkste Zunahme / zuletzt erfasste zuerst) oder aufsteigend; ohne Zunahme zuletzt. */
export function sortWeighings<L extends Lamb>(rows: WeighingRow<L>[], by: WeighingSort, desc = true): WeighingRow<L>[] {
  const dir = desc ? -1 : 1
  if (by === 'recent') {
    // zuletzt erfasst: nach Erfassungszeit, ohne Zeit nach Reihenfolge der Liste (später = neuer)
    const idx = new Map(rows.map((r, i) => [r, i]))
    return [...rows].sort((a, b) => dir * ((a.at ?? '').localeCompare(b.at ?? '') || idx.get(a)! - idx.get(b)!))
  }
  const val = (r: WeighingRow<L>) => (by === 'kg' ? r.kg : (r.seg?.gain ?? null))
  return [...rows].sort((a, b) => {
    const x = val(a)
    const y = val(b)
    if (x == null && y == null) return 0
    if (x == null) return 1
    if (y == null) return -1
    return (x - y) * dir
  })
}

/** Schnellfilter «ab … kg»: nur Wägungen ab diesem Gewicht (leer oder ungültig = alle). */
export function atLeastKg<L extends Lamb>(rows: WeighingRow<L>[], minKg: number | null): WeighingRow<L>[] {
  return minKg != null && minKg > 0 ? rows.filter((r) => r.kg >= minKg) : rows
}

export interface WeighingSummary {
  n: number
  avgKg: number | null
  /** Ø Tageszunahme in g (letzter Abschnitt) über die Tiere mit Zunahme */
  avgGain: number | null
  nGain: number
  /** davon mit geschätztem Geburtsgewicht */
  nEstimated: number
}

export function summarize(rows: WeighingRow<Lamb>[]): WeighingSummary {
  const gains = rows.flatMap((r) => (r.seg ? [r.seg] : []))
  return {
    n: rows.length,
    avgKg: rows.length ? Math.round((rows.reduce((s, r) => s + r.kg, 0) / rows.length) * 10) / 10 : null,
    avgGain: gains.length ? Math.round(gains.reduce((s, g) => s + g.gain, 0) / gains.length) : null,
    nGain: gains.length,
    nEstimated: gains.filter((g) => g.estimated).length,
  }
}

/** Wortlaut der Grundlage einer Tageszunahme. */
export function basisText(g: GainResult, fmtDate: (d: string) => string): string {
  if (g.basis === 'geburt') return `seit Geburt (${g.fromKg} kg)`
  if (g.basis === 'waegung') return `seit Wägung am ${fmtDate(g.fromDate)} (${g.fromKg} kg)`
  const e = g.estimate!
  const woher = e.source === 'klasse' ? `Median von ${e.n} erfassten, gleiches Geschlecht und Wurfgrösse` : e.source === 'alle' ? `Median aller ${e.n} erfassten Geburtsgewichte` : 'Annahme der Mastauswertung, keine Geburtsgewichte erfasst'
  return `geschätzt: Geburtsgewicht ${String(e.kg).replace('.', ',')} kg (${woher})`
}

/** Wortlaut der Grundlage der Abschnitts-Zunahme: von der Geburt oder der vorherigen Wägung. */
export function segBasisText(s: CurveSegment, fmtDate: (d: string) => string): string {
  const kg = String(s.from.kg).replace('.', ',')
  if (s.from.kind === 'geburt') return s.estimated ? `seit Geburt, geschätzt (${kg} kg)` : `seit Geburt (${kg} kg)`
  return `seit Wägung am ${fmtDate(s.from.date)} (${kg} kg)`
}

/** Mütter der Lämmer (über die Geburt, `damId`), ohne Doppel; Lämmer ohne bekannte Mutter fehlen. */
export function damsOf(lambs: Pick<Lamb, 'damId'>[]): string[] {
  return [...new Set(lambs.flatMap((l) => (l.damId ? [l.damId] : [])))]
}

/** Vorgeschlagener Name einer neuen Merkliste der Mütter: «Lämmer weg 4.12.» (Tag der Wägungen). */
export function damListName(date: string, word = 'Lämmer'): string {
  return `${word} weg ${Number(date.slice(8, 10))}.${Number(date.slice(5, 7))}.`
}

// Verlaufsgrafik eines Jungtiers: Geburt (mit Geburtsgewicht, erfasst oder geschätzt) und alle Wägungen als Punkte,
// je Abschnitt die Tageszunahme. Reine Rechnung; gezeichnet wird in components/LambCurve.tsx.

import { addDays, daysBetween } from './format'
import type { BirthEstimate, Lamb } from './lambs'

export interface CurvePoint {
  date: string
  kg: number
  kind: 'geburt' | 'waegung' | 'vorschau'
  /** Geburtsgewicht nicht erfasst (Schätzung oder Vorgabe): hohler Punkt */
  estimated: boolean
}
export interface CurveSegment {
  from: CurvePoint
  to: CurvePoint
  days: number
  /** g/Tag */
  gain: number
  /** vom geschätzten Geburtsgewicht aus */
  estimated: boolean
  preview: boolean
}
export interface Curve {
  birthDate: string
  points: CurvePoint[]
  segments: CurveSegment[]
}

type CurveLamb = Pick<Lamb, 'birthDate' | 'birthWeight' | 'weights'> & { birthEstimate?: BirthEstimate | null }

/** Punkte und Abschnitte. `preview`: die noch nicht gespeicherte Wägung (gestrichelt). Mehrere Wägungen am selben
 * Tag: die letzte zählt; eine Wägung am Geburtstag ist das Geburtsgewicht, wenn keines erfasst ist. */
export function buildCurve(l: CurveLamb, preview?: { date: string; kg: number } | null): Curve {
  const pts: CurvePoint[] = []
  const weights = l.weights.filter((w) => w.date >= l.birthDate)
  const bornKg = l.birthWeight ?? weights.filter((w) => w.date === l.birthDate).pop()?.kg ?? null
  if (bornKg != null) pts.push({ date: l.birthDate, kg: bornKg, kind: 'geburt', estimated: false })
  else if (l.birthEstimate) pts.push({ date: l.birthDate, kg: l.birthEstimate.kg, kind: 'geburt', estimated: true })
  const byDate = new Map<string, CurvePoint>()
  for (const w of weights) {
    if (w.date === l.birthDate && pts.length > 0) continue
    byDate.set(w.date, { date: w.date, kg: w.kg, kind: 'waegung', estimated: false })
  }
  const previewOk = preview && preview.kg > 0 && preview.date >= l.birthDate && !(preview.date === l.birthDate && pts.length > 0)
  if (previewOk) byDate.set(preview.date, { date: preview.date, kg: preview.kg, kind: 'vorschau', estimated: false })
  pts.push(...[...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)))
  const segments: CurveSegment[] = []
  for (let i = 1; i < pts.length; i++) {
    const from = pts[i - 1]
    const to = pts[i]
    const days = daysBetween(from.date, to.date)
    if (days <= 0) continue
    segments.push({ from, to, days, gain: Math.round(((to.kg - from.kg) * 1000) / days), estimated: from.kind === 'geburt' && from.estimated, preview: to.kind === 'vorschau' })
  }
  return { birthDate: l.birthDate, points: pts, segments }
}

/** Zunahme des Abschnitts, der an diesem Tag endet (vorherige Wägung bzw. Geburt → diese Wägung): dieselbe Zahl wie
 * der Abschnitt in der Grafik. Null ohne Grundlage (keine frühere Wägung, kein Geburtsgewicht, keine Schätzung). */
export function segmentGainAt(l: CurveLamb, date: string): CurveSegment | null {
  const c = buildCurve({ ...l, weights: l.weights.filter((w) => w.date <= date) })
  return c.segments.find((s) => s.to.date === date) ?? null
}

/** Letzter Abschnitt der Kurve (für die kleine Fassung). */
export const lastSegment = (c: Curve): CurveSegment | null => c.segments[c.segments.length - 1] ?? null

/** Montage von `from` (mit, wenn selbst Montag) bis `to`. */
export function mondaysBetween(from: string, to: string): string[] {
  const out: string[] = []
  const dow = (new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7 // Montag = 0
  let d = dow === 0 ? from : addDays(from, 7 - dow)
  while (d <= to) {
    out.push(d)
    d = addDays(d, 7)
  }
  return out
}

/** ISO-Kalenderwoche eines Tages. */
export function isoWeek(iso: string): number {
  const d = new Date(`${iso}T00:00:00Z`)
  const day = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - day + 3) // Donnerstag derselben Woche
  const jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4))
  const jan4Day = (jan4.getUTCDay() + 6) % 7
  return 1 + Math.round(((d.getTime() - jan4.getTime()) / 86_400_000 - 3 + jan4Day) / 7)
}

/** Abstand der Alterstage-Marken (7, 14, 28, … Tage), so dass sie mindestens `minGapPx` auseinander stehen. */
export function ageStep(totalDays: number, widthPx: number, minGapPx: number): number {
  const steps = [7, 14, 28, 56, 91, 182, 364]
  const perDay = widthPx / Math.max(1, totalDays)
  return steps.find((s) => s * perDay >= minGapPx) ?? 364
}

export interface CurveBox {
  width: number
  height: number
  padL: number
  padR: number
  padT: number
  padB: number
  /** kleinster Abstand zweier KW-Beschriftungen in px */
  weekLabelGap?: number
  ageLabelGap?: number
}
export interface CurveLayout {
  pts: (CurvePoint & { x: number; y: number })[]
  segs: (CurveSegment & { x1: number; y1: number; x2: number; y2: number })[]
  weeks: { date: string; kw: number; x: number; label: boolean }[]
  ages: { day: number; x: number }[]
  minKg: number
  maxKg: number
  totalDays: number
}

/** Pixelpositionen: x nach Tagen seit Geburt (bis zum letzten Punkt, mindestens 7 Tage), y nach kg. */
export function layoutCurve(c: Curve, b: CurveBox): CurveLayout {
  const lastDate = c.points.length ? c.points[c.points.length - 1].date : c.birthDate
  const total = Math.max(7, daysBetween(c.birthDate, lastDate))
  const innerW = b.width - b.padL - b.padR
  const innerH = b.height - b.padT - b.padB
  const kgs = c.points.map((p) => p.kg)
  let lo = kgs.length ? Math.min(...kgs) : 0
  let hi = kgs.length ? Math.max(...kgs) : 1
  const span = Math.max(1, hi - lo)
  lo = Math.max(0, lo - span * 0.12)
  hi = hi + span * 0.12
  const x = (d: string) => b.padL + (daysBetween(c.birthDate, d) / total) * innerW
  const y = (kg: number) => b.padT + (1 - (kg - lo) / (hi - lo)) * innerH
  const pts = c.points.map((p) => ({ ...p, x: x(p.date), y: y(p.kg) }))
  const segs = c.segments.map((s) => ({ ...s, x1: x(s.from.date), y1: y(s.from.kg), x2: x(s.to.date), y2: y(s.to.kg) }))
  const mons = mondaysBetween(addDays(c.birthDate, 1), addDays(c.birthDate, total))
  // bei langen Verläufen nur jede n-te Woche beschriften (Platz)
  const every = Math.max(1, Math.ceil((b.weekLabelGap ?? 22) / ((innerW / total) * 7)))
  const weeks = mons.map((d, i) => ({ date: d, kw: isoWeek(d), x: x(d), label: i % every === 0 }))
  const step = ageStep(total, innerW, b.ageLabelGap ?? 30)
  const ages: CurveLayout['ages'] = []
  for (let d = step; d <= total; d += step) ages.push({ day: d, x: b.padL + (d / total) * innerW })
  return { pts, segs, weeks, ages, minKg: lo, maxKg: hi, totalDays: total }
}

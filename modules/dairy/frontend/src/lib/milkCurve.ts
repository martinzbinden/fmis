// Grosse Milchkurve der Tier-Info (components/MilkCurveSpark.tsx, Fassung 'full'): Achsen und Punkte in Pixeln.

import type { MilkCurvePoint } from './cardInfo'

export interface MilkCurveLayout {
  pts: (MilkCurvePoint & { x: number; y: number })[]
  /** Laktationstage unten */
  days: { day: number; x: number }[]
  /** Hilfslinien mit kg */
  levels: { kg: number; y: number }[]
  /** Unterkante der Fläche */
  bottom: number
  left: number
  right: number
}

const DAY_STEPS = [10, 20, 30, 50, 100, 200]
/** Schritt der Hilfslinien: 1, 2 oder 5 mal Zehnerpotenz, mit höchstens zwei Linien unter dem Höchstwert */
export function kgStep(max: number): number {
  if (!(max > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(max / 2))
  return [1, 2, 5, 10].map((f) => f * p).find((s) => max / s < 3) ?? 10 * p
}

/** `untilDay`: heutiger Laktationstag; die Kurve endet links davon, wenn die letzte Wägung zurückliegt. */
export function milkCurveLayout(points: MilkCurvePoint[], box: { width: number; height: number; untilDay?: number | null }): MilkCurveLayout {
  const left = 24
  const right = box.width - 8
  const top = 6
  const bottom = box.height - 16
  const maxDay = Math.max(30, box.untilDay ?? 0, ...points.map((p) => p.dim))
  const peak = Math.max(...points.map((p) => p.kg), 0)
  const maxKg = peak * 1.1 || 1
  const x = (d: number) => left + (Math.max(0, d) / maxDay) * (right - left)
  const y = (kg: number) => bottom - (kg / maxKg) * (bottom - top)
  // Beschriftung «100» braucht rund 22 px: Schritt so, dass sie mindestens 44 px auseinander stehen
  const step = DAY_STEPS.find((s) => (s / maxDay) * (right - left) >= 44) ?? 400
  const days: MilkCurveLayout['days'] = []
  for (let d = 0; d <= maxDay; d += step) days.push({ day: d, x: x(d) })
  const ks = kgStep(maxKg)
  const levels: MilkCurveLayout['levels'] = []
  for (let i = 1; i * ks <= maxKg; i++) levels.push({ kg: Math.round(i * ks * 100) / 100, y: y(i * ks) })
  return { pts: points.map((p) => ({ ...p, x: x(p.dim), y: y(p.kg) })), days, levels, bottom, left, right }
}

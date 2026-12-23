import { describe, expect, it } from 'vitest'
import { kgStep, milkCurveLayout } from './milkCurve'
import type { MilkCurvePoint } from './cardInfo'

const p = (dim: number, kg: number, official = true): MilkCurvePoint => ({ date: `d${dim}`, dim, kg, official })

describe('milkCurveLayout', () => {
  const box = { width: 327, height: 84 }
  it('Achse reicht bis heute, die Kurve endet vorher', () => {
    const l = milkCurveLayout([p(20, 2), p(60, 1.5)], { ...box, untilDay: 120 })
    expect(l.pts[1].x).toBeCloseTo(l.left + (l.right - l.left) / 2)
    expect(l.pts[0].y).toBeLessThan(l.pts[1].y)
    for (const q of l.pts) expect(q.y).toBeLessThanOrEqual(l.bottom)
  })
  it('Tage stehen mindestens 44 px auseinander, auch bei langer Laktation', () => {
    for (const until of [5, 45, 190, 305, 700]) {
      const { days } = milkCurveLayout([p(3, 20)], { ...box, untilDay: until })
      expect(days[0].day).toBe(0)
      for (let i = 1; i < days.length; i++) expect(days[i].x - days[i - 1].x).toBeGreaterThanOrEqual(43.9)
    }
  })
  it('höchstens zwei Hilfslinien, runde Schritte für Schaf und Kuh', () => {
    expect(kgStep(2.2)).toBe(1)
    expect(kgStep(35)).toBe(20)
    expect(kgStep(0)).toBe(1)
    for (const kg of [0.6, 1.4, 2.6, 9, 24, 38, 61]) {
      const n = milkCurveLayout([p(10, kg)], box).levels.length
      expect(n, String(kg)).toBeGreaterThanOrEqual(1)
      expect(n, String(kg)).toBeLessThanOrEqual(2)
    }
  })
})

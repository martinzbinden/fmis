import { describe, expect, it } from 'vitest'
import { ageStep, buildCurve, isoWeek, layoutCurve, lastSegment, mondaysBetween } from './lambCurve'
import { DEFAULT_GAIN_LIMITS, gainLevel, normalizeLimits } from './lambGainLimits'

const lamb = (over: Partial<Parameters<typeof buildCurve>[0]> = {}) => ({
  birthDate: '2026-11-02', // Montag
  birthWeight: 4 as number | null,
  weights: [
    { date: '2026-11-16', kg: 8 },
    { date: '2026-11-30', kg: 13 },
  ],
  ...over,
})

describe('buildCurve', () => {
  it('Geburt, Wägungen und Zunahme je Abschnitt', () => {
    const c = buildCurve(lamb())
    expect(c.points.map((p) => [p.kind, p.kg])).toEqual([['geburt', 4], ['waegung', 8], ['waegung', 13]])
    expect(c.segments.map((s) => s.gain)).toEqual([286, 357])
    expect(c.segments.every((s) => !s.estimated)).toBe(true)
    expect(lastSegment(c)?.gain).toBe(357)
  })
  it('geschätztes Geburtsgewicht: hohler Punkt, Abschnitt «geschätzt»', () => {
    const c = buildCurve(lamb({ birthWeight: null, birthEstimate: { kg: 4.5, source: 'alle', n: 3 } }))
    expect(c.points[0]).toMatchObject({ kind: 'geburt', kg: 4.5, estimated: true })
    expect(c.segments[0].estimated).toBe(true)
    expect(c.segments[1].estimated).toBe(false)
  })
  it('ohne Geburtsgewicht und ohne Schätzung beginnt die Kurve bei der ersten Wägung', () => {
    const c = buildCurve(lamb({ birthWeight: null, birthEstimate: null }))
    expect(c.points).toHaveLength(2)
    expect(c.segments).toHaveLength(1)
  })
  it('Wägung am Geburtstag ist das Geburtsgewicht und kommt nicht doppelt', () => {
    const c = buildCurve(lamb({ birthWeight: null, weights: [{ date: '2026-11-02', kg: 4.2 }, { date: '2026-11-16', kg: 8 }] }))
    expect(c.points.map((p) => p.kind)).toEqual(['geburt', 'waegung'])
    expect(c.points[0]).toMatchObject({ kg: 4.2, estimated: false })
  })
  it('Vorschau zählt als letzter Punkt, gestrichelt markiert', () => {
    const c = buildCurve(lamb(), { date: '2026-12-07', kg: 16 })
    const s = lastSegment(c)!
    expect(s.preview).toBe(true)
    expect(s.gain).toBe(Math.round((3 * 1000) / 7))
  })
  it('Vorschau am Tag einer vorhandenen Wägung ersetzt sie; ohne Gewicht keine Vorschau', () => {
    const c = buildCurve(lamb(), { date: '2026-11-30', kg: 12 })
    expect(c.points[c.points.length - 1]).toMatchObject({ kind: 'vorschau', kg: 12 })
    expect(buildCurve(lamb(), { date: '2026-12-07', kg: 0 }).points).toHaveLength(3)
  })
  it('mehrere Wägungen am selben Tag: die letzte zählt', () => {
    const c = buildCurve(lamb({ weights: [{ date: '2026-11-16', kg: 7 }, { date: '2026-11-16', kg: 8 }] }))
    expect(c.points[1].kg).toBe(8)
  })
})

describe('Kalender', () => {
  it('Montage und Kalenderwochen', () => {
    expect(mondaysBetween('2026-11-02', '2026-11-23')).toEqual(['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'])
    expect(mondaysBetween('2026-11-03', '2026-11-09')).toEqual(['2026-11-09'])
    expect(isoWeek('2026-01-01')).toBe(1)
    expect(isoWeek('2026-12-31')).toBe(53)
    expect(isoWeek('2024-12-30')).toBe(1)
    expect(isoWeek('2021-01-03')).toBe(53)
    expect(isoWeek('2026-11-02')).toBe(45)
  })
  it('Alterstage-Marken nach Platz', () => {
    expect(ageStep(35, 300, 30)).toBe(7)
    expect(ageStep(200, 300, 30)).toBe(28)
    expect(ageStep(365, 100, 30)).toBe(182)
  })
})

describe('layoutCurve', () => {
  const box = { width: 340, height: 140, padL: 28, padR: 10, padT: 10, padB: 26 }
  it('Punkte liegen im Rahmen, Wochen wöchentlich, Geburt links', () => {
    const l = layoutCurve(buildCurve(lamb()), box)
    expect(l.pts[0].x).toBe(28)
    expect(l.pts[l.pts.length - 1].x).toBeCloseTo(330)
    for (const p of l.pts) {
      expect(p.y).toBeGreaterThanOrEqual(box.padT)
      expect(p.y).toBeLessThanOrEqual(box.height - box.padB)
    }
    expect(l.weeks.map((w) => w.date)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'])
    expect(l.weeks.every((w) => w.label)).toBe(true)
    expect(l.ages.map((a) => a.day)).toEqual([7, 14, 21, 28])
  })
  it('lange Verläufe: Beschriftung dünnt aus, Raster bleibt wöchentlich', () => {
    const c = buildCurve(lamb({ weights: [{ date: '2027-04-12', kg: 40 }] }))
    const l = layoutCurve(c, box)
    expect(l.weeks.length).toBeGreaterThan(20)
    expect(l.weeks.filter((w) => w.label).length).toBeLessThan(l.weeks.length)
  })
  it('einzelner Punkt rechnet ohne Fehler', () => {
    const l = layoutCurve(buildCurve(lamb({ weights: [] })), box)
    expect(l.pts).toHaveLength(1)
    expect(Number.isFinite(l.pts[0].y)).toBe(true)
  })
})

describe('Ampel', () => {
  it('Schafe 250/150, Kälber 800/500', () => {
    const s = DEFAULT_GAIN_LIMITS.sheep
    expect([gainLevel(250, s), gainLevel(249, s), gainLevel(150, s), gainLevel(149, s)]).toEqual(['gut', 'mittel', 'mittel', 'tief'])
    const k = DEFAULT_GAIN_LIMITS.cattle
    expect([gainLevel(800, k), gainLevel(499, k)]).toEqual(['gut', 'tief'])
  })
  it('ungültige Einstellungen fallen auf die Vorgabe zurück', () => {
    expect(normalizeLimits({ good: 100, low: 200 }, 'sheep')).toEqual(DEFAULT_GAIN_LIMITS.sheep)
    expect(normalizeLimits({ good: '300', low: 180 }, 'sheep')).toEqual({ good: 300, low: 180 })
    expect(normalizeLimits(null, 'cattle')).toEqual(DEFAULT_GAIN_LIMITS.cattle)
  })
})

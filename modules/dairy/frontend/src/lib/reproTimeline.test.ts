import { describe, expect, it } from 'vitest'
import type { BoardCard } from './board'
import { dayMonth, layoutTimeline, reproMarks, servicePlan, textWidth, zoneTip, type ReproInput, type TimelineItem } from './reproTimeline'

const TODAY = '2026-12-16'
const RULES = { erstkalbenMonate: 24, besamenAbTage: 45 }

const item = (date: string, label: string, priority: number, sub = '1.1.'): TimelineItem => ({ date, label, sub, priority })

describe('layoutTimeline', () => {
  const items = [item('2026-03-01', 'Ablammung', 4), item('2026-10-01', '1. Belegung', 6), item('2026-10-08', '2. Belegung', 2), item('2026-12-10', 'trächtig', 3), item('2026-12-16', 'heute', 1), item('2027-03-07', 'Termin', 0)]
  it('lineare Lage in der Breite', () => {
    const { points } = layoutTimeline(items, 327)
    expect(points[0].x).toBe(10)
    expect(points.at(-1)!.x).toBe(317)
    for (let i = 1; i < points.length; i++) expect(points[i].x).toBeGreaterThanOrEqual(points[i - 1].x)
  })
  it('Beschriftungen überlappen nie und bleiben im Bild', () => {
    for (const width of [140, 240, 327, 480]) {
      const shown = layoutTimeline(items, width).points.filter((p) => p.textX != null).map((p) => ({ from: p.textX! - textWidth(p.item) / 2, to: p.textX! + textWidth(p.item) / 2 })).sort((a, b) => a.from - b.from)
      expect(shown.length).toBeGreaterThan(0)
      expect(shown[0].from).toBeGreaterThanOrEqual(-0.01)
      expect(shown.at(-1)!.to).toBeLessThanOrEqual(width + 0.01)
      for (let i = 1; i < shown.length; i++) expect(shown[i].from - shown[i - 1].to).toBeGreaterThanOrEqual(3.99)
    }
  })
  it('bei Platzmangel gewinnt das Wichtigere', () => {
    const label = (w: number) => layoutTimeline(items, w).points.filter((p) => p.textX != null).map((p) => p.item.label)
    expect(label(327)).toContain('Termin')
    expect(label(327)).toContain('heute')
    // sechs Tage vor heute: die Untersuchung verliert die Beschriftung, die Marke bleibt
    expect(label(327)).not.toContain('trächtig')
    expect(layoutTimeline(items, 327).points).toHaveLength(6)
    expect(label(60)).toEqual(['Termin'])
  })
  it('Tippflächen decken die Breite, sind mindestens 44 px breit und enthalten jede Marke einmal', () => {
    for (const width of [60, 240, 327]) {
      const { zones } = layoutTimeline(items, width)
      expect(zones[0].left).toBe(0)
      expect(zones.reduce((s, z) => s + z.width, 0)).toBeCloseTo(width)
      for (const z of zones) expect(z.width).toBeGreaterThanOrEqual(44)
      expect(zones.flatMap((z) => z.items)).toHaveLength(items.length)
    }
  })
  it('leer und nur ein Tag', () => {
    expect(layoutTimeline([], 327)).toEqual({ points: [], zones: [] })
    expect(layoutTimeline([item(TODAY, 'heute', 1)], 300).points[0].x).toBe(150)
  })
})

const card = (p: Partial<BoardCard>) => ({ sex: 'w', birthDate: '2022-01-10', lastBirth: null, lactationStart: null, lastService: null, pregnancy: null, expectedBirth: null, choice: null, cullMark: null, ...p }) as BoardCard
const mating = (id: string, service_date: string) => ({ id, service_date, service_to: null, kind: 'natursprung' as const, sire_name: 'Testbock', sire_ear_tag: 'CH999900000019', sire_breed: null })
const check = (id: string, check_date: string, result: 'ja' | 'nein' | 'unsicher') => ({ id, check_date, result, method: 'ultraschall' as const, examiner: null, weeks: null })
const input = (p: Partial<ReproInput> & { card: BoardCard }): ReproInput => ({ species: 'sheep', today: TODAY, births: [], matings: [], checks: [], rules: null, calving: 'Ablammung', ...p })

describe('reproMarks', () => {
  const pregnant = card({ lastBirth: '2026-03-01', lastService: { date: '2026-10-08', to: null, kind: 'natursprung', sire: 'Testbock', daysAgo: 69 }, expectedBirth: '2027-03-07', pregnancy: { result: 'ja', date: '2026-11-20', method: 'ultraschall', examiner: null, weeks: null } })
  it('Geburt, Belegungen, Untersuchung, heute und Termin in dieser Reihenfolge', () => {
    const m = reproMarks(input({ card: pregnant, matings: [mating('2', '2026-10-08'), mating('1', '2026-10-01'), mating('alt', '2025-10-01')], checks: [check('c', '2026-11-20', 'ja'), check('alt', '2025-12-01', 'ja')] }))
    expect(m.map((x) => x.kind)).toEqual(['geburt', 'belegung', 'belegung', 'untersuchung', 'heute', 'termin'])
    expect(m[3]).toMatchObject({ label: 'trächtig', tone: 'good' })
    expect(m[5]).toMatchObject({ sub: '7.3.27', tone: 'good' })
    // die letzte Belegung ist wichtiger als die frühere
    expect(m[2].priority).toBeLessThan(m[1].priority)
  })
  it('Tragzeit-Hinweis der Vaterrasse bleibt (Marke und Info)', () => {
    const c = card({ lastBirth: '2026-01-01', lastService: { date: '2026-04-01', to: null, kind: 'kb', sire: 'Teststier', daysAgo: 259 }, expectedBirth: '2027-01-09', gestationShift: { breed: 'XX', days: 7, mean: 290, n: 4 } })
    const due = reproMarks(input({ card: c, species: 'cattle', calving: 'Abkalbung' })).find((x) => x.kind === 'termin')!
    expect(due.sub).toBe('9.1.27 (+7 T.)')
    expect(due.tip.rows).toContainEqual({ label: 'Eher', value: '16.01.2027' })
    expect(due.tip.note).toContain('Vaterrasse XX')
  })
  it('offenes Rind: «besamen ab» statt Termin; ausgeschlossen und bei Schafen nicht', () => {
    const heifer = card({ birthDate: '2025-12-01' })
    const m = reproMarks(input({ card: heifer, species: 'cattle', rules: RULES, calving: 'Abkalbung' }))
    expect(m.map((x) => x.kind)).toEqual(['heute', 'besamen'])
    expect(servicePlan(heifer, 'cattle', RULES, TODAY)).toMatchObject({ target: '2027-02-21', firstCalvingMonths: 24 })
    expect(servicePlan(card({ birthDate: '2025-12-01', cullMark: 'schlachten' }), 'cattle', RULES, TODAY)).toBeNull()
    expect(servicePlan(heifer, 'sheep', RULES, TODAY)).toBeNull()
  })
  it('ohne Angaben leer, männlich leer, abgegangen ohne heute und Termin', () => {
    expect(reproMarks(input({ card: card({}) }))).toEqual([])
    expect(reproMarks(input({ card: card({ sex: 'm', lastBirth: '2026-03-01' }) }))).toEqual([])
    expect(reproMarks(input({ card: pregnant, inactive: true })).map((x) => x.kind)).toEqual(['geburt'])
  })
  it('gemeinsame Tippfläche nennt alle Marken', () => {
    const t = zoneTip([{ tip: { title: 'A', rows: [{ label: 'x', value: '1' }] } }, { tip: { title: 'B', rows: [{ label: 'y', value: '2' }], note: 'n' } }])
    expect(t.title).toBe('A · B')
    expect(t.rows).toHaveLength(2)
    expect(t.note).toBe('n')
  })
  it('Datum mit Jahr nur in einem anderen Jahr', () => {
    expect(dayMonth('2026-03-01', TODAY)).toBe('1.3.')
    expect(dayMonth('2027-03-01', TODAY)).toBe('1.3.27')
  })
})

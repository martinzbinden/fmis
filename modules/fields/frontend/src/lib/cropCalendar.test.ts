import { describe, expect, it } from 'vitest'
import { datePos, monthBars, monthIndex, todayPos, usualPeriod, windowMonths, WINDOW_MONTHS, type MonthDecl } from './cropCalendar'

const decl = (kultur_code: string, kultur_name_de: string | null, extra: Partial<MonthDecl> = {}): MonthDecl => ({
  id: `${kultur_code}-${extra.sequence_in_year ?? 1}`,
  jahr: 2026,
  sequence_in_year: 1,
  kultur_code,
  kultur_name_de,
  start_date: null,
  end_date: null,
  ...extra,
})

describe('usualPeriod', () => {
  it('Wintergetreide und Raps: Saat im Vorjahr', () => {
    expect(usualPeriod('513', 'Winterweizen')).toEqual({ sow: 10, harvest: 7, prevYear: true, known: true })
    expect(usualPeriod('516', 'Dinkel')).toMatchObject({ sow: 10, prevYear: true })
    expect(usualPeriod('502', 'Wintergerste')).toMatchObject({ sow: 10, harvest: 7, prevYear: true })
    expect(usualPeriod('527', 'Winterraps zur Speiseölgewinnung')).toMatchObject({ sow: 8, harvest: 7, prevYear: true })
  })
  it('Sommerkulturen im selben Jahr', () => {
    expect(usualPeriod('501', 'Sommergerste')).toMatchObject({ sow: 3, harvest: 8, prevYear: false })
    expect(usualPeriod('504', 'Hafer')).toMatchObject({ sow: 3, harvest: 8, prevYear: false })
    expect(usualPeriod('521', 'Silo- und Grünmais')).toMatchObject({ sow: 5, harvest: 9 })
    expect(usualPeriod('522', 'Körnermais')).toMatchObject({ sow: 5, harvest: 10 })
    expect(usualPeriod('524', 'Kartoffeln')).toMatchObject({ sow: 4, harvest: 9 })
    expect(usualPeriod('523', 'Zuckerrüben')).toMatchObject({ sow: 3, harvest: 10 })
    expect(usualPeriod('536', 'Eiweisserbsen zu Futterzwecken')).toMatchObject({ sow: 3, harvest: 7 })
    expect(usualPeriod('537', 'Ackerbohnen zu Futterzwecken')).toMatchObject({ sow: 3, harvest: 8 })
    expect(usualPeriod('528', 'Soja')).toMatchObject({ sow: 5, harvest: 9 })
    expect(usualPeriod('531', 'Sonnenblumen zur Speiseölgewinnung')).toMatchObject({ sow: 4, harvest: 9 })
  })
  it('Wiesen und Weiden ganzes Jahr, Unbekanntes grau', () => {
    expect(usualPeriod('601', 'Kunstwiesen (ohne Weiden)')).toEqual({ sow: 1, harvest: 12, prevYear: false, known: true })
    expect(usualPeriod('613', 'Übrige Dauerwiesen (ohne Weiden)')).toMatchObject({ sow: 1, harvest: 12, known: true })
    expect(usualPeriod('599', 'Rätselkultur')).toMatchObject({ sow: 1, harvest: 12, known: false })
    expect(usualPeriod('599', null).known).toBe(false)
    expect(usualPeriod('702', 'Reben').known).toBe(false)
  })
})

describe('Fenster Aug Vorjahr – Dez', () => {
  it('17 Monate mit Jahreswechsel nach Dezember', () => {
    const m = windowMonths(2026)
    expect(m).toHaveLength(WINDOW_MONTHS)
    expect(m[0]).toEqual({ y: 2025, month: 8, label: 'Aug' })
    expect(m[4]).toEqual({ y: 2025, month: 12, label: 'Dez' })
    expect(m[5]).toEqual({ y: 2026, month: 1, label: 'Jan' })
    expect(m[16]).toEqual({ y: 2026, month: 12, label: 'Dez' })
  })
  it('Monatsindex und Datum', () => {
    expect(monthIndex(2026, 2025, 8)).toBe(0)
    expect(monthIndex(2026, 2026, 1)).toBe(5)
    expect(datePos(2026, '2026-03-01')).toBe(monthIndex(2026, 2026, 3))
    expect(datePos(2026, '2026-03-31', true)).toBe(monthIndex(2026, 2026, 4))
    expect(datePos(2026, '2026-04-16')).toBeCloseTo(monthIndex(2026, 2026, 4) + 0.5)
    expect(datePos(2026, null)).toBeNull()
  })
  it('heute nur im Fenster', () => {
    expect(todayPos(2026, new Date(2026, 0, 1))).toBe(5)
    expect(todayPos(2026, new Date(2027, 0, 1))).toBeNull()
    expect(todayPos(2026, new Date(2025, 6, 31))).toBeNull()
  })
})

describe('monthBars', () => {
  it('ohne Daten: üblicher Zeitraum, Winterweizen ab Oktober Vorjahr', () => {
    const [b] = monthBars(2026, [decl('513', 'Winterweizen')])
    expect(b).toMatchObject({ start: 2, end: monthIndex(2026, 2026, 8), lane: 0, exact: false, partial: false, known: true, zf: false })
  })
  it('mit Saat und Ernte: genauer Zeitraum', () => {
    const [b] = monthBars(2026, [decl('521', 'Silo- und Grünmais', { start_date: '2026-05-01', end_date: '2026-09-30' })])
    expect(b.start).toBe(monthIndex(2026, 2026, 5))
    expect(b.end).toBe(monthIndex(2026, 2026, 10))
    expect(b.exact).toBe(true)
  })
  it('nur Saat erfasst: Ernte aus der Tabelle, als teilweise markiert', () => {
    const [b] = monthBars(2026, [decl('504', 'Hafer', { start_date: '2026-03-15' })])
    expect(b.partial).toBe(true)
    expect(b.end).toBe(monthIndex(2026, 2026, 9))
  })
  it('Zwischenfutter nach der Ernte in derselben Zeile, sonst ab August', () => {
    const bars = monthBars(2026, [decl('513', 'Winterweizen'), decl('699', 'Zwischenfutter', { sequence_in_year: 2 })])
    expect(bars[1]).toMatchObject({ zf: true, lane: 0, start: monthIndex(2026, 2026, 8), end: monthIndex(2026, 2026, 12) })
    // nach Körnermais (Ernte Oktober) kein Platz: ab August, zweite Zeile
    const mais = monthBars(2026, [decl('522', 'Körnermais'), decl('699', 'Zwischenfutter', { sequence_in_year: 2 })])
    expect(mais[1]).toMatchObject({ lane: 1, start: monthIndex(2026, 2026, 8) })
    // nach genauer Ernte am 20. Juli: ab da
    const exact = monthBars(2026, [decl('504', 'Hafer', { end_date: '2026-07-20' }), decl('699', 'Zwischenfutter', { sequence_in_year: 2 })])
    expect(exact[1].start).toBeCloseTo(monthIndex(2026, 2026, 7) + 20 / 31)
    expect(exact[1].lane).toBe(0)
  })
  it('nur Deklarationen des Jahres, ausserhalb des Fensters abgeschnitten', () => {
    expect(monthBars(2026, [decl('513', 'Winterweizen', { jahr: 2025 })])).toEqual([])
    const [b] = monthBars(2026, [decl('601', 'Kunstwiesen (ohne Weiden)', { start_date: '2024-04-01', end_date: '2027-03-31' })])
    expect(b).toMatchObject({ start: 0, end: WINDOW_MONTHS })
  })
  it('Ernte vor Saat wird nicht rückwärts gezeichnet', () => {
    const [b] = monthBars(2026, [decl('504', 'Hafer', { start_date: '2026-09-01' })])
    expect(b.end).toBeGreaterThan(b.start)
  })
})

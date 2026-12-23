import { describe, expect, it } from 'vitest'
import { activeLists, alertSummary, earTagParts, HIGHLIGHT_COLORS, highlightColors, highlightLegend, highlightMap, lastMilk, newAlerts } from './milkHighlight'

const lists = [
  { id: 'L1', name: 'Lämmer weg 4.12.' },
  { id: 'L2', name: 'Euter prüfen' },
  { id: 'L3', name: 'Nicht gewählt' },
]
const entries = [
  { list_id: 'L1', animal_id: 'A', done_at: null },
  { list_id: 'L1', animal_id: 'B', done_at: null },
  { list_id: 'L2', animal_id: 'B', done_at: null },
  { list_id: 'L3', animal_id: 'C', done_at: null },
  { list_id: 'L1', animal_id: 'D', done_at: '2026-12-05T00:00:00Z' },
]
const slots = [
  { id: 's1', position: 1, animal_id: 'X', label: '11' },
  { id: 's3', position: 3, animal_id: 'A', label: '2101' },
  { id: 's7', position: 7, animal_id: 'B', label: '2106' },
  { id: 's9', position: 9, animal_id: 'C', label: '2109' },
  { id: 's10', position: 10, animal_id: 'D', label: '2110' },
  { id: 's11', position: 11, animal_id: null },
]

describe('highlightMap', () => {
  it('markiert Tiere gewählter Listen, nicht abgehakte oder nicht gewählte', () => {
    const m = highlightMap(slots, lists, entries, ['L1', 'L2'])
    expect([...m.keys()].sort()).toEqual(['s3', 's7'])
    expect(m.get('s3')).toEqual(['Lämmer weg 4.12.'])
  })
  it('Tier auf zwei Listen: beide Namen', () => {
    expect(highlightMap(slots, lists, entries, ['L1', 'L2']).get('s7')).toEqual(['Lämmer weg 4.12.', 'Euter prüfen'])
  })
  it('gelöschte Liste (fehlt in lists) oder keine Wahl: nichts, kein Fehler', () => {
    expect(highlightMap(slots, lists.filter((l) => l.id !== 'L1'), entries, ['L1']).size).toBe(0)
    expect(highlightMap(slots, lists, entries, []).size).toBe(0)
    expect(activeLists(lists, ['gibt-es-nicht'])).toEqual([])
  })
})

describe('newAlerts', () => {
  const m = highlightMap(slots, lists, entries, ['L1'])
  it('meldet jedes Tier einmal je Bank', () => {
    const seen = new Set<string>()
    const first = newAlerts('bank1', slots, m, seen)
    expect(first.map((a) => a.text)).toEqual(['Platz 3: 2101 – Lämmer weg 4.12.', 'Platz 7: 2106 – Lämmer weg 4.12.'])
    first.forEach((a) => seen.add(a.key))
    expect(newAlerts('bank1', slots, m, seen)).toEqual([])
    expect(newAlerts('bank2', slots, m, seen)).toHaveLength(2)
  })
  it('fasst neue Hervorhebungen in einer Meldung zusammen', () => {
    expect(alertSummary([])).toBeNull()
    expect(alertSummary([{ position: 7 }])).toBe('★ 1 Hervorhebung: Platz 7')
    expect(alertSummary(newAlerts('bank3', slots, m, new Set()))).toBe('★ 2 Hervorhebungen: Platz 3, 7')
  })
})

describe('Tabelle: Farben, Legende, letzte Wägung, Ohrmarke', () => {
  it('Farben nach Reihenfolge der Listen', () => {
    const c = highlightColors([{ name: 'A' }, { name: 'B' }])
    expect(c.get('A')).toBe(HIGHLIGHT_COLORS[0])
    expect(c.get('B')).toBe(HIGHLIGHT_COLORS[1])
  })
  it('Legende je Liste mit Plätzen', () => {
    const slots = [{ id: 's1', position: 2, animal_id: 'a' }, { id: 's2', position: 5, animal_id: 'b' }]
    const m = new Map([['s1', ['A', 'B']], ['s2', ['B']]])
    expect(highlightLegend(slots, m, [{ name: 'A' }, { name: 'B' }, { name: 'C' }])).toEqual([
      { name: 'A', places: [2] },
      { name: 'B', places: [2, 5] },
      { name: 'C', places: [] },
    ])
  })
  it('letzte Wägung vor dem Tag', () => {
    const days = [{ date: '2026-12-01', kg: 1.2 }, { date: '2026-12-03', kg: 1.5 }, { date: '2026-12-05', kg: 1.9 }]
    expect(lastMilk(days, '2026-12-05')).toEqual({ date: '2026-12-03', kg: 1.5 })
    expect(lastMilk([], '2026-12-05')).toBeNull()
  })
  it('Ohrmarke in zwei Teilen', () => {
    expect(earTagParts('CH 1234.5678.9012')).toEqual({ head: '5678', tail: '9012' })
    expect(earTagParts('CH 98765432')).toEqual({ head: '9876', tail: '5432' })
    expect(earTagParts('')).toEqual({ head: '', tail: '' })
    // wie gespeichert: Schaf in der Langform und Rind ohne Prüfziffer (erfundene Nummern)
    expect(earTagParts('CH113900001305')).toEqual({ head: '9000', tail: '0130' })
    expect(earTagParts('CH120900000203')).toEqual({ head: '9000', tail: '0020' })
  })
})

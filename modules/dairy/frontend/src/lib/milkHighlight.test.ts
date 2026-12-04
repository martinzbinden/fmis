import { describe, expect, it } from 'vitest'
import { activeLists, highlightMap, highlightSummary, milkHistoryText, newAlerts } from './milkHighlight'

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

describe('highlightSummary', () => {
  const act = (ids: string[]) => activeLists(lists, ids)
  it('nennt die Plätze aufsteigend', () => {
    const m = highlightMap(slots, lists, entries, ['L1'])
    expect(highlightSummary(slots, m, act(['L1']))).toBe('Lämmer weg 4.12.: Platz 3, 7')
  })
  it('keine in dieser Staffel', () => {
    expect(highlightSummary([slots[0]], new Map(), act(['L1']))).toBe('Lämmer weg 4.12.: keine in dieser Staffel')
  })
  it('ohne gewählte Liste keine Zeile', () => {
    expect(highlightSummary(slots, new Map(), [])).toBeNull()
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
})

describe('milkHistoryText', () => {
  it('gestern und vorgestern', () => {
    const days = [{ date: '2026-12-03', kg: 1.4 }, { date: '2026-12-02', kg: 1.6 }]
    expect(milkHistoryText(days, '2026-12-04')).toBe('gestern 1.4 · vorgestern 1.6 kg')
  })
  it('älter mit Datum, höchstens drei, heutiger Tag zählt nicht', () => {
    const days = [{ date: '2026-12-04', kg: 9 }, { date: '2026-12-03', kg: 1.4 }, { date: '2026-12-01', kg: 1.5 }, { date: '2026-11-30', kg: 1.2 }, { date: '2026-11-29', kg: 1 }]
    expect(milkHistoryText(days, '2026-12-04')).toBe('gestern 1.4 · 1.12. 1.5 · 30.11. 1.2 kg')
  })
  it('nur eine Wägung: Kurzzeile; keine: null', () => {
    expect(milkHistoryText([{ date: '2026-12-03', kg: 1.44 }], '2026-12-05')).toBe('letzte: 1.4 kg (3.12.)')
    expect(milkHistoryText([], '2026-12-05')).toBeNull()
  })
})

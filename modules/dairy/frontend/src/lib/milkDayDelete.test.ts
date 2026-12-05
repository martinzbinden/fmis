import { describe, expect, it } from 'vitest'
import { daySummary, daySummaryText } from './milkDayDelete'

const banks = [
  { bank: { id: 'b1' }, slots: [{ id: 's1', milk_kg: 1.5 }, { id: 's2', milk_kg: '0.8' }, { id: 's3', milk_kg: null }] },
  { bank: { id: 'b2' }, slots: [{ id: 's4', milk_kg: 0 }] },
]

describe('daySummary', () => {
  it('zählt Bänke, Plätze und eingetragene Milchmengen', () => {
    expect(daySummary(banks)).toEqual({ banks: 2, places: 4, weights: 2, kg: 2.3 })
  })
  it('leerer Tag', () => {
    expect(daySummary([])).toEqual({ banks: 0, places: 0, weights: 0, kg: 0 })
  })
})

describe('daySummaryText', () => {
  it('nennt Mengen mit Summe', () => {
    expect(daySummaryText(daySummary(banks))).toBe('2 Bänke, 4 Plätze, 2 eingetragene Milchmengen (zusammen 2.3 kg)')
  })
  it('Einzahl, ohne Milchmenge keine Summe', () => {
    expect(daySummaryText({ banks: 1, places: 1, weights: 0, kg: 0 })).toBe('1 Bank, 1 Platz, 0 eingetragene Milchmengen')
  })
})

import { describe, expect, it } from 'vitest'
import { keepLifeFieldsFromStock, laufNrBeimImport, parseAdisFiles } from './importAdis'

/** Satz mit Feldern an den Spec-Positionen (1-basiert, inklusiv). */
function record(type: string, fields: [number, string][]): string {
  const chars = Array.from({ length: 140 }, () => ' ')
  type.split('').forEach((c, i) => (chars[i] = c))
  for (const [from, value] of fields) value.split('').forEach((c, i) => (chars[from - 1 + i] = c))
  return chars.join('')
}

const test = (type: string, date: string) =>
  record(type, [
    [23, 'CH113000000001'],
    [69, '20260130'],
    [77, ' 7'],
    [82, date],
    [90, ' 0.5'],
    [94, '5.94'],
    [98, '6.44'],
  ])

describe('parseAdisFiles Milchproben', () => {
  it('liest K03 (laufende Laktation) wie K33', () => {
    const parsed = parseAdisFiles([{ name: 'b1.K03', text: [test('K03', '20260925'), test('K03', '20260828')].join('\r\n') }], 'sheep')
    expect(parsed.milkTests.map((t) => [t.test_date, t.milk_kg, t.fat_pct, t.protein_pct])).toEqual([
      ['2026-09-25', 0.5, 5.94, 6.44],
      ['2026-08-28', 0.5, 5.94, 6.44],
    ])
  })
})

describe('keepLifeFieldsFromStock (Geburt und Tod folgen der TVD)', () => {
  const herdbook = { birth_date: '2024-03-01', exit_date: '2026-10-01', status: 'abgegangen' as const }

  it('keeps birth date, exit date and status of an animal already in stock', () => {
    const prev = { birth_date: new Date('2024-03-04T00:00:00Z'), exit_date: null, status: 'aktiv' }
    expect(keepLifeFieldsFromStock(herdbook, prev, true)).toEqual({ birth_date: '2024-03-04', exit_date: null, status: 'aktiv' })
  })

  it('fills only a missing birth date from the herd book', () => {
    const prev = { birth_date: null, exit_date: null, status: 'aktiv' }
    expect(keepLifeFieldsFromStock(herdbook, prev, true).birth_date).toBe('2024-03-01')
  })

  it('creates new animals as read, and does nothing when the herd book is the authority (cattle)', () => {
    expect(keepLifeFieldsFromStock(herdbook, undefined, true)).toEqual(herdbook)
    const prev = { birth_date: new Date('2024-03-04T00:00:00Z'), exit_date: null, status: 'aktiv' }
    expect(keepLifeFieldsFromStock(herdbook, prev, false)).toEqual(herdbook)
  })
})

describe('laufNrBeimImport (massgebend ist die SMG-Tierliste)', () => {
  it('behält die Laufnummer im FMIS und meldet eine abweichende im Export', () => {
    expect(laufNrBeimImport('102', '2102')).toEqual({ lauf_nr: '102', abweichend: true })
    expect(laufNrBeimImport('102', '102')).toEqual({ lauf_nr: '102', abweichend: false })
  })
  it('füllt nur eine fehlende Laufnummer', () => {
    expect(laufNrBeimImport(null, '2102')).toEqual({ lauf_nr: '2102', abweichend: false })
    expect(laufNrBeimImport('', ' 2102 ')).toEqual({ lauf_nr: '2102', abweichend: false })
    expect(laufNrBeimImport('102', null)).toEqual({ lauf_nr: '102', abweichend: false })
    expect(laufNrBeimImport(null, null)).toEqual({ lauf_nr: null, abweichend: false })
  })
})

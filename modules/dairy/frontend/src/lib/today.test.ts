import { describe, expect, it } from 'vitest'
import { expectedBirths } from './today'

const a = (id: string) => ({ id, ear_tag: `CH0000000${id}`, lauf_nr: id, name: null })

describe('expectedBirths', () => {
  it('Belegung + Tragzeit, ohne Geborene und «leer» Untersuchte', () => {
    const out = expectedBirths(
      {
        animals: [a('1'), a('2'), a('3'), a('4')],
        matings: [
          { animal_id: '1', service_date: '2026-06-10', service_to: '2026-06-20' }, // 7.–17.11.
          { animal_id: '2', service_date: '2026-06-05', service_to: null }, // schon geboren
          { animal_id: '3', service_date: '2026-06-05', service_to: null }, // leer
          { animal_id: '4', service_date: '2026-08-01', service_to: null }, // zu weit weg
        ],
        births: [{ dam_id: '2', birth_date: '2026-10-30' }],
        checks: [{ animal_id: '3', check_date: '2026-08-01', result: 'nein' }],
      },
      'sheep',
      '2026-11-01',
    )
    expect(out.map((e) => [e.animal.id, e.from, e.to])).toEqual([['1', '2026-11-07', '2026-11-17']])
  })

  it('überfällige bleiben 14 Tage stehen', () => {
    const input = { animals: [a('1')], matings: [{ animal_id: '1', service_date: '2026-05-25', service_to: null }], births: [], checks: [] }
    expect(expectedBirths(input, 'sheep', '2026-11-01')).toHaveLength(1) // 22.10.
    expect(expectedBirths(input, 'sheep', '2026-11-10')).toHaveLength(0)
  })

  // Tragzeit nach Vaterrasse (lib/gestationHint.ts): drei frühere Abkalbungen je 290 Tage nach der Belegung
  const history = {
    matings: ['k1', 'k2', 'k3'].map((id) => ({ animal_id: id, service_date: '2025-02-01', service_to: null, sire_breed: '60' })),
    births: ['k1', 'k2', 'k3'].map((id) => ({ dam_id: id, birth_date: '2025-11-18' })),
  }
  it('Rindvieh: Hinweis zur Vaterrasse, Termin bleibt bei 283 Tagen', () => {
    const input = {
      animals: [a('1'), a('2'), a('3')],
      matings: [
        ...history.matings,
        { animal_id: '1', service_date: '2026-03-30', service_to: null, sire_breed: '60' },
        { animal_id: '2', service_date: '2026-03-31', service_to: null, sire_breed: 'BS' }, // Rasse ohne Abkalbungen
        { animal_id: '3', service_date: '2026-03-25', service_to: '2026-04-05', sire_breed: '60' }, // Zeitraum
      ],
      births: history.births,
      checks: [],
    }
    const out = expectedBirths(input, 'cattle', '2026-12-28')
    expect(out.map((e) => [e.animal.id, e.from, e.shift ?? null])).toEqual([
      ['3', '2027-01-02', null],
      ['1', '2027-01-07', { breed: '60', days: 7, mean: 290, n: 3 }],
      ['2', '2027-01-08', null],
    ])
  })
  it('Schafe: nie ein Hinweis', () => {
    const input = { animals: [a('1')], matings: [...history.matings, { animal_id: '1', service_date: '2026-06-10', service_to: null, sire_breed: '60' }], births: history.births, checks: [] }
    const out = expectedBirths(input, 'sheep', '2026-11-01')
    expect(out).toHaveLength(1)
    expect(out[0].shift ?? null).toBeNull()
  })
})

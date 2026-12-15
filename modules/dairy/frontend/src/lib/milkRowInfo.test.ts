import { describe, expect, it } from 'vitest'
import { lactationText, litterInfo, litterText, type LitterInput } from './milkRowInfo'

const off = (id: string, birth_id: string, p: Partial<LitterInput['offspring'][number]> = {}) => ({
  id, birth_id, import_key: id, animal_key: null, sex: 'w' as const, stillborn: false, died_24h: false, died_on: null, birth_weight_kg: null, ...p,
})
const base: LitterInput = {
  births: [
    { id: 'g1', dam_id: 'm1', birth_date: '2025-11-01' },
    { id: 'g2', dam_id: 'm1', birth_date: '2026-11-01' },
  ],
  offspring: [off('alt', 'g1'), off('a', 'g2'), off('b', 'g2'), off('c', 'g2'), off('d', 'g2', { stillborn: true })],
  animals: [],
  weanings: [{ offspring_id: 'b', animal_id: null, wean_date: '2026-12-10' }],
  bucket: [{ offspring_id: 'c', animal_id: null, decision: 'eimer', decided_on: '2026-11-03' }],
}

describe('litterInfo', () => {
  it('zeigt den letzten Wurf: saugend, Eimer, abgesetzt, tot', () => {
    const l = litterInfo(base, '2026-12-15').get('m1')!
    expect(l.birthDate).toBe('2026-11-01')
    expect(l.young).toEqual(['saugt', 'eimer', 'weg', 'tot'])
    expect(litterText(l, true)).toBe('4 Lämmer beim letzten Wurf: 1 saugt, 1 am Eimer, 1 abgesetzt, 1 tot')
  })
  it('gilt am Tag der Wägung: späteres Absetzen und Verenden zählt noch nicht, der Absetztag schon', () => {
    const spaeter = { ...base, offspring: [off('a', 'g2', { died_on: '2026-12-12' }), off('b', 'g2')] }
    expect(litterInfo(spaeter, '2026-12-09').get('m1')!.young).toEqual(['saugt', 'saugt'])
    expect(litterInfo(spaeter, '2026-12-10').get('m1')!.young).toEqual(['saugt', 'weg'])
    expect(litterInfo(spaeter, '2026-12-12').get('m1')!.young).toEqual(['weg', 'tot'])
    // vor der zweiten Ablammung gilt der erste Wurf (über 120 Tage alt: saugt nicht mehr)
    expect(litterInfo(base, '2026-10-01').get('m1')!).toEqual({ birthDate: '2025-11-01', young: ['weg'] })
  })
  it('verkauftes Lamm ist weg, bis zum Abgang lief es noch mit', () => {
    const i: LitterInput = {
      ...base,
      offspring: [off('a', 'g2', { animal_key: 'CH99990071' })],
      weanings: [],
      animals: [{ id: 't', ear_tag: 'CH113999900712', lauf_nr: null, name: null, birth_date: '2026-11-01', sex: 'w', status: 'abgegangen', exit_date: '2026-12-05' }],
    }
    expect(litterInfo(i, '2026-12-04').get('m1')!.young).toEqual(['saugt'])
    expect(litterInfo(i, '2026-12-15').get('m1')!.young).toEqual(['weg'])
  })
  it('ohne erfasste Junge kein Eintrag; ein einzelnes abgesetztes Kalb', () => {
    expect(litterInfo({ ...base, offspring: [] }, '2026-12-15').size).toBe(0)
    expect(litterText({ birthDate: '2026-11-01', young: ['weg'] }, false)).toBe('1 Kalb beim letzten Wurf: keines saugt, 1 abgesetzt')
  })
})

it('lactationText nennt Niveaus und die neueste Zellzahl', () => {
  const l = (n: number, level: number, running = false) => ({ lactation_number: n, level, running, tests: 4 })
  expect(lactationText({ levels: [l(1, 0.95), l(2, 1.104, true)], scc: [{ lactation_number: 2, scc: 180, tests: 3 }] })).toMatch(/^Milch je Laktation in % der Herde: 1\. 95 %, 2\. 110 % \(läuft\)\. Zellzahl Ø 2\. Laktation 180.000$/)
  expect(lactationText({ levels: [], scc: [] })).toBe('')
})

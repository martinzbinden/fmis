import { describe, expect, it } from 'vitest'
import { agreement, classifyAgreement, compareRounds, examiners, fmtDuration, fromWeeks, groupRounds, isYoung, latestPregnancy, matchAnimals, monthsBetween, summarize, toWeeks, uniqueMatch } from './pregnancy'
import type { Animal } from '../types'

const a = (id: string, ear_tag: string, lauf_nr: string | null = null): Animal => ({
  id, ear_tag, lauf_nr, name: null, breed_code: null, birth_date: null, sex: 'w', status: 'aktiv', entry_date: null, exit_date: null, notes: null, updated_at: '', deleted_at: null,
})
const herd = [a('1', 'CH90008023', '7'), a('2', 'CH21718023', '12'), a('3', 'CH21725501', '23'), a('4', 'CH113900000700', '40')]

describe('Tier über die Ohrmarke finden', () => {
  it('findet nach den letzten Ziffern, auch bei Langform', () => {
    expect(matchAnimals(herd, '8023').map((x) => x.id)).toEqual(['1', '2'])
    expect(matchAnimals(herd, '08023').map((x) => x.id)).toEqual(['1'])
    expect(uniqueMatch(herd, '5501')?.id).toBe('3')
    expect(uniqueMatch(herd, '8023')).toBeNull()
  })
  it('zeigt bei halb eingetippter Nummer alle passenden Tiere und wählt erst bei ganzer Nummer', () => {
    const h = [a('1', 'CH90000160', '1300'), a('2', 'CH90005130'), a('3', 'CH90001130'), a('4', 'CH90003077')]
    expect(matchAnimals(h, '130').map((x) => x.id).sort()).toEqual(['1', '2', '3'])
    expect(uniqueMatch(h, '130')).toBeNull()
    expect(matchAnimals(h, '30').map((x) => x.id).sort()).toEqual(['2', '3', '4'])
    expect(uniqueMatch(h, '5130')?.id).toBe('2')
    expect(matchAnimals(h, '016').map((x) => x.id)).toEqual(['1'])
    expect(uniqueMatch(h, '016')).toBeNull()
    expect(uniqueMatch(h, '1300')?.id).toBe('1')
  })
  it('Rinder: die vier grossen Ziffern (vor der Prüfziffer) finden und wählen das Tier', () => {
    // erfundene Nummern: 9000.0020.3, 9000.0021.5, dazu ein Schaf 9000.0130
    const h = [a('r1', 'CH120900000203'), a('r2', 'CH120900000215'), a('s1', 'CH90000130')]
    expect(matchAnimals(h, '0020').map((x) => x.id)).toEqual(['r1'])
    expect(uniqueMatch(h, '0020')?.id).toBe('r1')
    expect(uniqueMatch(h, '0021')?.id).toBe('r2')
    expect(uniqueMatch(h, '0130')?.id).toBe('s1')
    // halb eingetippt: die grossen vier beginnen damit
    expect(matchAnimals(h, '002').map((x) => x.id)).toEqual(['r1', 'r2'])
    expect(uniqueMatch(h, '002')).toBeNull()
    // die letzten vier samt Prüfziffer sind nicht die grossen vier
    expect(matchAnimals(h, '0203')).toEqual([])
    // ganze Nummer samt Prüfziffer trifft weiterhin
    expect(uniqueMatch(h, '9000 0020 3')?.id).toBe('r1')
    expect(uniqueMatch(h, '120900000215')?.id).toBe('r2')
    expect(uniqueMatch(h, '00203')?.id).toBe('r1')
  })
  it('Rinder: gleiche grosse Ziffern bleiben mehrdeutig', () => {
    const h = [a('r1', 'CH120900000203'), a('r3', 'CH120900100204'), a('s2', 'CH90020020')]
    expect(matchAnimals(h, '0020').map((x) => x.id)).toEqual(['r1', 'r3', 's2'])
    expect(uniqueMatch(h, '0020')).toBeNull()
    expect(uniqueMatch(h, '00020')?.id).toBe('r1')
  })
  it('nimmt bei wenigen Ziffern auch die Laufnummer, wählt aber nicht automatisch', () => {
    expect(matchAnimals(herd, '12').map((x) => x.id)).toContain('2')
    expect(uniqueMatch(herd, '01')).toBeNull()
  })
  it('zählt je Tier den letzten Eintrag', () => {
    expect(summarize([
      { animal_id: '1', result: 'unsicher', recorded_at: '2026-10-28T08:00:00Z' },
      { animal_id: '1', result: 'ja', recorded_at: '2026-10-28T08:05:00Z' },
      { animal_id: '2', result: 'nein', recorded_at: '2026-10-28T08:01:00Z' },
    ])).toEqual({ ja: 1, nein: 1, unsicher: 0 })
  })
  it('fasst Durchgänge zusammen, neuester zuerst', () => {
    const c = (animal_id: string, result: 'ja' | 'nein', recorded_at: string, round_id: string | null, examiner: string | null) =>
      ({ animal_id, result, recorded_at, round_id, examiner, check_date: recorded_at.slice(0, 10), method: null, duration_unit: null })
    const checks = [
      c('1', 'ja', '2026-10-28T08:00:00Z', 'r1', 'Martin Zbinden'),
      c('2', 'nein', '2026-10-28T08:01:00Z', 'r1', 'Martin Zbinden'),
      c('1', 'nein', '2026-10-28T15:00:00Z', 'r2', 'Tierarzt'),
      c('3', 'ja', '2026-10-20T15:00:00Z', null, null),
    ]
    const r = groupRounds(checks)
    expect(r.map((x) => [x.id, x.count])).toEqual([['r2', 1], ['r1', 2], ['tag:2026-10-20', 1]])
    expect(r[1].results).toEqual({ ja: 1, nein: 1, unsicher: 0 })
    expect(examiners(checks)).toEqual(['Tierarzt', 'Martin Zbinden'])
  })
  it('rechnet Tage und Wochen um', () => {
    expect(toWeeks('45', 'tage')).toBeCloseTo(45 / 7)
    expect(fromWeeks(45 / 7, 'tage')).toBe('45')
    expect(toWeeks('8,5', 'wochen')).toBe(8.5)
    expect(toWeeks('', 'wochen')).toBeNull()
    expect(fmtDuration(45 / 7, 'tage')).toBe('45 T.')
    expect(fmtDuration(8, null)).toBe('8 Wo.')
  })
  it('stellt Durchgänge je Tier nebeneinander und markiert Abweichungen', () => {
    const c = (animal_id: string, result: 'ja' | 'nein' | 'unsicher', round_id: string, recorded_at = '2026-10-28T08:00:00Z') =>
      ({ animal_id, result, round_id, recorded_at, check_date: '2026-10-28', weeks: null, duration_unit: null })
    const rows = compareRounds([c('1', 'ja', 'a'), c('1', 'ja', 'b'), c('2', 'ja', 'a'), c('2', 'nein', 'b'), c('3', 'unsicher', 'b'), c('4', 'ja', 'x')], ['a', 'b'])
    expect(rows.map((r) => [r.animal_id, r.cells.map((x) => x?.result ?? '-').join(''), r.differs])).toEqual([
      ['1', 'jaja', false],
      ['2', 'janein', true],
      ['3', '-unsicher', false],
    ])
  })
})

describe('isYoung', () => {
  it('blendet Lämmer unter 7 Monaten am Stichtag aus', () => {
    expect(isYoung({ birth_date: '2026-04-01' }, '2026-10-28')).toBe(true)
    expect(isYoung({ birth_date: '2026-03-28' }, '2026-10-28')).toBe(false)
    expect(isYoung({ birth_date: '2025-01-06' }, '2026-10-28')).toBe(false)
    expect(isYoung({ birth_date: null }, '2026-10-28')).toBe(false)
  })
})

describe('latestPregnancy', () => {
  const c = (check_date: string, result: 'ja' | 'nein', method: 'auge' | 'ultraschall', recorded_at: string) => ({ check_date, result, method, recorded_at, examiner: null, weeks: null })
  it('nimmt das neueste Ergebnis nach der Geburt, am gleichen Tag die genauere Methode', () => {
    const checks = [c('2026-10-28', 'ja', 'ultraschall', '2026-10-28T15:00:00Z'), c('2026-10-28', 'nein', 'auge', '2026-10-28T16:00:00Z'), c('2025-10-01', 'nein', 'ultraschall', '2025-10-01T10:00:00Z')]
    expect(latestPregnancy(checks, '2026-01-10')?.result).toBe('ja')
    expect(latestPregnancy(checks.slice(2), '2026-01-10')).toBeNull()
    expect(monthsBetween('2025-05-29', '2026-10-28')).toBe(16)
  })
})

describe('agreement', () => {
  it('zählt gleich, falsch positiv und falsch negativ gegen den Massstab', () => {
    expect(classifyAgreement('ja', 'nein')).toBe('fp')
    expect(classifyAgreement('nein', 'ja')).toBe('fn')
    expect(classifyAgreement('unsicher', 'ja')).toBe('unsicher')
    expect(classifyAgreement(undefined, 'ja')).toBe('nur_eine')
    const r = agreement([['ja', 'ja'], ['ja', 'ja'], ['ja', 'ja'], ['nein', 'nein'], ['ja', 'nein'], ['nein', 'ja'], ['unsicher', 'ja'], ['ja', undefined]])
    expect(r).toMatchObject({ both: 7, tp: 3, tn: 1, fp: 1, fn: 1, unsicher: 1, nur_eine: 1 })
    expect(r.agreeRate).toBeCloseTo(4 / 6)
    expect(r.sensitivity).toBeCloseTo(3 / 4)
    expect(r.specificity).toBeCloseTo(1 / 2)
  })
  it('liefert null ohne eindeutige Paare', () => {
    expect(agreement([['unsicher', 'ja']]).agreeRate).toBeNull()
  })
})

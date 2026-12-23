import { describe, expect, it } from 'vitest'
import type { AnimalRef } from '@fmis/core/animals'
import { compositionAt, compositionText, defaultCategory, derivedWeideEntries, groupsAt, herdWeidePeriods, locateAnimal, matchNumber, stayProblem } from './herdModel'
import type { HerdCount, HerdGroup, HerdMember, HerdStay } from '../types'

const base = { updated_at: '2026-10-03T00:00:00Z', deleted_at: null }
const group: HerdGroup = { id: 'g1', name: 'Schafe Wyden', species: 'schafe', milking: false, active: true, sort_order: 0, notes: null, ...base }
const counts: HerdCount[] = [
  { id: 'c1', group_id: 'g1', category: 'auen_galt', count: 11, from_date: '2026-09-20', to_date: null, notes: null, ...base },
  { id: 'c2', group_id: 'g1', category: 'jungschafe', count: 6, from_date: '2026-09-20', to_date: null, notes: null, ...base },
]
const members: HerdMember[] = Array.from({ length: 6 }, (_, i) => ({
  id: `m${i}`,
  group_id: 'g1',
  module_key: 'dairy_schafe',
  animal_id: `a${i}`,
  label: `21${i}`,
  category: 'auen_galt',
  from_date: '2026-10-03',
  to_date: null,
  ...base,
}))
const stays: HerdStay[] = [
  { id: 's1', group_id: 'g1', slot: 'weide', location_id: null, parcel_id: 'wyden', day_only: false, from_date: '2026-09-20', to_date: null, notes: null, ...base },
  { id: 's2', group_id: 'g1', slot: 'stall', location_id: 'schopf', parcel_id: null, day_only: false, from_date: '2026-09-20', to_date: null, notes: null, ...base },
]

describe('herdModel', () => {
  it('Bestand: Einzeltiere und Tiere ohne Nummer zusammen', () => {
    expect(compositionAt('g1', members, counts, '2026-10-02').total).toBe(17)
    const today = compositionAt('g1', members, counts, '2026-10-03')
    expect(today.total).toBe(23)
    expect(compositionText(today)).toBe('17 Auen galt (6 mit Nr.) · 6 Jungschafe')
  })

  it('Weide im Raster je Tag aus dem Aufenthalt, Stall zählt nicht', () => {
    const entries = derivedWeideEntries([group], stays, members, counts, '2026-10-02', '2026-10-03')
    expect(entries.map((e) => [e.entry_date, e.parcel_id, e.animal_category, e.animal_count])).toEqual([
      ['2026-10-02', 'wyden', 'schafe', 17],
      ['2026-10-03', 'wyden', 'schafe', 23],
    ])
  })

  it('offene Weide nur bis heute, nicht in die Zukunft', () => {
    const entries = derivedWeideEntries([group], stays, members, counts, '2026-10-01', '2026-10-31', '2026-10-03')
    expect(entries.map((e) => e.entry_date)).toEqual(['2026-10-01', '2026-10-02', '2026-10-03'])
  })

  it('Kategorie-Vorschlag', () => {
    const ewe = { species: 'schafe', sex: 'w', parity: 3, birth_date: '2021-01-01' } as AnimalRef
    expect(defaultCategory(ewe, true, '2026-10-03')).toBe('auen_gemolken')
    expect(defaultCategory(ewe, false, '2026-10-03')).toBe('auen_galt')
    expect(defaultCategory({ ...ewe, dry: true }, true, '2026-10-03')).toBe('auen_galt')
    expect(defaultCategory({ ...ewe, parity: 0, birth_date: '2025-03-01' }, false, '2026-10-03')).toBe('jungschafe')
    expect(defaultCategory({ ...ewe, birth_date: '2026-06-01', parity: 0 }, false, '2026-10-03')).toBe('laemmer')
    const cow = { species: 'rinder', sex: 'w', parity: 2, birth_date: '2020-01-01' } as AnimalRef
    expect(defaultCategory(cow, false, '2026-10-03')).toBe('galtkuehe')
  })
})

describe('locateAnimal', () => {
  it('aktuelle Gruppe mit Stall/Weide und Verlauf', () => {
    const melk: HerdGroup = { ...group, id: 'g0', name: 'Melkherde Schafe', milking: true }
    const earlier: HerdMember = { ...members[0], id: 'old', group_id: 'g0', category: 'auen_gemolken', from_date: '2026-03-01', to_date: '2026-10-02' }
    const melkStall: HerdStay = { ...stays[1], id: 's3', group_id: 'g0', location_id: 'melkstall', from_date: '2026-03-01' }
    const input = {
      groups: [group, melk],
      stays: [...stays, melkStall],
      members: [members[0], earlier],
      locations: [
        { id: 'schopf', name: 'Schopf' },
        { id: 'melkstall', name: 'Melkstall Schafe' },
      ],
      parcels: [{ id: 'wyden', name: 'WY Wydenegg' }],
    }
    const loc = locateAnimal(input, 'a0', '2026-10-03')
    expect(loc.current?.groupName).toBe('Schafe Wyden')
    expect(loc.current?.weide).toEqual({ name: 'WY Wydenegg', since: '2026-09-20', dayOnly: false })
    expect(loc.current?.stall?.name).toBe('Schopf')
    expect(loc.history.map((h) => [h.groupName, h.from, h.to])).toEqual([
      ['Schafe Wyden', '2026-10-03', null],
      ['Melkherde Schafe', '2026-03-01', '2026-10-02'],
    ])
    // Weide der Gruppe auf die Zeit des Tiers zugeschnitten
    expect(loc.history[0].places.find((p) => p.slot === 'weide')?.from).toBe('2026-10-03')
    expect(locateAnimal(input, 'a0', '2026-02-01').current).toBeNull()
  })
})

describe('matchNumber', () => {
  const a = (lauf: string | null, ear: string) => ({ lauf_nr: lauf, ear_tag: ear }) as AnimalRef
  const list = [a('1906', 'CH113196798000'), a('2212', 'CH113205331906'), a(null, 'CH120111112222'), a(null, 'CH113000002222')]
  it('Laufnummer vor Ohrmarken-Ende', () => {
    expect(matchNumber(list, '1906')).toBe(list[0])
  })
  it('Ohrmarken-Ende nur eindeutig', () => {
    expect(matchNumber(list, '112222')).toBe(list[2])
    expect(matchNumber(list, '9999')).toBeNull()
  })
  it('Ziffern auf der Marke: Rinder ohne Prüfziffer, Schafe in der Langform ohne Prüfziffer', () => {
    // erfunden: Rinder 9000.0020.3 und 9000.0021.5, Schafe 9000.0130 (Kurzform) und 9001.0020 (Langform)
    const tiere = [a(null, 'CH120900000203'), a(null, 'CH120900000215'), a(null, 'CH90000130'), a(null, 'CH113900100207')]
    expect(matchNumber(tiere, '0021')).toBe(tiere[1])
    expect(matchNumber(tiere, '0130')).toBe(tiere[2])
    expect(matchNumber(tiere, '0020')).toBe('mehrdeutig')
    expect(matchNumber(tiere, '90000020')).toBe(tiere[0])
    expect(matchNumber(tiere, '9001.0020')).toBe(tiere[3])
    // die letzten vier samt Prüfziffer sind nicht die grossen vier
    expect(matchNumber(tiere, '0203')).toBeNull()
    expect(matchNumber(tiere, '0207')).toBeNull()
    // ganze Nummer samt Prüfziffer, mit oder ohne CH
    expect(matchNumber(tiere, '900000203')).toBe(tiere[0])
    expect(matchNumber(tiere, 'CH120900000215')).toBe(tiere[1])
    expect(matchNumber(tiere, 'ch113900100207')).toBe(tiere[3])
    expect(matchNumber(tiere, '113900100207')).toBe(tiere[3])
  })

  it('Weide-Aufenthalt als eine Zeile, Bestand am letzten Tag, Wechsel erkannt', () => {
    const [p] = herdWeidePeriods([group], stays, members, counts, '2026-10-05')
    expect(p).toMatchObject({ parcelId: 'wyden', from: '2026-09-20', to: null, last: '2026-10-05', changed: true })
    expect(p.comp.total).toBe(23)
    // vor dem Zuzug am 3.10.: kein Wechsel
    const [q] = herdWeidePeriods([group], stays, members, counts, '2026-10-02')
    expect(q).toMatchObject({ changed: false })
    expect(q.comp.total).toBe(17)
    expect(herdWeidePeriods([group], stays, members, counts, '2026-10-05', new Set(['andere']))).toHaveLength(0)
  })
})

describe('ein Tier, eine Gruppe', () => {
  it('findet Tiere in zwei Gruppen; die zuletzt begonnene Zugehörigkeit gilt', async () => {
    const { doubleMemberships } = await import('./herdModel')
    const m = (id: string, group_id: string, animal_id: string, from_date: string, to_date: string | null = null): HerdMember => ({
      id, group_id, module_key: 'dairy_schafe', animal_id, label: null, category: 'auen_galt', from_date, to_date, updated_at: '2026-11-01T00:00:00Z', deleted_at: null,
    })
    const ms = [m('1', 'herde', 'a', '2026-09-01'), m('2', 'schlacht', 'a', '2026-11-01'), m('3', 'herde', 'b', '2026-09-01'), m('4', 'alt', 'b', '2026-01-01', '2026-08-31')]
    const d = doubleMemberships(ms, '2026-11-01')
    expect(d).toHaveLength(1)
    expect(d[0].keep.group_id).toBe('schlacht')
    expect(d[0].extra.map((x) => x.group_id)).toEqual(['herde'])
  })
})

describe('Tiere zuteilen: ein Suchfeld', () => {
  it('Gruppen und Merklisten nach Namen, Tiere nach Nummer oder Name', async () => {
    const { searchMoveSources } = await import('./herdModel')
    const t = (id: string, lauf_nr: string | null, ear_tag: string, name: string | null = null): AnimalRef => ({
      moduleKey: 'dairy_schafe', id, ear_tag, lauf_nr, name, label: lauf_nr ?? ear_tag, sex: 'w', birth_date: null, species: 'schafe', parity: 1,
    })
    const input = {
      animals: [t('a', '101', 'CH90000130', 'Berta'), t('b', '102', 'CH90000140'), t('c', null, 'CH90000190')],
      groups: [{ id: 'g', name: 'Schlachtung', animalIds: ['a'] }],
      lists: [{ id: 'l', name: 'Schlachtung prüfen', animalIds: ['a', 'b'] }],
    }
    expect(searchMoveSources('', input).map((s) => s.kind)).toEqual(['group', 'list'])
    expect(searchMoveSources('schlacht', input).map((s) => s.kind)).toEqual(['group', 'list'])
    expect(searchMoveSources('101', input).map((s) => (s.kind === 'animal' ? s.animal.id : s.kind))).toEqual(['a'])
    expect(searchMoveSources('0190', input).map((s) => (s.kind === 'animal' ? s.animal.id : s.kind))).toEqual(['c'])
    // Rind: die vier grossen Ziffern vor der Prüfziffer
    const rind = { ...input, animals: [...input.animals, t('r', null, 'CH120900000203')] }
    expect(searchMoveSources('0020', rind).map((s) => (s.kind === 'animal' ? s.animal.id : s.kind))).toEqual(['r'])
    expect(searchMoveSources('9000.0020.3', rind).map((s) => (s.kind === 'animal' ? s.animal.id : s.kind))).toEqual(['r'])
    expect(searchMoveSources('ber', input).map((s) => (s.kind === 'animal' ? s.animal.id : s.kind))).toEqual(['a'])
  })
})

describe('groupsAt', () => {
  const stay = (id: string, group_id: string, from_date: string, to_date: string | null): HerdStay => ({
    id, group_id, slot: 'weide', location_id: null, parcel_id: 'p1', day_only: false, from_date, to_date, notes: null, ...base,
  })
  const g = (id: string, active: boolean): HerdGroup => ({ ...group, id, name: id, active })
  const data = {
    groups: [g('aktiv', true), g('alt', false), g('leer', false)],
    members: [{ ...members[0], group_id: 'alt', from_date: '2026-03-01', to_date: '2026-06-30' }],
    counts: [] as HerdCount[],
    stays: [stay('s1', 'leer', '2026-01-01', '2026-02-28')],
  }
  it('zeigt heute nur aktive, aufgelöste stehen getrennt', () => {
    const r = groupsAt(data, '2026-11-01')
    expect(r.shown.map((x) => x.id)).toEqual(['aktiv'])
    expect(r.dissolved.map((x) => x.id)).toEqual(['alt', 'leer'])
  })
  it('zeigt bei früherem Stand die Gruppen mit Tieren oder offenem Aufenthalt', () => {
    expect(groupsAt(data, '2026-05-01').shown.map((x) => x.id)).toEqual(['aktiv', 'alt'])
    expect(groupsAt(data, '2026-02-01').shown.map((x) => x.id)).toEqual(['aktiv', 'leer'])
  })
})

describe('stayProblem', () => {
  const s = (id: string, from_date: string, to_date: string | null): HerdStay => ({
    id, group_id: 'g1', slot: 'stall', location_id: 'l1', parcel_id: null, day_only: false, from_date, to_date, notes: null, ...base,
  })
  const stays = [s('a', '2026-01-01', '2026-03-31'), s('b', '2026-04-01', null)]
  it('erlaubt eine Änderung ohne Überschneidung', () => {
    expect(stayProblem(stays, { ...stays[0], to_date: '2026-03-15' })).toBeNull()
  })
  it('meldet Überschneidung und verkehrte Daten', () => {
    expect(stayProblem(stays, { ...stays[0], to_date: '2026-04-10' })).toMatch(/Überschneidet sich mit dem Aufenthalt ab 01.04.2026/)
    expect(stayProblem(stays, { ...stays[0], to_date: '2025-12-01' })).toMatch(/vor dem Beginn/)
  })
  it('anderer Platz (Weide) zählt nicht', () => {
    expect(stayProblem(stays, { ...stays[0], slot: 'weide', to_date: '2026-05-01' })).toBeNull()
  })
})

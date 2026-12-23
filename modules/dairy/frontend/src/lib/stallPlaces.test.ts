import { describe, expect, it } from 'vitest'
import { activePlace, inPlace, locationOfGroup, NO_GROUP, stallPlaces, type PlaceInput } from './stallPlaces'

const loc = (id: string, name: string, kind: 'stall' | 'weide' | 'alp' = 'stall', sort_order = 0) => ({ id, name, kind, sort_order })
const group = (id: string, name: string, sort_order = 0) => ({ id, name, sort_order })
const stay = (group_id: string, location_id: string | null, slot: 'stall' | 'weide' = 'stall', day_only = false) => ({ group_id, location_id, slot, day_only })

const input = (p: Partial<PlaceInput> = {}): PlaceInput => ({
  animals: ['k1', 'k2', 'g1', 'r1', 'x1'].map((id) => ({ id })),
  groups: [group('melk', 'Melkende', 1), group('galt', 'Galtkühe', 2), group('rind', 'Rinder', 3), group('leer', 'Leere Gruppe', 4)],
  groupToday: new Map([['k1', 'melk'], ['k2', 'melk'], ['g1', 'galt'], ['r1', 'rind']]),
  stays: [stay('melk', 'A'), stay('galt', 'A'), stay('rind', 'B')],
  locations: [loc('B', 'Rinderstall', 'stall', 2), loc('A', 'Kuhstall', 'stall', 1)],
  ...p,
})

describe('stallPlaces', () => {
  it('ein Eintrag je Standort, mehrere Gruppen zusammen, ohne Gruppe zuletzt', () => {
    expect(stallPlaces(input()).places).toEqual([
      { key: 'l-A', label: 'Kuhstall', groups: ['Melkende', 'Galtkühe'], count: 3 },
      { key: 'l-B', label: 'Rinderstall', groups: ['Rinder'], count: 1 },
      { key: NO_GROUP, label: 'ohne Gruppe', groups: [], count: 1 },
    ])
  })
  it('Gruppe ohne Standort (nur Parzelle): Name der Gruppe', () => {
    const r = stallPlaces(input({ stays: [stay('melk', 'A'), stay('galt', null, 'weide'), stay('rind', 'B')] }))
    expect(r.places.map((p) => [p.key, p.label, p.count])).toEqual([['l-A', 'Kuhstall', 2], ['l-B', 'Rinderstall', 1], ['g-galt', 'Galtkühe', 1], [NO_GROUP, 'ohne Gruppe', 1]])
  })
  it('tags auf der Weide: der Stall gilt', () => {
    const locations = [loc('W', 'Hausweide', 'weide'), loc('A', 'Kuhstall')]
    expect(locationOfGroup('melk', { stays: [stay('melk', 'W', 'weide', true), stay('melk', 'A')], locations })?.id).toBe('A')
    // ohne Stall gilt der andere Ort
    expect(locationOfGroup('melk', { stays: [stay('melk', 'W', 'weide')], locations })?.id).toBe('W')
    expect(locationOfGroup('melk', { stays: [stay('melk', 'gelöscht')], locations })).toBeNull()
  })
  it('Jungtier ohne eigene Gruppe zählt zum Stall der Mutter, sonst zu seiner Gruppe', () => {
    const r = stallPlaces(input({ animals: [{ id: 'k1' }, { id: 'j1', damId: 'k1' }, { id: 'r1', damId: 'k1' }, { id: 'j2', damId: 'weg' }] }))
    expect(r.keyOf.get('j1')).toBe('l-A')
    expect(r.keyOf.get('r1')).toBe('l-B')
    expect(r.keyOf.get('j2')).toBe(NO_GROUP)
  })
})

describe('Auswahl', () => {
  const { places, keyOf } = stallPlaces(input())
  it('Adresse vor Gemerktem; leer oder weg: alle', () => {
    expect(activePlace(places, 'l-B', 'l-A')).toBe('l-B')
    expect(activePlace(places, null, 'l-A')).toBe('l-A')
    expect(activePlace(places, null, 'l-weg')).toBeNull()
    expect(activePlace(places.slice(0, 1), 'l-A', null)).toBeNull()
  })
  it('filtert Tiere und Jungtiere ohne Ohrmarke', () => {
    expect(inPlace(keyOf, null, 'x1')).toBe(true)
    expect(inPlace(keyOf, 'l-A', 'k1')).toBe(true)
    expect(inPlace(keyOf, 'l-A', 'r1')).toBe(false)
    expect(inPlace(keyOf, 'l-A', null, 'k1')).toBe(true)
    // abgegangenes Tier: in keinem Stall
    expect(inPlace(keyOf, NO_GROUP, 'abgegangen')).toBe(false)
  })
})

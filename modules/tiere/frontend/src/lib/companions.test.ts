import { describe, expect, it } from 'vitest'
import type { AnimalRef } from '@fmis/core/animals'
import { andYoung, planCompanions, withYoung, youngText } from './companions'
import { planSave } from './groupScan'
import type { HerdData } from './herds'
import type { HerdGroup, HerdMember } from '../types'

// erfundene Tiere: Aue «aue» mit den saugenden Lämmern «l1», «l2»; Gruppen «stall» (bisher), «weide» (Ziel), «sep» (anderswo)
const DATE = '2026-12-10'
const ref = (id: string, species: 'schafe' | 'rinder' = 'schafe'): AnimalRef => ({
  moduleKey: species === 'schafe' ? 'dairy_schafe' : 'dairy',
  id,
  ear_tag: `CH0000${id}`,
  lauf_nr: null,
  name: null,
  label: id,
  sex: 'w',
  birth_date: null,
  species,
  parity: 0,
})
const member = (id: string, group_id: string, animal_id: string, from_date = '2026-01-01', to_date: string | null = null): HerdMember => ({
  id,
  group_id,
  module_key: 'dairy_schafe',
  animal_id,
  label: null,
  category: 'auen_galt',
  from_date,
  to_date,
  updated_at: '',
  deleted_at: null,
})
const group = (id: string): HerdGroup => ({ id, name: id, species: 'schafe', milking: false, active: true, sort_order: 0, notes: null, updated_at: '', deleted_at: null })
const data = (members: HerdMember[]): HerdData => ({ locations: [], groups: [group('stall'), group('weide'), group('sep')], stays: [], members, counts: [], flockEvents: [], laufhof: [], parcels: [] })

const lambs = new Map([['aue', [ref('l1'), ref('l2')]]])
const ids = (list: { animal: { id: string } }[]) => list.map((c) => c.animal.id)
const plan = (members: HerdMember[], opts: { exclude?: string[]; moves?: { animalId: string; toGroupId: string }[] } = {}) =>
  planCompanions({ members, moves: opts.moves ?? [{ animalId: 'aue', toGroupId: 'weide' }], companions: lambs, date: DATE, exclude: opts.exclude })

describe('saugende Jungtiere ziehen mit der Mutter um', () => {
  it('saugend und bei der Mutter: zieht mit', () => {
    const p = plan([member('m', 'stall', 'aue'), member('a', 'stall', 'l1'), member('b', 'stall', 'l2')])
    expect(ids(p.move)).toEqual(['l1', 'l2'])
    expect(p.move[0]).toMatchObject({ damId: 'aue', toGroupId: 'weide' })
    expect(p.stay).toEqual([])
  })

  it('Lamm ohne Gruppe: zieht mit', () => {
    expect(ids(plan([member('m', 'stall', 'aue'), member('a', 'stall', 'l1')]).move)).toEqual(['l1', 'l2'])
  })

  it('Mutter und Lamm ohne Gruppe: beide kommen in die Zielgruppe', () => {
    expect(ids(plan([]).move)).toEqual(['l1', 'l2'])
  })

  it('Lamm bewusst anderswo: bleibt, keine Rückholung', () => {
    const p = plan([member('m', 'stall', 'aue'), member('a', 'sep', 'l1'), member('b', 'stall', 'l2')])
    expect(ids(p.move)).toEqual(['l2'])
    expect(p.stay).toEqual([])
  })

  it('Lamm schon in der Zielgruppe: bleibt dort (stay), kein neuer Eintrag', () => {
    const p = plan([member('m', 'stall', 'aue'), member('a', 'weide', 'l1'), member('b', 'stall', 'l2')])
    expect(ids(p.move)).toEqual(['l2'])
    expect(ids(p.stay)).toEqual(['l1'])
  })

  it('Stichtag zählt: früher bei der Mutter, inzwischen ohne Gruppe → zieht mit; ab später woanders → zählt noch nicht', () => {
    const p = plan([member('m', 'stall', 'aue'), member('a', 'stall', 'l1', '2026-01-01', '2026-11-30'), member('b', 'stall', 'l2'), member('c', 'sep', 'l2', '2026-12-20')])
    expect(ids(p.move)).toEqual(['l1', 'l2'])
  })

  it('eigens zugeteilt oder abgewählt (exclude) bzw. selbst unter den Gezügelten: nicht doppelt', () => {
    const members = [member('m', 'stall', 'aue'), member('a', 'stall', 'l1'), member('b', 'stall', 'l2')]
    expect(ids(plan(members, { exclude: ['l1'] }).move)).toEqual(['l2'])
    expect(ids(plan(members, { moves: [{ animalId: 'aue', toGroupId: 'weide' }, { animalId: 'l2', toGroupId: 'sep' }] }).move)).toEqual(['l1'])
  })

  it('ohne Begleiter (abgesetzt, am Eimer, abgegangen liefert das Tiermodul nicht): niemand zieht mit', () => {
    expect(planCompanions({ members: [], moves: [{ animalId: 'aue', toGroupId: 'weide' }], companions: new Map(), date: DATE })).toEqual({ move: [], stay: [] })
  })

  it('Mutter verlässt alle Gruppen: kein Ziel, kein Plan — die Lämmer bleiben, wo sie sind', () => {
    // removeMembers/dissolveGroup rufen die Planung nicht auf; ohne Zügeln zieht auch niemand mit
    expect(plan([member('m', 'stall', 'aue'), member('a', 'stall', 'l1')], { moves: [] })).toEqual({ move: [], stay: [] })
  })
})

describe('Gruppe scannen (planSave)', () => {
  const aue = ref('aue')
  it('ersetzen: nicht gescannte saugende Lämmer gescannter Mütter fallen nicht hinaus', () => {
    const d = data([member('m', 'weide', 'aue'), member('a', 'weide', 'l1'), member('b', 'weide', 'l2'), member('x', 'weide', 'fremd')])
    const p = planSave(d, d.groups[1], [aue], DATE, true, lambs)
    expect(p.leaving.map((m) => m.animal_id)).toEqual(['fremd'])
    expect(p.kept.map((a) => a.id)).toEqual(['l1', 'l2'])
    expect(p.companions).toEqual([])
  })

  it('Mutter kommt neu in die Gruppe: ihre Lämmer aus der bisherigen Gruppe kommen mit', () => {
    const d = data([member('m', 'stall', 'aue'), member('a', 'stall', 'l1'), member('b', 'sep', 'l2'), member('x', 'weide', 'fremd')])
    const p = planSave(d, d.groups[1], [aue], DATE, true, lambs)
    expect(p.add.map((a) => a.id)).toEqual(['aue'])
    expect(p.companions.map((a) => a.id)).toEqual(['l1'])
    expect(p.leaving.map((m) => m.animal_id)).toEqual(['fremd'])
  })

  it('Lamm im selben Schritt eigens woandershin (exclude): geht beim Ersetzen wie bisher', () => {
    const d = data([member('m', 'weide', 'aue'), member('b', 'weide', 'l2')])
    const p = planSave(d, d.groups[1], [aue], DATE, true, new Map([['aue', [ref('l2')]]]), ['l2'])
    expect(p.leaving.map((m) => m.animal_id)).toEqual(['l2'])
  })

  it('neue Gruppe: Lämmer bei der Mutter kommen mit', () => {
    const d = data([member('m', 'stall', 'aue'), member('a', 'stall', 'l1')])
    expect(planSave(d, null, [aue], DATE, false, lambs).companions.map((a) => a.id)).toEqual(['l1', 'l2'])
  })

  it('ohne Begleiter wie bisher', () => {
    const d = data([member('m', 'weide', 'aue'), member('a', 'weide', 'l1')])
    const p = planSave(d, d.groups[1], [aue], DATE, true)
    expect(p.leaving.map((m) => m.animal_id)).toEqual(['l1'])
    expect(p.kept).toEqual([])
  })
})

describe('Texte', () => {
  it('Lämmer und Kälber, Dativ für «samt»', () => {
    expect(youngText([ref('a')])).toBe('1 Lamm')
    expect(youngText([ref('a'), ref('b'), ref('c', 'rinder')])).toBe('2 Lämmer und 1 Kalb')
    expect(andYoung([ref('a'), ref('b')])).toBe(' und 2 Lämmer')
    expect(withYoung([ref('a', 'rinder'), ref('b', 'rinder')])).toBe(' samt 2 Kälbern')
    expect(andYoung([])).toBe('')
  })
})

import { describe, expect, it } from 'vitest'
import type { HerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import type { HerdGroup } from '@fmis/tiere/types'
import { calcSetOf } from './useCalcSet'
import { DEFAULT_LAMB_VALUE, LAMB_VALUE_SPEC } from '../lib/lambValue'
import { DEFAULT_STALL_RULES, STALL_RULES_SPEC } from '../lib/stallRules'

const group = (id: string, calc: object | null): HerdGroup => ({ id, name: id, species: 'schafe', active: true, sort_order: 0, calc_settings: calc ? JSON.stringify(calc) : null }) as unknown as HerdGroup
const calc = (groups: HerdGroup[], base: object | null, today: [string, string][] = []): HerdCalc => ({
  status: 'ok',
  source: { groups, base: new Map([['schafe', base ? JSON.stringify(base) : null]]) },
  groups,
  groupToday: new Map(today),
  reload: () => undefined,
})

describe('calcSetOf', () => {
  it('je Gruppe: Tier über die heutige Gruppe, sonst Grundwert', () => {
    const c = calc([group('g1', { stallRules: { absetzenDay: 50 } })], { stallRules: { absetzenDay: 45 } }, [['t1', 'g1']])
    const s = calcSetOf(STALL_RULES_SPEC, 'sheep', c)
    expect(s.forAnimal('t1').absetzenDay).toBe(50)
    expect(s.forAnimal('t2').absetzenDay).toBe(45)
    expect(s.forAnimal(null)).toEqual({ ...DEFAULT_STALL_RULES.sheep, absetzenDay: 45 })
  })
  it('nur Grundwert: Abweichungen der Gruppen gelten nicht', () => {
    const c = calc([group('g1', { lambValue: { lactations: 6 } })], { lambValue: { lactations: 5 } }, [['t1', 'g1']])
    const s = calcSetOf(LAMB_VALUE_SPEC, 'sheep', c)
    expect(s.forAnimal('t1').lactations).toBe(5)
    expect(s.forGroup('g1').lactations).toBe(5)
    expect(s.ownFields('g1')).toEqual({})
  })
  it('nicht lesbar: Vorgaben', () => {
    const s = calcSetOf(LAMB_VALUE_SPEC, 'cattle', { status: 'none', source: null, groups: [], groupToday: null, reload: () => undefined })
    expect(s.base).toEqual(DEFAULT_LAMB_VALUE.cattle)
  })
})

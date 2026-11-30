import { describe, expect, it } from 'vitest'
import { lambsAlong, setTargets } from './boardDraft'
import { buildLambs, sucklingLambsByDam, type LambInput } from './lambs'

// Erfundene Testwerte: zwei Auen mit Ablammung vor wenigen Tagen, eine ohne Lämmer
const TODAY = '2026-11-30'
const input = (): LambInput => ({
  births: [
    { id: 'b1', dam_id: 'aue1', birth_date: '2026-11-24' },
    { id: 'b2', dam_id: 'aue2', birth_date: '2026-11-26' },
  ],
  offspring: [
    { id: 'o1', birth_id: 'b1', animal_key: 'CH1', sex: 'w', stillborn: false, died_24h: false, died_on: null, birth_weight_kg: 4 },
    { id: 'o2', birth_id: 'b1', animal_key: 'CH2', sex: 'm', stillborn: false, died_24h: false, died_on: null, birth_weight_kg: 4 },
    { id: 'o3', birth_id: 'b1', animal_key: null, sex: 'm', stillborn: false, died_24h: false, died_on: null, birth_weight_kg: 3 },
    { id: 'o4', birth_id: 'b2', animal_key: 'CH4', sex: 'w', stillborn: false, died_24h: false, died_on: null, birth_weight_kg: 4 },
    { id: 'o5', birth_id: 'b2', animal_key: 'CH5', sex: 'w', stillborn: false, died_24h: false, died_on: null, birth_weight_kg: 4 },
    { id: 'o6', birth_id: 'b2', animal_key: null, sex: 'm', stillborn: true, died_24h: false, died_on: null, birth_weight_kg: null },
  ],
  animals: [
    { id: 'l1', ear_tag: 'CH1', lauf_nr: null, name: null, birth_date: '2026-11-24', sex: 'w', status: 'aktiv' },
    { id: 'l2', ear_tag: 'CH2', lauf_nr: null, name: null, birth_date: '2026-11-24', sex: 'm', status: 'aktiv' },
    { id: 'l4', ear_tag: 'CH4', lauf_nr: null, name: null, birth_date: '2026-11-26', sex: 'w', status: 'aktiv' },
    { id: 'l5', ear_tag: 'CH5', lauf_nr: null, name: null, birth_date: '2026-11-26', sex: 'w', status: 'aktiv' },
  ],
  weanings: [],
  weights: [],
  // l5 wird am Eimer aufgezogen (getrennt von der Mutter)
  bucket: [{ offspring_id: 'o5', animal_id: null, decision: 'eimer', decided_on: '2026-11-28' }],
})
const byDam = () => sucklingLambsByDam(buildLambs(input(), TODAY))

describe('sucklingLambsByDam', () => {
  it('nur saugende Lämmer: mit Ohrmarke als Tier, ohne Ohrmarke gezählt, Eimer und tot nicht', () => {
    const m = byDam()
    expect(m.get('aue1')).toEqual({ ids: ['l1', 'l2'], untagged: 1 })
    expect(m.get('aue2')).toEqual({ ids: ['l4'], untagged: 0 })
  })
  it('abgesetzte Lämmer kommen nicht mehr', () => {
    const i = input()
    i.weanings = [{ offspring_id: 'o1', animal_id: null, wean_date: '2026-11-29' }]
    expect(sucklingLambsByDam(buildLambs(i, TODAY)).get('aue1')).toEqual({ ids: ['l2'], untagged: 1 })
  })
})

describe('lambsAlong (samt saugenden Lämmern)', () => {
  it('nimmt die Lämmer der gewählten Mütter mit und zählt die ohne Ohrmarke', () => {
    expect(lambsAlong(['aue1', 'aue2', 'aue9'], byDam())).toEqual({ ids: ['l1', 'l2', 'l4'], untagged: 1, dams: 2 })
  })
  it('ohne Mutter mit Lämmern: nichts (der Schalter erscheint nicht)', () => {
    expect(lambsAlong(['aue9'], byDam())).toEqual({ ids: [], untagged: 0, dams: 0 })
  })
  it('ein schon gewähltes Lamm kommt nicht doppelt', () => {
    expect(lambsAlong(['aue1', 'l2'], byDam()).ids).toEqual(['l1'])
  })
  it('wer schon in der Zielgruppe steht, kommt nicht dazu', () => {
    const groups = new Map([['l1', 'sep'], ['l2', 'melk'], ['aue1', 'melk']])
    const plan = lambsAlong(['aue1'], byDam(), { id: 'sep', groupOf: (id) => groups.get(id) ?? null })
    expect(plan.ids).toEqual(['l2'])
    expect(plan.untagged).toBe(1)
  })
  it('zusammen mit setTargets: Mütter und Lämmer einmal im Entwurf', () => {
    const current = new Map<string, string | null>([['aue1', 'melk'], ['l1', 'melk'], ['l2', 'melk']])
    const ids = ['aue1', ...lambsAlong(['aue1'], byDam(), { id: 'sep', groupOf: (id) => current.get(id) ?? null }).ids]
    expect(setTargets({}, ids, 'sep', current)).toEqual({ aue1: 'sep', l1: 'sep', l2: 'sep' })
  })
})

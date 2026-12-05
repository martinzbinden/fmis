import { describe, expect, it } from 'vitest'
import { birthMovePlan, birthTargets, isOnBucket, suggestBirthGroup, type GroupLite } from './birthGroupSuggestion'

const g = (id: string, over: Partial<GroupLite> = {}): GroupLite => ({ id, name: `Gruppe ${id}`, species: 'schafe', milking: false, active: true, sort_order: 0, ...over })
const groups = [g('trocken', { sort_order: 1 }), g('melk2', { milking: true, sort_order: 3 }), g('melk1', { milking: true, sort_order: 2 }), g('kuh', { species: 'rinder', milking: true, sort_order: 0 })]
const base = { groups, species: 'schafe' as const, rememberedId: null, motherGroupId: null, offspringCount: 1 }

describe('Gruppenvorschlag nach der Geburt', () => {
  it('ohne Merker: erste Melkgruppe der Art nach Reihenfolge', () => {
    expect(suggestBirthGroup(base)?.id).toBe('melk1')
    expect(suggestBirthGroup({ ...base, species: 'rinder' })?.id).toBe('kuh')
  })
  it('gemerkte aktive Gruppe gewinnt, inaktive oder fremde Art nicht', () => {
    expect(suggestBirthGroup({ ...base, rememberedId: 'trocken' })?.id).toBe('trocken')
    expect(suggestBirthGroup({ ...base, groups: [...groups, g('alt', { active: false })], rememberedId: 'alt' })?.id).toBe('melk1')
    expect(suggestBirthGroup({ ...base, rememberedId: 'kuh' })?.id).toBe('melk1')
  })
  it('keine Gruppe der Art: kein Vorschlag', () => {
    expect(suggestBirthGroup({ ...base, groups: [groups[3]] })).toBeNull()
    expect(suggestBirthGroup({ ...base, groups: [] })).toBeNull()
  })
  it('keine Melkgruppe und nichts gemerkt: kein Vorschlag', () => {
    expect(suggestBirthGroup({ ...base, groups: [groups[0]] })).toBeNull()
  })
  it('Mutter schon im Vorschlag: mit Jungtieren bleibt er, ohne nicht', () => {
    expect(suggestBirthGroup({ ...base, motherGroupId: 'melk1' })?.id).toBe('melk1')
    expect(suggestBirthGroup({ ...base, motherGroupId: 'melk1', offspringCount: 0 })).toBeNull()
  })
})

describe('Ziele und Umzug', () => {
  it('Gruppe der Mutter fällt weg, ausser sie ist der Vorschlag', () => {
    expect(birthTargets(groups, 'schafe', 'trocken', 'melk1').map((x) => x.id)).toEqual(['melk1', 'melk2'])
    expect(birthTargets(groups, 'schafe', 'melk1', 'melk1').map((x) => x.id)).toEqual(['trocken', 'melk1', 'melk2'])
    expect(birthTargets(groups, 'schafe', 'melk1', 'trocken').map((x) => x.id)).toEqual(['trocken', 'melk2'])
  })
  it('Mutter und Jungtiere, oder nur Jungtiere wenn sie schon im Ziel steht', () => {
    expect(birthMovePlan({ targetId: 'melk1', motherId: 'm', motherGroupId: null, offspringIds: ['a', 'b'] })).toEqual({ moveMother: true, animalIds: ['m', 'a', 'b'] })
    expect(birthMovePlan({ targetId: 'melk1', motherId: 'm', motherGroupId: 'trocken', offspringIds: ['a'] }).animalIds).toEqual(['m', 'a'])
    expect(birthMovePlan({ targetId: 'melk1', motherId: 'm', motherGroupId: 'melk1', offspringIds: ['a'] })).toEqual({ moveMother: false, animalIds: ['a'] })
  })
})

describe('Eimer-Entscheid', () => {
  it('neuester gilt', () => {
    expect(isOnBucket([])).toBe(false)
    expect(isOnBucket([{ decision: 'eimer', decided_on: '2026-03-15' }])).toBe(true)
    expect(isOnBucket([{ decision: 'eimer', decided_on: '2026-03-15' }, { decision: 'mutter', decided_on: '2026-03-17' }])).toBe(false)
    expect(isOnBucket([{ decision: 'mutter', decided_on: '2026-03-14' }, { decision: 'eimer', decided_on: '2026-03-16' }])).toBe(true)
  })
})

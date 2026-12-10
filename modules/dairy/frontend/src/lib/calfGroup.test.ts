import { describe, expect, it } from 'vitest'
import { calvesToPlace, cattleBirthMoves, cattleMoveText, isCalfGroupName, pickCalfGroup } from './calfGroup'
import type { GroupLite } from './birthGroupSuggestion'

const g = (id: string, name: string, over: Partial<GroupLite> = {}): GroupLite => ({ id, name, species: 'rinder', milking: false, active: true, sort_order: 0, ...over })
const groups = [
  g('melk', 'Milchkühe', { milking: true, sort_order: 1 }),
  g('gusti', 'Gusti', { sort_order: 2 }),
  g('kaelber', 'Kälber', { sort_order: 3 }),
  g('schaf', 'Kälber der Schafe', { species: 'schafe' }),
]

describe('Kälbergruppe am Namen erkennen', () => {
  it('«Kälber» irgendwo im Namen, Gross-/Kleinschreibung egal', () => {
    expect(isCalfGroupName('Kälber')).toBe(true)
    expect(isCalfGroupName('Kälbergruppe')).toBe(true)
    expect(isCalfGroupName('KÄLBER Stall 2')).toBe(true)
    expect(isCalfGroupName('Kaelber')).toBe(true)
    expect(isCalfGroupName('Kälber')).toBe(true) // zerlegtes ä
    expect(isCalfGroupName('Milchkühe')).toBe(false)
    expect(isCalfGroupName('Kalb')).toBe(false)
  })
})

describe('Kälbergruppe wählen', () => {
  it('ohne Merker: aktive Rindergruppe mit «Kälber» im Namen', () => {
    expect(pickCalfGroup(groups, null)?.id).toBe('kaelber')
  })
  it('gemerkte Wahl gewinnt, wenn aktiv und eine Rindergruppe', () => {
    expect(pickCalfGroup(groups, 'gusti')?.id).toBe('gusti')
    expect(pickCalfGroup(groups, 'schaf')?.id).toBe('kaelber')
    expect(pickCalfGroup([...groups, g('alt', 'Kälber alt', { active: false })], 'alt')?.id).toBe('kaelber')
    expect(pickCalfGroup(groups, 'weg')?.id).toBe('kaelber')
  })
  it('inaktive Kälbergruppe oder keine: keine', () => {
    expect(pickCalfGroup([groups[0], g('k', 'Kälber', { active: false })], null)).toBeNull()
    expect(pickCalfGroup(groups.filter((x) => x.id !== 'kaelber'), null)).toBeNull()
    expect(pickCalfGroup([], 'kaelber')).toBeNull()
  })
  it('mehrere: die erste nach Reihenfolge', () => {
    expect(pickCalfGroup([...groups, g('k0', 'Tränkekälber', { sort_order: 0 })], null)?.id).toBe('k0')
  })
})

describe('Ohrmarke erfasst', () => {
  it('nur Kälber ohne Gruppe, und nur mit Kälbergruppe', () => {
    const calves = [
      { animalId: 'a', groupId: null },
      { animalId: 'b', groupId: 'gusti' },
      { animalId: 'c', groupId: null },
    ]
    expect(calvesToPlace('kaelber', calves)).toEqual(['a', 'c'])
    expect(calvesToPlace(null, calves)).toEqual([])
  })
})

describe('Wechsel nach der Geburt (Rinder)', () => {
  it('Kuh in die Melkgruppe, Kalb in die Kälbergruppe', () => {
    expect(cattleBirthMoves({ motherTargetId: 'melk', calfTargetId: 'kaelber', motherGroupId: 'gusti', offspringIds: ['k1'] })).toEqual([
      { groupId: 'melk', mother: true, youngIds: [] },
      { groupId: 'kaelber', mother: false, youngIds: ['k1'] },
    ])
  })
  it('Kuh bleibt oder steht schon im Ziel: nur die Kälber', () => {
    const only = [{ groupId: 'kaelber', mother: false, youngIds: ['k1', 'k2'] }]
    expect(cattleBirthMoves({ motherTargetId: null, calfTargetId: 'kaelber', motherGroupId: 'melk', offspringIds: ['k1', 'k2'] })).toEqual(only)
    expect(cattleBirthMoves({ motherTargetId: 'melk', calfTargetId: 'kaelber', motherGroupId: 'melk', offspringIds: ['k1', 'k2'] })).toEqual(only)
  })
  it('ohne Kälbergruppe oder ohne Kalb mit Ohrmarke: nur die Kuh', () => {
    const cow = [{ groupId: 'melk', mother: true, youngIds: [] }]
    expect(cattleBirthMoves({ motherTargetId: 'melk', calfTargetId: null, motherGroupId: null, offspringIds: ['k1'] })).toEqual(cow)
    expect(cattleBirthMoves({ motherTargetId: 'melk', calfTargetId: 'kaelber', motherGroupId: null, offspringIds: [] })).toEqual(cow)
  })
  it('gleiches Ziel: ein Wechsel', () => {
    expect(cattleBirthMoves({ motherTargetId: 'gusti', calfTargetId: 'gusti', motherGroupId: null, offspringIds: ['k1'] })).toEqual([{ groupId: 'gusti', mother: true, youngIds: ['k1'] }])
  })
  it('nichts zu tun', () => {
    expect(cattleBirthMoves({ motherTargetId: null, calfTargetId: null, motherGroupId: 'melk', offspringIds: ['k1'] })).toEqual([])
  })
  it('Text', () => {
    const name = (id: string) => groups.find((x) => x.id === id)?.name ?? '?'
    expect(cattleMoveText(cattleBirthMoves({ motherTargetId: 'melk', calfTargetId: 'kaelber', motherGroupId: null, offspringIds: ['k1'] }), name)).toBe('Kuh nach «Milchkühe», Kalb nach «Kälber»')
    expect(cattleMoveText(cattleBirthMoves({ motherTargetId: null, calfTargetId: 'kaelber', motherGroupId: 'melk', offspringIds: ['k1', 'k2'] }), name)).toBe('2 Kälber nach «Kälber»')
    expect(cattleMoveText(cattleBirthMoves({ motherTargetId: 'gusti', calfTargetId: 'gusti', motherGroupId: null, offspringIds: ['k1'] }), name)).toBe('Kuh und Kalb nach «Gusti»')
  })
})

import { describe, expect, it } from 'vitest'
import { matchesOwnNumber, ownFirst, ownNumberMatch } from './lambSearch'

// erfundene Testnummern
const l = (lauf_nr: string | null, earTag: string | null) => ({ lauf_nr, earTag })
const list = [l('0951', 'CH1209990009510'), l('0971', 'CH1209990009710'), l('0973', 'CH1209990009730'), l(null, null)]

describe('ownNumberMatch', () => {
  it('exakte Laufnummer', () => {
    expect(ownNumberMatch(list, '0951')).toBe(list[0])
    expect(ownNumberMatch(list, ' 0971 ')).toBe(list[1])
  })
  it('Ende der Ohrmarke, nur wenn eindeutig', () => {
    expect(ownNumberMatch(list, '99999730')).toBeNull()
    expect(ownNumberMatch(list, '9730')).toBe(list[2])
    expect(ownNumberMatch(list, '0')).toBeNull()
  })
  it('doppelte Laufnummer oder nichts: kein Treffer', () => {
    expect(ownNumberMatch([l('5', null), l('5', null)], '5')).toBeNull()
    expect(ownNumberMatch(list, '')).toBeNull()
    expect(ownNumberMatch(list, '4242')).toBeNull()
  })
})

describe('Hilfen', () => {
  it('eigene Nummer erkennen und nach vorn stellen', () => {
    expect(matchesOwnNumber(list[1], '971')).toBe(true)
    expect(matchesOwnNumber(list[1], '951')).toBe(false)
    expect(ownFirst([1, 2, 3], 3)).toEqual([3, 1, 2])
    expect(ownFirst([1, 2], null)).toEqual([1, 2])
  })
})

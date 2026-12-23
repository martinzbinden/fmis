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

describe('Schaf-Ohrmarke in der Langform mit Prüfziffer (CH113 … + Prüfziffer)', () => {
  // wie in der Herde gespeichert; angezeigt als 9999.0951, die Mutter 9999.9510 enthält «0951» nur mitten in der Nummer
  const schafe = [l(null, 'CH113999909514'), l(null, 'CH113999909714'), l(null, 'CH113999995104')]
  it('Ende der angezeigten Nummer trifft das Lamm', () => {
    expect(ownNumberMatch(schafe, '0951')).toBe(schafe[0])
    expect(ownNumberMatch(schafe, '9999.0951')).toBe(schafe[0])
    expect(ownNumberMatch(schafe, '0971')).toBe(schafe[1])
  })
  it('Mutter mit «0951» mitten in der Nummer ist keine eigene Nummer des Lamms', () => {
    expect(matchesOwnNumber(schafe[0], '0951')).toBe(true)
    expect(matchesOwnNumber(schafe[1], '0951')).toBe(false)
  })
})

describe('Rinder-Ohrmarke ohne Prüfziffer getippt', () => {
  const rinder = [l(null, 'CH120999900205'), l(null, 'CH120999900307')]
  it('die 4 grossen Ziffern treffen', () => {
    expect(ownNumberMatch(rinder, '0020')).toBe(rinder[0])
    expect(ownNumberMatch(rinder, '00205')).toBe(rinder[0])
    expect(ownNumberMatch(rinder, '0030')).toBe(rinder[1])
  })
  it('ganze Nummer samt Prüfziffer trifft weiterhin, die letzten vier samt Prüfziffer nicht', () => {
    expect(ownNumberMatch(rinder, '9999.0020.5')).toBe(rinder[0])
    expect(ownNumberMatch(rinder, '120999900307')).toBe(rinder[1])
    expect(ownNumberMatch(rinder, '0205')).toBeNull()
    expect(matchesOwnNumber(rinder[0], '0020')).toBe(true)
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

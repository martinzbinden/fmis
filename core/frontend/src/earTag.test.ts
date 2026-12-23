import { describe, expect, it } from 'vitest'
import { animalKey, animalLabel, animalText, bigDigits, earTagEndsWith, earTagProblem, shortEarTag, tagDigits, tvdParts } from './earTag'

describe('shortEarTag', () => {
  it('Schafe: 8 Ziffern der TVD-Nummer, aus Lang- und Kurzform', () => {
    expect(shortEarTag('CH113900001305')).toBe('9000.0130')
    expect(shortEarTag('CH9000.0130')).toBe('9000.0130')
    expect(shortEarTag('CH90000130')).toBe('9000.0130')
  })
  it('Rinder: 9 Ziffern nach CH120', () => {
    expect(shortEarTag('CH120900000203')).toBe('9000.0020.3')
  })
  it('lässt fremde IDs unverändert', () => {
    expect(shortEarTag('FR009999901520')).toBe('FR009999901520')
    expect(shortEarTag(null)).toBe('')
  })
})

describe('animalLabel', () => {
  it('hängt den Namen an, wenn vorhanden', () => {
    expect(animalLabel({ ear_tag: 'CH120900000203', name: 'ALMA' })).toBe('9000.0020.3 ALMA')
    expect(animalLabel({ ear_tag: 'CH113900001305', name: null })).toBe('9000.0130')
  })
})

describe('animalKey / earTagProblem (Eingabe von Hand)', () => {
  it('ergänzt «CH» bei 8 Ziffern (Schaf) und bei 120 + 9 Ziffern (Rind)', () => {
    expect(animalKey('9000.0130')).toBe('CH90000130')
    expect(animalKey('9000 0130')).toBe('CH90000130')
    expect(animalKey('120900000203')).toBe('CH120900000203')
    expect(animalKey('CH113900001305')).toBe('CH90000130')
  })
  it('lehnt Bruchstücke und Buchstaben ab', () => {
    expect(earTagProblem('abc')).toContain('unvollständig')
    expect(earTagProblem('1511')).toContain('unvollständig')
    expect(earTagProblem('')).toBe('Ohrmarke fehlt.')
    expect(earTagProblem('9000.0130')).toBeNull()
    expect(earTagProblem('FR009999901520')).toBeNull()
  })
})

describe('tvdParts', () => {
  it('Schafe: vier Ziffern klein, vier gross', () => {
    expect(tvdParts('CH113900001305')).toEqual({ head: '9000', tail: '0130', check: '' })
    expect(tvdParts('9000.0130')).toEqual({ head: '9000', tail: '0130', check: '' })
  })
  it('Rinder: Prüfziffer getrennt', () => {
    expect(tvdParts('CH120900000203')).toEqual({ head: '9000', tail: '0020', check: '3' })
  })
  it('fremde oder unvollständige Nummern lassen sich nicht zerlegen', () => {
    expect(tvdParts('FR0099999012')).toBeNull()
    expect(tvdParts('0130')).toBeNull()
    expect(tvdParts(null)).toBeNull()
  })
})

describe('tagDigits / bigDigits (Ziffern auf der Marke, ohne Prüfziffer)', () => {
  it('Rinder: die 8 Ziffern vor der Prüfziffer, gross die letzten vier davon', () => {
    expect(tagDigits('CH120900000203')).toBe('90000020')
    expect(bigDigits('CH120900000203')).toBe('0020')
    expect(bigDigits('CH 120.9000.0021.5')).toBe('0021')
  })
  it('Schafe: 8 Ziffern aus Kurz- und Langform, gross die letzten vier', () => {
    expect(tagDigits('CH90000130')).toBe('90000130')
    expect(tagDigits('CH113900001305')).toBe('90000130')
    expect(bigDigits('CH113900001305')).toBe('0130')
    expect(bigDigits('CH9000.0130')).toBe('0130')
  })
  it('andere IDs: alle Ziffern, gross die letzten vier', () => {
    expect(tagDigits('FR009999901520')).toBe('009999901520')
    expect(bigDigits('FR009999901520')).toBe('1520')
    expect(bigDigits(null)).toBe('')
  })
})

describe('earTagEndsWith', () => {
  const rind = 'CH120900000203'
  it('Rind: die vier grossen Ziffern treffen, nicht die letzten vier samt Prüfziffer', () => {
    expect(earTagEndsWith(rind, '0020')).toBe(true)
    expect(earTagEndsWith(rind, '020')).toBe(true)
    expect(earTagEndsWith(rind, '9000.0020')).toBe(true)
    expect(earTagEndsWith(rind, '0203')).toBe(false)
    expect(earTagEndsWith(rind, '203')).toBe(false)
  })
  it('Rind: ganze Nummer samt Prüfziffer trifft weiterhin (ab 5 Ziffern)', () => {
    expect(earTagEndsWith(rind, '9000.0020.3')).toBe(true)
    expect(earTagEndsWith(rind, '120900000203')).toBe(true)
    expect(earTagEndsWith(rind, '120 9000 0020 3')).toBe(true)
    expect(earTagEndsWith(rind, '00203')).toBe(true)
    expect(earTagEndsWith(rind, 'ch120900000203')).toBe(true)
    expect(earTagEndsWith(rind, '900000215')).toBe(false)
  })
  it('Schaf: unverändert die letzten Ziffern der 8, Kurz- und Langform', () => {
    for (const schaf of ['CH90000130', 'CH113900001305']) {
      expect(earTagEndsWith(schaf, '0130')).toBe(true)
      expect(earTagEndsWith(schaf, '00130')).toBe(true)
      expect(earTagEndsWith(schaf, '9000.0130')).toBe(true)
      expect(earTagEndsWith(schaf, 'CH9000.0130')).toBe(true)
      expect(earTagEndsWith(schaf, '0131')).toBe(false)
      expect(earTagEndsWith(schaf, '1305')).toBe(false)
    }
    // die ganze Langform wie gespeichert
    expect(earTagEndsWith('CH113900001305', '113900001305')).toBe(true)
    expect(earTagEndsWith('CH113900001305', 'CH113900001305')).toBe(true)
  })
  it('andere IDs: Ende aller Ziffern; leere Eingabe trifft nichts', () => {
    expect(earTagEndsWith('FR009999901520', '1520')).toBe(true)
    expect(earTagEndsWith('FR009999901520', 'fr009999901520')).toBe(true)
    expect(earTagEndsWith('FR009999901520', '9015')).toBe(false)
    expect(earTagEndsWith(rind, '')).toBe(false)
    expect(earTagEndsWith(null, '0020')).toBe(false)
  })
})

describe('animalText', () => {
  it('Laufnummer, TVD-Nummer und Name', () => {
    expect(animalText({ lauf_nr: '2212', ear_tag: 'CH90000130', name: 'Berta' })).toBe('2212 · 9000.0130 Berta')
  })
  it('ohne Laufnummer oder Name', () => {
    expect(animalText({ ear_tag: 'CH90000130', name: null })).toBe('9000.0130')
    expect(animalText({ lauf_nr: ' ', ear_tag: 'CH90000130', name: 'Berta' })).toBe('9000.0130 Berta')
  })
  it('ohne Ohrmarke bleibt, was da ist', () => {
    expect(animalText({ lauf_nr: '7', name: 'Lamm' })).toBe('7 Lamm')
    expect(animalText({})).toBe('')
  })
})

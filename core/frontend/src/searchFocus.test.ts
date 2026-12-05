import { describe, expect, it } from 'vitest'
import { fillHeight, isTextEntry, overlayBox, overlayWanted, scrollDelta } from './searchFocus'

describe('overlayWanted', () => {
  it('Handy und Touch ja, PC nein', () => {
    expect(overlayWanted({ width: 390, coarse: true })).toBe(true)
    expect(overlayWanted({ width: 700, coarse: false })).toBe(true)
    expect(overlayWanted({ width: 1024, coarse: true })).toBe(true)
    expect(overlayWanted({ width: 768, coarse: false })).toBe(false)
    expect(overlayWanted({ width: 1440, coarse: false })).toBe(false)
  })
})

describe('overlayBox', () => {
  it('nimmt den sichtbaren Bereich über der Tastatur', () => {
    expect(overlayBox({ height: 410.4, offsetTop: 0 }, 844)).toEqual({ top: 0, height: 410 })
  })
  it('folgt der Verschiebung (iOS)', () => {
    expect(overlayBox({ height: 400, offsetTop: 120.6 }, 844)).toEqual({ top: 121, height: 400 })
  })
  it('ohne visualViewport: Fensterhöhe', () => {
    expect(overlayBox(null, 800)).toEqual({ top: 0, height: 800 })
    expect(overlayBox({ height: 0, offsetTop: 0 }, 800)).toEqual({ top: 0, height: 800 })
  })
})

describe('isTextEntry', () => {
  it('nur Felder, die die Tastatur öffnen', () => {
    expect(isTextEntry({ tagName: 'INPUT', type: 'search' })).toBe(true)
    expect(isTextEntry({ tagName: 'INPUT' })).toBe(true)
    expect(isTextEntry({ tagName: 'TEXTAREA' })).toBe(true)
    expect(isTextEntry({ tagName: 'INPUT', type: 'checkbox' })).toBe(false)
    expect(isTextEntry({ tagName: 'BUTTON' })).toBe(false)
    expect(isTextEntry(null)).toBe(false)
  })
})

describe('fillHeight / scrollDelta', () => {
  it('füllt bis zur Grenze, mindestens 160', () => {
    expect(fillHeight({ top: 150, limit: 700 })).toBe(542)
    expect(fillHeight({ top: 600, limit: 700 })).toBe(160)
  })
  it('scrollt das Feld unter die Kopfzeile', () => {
    expect(scrollDelta(400, 57)).toBe(335)
    expect(scrollDelta(40, 57)).toBe(-25)
    expect(scrollDelta(100, -10)).toBe(92)
  })
})

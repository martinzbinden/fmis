import { describe, expect, it } from 'vitest'
import { countChanges, fitPadding, isPhoneMap, locateErrorText } from './mapPhone'

describe('Zahl am Knopf «Ebenen»', () => {
  const standard = { background: 'pixelkarte', color: '', animals: true, sheep: false, year: 2030 }

  it('alles wie vorgegeben: keine Zahl', () => {
    expect(countChanges({ ...standard }, standard)).toBe(0)
  })
  it('zählt Eingeschaltetes und Ausgeschaltetes', () => {
    expect(countChanges({ ...standard, animals: false, sheep: true }, standard)).toBe(2)
  })
  it('zählt Hintergrund, Einfärbung und Jahr je einmal', () => {
    expect(countChanges({ ...standard, background: 'swissimage', color: 'kultur', year: 2029 }, standard)).toBe(3)
  })
})

describe('Standort', () => {
  it('unterscheidet Freigabe, Empfang, Zeit und fehlendes GPS', () => {
    expect(locateErrorText(1)).toContain('nicht freigegeben')
    expect(locateErrorText(2)).toContain('GPS-Empfang')
    expect(locateErrorText(3)).toContain('nicht rechtzeitig')
    expect(locateErrorText(0)).toContain('Dieses Gerät')
    expect(locateErrorText(undefined)).toContain('Dieses Gerät')
  })
})

describe('Ansicht', () => {
  it('ohne matchMedia (Test, alter Browser): Darstellung wie am PC', () => {
    expect(isPhoneMap()).toBe(false)
  })
  it('am Handy bleibt unten Platz für die Knöpfe, am PC rundum gleich viel', () => {
    expect(fitPadding(true).paddingBottomRight[1]).toBeGreaterThan(fitPadding(true).paddingTopLeft[1])
    expect(fitPadding(false)).toEqual({ paddingTopLeft: [24, 24], paddingBottomRight: [24, 24] })
    expect(fitPadding(false, 40).paddingTopLeft).toEqual([40, 40])
  })
})

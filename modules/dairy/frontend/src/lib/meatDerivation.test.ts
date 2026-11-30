import { describe, expect, it } from 'vitest'
import { asMeatValue, cattleBasis, cattleValue, FALLBACK_CATTLE_PRICES, type CattleInput } from './carcassValue'
import { DEFAULT_MEAT_SETTINGS, FALLBACK_MEAT_PRICES, meatBasisLines, meatCalcLines, meatDerivation, meatShort, meatValue, sumMeat } from './meatValue'

// Testkuh (erfunden): Holstein, gekalbt, am Schlachttag 7 Jahre alt — die Wachstumskurve ist längst flach
const cow: CattleInput = { birthDate: '2020-01-01', sex: 'w', calved: true, breed: 'HO', sireBreed: null, damBreed: null, weights: [], chtax: [] }
const DAY = '2027-01-01'
const card = (input: CattleInput, week: string | null = '48/2026', prices = FALLBACK_CATTLE_PRICES) => {
  const v = cattleValue(input, DAY, prices)!
  return asMeatValue(v, null, cattleBasis(v, week))
}

describe('Fleischwert Kuh: Klasse', () => {
  it('nicht klassiert: Annahme T3, auf der Karte mit «?»', () => {
    const m = card(cow)
    expect(m.basis?.classLabel).toBe('VK T3')
    expect(m.basis?.classAssumed).toBe(true)
    expect(meatShort(m)).toBe(`VK T3? ${m.kg} kg`)
    expect(meatBasisLines(m)[0]).toBe('Klasse VK T3 (nicht klassiert, Annahme T3) · Preis VK T3 10.00 · Proviande Woche 48/2026')
  })
  it('klassiert: Klasse aus der jüngsten Klassierung, Fettabzug im Preis, ohne «?»', () => {
    const m = card({ ...cow, chtax: [{ date: '2026-12-01', fleshiness: 'T', fat: 3 }, { date: '2026-12-20', fleshiness: 'H', fat: 4 }] })
    expect(m.basis?.classLabel).toBe('VK H4')
    expect(m.basis?.classAssumed).toBe(false)
    expect(meatShort(m)).toBe(`VK H4 ${m.kg} kg`)
    // VK H 10.40 (Ersatztabelle Woche 48/2026), Fettklasse 4 −0.30
    expect(m.pricePerKg).toBe(10.1)
    expect(meatBasisLines(m)[0]).toBe('Klasse VK H4 (klassiert 20.12.2026) · Preis VK H3 10.40, Fett −0.30 · Proviande Woche 48/2026')
  })
})

describe('Fleischwert Kuh: Gewicht und Rechnung', () => {
  it('Waage am Schlachttag: LG ohne «ca.», SG über die Ausbeute geschätzt', () => {
    const m = card({ ...cow, weights: [{ date: DAY, method: 'waage', liveKg: 640 }] })
    // Ausbeute VK T = 4.80 / 10.00 = 48 %; 640 × 0.48 = 307.2 → 307 kg SG; 307 × 10.00 = 3070 Fr.
    expect(m.kg).toBe(307)
    expect(m.basis?.weightMeasured).toBe(true)
    const calc = meatCalcLines(m)
    expect(calc[0]).toBe('640 kg LG × 48 % Ausbeute = ca. 307 kg SG')
    expect(calc[1]).toBe(`ca. 307 kg SG × 10.00 Fr./kg = ${(3070).toLocaleString('de-CH')} Fr.`)
    expect(calc).toHaveLength(2) // ohne Abzüge keine Abzugszeile
    expect(meatBasisLines(m)[1]).toBe('Gewicht: Waage 01.01.2027')
  })
  it('Messband: Lebendgewicht ist eine Schätzung («ca.»)', () => {
    const m = card({ ...cow, weights: [{ date: '2026-12-15', method: 'messband', liveKg: 600 }] })
    expect(m.basis?.weightMeasured).toBe(false)
    expect(meatCalcLines(m)[0]).toMatch(/^ca\. 600 kg LG × 48 % Ausbeute = ca\. 288 kg SG$/)
    expect(meatBasisLines(m)[1]).toBe('Gewicht: Messband 15.12.2026')
  })
  it('Waage früher, Tier wächst noch: fortgeschrieben und damit «ca.»', () => {
    const heifer: CattleInput = { ...cow, birthDate: '2025-06-01', calved: false, weights: [{ date: '2026-06-01', method: 'waage', liveKg: 350 }] }
    const m = card(heifer)
    expect(m.basis?.weightMeasured).toBe(false)
    expect(meatCalcLines(m)[0]).toMatch(/^ca\. \d+ kg LG/)
    expect(meatBasisLines(m)[1]).toBe('Gewicht: Waage 01.06.2026, bis zum Schlachttermin fortgeschrieben')
  })
  it('Auge Schlachtgewicht: keine Zeile über das Lebendgewicht', () => {
    const m = card({ ...cow, weights: [{ date: '2026-12-15', method: 'auge', carcassKg: 300 }] })
    const calc = meatCalcLines(m)
    expect(calc[0]).toBe(`ca. 300 kg SG × 10.00 Fr./kg = ${(3000).toLocaleString('de-CH')} Fr.`)
    expect(meatBasisLines(m)[1]).toBe('Gewicht: Auge 15.12.2026 (SG von Auge)')
  })
  it('ohne Gewicht: Vorgabe aus Alter und Rasse', () => {
    const m = card(cow)
    expect(m.basis?.weightMeasured).toBe(false)
    expect(meatCalcLines(m)[0]).toMatch(/^ca\. 700 kg LG × 48 % Ausbeute = ca\. 336 kg SG$/)
    expect(meatBasisLines(m)[1]).toBe('Gewicht: Vorgabe nach Alter + Rasse HO')
  })
  it('Abzüge je Tier: eigene Zeile bis zum Wert nach Abzügen', () => {
    const settings = { slaughterDate: '', feePerAnimal: 20, transportPerAnimal: 30, priceFactor: 1 }
    const v = cattleValue({ ...cow, weights: [{ date: DAY, method: 'waage', liveKg: 640 }] }, DAY, FALLBACK_CATTLE_PRICES, settings)!
    const m = asMeatValue(v, null, cattleBasis(v, '48/2026', settings))
    expect(meatCalcLines(m)[2]).toBe(`− 50.00 Fr. Abzüge = ${(3020).toLocaleString('de-CH')} Fr.`)
  })
})

describe('Fleischwert Kuh: Preiswoche', () => {
  it('Wochenpreise nicht geladen: Ersatzpreis ausgewiesen', () => {
    expect(card(cow, null).basis?.priceWeek).toBe('Ersatzpreis Proviande Woche 48/2026 (Wochenpreise nicht geladen)')
  })
  it('Woche ohne Preis für die Klasse: Ersatzpreis und welche Zeile fehlt', () => {
    const prices = { 'VK H': { sg: 10.5, lg: 5.5 } } // Woche ohne VK T
    const m = card(cow, '49/2026', prices)
    expect(m.basis?.priceWeek).toBe('Ersatzpreis Woche 48/2026: Proviande Woche 49/2026 ohne Preis VK T3')
  })
})

describe('Karte, Summen und Sortierung rechnen mit demselben Wert', () => {
  it('Grundlagen ändern den Wert nicht', () => {
    const v = cattleValue(cow, DAY, FALLBACK_CATTLE_PRICES)!
    const plain = asMeatValue(v)
    const withBasis = asMeatValue(v, null, cattleBasis(v, '48/2026'))
    expect(withBasis.net).toBe(plain.net)
    expect(sumMeat([withBasis]).net).toBe(sumMeat([plain]).net)
    expect(plain.basis).toBeUndefined()
    expect(meatDerivation(plain)).toEqual([])
  })
})

describe('Fleischwert Schaf: gleiche Herleitung', () => {
  it('Lamm: Vorgabe-Gewicht, LA T3 × Faktor, Abzüge, Woche', () => {
    const m = meatValue('2026-01-31', '2026-11-26', DEFAULT_MEAT_SETTINGS, { ...FALLBACK_MEAT_PRICES, week: '48/2026' })!
    expect(meatShort(m)).toBe('Lamm 20 kg') // Karte ohne Details wie bisher
    expect(meatDerivation(m)).toEqual([
      `ca. 20 kg SG × ${(13.4 * 0.95).toFixed(2)} Fr./kg = ${Math.round(20 * 13.4 * 0.95)} Fr.`,
      `− 11.18 Fr. Abzüge = ${Math.round(20 * 13.4 * 0.95 - 11.18)} Fr.`,
      'Klasse LA T3 (Vorgabe T3) · Preis LA T3 13.40 × 0.95 · Proviande Woche 48/2026',
      'Gewicht: Vorgabe Lamm älter',
    ])
  })
  it('Schaf nach Laktationstagen; ohne Woche: Ersatzpreis', () => {
    const m = meatValue('2022-01-30', '2026-11-26', DEFAULT_MEAT_SETTINGS, FALLBACK_MEAT_PRICES, '2026-08-18')!
    expect(meatBasisLines(m)).toEqual(['Klasse SM T3 (Vorgabe T3) · Preis SM T3 6.30 · Ersatzpreis Proviande Woche 47/2026 (Wochenpreise nicht geladen)', 'Gewicht: Vorgabe Schaf, 100 Laktationstage'])
  })
})

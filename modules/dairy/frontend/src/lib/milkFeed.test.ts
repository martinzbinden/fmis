import { describe, expect, it } from 'vitest'
import { acceptMilkFeed, DEFAULT_MILK_FEED, fmtMilkFeed, milkFeed, milkFeedPoints, milkFeedWindow, normalizeMilkFeed, parseDeviceMilkFeed, type MilkFeedInput, type MilkFeedSettings } from './milkFeed'
import { deviceAdoption, resolveCalc } from '@fmis/tiere/lib/calcSettings'

// feste Werte für die Rechenbeispiele (unabhängig von den Vorgaben des Betriebs)
const S: MilkFeedSettings = { ...DEFAULT_MILK_FEED.sheep, milkingsPerDay: 2, milkPrice: 2.5, declinePerMonth: 0, minDailyKg: 0.1 }
const base: MilkFeedInput = { species: 'sheep', today: '2026-11-15', sample: null, lastBirth: '2026-11-01', dry: false, expectedBirth: null, pregnancy: null }

describe('milkFeed', () => {
  it('ohne Belegung: Annahme Belegung in 30 Tagen + 150 Tage Tragzeit', () => {
    const m = milkFeed({ ...base, sample: { date: '2026-11-15', kg: 0.5, perMilking: true } }, S)
    expect(m.birthBasis).toBe('annahme')
    expect(m.birth).toBe('2027-05-14') // 15.11. + 180 Tage
    expect(m.feedDays).toBe(180)
    expect(m.dailyKg).toBe(1) // 0.5 × 2 Melkungen
    // ohne Rückgang: bis 60 Tage vor der Geburt = 120 Tage à 1 kg
    expect(m.milkDays).toBe(120)
    expect(m.milkKg).toBe(120)
    expect(m.milkValue).toBe(300)
    expect(m.feedCost).toBeCloseTo(180 * 1.5 + 120 * 0.25, 5)
    expect(m.balance).toBeCloseTo(300 - 300, 5)
  })

  it('gemeldete Belegung bestimmt die Geburt; leer danach = Annahme', () => {
    const mated = milkFeed({ ...base, expectedBirth: '2027-03-01' }, S)
    expect(mated.birthBasis).toBe('belegung')
    expect(mated.birth).toBe('2027-03-01')
    const empty = milkFeed({ ...base, expectedBirth: '2027-03-01', pregnancy: { result: 'nein', date: '2026-11-10', examiner: null, method: null, weeks: null } }, S)
    expect(empty.birthBasis).toBe('annahme')
    // Untersuchung zu früh nach der Belegung (hier 9 Tage): die Belegung gilt weiter
    const early = milkFeed({ ...base, expectedBirth: '2027-03-31', pregnancy: { result: 'nein', date: '2026-11-10', examiner: null, method: null, weeks: null } }, S)
    expect(early.birthBasis).toBe('belegung')
  })

  it('trächtig mit Wochen ohne Belegung: Rest der Tragzeit ab der Untersuchung', () => {
    const m = milkFeed({ ...base, pregnancy: { result: 'ja', date: '2026-11-15', examiner: null, method: 'ultraschall', weeks: 10 } }, S)
    expect(m.birthBasis).toBe('untersuchung')
    expect(m.birth).toBe('2027-02-03') // 150 − 70 = 80 Tage
  })

  it('Rückgang und Mindestmenge beenden das Melken früher', () => {
    const s = { ...S, declinePerMonth: 50, minDailyKg: 0.5 }
    const m = milkFeed({ ...base, sample: { date: '2026-11-15', kg: 1, perMilking: false } }, s)
    // 1 kg halbiert sich je 30 Tage: Tag 30 genau 0.5 zählt noch, ab Tag 31 darunter
    expect(m.milkDays).toBe(31)
    expect(m.milkUntil).toBe('2026-12-15')
  })

  it('trocken: keine Milch, nur Futter (negative Bilanz)', () => {
    const m = milkFeed({ ...base, dry: true, expectedBirth: '2027-01-14' }, S)
    expect(m.milkKg).toBe(0)
    expect(m.dailyKg).toBe(0)
    expect(m.balance).toBeCloseTo(-60 * 1.5, 5)
  })

  it('Wägung aus der alten Laktation oder zu alt zählt nicht: Bilanz unbekannt', () => {
    expect(milkFeed({ ...base, sample: { date: '2026-10-01', kg: 1, perMilking: false } }, S).balance).toBeNull()
    expect(milkFeed({ ...base, lastBirth: null, sample: { date: '2026-08-01', kg: 1, perMilking: false } }, S).balance).toBeNull()
    expect(fmtMilkFeed(milkFeed(base, S))).toContain('keine aktuelle Wägung')
  })

  it('Punkte für den Vorschlag: Verlust nach oben (max. +3), Gewinn nach unten (max. −2)', () => {
    expect(milkFeedPoints(-270, 100)).toBe(3)
    expect(milkFeedPoints(-160, 100)).toBe(2)
    expect(milkFeedPoints(-20, 100)).toBe(0)
    expect(milkFeedPoints(160, 100)).toBe(-2)
    expect(milkFeedPoints(900, 100)).toBe(-2)
    expect(milkFeedPoints(-500, 100)).toBe(3)
    expect(milkFeedPoints(null, 100)).toBe(0)
    expect(milkFeedPoints(-500, 0)).toBe(0)
  })

  it('saugende Lämmer: korrigierte Tagesmilch; bis zum Absetzen trinken sie ihren Teil, danach geht er in den Tank', () => {
    const m = milkFeed({ ...base, sample: { date: '2026-11-15', kg: 0.5, perMilking: true }, lambs: { perDay: 2.5, weanInDays: 30 } }, S)
    expect(m.dailyKg).toBe(1)
    expect(m.lambKg).toBe(2.5)
    expect(m.correctedKg).toBe(3.5)
    // 120 Melktage ohne Rückgang: 30 × 1 kg + 90 × 3.5 kg
    expect(m.milkKg).toBeCloseTo(30 * 1 + 90 * 3.5, 5)
  })

  it('nur Lämmer am Eimer (keine saugenden): keine Korrektur', () => {
    const m = milkFeed({ ...base, sample: { date: '2026-11-15', kg: 0.5, perMilking: true }, lambs: null }, S)
    expect(m.correctedKg).toBe(1)
    expect(m.lambKg).toBe(0)
  })

  it('Geburt überfällig: ab heute, kein Melken mehr', () => {
    const m = milkFeed({ ...base, expectedBirth: '2026-11-01', sample: { date: '2026-11-15', kg: 1, perMilking: false } }, S)
    expect(m.birth).toBe('2026-11-15')
    expect(m.milkDays).toBe(0)
    expect(m.feedDays).toBe(0)
  })
})

describe('milkFeedWindow (Summen je Spalte)', () => {
  const S2 = { ...S, feedPricePerKg: 0.6, feedKgPerDay: 2.5, feedPerKgMilk: 0, youngFeedShare: 0.5 }
  it('Milch und Futter für 30 Tage, ohne Rückgang', () => {
    const w = milkFeedWindow({ ...base, sample: { date: '2026-11-15', kg: 1, perMilking: false } }, S2, 30)
    expect(w.milkKg).toBe(30)
    expect(w.milkValue).toBe(75)
    expect(w.feedKg).toBe(75)
    expect(w.feedCost).toBeCloseTo(45, 5)
    expect(w.milkUnknown).toBe(false)
  })
  it('Lämmer am Euter: bis zum Absetzen nur der gemolkene Teil', () => {
    const w = milkFeedWindow({ ...base, sample: { date: '2026-11-15', kg: 1, perMilking: false }, lambs: { perDay: 2, weanInDays: 10 } }, S2, 30)
    expect(w.milkKg).toBeCloseTo(10 * 1 + 20 * 3, 5)
  })
  it('Jungtier frisst den halben Anteil, melkt nicht', () => {
    const w = milkFeedWindow({ ...base, lastBirth: null }, S2, 30, true)
    expect(w).toMatchObject({ milkKg: 0, feedKg: 37.5, milkUnknown: false })
  })
  it('melkende Aue ohne Wägung: Milch unbekannt', () => {
    expect(milkFeedWindow(base, S2, 1).milkUnknown).toBe(true)
  })
  it('nach dem Trockenstellen keine Milch mehr', () => {
    const w = milkFeedWindow({ ...base, sample: { date: '2026-11-15', kg: 1, perMilking: false }, expectedBirth: '2027-01-24' }, S2, 90)
    expect(w.milkKg).toBe(10) // Trockenstellen 60 Tage vor dem 24.1. = 25.11.
  })
})

describe('Einstellungen auf allen Geräten (Grundwert ← Gruppe)', () => {
  it('alte Gerätewerte lesen: unbrauchbares fällt auf die Vorgaben, kaputt = keine', () => {
    expect(parseDeviceMilkFeed(null, 'sheep')).toBeNull()
    expect(parseDeviceMilkFeed('{kaputt', 'sheep')).toBeNull()
    expect(parseDeviceMilkFeed('[1]', 'sheep')).toBeNull()
    expect(parseDeviceMilkFeed('{"milkPrice":"3.1","feedKgPerDay":-1,"foo":2}', 'sheep')).toEqual({ ...DEFAULT_MILK_FEED.sheep, milkPrice: 3.1 })
  })
  it('Entwurf: leere oder negative Felder nehmen den darunterliegenden Wert', () => {
    const below = { ...DEFAULT_MILK_FEED.sheep, milkPrice: 3 }
    expect(normalizeMilkFeed({ ...below, milkPrice: Number.NaN, feedKgPerDay: -2, frPerPoint: 0 }, below)).toEqual({ ...below, frPerPoint: 0 })
  })
  it('gespeicherte Werte: nur Zahlen ab 0', () => {
    expect(resolveCalc(DEFAULT_MILK_FEED.cattle, { milkPrice: -1, minDailyKg: '5', feedKgPerDay: 12 }, { milkPrice: 0.8 }, acceptMilkFeed)).toEqual({ ...DEFAULT_MILK_FEED.cattle, feedKgPerDay: 12, milkPrice: 0.8 })
  })
  it('Übernahme: nur die Abweichungen der Gerätewerte von den Vorgaben', () => {
    const device = parseDeviceMilkFeed(JSON.stringify({ ...DEFAULT_MILK_FEED.sheep, milkPrice: 3.2 }), 'sheep')
    expect(deviceAdoption({ loaded: true, done: false, canWrite: true, kind: 'milkFeed', baseRaw: null, device, defaults: DEFAULT_MILK_FEED.sheep }).write).toEqual({ milkPrice: 3.2 })
  })
})

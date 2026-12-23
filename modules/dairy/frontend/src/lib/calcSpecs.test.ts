// Sätze Rechenwerte des Moduls (lib/calcSpec.ts): Übernahme alter Gerätewerte, Prüfung gespeicherter Werte, Entwürfe.
// Testwerte erfunden.
import { describe, expect, it } from 'vitest'
import { diffCalc, resolveCalc } from '@fmis/tiere/lib/calcSettings'
import { acceptNumberFrom, normalizeWith, parseDeviceNumbers, parseDeviceObject } from './calcSpec'
import { DEFAULT_LAMB_MILK, LAMB_MILK_SPEC } from './lambMilk'
import { DEFAULT_MEAT_SETTINGS, MEAT_SPEC, parseDeviceMeat } from './meatValue'
import { CATTLE_VALUE_SPEC, DEFAULT_CATTLE_SETTINGS, parseDeviceCattle } from './carcassValue'
import { DEFAULT_LAMB_VALUE, LAMB_VALUE_SPEC } from './lambValue'
import { DEFAULT_GAIN_LIMITS, GAIN_LIMITS_SPEC, gainLimitsInvalid, normalizeGainDraft, parseDeviceGain } from './lambGainLimits'
import { CULLING_SPEC } from './cullingSettings'
import { DEFAULT_THRESHOLDS } from './culling'
import { DEFAULT_STALL_RULES, normalizeRules, RULE_FIELDS, STALL_RULES_SPEC } from './stallRules'
import { DEFAULT_SELECTION_SETTINGS, SELECTION_SPEC, parseDeviceSelection } from './lambSelection'
import { DEFAULT_SLAUGHTER_CALC, SLAUGHTER_SPEC, parseDeviceSlaughter } from './slaughterLambs'
import { DEFAULT_GROUP_CALC, GROUP_COMPARE_SPEC, parseDeviceGroup } from './groupCompare'
import { MILK_FEED_SPEC } from './milkFeed'

describe('Hilfen', () => {
  it('parseDeviceObject: nur Objekte', () => {
    expect(parseDeviceObject(null)).toBeNull()
    expect(parseDeviceObject('kaputt')).toBeNull()
    expect(parseDeviceObject('[1]')).toBeNull()
    expect(parseDeviceObject('null')).toBeNull()
    expect(parseDeviceObject('{"a":1}')).toEqual({ a: 1 })
  })
  it('parseDeviceNumbers: Text als Zahl wie die alten Lader, Unbrauchbares bleibt bei der Vorgabe, auf Wunsch gerundet', () => {
    const d = { a: 1, b: 2 }
    expect(parseDeviceNumbers('{"a":"3","b":-1,"c":9}', d, (v) => v >= 0)).toEqual({ a: 3, b: 2 })
    expect(parseDeviceNumbers('{"a":2.6}', d, () => true, true)).toEqual({ a: 3, b: 2 })
  })
  it('normalizeWith: unbrauchbare Felder aus dem darunterliegenden Wert', () => {
    const n = normalizeWith<{ a: number; b: number }>(acceptNumberFrom(0, true))
    expect(n({ a: Number.NaN, b: 0 }, { a: 5, b: 6 })).toEqual({ a: 5, b: 6 })
  })
})

describe('kinds', () => {
  it('jeder Satz hat ein eigenes kind', () => {
    const kinds = [MILK_FEED_SPEC, LAMB_MILK_SPEC, MEAT_SPEC, CATTLE_VALUE_SPEC, LAMB_VALUE_SPEC, GAIN_LIMITS_SPEC, CULLING_SPEC, STALL_RULES_SPEC, SELECTION_SPEC, SLAUGHTER_SPEC, GROUP_COMPARE_SPEC].map((s) => s.kind)
    expect(new Set(kinds).size).toBe(kinds.length)
  })
  it('Zuchtziel und Preise nur als Grundwert, übrige je Gruppe', () => {
    expect([LAMB_VALUE_SPEC, SELECTION_SPEC, SLAUGHTER_SPEC, GROUP_COMPARE_SPEC].every((s) => s.baseOnly)).toBe(true)
    expect([LAMB_MILK_SPEC, MEAT_SPEC, CATTLE_VALUE_SPEC, GAIN_LIMITS_SPEC, CULLING_SPEC, STALL_RULES_SPEC].some((s) => s.baseOnly)).toBe(false)
  })
  it('alte Schlüssel wie bisher im Gerät', () => {
    expect(LAMB_MILK_SPEC.deviceKey('m', 'sheep')).toBe('m_lamb_milk')
    expect(MEAT_SPEC.deviceKey('m', 'sheep')).toBe('m_meat_settings')
    expect(CATTLE_VALUE_SPEC.deviceKey('m', 'cattle')).toBe('m_cattle_value_settings')
    expect(LAMB_VALUE_SPEC.deviceKey('m', 'sheep')).toBe('m_lamb_value')
    expect(GAIN_LIMITS_SPEC.deviceKey('m', 'cattle')).toBe('fmis.dairy.jungtiere.zunahme.cattle')
    expect(CULLING_SPEC.deviceKey('m', 'sheep')).toBe('m_culling_thresholds')
    expect(STALL_RULES_SPEC.deviceKey('m', 'sheep')).toBe('m_stall_rules')
    expect(SELECTION_SPEC.deviceKey('m', 'sheep')).toBe('m_lamb_selection')
    expect(SLAUGHTER_SPEC.deviceKey('m', 'sheep')).toBe('m_slaughter_lambs')
    expect(GROUP_COMPARE_SPEC.deviceKey('m', 'sheep')).toBe('m_group_compare')
  })
})

describe('Milch der Lämmer', () => {
  it('nur Zahlen über 0', () => {
    expect(LAMB_MILK_SPEC.parseDevice('{"factor":4,"maxDays":0}', 'sheep')).toEqual({ ...DEFAULT_LAMB_MILK, factor: 4 })
    expect(resolveCalc(DEFAULT_LAMB_MILK, { factor: 0, minDays: 9 }, null, LAMB_MILK_SPEC.accept)).toEqual({ ...DEFAULT_LAMB_MILK, minDays: 9 })
  })
})

describe('Fleischwert', () => {
  it('alte Vorgaben werden auch bei der Übernahme angehoben, eigene Werte bleiben', () => {
    const d = parseDeviceMeat(JSON.stringify({ ...DEFAULT_MEAT_SETTINGS, lambKgOld: 13.2, lambKgYoung: 14.5, lambKgMid: 14.8, sheepKgLate: 26, slaughterDate: '2026-11-30' }))!
    expect(d).toEqual({ ...DEFAULT_MEAT_SETTINGS, sheepKgLate: 26, slaughterDate: '2026-11-30' })
    expect(diffCalc(d, DEFAULT_MEAT_SETTINGS)).toEqual({ sheepKgLate: 26, slaughterDate: '2026-11-30' })
    expect(parseDeviceMeat('{"slaughterDate":"bald","feePerAnimal":-2}')).toEqual(DEFAULT_MEAT_SETTINGS)
  })
  it('Schlachttermin als Datum oder leer', () => {
    expect(resolveCalc(DEFAULT_MEAT_SETTINGS, { slaughterDate: '30.11.2026' }, { slaughterDate: '2026-12-01' }, MEAT_SPEC.accept).slaughterDate).toBe('2026-12-01')
    expect(resolveCalc(DEFAULT_MEAT_SETTINGS, { slaughterDate: '2026-12-01' }, { slaughterDate: '' }, MEAT_SPEC.accept).slaughterDate).toBe('')
  })
})

describe('Schlachtwert Rindvieh', () => {
  it('Übernahme und Prüfung', () => {
    expect(parseDeviceCattle('{"slaughterDate":"2026-12-24","priceFactor":"0.95","feePerAnimal":-1}')).toEqual({ ...DEFAULT_CATTLE_SETTINGS, slaughterDate: '2026-12-24', priceFactor: 0.95 })
    expect(resolveCalc(DEFAULT_CATTLE_SETTINGS, { transportPerAnimal: 20, priceFactor: -1 }, null, CATTLE_VALUE_SPEC.accept)).toEqual({ ...DEFAULT_CATTLE_SETTINGS, transportPerAnimal: 20 })
  })
})

describe('Zucht-Mehrwert', () => {
  it('Vorgaben je Tierart', () => {
    expect(LAMB_VALUE_SPEC.parseDevice('{"lactations":5}', 'cattle')).toEqual({ ...DEFAULT_LAMB_VALUE.cattle, lactations: 5 })
  })
})

describe('Ampel Tageszunahme', () => {
  it('Übernahme: ungültige Grenzen → Vorgabe (damit nichts zu übernehmen)', () => {
    expect(parseDeviceGain('{"good":300,"low":120}', 'sheep')).toEqual({ good: 300, low: 120 })
    expect(parseDeviceGain('{"good":100,"low":200}', 'sheep')).toEqual(DEFAULT_GAIN_LIMITS.sheep)
    expect(parseDeviceGain(null, 'sheep')).toBeNull()
  })
  it('Entwurf: gerundet, «rot unter» über «grün ab» gesperrt', () => {
    expect(normalizeGainDraft({ good: 260.4, low: Number.NaN }, DEFAULT_GAIN_LIMITS.sheep)).toEqual({ good: 260, low: 150 })
    expect(gainLimitsInvalid({ good: 100, low: 200 })).toMatch(/rot unter/)
    expect(gainLimitsInvalid({ good: Number.NaN, low: 100 })).toMatch(/ausfüllen/)
    expect(gainLimitsInvalid({ good: 200, low: 200 })).toBeNull()
  })
  it('gespeichert: nur ganze Zahlen 0–3000', () => {
    expect(resolveCalc(DEFAULT_GAIN_LIMITS.cattle, { good: 900.5, low: 3001 }, { low: 450 }, GAIN_LIMITS_SPEC.accept)).toEqual({ good: 800, low: 450 })
  })
})

describe('Schwellen der Ausmerzliste', () => {
  it('alle endlichen Zahlen, wie bisher auch negative', () => {
    expect(CULLING_SPEC.parseDevice('{"services":4,"udderBreedingValue":-1}', 'cattle')).toEqual({ ...DEFAULT_THRESHOLDS.cattle, services: 4, udderBreedingValue: -1 })
  })
})

describe('Stall-Regeln', () => {
  it('ganze Zahlen ab 0', () => {
    expect(STALL_RULES_SPEC.parseDevice('{"absetzenDay":"42.6","eimerDay":-3}', 'sheep')).toEqual({ ...DEFAULT_STALL_RULES.sheep, absetzenDay: 43 })
    expect(normalizeRules({ ...DEFAULT_STALL_RULES.sheep, absetzenDay: 44.4, eimerDay: Number.NaN }, DEFAULT_STALL_RULES.sheep)).toEqual({ ...DEFAULT_STALL_RULES.sheep, absetzenDay: 44 })
    expect(resolveCalc(DEFAULT_STALL_RULES.sheep, { absetzenDay: 45.5 }, { absetzenDay: 50 }, STALL_RULES_SPEC.accept).absetzenDay).toBe(50)
  })
  it('Besamen: Vorgaben Rindvieh Erstkalben mit 24 Monaten und Tag 45, Schafe aus und ohne Feld im Editor', () => {
    expect(DEFAULT_STALL_RULES.cattle).toMatchObject({ erstkalbenMonate: 24, besamenAbTage: 45 })
    expect(DEFAULT_STALL_RULES.sheep).toMatchObject({ erstkalbenMonate: 0, besamenAbTage: 0 })
    expect(RULE_FIELDS.cattle.filter((f) => /^(besamen|erstkalben)/.test(f.key)).map((f) => f.label)).toEqual(['Ziel Erstkalbealter der Rinder (Monate)', 'Kühe besamen ab Tag nach der Abkalbung'])
    expect(RULE_FIELDS.sheep.some((f) => /^(besamen|erstkalben)/.test(f.key))).toBe(false)
  })
  it('ältere gespeicherte Sätze ohne «besamen ab»: es gilt die Vorgabe, der Rest bleibt', () => {
    const c = DEFAULT_STALL_RULES.cattle
    // Grundwert und Gruppe von vor 12.2026 (ohne die neuen Felder)
    expect(resolveCalc(c, { trockenDays: 56 }, { abtraenkenDays: 120 }, STALL_RULES_SPEC.accept)).toEqual({ ...c, trockenDays: 56, abtraenkenDays: 120 })
    expect(resolveCalc(c, null, null, STALL_RULES_SPEC.accept)).toEqual(c)
    // Grundwert der Tierart, Abweichung der Gruppe, unbrauchbarer Wert
    expect(resolveCalc(c, { erstkalbenMonate: 25 }, { besamenAbTage: 60 }, STALL_RULES_SPEC.accept)).toMatchObject({ erstkalbenMonate: 25, besamenAbTage: 60 })
    expect(resolveCalc(c, { erstkalbenMonate: 25 }, { erstkalbenMonate: 27 }, STALL_RULES_SPEC.accept).erstkalbenMonate).toBe(27)
    expect(resolveCalc(c, { erstkalbenMonate: -3, besamenAbTage: 'bald' }, null, STALL_RULES_SPEC.accept)).toEqual(c)
    // alter Gerätewert und Entwurf ohne die Felder
    expect(STALL_RULES_SPEC.parseDevice('{"trockenDays":50}', 'cattle')).toEqual({ ...c, trockenDays: 50 })
    const old = { ...c, trockenDays: 50 } as Partial<typeof c>
    delete old.erstkalbenMonate
    delete old.besamenAbTage
    expect(normalizeRules(old as typeof c, c)).toEqual({ ...c, trockenDays: 50 })
    expect(normalizeRules({ ...c, erstkalbenMonate: 25.6, besamenAbTage: Number.NaN }, c)).toEqual({ ...c, erstkalbenMonate: 26 })
    // gespeichert wird nur, was abweicht
    expect(diffCalc({ ...c, besamenAbTage: 60 }, c)).toEqual({ besamenAbTage: 60 })
  })
})

describe('Gewichtung der Zuchtauswahl', () => {
  it('Zahlen ab 0 und der Wahrheitswert scc12m', () => {
    expect(parseDeviceSelection('{"weightSire":0.2,"scc12m":true,"weightScc":"x"}')).toEqual({ ...DEFAULT_SELECTION_SETTINGS, weightSire: 0.2, scc12m: true })
  })
})

describe('Preise Schlachtlämmer und Gruppen', () => {
  it('«eigene Preise» als Feld mit Vorgabe nein', () => {
    expect(parseDeviceSlaughter('{"priceLamb":14,"ownPrices":true}')).toEqual({ ...DEFAULT_SLAUGHTER_CALC, priceLamb: 14, ownPrices: true })
    expect(parseDeviceSlaughter('{"carcassKg":20}')!.ownPrices).toBe(false)
  })
  it('Gruppen: leere Preise und Gewichte als null, Übernahme und Rücklesen', () => {
    const d = parseDeviceGroup('{"priceYoung":null,"carcassAdult":30,"minAgeMonths":null,"ownPrices":true}', 'sheep')!
    expect(d).toEqual({ ...DEFAULT_GROUP_CALC.sheep, priceYoung: null, carcassAdult: 30, ownPrices: true })
    const diff = diffCalc(d, DEFAULT_GROUP_CALC.sheep)
    expect(diff).toEqual({ priceYoung: null, carcassAdult: 30, ownPrices: true })
    expect(resolveCalc(DEFAULT_GROUP_CALC.sheep, diff, null, GROUP_COMPARE_SPEC.accept)).toEqual(d)
    // Rindvieh: Vorgabe null, eigener Preis gilt
    expect(resolveCalc(DEFAULT_GROUP_CALC.cattle, { priceAdult: 8.2 }, null, GROUP_COMPARE_SPEC.accept).priceAdult).toBe(8.2)
  })
})

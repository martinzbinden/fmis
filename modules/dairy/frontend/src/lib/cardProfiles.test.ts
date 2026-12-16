import { describe, expect, it } from 'vitest'
import { answerModeHint, cardProfile, loadCardMode, loadProfileOverrides, needsModeHint, parseOverrides, profileDefaults, profileFields, saveCardMode, saveProfileOverrides, setProfileFields } from './cardProfiles'

function memStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }
}

const tier = (p: Partial<Parameters<typeof cardProfile>[0]>) => cardProfile({ sex: 'w', ageMonths: 40, lastBirth: null, lactationStart: null, dry: false, ...p })

describe('cardProfile', () => {
  it('Lamm: ohne Geburt und unter 12 Monaten, beide Geschlechter', () => {
    expect(tier({ ageMonths: 3 })).toBe('lamm')
    expect(tier({ ageMonths: 11, sex: 'm' })).toBe('lamm')
    expect(tier({ ageMonths: 5, sex: null })).toBe('lamm')
  })
  it('Bock: männlich oder kastriert ab 12 Monaten, auch ohne Alter', () => {
    expect(tier({ ageMonths: 12, sex: 'm' })).toBe('bock')
    expect(tier({ ageMonths: 30, sex: 'k' })).toBe('bock')
    expect(tier({ ageMonths: null, sex: 'm' })).toBe('bock')
  })
  it('laktierend: weiblich mit Geburt oder Laktationsbeginn, nicht trocken', () => {
    expect(tier({ lastBirth: '2026-11-01' })).toBe('laktierend')
    expect(tier({ lactationStart: '2026-11-01' })).toBe('laktierend')
    // jung, aber schon geboren
    expect(tier({ ageMonths: 11, lastBirth: '2026-11-01' })).toBe('laktierend')
  })
  it('galt: trocken, ab 12 Monaten ohne Geburt, fehlende Angaben', () => {
    expect(tier({ lastBirth: '2026-01-01', dry: true })).toBe('galt')
    expect(tier({ ageMonths: 14 })).toBe('galt')
    expect(tier({ ageMonths: null })).toBe('galt')
    expect(tier({ ageMonths: null, sex: null })).toBe('galt')
  })
})

describe('Vorgaben und Abweichungen', () => {
  it('Kühe ohne Felder nur für Schafe', () => {
    expect(profileDefaults('galt', 'sheep')).toContain('litter')
    expect(profileDefaults('galt', 'cattle')).not.toContain('litter')
  })
  it('nur Abweichungen speichern, gleich wie Vorgabe = weg', () => {
    const ov = setProfileFields({}, 'lamm', 'sheep', ['growth', 'zw'])
    expect(ov).toEqual({ lamm: { plus: ['zw'], minus: ['choice', 'lambValue'] } })
    expect(profileFields('lamm', 'sheep', ov)).toEqual(['growth', 'zw'])
    expect(setProfileFields(ov, 'lamm', 'sheep', profileDefaults('lamm', 'sheep'))).toEqual({})
  })
  it('liest robust', () => {
    expect(parseOverrides(null)).toEqual({})
    expect(parseOverrides('kaputt')).toEqual({})
    expect(parseOverrides('[1,2]')).toEqual({})
    expect(parseOverrides('{"lamm":{"plus":["zw","gibtsnicht","zw"],"minus":"x"},"fremd":{"plus":["zw"]},"bock":{"plus":[],"minus":[]}}')).toEqual({ lamm: { plus: ['zw'], minus: [] } })
    // dasselbe Feld in plus und minus: plus gilt
    expect(parseOverrides('{"galt":{"plus":["zw"],"minus":["zw","due"]}}')).toEqual({ galt: { plus: ['zw'], minus: ['due'] } })
  })
  it('speichert und lädt, leer entfernt den Schlüssel', () => {
    const s = memStore()
    saveProfileOverrides('m', { bock: { plus: ['ltl'], minus: [] } }, s)
    expect(loadProfileOverrides('m', s)).toEqual({ bock: { plus: ['ltl'], minus: [] } })
    saveProfileOverrides('m', {}, s)
    expect(s.m.has('m_board_card_profiles')).toBe(false)
  })
})

describe('Modus', () => {
  it('ohne Modus: mit eigener Auswahl «eigene», sonst «tier»', () => {
    expect(loadCardMode('m', memStore())).toBe('tier')
    expect(loadCardMode('m', memStore({ m_board_card_fields: '["milk"]' }))).toBe('eigene')
    expect(loadCardMode('m', memStore({ m_board_card_fields: '["milk"]', m_board_card_mode: 'tier' }))).toBe('tier')
    expect(loadCardMode('m', memStore({ m_board_card_mode: 'quatsch' }))).toBe('tier')
    expect(loadCardMode('m', null)).toBe('tier')
  })
  it('Vorschlag nur mit eigener Auswahl, ohne Modus und nur einmal', () => {
    expect(needsModeHint('m', memStore())).toBe(false)
    const s = memStore({ m_board_card_fields: '["milk"]' })
    expect(needsModeHint('m', s)).toBe(true)
    answerModeHint('m', 'eigene', s)
    expect(needsModeHint('m', s)).toBe(false)
    expect(loadCardMode('m', s)).toBe('eigene')
    // eigene Auswahl bleibt erhalten
    expect(s.m.get('m_board_card_fields')).toBe('["milk"]')
    const t = memStore({ m_board_card_fields: '["milk"]' })
    saveCardMode('m', 'tier', t)
    expect(needsModeHint('m', t)).toBe(false)
  })
})

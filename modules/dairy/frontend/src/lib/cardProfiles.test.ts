import { describe, expect, it } from 'vitest'
import { answerModeHint, cardProfile, cardProfiles, loadCardMode, loadProfileOverrides, needsModeHint, parseOverrides, profileDefaults, profileFields, resolveCardMode, saveCardMode, saveProfileOverrides, setProfileFields } from './cardProfiles'

function memStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }
}

const tier = (p: Partial<Parameters<typeof cardProfile>[0]>, species: 'sheep' | 'cattle' = 'sheep') => cardProfile({ sex: 'w', ageMonths: 40, lastBirth: null, lactationStart: null, dry: false, ...p }, species)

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

describe('Profil «Rinder»', () => {
  it('nur Rindvieh: weiblich, ab 12 Monaten, ohne Geburt und Laktation', () => {
    expect(tier({ ageMonths: 12 }, 'cattle')).toBe('rind')
    expect(tier({ ageMonths: 30, dry: true }, 'cattle')).toBe('rind')
    expect(tier({ ageMonths: 14 }, 'sheep')).toBe('galt')
    expect(tier({ ageMonths: 11 }, 'cattle')).toBe('lamm')
    expect(tier({ ageMonths: 14, sex: 'm' }, 'cattle')).toBe('bock')
    expect(tier({ ageMonths: 14, sex: null }, 'cattle')).toBe('galt')
    expect(tier({ ageMonths: null }, 'cattle')).toBe('galt')
    expect(tier({ lastBirth: '2026-01-01' }, 'cattle')).toBe('laktierend')
    expect(tier({ lastBirth: '2026-01-01', dry: true }, 'cattle')).toBe('galt')
    expect(tier({ parity: 2 }, 'cattle')).toBe('galt')
    expect(tier({ lactationNumber: 1 }, 'cattle')).toBe('galt')
  })
  it('Vorgaben: Rinder mit Gewicht; Schafe ohne das neue Profil und ohne das Feld', () => {
    expect(profileDefaults('rind', 'cattle')).toEqual(['weight', 'service', 'due', 'meat'])
    expect(profileDefaults('lamm', 'cattle')).toContain('weight')
    expect(profileDefaults('bock', 'cattle')).toContain('weight')
    expect(profileDefaults('lamm', 'sheep')).toEqual(['growth', 'choice', 'lambValue'])
    expect(profileDefaults('bock', 'sheep')).toEqual(['zw', 'meat'])
    expect(cardProfiles('sheep')).toEqual(['laktierend', 'lamm', 'galt', 'bock'])
    expect(cardProfiles('cattle')).toEqual(['laktierend', 'lamm', 'rind', 'galt', 'bock'])
  })
  it('gespeicherte Abweichungen bleiben gültig, «rind» wird mitgelesen', () => {
    const old = parseOverrides('{"galt":{"plus":["zw"],"minus":[]},"lamm":{"plus":[],"minus":["choice"]}}')
    expect(profileFields('lamm', 'cattle', old)).toEqual(['growth', 'weight', 'lambValue'])
    expect(profileFields('rind', 'cattle', old)).toEqual(['weight', 'service', 'due', 'meat'])
    expect(parseOverrides('{"rind":{"plus":["zw"],"minus":["meat"]}}')).toEqual({ rind: { plus: ['zw'], minus: ['meat'] } })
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
  it('Auswahl: gespeicherter Modus gilt, sonst eigene Felder, angepasste Profile, Kurzfassung', () => {
    const none = { mode: null, hasFields: false, hasOverrides: false }
    expect(resolveCardMode(none)).toBe('kurz')
    expect(resolveCardMode({ ...none, hasOverrides: true })).toBe('tier')
    expect(resolveCardMode({ ...none, hasFields: true })).toBe('eigene')
    // wie bis anhin: ohne Modus geht die eigene Auswahl vor
    expect(resolveCardMode({ ...none, hasFields: true, hasOverrides: true })).toBe('eigene')
    for (const mode of ['kurz', 'tier', 'eigene'] as const) expect(resolveCardMode({ mode, hasFields: true, hasOverrides: true })).toBe(mode)
    expect(resolveCardMode({ ...none, mode: 'quatsch' })).toBe('kurz')
    expect(resolveCardMode({ ...none, mode: 'quatsch', hasOverrides: true })).toBe('tier')
  })
  it('liest den Modus dieses Geräts', () => {
    expect(loadCardMode('m', memStore())).toBe('kurz')
    expect(loadCardMode('m', null)).toBe('kurz')
    expect(loadCardMode('m', memStore({ m_board_card_fields: '["milk"]' }))).toBe('eigene')
    expect(loadCardMode('m', memStore({ m_board_card_fields: '["milk"]', m_board_card_mode: 'tier' }))).toBe('tier')
    expect(loadCardMode('m', memStore({ m_board_card_profiles: '{"lamm":{"plus":["zw"],"minus":[]}}' }))).toBe('tier')
    // die unveränderte alte Vorgabe ist keine eigene Wahl
    expect(loadCardMode('m', memStore({ m_board_card_fields: '["milk","scc","spark"]' }))).toBe('kurz')
    expect(loadCardMode('m', memStore({ m_board_card_fields: '["milk","scc"]' }))).toBe('eigene')
    // ohne wirksame Abweichung zählt der Schlüssel nicht
    expect(loadCardMode('m', memStore({ m_board_card_profiles: '{"lamm":{"plus":[],"minus":[]}}' }))).toBe('kurz')
    const s = memStore({ m_board_card_profiles: '{"lamm":{"plus":["zw"],"minus":[]}}' })
    saveCardMode('m', 'kurz', s)
    expect(loadCardMode('m', s)).toBe('kurz')
    expect(loadProfileOverrides('m', s)).toEqual({ lamm: { plus: ['zw'], minus: [] } })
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

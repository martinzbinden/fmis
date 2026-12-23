import { describe, expect, it } from 'vitest'
import { draftSire, keepKnownIds, matingDraftAccepts, matingDraftEmpty, presetIds, type MatingDraft, type MatingDraftBase } from './matingDraft'

const ram = { key: 'CH900', ear_tag: 'CH 900', name: 'Testwidder' }
const other = { key: 'CH901', ear_tag: 'CH 901', name: '' }
const blankSire = { key: null, ear_tag: '', name: '' }

const opened: MatingDraft = { ids: ['a1'], sire: ram, kind: 'natursprung', from: '2026-10-01', to: '', notes: '', color: 'rot' }
const base: MatingDraftBase = { preset: ['a1'], sire: ram, to: '', color: 'rot' }

describe('Entwurf der Belegung', () => {
  it('Aufruf von der Tierseite ohne Eingabe ist kein Entwurf', () => {
    expect(matingDraftEmpty(opened, base)).toBe(true)
    // Art und «von» allein zählen nicht
    expect(matingDraftEmpty({ ...opened, kind: 'kb', from: '2026-09-30' }, base)).toBe(true)
    // Vorbelegung entfernt
    expect(matingDraftEmpty({ ...opened, ids: [] }, base)).toBe(true)
  })

  it('zählt Tiere ausser der Vorbelegung, Vater, Bemerkung, bis und Farbe', () => {
    expect(matingDraftEmpty({ ...opened, ids: ['a1', 'a2'] }, base)).toBe(false)
    expect(matingDraftEmpty({ ...opened, ids: ['a1'] }, { ...base, preset: [] })).toBe(false)
    expect(matingDraftEmpty({ ...opened, sire: other }, base)).toBe(false)
    expect(matingDraftEmpty({ ...opened, sire: blankSire }, base)).toBe(false)
    expect(matingDraftEmpty({ ...opened, notes: 'unruhig' }, base)).toBe(false)
    expect(matingDraftEmpty({ ...opened, notes: '   ' }, base)).toBe(true)
    expect(matingDraftEmpty({ ...opened, to: '2026-10-20' }, base)).toBe(false)
    expect(matingDraftEmpty({ ...opened, color: 'blau' }, base)).toBe(false)
  })

  it('Farbe zählt nur bei Natursprung', () => {
    expect(matingDraftEmpty({ ...opened, kind: 'kb', color: 'blau' }, base)).toBe(true)
  })

  it('ohne zuletzt eingesetzten Vater ist «kein Vater» der Ausgangszustand', () => {
    const b = { ...base, sire: null, color: null }
    expect(matingDraftEmpty({ ...opened, sire: blankSire, color: null }, b)).toBe(true)
    expect(matingDraftEmpty({ ...opened, sire: { ...blankSire, name: 'Fremdwidder' }, color: null }, b)).toBe(false)
  })

  it('nach dem Speichern behaltene Werte zählen nicht', () => {
    const after = { preset: [], sire: other, to: '2026-10-20', color: 'gruen' as const }
    expect(matingDraftEmpty({ ...opened, ids: [], sire: other, to: '2026-10-20', color: 'gruen' }, after)).toBe(true)
  })

  it('lädt mit Vorbelegung nur einen Entwurf, der das Tier enthält', () => {
    expect(matingDraftAccepts({ ...opened, ids: ['a2', 'a1'] }, ['a1'])).toBe(true)
    expect(matingDraftAccepts({ ...opened, ids: ['a2'] }, ['a1'])).toBe(false)
    expect(matingDraftAccepts({ ...opened, ids: [] }, ['a1'])).toBe(false)
    expect(matingDraftAccepts({ ...opened, ids: ['a2'] }, [])).toBe(true)
    expect(matingDraftAccepts({ ...opened, ids: ['a1'] }, ['a1', 'a2'])).toBe(false)
  })

  it('mehrere Tiere aus der Adresse', () => {
    expect(presetIds('a1,a2, a1')).toEqual(['a1', 'a2'])
    expect(presetIds(null)).toEqual([])
    expect(matingDraftEmpty({ ...opened, ids: ['a1', 'a2'] }, { ...base, preset: ['a1', 'a2'] })).toBe(true)
  })

  it('lässt unbekannte Tiere weg und sichert nur die JSON-Teile des Vaters', () => {
    expect(keepKnownIds(['a3', 'weg', 'a1'], new Set(['a1', 'a3']))).toEqual(['a3', 'a1'])
    const withExtra = { ...ram, lastUsed: '2026-09-01' } as typeof ram
    expect(draftSire(withExtra)).toEqual(ram)
  })
})

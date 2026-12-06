import { describe, expect, it } from 'vitest'
import { bumpDraft, cancelEntry, confirmEntry, fmtKg, kgOf, parseKg, pendingSave, setDraft, startEdit, syncEntry, tapRow, type MilkEntryState } from './milkEntry'

const open = (slotId: string, stored: number | null) => tapRow(null, slotId, stored)

describe('tapRow', () => {
  it('Zeile ohne Milch öffnet direkt zum Eingeben', () => {
    expect(open('a', null)).toEqual({ slotId: 'a', phase: 'edit', stored: null, draft: null, dirty: false })
    expect(open('a', 0)?.phase).toBe('edit')
  })
  it('Zeile mit Milch fragt zuerst nach', () => {
    const s = open('a', 2.4)
    expect(s?.phase).toBe('ask')
    expect(bumpDraft(s, 0.1)).toBe(s) // ohne «Ändern» keine Änderung
    expect(startEdit(s)?.phase).toBe('edit')
  })
  it('unveränderte Zeile: Tipp auf andere Zeile wechselt dorthin', () => {
    expect(tapRow(open('a', null), 'b', 1.5)?.slotId).toBe('b')
    expect(tapRow(open('a', 2), 'b', null)).toEqual(open('b', null)) // auch aus der Nachfrage
    const back = bumpDraft(bumpDraft(open('a', null), 0.1), -0.1) // hin und zurück = unverändert
    expect(back?.dirty).toBe(false)
    expect(tapRow(back, 'b', null)?.slotId).toBe('b')
  })
  it('veränderte Zeile: Fehltipp auf andere Zeile tut nichts', () => {
    const s = bumpDraft(open('a', null), 0.5)
    expect(s?.dirty).toBe(true)
    expect(tapRow(s, 'b', 1)).toBe(s)
  })
  it('Tipp auf die offene Zeile ändert nichts', () => {
    const s = open('a', 2)
    expect(tapRow(s, 'a', 2)).toBe(s)
  })
})

describe('Entwurf', () => {
  it('rundet und bleibt in 0–99', () => {
    let s: MilkEntryState = open('a', null)
    s = bumpDraft(s, -0.1)
    expect(s?.draft).toBe(0)
    s = setDraft(s, 120)
    expect(s?.draft).toBe(99)
    s = setDraft(s, 1.234)
    expect(s?.draft).toBe(1.23)
    s = bumpDraft(bumpDraft(bumpDraft(setDraft(s, 0), 0.1), 0.1), 0.1)
    expect(s?.draft).toBe(0.3)
  })
  it('Text lesen: Komma, leer, ungültig', () => {
    expect(parseKg('2,4')).toBe(2.4)
    expect(parseKg(' ')).toBeNull()
    expect(parseKg('abc')).toBeUndefined()
    expect(parseKg('-1')).toBeUndefined()
    expect(parseKg('150')).toBe(99)
    expect(fmtKg(2)).toBe('2.0')
    expect(fmtKg(2.25)).toBe('2.25')
    expect(fmtKg(null)).toBe('')
    expect(kgOf('1.50')).toBe(1.5)
    expect(kgOf('')).toBeNull()
  })
})

describe('✓ und ✕', () => {
  it('✓ speichert nur Veränderungen und schliesst', () => {
    const s = bumpDraft(open('a', null), 0.2)
    expect(confirmEntry(s)).toEqual({ state: null, save: { slotId: 'a', kg: 0.2 } })
    expect(confirmEntry(open('b', null))).toEqual({ state: null, save: undefined })
  })
  it('✓ mit leerem Feld löscht den Wert', () => {
    const s = setDraft(startEdit(open('a', 2.4)), null)
    expect(confirmEntry(s).save).toEqual({ slotId: 'a', kg: null })
  })
  it('✕ verwirft', () => {
    expect(cancelEntry(bumpDraft(open('a', null), 1))).toBeNull()
  })
  it('Verlassen ohne ✓ speichert den veränderten Entwurf', () => {
    expect(pendingSave(bumpDraft(open('a', 1), 0.1))).toBeUndefined() // noch in der Nachfrage
    expect(pendingSave(bumpDraft(startEdit(open('a', 1)), 0.1))).toEqual({ slotId: 'a', kg: 1.1 })
    expect(pendingSave(null)).toBeUndefined()
  })
})

describe('syncEntry', () => {
  it('Zeile verschwunden: Eingabe zu', () => {
    expect(syncEntry(open('a', null), [{ id: 'b', kg: null }])).toBeNull()
  })
  it('unverändert: gleicher Zustand (kein neues Objekt)', () => {
    const s = open('a', 2)
    expect(syncEntry(s, [{ id: 'a', kg: 2 }, { id: 'c', kg: null }])).toBe(s)
  })
  it('veränderter Entwurf bleibt stehen', () => {
    const s = bumpDraft(open('a', null), 0.7)
    const r = syncEntry(s, [{ id: 'a', kg: 1.1 }])
    expect(r?.draft).toBe(0.7)
    expect(r?.dirty).toBe(true)
  })
  it('unveränderter Entwurf übernimmt den neuen Wert', () => {
    const r = syncEntry(open('a', null), [{ id: 'a', kg: 1.1 }])
    expect(r?.draft).toBe(1.1)
    expect(r?.dirty).toBe(false)
  })
})

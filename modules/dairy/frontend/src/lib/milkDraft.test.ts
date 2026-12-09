import { describe, expect, it } from 'vitest'
import { milkDraftEmpty, milkDraftOf, restoreMilkDraft, type MilkDraftSlot } from './milkDraft'
import { bumpDraft, tapRow } from './milkEntry'

const slots: MilkDraftSlot[] = [
  { id: 's1', position: 1, milk_kg: null, notes: null },
  { id: 's2', position: 2, milk_kg: '1.2', notes: 'hinkt' },
  { id: 's3', position: 3, milk_kg: null, notes: null },
]
const idle = { entry: null, noteFor: null, noteText: '', editing: false, order: [] }

describe('Entwurf der Milchwägung', () => {
  it('sichert nichts, solange nichts offen verändert ist', () => {
    const d = milkDraftOf(slots, idle)
    expect(milkDraftEmpty(d)).toBe(true)
    // Zeile nur geöffnet, Notiz unverändert offen, Umstellen ohne Änderung
    expect(milkDraftEmpty(milkDraftOf(slots, { ...idle, entry: tapRow(null, 's1', null) }))).toBe(true)
    expect(milkDraftEmpty(milkDraftOf(slots, { ...idle, noteFor: 's2', noteText: 'hinkt' }))).toBe(true)
    expect(milkDraftEmpty(milkDraftOf(slots, { ...idle, editing: true, order: [{ id: 's1' }, { id: 's2' }, { id: 's3' }] }))).toBe(true)
  })

  it('sichert offene Menge, Notiz im Entstehen und umgestellte Reihenfolge', () => {
    const d = milkDraftOf(slots, {
      entry: bumpDraft(tapRow(null, 's1', null), 0.8),
      noteFor: 's2',
      noteText: 'hinkt links',
      editing: true,
      order: [{ id: 's2' }, { id: 's1' }, { id: 's3' }],
    })
    expect(d).toEqual({ entry: { slotId: 's1', kg: 0.8 }, note: { slotId: 's2', text: 'hinkt links' }, order: ['s2', 's1', 's3'] })
  })

  it('öffnet die Zeile wieder mit der unbestätigten Menge', () => {
    const r = restoreMilkDraft({ entry: { slotId: 's2', kg: 1.5 }, note: null, order: null }, slots)
    expect(r?.entry).toMatchObject({ slotId: 's2', phase: 'edit', stored: 1.2, draft: 1.5, dirty: true })
  })

  it('lässt weg, was inzwischen gespeichert ist oder fehlt', () => {
    expect(restoreMilkDraft({ entry: { slotId: 's2', kg: 1.2 }, note: null, order: null }, slots)).toBeNull()
    expect(restoreMilkDraft({ entry: { slotId: 'weg', kg: 1 }, note: { slotId: 's2', text: 'hinkt' }, order: null }, slots)).toBeNull()
    expect(restoreMilkDraft({ entry: null, note: null, order: ['s1', 's2', 's3'] }, slots)).toBeNull()
  })

  it('Reihenfolge: gelöschte Plätze fallen weg, neue kommen ans Ende, keine Menge daneben', () => {
    const r = restoreMilkDraft({ entry: { slotId: 's1', kg: 2 }, note: null, order: ['s3', 'weg', 's1'] }, slots)
    expect(r).toEqual({ entry: null, note: null, order: ['s3', 's1', 's2'] })
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import type { UndoChange } from './undo'
import { changedFields, formatUndoValue, genericWho, mainFields, registerUndoDescriber, rowsOfChanges, rowView, sameValue, stepDetails } from './undoDetails'

const berta = { id: 'a1', ear_tag: 'CH99990001', name: 'Berta', lauf_nr: '12', birth_date: '2024-03-01', sex: 'w', notes: null, updated_at: '2026-11-28T08:00:00.000Z', deleted_at: null }

describe('rowsOfChanges', () => {
  it('zeigt jede Zeile einmal: Stand davor von der ersten, danach von der letzten Änderung', () => {
    const changes: UndoChange[] = [
      { table: 'animals', id: 'a1', kind: 'update', before: { ...berta }, after: { ...berta, name: 'Bertha' } },
      { table: 'births', id: 'b1', kind: 'insert', before: null, after: { id: 'b1', birth_date: '2026-04-03' } },
      { table: 'animals', id: 'a1', kind: 'update', before: { ...berta, name: 'Bertha' }, after: { ...berta, name: 'Berti' } },
    ]
    const rows = rowsOfChanges(changes)
    expect(rows.map((r) => `${r.table}|${r.id}`)).toEqual(['animals|a1', 'births|b1'])
    expect(rows[0].before?.name).toBe('Berta')
    expect(rows[0].after?.name).toBe('Berti')
  })

  it('neu und wieder gelöscht gilt als gelöscht; neu bleibt neu bei späterer Änderung', () => {
    const rows = rowsOfChanges([
      { table: 't', id: 'x', kind: 'insert', before: null, after: { id: 'x' } },
      { table: 't', id: 'x', kind: 'delete', before: { id: 'x' }, after: { id: 'x', deleted_at: '2026-11-28T09:00:00Z' } },
      { table: 't', id: 'y', kind: 'insert', before: null, after: { id: 'y', name: 'a' } },
      { table: 't', id: 'y', kind: 'update', before: { id: 'y', name: 'a' }, after: { id: 'y', name: 'b' } },
    ])
    expect(rows.map((r) => r.kind)).toEqual(['delete', 'insert'])
    expect(rows[1].after?.name).toBe('b')
  })
})

describe('Werte', () => {
  it('formatiert Datum, leer, ja/nein, Ohrmarke, Geschlecht und lange Texte', () => {
    expect(formatUndoValue('birth_date', '2026-04-03')).toBe('3.4.2026')
    expect(formatUndoValue('birth_date', new Date('2026-04-03T00:00:00.000Z'))).toBe('3.4.2026')
    expect(formatUndoValue('done_at', '2026-04-03T10:05:00.000Z')).toBe('3.4.2026 12:05')
    expect(formatUndoValue('notes', null)).toBe('–')
    expect(formatUndoValue('notes', '')).toBe('–')
    expect(formatUndoValue('stillborn', true)).toBe('ja')
    expect(formatUndoValue('stillborn', false)).toBe('nein')
    expect(formatUndoValue('ear_tag', 'CH99990001')).toBe('9999.0001')
    expect(formatUndoValue('sex', 'w')).toBe('♀ weiblich')
    expect(formatUndoValue('weight_kg', 4.5)).toBe('4.5')
    const long = formatUndoValue('notes', 'x'.repeat(100))
    expect(long.length).toBe(60)
    expect(long.endsWith('…')).toBe(true)
  })

  it('vergleicht Date mit Text, 4.50 mit 4.5 und leer mit null als gleich', () => {
    expect(sameValue(new Date('2026-04-03T00:00:00.000Z'), '2026-04-03')).toBe(true)
    expect(sameValue('4.50', 4.5)).toBe(true)
    expect(sameValue('', null)).toBe(true)
    expect(sameValue(undefined, null)).toBe(true)
    expect(sameValue('a', 'b')).toBe(false)
    expect(sameValue({ a: 1 }, '{"a":1}')).toBe(true)
  })
})

describe('changedFields / mainFields', () => {
  it('zeigt nur wirklich geänderte Felder, ohne technische Spalten und rohe Fremdschlüssel', () => {
    const before = { ...berta, dam_id: 'd1', birth_date: new Date('2024-03-01T00:00:00.000Z'), weight_kg: '4.50' }
    const after = { ...berta, dam_id: 'd2', name: 'Bertha', weight_kg: 4.5, updated_at: '2026-11-28T09:00:00.000Z' }
    expect(changedFields('animals', before, after)).toEqual([{ key: 'name', label: 'Name', from: 'Berta', to: 'Bertha' }])
  })

  it('zeigt Fremdschlüssel, wenn das Modul einen Text liefert', () => {
    const d = { formatValue: (_t: string, key: string, v: unknown) => (key === 'dam_id' ? `Tier ${String(v)}` : undefined), fieldLabel: (_t: string, key: string) => (key === 'dam_id' ? 'Mutter' : undefined) }
    expect(changedFields('births', { id: 'b', dam_id: 'd1' }, { id: 'b', dam_id: 'd2' }, d)).toEqual([{ key: 'dam_id', label: 'Mutter', from: 'Tier d1', to: 'Tier d2' }])
  })

  it('Teilzeilen: fehlende Spalten im neuen Stand gelten als unverändert', () => {
    expect(changedFields('animals', { ...berta }, { id: 'a1', notes: 'lahm' })).toEqual([{ key: 'notes', label: 'Notiz', from: '–', to: 'lahm' }])
  })

  it('mainFields: nur ausgefüllte, sprechende Angaben', () => {
    expect(mainFields('animals', berta).map((f) => `${f.label}: ${f.value}`)).toEqual(['Ohrmarke: 9999.0001', 'Name: Berta', 'Laufnummer: 12', 'Geburtsdatum: 1.3.2024', 'Geschlecht: ♀ weiblich'])
  })
})

describe('rowView', () => {
  it('allgemeiner Rückfall: bei wem aus Laufnummer, Ohrmarke, Name', () => {
    expect(genericWho(berta)).toBe('12 · 9999.0001 · Berta')
    expect(genericWho({ id: 'x', birth_date: '2024-03-01' })).toBe('1.3.2024')
    expect(genericWho({ title: 'Zaun flicken', due_date: '2026-12-01' })).toBe('Zaun flicken · 1.12.2026')
    expect(genericWho({ id: 'x' })).toBe('')
  })

  it('geändert mit Feldern, gelöscht mit Angaben, wiederhergestellt erkannt', () => {
    const upd = rowView({ table: 'animals', id: 'a1', kind: 'update', before: berta, after: { ...berta, ear_tag: 'CH99990002' } })
    expect(upd.area).toBe('Tier')
    expect(upd.kindWord).toBe('geändert')
    expect(upd.changes).toEqual([{ key: 'ear_tag', label: 'Ohrmarke', from: '9999.0001', to: '9999.0002' }])
    const del = rowView({ table: 'animals', id: 'a1', kind: 'delete', before: berta, after: { ...berta, deleted_at: '2026-11-28T09:00:00Z' } })
    expect(del.kindWord).toBe('gelöscht')
    expect(del.fields.map((f) => f.label)).toContain('Name')
    const back = rowView({ table: 'animals', id: 'a1', kind: 'update', before: { ...berta, deleted_at: '2026-11-28T09:00:00Z' }, after: berta })
    expect(back.kindWord).toBe('wiederhergestellt')
  })

  it('ohne neuen Stand (älterer Aufrufer): nur Art und bei wem', () => {
    const v = rowView({ table: 'animals', id: 'a1', kind: 'update', before: berta })
    expect(v.known).toBe(false)
    expect(v.changes).toEqual([])
    expect(v.who).toContain('Berta')
  })

  it('Fehler in der Beschriftung des Moduls bricht die Anzeige nicht', () => {
    const v = rowView({ table: 'animals', id: 'a1', kind: 'insert', before: null, after: berta }, { who: () => { throw new Error('kaputt') } })
    expect(v.who).toContain('Berta')
  })
})

describe('stepDetails', () => {
  let off: (() => void) | undefined
  afterEach(() => off?.())

  it('benutzt die Beschriftung des angemeldeten Moduls', async () => {
    off = registerUndoDescriber('testmodul', async (rows) => ({ who: (_t, _r, id) => ({ text: `Zeile ${id} von ${rows.length}`, link: '/x' }) }))
    const out = await stepDetails({
      parts: [
        { source: 'testmodul', changes: [{ table: 'animals', id: 'a1', kind: 'insert', before: null, after: berta }] },
        { source: 'anderes', changes: [{ table: 'herd_groups', id: 'g1', kind: 'insert', before: null, after: { id: 'g1', name: 'Galtschafe' } }] },
      ],
    })
    expect(out.map((r) => [r.area, r.who, r.link])).toEqual([
      ['Tier', 'Zeile a1 von 1', '/x'],
      ['Gruppe', 'Galtschafe', null],
    ])
  })
})

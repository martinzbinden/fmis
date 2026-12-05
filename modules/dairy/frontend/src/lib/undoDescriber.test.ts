import { describe, expect, it } from 'vitest'
import { rowView } from '@fmis/core/undoDetails'
import type { Lookup } from './historyLabels'
import { dairyUndoDescriber } from './undoDescriber'

const lk = (): Lookup => ({
  animal: new Map([
    ['m1', { lauf_nr: '12', ear_tag: 'CH99990001', name: 'Berta' }],
    ['m2', { lauf_nr: '13', ear_tag: 'CH99990003', name: 'Erna' }],
  ]),
  bank: new Map(),
  birth: new Map([['b1', { dam_id: 'm1', birth_date: '2026-04-03' }]]),
})

describe('dairyUndoDescriber', () => {
  const d = dairyUndoDescriber('dairy_schafe', lk())

  it('Geburt: Mutter mit Laufnummer, Ohrmarke und Name; Mutter geändert lesbar', () => {
    const v = rowView(
      { table: 'births', id: 'b1', kind: 'update', before: { id: 'b1', dam_id: 'm1', birth_date: new Date('2026-04-03T00:00:00.000Z') }, after: { id: 'b1', dam_id: 'm2', birth_date: '2026-04-03' } },
      d,
    )
    expect(v.area).toBe('Geburt')
    expect(v.who).toBe('13 · 9999.0003 Erna am 3.4.2026')
    expect(v.link).toBe('/dairy_schafe/tierinfo?tier=m2')
    expect(v.changes).toEqual([{ key: 'dam_id', label: 'Mutter', from: '12 · 9999.0001 Berta', to: '13 · 9999.0003 Erna' }])
  })

  it('Nachkomme: neu mit Mutter und Angaben, Geburt als Verweis lesbar', () => {
    const v = rowView({ table: 'birth_offspring', id: 'o1', kind: 'insert', before: null, after: { id: 'o1', birth_id: 'b1', ear_tag: 'CH99990002', sex: 'w', stillborn: false } }, d)
    expect(v.who).toContain('Mutter 12 · 9999.0001 Berta')
    expect(v.fields.map((f) => `${f.label}: ${f.value}`)).toEqual(['Geburt: Mutter 12 · 9999.0001 Berta, 3.4.2026', 'Ohrmarke: 9999.0002', 'Geschlecht: ♀ weiblich', 'tot geboren: nein'])
  })

  it('Tier: Ohrmarke geändert', () => {
    const before = { id: 'm1', ear_tag: 'CH99990001', name: 'Berta', lauf_nr: '12' }
    const v = rowView({ table: 'animals', id: 'm1', kind: 'update', before, after: { ...before, ear_tag: 'CH99990009' } }, d)
    expect(v.area).toBe('Tier')
    expect(v.who).toBe('12 · 9999.0009 Berta')
    expect(v.changes[0]).toMatchObject({ label: 'Ohrmarke', from: '9999.0001', to: '9999.0009' })
  })

  it('Gewicht und Trächtigkeit: Tier und lesbarer Befund', () => {
    const w = rowView({ table: 'animal_weights', id: 'w1', kind: 'insert', before: null, after: { id: 'w1', animal_id: 'm2', weigh_date: '2026-04-10', weight_kg: 4.5 } }, d)
    expect(w.who).toBe('13 · 9999.0003 Erna 4.5 kg am 10.4.2026')
    const p = rowView({ table: 'pregnancy_checks', id: 'p1', kind: 'update', before: { id: 'p1', animal_id: 'm1', result: 'nein' }, after: { id: 'p1', animal_id: 'm1', result: 'ja' } }, d)
    expect(p.changes).toEqual([{ key: 'result', label: 'Befund', from: 'leer', to: 'trächtig' }])
  })

  it('unbekannte Tabelle: allgemeiner Rückfall', () => {
    const v = rowView({ table: 'ear_tag_stock', id: 's1', kind: 'insert', before: null, after: { id: 's1', ear_tag: 'CH99990005' } }, d)
    expect(v.who).toBe('9999.0005')
  })
})

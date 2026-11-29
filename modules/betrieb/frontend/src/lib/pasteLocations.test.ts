import { describe, expect, it } from 'vitest'
import { checkLocations, type LocationPasteValue } from './pasteLocations'
import type { DutyType } from '../types'

const T = (id: string, animal: string | null, name: string, location_id: string | null = null, weekdays = '1111111'): DutyType => ({
  id, name, start_time: '06:00', duration_min: 90, weekdays, color: null, description: null, active: true, sort_order: 0, updated_at: '', deleted_at: null,
  animal, active_from: null, active_to: null, summer_from: null, summer_to: null, times: null, location_id,
})
const locations = [{ id: 'oben', name: 'Hof oben' }]
const types = [
  T('km', 'Kühe', 'Melken morgens'),
  T('sm', 'Schafe', 'Melken morgens'),
  T('sc', 'Schafe', 'Milch zur Käserei', 'oben', '0100100'),
  T('hf', 'Hühner', 'Füttern', 'weg'), // Standort entfernt = ohne Standort
]
const v = (r: { value: unknown }) => r.value as LocationPasteValue

describe('Standorte einfügen', () => {
  it('ordnet Dienste zu, legt fehlende Standorte und neue Unterkarten an', () => {
    const r = checkLocations(
      [
        { standort: 'Hof unten', dienst: 'Melken morgens', tierart: 'Kühe' },
        { standort: 'Hof oben', dienst: 'Schafe · Melken morgens' },
        { standort: 'Hof oben', dienst: 'Lämmer' },
        { standort: 'hof unten', dienst: 'Füttern' },
      ],
      locations,
      types,
    )
    expect(r.map((x) => x.status)).toEqual(['neu', 'neu', 'neu', 'neu'])
    expect(r[0].warnings).toContain('neuer Standort «Hof unten»')
    expect(r[3].warnings.some((w) => w.startsWith('neuer Standort'))).toBe(false)
    expect(v(r[0])).toMatchObject({ locationId: null, typeId: 'km' })
    expect(v(r[1])).toMatchObject({ locationId: 'oben', typeId: 'sm' })
    expect(v(r[2])).toMatchObject({ typeId: null, typeName: 'Lämmer' })
    expect(r[2].warnings.join()).toContain('reine Unterkarte')
    expect(v(r[3]).typeId).toBe('hf')
  })

  it('mehrdeutig ohne Tierart, anderer Standort und doppelt', () => {
    const r = checkLocations(
      [
        { standort: 'Hof oben', dienst: 'Melken morgens' },
        { standort: 'Hof unten', dienst: 'Milch zur Käserei' },
        { standort: 'Hof oben', dienst: 'Milch zur Käserei' },
        { standort: 'Hof oben', dienst: 'Lämmer' },
        { standort: 'Hof oben', dienst: 'lämmer' },
        { standort: '', dienst: 'Lämmer' },
      ],
      locations,
      types,
    )
    expect(r[0].status).toBe('fehler')
    expect(r[0].problems[0]).toContain('tierart angeben')
    expect(r[1].status).toBe('fehler')
    expect(r[1].problems[0]).toContain('wird nicht umgehängt')
    expect(r[2].status).toBe('doppelt')
    expect(r[3].status).toBe('neu')
    expect(r[4].status).toBe('fehler')
    expect(r[5].problems).toContain('standort fehlt')
  })
})

import { describe, expect, it } from 'vitest'
import { cardChoices, decodeLocation, defaultLocation, kindLabel, locationOptions, locationTypes, partLabel, pauseLabel, shiftFromParams, shiftLink, shiftParams, swapWithNeighbor } from './shiftView'
import type { DutyType } from '../types'

const type = (p: Partial<DutyType>): DutyType => ({
  id: 't', name: 'Melken', start_time: '06:00', duration_min: 90, weekdays: '1111111', color: null, description: null, active: true, sort_order: 0,
  updated_at: '', deleted_at: null, animal: null, active_from: null, active_to: null, summer_from: null, summer_to: null, times: null, location_id: null, ...p,
})
const locs = [{ id: 'hof' }, { id: 'weide' }]

describe('Übergabe: Standort-Auswahl', () => {
  it('«Ohne Standort» nur, wenn es Diensttypen ohne Standort gibt oder gar keine Standorte', () => {
    expect(locationOptions(locs, [type({ location_id: 'hof' })])).toEqual(['hof', 'weide'])
    expect(locationOptions(locs, [type({ location_id: 'hof' }), type({ id: 'x' })])).toEqual(['hof', 'weide', null])
    expect(locationOptions([], [])).toEqual([null])
    // entfernter Standort zählt als ohne
    expect(locationOptions(locs, [type({ location_id: 'alt' })])).toEqual(['hof', 'weide', null])
    // gelöschte Diensttypen zählen nicht
    expect(locationOptions(locs, [type({ deleted_at: '2026-11-01' })])).toEqual(['hof', 'weide'])
  })

  it('Vorgabe: Standort der Tierart, sonst zuletzt gewählter, sonst erster', () => {
    const types = [type({ id: 'a', animal: 'Schafe', location_id: 'weide' }), type({ id: 'b', animal: 'Kühe', location_id: 'hof' })]
    const opts = ['hof', 'weide', null]
    expect(defaultLocation(opts, types, locs, 'Schafe', 'hof')).toBe('weide')
    expect(defaultLocation(opts, types, locs, 'Ziegen', 'weide')).toBe('weide')
    expect(defaultLocation(opts, types, locs, null, null)).toBe(null)
    expect(defaultLocation(opts, types, locs, null, 'gibtsnicht')).toBe('hof')
    expect(defaultLocation(opts, types, locs, null, undefined)).toBe('hof')
    expect(defaultLocation([null], [type({ animal: 'Schafe' })], [], 'Schafe')).toBe(null)
  })

  it('gespeicherte Wahl lesen', () => {
    expect(decodeLocation(null)).toBeUndefined()
    expect(decodeLocation('')).toBeUndefined()
    expect(decodeLocation('ohne')).toBeNull()
    expect(decodeLocation('hof')).toBe('hof')
  })
})

describe('Übergabe: Beschriftung', () => {
  it('Art und Tageszeit', () => {
    expect(kindLabel({ recurring: false, until_date: null })).toBe('einmal')
    expect(kindLabel({ recurring: true, until_date: '2026-12-03' })).toBe('jede Schicht bis 3.12.')
    expect(kindLabel({ recurring: true, until_date: null })).toBe('dauerhaft')
    expect(partLabel('morgen')).toBe('nur morgens')
    expect(partLabel('abend')).toBe('nur abends')
    expect(partLabel(null)).toBe('')
    expect(pauseLabel({ paused_until: '2026-12-01' })).toBe('gestrichen bis 1.12.')
    expect(pauseLabel({ paused_until: null })).toBe('gestrichen bis auf Weiteres')
  })

  it('Auswahl «Für»: ganzer Standort, dann alle Unterkarten des Standorts', () => {
    const types = [
      type({ id: 'abend', name: 'Abend', start_time: '17:00', animal: 'Schafe', location_id: 'hof', sort_order: 20 }),
      type({ id: 'laemmer', name: 'Lämmer', weekdays: '0000000', location_id: 'hof', sort_order: 30 }),
      type({ id: 'morgen', name: 'Morgen', animal: 'Schafe', location_id: 'hof', sort_order: 10, active: false }),
      type({ id: 'kuh', name: 'Kühe', animal: 'Kühe', location_id: 'weide' }),
    ]
    const c = cardChoices(types, locs, 'hof')
    expect(c.map((x) => x.key)).toEqual(['standort', 'morgen', 'abend', 'laemmer'])
    expect(c[0]).toMatchObject({ label: 'Ganzer Standort', type_id: null, animal: null, timed: false })
    expect(c[1].label).toBe('Schafe · Morgen (06:00) (inaktiv)')
    expect(c[3]).toMatchObject({ label: 'Lämmer', timed: false, animal: null })
    expect(c[2]).toMatchObject({ timed: true, animal: 'Schafe' })
  })

  it('ohne Standort: allgemeiner Punkt bekommt die Tierart der Seite oder die einzige Tierart', () => {
    const types = [type({ id: 'a', animal: 'Schafe' })]
    expect(cardChoices(types, [], null)[0]).toMatchObject({ label: 'Allgemein (ohne Standort)', animal: 'Schafe' })
    expect(cardChoices([...types, type({ id: 'b', animal: 'Kühe' })], [], null)[0].animal).toBeNull()
    expect(cardChoices([...types, type({ id: 'b', animal: 'Kühe' })], [], null, 'Kühe')[0].animal).toBe('Kühe')
  })

  it('Unterkarten eines Standorts nach Reihenfolge, dann Name', () => {
    const types = [type({ id: 'b', name: 'B', location_id: 'hof' }), type({ id: 'a', name: 'A', location_id: 'hof' }), type({ id: 'x', location_id: 'weide' })]
    expect(locationTypes(types, locs, 'hof').map((t) => t.id)).toEqual(['a', 'b'])
  })
})

describe('Übergabe: Adresse', () => {
  it('liest und schreibt standort, datum, teil', () => {
    expect(shiftFromParams(new URLSearchParams('standort=hof&datum=2026-11-28&teil=abend'))).toEqual({ locationId: 'hof', date: '2026-11-28', part: 'abend' })
    expect(shiftFromParams(new URLSearchParams('standort=ohne'))).toEqual({ locationId: null })
    expect(shiftFromParams(new URLSearchParams('datum=28.11.&teil=mittag'))).toEqual({})
    const p = shiftParams({ locationId: null, date: '2026-11-29', part: 'morgen' }, new URLSearchParams('x=1&teil=abend'))
    expect(p.get('x')).toBe('1')
    expect(p.get('standort')).toBe('ohne')
    expect(p.get('teil')).toBe('morgen')
    expect(shiftLink({ locationId: 'hof', date: '2026-11-28', part: 'abend' })).toBe('/betrieb/uebergabe?standort=hof&datum=2026-11-28&teil=abend')
  })
})

describe('Übergabe: Reihenfolge über sichtbare Nachbarn', () => {
  const full = [
    { id: 'a', sort_order: 10 },
    { id: 'x', sort_order: 20 }, // heute nicht sichtbar
    { id: 'b', sort_order: 30 },
    { id: 'c', sort_order: 40 },
  ]
  it('tauscht mit dem sichtbaren Nachbarn, unsichtbare bleiben an ihrem Platz', () => {
    expect(swapWithNeighbor(full, ['a', 'b', 'c'], 'b', -1)).toEqual([
      { id: 'b', sort_order: 10 },
      { id: 'a', sort_order: 30 },
    ])
    expect(swapWithNeighbor(full, ['a', 'b', 'c'], 'b', 1)).toEqual([
      { id: 'c', sort_order: 30 },
      { id: 'b', sort_order: 40 },
    ])
  })
  it('am Rand oder unbekannt: nichts', () => {
    expect(swapWithNeighbor(full, ['a', 'b', 'c'], 'a', -1)).toEqual([])
    expect(swapWithNeighbor(full, ['a', 'b', 'c'], 'c', 1)).toEqual([])
    expect(swapWithNeighbor(full, ['a', 'b'], 'zz', 1)).toEqual([])
  })
  it('alle 0: neu in Zehnern', () => {
    const zero = [
      { id: 'a', sort_order: 0 },
      { id: 'b', sort_order: 0 },
    ]
    expect(swapWithNeighbor(zero, ['a', 'b'], 'a', 1)).toEqual([
      { id: 'b', sort_order: 10 },
      { id: 'a', sort_order: 20 },
    ])
  })
})

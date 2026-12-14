import { describe, expect, it } from 'vitest'
import type { FlockEvent } from '../types'
import { checkFlocks, type FlockImportContext, type FlockImportValue } from './pasteFlocks'

const ev = (p: Partial<FlockEvent>): FlockEvent => ({
  id: crypto.randomUUID(),
  group_id: 'g1',
  event_date: '2026-01-10',
  kind: 'einstallung',
  count: 10,
  category: 'legehennen',
  reason: null,
  destination_id: null,
  age_days: null,
  result: null,
  notes: null,
  report: null,
  updated_at: '2026-01-10T00:00:00Z',
  deleted_at: null,
  ...p,
})

const ctx = (over: Partial<FlockImportContext> = {}): FlockImportContext => ({
  groups: [
    { id: 'g1', name: 'Test Hennen', species: 'gefluegel' },
    { id: 'g2', name: 'Test Schafe', species: 'schafe' },
  ],
  events: [ev({})],
  destinations: [{ id: 'd1', name: 'Test Schlachterei' }],
  locations: [{ id: 'l1', name: 'Test Hühnerstall' }],
  ...over,
})

describe('checkFlocks', () => {
  it('legt mit einer Einstallung eine neue Herde an, Folgezeilen beziehen sich darauf', () => {
    const r = checkFlocks(
      [
        { herde: 'Neue Herde', datum: '30.04.2026', art: 'einstallung', anzahl: 20, stall: 'test hühnerstall', alter_tage: 120 },
        { herde: 'neue  herde', datum: '2026-06-01', art: 'tod', anzahl: 1, grund: 'getötet' },
        { herde: 'Neue Herde', datum: '2026-11-01', art: 'ausstallung', anzahl: 13, grund: 'Schlachtung', bestimmungsort: 'Test Schlachterei' },
      ],
      ctx(),
    )
    expect(r.map((x) => x.status)).toEqual(['neu', 'neu', 'neu'])
    expect(r[0].info).toContain('neue Herde')
    const v0 = r[0].value as FlockImportValue
    expect(v0).toMatchObject({ group_id: null, stall_id: 'l1', event: { event_date: '2026-04-30', category: 'legehennen', count: 20, age_days: 120 } })
    expect((r[1].value as FlockImportValue).event.reason).toBe('getoetet')
    expect((r[2].value as FlockImportValue).event).toMatchObject({ reason: 'schlachtung', destination_id: 'd1' })
  })

  it('unbekannte Herde ohne Einstallung, Gruppe ohne Geflügel und fehlende Pflichtfelder sind Fehler', () => {
    const r = checkFlocks(
      [
        { herde: 'Gibt es nicht', datum: '2026-02-01', art: 'tod', anzahl: 1 },
        { herde: 'Test Schafe', datum: '2026-02-01', art: 'einstallung', anzahl: 3 },
        { herde: 'Test Hennen', datum: '2026-02-01', art: 'ausstallung', anzahl: 2 },
        { herde: 'Test Hennen', datum: '2026-02-01', art: 'schlachten', anzahl: 2 },
      ],
      ctx(),
    )
    expect(r.map((x) => x.status)).toEqual(['fehler', 'fehler', 'fehler', 'fehler'])
    expect(r[2].problems.join()).toMatch(/grund fehlt/)
  })

  it('erkennt Doppelte: schon erfasst oder zweimal im Block', () => {
    const r = checkFlocks(
      [
        { herde: 'Test Hennen', datum: '2026-01-10', art: 'einstallung', anzahl: 10 },
        { herde: 'Test Hennen', datum: '2026-03-01', art: 'tod', anzahl: 1 },
        { herde: 'Test Hennen', datum: '2026-03-01', art: 'tod', anzahl: 1 },
      ],
      ctx(),
    )
    expect(r.map((x) => x.status)).toEqual(['doppelt', 'neu', 'doppelt'])
    expect(r[0].info).toEqual([])
  })

  it('mehr Tiere weg als da sind ist ein Fehler, Zugänge am gleichen Tag zählen zuerst', () => {
    const r = checkFlocks(
      [
        { herde: 'Test Hennen', datum: '2026-05-01', art: 'ausstallung', anzahl: 12, grund: 'verkauf' },
        { herde: 'Test Hennen', datum: '2026-05-01', art: 'einstallung', anzahl: 2 },
        { herde: 'Test Hennen', datum: '2026-05-02', art: 'tod', anzahl: 1 },
      ],
      ctx(),
    )
    expect(r.map((x) => x.status)).toEqual(['neu', 'neu', 'fehler'])
    expect(r[1].info).toContain('Nachstallung in bestehende Herde')
    expect(r[2].problems.join()).toMatch(/Bestand wäre -1/)
  })

  it('Hinweise: Schlachtung ohne Bestimmungsort, unbekannter Stall, unbekannte Felder', () => {
    const r = checkFlocks(
      [
        { herde: 'B', datum: '2026-01-01', art: 'einstallung', anzahl: 5, stall: 'Nirgends', farbe: 'braun' },
        { herde: 'B', datum: '2026-02-01', art: 'ausstallung', anzahl: 5, grund: 'schlachtung' },
      ],
      ctx(),
    )
    expect(r.map((x) => x.status)).toEqual(['neu', 'neu'])
    expect(r[0].warnings.join()).toMatch(/Stall «Nirgends» nicht gefunden/)
    expect(r[0].warnings.join()).toMatch(/unbekannte Felder ignoriert: farbe/)
    expect(r[1].warnings.join()).toMatch(/ohne Schlachtbetrieb/)
  })
})

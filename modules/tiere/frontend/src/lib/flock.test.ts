import { describe, expect, it } from 'vitest'
import { ageText, capacityWarning, derivedCounts, eventText, flockSummary, reportDefaults, reportProblems, stockAt, type ReportHolder } from './flock'
import type { Destination, FlockEvent, HerdGroup } from '../types'

const G = 'g-huehner'
let seq = 0
const ev = (kind: FlockEvent['kind'], date: string, p: Partial<FlockEvent> = {}): FlockEvent => ({
  id: `e${++seq}`,
  group_id: G,
  event_date: date,
  kind,
  count: null,
  category: null,
  reason: null,
  destination_id: null,
  age_days: null,
  result: null,
  notes: null,
  report: null,
  updated_at: `2026-01-01T00:00:0${seq % 10}Z`,
  deleted_at: null,
  ...p,
})
const group = (p: Partial<HerdGroup> = {}): HerdGroup => ({
  id: G,
  name: 'Testherde',
  species: 'gefluegel',
  milking: false,
  active: true,
  sort_order: 1,
  notes: null,
  updated_at: '',
  deleted_at: null,
  ...p,
})
const dest: Destination = {
  id: 'd1',
  name: 'Testschlachterei',
  place: '9999 Musterdorf',
  tvd_number: '1000001',
  kind: 'schlachtbetrieb',
  notes: null,
  active: true,
  sort_order: 1,
  updated_at: '',
  deleted_at: null,
}
const holder: ReportHolder = { name: 'Muster Hans', phone: '', address: 'Testweg 1', place: '9999 Musterdorf', tvd: '1000002', internal: '' }

// Herde: 40 Legehennen mit 18 Wochen, 2 tot, 10 verkauft, 1 getötet, 25 zur Schlachtung
const events = [
  ev('einstallung', '2025-03-01', { count: 40, category: 'legehennen', age_days: 126 }),
  ev('tod', '2025-06-10', { count: 2, reason: 'verendet' }),
  ev('untersuchung', '2025-09-01', { reason: 'salmonellen', result: 'negativ', notes: 'Kotprobe' }),
  ev('ausstallung', '2025-10-05', { count: 10, reason: 'verkauf' }),
  ev('bemerkung', '2026-02-01', { reason: 'krankheit', notes: 'Milben behandelt' }),
  ev('bemerkung', '2026-03-01', { reason: 'auffaellig', notes: 'weniger Eier' }),
  ev('tod', '2026-04-01', { count: 1, reason: 'getoetet' }),
  ev('ausstallung', '2026-05-20', { count: 25, reason: 'schlachtung', destination_id: 'd1' }),
  ev('tod', '2026-05-21', { count: 1, reason: 'verendet', deleted_at: '2026-05-22T00:00:00Z' }),
]
const out = events[7]

describe('Bestand und Kennzahlen', () => {
  it('rechnet den Bestand am Tagesende', () => {
    expect(stockAt(events, G, '2025-02-28')).toBe(0)
    expect(stockAt(events, G, '2025-03-01')).toBe(40)
    expect(stockAt(events, G, '2025-10-05')).toBe(28)
    expect(stockAt(events, G, '2026-05-20')).toBe(2)
    // gelöschtes Ereignis zählt nicht
    expect(stockAt(events, G, '2026-06-01')).toBe(2)
  })

  it('liefert Sterblichkeit, Alter und Summen', () => {
    const s = flockSummary(events, G, '2026-05-20')
    expect(s).toMatchObject({ category: 'legehennen', placed: 40, removed: 35, dead: 3, stock: 2 })
    expect(s.mortalityPct).toBeCloseTo(7.5)
    // 126 Tage + 445 Tage seit der Einstallung
    expect(s.ageDays).toBe(126 + 445)
  })

  it('ohne Alter beim Einstallen gibt es kein Alter', () => {
    expect(flockSummary([ev('einstallung', '2026-01-01', { count: 5 })], G, '2026-02-01').ageDays).toBeNull()
  })

  it('formatiert das Alter je Tierart', () => {
    expect(ageText('masthuehner', 35)).toBe('35 Tage')
    expect(ageText('legehennen', 140)).toBe('20 Wochen')
    expect(ageText('legehennen', 571)).toBe('81 Wochen (1.6 Jahre)')
    expect(ageText('legehennen', null)).toBe('')
  })

  it('beschreibt Ereignisse', () => {
    expect(eventText(out, [dest])).toBe('Ausstallung 25 · Schlachtung → Testschlachterei')
    expect(eventText(events[0])).toBe('Einstallung 40 Legehennen, 18 Wochen alt')
    expect(eventText(events[6])).toBe('1 getötet')
  })
})

describe('capacityWarning', () => {
  it('warnt nur über der Höchstzahl', () => {
    const loc = { name: 'Teststall', capacity: 25 }
    expect(capacityWarning(25, loc)).toBeNull()
    expect(capacityWarning(26, loc)).toBe('26 Tiere, «Teststall» fasst höchstens 25.')
    expect(capacityWarning(100, { name: 'x', capacity: null })).toBeNull()
    expect(capacityWarning(100, null)).toBeNull()
  })
})

describe('derivedCounts', () => {
  it('bildet Zeiträume mit gleichem Bestand, ohne leere', () => {
    const rows = derivedCounts([group()], events)
    expect(rows.map((r) => [r.from_date, r.to_date, r.count])).toEqual([
      ['2025-03-01', '2025-06-09', 40],
      ['2025-06-10', '2025-10-04', 38],
      ['2025-10-05', '2026-03-31', 28],
      ['2026-04-01', '2026-05-19', 27],
      ['2026-05-20', null, 2],
    ])
    expect(rows.every((r) => r.derived && r.category === 'legehennen' && r.group_id === G)).toBe(true)
  })

  it('endet, wenn alle Tiere weg sind, und lässt andere Tierarten aus', () => {
    const all = [ev('einstallung', '2026-01-01', { count: 3 }), ev('ausstallung', '2026-02-01', { count: 3, reason: 'schlachtung' })]
    expect(derivedCounts([group()], all).map((r) => [r.from_date, r.to_date])).toEqual([['2026-01-01', '2026-01-31']])
    expect(derivedCounts([group({ species: 'schafe' })], all)).toEqual([])
  })
})

describe('Gesundheitsmeldung', () => {
  it('füllt aus den Ereignissen vor, Bestätigungen bleiben leer', () => {
    const r = reportDefaults(events, out, [dest], holder)
    expect(r).toMatchObject({
      category: 'legehennen',
      destination: 'Testschlachterei, 9999 Musterdorf (TVD 1000001)',
      slaughterDate: '20.05.2026',
      count: '25',
      age: '81 Wochen (1.6 Jahre)',
      placedCount: '40',
      placedDate: '01.03.2025',
      // Vorgabe des Betriebs: nichts ankreuzen; die frühere Ausstallung steht als Hilfe bereit
      partial: null,
      partialDates: '05.10.2025',
      mortality: '7.5',
      salmonella: true,
      salmonellaDate: '01.09.2025',
      salmonellaResult: 'negativ, Kotprobe',
      diseases: '01.02.2026: Milben behandelt',
      injuries: false,
      remarks: '01.03.2026: weniger Eier',
      diseaseFree: false,
      healthy: false,
      withdrawal: false,
      noResidues: false,
      signedAt: 'Musterdorf, 19.05.2026',
    })
  })

  it('ohne frühere Ausstallung kein Datum; Verletzungen nur bei Legehennen', () => {
    const mast = [ev('einstallung', '2026-01-01', { count: 100, category: 'masthuehner', age_days: 1 }), ev('ausstallung', '2026-02-05', { count: 100, reason: 'schlachtung' })]
    const r = reportDefaults(mast, mast[1], [], holder)
    expect(r.partial).toBeNull()
    expect(r.partialDates).toBe('')
    expect(r.injuries).toBeNull()
    expect(r.age).toBe('36 Tage')
    expect(r.mortality).toBe('0.0')
  })

  it('ein gespeicherter Stand geht vor', () => {
    const saved = { ...out, report: JSON.stringify({ healthy: true, departure: '07:00', holder: { phone: '000 000 00 00' } }) }
    const r = reportDefaults(events, saved, [dest], holder)
    expect(r.healthy).toBe(true)
    expect(r.departure).toBe('07:00')
    expect(r.holder).toMatchObject({ name: 'Muster Hans', phone: '000 000 00 00' })
  })

  it('verlangt Bestätigungen oder einen Grund', () => {
    const r = reportDefaults(events, out, [dest], holder)
    expect(reportProblems(r)).toEqual(['Bestätigungen 5 und 6 ankreuzen oder einen Grund angeben.'])
    expect(reportProblems({ ...r, diseaseFree: true, healthy: true, withdrawal: true, noResidues: true })).toEqual([])
    expect(reportProblems({ ...r, reason: 'Behandlung am 10.05.' })).toEqual([])
    expect(reportProblems({ ...r, destination: '', reason: 'x' })).toEqual(['Schlachtbetrieb fehlt.'])
  })
})

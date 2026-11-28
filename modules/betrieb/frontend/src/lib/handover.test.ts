import { describe, expect, it } from 'vitest'
import {
  applies,
  currentPart,
  handoverHistory,
  isAreaOnly,
  itemsFor,
  openCountForAnimal,
  openInShift,
  partOfTime,
  reorderedRows,
  shiftCards,
  type HandoverCheck,
  type HandoverItem,
  type Shift,
} from './handover'
import type { DutyType } from '../types'

const item = (p: Partial<HandoverItem>): HandoverItem => ({
  id: 'i', text: 'Kontrolle ob saugt', targets: [], type_id: null, animal: 'Schafe', from_date: '2026-11-22', until_date: null, recurring: false,
  created_by: null, created_at: '2026-11-22T06:00:00Z', closed_at: null,
  location_id: null, part: null, sort_order: 0, paused_from: null, paused_until: null, ...p,
})
const morgen = { id: 'm', animal: 'Schafe' }
const abend = { id: 'a', animal: 'Schafe' }
const kuh = { id: 'k', animal: 'Kühe' }
const check = (p: Partial<HandoverCheck>): HandoverCheck => ({ id: 'c', item_id: 'i', date: '2026-11-22', type_id: 'm', done_by: null, done_at: '2026-11-22T07:00:00Z', note: null, part: null, ...p })

describe('Übergabe zwischen den Diensten', () => {
  it('gilt für die Dienste der Tierart oder einen bestimmten Dienst, im Zeitraum', () => {
    expect(applies(item({}), { date: '2026-11-22', type: morgen })).toBe(true)
    expect(applies(item({}), { date: '2026-11-22', type: kuh })).toBe(false)
    expect(applies(item({ type_id: 'a' }), { date: '2026-11-22', type: morgen })).toBe(false)
    expect(applies(item({ until_date: '2026-11-23' }), { date: '2026-11-24', type: morgen })).toBe(false)
    expect(applies(item({}), { date: '2026-11-21', type: morgen })).toBe(false)
  })

  it('einmalig: abgehakt am Morgen, am Abend nicht mehr offen', () => {
    const i = item({})
    const c = check({})
    expect(itemsFor([i], [c], { date: '2026-11-22', type: morgen }).map((r) => !!r.check)).toEqual([true])
    expect(itemsFor([i], [c], { date: '2026-11-22', type: abend })).toEqual([])
  })

  it('wiederkehrend: jeder Dienst hakt seinen Durchgang ab', () => {
    const i = item({ recurring: true, text: 'Milch mit Flasche geben', until_date: '2026-11-30' })
    const c = check({})
    expect(itemsFor([i], [c], { date: '2026-11-22', type: morgen })[0].check).not.toBeNull()
    expect(itemsFor([i], [c], { date: '2026-11-22', type: abend })[0].check).toBeNull()
    expect(itemsFor([i], [c], { date: '2026-11-23', type: morgen })[0].check).toBeNull()
  })
})

describe('Übergabe: Verlauf', () => {
  it('abgehakte und beendete Punkte samt Bemerkung, neueste zuerst; ältere und offene ohne Haken nicht', () => {
    const flasche = item({ id: 'f', recurring: true, text: 'Milch mit Flasche geben', closed_at: '2026-11-25T18:00:00Z' })
    const saugt = item({ id: 's' })
    const offen = item({ id: 'o', text: 'Fieber messen' })
    const alt = item({ id: 'x', closed_at: '2026-11-01T08:00:00Z' })
    const checks = [
      check({ id: 'c1', item_id: 'f', date: '2026-11-24', done_at: '2026-11-24T07:00:00Z', note: '150 ml' }),
      check({ id: 'c2', item_id: 'f', date: '2026-11-25', done_at: '2026-11-25T07:00:00Z' }),
      check({ id: 'c3', item_id: 's', date: '2026-11-26', done_at: '2026-11-26T06:30:00Z', note: 'saugt gut' }),
      check({ id: 'c4', item_id: 's', date: '2026-11-02', done_at: '2026-11-02T06:30:00Z' }),
    ]
    const h = handoverHistory([flasche, saugt, offen, alt], checks, '2026-11-14')
    expect(h.map((e) => e.item.id)).toEqual(['s', 'f'])
    expect(h[0].checks.map((c) => c.note)).toEqual(['saugt gut'])
    expect(h[1].checks.map((c) => c.id)).toEqual(['c2', 'c1'])
    expect(h[1].last).toBe('2026-11-25T18:00:00Z')
  })
})

// --- nach Standort ---------------------------------------------------------------

const OBEN = 'loc-oben'
const UNTEN = 'loc-unten'
const type = (p: Partial<DutyType>): DutyType => ({
  id: 't', name: 'Dienst', start_time: '06:00', duration_min: 60, weekdays: '1111111', color: null, description: null, active: true, sort_order: 10,
  updated_at: '', deleted_at: null, animal: 'Schafe', active_from: null, active_to: null, summer_from: null, summer_to: null, times: null, location_id: OBEN, ...p,
})
// 2026-11-23 ist ein Montag
const melkenM = type({ id: 'mm', name: 'Melken morgens', start_time: '06:00', sort_order: 20 })
const melkenA = type({ id: 'ma', name: 'Melken abends', start_time: '17:00', sort_order: 30 })
const nurWerktags = type({ id: 'wt', name: 'Füttern', start_time: '07:00', weekdays: '1111100', sort_order: 40 })
const laemmer = type({ id: 'la', name: 'Lämmer', weekdays: '0000000', start_time: '00:00', sort_order: 10, animal: null })
const kuehe = type({ id: 'ku', name: 'Melken morgens', animal: 'Kühe', location_id: UNTEN })
const types = [melkenA, melkenM, nurWerktags, laemmer, kuehe]
const shift = (p: Partial<Shift>): Shift => ({ locationId: OBEN, date: '2026-11-23', part: 'morgen', ...p })
const keys = (cs: ReturnType<typeof shiftCards>) => cs.map((c) => c.key)

describe('Übergabe nach Standort: Tageszeit und reine Unterkarten', () => {
  it('Grenze 12:00, reine Unterkarte = an keinem Tag Plätze', () => {
    expect(partOfTime('06:00')).toBe('morgen')
    expect(partOfTime('11:59')).toBe('morgen')
    expect(partOfTime('12:00')).toBe('abend')
    expect(currentPart(new Date(2026, 10, 23, 9, 0))).toBe('morgen')
    expect(currentPart(new Date(2026, 10, 23, 13, 0))).toBe('abend')
    expect(isAreaOnly({ weekdays: '0000000' })).toBe(true)
    expect(isAreaOnly({ weekdays: '0000010' })).toBe(false)
  })

  it('Karten: «Ganzer Standort» zuerst, Unterkarten nach sort_order, Dienste nur in ihrer Tageszeit und an ihren Tagen', () => {
    expect(keys(shiftCards(types, [], [], shift({})))).toEqual(['standort', 'la', 'mm', 'wt'])
    expect(keys(shiftCards(types, [], [], shift({ part: 'abend' })))).toEqual(['standort', 'la', 'ma'])
    // Samstag: «Füttern» nur werktags
    expect(keys(shiftCards(types, [], [], shift({ date: '2026-11-28' })))).toEqual(['standort', 'la', 'mm'])
    expect(keys(shiftCards(types, [], [], shift({ locationId: UNTEN })))).toEqual(['standort', 'ku'])
    const cs = shiftCards(types, [], [], shift({}))
    expect(cs.map((c) => c.timed)).toEqual([false, false, true, true])
  })

  it('Zeiten je Wochentag/Jahreszeit bestimmen die Tageszeit; inaktive und gelöschte Typen fehlen', () => {
    // Winter: montags erst um 13:00
    const spaet = type({ id: 'sp', start_time: '06:00', times: JSON.stringify({ sommer: [null, null, null, null, null, null, null], winter: [[780, 60], null, null, null, null, null, null] }) })
    expect(keys(shiftCards([spaet], [], [], shift({})))).toEqual(['standort'])
    expect(keys(shiftCards([spaet], [], [], shift({ part: 'abend' })))).toEqual(['standort', 'sp'])
    expect(keys(shiftCards([type({ id: 'x', active: false }), type({ id: 'y', deleted_at: '2026-01-01' })], [], [], shift({})))).toEqual(['standort'])
    // reine Unterkarte mit Saison
    expect(keys(shiftCards([type({ id: 'z', weekdays: '0000000', active_from: '03-01', active_to: '09-30' })], [], [], shift({})))).toEqual(['standort'])
  })

  it('entfernter Standort: seine Diensttypen gelten als «ohne Standort»', () => {
    expect(keys(shiftCards(types, [], [], shift({ locationId: null }), { locations: [{ id: UNTEN }] }))).toEqual(['standort', 'la', 'mm', 'wt'])
    expect(keys(shiftCards(types, [], [], shift({ locationId: null })))).toEqual(['standort'])
  })
})

describe('Übergabe nach Standort: Punkte und Haken', () => {
  const at = (p: Partial<HandoverItem>) => item({ animal: null, recurring: true, ...p })

  it('Punkte in ihrer Karte, sortiert; Tageszeit nur in reinen Unterkarten und «Ganzer Standort»', () => {
    const items = [
      at({ id: 'a', text: 'Wasser', location_id: OBEN, sort_order: 20 }),
      at({ id: 'b', text: 'Licht aus', location_id: OBEN, part: 'abend', sort_order: 10 }),
      at({ id: 'c', text: 'Tor zu', location_id: OBEN, sort_order: 10 }),
      at({ id: 'd', text: 'Flasche', type_id: 'la', part: 'morgen' }),
      at({ id: 'e', text: 'Zitzen', type_id: 'mm', part: 'abend' }), // Tageszeit wirkt bei Diensten nicht
      at({ id: 'f', text: 'anderer Hof', location_id: UNTEN }),
    ]
    const m = shiftCards(types, items, [], shift({}))
    expect(m[0].rows.map((r) => r.item.id)).toEqual(['c', 'a'])
    expect(m.find((c) => c.key === 'la')!.rows.map((r) => r.item.id)).toEqual(['d'])
    expect(m.find((c) => c.key === 'mm')!.rows.map((r) => r.item.id)).toEqual(['e'])
    const a = shiftCards(types, items, [], shift({ part: 'abend' }))
    expect(a[0].rows.map((r) => r.item.id)).toEqual(['b', 'c', 'a'])
    expect(a.find((c) => c.key === 'la')!.rows).toEqual([])
    expect(openInShift(m)).toBe(4)
  })

  it('wiederkehrend: Haken je Tag + Tageszeit (ohne Dienstzeit) bzw. je Tag + Diensttyp', () => {
    const wasser = at({ id: 'w', location_id: OBEN })
    const flasche = at({ id: 'f', type_id: 'la' })
    const zitzen = at({ id: 'z', type_id: 'mm' })
    const checks = [
      check({ id: 'c1', item_id: 'w', type_id: null, part: 'morgen', date: '2026-11-23' }),
      check({ id: 'c2', item_id: 'f', type_id: 'la', part: 'morgen', date: '2026-11-23' }),
      check({ id: 'c3', item_id: 'z', type_id: 'mm', date: '2026-11-23' }),
    ]
    const m = shiftCards(types, [wasser, flasche, zitzen], checks, shift({}))
    expect(m.flatMap((c) => c.rows.map((r) => r.check?.id ?? null))).toEqual(['c1', 'c2', 'c3'])
    expect(openInShift(m)).toBe(0)
    const a = shiftCards(types, [wasser, flasche, zitzen], checks, shift({ part: 'abend' }))
    expect(a.flatMap((c) => c.rows.map((r) => r.check))).toEqual([null, null])
    expect(openInShift(shiftCards(types, [wasser, flasche, zitzen], checks, shift({ date: '2026-11-24' })))).toBe(3)
  })

  it('einmalig: nach dem Haken nur noch in der Schicht sichtbar, in der abgehakt wurde', () => {
    const tor = item({ id: 'o', animal: null, location_id: OBEN, from_date: '2026-11-22' })
    const c = check({ item_id: 'o', type_id: null, part: 'morgen', date: '2026-11-23' })
    expect(shiftCards(types, [tor], [], shift({}))[0].rows).toHaveLength(1)
    expect(shiftCards(types, [tor], [c], shift({}))[0].rows[0].check).toBe(c)
    expect(shiftCards(types, [tor], [c], shift({ part: 'abend' }))[0].rows).toEqual([])
    expect(shiftCards(types, [tor], [c], shift({ date: '2026-11-24' }))[0].rows).toEqual([])
  })

  it('Zeitraum, beendet und temporär gestrichen', () => {
    const items = [
      at({ id: 'bis', location_id: OBEN, until_date: '2026-11-22' }),
      at({ id: 'zu', location_id: OBEN, closed_at: '2026-11-22T10:00:00Z' }),
      at({ id: 'p1', location_id: OBEN, paused_from: '2026-11-20' }),
      at({ id: 'p2', location_id: OBEN, paused_from: '2026-11-20', paused_until: '2026-11-22' }),
      at({ id: 'p3', location_id: OBEN, paused_from: '2026-11-24' }),
    ]
    const c = shiftCards(types, items, [], shift({}))[0]
    expect(c.rows.map((r) => r.item.id)).toEqual(['p2', 'p3'])
    expect(c.paused.map((i) => i.id)).toEqual(['p1'])
  })

  it('Altbestand ohne Standort: in «Ganzer Standort» der Standorte mit dieser Tierart, ohne Tierart überall', () => {
    const schafe = item({ id: 's', animal: 'Schafe' })
    const alle = item({ id: 'x', animal: null })
    expect(shiftCards(types, [schafe, alle], [], shift({}))[0].rows.map((r) => r.item.id)).toEqual(['s', 'x'])
    expect(shiftCards(types, [schafe, alle], [], shift({ locationId: UNTEN }))[0].rows.map((r) => r.item.id)).toEqual(['x'])
  })

  it('«Meine Dienste» (applies): Punkte für den ganzen Standort gelten für dessen Dienste, gestrichene nicht', () => {
    const o = { date: '2026-11-23', type: melkenM }
    expect(applies(at({ location_id: OBEN }), o)).toBe(true)
    expect(applies(at({ location_id: OBEN, part: 'abend' }), o)).toBe(false)
    expect(applies(at({ location_id: UNTEN }), o)).toBe(false)
    expect(applies(at({ location_id: OBEN, paused_from: '2026-11-23' }), o)).toBe(false)
    expect(itemsFor([at({ location_id: OBEN, paused_from: '2026-11-01' })], [], o)).toEqual([])
  })

  it('offen für «Heute» im Stall: aktuelle Schicht des Standorts der Tierart', () => {
    const items = [at({ id: 'a', location_id: OBEN }), at({ id: 'b', location_id: OBEN, part: 'abend' }), at({ id: 'k', location_id: UNTEN }), at({ id: 'm', type_id: 'mm' })]
    expect(openCountForAnimal(types, items, [], 'Schafe', { now: new Date(2026, 10, 23, 8, 0) })).toBe(2)
    expect(openCountForAnimal(types, items, [], 'Schafe', { now: new Date(2026, 10, 23, 18, 0) })).toBe(2)
    expect(openCountForAnimal(types, items, [], 'Kühe', { now: new Date(2026, 10, 23, 8, 0) })).toBe(1)
    expect(openCountForAnimal(types, items, [], 'Ziegen', { now: new Date(2026, 10, 23, 8, 0) })).toBe(0)
  })
})

describe('Reihenfolge', () => {
  it('tauscht mit dem Nachbarn, auch wenn alle 0 sind; am Rand nichts', () => {
    const zero = [{ id: 'a', sort_order: 0 }, { id: 'b', sort_order: 0 }, { id: 'c', sort_order: 0 }]
    expect(reorderedRows(zero, 'c', -1)).toEqual([{ id: 'a', sort_order: 10 }, { id: 'c', sort_order: 20 }, { id: 'b', sort_order: 30 }])
    const tens = [{ id: 'a', sort_order: 10 }, { id: 'b', sort_order: 20 }, { id: 'c', sort_order: 30 }]
    expect(reorderedRows(tens, 'a', 1)).toEqual([{ id: 'b', sort_order: 10 }, { id: 'a', sort_order: 20 }])
    expect(reorderedRows(tens, 'a', -1)).toEqual([])
    expect(reorderedRows(tens, 'c', 1)).toEqual([])
  })
})

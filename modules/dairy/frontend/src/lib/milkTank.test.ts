import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkInput, emptyInput, emptyingText, kgText, loadTankEvents, nameFromEmail, parseKg, tankDays, tankState, type TankEvent } from './milkTank'

let n = 0
const at = (day: number, time: string) => `2026-06-${String(day).padStart(2, '0')}T${time}:00.000Z`
function ev(kind: TankEvent['kind'], day: number, time: string, extra: Partial<TankEvent> = {}): TankEvent {
  return {
    id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    event_date: at(day, time).slice(0, 10), occurred_at: at(day, time), created_at: at(day, time), kind,
    total_kg: null, tank_kg: null, withdrawn_kg: null, purpose: null, delivered_kg: null,
    reporter_name: 'Test Eins', reporter_email: null, source: 'app', notes: null, deleted_at: null, ...extra,
  }
}
const milked = (day: number, time: string, total_kg: number, tank_kg: number, extra: Partial<TankEvent> = {}) => ev('gemolken', day, time, { total_kg, tank_kg, ...extra })
const taken = (day: number, time: string, withdrawn_kg: number, extra: Partial<TankEvent> = {}) => ev('bezug', day, time, { withdrawn_kg, purpose: 'haushalt', ...extra })

describe('tankState', () => {
  it('leer', () => {
    expect(tankState([])).toMatchObject({ kg: 0, negative: false, lastEmptying: null, reportsSince: 0 })
  })
  it('zählt nur ab der letzten Leerung, Reihenfolge der Zeilen egal', () => {
    const empty = ev('leerung', 3, '08:00', { delivered_kg: 183 })
    const s = tankState([taken(3, '12:00', 4.5), milked(3, '18:00', 95, 90), empty, milked(2, '18:00', 100, 97), milked(1, '18:00', 95, 90)])
    expect(s).toMatchObject({ kg: 85.5, negative: false, reportsSince: 2 })
    expect(s.lastEmptying?.id).toBe(empty.id)
    expect(s.emptyings.get(empty.id)).toEqual({ computed: 187, delivered: 183, diff: -4 })
    expect(emptyingText(s.emptyings.get(empty.id))).toBe('berechnet 187 kg, abgegeben 183 kg, −4 kg')
  })
  it('mehrere Meldungen je Tag, Kommawerte ohne Rundungsreste', () => {
    expect(tankState([milked(1, '06:00', 50, 0.1), milked(1, '18:00', 50, 0.2)]).kg).toBe(0.3)
  })
  it('gelöschte Zeilen zählen nicht, auch keine gelöschte Leerung', () => {
    expect(tankState([milked(1, '06:00', 50, 40), milked(1, '18:00', 50, 30, { deleted_at: at(1, '19:00') }), ev('leerung', 2, '08:00', { deleted_at: at(2, '09:00') })])).toMatchObject({ kg: 40, reportsSince: 1, lastEmptying: null })
  })
  it('mehr bezogen als eingefüllt: 0 mit Hinweis; die nächste Leerung setzt zurück', () => {
    const rows = [milked(1, '06:00', 10, 3), taken(1, '07:00', 5)]
    expect(tankState(rows)).toMatchObject({ kg: 0, negative: true })
    expect(tankState([...rows, ev('leerung', 1, '08:00')])).toMatchObject({ kg: 0, negative: false, reportsSince: 0 })
  })
  it('Leerung ohne Menge oder ohne Meldungen davor: keine Differenz', () => {
    const a = ev('leerung', 1, '08:00', { delivered_kg: 50 })
    const b = ev('leerung', 2, '08:00')
    const s = tankState([a, milked(1, '18:00', 20, 20), b])
    expect(s.emptyings.get(a.id)).toEqual({ computed: null, delivered: 50, diff: null })
    expect(s.emptyings.get(b.id)).toEqual({ computed: 20, delivered: null, diff: null })
    expect(emptyingText({ computed: 20, delivered: 20, diff: 0 })).toBe('berechnet 20 kg, abgegeben 20 kg, stimmt überein')
    expect(emptyingText({ computed: 20, delivered: 22.5, diff: 2.5 })).toBe('berechnet 20 kg, abgegeben 22,5 kg, +2,5 kg')
  })
  it('gleicher Zeitpunkt: nach Erfassung', () => {
    const m = milked(1, '08:00', 20, 20, { created_at: at(1, '08:01') })
    expect(tankState([m, ev('leerung', 1, '08:00', { created_at: at(1, '08:00') })]).kg).toBe(20)
    expect(tankState([m, ev('leerung', 1, '08:00', { created_at: at(1, '08:02') })]).kg).toBe(0)
  })
})

describe('tankDays', () => {
  it('sieben Tage, neueste zuerst, Summen je Tag', () => {
    const days = tankDays([milked(1, '06:00', 9, 9), milked(4, '06:00', 40, 38), milked(4, '18:00', 42.5, 40), taken(4, '19:00', 2), milked(10, '06:00', 50, 45), milked(3, '18:00', 7, 7), taken(5, '08:00', 1, { deleted_at: at(5, '09:00') })], '2026-06-10')
    expect(days.map((d) => d.date)).toEqual(['2026-06-10', '2026-06-04'])
    expect(days[0]).toMatchObject({ total: 50, tank: 45, withdrawn: null })
    expect(days[1]).toMatchObject({ total: 82.5, tank: 78, withdrawn: 2 })
    expect(days[1].rows.map((r) => r.kind)).toEqual(['bezug', 'gemolken', 'gemolken'])
  })
})

describe('Eingaben', () => {
  const g = (total: string, tank: string) => checkInput({ ...emptyInput('gemolken', ' Test  Eins '), total, tank })
  it('Komma und Punkt', () => {
    expect([parseKg('12,5'), parseKg(' 12.5 '), parseKg('12.'), parseKg(''), parseKg('abc'), parseKg('1.2.3')]).toEqual([12.5, 12.5, 12, null, null, null])
    expect(g('100,5', '95')).toEqual({ values: { kind: 'gemolken', total_kg: 100.5, tank_kg: 95, withdrawn_kg: null, purpose: null, delivered_kg: null, reporter_name: 'Test Eins', notes: null } })
  })
  it('Tank grösser als gesamt geht nicht, Tank 0 schon', () => {
    expect(g('100', '100.1')).toEqual({ error: 'Milch in Tank ist mehr als Milch gesamt.' })
    expect(g('100', '0')).toHaveProperty('values.tank_kg', 0)
    for (const [t, k] of [['0', '0'], ['', '5'], ['5', ''], ['3000.1', '5'], ['5', '-1']]) expect(g(t, k), `${t}/${k}`).toHaveProperty('error')
  })
  it('Bezug: Grenze je nach Anmeldung, Zweck Pflicht', () => {
    const b = { ...emptyInput('bezug', 'Test Eins'), withdrawn: '10,5', purpose: 'verkauf' as const }
    expect(checkInput(b, 10)).toEqual({ error: 'Bezug: höchstens 10 kg.' })
    expect(checkInput(b)).toHaveProperty('values.withdrawn_kg', 10.5)
    expect(checkInput({ ...b, withdrawn: '200.5' })).toHaveProperty('error')
    expect(checkInput({ ...b, purpose: null })).toHaveProperty('error')
  })
  it('Leerung ohne Menge, Name Pflicht, Notiz begrenzt, Umbrüche bleiben', () => {
    const l = emptyInput('leerung', 'Test Eins')
    expect(checkInput(l)).toHaveProperty('values.delivered_kg', null)
    expect(checkInput({ ...l, delivered: 'x' })).toHaveProperty('error')
    expect(checkInput({ ...l, name: ' A ' })).toHaveProperty('error')
    expect(checkInput({ ...l, notes: 'x'.repeat(501) })).toHaveProperty('error')
    expect(checkInput({ ...l, notes: ' a\nb ' })).toHaveProperty('values.notes', 'a\nb')
  })
  it('Texte', () => {
    expect(kgText(1.255)).toBe('1,25 kg')
    expect(nameFromEmail('test.eins@example.com')).toBe('Test Eins')
    expect(nameFromEmail(null)).toBe('')
  })
})

describe('Schema 0044 und Laden', () => {
  let pg: PGlite
  beforeAll(async () => {
    pg = new PGlite()
    await pg.exec(readFileSync(new URL('../../../schema/0044_milk_tank_events.sql', import.meta.url), 'utf8'))
  }, 60_000)
  afterAll(() => pg.close())
  const add = (e: TankEvent) => {
    const cols = Object.keys(e) as (keyof TankEvent)[]
    return pg.query(`insert into milk_tank_events (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map((c) => e[c]))
  }

  it('lädt ab der letzten Leerung vor der Woche', async () => {
    await add(milked(1, '18:00', 60, 60)) // vor der alten Leerung: zählt nicht
    await add(ev('leerung', 2, '08:00'))
    await add(milked(3, '18:00', 50, 48.5)) // älter als 7 Tage, aber noch im Tank
    await add(milked(19, '18:00', 40, 40))
    const rows = await loadTankEvents(pg, '2026-06-20')
    expect(rows).toHaveLength(3)
    expect(tankState(rows).kg).toBe(88.5)
    expect(rows.find((r) => r.tank_kg === 48.5)).toMatchObject({ event_date: '2026-06-03', occurred_at: at(3, '18:00') })
    // eine Leerung innerhalb der Woche behält ihre Vorgeschichte
    const e = ev('leerung', 20, '08:00', { delivered_kg: 88 })
    await add(e)
    const s = tankState(await loadTankEvents(pg, '2026-06-20'))
    expect(s.kg).toBe(0)
    expect(s.emptyings.get(e.id)).toEqual({ computed: 88.5, delivered: 88, diff: -0.5 })
  })
  it('lehnt widersprüchliche Zeilen ab', async () => {
    await expect(add(milked(4, '06:00', 10, 11))).rejects.toThrow('milk_tank_gemolken')
    await expect(add(taken(4, '06:00', 5, { purpose: null }))).rejects.toThrow('milk_tank_bezug')
    await expect(add(milked(4, '06:00', 10, 9, { source: 'public', reporter_name: null }))).rejects.toThrow('milk_tank_name')
  })
})

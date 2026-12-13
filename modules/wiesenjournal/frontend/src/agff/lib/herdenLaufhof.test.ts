// Laufhof je Herde (seit 0.66): Herdenwerte aus den Aufenthalten bzw. von aussen, Punkte und Unterzeilen. Daten erfunden.
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { herdeAnlegen, umziehen } from './herden'
import { laufhofHerden, laufhofUnterzeilen, type HerdeWert } from './herdenLaufhof'
import { laufhofSetzen } from './laufhof'
import type { AuslaufVonAussen } from '../types'

const HEUTE = '2026-05-10'

async function setup() {
  const s = await memoryDb()
  s.put('parcels', { id: 'p1', season_year: 2026, name: 'Hausmatte' })
  const a = herdeAnlegen(s, { name: 'Milchkühe', kategorie: 'kuehe', anzahl: 20 }, { ort: 'weide', parcel_id: 'p1' }, '2026-05-01')
  const b = herdeAnlegen(s, { name: 'Galtkühe', kategorie: 'kuehe', anzahl: 5 }, { ort: 'stall', auslauf: 'L' }, '2026-05-01')
  return { s, a, b }
}
const werte = (l: readonly HerdeWert[] | undefined) => (l ?? []).map((w) => `${w.key}:${w.wert}`)

describe('Herdenwerte je Tag', () => {
  it('aus den Aufenthalten: Weide X mit Parzelle, Stall L bzw. 0, nach sort_order; nicht in die Zukunft', async () => {
    const { s, a, b } = await setup()
    umziehen(s, [b], { ort: 'stall', auslauf: '0' }, '2026-05-05')
    const { tage, marken } = laufhofHerden(s, '2026-05-01', '2026-05-12', HEUTE)
    expect(werte(tage.get('2026-05-02')?.get('kuehe'))).toEqual([`${a}:X`, `${b}:L`])
    expect(tage.get('2026-05-02')!.get('kuehe')![0].ort).toBe('Hausmatte')
    expect(werte(tage.get('2026-05-06')?.get('kuehe'))).toEqual([`${a}:X`, `${b}:0`])
    expect(tage.get('2026-05-11')).toBeUndefined()
    expect(marken.get(a)).toMatchObject({ kuerzel: 'Mi', name: 'Milchkühe' })
    expect(marken.get(b)!.kuerzel).toBe('Ga')
    expect(marken.get(a)!.farbe).not.toBe(marken.get(b)!.farbe)
  })

  it('Herde mit Wochenschema im Stall mit Laufhof: Wert der Tagesmeldung, sonst leer', async () => {
    const { s, b } = await setup()
    s.put('herden', { id: b, laufhof_tage: '2,4,6' })
    laufhofSetzen(s, '2026-05-02', 'kuehe', 'L')
    const { tage } = laufhofHerden(s, '2026-05-01', '2026-05-03', HEUTE)
    expect(tage.get('2026-05-02')!.get('kuehe')!.find((w) => w.key === b)!.wert).toBe('L')
    expect(tage.get('2026-05-03')!.get('kuehe')!.find((w) => w.key === b)!.wert).toBe('')
  })

  it('von aussen mit Gruppen: ersetzt die Herden der Kategorie; Gruppe mit Herden-id übernimmt deren Marke', async () => {
    const { s, a } = await setup()
    const aussen = (d: string, k: string): AuslaufVonAussen | null =>
      k === 'kuehe' && d === '2026-05-03'
        ? { wert: 'L', titel: 'L aus den Tiergruppen', teilmenge: true, gruppen: [{ id: a, name: 'Laktierende', wert: 'L', anzahl: 18 }, { name: 'Abkalber', wert: '0', farbe: 'violett' }] }
        : null
    s.auslaufVonAussenSetzen(aussen)
    const { tage, marken } = laufhofHerden(s, '2026-05-01', '2026-05-04', HEUTE)
    expect(werte(tage.get('2026-05-03')!.get('kuehe'))).toEqual([`${a}:L`, 'aussen:Abkalber:0'])
    expect(marken.get('aussen:Abkalber')).toMatchObject({ farbKey: 'violett', extern: true })
    expect(marken.get(a)!.name).toBe('Milchkühe') // Marke der Herde, nicht der Gruppenname
    // andere Tage: weiter aus den Aufenthalten
    expect(tage.get('2026-05-04')!.get('kuehe')!.length).toBe(2)
  })

  it('von aussen ohne Gruppen: an dem Tag keine Aufschlüsselung (wie 0.65)', async () => {
    const { s } = await setup()
    s.auslaufVonAussenSetzen((d, k) => (k === 'kuehe' && d === '2026-05-03' ? { wert: 'L', titel: 'x', teilmenge: false } : null))
    const { tage } = laufhofHerden(s, '2026-05-01', '2026-05-04', HEUTE)
    expect(tage.get('2026-05-03')!.get('kuehe')).toEqual([])
    expect(tage.get('2026-05-02')!.get('kuehe')!.length).toBe(2)
  })
})

describe('Unterzeilen', () => {
  const w = (key: string, wert: HerdeWert['wert']): HerdeWert => ({ key, wert, ort: null, anzahl: null })
  const TAGE = ['d1', 'd2', 'd3']

  it('keine Abweichung, keine Unterzeile; Punkte nur bei mehr als einer Herde', () => {
    const r = laufhofUnterzeilen(TAGE, () => 'X', (d) => (d === 'd2' ? [w('a', 'X'), w('b', 'X')] : [w('a', 'X')]))
    expect(r.unterzeilen).toEqual([])
    expect([...r.punkte.keys()]).toEqual(['d2'])
  })

  it('weicht eine Herde an einem sichtbaren Tag ab, bekommt sie eine Unterzeile mit allen ihren Tagen', () => {
    const am: Record<string, HerdeWert[]> = { d1: [w('a', 'X'), w('b', 'X')], d2: [w('a', 'X'), w('b', 'L')], d3: [w('a', 'X')] }
    const r = laufhofUnterzeilen(TAGE, () => 'X', (d) => am[d])
    expect(r.unterzeilen.map((z) => z.key)).toEqual(['b'])
    expect([...r.unterzeilen[0].werte.keys()]).toEqual(['d1', 'd2'])
  })

  it('Abweichung nur ausserhalb der sichtbaren Tage zählt nicht', () => {
    const am: Record<string, HerdeWert[]> = { d1: [w('a', 'L')], d4: [w('a', '0')] }
    expect(laufhofUnterzeilen(TAGE, () => 'L', (d) => am[d]).unterzeilen).toEqual([])
    expect(laufhofUnterzeilen([...TAGE, 'd4'], () => 'L', (d) => am[d]).unterzeilen.map((z) => z.key)).toEqual(['a'])
  })

  it('leer (Schema, nichts eingetragen) weicht von X ab, nicht von leer; Reihenfolge nach Rang', () => {
    const am: Record<string, HerdeWert[]> = { d1: [w('b', ''), w('a', '')], d2: [w('b', ''), w('a', '0')] }
    expect(laufhofUnterzeilen(['d1'], () => '', (d) => am[d]).unterzeilen).toEqual([])
    const r = laufhofUnterzeilen(['d1', 'd2'], (d) => (d === 'd2' ? 'X' : ''), (d) => am[d], (k) => (k === 'a' ? 0 : 1))
    expect(r.unterzeilen.map((z) => z.key)).toEqual(['a', 'b'])
  })

  it('Ende zu Ende: Herde im Stall neben einer auf der Weide erscheint unter der Kategorie X', async () => {
    const { s, b } = await setup()
    const { tage } = laufhofHerden(s, '2026-05-01', '2026-05-03', HEUTE)
    // Kategoriewert auto: X (eine Herde auf der Weide)
    const r = laufhofUnterzeilen(['2026-05-01', '2026-05-02'], () => 'X', (d) => tage.get(d)?.get('kuehe'))
    expect(r.unterzeilen.map((z) => z.key)).toEqual([b])
    expect(r.unterzeilen[0].ort).toBe('Stall mit Laufhof')
    expect(r.punkte.size).toBe(2)
  })
})

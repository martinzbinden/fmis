import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { vonFmis } from './abbildung'
import { ballenZurWahl, bestandMitInventur, inventurStichtag, inventurVonDb, messungKgTs, raumgewichtVorgabe, zahlLesen, type Messung } from './inventur'

const daten = JSON.parse(readFileSync(new URL('../../../../backend/app/testdaten/lager_inventar.json', import.meta.url), 'utf8'))

describe('Bestand mit Inventur', () => {
  it('wie im Inventar-Export des Servers, der Store bleibt unverändert', async () => {
    const s = await memoryDb()
    for (const t of ['lagerorte', 'futtermittel', 'usage_entries', 'stock_entnahmen'] as const)
      for (const r of daten[t]) {
        const z = vonFmis(t, r)
        if (z) s.put(t, z as never)
      }
    const inventuren = daten.inventur.lager_inventuren.filter((r: { deleted_at: string | null }) => !r.deleted_at).map(inventurVonDb)
    const ist = Object.fromEntries(bestandMitInventur(s, inventuren).map((b) => [b.seither.ort.id, b.bestand_kg_ts]))
    const soll = daten.inventur.soll_ohne_stichtag as Record<string, number>
    expect(Object.keys(ist).sort()).toEqual(Object.keys(soll).sort())
    for (const [id, kg] of Object.entries(soll)) expect(ist[id], id).toBeCloseTo(kg, 6)
    expect(s.get('lagerorte', 'o1')?.leer_seit).toBe('2026-04-01')
    // ohne Inventur wie die Lager-Seite
    for (const b of bestandMitInventur(s, [])) expect(b.bestand_kg_ts).toBeCloseTo(daten.soll_ohne_stichtag[b.seither.ort.id], 6)
  })
})

describe('Eingabe', () => {
  const m = (x: Partial<Messung>): Messung => ({ eingabe: 'kg_ts', menge: null, kg_je_ballen: null, raumgewicht: null, ts_pct: null, ...x })

  it('rechnet in kg TS um', () => {
    expect(messungKgTs(m({ menge: 1234.56 }))).toBe(1234.6)
    expect(messungKgTs(m({ eingabe: 'dt_heu', menge: 100 }))).toBe(8800)
    expect(messungKgTs(m({ eingabe: 'ballen', menge: 25, kg_je_ballen: 600, ts_pct: 40 }))).toBe(6000)
    expect(messungKgTs(m({ eingabe: 'm3', menge: 100, raumgewicht: 80, ts_pct: 88 }))).toBe(7040)
    expect(messungKgTs(m({ menge: 0 }))).toBe(0)
  })

  it('rechnet nicht, solange etwas fehlt', () => {
    expect(messungKgTs(m({}))).toBeNull()
    expect(messungKgTs(m({ eingabe: 'ballen', menge: 25, ts_pct: 40 }))).toBeNull()
    expect(messungKgTs(m({ eingabe: 'm3', menge: 100, raumgewicht: 80 }))).toBeNull()
    expect(messungKgTs(m({ eingabe: 'm3', menge: 100, raumgewicht: 80, ts_pct: 880 }))).toBeNull()
  })

  it('liest Zahlen mit Komma und Tausenderzeichen', () => {
    expect(["12'500", '12’500,5', '1.5', '', 'abc', '-3', '1,2,3'].map(zahlLesen)).toEqual([12500, 12500.5, 1.5, null, null, null, null])
  })

  it('schlägt den 31.12. vor, im Januar und Februar den des Vorjahres', () => {
    expect(['2026-12-30', '2027-01-01', '2027-02-28', '2027-03-01'].map(inventurStichtag)).toEqual(['2026-12-31', '2026-12-31', '2026-12-31', '2027-12-31'])
  })

  it('belegt Raumgewicht und Ballengewicht passend zur Futterart vor', async () => {
    expect(raumgewichtVorgabe('duerrfutter_belueftet', 'heustock', 88)).toBe(80)
    expect(raumgewichtVorgabe('silage', 'hochsilo', 45)).toBe(500)
    expect(raumgewichtVorgabe('silage', 'heustock', 40)).toBe(500)
    const s = await memoryDb()
    expect(ballenZurWahl(s, 'silage', 40)[0]).toMatchObject({ name: 'Rundballen Silage', kg: 600 })
    // gleiche Trockenmasse je Ballen, mehr Wasser
    expect(ballenZurWahl(s, 'silage', 30)[0].kg).toBe(800)
    expect(ballenZurWahl(s, 'duerrfutter_belueftet', 87).map((b) => b.name)).toEqual(['Rundballen Heu/Emd', 'Quaderballen Heu/Emd', 'Kleine HD-Ballen Heu'])
  })
})

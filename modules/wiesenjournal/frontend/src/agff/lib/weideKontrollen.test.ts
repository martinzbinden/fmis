// Brix, Entnahme aus dem Lager, Herdenstruktur – erfundener Betrieb.
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { bestimmtheitsmass, brixAusFeldern, brixFelder, brixJahr, brixMittel, brixSpeichern, herdenstruktur, kontrollenCsv, milchkontrollenAnzeige, milchkontrollenJahr, stockJahr, stockRechnen } from './weideKontrollen'
import { saisonSchreiben } from './weideleistung'
import { DEFAULTS } from '../db/seed'
import type { Milchkontrolle, StockEntnahme } from '../types'

async function betrieb() {
  const s = await memoryDb()
  s.put('herden', { id: 'k', name: 'Kühe', kategorie: 'kuehe', anzahl: 40 })
  saisonSchreiben(s, 2027, { aktiv: true, herden: ['k'] })
  s.put('futtermittel', { id: 'heu', name: 'Heu', gruppe: 'grund', ts_pct: 88, nel_mj: 5.5 })
  s.put('futtermittel', { id: 'sil', name: 'Grassilage', gruppe: 'grund', ts_pct: 35, nel_mj: 6 })
  s.put('futtermittel', { id: 'kf', name: 'Kraftfutter', gruppe: 'kraft', ts_pct: 88, nel_mj: 7.5 })
  // ab 1.4.: 8 kg Heu (7.04 kg TS), 10 kg Silage (3.5 kg TS), 2 kg Kraftfutter
  s.put('stallrationen', { id: 'r1', gilt_ab: '2027-04-01', posten: JSON.stringify([{ futtermittel_id: 'heu', kg_fs: 8 }, { futtermittel_id: 'sil', kg_fs: 10 }, { futtermittel_id: 'kf', kg_fs: 2 }]) })
  return s
}

const entnahme = (x: Partial<StockEntnahme>) => ({ ...(DEFAULTS.stock_entnahmen as unknown as StockEntnahme), id: 'e', bis: '2027-04-18', ...x })

describe('Brix', () => {
  it('Mittel morgens und abends, Tagesmittel aus beiden; ungültige Proben fallen weg', () => {
    expect(brixMittel({ morgen: [10, 11, 12], abend: [14, 15] })).toEqual({ morgen: 11, abend: 14.5, tag: 12.75 })
    expect(brixMittel({ morgen: [], abend: [9] })).toEqual({ morgen: null, abend: 9, tag: 9 })
    expect(brixMittel({ morgen: [50, -1, 8, 9, 10, 11], abend: [] }).morgen).toBe(9) // nur 3 gültige
    expect(brixMittel(null).tag).toBeNull()
  })

  it('speichern im Tageseintrag, Jahr sortiert, Löschen lässt den Tag stehen', async () => {
    const s = await memoryDb()
    s.put('daily_farm_log', { id: 't', entry_date: '2027-05-03', niederschlag_mm: 4 })
    brixSpeichern(s, '2027-05-03', { morgen: [8], abend: [12, 13] })
    brixSpeichern(s, '2027-05-01', { morgen: [9, 9.5], abend: [] })
    expect(brixJahr(s, 2027).map((z) => [z.datum, z.tag, z.niederschlag_mm])).toEqual([
      ['2027-05-01', 9.25, null],
      ['2027-05-03', 10.25, 4],
    ])
    brixSpeichern(s, '2027-05-03', null)
    expect(s.get('daily_farm_log', 't')).toMatchObject({ niederschlag_mm: 4, brix: null })
    brixSpeichern(s, '2027-05-09', null)
    expect(s.rows('daily_farm_log')).toHaveLength(2)
    expect(kontrollenCsv(s, 2027, 'brix').split('\r\n')[1]).toBe('2027-05-01;9;9,5;;9,25;;;;;9,25;')
  })

  it('Eingabefelder (Auswertung und Tagesmeldung): Komma, leere Felder, ungültige Werte wie brixLesen', () => {
    expect(brixAusFeldern(['10', '', '12,5'], ['', '', ''])).toEqual({ morgen: [10, 12.5], abend: [] })
    expect(brixAusFeldern(['45', 'x', '-1'], ['', '', ''])).toBeNull() // ausserhalb 0–40 oder keine Zahl
    expect(brixAusFeldern(['', '', ''], ['', '', ''])).toBeNull()
    expect(brixFelder({ morgen: [10, 12.5], abend: [9] })).toEqual({ morgen: ['10', '12,5', ''], abend: ['9', '', ''] })
    expect(brixFelder(null)).toEqual({ morgen: ['', '', ''], abend: ['', '', ''] })
    // hin und zurück unverändert
    const b = { morgen: [8.2, 9], abend: [11] }
    const f = brixFelder(b)
    expect(brixAusFeldern(f.morgen, f.abend)).toEqual(b)
  })
})

describe('Entnahme aus dem Lager', () => {
  it('kg TS je Kuh und Tag wie im Excel: kg ÷ (Kühe × Tage)', async () => {
    const s = await betrieb()
    const r = stockRechnen(s, entnahme({ kg: 2190, bezug: 'ts', kuehe: 42 }))
    expect(r.kg_ts_kuh_tag).toBeCloseTo(2190 / (42 * 7), 9)
    expect(r).toMatchObject({ von: '2027-04-12', kuehe_quelle: 'eingetragen', fehlt: null })
    // Vergleich ohne Futtermittel: Grundfutter der Ration (7.04 + 3.5), Kraftfutter nicht
    expect(r.ration_kg_ts).toBeCloseTo(10.54, 9)
    expect(r.abweichung_pct).toBeCloseTo((2190 / 294 / 10.54 - 1) * 100, 6)
    expect(r.hinweis).toMatch(/weniger als laut Ration/)
  })

  it('Heu als Frischsubstanz mit dem TS des Futtermittels, Kühe aus der Herde, Vergleich mit Heu der Ration', async () => {
    const s = await betrieb()
    const r = stockRechnen(s, entnahme({ futtermittel_id: 'heu', kg: 2240 }))
    expect(r.kuehe).toBe(40)
    expect(r.kuehe_quelle).toBe('herde')
    expect(r.kg_ts).toBeCloseTo(1971.2, 9)
    expect(r.kg_ts_kuh_tag).toBeCloseTo(7.04, 9)
    expect(r.ration_kg_ts).toBeCloseTo(7.04, 9)
    expect(r.hinweis).toBeNull()
  })

  it('Kühe aus der Weidewoche; Ration erst ab Mitte Zeitraum zählt nur die Tage mit Ration; TS fehlt', async () => {
    const s = await betrieb()
    s.put('weide_wochen', { id: 'w', bis: '2027-04-04', kuehe: 36 })
    const r = stockRechnen(s, entnahme({ bis: '2027-04-03', futtermittel_id: 'heu', kg: 1000, bezug: 'ts' }))
    expect(r.kuehe).toBe(36)
    expect(r.ration_kg_ts).toBeCloseTo(7.04, 9) // 1.–3.4. mit Ration, 28.–31.3. ohne
    const ohne = stockRechnen(s, entnahme({ futtermittel_id: null, kg: 500, bezug: 'fs' }))
    expect(ohne.fehlt).toBe('ts')
    expect(ohne.kg_ts_kuh_tag).toBeNull()
  })

  it('Liste des Jahres und CSV', async () => {
    const s = await betrieb()
    s.put('stock_entnahmen', entnahme({ id: 'a', bis: '2027-04-25', futtermittel_id: 'heu', kg: 2000 }))
    s.put('stock_entnahmen', entnahme({ id: 'b', bis: '2027-04-18', kg: 2190, bezug: 'ts', kuehe: 42 }))
    expect(stockJahr(s, 2027).map((z) => [z.e.id, z.name])).toEqual([['b', 'Grundfutter'], ['a', 'Heu']])
    const z = kontrollenCsv(s, 2027, 'stock').split('\r\n')
    expect(z[1]).toBe('2027-04-12;2027-04-18;7;Grundfutter;2190;TS;100;2190;42;7,45;10,54;-29;weniger als laut Ration (-29 %) – Ration, Kühe oder Gewicht prüfen;')
  })
})

describe('Herdenstruktur', () => {
  const mk = (x: Partial<Milchkontrolle>) => ({ ...(DEFAULTS.milchkontrollen as unknown as Milchkontrolle), id: crypto.randomUUID(), ...x })

  it('Anteile der Laktationsgruppen und Erstlaktierenden; Hinweis, wenn Gruppen ≠ Kühe', () => {
    const h = herdenstruktur(mk({ datum: '2027-05-10', kuehe: 40, kuehe_unter60: 10, kuehe_60_200: 20, kuehe_ueber200: 10, erstlaktierende: 12, mehrlaktierende: 28 }))
    expect(h).toEqual({ gruppen: 40, pct_unter60: 25, pct_60_200: 50, pct_ueber200: 25, pct_erst: 30, hinweis: null })
    expect(herdenstruktur(mk({ kuehe: 40, kuehe_unter60: 10, kuehe_60_200: 20 })).hinweis).toBe('Gruppen ergeben 30 Kühe, gemolken 40')
  })

  it('R² zwischen Laktationstagen und Milch je Kuh (wie RSQ)', async () => {
    expect(bestimmtheitsmass([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1, 12)
    // von Hand: x 100/150/200, y 30/26/27 → Sxy −150, Sxx 5000, Syy 78/9 → R² = 27/52
    expect(bestimmtheitsmass([100, 150, 200], [30, 26, 27])).toBeCloseTo(27 / 52, 9)
    expect(bestimmtheitsmass([1, 2], [1, 2])).toBeNull()
    const s = await memoryDb()
    for (const [d, lt, m] of [['2027-03-10', 100, 30], ['2027-04-10', 150, 26], ['2027-05-10', 200, 27], ['2026-05-10', 300, 10]] as const)
      s.put('milchkontrollen', mk({ datum: d, laktationstage: lt, milch_kg_kuh: m }))
    const j = milchkontrollenJahr(s, 2027)
    expect(j.zeilen.map((z) => z.m.datum)).toEqual(['2027-03-10', '2027-04-10', '2027-05-10'])
    expect(j.r2).toBeCloseTo(27 / 52, 9)
    // Saison ohne Kontrollen zeigt die des letzten früheren Jahres
    expect(milchkontrollenAnzeige(s, 2029).jahr).toBe(2027)
    expect(milchkontrollenAnzeige(s, 2027).zeilen).toHaveLength(3)
    expect(milchkontrollenAnzeige(s, 2025).zeilen).toHaveLength(0)
  })
})

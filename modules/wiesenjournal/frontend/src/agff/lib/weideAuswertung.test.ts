// Auswertung Weideleistung – erfundene Wochen.
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { herdeAnlegen, umziehen } from './herden'
import { saisonAuswerten, saisonSchreiben } from './weideleistung'
import { jahresvergleich, kalenderwoche, saisonKennzahlen, wochenCsv, wochenReihen } from './weideAuswertung'

async function betrieb() {
  const s = await memoryDb()
  for (const j of [2026, 2027]) {
    s.put('parcels', { id: `p${j}`, season_year: j, name: 'Hausweide', area_a: 800 })
    const k = herdeAnlegen(s, { name: `Kühe ${j}`, kategorie: 'kuehe', anzahl: 20 }, { ort: 'weide', parcel_id: `p${j}` }, `${j}-04-05`)
    umziehen(s, [k], { ort: 'stall', auslauf: 'L' }, `${j}-10-01`)
    saisonSchreiben(s, j, { aktiv: true, herden: [k], flaeche: [`p${j}`] })
  }
  s.put('futtermittel', { id: 'kf', name: 'Gerste', gruppe: 'kraft', ts_pct: 88, nel_mj: 8 })
  s.put('stallrationen', { id: 'r', gilt_ab: '2026-01-01', posten: JSON.stringify([{ futtermittel_id: 'kf', kg_fs: 2 }]) })
  const w = { kuehe: 20, milch_kg: 2100, milch_tage: 7, fett_pct: 4, eiweiss_pct: 3.4, flaeche_a: 800, weidetage: 7, abgeschlossen: true }
  for (const [id, bis] of [['a', '2026-04-12'], ['b', '2026-04-19'], ['c', '2027-04-11']]) s.put('weide_wochen', { id, bis, ...w })
  s.put('usage_entries', { id: 'h1', parcel_id: 'p2026', entry_date: '2026-04-15', usage_type: 'aufwuchshoehe', value_num: 10, hoehe_bezug: 'vor' })
  s.put('usage_entries', { id: 'h2', parcel_id: 'p2026', entry_date: '2026-04-16', usage_type: 'aufwuchshoehe', value_num: 6 })
  s.put('usage_entries', { id: 'h3', parcel_id: 'p2026', entry_date: '2026-04-17', usage_type: 'aufwuchshoehe', value_num: 5, hoehe_bezug: 'nach' })
  return s
}

describe('Auswertung Weideleistung', () => {
  it('Kalenderwoche nach ISO', () => {
    expect(kalenderwoche('2026-01-01')).toBe(1)
    expect(kalenderwoche('2027-01-01')).toBe(53)
    expect(kalenderwoche('2026-04-12')).toBe(15)
  })

  it('Kennzahlen der Saison: gewichtet, kumuliert = letzte Woche, Kraftfutter je Kuh', async () => {
    const s = await betrieb()
    const zeilen = saisonAuswerten(s, 2026)
    const k = saisonKennzahlen(s, 2026, zeilen)
    expect(k.wochen).toBe(2)
    expect(k.weidetage).toBe(14)
    expect(k.weidebeginn).toBe('2026-04-05')
    expect(k.weideanteil).toBeCloseTo(zeilen[0].ergebnis.weideanteil!, 6)
    expect(k.ecm_ha_kuehe).toBeCloseTo(zeilen[1].kum_ecm_ha_kuehe, 6)
    expect(k.kraftfutter_kg_kuh).toBeCloseTo(2 * 14, 6)
    expect(k.kraftfutter_g_je_kg_ecm).toBeCloseTo(zeilen[0].ergebnis.kraftfutter_g_je_kg_ecm!, 6)
  })

  it('Wuchshöhe je Woche: vor (auch ohne Angabe) und nach getrennt gemittelt', async () => {
    const s = await betrieb()
    const r = wochenReihen(s, 2026, saisonAuswerten(s, 2026))
    expect(r[1]).toMatchObject({ bis: '2026-04-19', hoehe_vor: 8, hoehe_nach: 5 })
    expect(r[0].hoehe_vor).toBeNull()
  })

  it('Jahresvergleich: neuestes Jahr zuerst, Kurve je Kalenderwoche', async () => {
    const s = await betrieb()
    const j = jahresvergleich(s)
    expect(j.map((x) => x.jahr)).toEqual([2027, 2026])
    expect(j[1].kurve.map((p) => p.kw)).toEqual([15, 16])
  })

  it('CSV mit Semikolon und Dezimalkomma, eine Zeile je Woche', async () => {
    const s = await betrieb()
    const csv = wochenCsv(s, 2026).trim().split('\r\n')
    expect(csv).toHaveLength(3)
    expect(csv[0].split(';')[0]).toBe('Woche bis')
    expect(csv[1]).toMatch(/^2026-04-12;ja;7;20;2100;7;/)
    expect(csv[1]).toMatch(/;4,00;3,40;/)
  })
})

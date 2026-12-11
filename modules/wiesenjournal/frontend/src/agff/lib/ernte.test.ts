// Ernte mit Gewicht, TS und Futterwert – erfundener Betrieb.
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { bodentrocknungAbzug, ERNTE_LEER, ernteCsv, ernteRechnen, ernteUebersicht, futterwerteInSchnitt } from './ernte'
import { parzellenLeistung } from './weideParzellen'
import { saisonSchreiben } from './weideleistung'
import { NEL_SCHNITTGUT } from './weideleistung-kennwerte'

const ernte = (x: Partial<typeof ERNTE_LEER>) => ({ ...ERNTE_LEER, ...x })

async function betrieb() {
  const s = await memoryDb()
  s.put('parcels', { id: 'm', season_year: 2027, name: 'Matte', area_a: 300, sort_order: 1 })
  s.put('parcels', { id: 'r', season_year: 2027, name: 'Rain', area_a: 150, sort_order: 2 })
  // Matte: 12 Fuder à 800 kg, 60 % TS, NEL 5.6, APDE 90 …; 2. Schnitt auf 2 ha, 6 Fuder à 900 kg, 80 % TS
  s.put('usage_entries', { id: 'm1', parcel_id: 'm', entry_date: '2027-05-20', usage_type: 'duerrfutter_bel', yield_amount: 12, yield_unit: 'fu',
    ernte: ernte({ kg_je_einheit: 800, ts_pct: 60, nel_mj: 5.6, apde_g: 90, apdn_g: 88, rp_g: 140, rf_g: 240, stadium: 3, botanik: 'GR' }) })
  s.put('usage_entries', { id: 'm2', parcel_id: 'm', entry_date: '2027-07-01', usage_type: 'duerrfutter_unbel', yield_amount: 6, yield_unit: 'fu',
    ernte: ernte({ kg_je_einheit: 900, ts_pct: 80, flaeche_a: 200, nel_mj: 5.2, apde_g: 85, apdn_g: 95, rp_g: 150, rf_g: 220, bodentrocknung: true }) })
  // Rain: 20 dt TS ohne Futterwerte; ein Schnitt ohne Gewicht
  s.put('usage_entries', { id: 'r1', parcel_id: 'r', entry_date: '2027-06-10', usage_type: 'silage', yield_amount: 20, yield_unit: 'dt_ts' })
  s.put('usage_entries', { id: 'r2', parcel_id: 'r', entry_date: '2027-08-10', usage_type: 'silage', yield_amount: 5, yield_unit: 'rb' })
  return s
}

describe('Ernte', () => {
  it('kg TS = Menge × kg je Einheit × TS; je ha auf der geernteten Fläche', () => {
    const r = ernteRechnen({ yield_amount: 12, yield_unit: 'fu', ernte: ernte({ kg_je_einheit: 800, ts_pct: 60 }) }, 300)
    expect(r).toEqual({ kg_fs: 9600, kg_ts: 5760, flaeche_ha: 3, kg_ts_ha: 1920, fehlt: null })
    expect(ernteRechnen({ yield_amount: 20, yield_unit: 'dt_ts', ernte: null }, 150)).toMatchObject({ kg_ts: 2000, kg_ts_ha: 2000 / 1.5 })
    expect(ernteRechnen({ yield_amount: 500, yield_unit: 'kg', ernte: ernte({ ts_pct: 50 }) }, null)).toMatchObject({ kg_fs: 500, kg_ts: 250, kg_ts_ha: null })
    expect(ernteRechnen({ yield_amount: 5, yield_unit: 'rb', ernte: null }, 150).fehlt).toBe('gewicht')
    expect(ernteRechnen({ yield_amount: 5, yield_unit: 'rb', ernte: ernte({ kg_je_einheit: 600 }) }, 150).fehlt).toBe('ts')
  })

  it('Übersicht: Summen je Parzelle und Saison, Mittel nach kg TS gewichtet', async () => {
    const s = await betrieb()
    const { parzellen, saison } = ernteUebersicht(s, 2027)
    expect(parzellen.map((p) => p.name)).toEqual(['Matte', 'Rain'])
    const m = parzellen[0]
    expect(m.zeilen.map((z) => [z.nr, z.r.kg_ts])).toEqual([[1, 5760], [2, 4320]])
    expect(m.zeilen[1].r.kg_ts_ha).toBeCloseTo(2160, 6) // 4320 kg TS auf 2 ha
    expect(m.summe.kg_ts).toBe(10080)
    expect(m.kg_ts_ha).toBeCloseTo(3360, 6)
    expect(m.summe.mittel.nel_mj).toBeCloseTo((5.6 * 5760 + 5.2 * 4320) / 10080, 9)
    expect(m.summe.summen.apde_g).toBeCloseTo(90 * 5760 + 85 * 4320, 6)
    // Saison: Rain 2000 kg TS ohne Futterwerte zählt zur Menge, nicht zum Mittel; Rundballen ohne Gewicht fehlen
    expect(saison).toMatchObject({ schnitte: 4, ohne_ts: 1, kg_ts: 12080 })
    expect(saison.kg_ts_mit.nel_mj).toBe(10080)
    expect(saison.mittel.rf_g).toBeCloseTo((240 * 5760 + 220 * 4320) / 10080, 9)
  })

  it('Prognosewerte aus Pratum zählen nicht im Mittel; ohne gemessene Werte steht das Prognose-Mittel daneben', async () => {
    const s = await betrieb()
    // Rain 1. Schnitt bekommt eine Prognose: Menge zählt, Futterwerte nicht
    s.put('usage_entries', { id: 'r1', ernte: ernte({ nel_mj: 6.4, apde_g: 100, werte_quelle: 'pratum', werte_ref: 'Pratum' }) })
    const { parzellen, saison } = ernteUebersicht(s, 2027)
    expect(saison.kg_ts).toBe(12080)
    expect(saison.prognosen).toBe(1)
    expect(saison.kg_ts_mit.nel_mj).toBe(10080)
    expect(saison.mittel.nel_mj).toBeCloseTo((5.6 * 5760 + 5.2 * 4320) / 10080, 9)
    expect(saison.summen.nel_mj).toBeCloseTo(5.6 * 5760 + 5.2 * 4320, 6)
    expect(saison.mittel_prognose.nel_mj).toBeNull() // gemessene Werte vorhanden
    const rain = parzellen[1].summe
    expect(rain.mittel.nel_mj).toBeNull()
    expect(rain.mittel_prognose.nel_mj).toBeCloseTo(6.4, 9)
    expect(rain.mittel_prognose.rp_g).toBeNull() // auch in der Prognose kein RP
    expect(ernteCsv(s, 2027)).toMatch(/^Rain;Summe;.*ohne 1 Prognose\(n\);\r$/m)
  })

  it('Abzug Bodentrocknung wie im Excel (NEL × 0.96, APDE × 0.97)', () => {
    expect(bodentrocknungAbzug(ernte({ nel_mj: 5.8, apde_g: 95, rp_g: 157 }))).toMatchObject({ nel_mj: 5.568, apde_g: 92.15, rp_g: 157 })
  })

  it('Futterwerte aus der Futterwert-App in einen Schnitt; Gewicht und TS bleiben', async () => {
    const s = await betrieb()
    futterwerteInSchnitt(s, 'm1', { nel_mj: 6.1, apde_g: 95, apdn_g: null, rp_g: 160, rf_g: null, ref: 'Probe P-1 (agff-app-futterwert)' })
    expect(s.get('usage_entries', 'm1')!.ernte).toMatchObject({ kg_je_einheit: 800, ts_pct: 60, nel_mj: 6.1, apdn_g: null, werte_quelle: 'futterwert', werte_ref: 'Probe P-1 (agff-app-futterwert)' })
    futterwerteInSchnitt(s, 'r1', { nel_mj: 5.9, apde_g: null, apdn_g: null, rp_g: null, rf_g: null, ts_pct: 35, ref: 'x' })
    expect(s.get('usage_entries', 'r1')!.ernte).toMatchObject({ ts_pct: 35, nel_mj: 5.9 })
  })

  it('CSV: eine Zeile je Schnitt, Summe je Parzelle und Saison', async () => {
    const s = await betrieb()
    const z = ernteCsv(s, 2027).trim().split('\r\n')
    expect(z[0].startsWith('Parzelle;Schnitt;Datum')).toBe(true)
    expect(z).toHaveLength(1 + 4 + 2 + 1)
    expect(z[z.length - 1]).toMatch(/^Saison 2027;Summe;.*;12080;120,8;/)
  })

  it('Leistung je Parzelle: Schnittenergie aus kg TS und NEL des Schnitts', async () => {
    const s = await betrieb()
    saisonSchreiben(s, 2027, { aktiv: true, flaeche: ['m', 'r'] })
    const l = parzellenLeistung(s, 2027).zeilen
    expect(l.find((x) => x.parcel_id === 'm')!.schnitt_mj).toBeCloseTo(5.6 * 5760 + 5.2 * 4320, 6)
    expect(l.find((x) => x.parcel_id === 'r')!.schnitt_mj).toBeCloseTo(2000 * NEL_SCHNITTGUT, 6)
  })
})

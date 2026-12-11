// Ballenrechner – erfundene Zahlen, keine Betriebsdaten.
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { gleicheRation, rationSpeichern } from './weideEinrichten'
import { ballenAuswahl, ballenartSpeichern, ballenText, gewichtBeiTs, kgJeTierUndTag, postenMjJeKg, weideanteilAenderung } from './weideBallen'
import { postenLesen, rationMittel, saisonLesen, saisonSchreiben, wocheRechnen } from './weideleistung'
import { BALLEN_KATALOG } from './weideleistung-kennwerte'

describe('Ballenrechner', () => {
  it('kg je Tier und Tag aus Ballen je Woche bzw. Tag', () => {
    expect(kgJeTierUndTag(7, 'woche', 20, 600)).toBeCloseTo(30, 9) // 7 × 600 / 7 / 20
    expect(kgJeTierUndTag(1, 'tag', 20, 600)).toBeCloseTo(30, 9)
    expect(kgJeTierUndTag(3, 'woche', 20, 600)).toBeCloseTo(12.857, 3)
    expect(kgJeTierUndTag(0, 'woche', 20, 600)).toBeNull()
    expect(kgJeTierUndTag(3, 'woche', null, 600)).toBeNull()
    expect(kgJeTierUndTag(3, 'woche', 20, null)).toBeNull()
  })

  it('Gewicht bei anderem TS: gleiche Trockenmasse; ohne TS-Bezug unverändert', () => {
    expect(gewichtBeiTs(600, 40, 40)).toBe(600)
    expect(gewichtBeiTs(600, 40, 30)).toBeCloseTo(800, 9) // 240 kg TS bei 30 %
    expect(gewichtBeiTs(600, 40, 50)).toBeCloseTo(480, 9)
    expect(gewichtBeiTs(650, null, 30)).toBe(650) // gewogen, keine Umrechnung
    expect(gewichtBeiTs(600, 40, null)).toBe(600)
  })

  it('±10 % Ballengewicht: Änderung des Weideanteils = 0,1 · kg · MJ/kg / Bedarf je Tier', () => {
    // 10 kg Silage à 2,1 MJ/kg (35 % TS × 6 MJ) bei 120 MJ Bedarf → 1,75 Prozentpunkte
    expect(weideanteilAenderung(10, 2.1, 120)).toBeCloseTo(0.0175, 9)
    expect(weideanteilAenderung(10, 2.1, null)).toBeNull()
    expect(weideanteilAenderung(10, null, 120)).toBeNull()
    // gleich wie die Rechnung der Woche mit 10 % mehr Silage
    const basis = { weidetage: 7, kuehe: 20, milch_kg: 2800, milch_tage: 7, kaelbermilch_kg_tag: 0, hausmilch_kg_tag: 0, fett_pct: 4, eiweiss_pct: 3.3, laktose_pct: null, weidestunden: null, lg_kuh: 650, zuschlag_pct: 15, flaeche_a: 800, uebrige: [] }
    const silage = (kg: number) => [{ name: 'Silage', gruppe: 'grund' as const, kg_fs: kg, ts_pct: 35, nel_mj: 6 }]
    const a = wocheRechnen({ ...basis, ration: silage(10) })
    const b = wocheRechnen({ ...basis, ration: silage(11) })
    const d = weideanteilAenderung(10, 0.35 * 6, a.bedarf! / 20)!
    expect(a.weideanteil! - b.weideanteil!).toBeCloseTo(d, 9)
  })

  it('Richtwerte mit Quelle und «zu prüfen»; eigene Ballenarten zuerst, zum Futter passende Richtwerte vorn', async () => {
    for (const k of BALLEN_KATALOG) {
      expect(k.quelle.length).toBeGreaterThan(10)
      expect(k.zuPruefen.length).toBeGreaterThan(5)
      expect(k.gewicht_kg).toBeGreaterThan(0)
    }
    const s = await memoryDb()
    const id = ballenartSpeichern(s, { name: 'Rundballen Lohnpresse', gewicht_kg: 680, ts_pct: null, bestimmt: 'gewogen' })
    const silage = ballenAuswahl(s, 35)
    expect(silage[0]).toMatchObject({ art: id, gewicht_kg: 680, bestimmt: 'gewogen', ts_pct: null })
    expect(silage[1].art).toBe('katalog:rb-silage')
    expect(ballenAuswahl(s, 88)[1].art).toBe('katalog:rb-heu')
    // ändern und wieder verwenden
    ballenartSpeichern(s, { id, name: 'Rundballen Lohnpresse', gewicht_kg: 700, ts_pct: 38, bestimmt: 'geschaetzt' })
    expect(ballenAuswahl(s, 35)[0]).toMatchObject({ gewicht_kg: 700, ts_pct: 38, bestimmt: 'geschaetzt' })
    expect(s.rows('ballenarten')).toHaveLength(1)
  })

  it('Posten mit eigenem TS: Energie, Speichern, Mittel der Woche; ältere Rationen ohne TS bleiben gleich', async () => {
    const s = await memoryDb()
    s.put('futtermittel', { id: 'gs', name: 'Grassilage', gruppe: 'grund', ts_pct: 35, nel_mj: 6 })
    expect(postenMjJeKg({ ts_pct: 45 }, { ts_pct: 35, nel_mj: 6 })).toBeCloseTo(2.7, 9)
    expect(postenMjJeKg({}, { ts_pct: 35, nel_mj: 6 })).toBeCloseTo(2.1, 9)
    const ballen = { art: 'katalog:rb-silage', name: 'Rundballen Silage', anzahl: 3, je: 'woche' as const, tiere: 20, kg_ballen: 533 }
    const id = rationSpeichern(s, '2027-01-01', [{ futtermittel_id: 'gs', kg_fs: 11.42, ts_pct: 45, ballen }])
    const p = postenLesen(s.get('stallrationen', id))
    expect(p[0]).toMatchObject({ kg_fs: 11.42, ts_pct: 45, ballen })
    expect(ballenText(ballen)).toBe('3 × Rundballen Silage je Woche für 20 Tiere, 533 kg je Ballen')
    saisonSchreiben(s, 2027, { herden: [] })
    const r = rationMittel(s, saisonLesen(s, 2027), ['2027-05-01'])
    expect(r[0]).toMatchObject({ kg_fs: 11.42, ts_pct: 45, nel_mj: 6 })
    // eigener TS zählt bei «gleiche Ration?»
    expect(gleicheRation([{ futtermittel_id: 'gs', kg_fs: 11.42 }], p)).toBe(false)
    // ältere Ration ohne die neuen Angaben
    s.put('stallrationen', { id: 'alt', gilt_ab: '2027-06-01', posten: JSON.stringify([{ futtermittel_id: 'gs', kg_fs: 10 }]) })
    expect(rationMittel(s, saisonLesen(s, 2027), ['2027-06-02'])[0]).toMatchObject({ kg_fs: 10, ts_pct: 35 })
    // ungültiger TS fällt weg
    s.put('stallrationen', { id: 'kaputt', gilt_ab: '2027-07-01', posten: JSON.stringify([{ futtermittel_id: 'gs', kg_fs: 10, ts_pct: 400 }]) })
    expect(postenLesen(s.get('stallrationen', 'kaputt'))[0].ts_pct).toBeNull()
  })
})

// Weideleistung: alle Zahlen erfunden (keine Betriebsdaten), Formeln einzeln und ein Beispiel von Hand nachgerechnet.
import { describe, expect, it } from 'vitest'
import { emptySnapshot, memoryPersist, Store } from '../db/store'
import { memoryDb } from '../test/helpers'
import { herdeAnlegen, umziehen } from './herden'
import {
  energieMilch,
  erhaltungKuh,
  flaecheVorschlag,
  kontextHinweise,
  rationMittel,
  saisonAuswerten,
  saisonLesen,
  saisonSchreiben,
  saisonZuschlag,
  uebrigeHerden,
  weidebeginn,
  weidetageKuehe,
  wocheEingabe,
  wocheRechnen,
  type WochenEingabe,
} from './weideleistung'
import { BEDARF_UEBRIGE, FUTTER_KATALOG, KENNWERTE, weidezuschlagPct } from './weideleistung-kennwerte'

const basis = (mehr: Partial<WochenEingabe> = {}): WochenEingabe => ({
  weidetage: 7,
  kuehe: 20,
  milch_kg: 2100,
  milch_tage: 7,
  kaelbermilch_kg_tag: 10,
  hausmilch_kg_tag: 2,
  fett_pct: 4.0,
  eiweiss_pct: 3.4,
  laktose_pct: null,
  weidestunden: null,
  lg_kuh: 650,
  zuschlag_pct: 15,
  ration: [
    { name: 'Heu', gruppe: 'grund', kg_fs: 3, ts_pct: 88, nel_mj: 5.9 },
    { name: 'Gerste', gruppe: 'kraft', kg_fs: 2, ts_pct: 88, nel_mj: 8.0 },
  ],
  flaeche_a: 800,
  uebrige: [],
  ...mehr,
})

describe('Kennwerte', () => {
  it('Energie der Milch nach Agroscope Tab. 7.1; Bezugsmilch ergibt 3.10 statt 3.14 (zu prüfen)', () => {
    expect(energieMilch(4.0, 3.2, 4.8)).toBeCloseTo(3.104, 3)
    expect(energieMilch(4.0, 3.4)).toBeCloseTo(0.38 * 4 + 0.24 * 3.4 + 0.17 * 4.8, 6)
    expect(KENNWERTE.some((k) => k.zuPruefen?.includes('3.10 statt 3.14'))).toBe(true)
  })

  it('Erhaltung 0.293 · LG^0.75 (650 kg ≈ 37.7 MJ wie Tab. 7.2, Galtkuh < 33 Wochen)', () => {
    expect(erhaltungKuh(650)).toBeCloseTo(37.7, 1)
  })

  it('Zuschlag nach Tab. 7.9: Beispiel Agroscope 200 m + 20 Höhenmeter → 400 m → 20 % (Umtrieb); dazwischen linear', () => {
    expect(weidezuschlagPct('umtrieb', 200, 20)).toBe(20)
    expect(weidezuschlagPct('umtrieb', 50)).toBe(10)
    expect(weidezuschlagPct('kurzrasen', 300)).toBe(23) // 20 + 5 · 100/200 = 22.5
    expect(weidezuschlagPct('extensiv', 5000)).toBe(50)
  })

  it('Grundliste: Agroscope-Werte mit Tabellencode, Richtwerte als «zu prüfen»', () => {
    for (const f of FUTTER_KATALOG) {
      if (f.quelle === 'agroscope') expect(f.quelle_ref).toMatch(/Agroscope/)
      if (f.quelle === 'richtwert' || f.quelle === 'etikett') expect(f.zuPruefen).toBeTruthy()
    }
    expect(BEDARF_UEBRIGE.schafe.zuPruefen).toBeTruthy()
  })
})

describe('wocheRechnen', () => {
  it('Beispiel von Hand: Milch, ECM, Bedarf, Weideanteil, Flächenleistung', () => {
    const r = wocheRechnen(basis())
    const M = 2100 / 7 + 10 + 2
    const e = 0.38 * 4 + 0.24 * 3.4 + 0.17 * 4.8
    const ecm = (M * e) / 3.14
    const B = 20 * 0.293 * Math.pow(650, 0.75) * 1.15 + M * e
    const S = 20 * (3 * 0.88 * 5.9 + 2 * 0.88 * 8.0)
    const a = 1 - S / B
    expect(r.fehlend).toEqual([])
    expect(r.milch_tag).toBeCloseTo(312, 6)
    expect(r.ecm_tag).toBeCloseTo(ecm, 6)
    expect(r.ecm_kuh).toBeCloseTo(ecm / 20, 6)
    expect(r.bedarf).toBeCloseTo(B, 6)
    expect(r.weideanteil).toBeCloseTo(a, 6)
    expect(r.weideanteil).toBeCloseTo(0.68, 2)
    expect(r.ecm_weide).toBeCloseTo(a * ecm, 6)
    expect(r.ecm_ha_tag_kuehe).toBeCloseTo((a * ecm) / 8, 6)
    expect(r.ecm_ha_woche_kuehe).toBeCloseTo(((a * ecm) / 8) * 7, 6)
    expect(r.mj_ha_tag).toBeCloseTo((a * B) / 8, 6)
    expect(r.kraftfutter_anteil).toBeCloseTo((20 * 2 * 0.88 * 8) / B, 6)
    expect(r.kraftfutter_g_je_kg_ecm).toBeCloseTo(2000 / (ecm / 20), 6)
    expect(r.kueh_je_ha).toBeCloseTo(2.5, 6)
    expect(r.hinweise).toEqual([])
  })

  it('Ration deckt mehr als den Bedarf: Weideanteil 0 mit Warnung, nie negativ', () => {
    const r = wocheRechnen(basis({ ration: [{ name: 'Heu', gruppe: 'grund', kg_fs: 30, ts_pct: 88, nel_mj: 5.9 }] }))
    expect(r.weideanteil_roh!).toBeLessThan(0)
    expect(r.weideanteil).toBe(0)
    expect(r.ecm_ha_tag_kuehe).toBe(0)
    expect(r.hinweise.map((h) => h.code)).toContain('weideanteil-negativ')
  })

  it('fehlende Milch oder Gehalte: keine Kennzahlen, aber Liste, was fehlt', () => {
    const r = wocheRechnen(basis({ milch_kg: null, fett_pct: null }))
    expect(r.fehlend).toEqual(['milch', 'gehalte'])
    expect(r.weideanteil).toBeNull()
    expect(r.ecm_ha_tag_kuehe).toBeNull()
  })

  it('Futtermittel ohne NEL zählt nicht und gibt einen Hinweis; ohne Ration alles von der Weide', () => {
    const r = wocheRechnen(basis({ ration: [{ name: 'Milchviehfutter', gruppe: 'kraft', kg_fs: 2, ts_pct: 88, nel_mj: null }] }))
    expect(r.stall_mj.total).toBe(0)
    expect(r.hinweise.map((h) => h.code)).toContain('futter-unvollstaendig')
    const o = wocheRechnen(basis({ ration: [] }))
    expect(o.weideanteil).toBe(1)
    expect(o.hinweise.map((h) => h.code)).toContain('ration-fehlt')
  })

  it('kleine Gaben zählen (keine Untergrenze wie in der Vorlage), kleine Flächen auch', () => {
    const ohne = wocheRechnen(basis({ ration: [] }))
    const mit = wocheRechnen(basis({ ration: [{ name: 'Würfel', gruppe: 'kraft', kg_fs: 0.5, ts_pct: 90, nel_mj: 6.0 }] }))
    expect(mit.stall_mj.kraft).toBeCloseTo(0.5 * 0.9 * 6, 6)
    expect(mit.weideanteil!).toBeLessThan(ohne.weideanteil!)
    expect(wocheRechnen(basis({ flaeche_a: 300, kuehe: 5, milch_kg: 525 })).ecm_ha_tag_kuehe).toBeGreaterThan(0)
  })

  it('Weidestunden: voller Zuschlag ab 12 h, darunter anteilig', () => {
    expect(wocheRechnen(basis({ weidestunden: 6 })).zuschlag_wirksam).toBeCloseTo(7.5, 6)
    expect(wocheRechnen(basis({ weidestunden: 20 })).zuschlag_wirksam).toBe(15)
  })

  it('übrige Herden: Energie × Tage / Weidetage, als Milch mit der Milch je MJ der Kühe', () => {
    const e = basis({ uebrige: [{ id: 'r', name: 'Rinder', kategorie: 'rinder', anzahl: 10, bedarf_mj: 40, stallanteil_pct: 0, tage: 7 }] })
    const r = wocheRechnen(e)
    expect(r.uebrige[0].mj).toBeCloseTo(400, 6)
    expect(r.uebrige[0].ecm!).toBeCloseTo((400 * r.ecm_tag!) / r.bedarf!, 6)
    expect(r.ecm_ha_tag_alle!).toBeCloseTo((r.ecm_weide! + r.uebrige[0].ecm!) / 8, 6)
    const halb = wocheRechnen(basis({ uebrige: [{ ...e.uebrige[0], tage: 3, stallanteil_pct: 50 }] }))
    expect(halb.uebrige[0].mj).toBeCloseTo((10 * 40 * 0.5 * 3) / 7, 6)
  })

  it('Plausibilität: ungewöhnliche Gehalte, Milch je Kuh, Besatz, Kraftfutter', () => {
    const codes = wocheRechnen(basis({ fett_pct: 40, eiweiss_pct: 34, kuehe: 400, flaeche_a: 100 })).hinweise.map((h) => h.code)
    expect(codes).toEqual(expect.arrayContaining(['fett', 'eiweiss', 'ecm-kuh', 'besatz-hoch']))
    const kf = wocheRechnen(basis({ ration: [{ name: 'KF', gruppe: 'kraft', kg_fs: 8, ts_pct: 88, nel_mj: 8 }] }))
    expect(kf.hinweise.map((h) => h.code)).toContain('kraftfutter-viel')
  })

  it('Woche ohne Weidetage oder ohne Fläche: keine Flächenleistung, Hinweis', () => {
    const r = wocheRechnen(basis({ weidetage: 0 }))
    expect(r.ecm_ha_tag_kuehe).toBeNull()
    expect(r.hinweise.map((h) => h.code)).toContain('keine-weide')
    expect(wocheRechnen(basis({ flaeche_a: null })).mj_ha_tag).toBeNull()
  })
})

async function betrieb() {
  const s = await memoryDb()
  for (const [id, a] of [['p1', 300], ['p2', 250], ['p3', 250], ['p4', 120]] as const) s.put('parcels', { id, season_year: 2027, name: id, area_a: a })
  const kuehe = herdeAnlegen(s, { name: 'Kühe', kategorie: 'kuehe', anzahl: 20 }, { ort: 'stall', auslauf: 'L' }, '2027-03-01')
  const rinder = herdeAnlegen(s, { name: 'Rinder', kategorie: 'rinder', anzahl: 8 }, { ort: 'stall', auslauf: 'L' }, '2027-03-01')
  umziehen(s, [kuehe], { ort: 'weide', parcel_id: 'p1' }, '2027-04-08') // Donnerstag
  umziehen(s, [kuehe], { ort: 'weide', parcel_id: 'p2' }, '2027-04-14')
  umziehen(s, [rinder], { ort: 'weide', parcel_id: 'p1' }, '2027-04-15')
  saisonSchreiben(s, 2027, { aktiv: true, herden: [kuehe], flaeche: ['p1', 'p2', 'p3'], system: 'umtrieb', distanz_m: 200, hoehe_m: 20 })
  s.put('futtermittel', { id: 'heu', name: 'Heu', gruppe: 'grund', ts_pct: 88, nel_mj: 5.9 })
  s.put('futtermittel', { id: 'kf', name: 'Gerste', gruppe: 'kraft', ts_pct: 88, nel_mj: 8 })
  s.put('stallrationen', { id: 'r1', gilt_ab: '2027-04-01', posten: JSON.stringify([{ futtermittel_id: 'heu', kg_fs: 4 }, { futtermittel_id: 'kf', kg_fs: 2 }]) })
  s.put('stallrationen', { id: 'r2', gilt_ab: '2027-04-15', posten: JSON.stringify([{ futtermittel_id: 'heu', kg_fs: 2 }]) })
  return { s, kuehe, rinder }
}

describe('Eingaben aus dem Journal', () => {
  it('Saison: Vorgaben, Zuschlag aus Tab. 7.9, Weidebeginn = erster Weidetag der Kühe', async () => {
    const { s } = await betrieb()
    const z = saisonLesen(s, 2027)
    expect(z.wochenende).toBe(0)
    expect(saisonZuschlag(z)).toBe(20)
    expect(weidebeginn(s, 2027, z)).toBe('2027-04-08')
    expect(saisonLesen(s, 2028).aktiv).toBe(false)
  })

  it('Weidetage aus den Aufenthalten; Teilwoche beim Weidebeginn', async () => {
    const { s, kuehe } = await betrieb()
    expect(weidetageKuehe(s, [kuehe], '2027-04-05', '2027-04-11')).toEqual(['2027-04-08', '2027-04-09', '2027-04-10', '2027-04-11'])
  })

  it('Weidefläche: geschnittene, nicht beweidete Parzelle abgezogen; beweidete fremde Parzelle dazu', async () => {
    const { s, kuehe } = await betrieb()
    s.put('usage_entries', { id: 'u1', parcel_id: 'p3', entry_date: '2027-04-13', usage_type: 'silage' })
    umziehen(s, [kuehe], { ort: 'weide', parcel_id: 'p4' }, '2027-04-17')
    const z = saisonLesen(s, 2027)
    const v = flaecheVorschlag(s, z, '2027-04-12', '2027-04-18')
    expect(v.abgezogen.map((p) => p.id)).toEqual(['p3'])
    expect(v.dazu.map((p) => p.id)).toEqual(['p4'])
    expect(v.flaeche_a).toBe(300 + 250 + 120)
  })

  it('übrige Herden auf der Kuhweide mit Tagen und Richtwert', async () => {
    const { s } = await betrieb()
    const z = saisonLesen(s, 2027)
    const u = uebrigeHerden(s, z, ['p1', 'p2', 'p3'], '2027-04-12', '2027-04-18')
    expect(u).toEqual([expect.objectContaining({ name: 'Rinder', anzahl: 8, tage: 4, bedarf_mj: BEDARF_UEBRIGE.rinder.mj })])
  })

  it('Ration tagesgenau gemittelt bei Wechsel in der Woche', async () => {
    const { s } = await betrieb()
    const z = saisonLesen(s, 2027)
    const tage = ['2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16'] // 2 Tage r1, 2 Tage r2
    const r = rationMittel(s, z, tage)
    expect(r.find((x) => x.name === 'Heu')!.kg_fs).toBeCloseTo(3, 6)
    expect(r.find((x) => x.name === 'Gerste')!.kg_fs).toBeCloseTo(1, 6)
  })

  it('Saison: kumuliert = Summe der abgeschlossenen Wochen; offene Wochen zählen nicht', async () => {
    const { s } = await betrieb()
    const w = { kuehe: 20, milch_kg: 2100, milch_tage: 7, fett_pct: 4, eiweiss_pct: 3.4, flaeche_a: 800 }
    s.put('weide_wochen', { id: 'w1', bis: '2027-04-11', weidetage: 4, abgeschlossen: true, ...w })
    s.put('weide_wochen', { id: 'w2', bis: '2027-04-18', weidetage: 7, abgeschlossen: true, ...w })
    s.put('weide_wochen', { id: 'w3', bis: '2027-04-25', weidetage: 7, abgeschlossen: false, ...w })
    const z = saisonAuswerten(s, 2027)
    expect(z).toHaveLength(2)
    expect(z[1].kum_ecm_ha_kuehe).toBeCloseTo(z[0].ergebnis.ecm_ha_woche_kuehe! + z[1].ergebnis.ecm_ha_woche_kuehe!, 6)
    expect(z[0].ergebnis.ecm_ha_woche_kuehe!).toBeCloseTo(z[0].ergebnis.ecm_ha_tag_kuehe! * 4, 6)
    // Woche 2: Rinder 4 Tage auf p1 zählen bei «alle Tiere» mit
    expect(z[1].ergebnis.ecm_ha_tag_alle!).toBeGreaterThan(z[1].ergebnis.ecm_ha_tag_kuehe!)
    expect(wocheEingabe(s, 2027, z[0].woche).zuschlag_pct).toBe(20)
  })

  it('Hinweise mit Kontext: Kühe ≠ Herde, Gehalte lange gleich, Wuchshöhe ohne Messart', async () => {
    const { s } = await betrieb()
    const w = { kuehe: 18, milch_kg: 2100, milch_tage: 7, fett_pct: 4, eiweiss_pct: 3.4, flaeche_a: 800, weidetage: 7, abgeschlossen: true }
    const bis = ['2027-04-18', '2027-04-25', '2027-05-02', '2027-05-09', '2027-05-16', '2027-05-23', '2027-05-30']
    bis.forEach((b, i) => s.put('weide_wochen', { id: `w${i}`, bis: b, ...w }))
    s.put('usage_entries', { id: 'h1', parcel_id: 'p1', entry_date: '2027-05-28', usage_type: 'aufwuchshoehe', value_num: 8 })
    const letzte = s.get('weide_wochen', 'w6')!
    const codes = kontextHinweise(s, 2027, letzte, wocheRechnen(wocheEingabe(s, 2027, letzte))).map((h) => h.code)
    expect(codes).toEqual(expect.arrayContaining(['kuehe-herde', 'gehalte-alt', 'messart-fehlt']))
  })
})

describe('Daten', () => {
  it('neue Tabellen mit Vorgaben; ältere Bestände ohne die Tabellen laden', async () => {
    const alt = emptySnapshot() as unknown as Record<string, unknown>
    delete alt.futtermittel
    delete alt.weide_wochen
    delete alt.stallrationen
    alt.herden = [{ id: 'h', name: 'Kühe', kategorie: 'kuehe', anzahl: 10, sort_order: 0, aktiv: true, notes: null, updated_at: '', deleted_at: null }]
    const s = await Store.open(memoryPersist(alt as never))
    expect(s.rows('weide_wochen')).toEqual([])
    expect(s.get('herden', 'h')).toMatchObject({ lg_kg: null, bedarf_mj: null, stallanteil_pct: 0 })
    const w = s.put('weide_wochen', { id: 'w', bis: '2027-05-02' })
    expect(w).toMatchObject({ abgeschlossen: false, hinweise_ok: '[]', kaelbermilch_kg_tag: 0 })
    expect(s.snapshot().weide_wochen).toHaveLength(1)
  })
})

describe('andere Wiederkäuer (Etappe 10)', () => {
  it('Milchziegen: Ziegenmilch 2.97 + 0.047 · (Fett g/kg − 40), Erhaltung 0.268 · LG^0.75, kg Milch statt ECM', () => {
    const r = wocheRechnen(basis({ tierart: 'milchziegen', kuehe: 40, milch_kg: 840, milch_tage: 7, kaelbermilch_kg_tag: 0, hausmilch_kg_tag: 0, fett_pct: 3.5, eiweiss_pct: 3.1, lg_kuh: 60, zuschlag_pct: 30, ration: [] }))
    expect(r.energie_milch).toBeCloseTo(2.97 + 0.047 * (35 - 40), 6)
    expect(r.ecm_tag).toBeCloseTo(120, 6) // kg Milch, nicht umgerechnet
    expect(r.erhaltung_kuh).toBeCloseTo(0.268 * Math.pow(60, 0.75), 6)
    expect(r.bedarf).toBeCloseTo(40 * r.erhaltung_kuh * 1.3 + 120 * r.energie_milch!, 6)
    expect(r.hinweise.map((h) => h.code)).not.toContain('ecm-kuh')
  })

  it('Schafe ohne Milch: keine Milchfragen, Messgrösse MJ NEL je ha', () => {
    const r = wocheRechnen(basis({ tierart: 'schafe', kuehe: 50, milch_kg: null, fett_pct: null, eiweiss_pct: null, lg_kuh: 70, zuschlag_pct: 25, ration: [], flaeche_a: 500 }))
    expect(r.fehlend).toEqual([])
    const bedarf = 50 * 0.228 * Math.pow(70, 0.75) * 1.25
    expect(r.bedarf).toBeCloseTo(bedarf, 6)
    expect(r.weideanteil).toBe(1)
    expect(r.ecm_ha_tag_kuehe).toBeNull()
    expect(r.mj_ha_tag).toBeCloseTo(bedarf / 5, 6)
    expect(r.mj_ha_woche).toBeCloseTo((bedarf / 5) * 7, 6)
  })

  it('Mutterkühe: Erhaltung + 17.5 % + 31.5 MJ Milch für das Kalb (Tab. 8.1), Ration zieht ab', () => {
    const r = wocheRechnen(basis({ tierart: 'mutterkuehe', kuehe: 10, milch_kg: null, fett_pct: null, eiweiss_pct: null, zuschlag_pct: 17.5, ration: [{ name: 'Heu', gruppe: 'grund', kg_fs: 2, ts_pct: 88, nel_mj: 5.5 }] }))
    const je = 0.293 * Math.pow(650, 0.75) * 1.175 + 31.5
    expect(r.bedarf).toBeCloseTo(10 * je, 6)
    expect(r.weideanteil).toBeCloseTo(1 - (10 * 2 * 0.88 * 5.5) / (10 * je), 6)
  })

  it('Saison: Zuschlag und Lebendgewicht nach Tierart, Milchkühe weiter nach Tab. 7.9', async () => {
    const s = await memoryDb()
    saisonSchreiben(s, 2027, { tierart: 'milchziegen' })
    expect(saisonZuschlag(saisonLesen(s, 2027))).toBe(30)
    saisonSchreiben(s, 2027, { tierart: 'milchkuehe', system: 'umtrieb', distanz_m: 200, hoehe_m: 20 })
    expect(saisonZuschlag(saisonLesen(s, 2027))).toBe(20)
    expect(KENNWERTE.length).toBeGreaterThan(5)
  })
})

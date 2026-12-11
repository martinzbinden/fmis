// Graszuwachs und Futteraufnahme aus dem Herbometer – erfundener Betrieb.
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { saisonSchreiben } from './weideleistung'
import { HERBOMETER_VORGABE } from './weideleistung-kennwerte'
import {
  futteraufnahme,
  futterangebot,
  herbometerLesen,
  herbometerSchreiben,
  hoeheIn,
  hoeheSpeicherwerte,
  wocheBis,
  zuwachsIntervalle,
  zuwachsJeParzelle,
  zuwachsWochen,
} from './weideZuwachs'

const hoehe = (id: string, parcel_id: string, entry_date: string, klicks: number, bezug: 'vor' | 'nach' | null = null) => ({
  id, parcel_id, entry_date, usage_type: 'aufwuchshoehe' as const, klicks, value_num: klicks / 2, messart: 'herbometer' as const, hoehe_bezug: bezug,
})

async function betrieb() {
  const s = await memoryDb()
  s.put('parcels', { id: 'a', season_year: 2027, name: 'Matte', area_a: 100 })
  s.put('parcels', { id: 'b', season_year: 2027, name: 'Rain', area_a: 300 })
  saisonSchreiben(s, 2027, { aktiv: true, flaeche: ['a', 'b'], wochenende: 0 })
  // a: Mi 7. April 10 Klicks, Mi 14. April 15 Klicks, Mi 21. April 12 Klicks (Messfehler), Mi 28. April 20
  s.put('usage_entries', hoehe('h1', 'a', '2027-04-07', 10))
  s.put('usage_entries', hoehe('h2', 'a', '2027-04-14', 15))
  s.put('usage_entries', hoehe('h3', 'a', '2027-04-21', 12))
  s.put('usage_entries', hoehe('h4', 'a', '2027-04-28', 20))
  // b: 7. April 8, 14. April 11 (beweidet am 10.), 21. April 9 «nach», 28. April 13
  s.put('usage_entries', hoehe('k1', 'b', '2027-04-07', 8))
  s.put('usage_entries', hoehe('k2', 'b', '2027-04-14', 11))
  s.put('usage_entries', hoehe('k3', 'b', '2027-04-21', 9, 'nach'))
  s.put('usage_entries', hoehe('k4', 'b', '2027-04-28', 13))
  s.put('herden', { id: 'k', name: 'Kühe', kategorie: 'kuehe', anzahl: 20 })
  s.put('herden_aufenthalte', { id: 'x1', herde_id: 'k', ort: 'weide', parcel_id: 'b', von: '2027-04-10', bis: '2027-04-10' })
  s.put('herden_aufenthalte', { id: 'x2', herde_id: 'k', ort: 'weide', parcel_id: 'b', von: '2027-04-20', bis: '2027-04-21' })
  return s
}

describe('Herbometer-Einstellung', () => {
  it('Vorgabe wie im Excel: 120 kg TS je Klick und ha, Zielband 7–20 Klicks, 1 Klick = 0,5 cm', async () => {
    const s = await memoryDb()
    expect(herbometerLesen(s)).toEqual(HERBOMETER_VORGABE)
    expect(HERBOMETER_VORGABE).toMatchObject({ je: 'klick', dichte: 120, ziel_unten: 7, ziel_oben: 20, klick_cm: 0.5 })
  })

  it('Wechsel auf cm rechnet Dichte und Zielband um', async () => {
    const s = await memoryDb()
    const e = herbometerSchreiben(s, { je: 'cm' })
    expect(e).toMatchObject({ je: 'cm', dichte: 240, ziel_unten: 3.5, ziel_oben: 10 })
    expect(herbometerSchreiben(s, { je: 'klick' })).toMatchObject({ dichte: 120, ziel_unten: 7, ziel_oben: 20 })
  })

  it('Höhe in Klicks oder cm; Speichern in Klicks schreibt auch cm', async () => {
    const e = HERBOMETER_VORGABE
    expect(hoeheIn({ klicks: 12, value_num: 6 }, e)).toBe(12)
    expect(hoeheIn({ klicks: null, value_num: 6 }, e)).toBe(12)
    expect(hoeheIn({ klicks: 12, value_num: null }, { ...e, je: 'cm' })).toBe(6)
    expect(hoeheSpeicherwerte(12, e, true)).toEqual({ value_num: 6, klicks: 12 })
    expect(hoeheSpeicherwerte(6, e, false)).toEqual({ value_num: 6, klicks: null })
  })
})

describe('Graszuwachs', () => {
  it('Intervalle: Zuwachs = ΔKlicks × Dichte / Tage, nur ohne Beweidung und Schnitt', async () => {
    const s = await betrieb()
    const l = zuwachsIntervalle(s, 2027)
    const a = l.filter((i) => i.parcel_id === 'a')
    expect(a.map((i) => i.status)).toEqual(['ok', 'negativ', 'ok'])
    expect(a[0].kg_ts_ha_tag).toBeCloseTo((5 * 120) / 7, 6)
    expect(a[2].kg_ts_ha_tag).toBeCloseTo((8 * 120) / 7, 6)
    const b = l.filter((i) => i.parcel_id === 'b')
    // 7.→14. beweidet; 14.→21. (nach dem Beweiden gemessen, Beweidung am 20./21.) beweidet; 21. «nach» → 28. ok
    expect(b.map((i) => i.status)).toEqual(['beweidet', 'beweidet', 'ok'])
    expect(b[2].kg_ts_ha_tag).toBeCloseTo((4 * 120) / 7, 6)
  })

  it('Schnitt zwischen zwei Messungen: kein Zuwachs', async () => {
    const s = await betrieb()
    s.put('usage_entries', { id: 'c', parcel_id: 'a', entry_date: '2027-04-23', usage_type: 'silage' })
    expect(zuwachsIntervalle(s, 2027).filter((i) => i.parcel_id === 'a').map((i) => i.status)).toEqual(['ok', 'negativ', 'geschnitten'])
  })

  it('Lücke über 21 Tage zählt nicht', async () => {
    const s = await betrieb()
    s.put('usage_entries', hoehe('h5', 'a', '2027-06-01', 30))
    expect(zuwachsIntervalle(s, 2027).find((i) => i.bis === '2027-06-01')?.status).toBe('luecke')
  })

  it('je Woche (Sonntag) nach Fläche gemittelt', async () => {
    const s = await betrieb()
    expect(wocheBis('2027-04-14', 0)).toBe('2027-04-18')
    expect(wocheBis('2027-04-18', 0)).toBe('2027-04-18')
    const w = zuwachsWochen(s, 2027)
    expect(w.map((x) => x.bis)).toEqual(['2027-04-18', '2027-05-02'])
    expect(w[0].mittel).toBeCloseTo((5 * 120) / 7, 6) // nur a
    // a 8 Klicks (1 ha), b 4 Klicks (3 ha)
    expect(w[1].mittel).toBeCloseTo(((8 * 120) / 7 + (3 * 4 * 120) / 7) / 4, 6)
  })

  it('Futteraufnahme aus dem Zuwachs = Zuwachs × Weidefläche / Kühe (abgeschlossene Wochen)', async () => {
    const s = await betrieb()
    s.put('weide_wochen', { id: 'w1', bis: '2027-04-18', weidetage: 7, kuehe: 20, milch_kg: 3500, milch_tage: 7, fett_pct: 4, eiweiss_pct: 3.3, flaeche_a: 400, abgeschlossen: true })
    s.put('weide_wochen', { id: 'w2', bis: '2027-04-25', weidetage: 7, kuehe: 20, milch_kg: 3500, milch_tage: 7, fett_pct: 4, eiweiss_pct: 3.3, flaeche_a: 400, abgeschlossen: true })
    const f = futteraufnahme(s, 2027)
    expect(f.wochen[0].kg_ts_kuh_tag).toBeCloseTo(((5 * 120) / 7) * 4 / 20, 6)
    expect(f.wochen[1].kg_ts_kuh_tag).toBeNull() // kein Zuwachs in dieser Woche
    expect(f.saison).toBeCloseTo(f.wochen[0].kg_ts_kuh_tag!, 6)
  })

  it('Futterangebot am Stichtag: Weidekeil mit Zielband', async () => {
    const s = await betrieb()
    const a = futterangebot(s, 2027, '2027-04-28')
    expect(a.parzellen.map((p) => [p.name, p.hoehe, p.lage])).toEqual([
      ['Matte', 20, 'im'],
      ['Rain', 13, 'im'],
    ])
    expect(a.summe_kg_ts).toBeCloseTo((20 - 7) * 120 * 1 + (13 - 7) * 120 * 3, 6)
    expect(futterangebot(s, 2027, '2027-06-30').parzellen).toEqual([])
  })

  it('je Parzelle: Mittel nach Tagen und letzte Höhe', async () => {
    const s = await betrieb()
    const m = zuwachsJeParzelle(s, 2027)
    expect(m.get('a')).toMatchObject({ intervalle: 2, letzte_hoehe: 20, letzte_datum: '2027-04-28' })
    expect(m.get('a')!.mittel).toBeCloseTo((((5 + 8) * 120) / 7) / 2, 6)
    expect(m.get('b')!.intervalle).toBe(1)
  })
})

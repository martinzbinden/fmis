// Weidewoche abschliessen – erfundener Betrieb, keine Betriebsdaten.
import { describe, expect, it } from 'vitest'
import { herbometerSchreiben } from './weideZuwachs'
import { memoryDb } from '../test/helpers'
import { herdeAnlegen, umziehen } from './herden'
import { saisonAuswerten, saisonSchreiben } from './weideleistung'
import { beweideteParzellen, entwurfRechnen, faelligeWochen, kumuliertMit, letztesWochenende, wocheAbschliessen, wochenEntwurf, wuchshoeheSpeichern } from './weideWoche'

async function betrieb() {
  const s = await memoryDb()
  s.put('parcels', { id: 'p1', season_year: 2027, name: 'Hausweide', area_a: 400 })
  s.put('parcels', { id: 'p2', season_year: 2027, name: 'Rain', area_a: 400 })
  const k = herdeAnlegen(s, { name: 'Kühe', kategorie: 'kuehe', anzahl: 20 }, { ort: 'stall', auslauf: 'L' }, '2027-03-01')
  umziehen(s, [k], { ort: 'weide', parcel_id: 'p1' }, '2027-04-08') // Donnerstag
  umziehen(s, [k], { ort: 'weide', parcel_id: 'p2' }, '2027-04-20')
  saisonSchreiben(s, 2027, { aktiv: true, herden: [k], flaeche: ['p1', 'p2'], wochenende: 0, messart: 'herbometer' })
  return { s, k }
}
const fertig = { milch_kg: 2100, milch_tage: 7, fett_pct: 4.1, eiweiss_pct: 3.4 }

describe('Weidewoche', () => {
  it('letztes Wochenende vor heute (Sonntag; am Sonntag selbst die Woche davor)', () => {
    expect(letztesWochenende('2027-04-19', 0)).toBe('2027-04-18') // Montag
    expect(letztesWochenende('2027-04-18', 0)).toBe('2027-04-11') // Sonntag
    expect(letztesWochenende('2027-04-19', 5)).toBe('2027-04-16') // Woche endet Freitag
  })

  it('fällig: zuletzt vollendete Woche mit Weidetagen; verpasste darunter; nichts ohne Einrichtung', async () => {
    const { s } = await betrieb()
    expect(faelligeWochen(s, '2027-04-27')).toEqual({ jahr: 2027, aktuell: '2027-04-25', verpasst: ['2027-04-18', '2027-04-11'] })
    saisonSchreiben(s, 2027, { aktiv: false })
    expect(faelligeWochen(s, '2027-04-27')).toBeNull()
  })

  it('Entwurf: Weidetage, Kühe aus der Herde, Fläche; Vorwoche vorgetragen (Gehalte, Kälbermilch)', async () => {
    const { s } = await betrieb()
    const e1 = wochenEntwurf(s, 2027, '2027-04-11')
    expect(e1.neu).toBe(true)
    expect(e1.woche).toMatchObject({ weidetage: 4, kuehe: 20, milch_tage: 7, flaeche_a: 800, fett_pct: null })
    wocheAbschliessen(s, { ...e1.woche, ...fertig, kaelbermilch_kg_tag: 8 })
    const e2 = wochenEntwurf(s, 2027, '2027-04-18')
    expect(e2.woche).toMatchObject({ weidetage: 7, fett_pct: 4.1, eiweiss_pct: 3.4, kaelbermilch_kg_tag: 8, milch_kg: null })
    expect(e2.gehalteWochen).toBe(1)
    expect(faelligeWochen(s, '2027-04-19')).toEqual({ jahr: 2027, aktuell: '2027-04-18', verpasst: [] })
  })

  it('Rechnen mit Hinweisen; «stimmt so» blendet einen Hinweis aus', async () => {
    const { s } = await betrieb()
    const w = { ...wochenEntwurf(s, 2027, '2027-04-18').woche, ...fertig, kuehe: 18 }
    const r = entwurfRechnen(s, 2027, w)
    expect(r.ergebnis.weideanteil).toBe(1) // keine Ration
    expect(r.hinweise.map((h) => h.code)).toEqual(expect.arrayContaining(['ration-fehlt', 'kuehe-herde']))
    const ok = entwurfRechnen(s, 2027, { ...w, hinweise_ok: JSON.stringify(['kuehe-herde']) })
    expect(ok.hinweise.map((h) => h.code)).not.toContain('kuehe-herde')
    expect(ok.bestaetigt.map((h) => h.code)).toEqual(['kuehe-herde'])
  })

  it('Abschliessen, kumuliert mit Vorwochen, Rückgängig', async () => {
    const { s } = await betrieb()
    const w1 = { ...wochenEntwurf(s, 2027, '2027-04-11').woche, ...fertig }
    wocheAbschliessen(s, w1)
    const w2 = { ...wochenEntwurf(s, 2027, '2027-04-18').woche, ...fertig }
    const e2 = entwurfRechnen(s, 2027, w2).ergebnis
    const kum = kumuliertMit(s, 2027, w2, e2)!
    const rueck = wocheAbschliessen(s, w2)
    const z = saisonAuswerten(s, 2027)
    expect(z).toHaveLength(2)
    expect(z[1].kum_ecm_ha_kuehe).toBeCloseTo(kum, 6)
    rueck()
    expect(saisonAuswerten(s, 2027)).toHaveLength(1)
  })

  it('Wuchshöhe zur Woche: beweidete Parzellen, Messart der Saison', async () => {
    const { s } = await betrieb()
    expect(beweideteParzellen(s, 2027, '2027-04-25').map((p) => p.name).sort()).toEqual(['Hausweide', 'Rain'])
    const ids = wuchshoeheSpeichern(s, 2027, '2027-04-25', [{ parcel_id: 'p2', cm: 9 }, { parcel_id: 'p1', cm: 0 }])
    expect(ids).toHaveLength(1)
    // Herbometer mit der Vorgabe «Klicks» (seit 0.39): 9 Klicks = 4,5 cm
    expect(s.get('usage_entries', ids[0])).toMatchObject({ usage_type: 'aufwuchshoehe', klicks: 9, value_num: 4.5, messart: 'herbometer', entry_date: '2027-04-25' })
    herbometerSchreiben(s, { je: 'cm' })
    const [id] = wuchshoeheSpeichern(s, 2027, '2027-04-25', [{ parcel_id: 'p1', cm: 9 }])
    expect(s.get('usage_entries', id)).toMatchObject({ klicks: null, value_num: 9 })
  })
})

describe('Weidewoche ohne vollständiges Journal (direkt eingetragen, seit 0.37)', () => {
  async function ohneAufenthalte() {
    const s = await memoryDb()
    s.put('parcels', { id: 'p1', season_year: 2027, name: 'Hausweide', area_a: 400 })
    // keine Herde, keine Aufenthalte: Saison direkt, Weidebeginn Mittwoch 7.4.
    saisonSchreiben(s, 2027, { aktiv: true, direkt: true, herden: [], flaeche: ['p1'], wochenende: 0, weidebeginn: '2027-04-07', weideende: '2027-10-10' })
    return s
  }

  it('fällig ab Weidebeginn bis Weideende, ohne Herde', async () => {
    const s = await ohneAufenthalte()
    expect(faelligeWochen(s, '2027-04-20')).toEqual({ jahr: 2027, aktuell: '2027-04-18', verpasst: ['2027-04-11'] })
    expect(faelligeWochen(s, '2027-10-25')?.aktuell).toBeNull() // Woche nach dem Weideende
    saisonSchreiben(s, 2027, { direkt: false })
    expect(faelligeWochen(s, '2027-04-20')).toBeNull()
  })

  it('Entwurf fragt Weidetage und Fläche: Vorschlag aus Weidebeginn und Weidefläche; gespeicherte Weidetage bleiben', async () => {
    const s = await ohneAufenthalte()
    const e = wochenEntwurf(s, 2027, '2027-04-11')
    expect(e.direkt).toBe(true)
    expect(e.woche).toMatchObject({ weidetage: 5, flaeche_a: 400, kuehe: null }) // Mi–So
    const w = { ...e.woche, weidetage: 4, flaeche_a: 350, kuehe: 18, ...fertig }
    wocheAbschliessen(s, w)
    expect(wochenEntwurf(s, 2027, '2027-04-11').woche.weidetage).toBe(4)
    // Vorwoche vorgetragen: Fläche
    expect(wochenEntwurf(s, 2027, '2027-04-18').woche).toMatchObject({ weidetage: 7, flaeche_a: 350 })
    const z = saisonAuswerten(s, 2027)
    expect(z[0].ergebnis.flaeche_ha).toBe(3.5)
    expect(z[0].ergebnis.ecm_ha_woche_kuehe).toBeCloseTo(z[0].ergebnis.ecm_ha_tag_kuehe! * 4, 6)
  })

  it('Wochen mit Aufenthalten rechnen weiter aus dem Journal', async () => {
    const { s } = await betrieb()
    saisonSchreiben(s, 2027, { direkt: true, weidebeginn: '2027-04-08' })
    const e = wochenEntwurf(s, 2027, '2027-04-11')
    expect(e.direkt).toBe(false)
    expect(e.woche.weidetage).toBe(4)
  })
})

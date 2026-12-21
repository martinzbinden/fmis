// Leistung je Parzelle – erfundener Betrieb.
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { herdeAnlegen, umziehen } from './herden'
import { saisonAuswerten, saisonSchreiben } from './weideleistung'
import { NEL_SCHNITTGUT } from './weideleistung-kennwerte'
import { parzellenLeistung } from './weideParzellen'

async function betrieb() {
  const s = await memoryDb()
  s.put('parcels', { id: 'p1', season_year: 2027, name: 'Hausweide', area_a: 400 })
  s.put('parcels', { id: 'p2', season_year: 2027, name: 'Rain', area_a: 200 })
  const k = herdeAnlegen(s, { name: 'Kühe', kategorie: 'kuehe', anzahl: 20 }, { ort: 'weide', parcel_id: 'p1' }, '2027-04-05')
  umziehen(s, [k], { ort: 'weide', parcel_id: 'p2' }, '2027-04-08') // Mo–Mi p1, Do–So p2
  herdeAnlegen(s, { name: 'Rinder', kategorie: 'rinder', anzahl: 5 }, { ort: 'weide', parcel_id: 'p1' }, '2027-04-08')
  saisonSchreiben(s, 2027, { aktiv: true, herden: [k], flaeche: ['p1', 'p2'] })
  s.put('weide_wochen', { id: 'w', bis: '2027-04-11', weidetage: 7, kuehe: 20, milch_kg: 2100, milch_tage: 7, fett_pct: 4, eiweiss_pct: 3.4, flaeche_a: 600, abgeschlossen: true })
  s.put('usage_entries', { id: 'u', parcel_id: 'p2', entry_date: '2027-06-01', usage_type: 'silage', yield_amount: 20, yield_unit: 'dt_ts' })
  s.put('usage_entries', { id: 'v', parcel_id: 'p1', entry_date: '2027-06-02', usage_type: 'duerrfutter_bel', yield_amount: 12, yield_unit: 'rb' })
  return s
}

describe('Leistung je Parzelle', () => {
  it('verteilt die Weideenergie der Woche nach Kuh- und Tiertagen; Summe bleibt gleich', async () => {
    const s = await betrieb()
    const { zeilen, ohne_parzelle_mj } = parzellenLeistung(s, 2027)
    const e = saisonAuswerten(s, 2027)[0].ergebnis
    const total = (e.weide_mj_kuehe! + e.uebrige.reduce((a, u) => a + u.mj, 0)) * 7
    expect(zeilen.reduce((a, z) => a + z.weide_mj, 0)).toBeCloseTo(total, 6)
    expect(ohne_parzelle_mj).toBe(0)
    const p1 = zeilen.find((z) => z.parcel_id === 'p1')!
    const p2 = zeilen.find((z) => z.parcel_id === 'p2')!
    expect(p1.kuhtage).toBe(60) // 3 Tage × 20
    expect(p2.kuhtage).toBe(80) // 4 Tage × 20
    expect(p1.tiertage_uebrige).toBe(20) // Rinder 4 Tage × 5
    expect(p1.weide_mj).toBeCloseTo((e.weide_mj_kuehe! * 7 * 3) / 7 + e.uebrige[0].mj * 7, 6)
  })

  it('Schnitte: Anzahl, Erträge je Einheit, Energie nur aus dt TS', async () => {
    const s = await betrieb()
    const { zeilen } = parzellenLeistung(s, 2027)
    const p2 = zeilen.find((z) => z.parcel_id === 'p2')!
    const p1 = zeilen.find((z) => z.parcel_id === 'p1')!
    expect(p2).toMatchObject({ schnitte: 1, ertraege: [{ einheit: 'dt_ts', menge: 20 }] })
    expect(p2.schnitt_mj).toBeCloseTo(20 * 100 * NEL_SCHNITTGUT, 6)
    expect(p1).toMatchObject({ schnitte: 1, ertraege: [{ einheit: 'rb', menge: 12 }], schnitt_mj: 0 })
  })

  it('Wochen ohne Aufenthalte (Import) zählen als «ohne Parzelle»', async () => {
    const s = await betrieb()
    s.put('weide_wochen', { id: 'x', bis: '2027-08-01', weidetage: 7, kuehe: 20, milch_kg: 2100, milch_tage: 7, fett_pct: 4, eiweiss_pct: 3.4, flaeche_a: 600, abgeschlossen: true })
    for (const a of s.rows('herden_aufenthalte')) s.put('herden_aufenthalte', { id: a.id, bis: '2027-06-30' })
    expect(parzellenLeistung(s, 2027).ohne_parzelle_mj).toBeGreaterThan(0)
  })
})

// ---------- Übersicht je Parzelle (seit 0.37) ----------
import { parzellenNutzung, parzellenUebersicht, weideParzelleSpeichern, type NutzungEingabe } from './weideParzellen'
import { parzellenCsv, saisonKennzahlen } from './weideAuswertung'

const P = { id: 'p', name: 'Mähweide', area_a: 250 }
const eingabe = (teil: Partial<NutzungEingabe>): NutzungEingabe => ({ jahr: 2027, parzellen: [P], aufenthalte: [], schnitte: [], eingetragen: [], ...teil })

describe('Übersicht je Parzelle (rein)', () => {
  it('ha, Weidebeginn, Weideende und Weidetage aus den Aufenthalten; kein Schnitt → keine Mähweide', () => {
    const [z] = parzellenNutzung(eingabe({ aufenthalte: [{ parcel_id: 'p', von: '2027-04-10', bis: '2027-04-20' }, { parcel_id: 'p', von: '2027-09-01', bis: '2027-09-05' }] }))
    expect(z).toMatchObject({ ha: 2.5, weidebeginn: '2027-04-10', weideende: '2027-09-05', weidetage: 16, schnitte: [], maehweide: false, weidebeginn_quelle: 'journal', jahreswechsel: false })
  })

  it('mehrere Schnitte: letzte Beweidung nach dem vorigen Schnitt, Tage davor; Erträge am selben Tag zusammen', () => {
    const [z] = parzellenNutzung(
      eingabe({
        aufenthalte: [
          { parcel_id: 'p', von: '2027-04-01', bis: '2027-04-12' },
          { parcel_id: 'p', von: '2027-07-01', bis: '2027-07-04' },
        ],
        schnitte: [
          { parcel_id: 'p', datum: '2027-05-20', menge: 8, einheit: 'rb' },
          { parcel_id: 'p', datum: '2027-05-20', menge: 2, einheit: 'rb' },
          { parcel_id: 'p', datum: '2027-06-25', menge: 6, einheit: 'rb' },
          { parcel_id: 'p', datum: '2027-08-15', menge: null, einheit: null },
        ],
      }),
    )
    expect(z.maehweide).toBe(true)
    expect(z.schnitte.map((x) => [x.datum, x.letzte_weide, x.tage_seit_weide])).toEqual([
      ['2027-05-20', '2027-04-12', 38],
      ['2027-06-25', null, null], // zwischen den Schnitten keine Weide
      ['2027-08-15', '2027-07-04', 42],
    ])
    expect(z.schnitte[0].ertraege).toEqual([{ einheit: 'rb', menge: 10 }])
    expect(z.schnitte[1].letzte_weide_quelle).toBeNull()
  })

  it('Schnitt ohne vorherige Weide (Weide erst danach)', () => {
    const [z] = parzellenNutzung(eingabe({ aufenthalte: [{ parcel_id: 'p', von: '2027-06-10', bis: '2027-06-15' }], schnitte: [{ parcel_id: 'p', datum: '2027-05-25', menge: 5, einheit: 'rb' }] }))
    expect(z.schnitte[0]).toMatchObject({ letzte_weide: null, tage_seit_weide: null })
    expect(z).toMatchObject({ weidebeginn: '2027-06-10', maehweide: true })
  })

  it('Weide über den Jahreswechsel: auf die Saison gekürzt und markiert; offener Aufenthalt «läuft»', () => {
    const [ende] = parzellenNutzung(eingabe({ aufenthalte: [{ parcel_id: 'p', von: '2027-12-20', bis: '2028-01-10' }] }))
    expect(ende).toMatchObject({ weidebeginn: '2027-12-20', weideende: '2027-12-31', weidetage: 12, jahreswechsel: true })
    const [anfang] = parzellenNutzung(eingabe({ aufenthalte: [{ parcel_id: 'p', von: '2026-12-15', bis: '2027-01-05' }] }))
    expect(anfang).toMatchObject({ weidebeginn: '2027-01-01', weideende: '2027-01-05', weidetage: 5, jahreswechsel: true })
    const [offen] = parzellenNutzung(eingabe({ aufenthalte: [{ parcel_id: 'p', von: '2027-10-01', bis: null }], heute: '2027-10-10' }))
    expect(offen).toMatchObject({ weidebeginn: '2027-10-01', weideende: null, weide_laeuft: true, weidetage: 10 })
  })

  it('eingetragen geht vor abgeleitet, jedes Feld für sich; leere Felder kommen aus dem Journal', () => {
    const auf = [{ parcel_id: 'p', von: '2027-04-01', bis: '2027-04-12' }]
    const sch = [{ parcel_id: 'p', datum: '2027-05-20', menge: 8, einheit: 'rb' as const }]
    const [nurBeginn] = parzellenNutzung(eingabe({ aufenthalte: auf, schnitte: sch, eingetragen: [{ id: 'e', parcel_id: 'p', weidebeginn: '2027-03-28', weideende: null, schnitte: null }] }))
    expect(nurBeginn).toMatchObject({ weidebeginn: '2027-03-28', weidebeginn_quelle: 'eingetragen', weideende: '2027-04-12', weideende_quelle: 'journal', schnitte_quelle: 'journal', eingetragen_id: 'e' })
    // Schnitte eingetragen: ersetzen die aus dem Journal; letzte Beweidung eingetragen oder abgeleitet
    const eigene = JSON.stringify([
      { datum: '2027-06-01', menge: 12, einheit: 'rb', letzte_weide: null },
      { datum: '2027-05-15', menge: null, einheit: null, letzte_weide: '2027-04-30' },
    ])
    const [schn] = parzellenNutzung(eingabe({ aufenthalte: auf, schnitte: sch, eingetragen: [{ id: 'e', parcel_id: 'p', weidebeginn: null, weideende: '2027-10-20', schnitte: eigene }] }))
    expect(schn.schnitte_quelle).toBe('eingetragen')
    expect(schn.weideende).toBe('2027-10-20')
    expect(schn.schnitte.map((x) => [x.datum, x.letzte_weide, x.letzte_weide_quelle])).toEqual([
      ['2027-05-15', '2027-04-30', 'eingetragen'],
      ['2027-06-01', null, null], // nach dem Schnitt vom 15.5. keine Weide
    ])
    expect(schn.schnitte[1].ertraege).toEqual([{ einheit: 'rb', menge: 12 }])
    // ohne Journal: nur eingetragene Werte
    const [ohne] = parzellenNutzung(eingabe({ eingetragen: [{ id: 'e', parcel_id: 'p', weidebeginn: '2027-04-05', weideende: '2027-10-01', schnitte: JSON.stringify([{ datum: '2027-06-10', menge: null, einheit: null, letzte_weide: '2027-05-01' }]) }] }))
    expect(ohne).toMatchObject({ weidebeginn: '2027-04-05', weideende: '2027-10-01', weidetage: 0, maehweide: true })
    // leere Liste eingetragen = «kein Schnitt», auch wenn das Journal einen kennt
    const [keiner] = parzellenNutzung(eingabe({ aufenthalte: auf, schnitte: sch, eingetragen: [{ id: 'e', parcel_id: 'p', weidebeginn: null, weideende: null, schnitte: '[]' }] }))
    expect(keiner).toMatchObject({ schnitte: [], maehweide: false, schnitte_quelle: 'eingetragen' })
  })
})

describe('Übersicht je Parzelle (Store)', () => {
  it('Parzellen der Weidefläche, beweidete und eingetragene; Zurücksetzen löscht die Angaben', async () => {
    const s = await betrieb()
    s.put('parcels', { id: 'p3', season_year: 2027, name: 'Bünte', area_a: 100 })
    s.put('parcels', { id: 'alt', season_year: 2026, name: 'Hausweide', area_a: 400 })
    let l = parzellenUebersicht(s, 2027)
    expect(l.map((z) => z.parcel_id).sort()).toEqual(['p1', 'p2'])
    const p2 = l.find((z) => z.parcel_id === 'p2')!
    expect(p2).toMatchObject({ weidebeginn: '2027-04-08', maehweide: true, weide_laeuft: true })
    expect(p2.schnitte[0]).toMatchObject({ datum: '2027-06-01', ertraege: [{ einheit: 'dt_ts', menge: 20 }] })
    weideParzelleSpeichern(s, 2027, 'p3', { weidebeginn: '2027-05-01', weideende: '2027-05-20', schnitte: null })
    l = parzellenUebersicht(s, 2027)
    expect(l.find((z) => z.parcel_id === 'p3')).toMatchObject({ weidebeginn: '2027-05-01', weidebeginn_quelle: 'eingetragen', weideende: '2027-05-20' })
    // zurücksetzen: alles leer → Zeile weg
    weideParzelleSpeichern(s, 2027, 'p3', { weidebeginn: null, weideende: null, schnitte: null })
    expect(s.rows('weide_parzellen')).toHaveLength(0)
    expect(parzellenUebersicht(s, 2027).some((z) => z.parcel_id === 'p3')).toBe(false)
  })

  it('Weideende der Saison in den Kennzahlen und CSV mit Herkunft', async () => {
    const s = await betrieb()
    for (const a of s.rows('herden_aufenthalte')) if (a.bis == null) s.put('herden_aufenthalte', { id: a.id, bis: '2027-10-12' })
    const k = saisonKennzahlen(s, 2027, saisonAuswerten(s, 2027))
    expect(k).toMatchObject({ weidebeginn: '2027-04-05', weideende: '2027-10-12', weide_laeuft: false })
    saisonSchreiben(s, 2027, { weideende: '2027-10-20' })
    expect(saisonKennzahlen(s, 2027, saisonAuswerten(s, 2027)).weideende).toBe('2027-10-20')
    weideParzelleSpeichern(s, 2027, 'p1', { weidebeginn: '2027-04-01', weideende: null, schnitte: null })
    const csv = parzellenCsv(s, 2027).trim().split('\r\n')
    expect(csv[0]).toMatch(/^Parzelle;ha;Mähweide;Weidebeginn;Weidebeginn Herkunft;Weideende;Weideende Herkunft;Weidetage;Schnitte Herkunft;Schnitt 1 Datum;Schnitt 1 Ertrag;Schnitt 1 letzte Beweidung/)
    const p1 = csv.find((z) => z.startsWith('Hausweide;'))!.split(';')
    expect(p1.slice(0, 7)).toEqual(['Hausweide', '4,00', 'ja', '2027-04-01', 'eingetragen', '2027-10-12', 'Journal'])
    expect(p1[9]).toBe('2027-06-02') // Schnitt
    expect(p1[10]).toBe('12 Rundballen')
    expect(p1[11]).toBe('2027-06-01') // letzte Beweidung vor dem Schnitt: die Rinder (alle Herden zählen)
    expect(csv[csv.length - 1]).toMatch(/^Saison \(Weidegruppe\);6,00;;2027-04-05;Journal;2027-10-20;eingetragen/)
  })
})

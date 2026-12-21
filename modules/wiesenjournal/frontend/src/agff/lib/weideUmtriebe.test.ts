// Besatz- und Ruhedauer je Parzelle und Umtrieb – erfundener Betrieb.
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { besatzMaxSchreiben, umtriebeAusTagen, umtriebeCsv, umtriebeJahr, umtriebeSpeichern } from './weideUmtriebe'
import { weideParzelleSpeichern } from './weideParzellen'

async function betrieb() {
  const s = await memoryDb()
  s.put('parcels', { id: 'a', season_year: 2027, name: 'Matte', area_a: 100, sort_order: 1 })
  s.put('parcels', { id: 'b', season_year: 2027, name: 'Rain', area_a: 200, sort_order: 2 })
  s.put('herden', { id: 'k', name: 'Kühe', kategorie: 'kuehe', anzahl: 20 })
  s.put('herden', { id: 'r', name: 'Rinder', kategorie: 'rinder', anzahl: 5 })
  // Matte: 1.–2. Mai, 25.–29. Mai (5 Tage), Rinder 30. Mai (schliesst an), 20. Juni (Nutzung «Weide»)
  s.put('herden_aufenthalte', { id: 'x1', herde_id: 'k', ort: 'weide', parcel_id: 'a', von: '2027-05-01', bis: '2027-05-02' })
  s.put('herden_aufenthalte', { id: 'x2', herde_id: 'k', ort: 'weide', parcel_id: 'a', von: '2027-05-25', bis: '2027-05-29' })
  s.put('herden_aufenthalte', { id: 'x3', herde_id: 'r', ort: 'weide', parcel_id: 'a', von: '2027-05-30', bis: '2027-05-30' })
  s.put('usage_entries', { id: 'w', parcel_id: 'a', entry_date: '2027-06-20', usage_type: 'weide' })
  s.put('usage_entries', { id: 'c', parcel_id: 'a', entry_date: '2027-06-10', usage_type: 'silage' })
  // Rain: 3.–5. Mai
  s.put('herden_aufenthalte', { id: 'y1', herde_id: 'k', ort: 'weide', parcel_id: 'b', von: '2027-05-03', bis: '2027-05-05' })
  return s
}

describe('Umtriebe', () => {
  it('Tage am Stück = ein Umtrieb; Ruhedauer = Tage ohne Weide dazwischen', () => {
    const u = umtriebeAusTagen(['2027-05-02', '2027-05-01', '2027-05-10', '2027-05-11', '2027-05-12', '2027-05-13'], ['2027-05-05'])
    expect(u.map((x) => [x.von, x.bis, x.tage, x.ruhe, x.zu_lang])).toEqual([
      ['2027-05-01', '2027-05-02', 2, null, false],
      ['2027-05-10', '2027-05-13', 4, 7, true],
    ])
    expect(u[1].schnitte).toEqual(['2027-05-05'])
  })

  it('aus Herden-Aufenthalten aller Herden und Nutzungen «Weide», mit Schnitt in der Ruhezeit', async () => {
    const s = await betrieb()
    const [a, b] = umtriebeJahr(s, 2027)
    expect(a.name).toBe('Matte')
    expect(a.umtriebe.map((u) => [u.von, u.bis, u.tage, u.ruhe])).toEqual([
      ['2027-05-01', '2027-05-02', 2, null],
      ['2027-05-25', '2027-05-30', 6, 22],
      ['2027-06-20', '2027-06-20', 1, 20],
    ])
    expect(a.umtriebe[1].zu_lang).toBe(true)
    expect(a.umtriebe[2].schnitte).toEqual(['2027-06-10'])
    expect(a.besatz_mittel).toBeCloseTo(3, 6)
    expect(a.ruhe_mittel).toBe(21)
    expect(b.umtriebe).toHaveLength(1)
  })

  it('Vorgabe der Besatzdauer einstellbar', async () => {
    const s = await betrieb()
    besatzMaxSchreiben(s, 6)
    expect(umtriebeJahr(s, 2027)[0].umtriebe.some((u) => u.zu_lang)).toBe(false)
  })

  it('eingetragene Umtriebe gehen vor; zurücksetzen nimmt wieder das Journal', async () => {
    const s = await betrieb()
    weideParzelleSpeichern(s, 2027, 'b', { weidebeginn: '2027-04-20', weideende: null, schnitte: null })
    umtriebeSpeichern(s, 2027, 'b', [{ von: '2027-06-01', bis: '2027-06-02' }, { von: '2027-04-20', bis: '2027-04-22' }])
    const b = umtriebeJahr(s, 2027).find((p) => p.parcel_id === 'b')!
    expect(b.quelle).toBe('eingetragen')
    expect(b.umtriebe.map((u) => [u.von, u.tage, u.ruhe])).toEqual([['2027-04-20', 3, null], ['2027-06-01', 2, 39]])
    // der eingetragene Weidebeginn bleibt
    expect(s.rows('weide_parzellen').find((w) => w.parcel_id === 'b')?.weidebeginn).toBe('2027-04-20')
    umtriebeSpeichern(s, 2027, 'b', null)
    expect(umtriebeJahr(s, 2027).find((p) => p.parcel_id === 'b')!.quelle).toBe('journal')
    // ohne andere Angaben verschwindet die Zeile, wenn auch die Umtriebe zurückgesetzt sind
    umtriebeSpeichern(s, 2027, 'a', [{ von: '2027-05-01', bis: '2027-05-01' }])
    umtriebeSpeichern(s, 2027, 'a', null)
    expect(s.rows('weide_parzellen').filter((w) => w.parcel_id === 'a')).toHaveLength(0)
  })

  it('Weidebeginn löschen behält die Zeile, wenn Umtriebe eingetragen sind', async () => {
    const s = await betrieb()
    umtriebeSpeichern(s, 2027, 'b', [{ von: '2027-06-01', bis: '2027-06-02' }])
    weideParzelleSpeichern(s, 2027, 'b', { weidebeginn: null, weideende: null, schnitte: null })
    expect(umtriebeJahr(s, 2027).find((p) => p.parcel_id === 'b')!.quelle).toBe('eingetragen')
  })

  it('CSV: eine Zeile je Umtrieb mit Hinweis', async () => {
    const s = await betrieb()
    const z = umtriebeCsv(s, 2027).trim().split('\r\n')
    expect(z).toHaveLength(1 + 3 + 1)
    expect(z[2]).toBe('Matte;2;2027-05-25;2027-05-30;6;22;;länger als 3 Tage;Journal')
  })
})

import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { herdeAnlegen, umziehen } from './herden'
import { flaecheVorschlagen, futterAusFutterwert, futterAusKatalog, futterwertLesen, gleicheRation, nelAusEtikett, parzellenFuerAuswahl, postenLesen, rationSpeichern, zahl } from './weideEinrichten'
import { rationAm, saisonLesen, saisonSchreiben } from './weideleistung'

describe('Weideleistung einrichten', () => {
  it('Zahlen mit Komma, Apostroph, leer', () => {
    expect(zahl('5,5')).toBe(5.5)
    expect(zahl("1'200")).toBe(1200)
    expect(zahl('')).toBeNull()
    expect(zahl('abc')).toBeNull()
  })

  it('Weidefläche: Parzellen der Kuhherde in der Saison, sonst gleichnamige Kuhweiden des Vorjahrs', async () => {
    const s = await memoryDb()
    s.put('parcels', { id: 'a26', season_year: 2026, name: 'Hausweide', area_a: 300 })
    s.put('parcels', { id: 'b26', season_year: 2026, name: 'Rain', area_a: 200 })
    s.put('parcels', { id: 'a27', season_year: 2027, name: 'Hausweide', area_a: 300 })
    s.put('parcels', { id: 'b27', season_year: 2027, name: 'Rain', area_a: 200 })
    s.put('parcels', { id: 'c27', season_year: 2027, name: 'Acker', area_a: 100, category: 'acker' })
    const h = herdeAnlegen(s, { name: 'Kühe', kategorie: 'kuehe', anzahl: 18 }, { ort: 'weide', parcel_id: 'a26' }, '2026-04-10')
    umziehen(s, [h], { ort: 'stall', auslauf: 'L' }, '2026-11-01')
    expect(flaecheVorschlagen(s, 2027, [h])).toEqual(['a27'])
    umziehen(s, [h], { ort: 'weide', parcel_id: 'b27' }, '2027-04-05')
    expect(flaecheVorschlagen(s, 2027, [h])).toEqual(['b27'])
    expect(parzellenFuerAuswahl(s, 2027, ['b27']).map((p) => p.id)).toEqual(['b27', 'a27', 'c27'])
  })

  it('Futtermittel aus der Grundliste: einmal übernommen, mit Quelle und «zu prüfen»', async () => {
    const s = await memoryDb()
    const a = futterAusKatalog(s, 'heu1-3')
    expect(futterAusKatalog(s, 'heu1-3')).toBe(a)
    expect(s.get('futtermittel', a)).toMatchObject({ quelle: 'agroscope', nel_mj: 5.9, ts_pct: 88 })
    const g = futterAusKatalog(s, 'gerste')
    expect(s.get('futtermittel', g)).toMatchObject({ quelle: 'richtwert' })
    expect(s.get('futtermittel', g)!.notes).toMatch(/^zu prüfen/)
  })

  it('Etikett (MJ NEL je kg Futter) → je kg TS', () => {
    expect(nelAusEtikett(6.7, 88)).toBeCloseTo(7.61, 2)
  })

  it('Ration ab Datum: gleiches Datum ersetzt, späteres kommt dazu; leere Posten fallen weg', async () => {
    const s = await memoryDb()
    saisonSchreiben(s, 2027, { herden: ['h'] })
    rationSpeichern(s, '2027-01-01', [{ futtermittel_id: 'f1', kg_fs: 3 }, { futtermittel_id: 'f2', kg_fs: 0 }])
    rationSpeichern(s, '2027-01-01', [{ futtermittel_id: 'f1', kg_fs: 2 }])
    rationSpeichern(s, '2027-06-01', [{ futtermittel_id: 'f1', kg_fs: 1 }])
    expect(s.rows('stallrationen')).toHaveLength(2)
    const z = saisonLesen(s, 2027)
    expect(postenLesen(rationAm(s, z, '2027-05-31'))).toEqual([{ futtermittel_id: 'f1', kg_fs: 2 }])
    expect(postenLesen(rationAm(s, z, '2027-06-01'))).toEqual([{ futtermittel_id: 'f1', kg_fs: 1 }])
    expect(gleicheRation([{ futtermittel_id: 'a', kg_fs: 1 }, { futtermittel_id: 'b', kg_fs: 2 }], [{ futtermittel_id: 'b', kg_fs: 2 }, { futtermittel_id: 'a', kg_fs: 1 }])).toBe(true)
  })

  it('Futterwert-App: Werte aus der Adresse, Unplausibles fällt weg, gleiche Probe ersetzt', async () => {
    const q = new URLSearchParams('name=Grassilage%20%E2%80%93%20P-17&gruppe=grund&nel=5.95&rp=166&apde=80&ts=35&probe=P-17&quelle=futterwert')
    const f = futterwertLesen(q)!
    expect(f).toEqual({ name: 'Grassilage – P-17', gruppe: 'grund', ts_pct: 35, nel_mj: 5.95, rp_g: 166, apde_g: 80, probe: 'P-17' })
    expect(futterwertLesen(new URLSearchParams('nel=99'))).toBeNull()
    expect(futterwertLesen(new URLSearchParams('nel=6&ts=500&gruppe=x'))).toMatchObject({ ts_pct: null, gruppe: 'grund', name: 'Futter aus der Futterwert-App' })
    const s = await memoryDb()
    const a = futterAusFutterwert(s, f)
    expect(a.ersetzt).toBe(false)
    expect(s.get('futtermittel', a.id)).toMatchObject({ quelle: 'futterwert', quelle_ref: 'Probe P-17 (agff-app-futterwert)', nel_mj: 5.95, apde_g: 80 })
    const b = futterAusFutterwert(s, { ...f, nel_mj: 6.05 })
    expect(b).toEqual({ id: a.id, ersetzt: true })
    expect(s.rows('futtermittel')).toHaveLength(1)
  })
})

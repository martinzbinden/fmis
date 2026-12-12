// Bundesliste Heulüfter (FAT 607): Lesen mit kleinem Fixture, Suche, Kennzahlen; die echte Datei nur auf Form geprüft.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { luefterFinden, luefterKennzahlen, luefterListeLesen, luefterLuftmenge, luefterName, luefterSchluessel, luefterSuchen } from './heuluefter'

const KOPF = 'Hersteller;Modell_Nr;Typ;Handelsname;Nenndrehzahl_rpm;Motor_Nennleistung_kW;Max_Druck_mbar;Vol_2mbar;Pwr_2mbar;Vol_3mbar;Pwr_3mbar;Vol_4mbar;Pwr_4mbar;Vol_5mbar;Pwr_5mbar;Vol_6mbar;Pwr_6mbar;Vol_7mbar;Pwr_7mbar;Vol_8mbar;Pwr_8mbar'
const FIXTURE = [
  KOPF,
  'Lanker/Aebi;1067;RD;BL 19;755;7.5;8.3;14.6;8;13.7;8.6;12.5;8.8;11.3;9;9.8;8.9;8.1;8.5;5.6;7.2',
  'Barth/Ventomat;1633;RE;R-1;1420;3;10.4;4.2;2.6;;;3.7;3;3.5;3.2;;;;;;',
  'Muster AG;;RD;Äolus;;;;;;;;;;;;;;;;;',
  '',
  'zu;kurz',
].join('\r\n')

describe('Lüfterliste lesen', () => {
  const l = luefterListeLesen(FIXTURE)
  it('liest Zeilen, überspringt Kopf, leere und kurze Zeilen', () => {
    expect(l).toHaveLength(3)
    expect(l[0]).toMatchObject({ hersteller: 'Lanker/Aebi', modell: '1067', typ: 'RD', handelsname: 'BL 19', rpm: 755, kw: 7.5, pmax: 8.3 })
    expect(l[0].punkte).toHaveLength(7)
    expect(l[0].punkte[1]).toEqual({ p: 3, q: 13.7, kw: 8.6 })
    expect(l[2]).toMatchObject({ hersteller: 'Muster AG', modell: '', kw: null, punkte: [] })
  })
  it('Lücken in der Kennlinie fallen weg', () => {
    expect(l[1].punkte.map((p) => p.p)).toEqual([2, 4, 5])
  })
  it('Schlüssel, Name, Suche nach Wort in Hersteller, Modell, Handelsname (ohne Umlaute und Grossschreibung)', () => {
    expect(luefterSchluessel(l[0])).toBe('Lanker/Aebi~1067')
    expect(luefterName(l[0])).toBe('Lanker/Aebi BL 19 (Nr. 1067)')
    expect(luefterFinden(l, 'Lanker/Aebi', '1067')).toBe(l[0])
    expect(luefterFinden(l, 'Lanker/Aebi', '9999')).toBeNull()
    expect(luefterSuchen(l, 'lanker bl19')).toEqual([])
    expect(luefterSuchen(l, 'lanker bl 19')).toEqual([l[0]])
    expect(luefterSuchen(l, 'aolus')).toEqual([l[2]])
    expect(luefterSuchen(l, '1633')).toEqual([l[1]])
    expect(luefterSuchen(l, '   ')).toEqual([])
    expect(luefterSuchen(l, 'a', 2)).toHaveLength(2)
  })
  it('Luftmenge bei 3 mbar, sonst nächstliegender Druck; Kennzahlen', () => {
    expect(luefterLuftmenge(l[0])).toEqual({ p: 3, q: 13.7 })
    expect(luefterLuftmenge(l[1])).toEqual({ p: 2, q: 4.2 }) // 3 mbar fehlt: 2 und 4 gleich nah, der kleinere gilt
    expect(luefterLuftmenge(l[2])).toBeNull()
    expect(luefterKennzahlen(l[0])).toBe('7,5 kW · 13,7 m³/s bei 3 mbar')
    expect(luefterKennzahlen(l[2])).toBe('')
  })
})

describe('Die mitgelieferte Liste', () => {
  const l = luefterListeLesen(readFileSync(new URL('../daten/heuluefter-fat-607.csv', import.meta.url), 'utf8'))
  it('hat 199 Lüfter mit eindeutigem Schlüssel und Kennlinie', () => {
    expect(l).toHaveLength(199)
    expect(new Set(l.map(luefterSchluessel)).size).toBe(199)
    expect(l.every((x) => x.punkte.length > 0 && !/[~;]/.test(luefterSchluessel(x).replace('~', '')))).toBe(true)
    expect(luefterFinden(l, 'Lanker/Aebi', '1067')).toMatchObject({ handelsname: 'BL 19', kw: 7.5 })
  })
})

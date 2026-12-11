// «Qualität schätzen»: Links nach Pratum und Futter-App, Rückweg, Übernahme – erfundener Betrieb.
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { ERNTE_LEER } from './ernte'
import {
  aufwuchsFuer, bestandAusBotanik, qualitaetAdressen, qualitaetLink, qualitaetParameter, qualitaetRef, qualitaetRefLesen, qualitaetRueckwegLesen, vorgabeAbgewaehlt,
  schnittAnlegen, uebernahmePosten, uebernahmeSchreiben, werteRef,
} from './qualitaet'

const adr = qualitaetAdressen({ hostname: 'dev-app.graswachstum.ch', origin: 'https://dev-app.graswachstum.ch' })
const wert = { nel_mj: 5.9, apde_g: 88, apdn_g: 92, rp_g: 150, rf_g: 230, ts_pct: 86, stadium: null, botanik: null, bodentrocknung: null }

describe('Adressen und Links', () => {
  it('relativ zur Herkunft, lokal feste Adressen', () => {
    expect(adr).toEqual({ pratum: 'https://dev-app.graswachstum.ch/pratum/', futter: 'https://dev-app.graswachstum.ch/futter/' })
    expect(qualitaetAdressen({ hostname: 'localhost', origin: 'http://localhost:8830' })).toEqual({ pratum: 'http://localhost:8840/pratum/', futter: 'https://dev-app.graswachstum.ch/futter/' })
    expect(qualitaetAdressen({ hostname: '127.0.0.1', origin: 'http://127.0.0.1:8830' }).pratum).toBe('http://localhost:8840/pratum/')
  })

  it('Parameter nach Schnittstelle A', () => {
    const p = qualitaetParameter({ bez: 'Acker Ost', datum: '2027-06-01', usage_type: 'duerrfutter_bel', aufwuchs: 'f', stadium: 3, botanik: ' ar ', ref: 's-abc_1-2' })
    expect(p).toBe('v=1&bez=Acker%20Ost&datum=2027-06-01&fa=heu&aufwuchs=f&stadium=3&bestand=AR&ref=s-abc_1-2')
    expect(qualitaetLink('futter', { bez: 'X', datum: '2027-06-01' }, adr)).toBe('https://dev-app.graswachstum.ch/futter/#/aus-journal?v=1&bez=X&datum=2027-06-01')
    expect(qualitaetLink('pratum', { bez: 'X', datum: '2027-06-01' }, adr).startsWith('https://dev-app.graswachstum.ch/pratum/#/aus-journal?v=1')).toBe(true)
  })

  it('Futterart aus der Nutzung, Ungültiges fällt weg', () => {
    const fa = (u: string) => new URLSearchParams(qualitaetParameter({ bez: 'X', datum: '2027-06-01', usage_type: u })).get('fa')
    expect([fa('eingrasen'), fa('silage'), fa('duerrfutter_bel'), fa('duerrfutter_unbel'), fa('weide')]).toEqual(['gruen', 'silage', 'heu', 'bodenheu', null])
    const p = new URLSearchParams(qualitaetParameter({ bez: 'x'.repeat(80), datum: 'kaputt', stadium: 9, botanik: 'ER', ref: 's-ä/ö' }))
    expect(p.get('bez')).toHaveLength(60)
    expect(p.get('datum')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(p.has('stadium') || p.has('bestand') || p.has('ref') || p.has('fa')).toBe(false)
  })

  it('ref: nur erlaubte Zeichen und höchstens 66 Zeichen; UUID passt', () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000'
    expect(qualitaetRef('s', uuid)).toBe(`s-${uuid}`)
    expect(qualitaetRef('p', 'a b')).toBeNull()
    expect(qualitaetRef('p', 'x'.repeat(65))).toBeNull()
    expect(qualitaetRef('p', 'x'.repeat(64))).toHaveLength(66)
    expect(qualitaetRefLesen(`p-${uuid}`)).toEqual({ art: 'p', id: uuid })
    expect(qualitaetRefLesen('x-1')).toBeNull()
    expect(bestandAusBotanik(' luz ')).toBe('LUZ')
    expect(bestandAusBotanik('ER')).toBeNull()
  })
})

describe('Aufwuchs', () => {
  it('erste Schnittnutzung des Jahres = 1, danach f; Weide und anderes Jahr zählen nicht', async () => {
    const s = await memoryDb()
    s.put('parcels', { id: 'm', season_year: 2027, name: 'Matte', area_a: 300, sort_order: 1 })
    expect(aufwuchsFuer(s, 'm', '2027-05-01')).toBe('1')
    s.put('usage_entries', { id: 'w', parcel_id: 'm', entry_date: '2027-04-01', usage_type: 'weide' })
    s.put('usage_entries', { id: 'v', parcel_id: 'm', entry_date: '2026-09-01', usage_type: 'silage' })
    expect(aufwuchsFuer(s, 'm', '2027-05-01')).toBe('1')
    s.put('usage_entries', { id: 'a', parcel_id: 'm', entry_date: '2027-05-20', usage_type: 'silage' })
    expect(aufwuchsFuer(s, 'm', '2027-05-20', 'a')).toBe('1')
    expect(aufwuchsFuer(s, 'm', '2027-07-01')).toBe('f')
  })
})

describe('Rückweg', () => {
  it('neue Parameter lesen, Ungültiges fällt weg', () => {
    const r = qualitaetRueckwegLesen(new URLSearchParams('quelle=pratum&ref=s-abc&stadium=3&bestand=ar&bodentrocknung=1&fa=silage&datum=2027-06-02'))
    expect(r).toEqual({ quelle: 'pratum', ref: { art: 's', id: 'abc' }, stadium: 3, bestand: 'AR', bodentrocknung: true, fa: 'silage', datum: '2027-06-02' })
    const l = qualitaetRueckwegLesen(new URLSearchParams('nel=5&stadium=8&bestand=ER&bodentrocknung=x&fa=x&datum=2027-02-31&ref=zz'))
    expect(l).toEqual({ quelle: 'futterwert', ref: null, stadium: null, bestand: null, bodentrocknung: null, fa: null, datum: null })
    expect(qualitaetRueckwegLesen(new URLSearchParams('bodentrocknung=0')).bodentrocknung).toBe(false)
  })
})

describe('Übernahme', () => {
  it('neuer Schnitt über den Store, Werte, Prognose-Herkunft, Abweichungen und Abwahl', async () => {
    const s = await memoryDb()
    s.put('parcels', { id: 'm', season_year: 2027, name: 'Matte', area_a: 300, sort_order: 1 })
    const id = schnittAnlegen(s, { parcel_id: 'm', datum: '2027-06-01', usage_type: 'silage' })
    expect(s.get('usage_entries', id)).toMatchObject({ parcel_id: 'm', entry_date: '2027-06-01', usage_type: 'silage', day_only: false })
    expect(() => schnittAnlegen(s, { parcel_id: 'm', datum: '2027-06-01', usage_type: 'weide' })).toThrow()
    const w = { ...wert, stadium: 3, botanik: 'AR', bodentrocknung: true }
    expect(uebernahmePosten(null, w, false).map((p) => [p.feld, p.bisher])).toEqual([['futterwerte', null], ['stadium', null], ['botanik', null], ['bodentrocknung', null]])
    uebernahmeSchreiben(s, id, w, new Set(['futterwerte', 'stadium', 'botanik', 'bodentrocknung']), 'pratum', werteRef('pratum', 'P-1'))
    expect(s.get('usage_entries', id)!.ernte).toMatchObject({ nel_mj: 5.9, stadium: 3, botanik: 'AR', bodentrocknung: true, werte_quelle: 'pratum', werte_ref: 'Probe P-1 (agff-app-pratum)' })

    // abweichende Angaben werden angezeigt und lassen sich abwählen
    s.put('usage_entries', { id: 'x', parcel_id: 'm', entry_date: '2027-07-01', usage_type: 'silage', ernte: { ...ERNTE_LEER, kg_je_einheit: 500, stadium: 5, botanik: 'G', nel_mj: 5.2 } })
    const p = uebernahmePosten(s.get('usage_entries', 'x')!.ernte!, w, false)
    expect(p.find((x) => x.feld === 'stadium')!.bisher).toBe('5')
    expect(p.find((x) => x.feld === 'botanik')!.bisher).toBe('G')
    expect(p.find((x) => x.feld === 'futterwerte')!.bisher).toContain('NEL 5,2')
    uebernahmeSchreiben(s, 'x', w, new Set(['futterwerte']), 'pratum', 'agff-app-pratum')
    expect(s.get('usage_entries', 'x')!.ernte).toMatchObject({ kg_je_einheit: 500, stadium: 5, botanik: 'G', nel_mj: 5.9, werte_quelle: 'pratum' })
  })
})

describe('vorgabeAbgewaehlt', () => {
  const posten = [
    { feld: 'futterwerte' as const, label: 'Futterwerte je kg TS', neu: 'NEL 6,1', bisher: 'NEL 5,9' },
    { feld: 'stadium' as const, label: 'Stadium', neu: '3', bisher: null },
    { feld: 'botanik' as const, label: 'Botanischer Typ', neu: 'AR', bisher: 'G' },
  ]
  const alt = (quelle: 'eigen' | 'futterwert' | 'pratum' | null) => ({ werte_quelle: quelle }) as never
  it('Prognose ersetzt abweichende bisherige Angaben nicht von selbst', () => {
    expect([...vorgabeAbgewaehlt(alt('eigen'), posten, 'pratum')].sort()).toEqual(['botanik', 'futterwerte'])
    expect([...vorgabeAbgewaehlt(alt('futterwert'), posten, 'pratum')].sort()).toEqual(['botanik', 'futterwerte'])
  })
  it('eine ältere Prognose wird durch die neue ersetzt', () => {
    expect([...vorgabeAbgewaehlt(alt('pratum'), posten, 'pratum')]).toEqual(['botanik'])
  })
  it('Futter-App ersetzt wie bisher; ohne bisherige Angabe ist alles vorgewählt', () => {
    expect(vorgabeAbgewaehlt(alt('eigen'), posten, 'futterwert').size).toBe(0)
    expect(vorgabeAbgewaehlt(null, posten.map((p) => ({ ...p, bisher: null })), 'pratum').size).toBe(0)
  })
})

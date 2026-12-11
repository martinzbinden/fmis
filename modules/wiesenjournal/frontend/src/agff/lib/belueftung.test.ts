// Heubelüftung: Kittl, Bereinigen, Adresse A, Rückweg B (dekodieren, prüfen), Speichern je ref, Anzeige.
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import {
  belueftungBereinigen, belueftungCsv, belueftungKurz, belueftungRef, belueftungRueckwegAdresse, belueftungRueckwegLesen, belueftungSpeichern, belueftungText, belueftungEntfernen,
  chargeLesen, drywatchAdresse, drywatchBasis, eintragAus, ernteBelueftungBereinigen, rostEffektiv, rostHoeheKittl, zDekodieren, zeitNormal, zeitraumKurz, type DrywatchEingabe,
} from './belueftung'
import { elementBelueftung, elementNeu, planBereinigen, planNeu } from './lagerPlan'
import type { ErnteBelueftung } from '../types'

const enc = (o: unknown) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url')
const rueck = (z: unknown, extra: Record<string, string> = {}) => new URLSearchParams({ v: '1', quelle: 'drywatch', ref: 'b-o1-e1', z: typeof z === 'string' ? z : enc(z), ...extra })
const GUT = { lager: 'Box 2', stand: '2026-07-20T18:00', chargen: [{ schnitt: 's1', von: '2026-06-12T10:00', bis: '2026-06-18T07:00', messungen: 34, stunden: 120.5, kwh: 980, wasser_l: 4200, t_abluft_max: 31.2, rf_abluft_letzt: 72, ts_ende: 87, hinweis: 'Erwärmung am 14.06.' }] }

describe('Kittl', () => {
  it('Stützstellen, Zwischenwerte, Grenzen und Verlängerung über 300 m² (wie rostHoeheKittl in DryWatch)', () => {
    expect(rostHoeheKittl(100)).toBe(50)
    expect(rostHoeheKittl(40)).toBe(41)
    expect(rostHoeheKittl(10)).toBe(41)
    expect(rostHoeheKittl(0)).toBe(41)
    expect(rostHoeheKittl(45)).toBe(42) // 41 + 2 × 0,5 = 42
    expect(rostHoeheKittl(300)).toBe(81)
    expect(rostHoeheKittl(310)).toBe(83) // Steigung 0,2 cm/m² (81 + 10 × 0,2)
    expect(rostHoeheKittl(NaN)).toBe(41)
  })
  it('eigener Wert gilt, solange Kittl nicht gewählt ist', () => {
    expect(rostEffektiv({}, 100)).toEqual({ cm: 50, kittl: true })
    expect(rostEffektiv({ rost_cm: 60 }, 100)).toEqual({ cm: 60, kittl: false })
    expect(rostEffektiv({ rost_cm: 60, rost_auto: true }, 100)).toEqual({ cm: 50, kittl: true })
  })
})

describe('Angaben bereinigen', () => {
  it('Gültiges bleibt, nur vorhandene Felder', () => {
    const b = { rost_cm: 55, bau: 'kanal', lf: { hersteller: 'Lanker/Aebi', modell: '1067', handelsname: 'BL 19', kw: 7.5 }, notiz: 'Mittelkanal' }
    expect(belueftungBereinigen(b)).toEqual(b)
    expect(belueftungBereinigen({ rost_auto: true })).toEqual({ rost_auto: true })
  })
  it('Kaputtes fällt weg, ein Lüfter aus der Liste schliesst den eigenen aus', () => {
    expect(belueftungBereinigen(null)).toBeNull()
    expect(belueftungBereinigen([])).toBeNull()
    expect(belueftungBereinigen({})).toBeNull()
    expect(belueftungBereinigen({ rost_cm: -3, rost_auto: 'ja', bau: 'zelt', lf: { hersteller: 'A' }, lf_eigen: { name: '  ' } })).toBeNull()
    expect(belueftungBereinigen({ rost_cm: 9999 })).toEqual({ rost_cm: 200 })
    expect(belueftungBereinigen({ lf: { hersteller: 'A', modell: 'B' }, lf_eigen: { name: 'X' } })).toEqual({ lf: { hersteller: 'A', modell: 'B' } })
    expect(belueftungBereinigen({ lf: { hersteller: 'A~B', modell: '1' }, lf_eigen: { name: 'X', kw: 5, q_m3s: 'viel', p_mbar: -1 } })).toEqual({ lf_eigen: { name: 'X', kw: 5 } })
  })
  it('Text fürs Lesen', () => {
    expect(belueftungText({ rost_auto: true, lf: { hersteller: 'Lanker/Aebi', modell: '1067', handelsname: 'BL 19', kw: 7.5 } }, 100)).toBe('Rost 50 cm (Kittl) · Lüfter Lanker/Aebi BL 19, 7,5 kW')
    expect(belueftungText({ rost_cm: 62.5, lf_eigen: { name: 'Eigenbau', kw: 4 } }, 100)).toBe('Rost 62,5 cm (eigen) · Lüfter Eigenbau, 4 kW')
    expect(belueftungText({}, 100)).toBe('Rost 50 cm (Kittl) · kein Lüfter gewählt')
  })
  it('Plan: nur an Boxen, alte Pläne laden unverändert, kaputte Angaben werden bereinigt', () => {
    const { plan, id } = elementNeu(planNeu(), 'box')
    const alt = JSON.parse(JSON.stringify(plan))
    expect(planBereinigen(alt).plan).toEqual(alt)
    const mit = elementBelueftung(plan, id!, { rost_auto: true, bau: 'rost' })
    expect(mit.elemente[0].belueftung).toEqual({ rost_auto: true, bau: 'rost' })
    expect(planBereinigen(JSON.parse(JSON.stringify(mit))).plan).toEqual(mit)
    expect(elementBelueftung(mit, id!, null).elemente[0]).not.toHaveProperty('belueftung')
    expect(elementBelueftung(mit, id!, { rost_cm: -1 } as never).elemente[0]).not.toHaveProperty('belueftung')
    const kaputt = JSON.parse(JSON.stringify(mit))
    kaputt.elemente[0].belueftung = { rost_cm: 'x', bau: 7, lf: 5 }
    expect(planBereinigen(kaputt).plan!.elemente[0]).not.toHaveProperty('belueftung')
    const rund = elementNeu(planNeu(), 'rundballen')
    expect(elementBelueftung(rund.plan, rund.id!, { rost_auto: true }).elemente[0]).not.toHaveProperty('belueftung')
    const fremd = JSON.parse(JSON.stringify(rund.plan))
    fremd.elemente[0].belueftung = { rost_auto: true }
    expect(planBereinigen(fremd).plan!.elemente[0]).not.toHaveProperty('belueftung')
  })
})

describe('Adresse A (Journal → DryWatch)', () => {
  const el = (o: Partial<DrywatchEingabe['el']> = {}): DrywatchEingabe['el'] => ({
    id: 'e3', typ: 'box', name: 'Box 3', b: 6, t: 4, hoehe_m: 6, belueftung: { rost_auto: true, bau: 'rost', lf: { hersteller: 'Lanker/Aebi', modell: '1067', handelsname: 'BL 19', kw: 7.5 } }, ...o,
  })
  const schichten = [
    { schnitt: 's-1', bekannt: true, datum: '2026-06-01', dicke_m: 1.234, ts_pct: 86.54 },
    { schnitt: 's2', bekannt: true, datum: '2026-07-10', dicke_m: 0.8, ts_pct: null },
  ]
  const e = (o: Partial<DrywatchEingabe> = {}): DrywatchEingabe => ({ basis: 'https://apps.graswachstum.ch/drywatch/', zurueck: 'https://dev-app.graswachstum.ch/journal/lager/belueftung', ortId: 'o1', ortName: 'Heustock Scheune', el: el(), schichten, ...o })
  const params = (a: string | null) => new URLSearchParams(a!.split('#/aus-journal?')[1])

  it('baut die Adresse nach der Schnittstelle', () => {
    const a = drywatchAdresse(e())!
    expect(a.startsWith('https://apps.graswachstum.ch/drywatch/#/aus-journal?v=1&ref=b-o1-e3&name=')).toBe(true)
    const p = params(a)
    expect(p.get('v')).toBe('1')
    expect(p.get('ref')).toBe('b-o1-e3')
    expect(p.get('name')).toBe('Heustock Scheune · Box 3')
    expect(p.get('flaeche')).toBe('24')
    expect(p.get('rost_cm')).toBeNull() // Kittl: DryWatch rechnet selbst
    expect(p.get('hoehe')).toBe('6')
    expect(p.get('lf')).toBe('Lanker/Aebi~1067') // einmal kodiert: lf=Lanker%2FAebi~1067
    expect(a).toContain('lf=Lanker%2FAebi~1067')
    expect(p.get('bau')).toBe('rost')
    expect(p.get('sch')).toBe('s-1:1.23:86.5:loose_m;s2:0.8::loose_m')
    expect(p.get('dat')).toBe('2026-06-01;2026-07-10')
    expect(p.get('zurueck')).toBe('https://dev-app.graswachstum.ch/journal/lager/belueftung')
  })
  it('eigene Rosthöhe, eigener Lüfter, Dichte und Stufe', () => {
    const p = params(drywatchAdresse(e({ el: el({ belueftung: { rost_cm: 58.5, lf_eigen: { name: 'Eigenbau & Co', kw: 5.5, q_m3s: 6 } }, dichte_typ: 'bales', dichte_kg_ts_m3: 90, hoehe_m: undefined }) }))!)
    expect(p.get('rost_cm')).toBe('58.5')
    expect(p.get('lf')).toBeNull()
    expect(p.get('lf_name')).toBe('Eigenbau & Co')
    expect([p.get('lf_kw'), p.get('lf_q'), p.get('lf_p')]).toEqual(['5.5', '6', null])
    expect(p.get('hoehe')).toBeNull()
    expect(p.get('bau')).toBeNull()
    expect(p.get('sch')).toBe('s-1:1.23:86.5:bales:104;s2:0.8::bales') // 90 kg TS/m³ ÷ 86,5 % = 104 kg FS/m³
  })
  it('fehlende oder unpassende Werte fallen weg, ohne Schichten kein sch/dat', () => {
    const p = params(drywatchAdresse(e({ schichten: [
      { schnitt: 'a', bekannt: false, datum: '2026-06-01', dicke_m: 1, ts_pct: 80 },
      { schnitt: 'b', bekannt: true, datum: '2026-06-01', dicke_m: null, ts_pct: 80 },
      { schnitt: 'c d', bekannt: true, datum: '2026-06-01', dicke_m: 1, ts_pct: 80 },
      { schnitt: 'x'.repeat(41), bekannt: true, datum: '2026-06-01', dicke_m: 1, ts_pct: 80 },
      { schnitt: 'f', bekannt: true, datum: '2026-13-01', dicke_m: 1, ts_pct: 80 },
      { schnitt: 'g', bekannt: true, datum: '2026-06-01', dicke_m: 0, ts_pct: 80 },
    ] }))!)
    expect(p.has('sch')).toBe(false)
    expect(p.has('dat')).toBe(false)
  })
  it('höchstens 12 Schichten', () => {
    const viele = Array.from({ length: 15 }, (_, i) => ({ schnitt: `s${i}`, bekannt: true, datum: '2026-06-01', dicke_m: 0.5, ts_pct: 85 }))
    expect(params(drywatchAdresse(e({ schichten: viele })))!.get('sch')!.split(';')).toHaveLength(12)
  })
  it('name höchstens 60 Zeichen, kodiert', () => {
    const a = drywatchAdresse(e({ ortName: 'ä'.repeat(80) }))!
    expect(params(a).get('name')!.length).toBe(60)
    expect(a).not.toMatch(/ä/)
  })
  it('ohne gültigen Bezug, ohne Belüftung, ohne Box: null', () => {
    expect(drywatchAdresse(e({ ortId: 'a b' }))).toBeNull()
    expect(drywatchAdresse(e({ ortId: 'o'.repeat(90) }))).toBeNull()
    expect(drywatchAdresse(e({ el: el({ belueftung: undefined }) }))).toBeNull()
    expect(drywatchAdresse(e({ el: el({ typ: 'hochsilo' }) }))).toBeNull()
    expect(belueftungRef('o1', 'e/1')).toBeNull()
    expect(belueftungRef('o'.repeat(40), 'e'.repeat(48))).toBeNull() // 2 + 40 + 1 + 48 = 91
    expect(belueftungRef('o'.repeat(40), 'e'.repeat(47))).toHaveLength(90)
  })
  it('Basis aus der Build-Variable; leer, ungültig oder Offline-Paket = kein Knopf', () => {
    expect(drywatchBasis('https://apps.graswachstum.ch/drywatch', false)).toBe('https://apps.graswachstum.ch/drywatch/')
    expect(drywatchBasis('http://127.0.0.1:8860/drywatch/', false)).toBe('http://127.0.0.1:8860/drywatch/')
    expect(drywatchBasis('', false)).toBeNull()
    expect(drywatchBasis(undefined, false)).toBeNull()
    expect(drywatchBasis('ftp://x/', false)).toBeNull()
    expect(drywatchBasis('https://x/#a', false)).toBeNull()
    expect(drywatchBasis('https://apps.graswachstum.ch/drywatch/', true)).toBeNull()
    expect(belueftungRueckwegAdresse({ origin: 'http://localhost:8830' }, '/journal/')).toBe('http://localhost:8830/journal/lager/belueftung')
  })
})

describe('Rückweg B lesen und prüfen', () => {
  it('gute Zusammenfassung', () => {
    const r = belueftungRueckwegLesen(rueck(GUT))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.wert).toMatchObject({ ref: 'b-o1-e1', quelle: 'drywatch', lager: 'Box 2', stand: '2026-07-20T18:00', verworfen: 0 })
    expect(r.wert.chargen[0]).toMatchObject({ schnitt: 's1', von: '2026-06-12T10:00', bis: '2026-06-18T07:00', messungen: 34, stunden: 120.5, kwh: 980, wasser_l: 4200, t_abluft_max: 31.2, rf_abluft_letzt: 72, ts_ende: 87, hinweis: 'Erwärmung am 14.06.' })
  })
  it('Umlaute und Sonderzeichen (UTF-8, base64url)', () => {
    const r = belueftungRueckwegLesen(rueck({ ...GUT, lager: 'Böxli «3» €' }))
    expect(r.ok && r.wert.lager).toBe('Böxli «3» €')
  })
  it('Charge ohne Schnitt und nur Pflichtfelder; ohne ref bleibt der Rückweg möglich; Datum ohne Uhrzeit', () => {
    const q = rueck({ stand: '2026-07-20', chargen: [{ von: '2026-06-12', bis: '2026-06-18', messungen: 0 }] })
    q.delete('ref')
    const r = belueftungRueckwegLesen(q)
    expect(r.ok && r.wert).toMatchObject({ ref: '', lager: '', stand: '2026-07-20T00:00', chargen: [{ schnitt: null, von: '2026-06-12T00:00', bis: '2026-06-18T00:00', messungen: 0 }] })
  })
  it('quelle drywatch-ha ist erlaubt, ein ungültiger ref wird zu leer', () => {
    const r = belueftungRueckwegLesen(rueck(GUT, { quelle: 'drywatch-ha', ref: 'x/y' }))
    expect(r.ok && [r.wert.quelle, r.wert.ref]).toEqual(['drywatch-ha', ''])
  })
  it('ungültige freiwillige Werte fallen weg und werden gezählt', () => {
    const r = belueftungRueckwegLesen(rueck({ ...GUT, chargen: [{ ...GUT.chargen[0], stunden: -2, kwh: 'viel', rf_abluft_letzt: 130, t_abluft_max: 31.26, hinweis: 7 }] }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.wert.verworfen).toBe(4)
    expect(r.wert.chargen[0]).not.toHaveProperty('stunden')
    expect(r.wert.chargen[0]).not.toHaveProperty('hinweis')
    expect(r.wert.chargen[0].t_abluft_max).toBe(31.3)
  })
  it('lange Hinweise werden auf 200 Zeichen gekürzt', () => {
    const r = belueftungRueckwegLesen(rueck({ ...GUT, chargen: [{ ...GUT.chargen[0], hinweis: 'x'.repeat(500) }] }))
    expect(r.ok && r.wert.chargen[0].hinweis).toHaveLength(200)
  })
  const kaputt = (q: URLSearchParams) => {
    const r = belueftungRueckwegLesen(q)
    expect(r.ok).toBe(false)
    return r.ok ? '' : r.meldung
  }
  it('kaputt: Version, Quelle, z fehlt, kein base64, kein JSON, falsche Form', () => {
    expect(kaputt(rueck(GUT, { v: '2' }))).toMatch(/v=1/)
    expect(kaputt(rueck(GUT, { quelle: 'pratum' }))).toMatch(/Quelle/)
    const ohne = rueck(GUT)
    ohne.delete('z')
    kaputt(ohne)
    kaputt(rueck('####'))
    kaputt(rueck('abc'))
    kaputt(rueck(enc([1, 2])))
    kaputt(rueck(Buffer.from('kein json', 'utf8').toString('base64url')))
    kaputt(rueck(Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url')))
    expect(zDekodieren('a+b/c=')).toBeNull() // kein base64url
  })
  it('kaputt: zu lang (> 6000 Zeichen), zu viele Chargen, keine Chargen, fehlender Stand', () => {
    expect(kaputt(rueck('A'.repeat(6001)))).toMatch(/zu lang/)
    const viele = Array.from({ length: 25 }, () => ({ von: '2026-06-12', bis: '2026-06-13', messungen: 1 }))
    expect(kaputt(rueck({ ...GUT, chargen: viele }))).toMatch(/zu viele/)
    kaputt(rueck({ ...GUT, chargen: [] }))
    kaputt(rueck({ ...GUT, chargen: 'x' }))
    kaputt(rueck({ ...GUT, stand: 'gestern' }))
    const { stand: _s, ...ohneStand } = GUT
    void _s
    kaputt(rueck(ohneStand))
  })
  it('kaputt: Pflichtfelder der Charge, fremde Typen, Schnitt-ID mit Sonderzeichen, bis vor von', () => {
    const c = GUT.chargen[0]
    for (const falsch of [
      { ...c, von: 12 }, { ...c, bis: '2026-02-30' }, { ...c, von: '2026-06-12T25:00' }, { ...c, messungen: '34' }, { ...c, messungen: 1.5 }, { ...c, messungen: -1 },
      { ...c, bis: '2026-06-01T00:00' }, { ...c, schnitt: 'a b' }, { ...c, schnitt: 5 }, { ...c, schnitt: 'x'.repeat(41) }, 'text', null, [],
    ]) kaputt(rueck({ ...GUT, chargen: [falsch] }))
    expect(chargeLesen({ von: '2026-06-12', bis: '2026-06-12', messungen: 1 })).not.toBeNull()
  })
  it('Zeit und Zeitraum', () => {
    expect(zeitNormal('2026-06-12T10:00:30')).toBe('2026-06-12T10:00')
    expect(zeitNormal('2026-06-12 10:00')).toBeNull()
    expect(zeitraumKurz('2026-06-12T10:00', '2026-06-18T07:00')).toBe('12.–18.06.')
    expect(zeitraumKurz('2026-06-28T10:00', '2026-07-03T07:00')).toBe('28.06.–03.07.')
    expect(zeitraumKurz('2026-12-28T10:00', '2027-01-03T07:00')).toBe('28.12.2026–03.01.2027')
    expect(zeitraumKurz('2026-06-12T10:00', '2026-06-12T18:00')).toBe('12.06.')
  })
})

describe('Speichern beim Schnitt', () => {
  const eintrag = (ref: string, o: Partial<ErnteBelueftung> = {}): ErnteBelueftung => ({ ref, quelle: 'drywatch', stand: '2026-07-20T18:00', lager: 'Box 2', von: '2026-06-12T10:00', bis: '2026-06-18T07:00', messungen: 34, stunden: 120, kwh: 980, t_abluft_max: 31, ...o })
  async function mitSchnitt() {
    const s = await memoryDb()
    s.put('usage_entries', { id: 's1', parcel_id: 'm', entry_date: '2026-06-12', usage_type: 'duerrfutter_bel', day_only: false, ernte: { kg_je_einheit: 100, ts_pct: 86 } as never })
    s.put('usage_entries', { id: 's2', parcel_id: 'm', entry_date: '2026-07-10', usage_type: 'duerrfutter_bel', day_only: false, ernte: null })
    return s
  }
  it('schreibt in ernte.belueftung, lässt die übrigen Ernteangaben, legt ernte bei Bedarf an', async () => {
    const s = await mitSchnitt()
    expect(belueftungSpeichern(s, [{ id: 's1', eintrag: eintrag('b-o1-e1') }, { id: 's2', eintrag: eintrag('b-o1-e1') }, { id: 'weg', eintrag: eintrag('b-o1-e1') }])).toBe(2)
    expect(s.get('usage_entries', 's1')!.ernte).toMatchObject({ kg_je_einheit: 100, ts_pct: 86, belueftung: [eintrag('b-o1-e1')] })
    expect(s.get('usage_entries', 's2')!.ernte).toMatchObject({ nel_mj: null, belueftung: [eintrag('b-o1-e1')] })
  })
  it('ersetzt je ref, andere Behälter bleiben; derselbe Rückweg zweimal ergibt einen Eintrag', async () => {
    const s = await mitSchnitt()
    belueftungSpeichern(s, [{ id: 's1', eintrag: eintrag('b-o1-e1') }])
    belueftungSpeichern(s, [{ id: 's1', eintrag: eintrag('b-o1-e2', { kwh: 5 }) }])
    belueftungSpeichern(s, [{ id: 's1', eintrag: eintrag('b-o1-e1', { kwh: 1200, stand: '2026-07-25T08:00' }) }])
    const l = s.get('usage_entries', 's1')!.ernte!.belueftung!
    expect(l.map((x) => [x.ref, x.kwh])).toEqual([['b-o1-e2', 5], ['b-o1-e1', 1200]])
  })
  it('Entfernen nimmt nur den Eintrag dieses Behälters weg und das Feld, wenn nichts bleibt', async () => {
    const s = await mitSchnitt()
    belueftungSpeichern(s, [{ id: 's1', eintrag: eintrag('b-o1-e1') }, { id: 's1', eintrag: eintrag('b-o1-e2') }])
    belueftungEntfernen(s, 's1', 'b-o1-e1')
    expect(s.get('usage_entries', 's1')!.ernte!.belueftung!.map((x) => x.ref)).toEqual(['b-o1-e2'])
    belueftungEntfernen(s, 's1', 'b-o1-e2')
    expect(s.get('usage_entries', 's1')!.ernte).not.toHaveProperty('belueftung')
    expect(s.get('usage_entries', 's1')!.ernte).toMatchObject({ kg_je_einheit: 100 })
  })
  it('eintragAus übernimmt Quelle, Stand und Lager, nicht die Schnitt-ID', () => {
    const c = chargeLesen(GUT.chargen[0])!.charge
    const e = eintragAus({ ref: 'b-o1-e1', quelle: 'drywatch-ha', lager: 'Box 2', stand: '2026-07-20T18:00' }, c)
    expect(e).toMatchObject({ ref: 'b-o1-e1', quelle: 'drywatch-ha', stand: '2026-07-20T18:00', lager: 'Box 2', messungen: 34 })
    expect(e).not.toHaveProperty('schnitt')
  })
  it('gespeicherte Einträge werden geprüft: Kaputtes fällt weg, höchstens 8, je ref der letzte', () => {
    const viele = Array.from({ length: 12 }, (_, i) => eintrag(`b-o${i}-e`))
    expect(ernteBelueftungBereinigen(viele)).toHaveLength(8)
    expect(ernteBelueftungBereinigen([eintrag('b-a'), { ref: 'x y', quelle: 'drywatch' }, 5, null, { ...eintrag('b-b'), messungen: 'x' }, eintrag('b-a', { kwh: 7 })])).toEqual([eintrag('b-a', { kwh: 7 })])
    expect(ernteBelueftungBereinigen('x')).toEqual([])
    expect(ernteBelueftungBereinigen(undefined)).toEqual([])
  })
})

describe('Anzeige', () => {
  const e = (o: Partial<ErnteBelueftung> = {}): ErnteBelueftung => ({ ref: 'b-o1-e1', quelle: 'drywatch', stand: '2026-07-20T18:00', von: '2026-06-12T10:00', bis: '2026-06-18T07:00', messungen: 34, stunden: 120, kwh: 980, t_abluft_max: 31, ...o })
  it('Kurzzeile mit nur den vorhandenen Werten', () => {
    expect(belueftungKurz(e())).toBe('belüftet 12.–18.06., 120 h, 980 kWh, Abluft max 31 °C')
    expect(belueftungKurz(e({ stunden: undefined, kwh: undefined, t_abluft_max: undefined }))).toBe('belüftet 12.–18.06.')
    expect(belueftungKurz(e({ stunden: 120.5, t_abluft_max: 30.5 }))).toBe('belüftet 12.–18.06., 120,5 h, 980 kWh, Abluft max 30,5 °C')
  })
  it('CSV-Spalte: je Behälter ein Eintrag, leer ohne Daten', () => {
    expect(belueftungCsv(undefined)).toBe('')
    expect(belueftungCsv([e({ lager: 'Box 3' }), e({ ref: 'b-o1-e2', kwh: undefined })])).toBe('Box 3: belüftet 12.–18.06., 120 h, 980 kWh, Abluft max 31 °C | belüftet 12.–18.06., 120 h, Abluft max 31 °C')
  })
})

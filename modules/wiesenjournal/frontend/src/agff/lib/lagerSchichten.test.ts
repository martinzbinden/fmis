import { describe, expect, it } from 'vitest'
import {
  elementNeu, elementSchichtenSetzen, elementSchichten, elementDichte, elementDichteTyp, elementEntnahme, planNeu, schichtDickeSetzen, schichtVerschieben, schichtenNachDatum, planBereinigen,
  type LagerPlan,
} from './lagerPlan'
import {
  DICHTE_SILAGE, ENTNAHME_VORGABE, TS_ANNAHME_PCT, behaelterSchichten, drywatchSchichten, entnahmeVon, naechsteKurz, naechsteText, planFuerSchichten, planSchichten, schichtName,
  type SchichtKontext, type SchnittInfo,
} from './lagerSchichten'
import type { LagerPlanTyp } from '../types'

const info = (o: Partial<SchnittInfo> = {}): SchnittInfo => ({ datum: '2026-06-01', parzelle: 'Matte', nr: 1, art: 'silage', ts_pct: 35, nel: 6, rp: 150, prognose: false, ...o })
const kontext = (ids: Record<string, { kg: number | null; i?: Partial<SchnittInfo> }>, entnommen: number | null = null): SchichtKontext => ({
  info: new Map(Object.entries(ids).map(([k, v]) => [k, info(v.i)])),
  kg_ts: new Map(Object.entries(ids).map(([k, v]) => [k, v.kg])),
  entnommen_kg_ts: entnommen,
})
/** Plan mit einem Behälter: Schichten in Füllreihenfolge */
function einBehaelter(typ: LagerPlanTyp, o: { b: number; t: number; hoehe_m?: number; ids: string[] }, mehr?: (p: LagerPlan, id: string) => LagerPlan): { plan: LagerPlan; id: string } {
  const { plan, id } = elementNeu(planNeu(100, 100), typ, { b: o.b, t: o.t, hoehe_m: o.hoehe_m, x: 0, y: 0 })
  let p = elementSchichtenSetzen(plan, id!, o.ids.map((q) => ({ schnitt: q })))
  if (mehr) p = mehr(p, id!)
  return { plan: p, id: id! }
}
const rechne = (plan: LagerPlan, id: string, ctx: SchichtKontext) => behaelterSchichten(plan, id, ctx)!

describe('Dickenschätzung', () => {
  it('Box mit Dürrfutter: Frischdichte Mittel (80) × TS 85 % = 68 kg TS/m³; 1088 kg TS auf 16 m² = 1,0 m', () => {
    const { plan, id } = einBehaelter('box', { b: 4, t: 4, ids: ['a'] })
    const r = rechne(plan, id, kontext({ a: { kg: 1088, i: { art: 'duerr', ts_pct: 85 } } }))
    expect(r.zeilen[0]).toMatchObject({ dichte: 68, dichte_herkunft: 'stufe', dicke_m: 1, eigen: false, ts_angenommen: false })
    expect(r.flaeche_m2).toBe(16)
  })
  it('Dürrfutter ohne TS rechnet mit 85 % und sagt es; die Stufe «Ballen» (130) ändert die Dichte', () => {
    const { plan, id } = einBehaelter('box', { b: 4, t: 4, ids: ['a'] })
    const r = rechne(plan, id, kontext({ a: { kg: 1088, i: { art: 'duerr', ts_pct: null } } }))
    expect(r.zeilen[0].ts_angenommen).toBe(true)
    expect(TS_ANNAHME_PCT).toBe(85)
    expect(r.hinweise.join(' ')).toMatch(/85 %/)
    const fest = elementDichteTyp(plan, id, 'bales')
    const r2 = rechne(fest, id, kontext({ a: { kg: 1088, i: { art: 'duerr', ts_pct: 85 } } }))
    expect(r2.zeilen[0].dichte).toBe(110.5)
    expect(r2.zeilen[0].dicke_m).toBeCloseTo(1088 / (110.5 * 16), 3)
  })
  it('rundes Hochsilo Ø 4 m mit Silage: Dichte 225, Fläche π r²', () => {
    const { plan, id } = einBehaelter('hochsilo', { b: 4, t: 4, hoehe_m: 10, ids: ['a'] })
    const kg = DICHTE_SILAGE.hochsilo * Math.PI * 4
    const r = rechne(plan, id, kontext({ a: { kg } }))
    expect(r.flaeche_m2).toBeCloseTo(12.57, 2)
    expect(r.zeilen[0].dicke_m).toBeCloseTo(1, 3)
    expect(r.laengs).toBe(false)
  })
  it('Siloschlauch: Länge = kg TS ÷ (Dichte × Querschnitt)', () => {
    const { plan, id } = einBehaelter('siloschlauch', { b: 60, t: 2.7, ids: ['a'] })
    const q = Math.PI * 1.35 ** 2
    const r = rechne(plan, id, kontext({ a: { kg: 200 * q * 10 } }))
    expect(r.laengs).toBe(true)
    expect(r.flaeche_m2).toBeCloseTo(5.73, 2)
    expect(r.zeilen[0].dicke_m).toBeCloseTo(10, 2)
    expect(r.grenze_m).toBe(60)
  })
  it('ein Schnitt in zwei Behältern desselben Plans wird gleichmässig verteilt', () => {
    let { plan, id } = einBehaelter('box', { b: 4, t: 4, ids: ['a'] })
    const zweite = elementNeu(plan, 'box', { b: 4, t: 4, schnitte: ['a'] })
    plan = elementSchichtenSetzen(zweite.plan, zweite.id!, [{ schnitt: 'a' }])
    const ctx = kontext({ a: { kg: 2176, i: { art: 'duerr', ts_pct: 85 } } })
    const l = planSchichten(plan, ctx).rechnungen
    expect(l).toHaveLength(2)
    expect(l[0].zeilen[0].kg_ts).toBe(1088)
    expect(l[0].zeilen[0].dicke_m).toBe(1)
    expect(l[0].hinweise.join(' ')).toMatch(/mehreren Behältern/)
    expect(id).toBeTruthy()
  })
  it('eigene Dicke ersetzt die Schätzung und lässt sich zurücknehmen; eigene Dichte ersetzt die Vorgabe', () => {
    const { plan, id } = einBehaelter('box', { b: 4, t: 4, ids: ['a'] })
    const ctx = kontext({ a: { kg: 1088, i: { art: 'duerr', ts_pct: 85 } } })
    const eigen = schichtDickeSetzen(plan, id, 'a', 0.5)
    const r = rechne(eigen, id, ctx)
    expect(r.zeilen[0]).toMatchObject({ dicke_m: 0.5, eigen: true, geschaetzt_m: 1 })
    const zurueck = schichtDickeSetzen(eigen, id, 'a', null)
    expect(elementSchichten(zurueck.elemente[0])).toEqual([{ schnitt: 'a' }])
    expect(rechne(zurueck, id, ctx).zeilen[0].eigen).toBe(false)
    const dichte = rechne(elementDichte(plan, id, 100), id, ctx)
    expect(dichte.zeilen[0]).toMatchObject({ dichte: 100, dichte_herkunft: 'eigen' })
    expect(dichte.zeilen[0].dicke_m).toBeCloseTo(0.68, 3)
  })
  it('ohne Gewicht bleibt die Dicke leer, mit Hinweis; unbekannter Schnitt ebenfalls', () => {
    const { plan, id } = einBehaelter('box', { b: 4, t: 4, ids: ['a', 'weg'] })
    const r = rechne(plan, id, kontext({ a: { kg: null } }))
    expect(r.zeilen.map((z) => z.dicke_m)).toEqual([null, null])
    expect(r.ohne_dicke).toBe(2)
    expect(r.zeilen[1].bekannt).toBe(false)
    expect(r.hinweise.join(' ')).toMatch(/ohne Dicke/)
    expect(r.hinweise.join(' ')).toMatch(/nicht mehr vorhanden/)
  })
  it('Überfüllung gegen die Höhe wird gemeldet', () => {
    const { plan, id } = einBehaelter('box', { b: 4, t: 4, hoehe_m: 1.5, ids: ['a', 'b'] }, (p, i) => schichtDickeSetzen(schichtDickeSetzen(p, i, 'a', 1), i, 'b', 1))
    const r = rechne(plan, id, kontext({ a: { kg: 1 }, b: { kg: 1 } }))
    expect(r.gesamt_m).toBe(2)
    expect(r.ueberfuellt).toBe(true)
    expect(r.hinweise.join(' ')).toMatch(/nur 1,50 m hoch/)
  })
})

describe('Reihenfolge und «Als Nächstes»', () => {
  const ctx = kontext({
    a: { kg: 1, i: { nr: 1, parzelle: 'Matte', nel: 5.2 } },
    b: { kg: 1, i: { nr: 2, parzelle: 'Egg', nel: 5.6 } },
    c: { kg: 1, i: { nr: 3, parzelle: 'Hang', nel: 6.0, prognose: true } },
  })
  const mach = (typ: LagerPlanTyp, ent?: 'oben' | 'unten' | 'stirn') => {
    const { plan, id } = einBehaelter(typ, { b: 4, t: 4, ids: ['a', 'b', 'c'] }, (p, i) => schichtDickeSetzen(schichtDickeSetzen(schichtDickeSetzen(p, i, 'a', 0.5), i, 'b', 1), i, 'c', 0.5))
    return { plan: ent ? elementEntnahme(plan, id, ent) : plan, id }
  }
  it('Vorgaben je Art', () => {
    expect(ENTNAHME_VORGABE.box).toBe('oben')
    expect(ENTNAHME_VORGABE.fahrsilo).toBe('stirn')
    expect(entnahmeVon({ typ: 'siloschlauch', entnahme: 'stirn' })).toBe('oben')
    expect(entnahmeVon({ typ: 'box', entnahme: 'unten' })).toBe('unten')
  })
  it('oben: zuletzt Gefülltes zuerst; unten: zuerst Gefülltes zuerst', () => {
    const { plan, id } = mach('box')
    const r = rechne(plan, id, ctx)
    expect(r.naechste?.schnitt).toBe('c')
    expect(naechsteText(r, 'Prognose aus Pratum')).toBe('Als Nächstes: 3. Schnitt Hang (NEL 6,00 MJ (Prognose aus Pratum))')
    expect(naechsteKurz(r)).toBe('Als Nächstes: 3. Schnitt Hang, NEL 6,0 (Prognose)')
    const u = rechne(elementEntnahme(plan, id, 'unten'), id, ctx)
    expect(u.naechste?.schnitt).toBe('a')
    expect(naechsteKurz(u)).toBe('Als Nächstes: 1. Schnitt Matte, NEL 5,2')
  })
  it('Stirn: Mischung nach Dicke gewichtet, ohne Prognosewerte', () => {
    const { plan, id } = mach('fahrsilo', 'stirn')
    const r = rechne(plan, id, ctx)
    expect(r.naechste).toBeNull()
    expect(r.mischung?.nel).toBeCloseTo((0.5 * 5.2 + 1 * 5.6) / 1.5, 6)
    expect(r.mischung?.ohne_prognose).toBe(1)
    expect(naechsteText(r, 'P')).toMatch(/^Anschnitt: Mischung aller Schichten, Ø NEL 5,47 MJ/)
  })
  it('Siloschlauch: oben = am zuletzt gefüllten Ende, unten = am zuerst gefüllten', () => {
    const { plan, id } = mach('siloschlauch')
    expect(rechne(plan, id, ctx).naechste?.schnitt).toBe('c')
    expect(rechne(elementEntnahme(plan, id, 'unten'), id, ctx).naechste?.schnitt).toBe('a')
  })
  it('Verschieben, nach Datum ordnen: schnitte und schnitt bleiben gleich', () => {
    const { plan, id } = mach('box')
    const hoch = schichtVerschieben(plan, id, 'a', 1)
    expect(hoch.elemente[0].schnitte).toEqual(['b', 'a', 'c'])
    expect(hoch.elemente[0].schnitt).toBe('b')
    expect(elementSchichten(hoch.elemente[0]).map((q) => q.dicke_m)).toEqual([1, 0.5, 0.5])
    expect(schichtVerschieben(plan, id, 'c', 1)).toBe(plan) // am Rand
    expect(schichtVerschieben(plan, id, 'a', -1)).toBe(plan)
    const datum: Record<string, string> = { a: '2026-07-01', b: '2026-05-01', c: '2026-06-01' }
    const nd = schichtenNachDatum(plan, id, (q) => datum[q] ?? null)
    expect(nd.elemente[0].schnitte).toEqual(['b', 'c', 'a'])
    expect(nd.elemente[0].schnitt).toBe('b')
  })
})

describe('Entnahmen abtragen', () => {
  // Box 4 × 4 m (16 m²), Silage in Box: 200 kg TS/m³ → 1 m = 3200 kg TS
  const aufbau = (ent: 'oben' | 'unten' | 'stirn', kg: number | null) => {
    const { plan, id } = einBehaelter('box', { b: 4, t: 4, ids: ['a', 'b'] }, (p, i) => elementEntnahme(schichtDickeSetzen(schichtDickeSetzen(p, i, 'a', 1), i, 'b', 1), i, ent))
    return { plan, id, ctx: kontext({ a: { kg: 3200 }, b: { kg: 3200 } }, kg) }
  }
  it('oben: erst die oberste Schicht ganz, dann die nächste angebrochen', () => {
    const { plan, id, ctx } = aufbau('oben', 4800)
    const r = rechne(plan, id, ctx)
    expect(r.zeilen.map((z) => z.status)).toEqual(['angebrochen', 'abgetragen'])
    expect(r.zeilen[0].rest_m).toBe(0.5)
    expect(r.zeilen[1].rest_m).toBe(0)
    expect(r.naechste?.schnitt).toBe('a')
    expect(r.rest_m).toBe(0.5)
    expect(r.abgetragen).toBe(true)
  })
  it('unten: von der ersten Schicht her', () => {
    const { plan, id, ctx } = aufbau('unten', 1600)
    const r = rechne(plan, id, ctx)
    expect(r.zeilen.map((z) => z.status)).toEqual(['angebrochen', 'voll'])
    expect(r.zeilen[0].rest_m).toBe(0.5)
    expect(r.naechste?.schnitt).toBe('a')
  })
  it('mehr entnommen als da ist: alles abgetragen, mit Hinweis', () => {
    const { plan, id, ctx } = aufbau('oben', 99999)
    const r = rechne(plan, id, ctx)
    expect(r.zeilen.every((z) => z.status === 'abgetragen')).toBe(true)
    expect(r.naechste).toBeNull()
    expect(naechsteText(r, 'P')).toBe('Alle Schichten sind abgetragen')
    expect(r.hinweise.join(' ')).toMatch(/mehr entnommen/)
  })
  it('Stirn: die Länge schrumpft für alle gleich, die Mischung bleibt', () => {
    const { plan, id, ctx } = aufbau('stirn', 3200)
    const r = rechne(plan, id, ctx)
    expect(r.stirn_rest).toBeCloseTo(0.5, 6)
    expect(r.zeilen.every((z) => z.status === 'voll')).toBe(true)
  })
  it('mehrere Behälter mit Schichten: Entnahmen werden nicht zugeordnet, voller Stapel mit Hinweis', () => {
    let { plan } = aufbau('oben', 3200)
    const zwei = elementNeu(plan, 'box', { b: 4, t: 4 })
    plan = elementSchichtenSetzen(zwei.plan, zwei.id!, [{ schnitt: 'x' }])
    const ctx = kontext({ a: { kg: 3200 }, b: { kg: 3200 }, x: { kg: 3200 } }, 3200)
    const s = planSchichten(plan, ctx)
    expect(s.eindeutig).toBe(false)
    expect(s.entnahmen_nicht_zuordenbar).toBe(true)
    expect(s.rechnungen.every((r) => !r.abgetragen && r.zeilen.every((z) => z.status === 'voll'))).toBe(true)
    expect(s.rechnungen[0].hinweise.join(' ')).toMatch(/mehrere Behälter/)
  })
  it('Schicht ohne Dicke hält das Abtragen an', () => {
    const { plan, id } = einBehaelter('box', { b: 4, t: 4, ids: ['a', 'b'] }, (p, i) => schichtDickeSetzen(p, i, 'a', 1))
    const r = rechne(plan, id, kontext({ a: { kg: 3200 }, b: { kg: null } }, 1000))
    expect(r.zeilen[1].status).toBe('voll')
    expect(r.hinweise.join(' ')).toMatch(/nicht zuordenbar/)
  })
})

describe('Lagerort ohne Grundriss', () => {
  it('legt einen Plan mit genau einem Behälter an, Schichten nach Reihenfolge, Entnahme gesetzt', () => {
    const p = planFuerSchichten('hochsilo', { b: 4, t: 4, hoehe_m: 12, entnahme: 'unten', schnitte: ['a', 'b'], name: 'Silo Nord' })!
    expect(p.elemente).toHaveLength(1)
    expect(p.elemente[0]).toMatchObject({ typ: 'hochsilo', name: 'Silo Nord', hoehe_m: 12, entnahme: 'unten', schnitte: ['a', 'b'], schnitt: 'a', b: 4, t: 4 })
    expect(p.elemente[0].schichten).toEqual([{ schnitt: 'a' }, { schnitt: 'b' }])
    expect(planBereinigen(p).plan).toEqual(p)
  })
  it('Siloschlauch ohne Höhe; unpassende Masse geben null', () => {
    const p = planFuerSchichten('siloschlauch', { b: 40, t: 2.7, hoehe_m: 3, entnahme: 'oben', schnitte: [], name: 'S' })!
    expect(p.elemente[0].hoehe_m).toBeUndefined()
    expect(p.breite_m).toBe(40)
    expect(planFuerSchichten('box', { b: -1, t: 4, entnahme: 'oben', schnitte: [], name: 'x' })).toBeNull()
    expect(planFuerSchichten('box', { b: 4, t: 400, entnahme: 'oben', schnitte: [], name: 'x' })).toBeNull()
    expect(planFuerSchichten('rundballen', { b: 4, t: 4, entnahme: 'oben', schnitte: [], name: 'x' })).toBeNull()
  })
})

describe('Abbildung auf DryWatch', () => {
  it('Schichten als h, ts, typ (dichte nur bei eigener Dichte); Siloschlauch ohne Gegenstück', () => {
    const { plan, id } = einBehaelter('box', { b: 4, t: 4, ids: ['a', 'b'] })
    const ctx = kontext({ a: { kg: 1088, i: { art: 'duerr', ts_pct: 80 } }, b: { kg: 1088, i: { art: 'duerr', ts_pct: null } } })
    const r = rechne(plan, id, ctx)
    const dw = drywatchSchichten(plan.elemente[0], r)
    expect(dw.map((x) => [x.h, x.ts, x.typ])).toEqual([
      [r.zeilen[0].dicke_m, 80, 'loose_m'],
      [r.zeilen[1].dicke_m, 85, 'loose_m'],
    ])
    expect(dw[0].dichte).toBeUndefined()
    const s = einBehaelter('siloschlauch', { b: 30, t: 2.7, ids: ['a'] })
    expect(drywatchSchichten(s.plan.elemente[0], rechne(s.plan, s.id, kontext({ a: { kg: 1000 } })))).toEqual([])
  })
  it('Name ohne Nummer und ohne Parzelle', () => {
    expect(schichtName({ nr: null, parzelle: null, datum: '2026-06-12', bekannt: true })).toBe('Schnitt vom 12.06.2026')
  })
})

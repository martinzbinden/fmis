// Umlagern und Pressen (0.58): Bestand an Quelle und Ziel, Auslassen in der Fütterungsauswertung, Schicht-Rest, Ballen im Plan,
// Rückverfolgung, alte Daten.
import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { ERNTE_LEER } from './ernte'
import { lagerLoeschen, lagerUebersicht } from './lager'
import { planBereinigen, planSchnitte, type LagerPlan } from './lagerPlan'
import { planSchichten, schichtKontext } from './lagerSchichten'
import { ballenAnlegen, ballenKg, chargeVorschlag, gleichVerteilen, istUmlagerung, leereSchichtEntfernen, umlagernSpeichern, umlagerungLoeschen } from './lagerUmlagern'
import { ballenDetail, chargeLagerung, chargeText } from './lagerHerkunft'
import { stockJahr } from './weideKontrollen'
import { emptySnapshot } from '../db/store'
import type { LagerAnteil, LagerPlanElement } from '../types'

const ernte = (x: Partial<typeof ERNTE_LEER>) => ({ ...ERNTE_LEER, ...x })

const box = (extra: Partial<LagerPlanElement> = {}): LagerPlanElement => ({
  id: 'bx', typ: 'box', x: 0, y: 0, b: 4, t: 4, drehung: 0, lagen: 1, name: 'Box 1', schnitt: 'a', schnitte: ['a', 'b'],
  schichten: [{ schnitt: 'a' }, { schnitt: 'b' }], hoehe_m: 6, entnahme: 'oben', ...extra,
})

/** Heustock o1 mit Box (Schichten a unten, b oben; je 960 kg TS, 1,25 m dick geschätzt), Ballenlager o2 mit leerem Plan, Lager o3 ohne Plan */
async function betrieb() {
  const s = await memoryDb()
  s.put('parcels', { id: 'm', season_year: 2026, name: 'Matte', area_a: 300, sort_order: 1 })
  const plan1: LagerPlan = { breite_m: 8, tiefe_m: 6, bild: null, elemente: [box()] }
  const plan2: LagerPlan = { breite_m: 10, tiefe_m: 6, bild: null, elemente: [] }
  s.put('lagerorte', { id: 'o1', name: 'Heustock', art: 'heustock', sort_order: 10, plan: plan1 })
  s.put('lagerorte', { id: 'o2', name: 'Ballenlager Ost', art: 'ballenlager', sort_order: 20, plan: plan2 })
  s.put('lagerorte', { id: 'o3', name: 'Remise', art: 'andere', sort_order: 30 })
  const schnitt = (id: string, datum: string, lager: LagerAnteil[]) =>
    s.put('usage_entries', { id, parcel_id: 'm', entry_date: datum, usage_type: 'duerrfutter_bel', yield_amount: 2, yield_unit: 'fu', ernte: ernte({ kg_je_einheit: 800, ts_pct: 60, nel_mj: 5.6, lager }) })
  schnitt('a', '2026-06-01', [{ ort: 'o1', menge: null }]) // 1600 kg FS, 960 kg TS
  schnitt('b', '2026-06-20', [{ ort: 'o1', menge: null }])
  return s
}
const rechnung = (s: Awaited<ReturnType<typeof betrieb>>) => {
  const b = lagerUebersicht(s).find((x) => x.ort.id === 'o1')!
  return planSchichten(b.ort.plan, schichtKontext(s, b)).rechnungen[0]
}
const umlagern = (s: Awaited<ReturnType<typeof betrieb>>, o: Partial<Parameters<typeof umlagernSpeichern>[1]> = {}) =>
  umlagernSpeichern(s, { datum: '2026-12-02', quelle_ort: 'o1', quelle_element: 'bx', chargen: ['a'], ziel_ort: 'o3', kg: 480, bezug: 'ts', ts_pct: null, ballen: null, ...o })

describe('Umlagern: Bestand', () => {
  it('zieht an der Quelle ab und zählt am Ziel dazu, mit dem TS des Ursprungsschnitts', async () => {
    const s = await betrieb()
    // 600 kg frisch ohne eigenen TS: gilt der TS des Schnitts a (60 %) = 360 kg TS
    umlagern(s, { kg: 600, bezug: 'fs' })
    const [o1, , o3] = lagerUebersicht(s)
    expect(o1.eingelagert_kg_ts).toBeCloseTo(1920, 6)
    expect(o1.entnommen_kg_ts).toBe(0)
    expect(o1.umgelagert_aus_kg_ts).toBeCloseTo(360, 6)
    expect(o1.bestand_kg_ts).toBeCloseTo(1920 - 360, 6)
    expect(o3.umgelagert_ein_kg_ts).toBeCloseTo(360, 6)
    expect(o3.bestand_kg_ts).toBeCloseTo(360, 6)
    expect(o3.mittel.nel_mj).toBeCloseTo(5.6, 6) // Futterwert der Charge am Ziel
    expect(o3.umlagerungen_ein[0].chargen).toEqual([{ schnitt: 'a', kg_ts: 360 }])
    expect(o1.umlagerungen_aus[0].anderer_name).toBe('Remise')
  })
  it('ohne Zielort wird nur abgezogen; Verfüttertes und Umlagertes werden getrennt gezählt', async () => {
    const s = await betrieb()
    umlagern(s, { ziel_ort: null })
    s.put('stock_entnahmen', { id: 'f1', bis: '2026-12-10', tage: 7, kg: 100, bezug: 'ts', lagerort_id: 'o1' })
    const o1 = lagerUebersicht(s)[0]
    expect(o1.entnommen_kg_ts).toBe(100)
    expect(o1.umgelagert_aus_kg_ts).toBe(480)
    expect(o1.bestand_kg_ts).toBeCloseTo(1920 - 580, 6)
  })
  it('«leer seit» gilt auch für Umlagerungen; ein gelöschter Zielort verliert nur die Zuordnung', async () => {
    const s = await betrieb()
    umlagern(s)
    lagerLoeschen(s, 'o3')
    const e = s.rows('stock_entnahmen')[0]
    expect(e.ziel_lagerort_id).toBeNull()
    s.put('lagerorte', { id: 'o1', leer_seit: '2026-12-02' })
    expect(lagerUebersicht(s)[0].umgelagert_aus_kg_ts).toBe(0)
  })
  it('Löschen der Umlagerung stellt den Bestand wieder her', async () => {
    const s = await betrieb()
    const r = umlagern(s)
    umlagerungLoeschen(s, r.id)
    expect(lagerUebersicht(s)[0].bestand_kg_ts).toBeCloseTo(1920, 6)
  })
})

describe('Umlagern: keine Verfütterung', () => {
  it('die Fütterungsauswertung (Entnahme aus dem Lager) lässt Umlagerungen aus, Alt-Einträge ohne Art zählen', async () => {
    const s = await betrieb()
    s.put('stock_entnahmen', { id: 'f1', bis: '2026-12-10', tage: 7, kg: 100, bezug: 'ts', lagerort_id: 'o1' })
    umlagern(s)
    expect(s.rows('stock_entnahmen').filter(istUmlagerung)).toHaveLength(1)
    const z = stockJahr(s, 2026)
    expect(z.map((x) => x.e.id)).toEqual(['f1'])
    expect(z[0].r.kg_ts).toBe(100)
  })
})

describe('Umlagern: Schichten', () => {
  it('zieht bei der gewählten Schicht ab, auch wenn die Entnahme «oben» ist; Rest und Anzeige', async () => {
    const s = await betrieb()
    const vorher = rechnung(s)
    expect(vorher.zeilen.map((z) => z.dicke_m)).toEqual([1.25, 1.25])
    expect(chargeVorschlag(vorher)).toBe('b') // Entnahme oben: oberste Schicht
    umlagern(s, { kg: 480, bezug: 'ts' }) // halbe Schicht a (unten)
    const r = rechnung(s)
    const [a, b] = r.zeilen
    expect(a.umgelagert_kg_ts).toBe(480)
    expect(a.status).toBe('angebrochen')
    expect(a.rest_m).toBeCloseTo(0.625, 3)
    expect(b.status).toBe('voll')
    expect(r.rest_m).toBeCloseTo(1.875, 3)
  })
  it('eine ganz umgelagerte Schicht ist leer; Entfernen ändert die übrigen nicht, auch nicht bei Entnahmen ohne Zuordnung', async () => {
    const s = await betrieb()
    umlagern(s, { kg: 960, bezug: 'ts' })
    s.put('stock_entnahmen', { id: 'f1', bis: '2026-12-10', tage: 7, kg: 480, bezug: 'ts', lagerort_id: 'o1' }) // übrige Entnahme: von oben, halbe Schicht b
    let r = rechnung(s)
    expect(r.zeilen[0].status).toBe('abgetragen')
    expect(r.zeilen[0].rest_m).toBe(0)
    expect(r.zeilen[1].status).toBe('angebrochen')
    expect(r.zeilen[1].allg_kg_ts).toBeCloseTo(480, 6)
    // leere Schicht a entfernen
    const b = lagerUebersicht(s)[0]
    s.put('lagerorte', { id: 'o1', plan: leereSchichtEntfernen(b.ort.plan!, 'bx', 'a', r.zeilen[0].allg_kg_ts) })
    r = rechnung(s)
    expect(r.zeilen.map((z) => z.schnitt)).toEqual(['b'])
    expect(r.zeilen[0].rest_m).toBeCloseTo(0.625, 3) // unverändert
    expect(r.hinweise.join(' ')).not.toMatch(/mehr/)
  })
  it('entfernte Schicht verschiebt den Pool der übrigen Entnahmen nicht', async () => {
    const s = await betrieb()
    s.put('stock_entnahmen', { id: 'f1', bis: '2026-12-10', tage: 7, kg: 960, bezug: 'ts', lagerort_id: 'o1' }) // ganze oberste Schicht b
    const r = rechnung(s)
    expect(r.zeilen[1].status).toBe('abgetragen')
    expect(r.zeilen[1].allg_kg_ts).toBeCloseTo(960, 6)
    const b = lagerUebersicht(s)[0]
    s.put('lagerorte', { id: 'o1', plan: leereSchichtEntfernen(b.ort.plan!, 'bx', 'b', r.zeilen[1].allg_kg_ts) })
    const r2 = rechnung(s)
    expect(r2.zeilen).toHaveLength(1)
    expect(r2.zeilen[0].status).toBe('voll') // ohne abgetragen_kg_ts wäre Schicht a jetzt leer
    expect(lagerUebersicht(s)[0].ort.plan!.elemente[0].abgetragen_kg_ts).toBe(960)
  })
  it('Umlagerung ohne Behälter zählt im Pool der Entnahmen (wie bisher)', async () => {
    const s = await betrieb()
    umlagern(s, { quelle_element: null, kg: 960, bezug: 'ts' })
    const r = rechnung(s)
    expect(r.zeilen[1].status).toBe('abgetragen') // Entnahme oben
    expect(r.zeilen[0].status).toBe('voll')
  })
})

describe('Pressen: Ballen im Plan', () => {
  it('Stapel zu höchstens 3, Charge und Entnahme gesetzt, kg gesamt = Anzahl × kg je Ballen', () => {
    const plan: LagerPlan = { breite_m: 10, tiefe_m: 6, bild: null, elemente: [] }
    const r = ballenAnlegen(plan, { anzahl: 7, art: 'rund' }, [{ schnitt: 'a', anzahl: 7 }], 'e1')
    expect(r.angelegt).toBe(7)
    expect(r.ohnePlatz).toBe(0)
    expect(r.plan.elemente.map((e) => e.lagen)).toEqual([3, 3, 1])
    expect(r.plan.elemente.every((e) => e.typ === 'rundballen' && e.schnitt === 'a' && e.aus_entnahme === 'e1' && e.b === 1.25)).toBe(true)
    expect(ballenKg({ anzahl: 12, art: 'rund', kg_je_ballen: 200 })).toBe(2400)
    expect(ballenKg({ anzahl: 12, art: 'rund' })).toBeNull()
    expect(gleichVerteilen(7, 2)).toEqual([4, 3])
  })
  it('ohne Platz: was nicht passt, wird gezählt und nicht überlappend gelegt', () => {
    const plan: LagerPlan = { breite_m: 2, tiefe_m: 2, bild: null, elemente: [] }
    const r = ballenAnlegen(plan, { anzahl: 10, art: 'rund' }, [{ schnitt: 'a', anzahl: 10 }], 'e1')
    expect(r.angelegt).toBe(3)
    expect(r.ohnePlatz).toBe(7)
    expect(r.plan.elemente).toHaveLength(1)
  })
  it('Quaderballen mit eigenem Mass', () => {
    const plan: LagerPlan = { breite_m: 10, tiefe_m: 6, bild: null, elemente: [] }
    const r = ballenAnlegen(plan, { anzahl: 2, art: 'quader', laenge_m: 2.4, breite_m: 1.2 }, [{ schnitt: 'a', anzahl: 2 }], 'e1')
    expect(r.plan.elemente[0]).toMatchObject({ typ: 'quaderballen', b: 2.4, t: 1.2, lagen: 2 })
  })
  it('Speichern legt die Ballen im Plan des Zielorts an, Bestand und Legende stimmen, Löschen nimmt sie wieder weg', async () => {
    const s = await betrieb()
    const r = umlagern(s, { ziel_ort: 'o2', kg: null, ballen: { anzahl: 5, art: 'rund', durchmesser_m: 1.25, kg_je_ballen: 200 } })
    expect(r).toMatchObject({ ballen_angelegt: 5, ballen_ohne_platz: 0, meldung: null })
    const e = s.get('stock_entnahmen', r.id)!
    expect(e).toMatchObject({ art: 'umgelagert', kg: 1000, bezug: 'fs', lagerort_id: 'o1', ziel_lagerort_id: 'o2', quelle_element: 'bx', chargen: ['a'] })
    const [o1, o2] = lagerUebersicht(s)
    expect(o2.umgelagert_ein_kg_ts).toBeCloseTo(600, 6) // 1000 kg × 60 %
    expect(o1.umgelagert_aus_kg_ts).toBeCloseTo(600, 6)
    const els = o2.ort.plan!.elemente
    expect(els.map((x) => x.lagen)).toEqual([3, 2])
    expect(els.every((x) => x.schnitt === 'a' && x.aus_entnahme === r.id)).toBe(true)
    expect(planSchnitte(s, o2).map((x) => x.id)).toEqual(['a']) // Charge zählt im Plan des Zielorts
    expect(ballenDetail(s, els[0])).toMatch(/Charge: Schnitt Matte vom 01\.06\.2026 \(TS 60 %, NEL 5,60 MJ\), gepresst am 02\.12\.2026 aus Box 1 \(Heustock\)/)
    // Ballen sind im Plan wie andere Elemente verschiebbar: gespeicherte Form übersteht das Bereinigen
    expect(planBereinigen(o2.ort.plan).plan!.elemente.every((x) => x.aus_entnahme === r.id)).toBe(true)
    expect(umlagerungLoeschen(s, r.id)).toBe(5)
    expect(lagerUebersicht(s)[1].ort.plan!.elemente).toHaveLength(0)
    expect(lagerUebersicht(s)[0].bestand_kg_ts).toBeCloseTo(1920, 6)
  })
  it('Zielort ohne Plan: nur die Zuordnung, nichts angelegt', async () => {
    const s = await betrieb()
    const r = umlagern(s, { ziel_ort: 'o3', kg: null, ballen: { anzahl: 4, art: 'quader', kg_je_ballen: 300 } })
    expect(r.ballen_angelegt).toBe(0)
    expect(lagerUebersicht(s)[2].umgelagert_ein_kg_ts).toBeCloseTo(720, 6)
  })
})

describe('Umlagern: Rückverfolgung', () => {
  it('wo die Charge heute liegt: Behälter, Schicht und was gepresst wurde', async () => {
    const s = await betrieb()
    umlagern(s, { ziel_ort: 'o2', kg: null, ballen: { anzahl: 5, art: 'rund', kg_je_ballen: 200 } })
    const z = chargeLagerung(s, 'a')
    expect(z).toHaveLength(1)
    expect(chargeText(z[0])).toBe('Heustock, Box 1 (Schicht 1) – davon 5 Rundballen gepresst am 02.12., Ballenlager Ost')
    expect(chargeText(chargeLagerung(s, 'b')[0])).toBe('Heustock, Box 1 (Schicht 2)')
    expect(chargeLagerung(s, 'gibt-es-nicht')).toEqual([])
  })
})

describe('Umlagern: alte Daten', () => {
  it('Entnahmen ohne Art sind verfüttert; Pläne ohne neue Felder bleiben gleich; ungültige neue Felder fallen weg', async () => {
    const s = await betrieb()
    s.put('stock_entnahmen', { id: 'alt', bis: '2026-12-10', tage: 7, kg: 100, bezug: 'ts', lagerort_id: 'o1' })
    expect(istUmlagerung(s.get('stock_entnahmen', 'alt')!)).toBe(false)
    const o1 = lagerUebersicht(s)[0]
    expect(o1.entnommen_kg_ts).toBe(100)
    expect(o1.umlagerungen_aus).toEqual([])
    const alt = { breite_m: 8, tiefe_m: 6, bild: null, elemente: [box()] }
    expect(planBereinigen(alt).plan).toEqual(alt)
    const roh = { ...alt, elemente: [box({ abgetragen_kg_ts: -5 }), { id: 'r', typ: 'rundballen', x: 5, y: 0, b: 1.25, t: 1.25, drehung: 0, lagen: 2, name: null, schnitt: 'a', aus_entnahme: 42 }, { id: 'q', typ: 'rundballen', x: 6.5, y: 0, b: 1.25, t: 1.25, drehung: 0, lagen: 1, name: null, schnitt: 'a', aus_entnahme: 'e9' }] }
    const els = planBereinigen(roh).plan!.elemente
    expect(els[0].abgetragen_kg_ts).toBeUndefined()
    expect(els[1].aus_entnahme).toBeUndefined()
    expect(els[2].aus_entnahme).toBe('e9')
  })
  it('die Sicherung gibt die neuen Felder unverändert weiter', async () => {
    const s = await betrieb()
    const r = umlagern(s, { ziel_ort: 'o2', kg: null, ballen: { anzahl: 2, art: 'rund', kg_je_ballen: 200 } })
    const snap = JSON.parse(JSON.stringify(s.snapshot())) as ReturnType<typeof emptySnapshot>
    const e = snap.stock_entnahmen.find((x) => x.id === r.id)!
    expect(e).toMatchObject({ art: 'umgelagert', quelle_element: 'bx', chargen: ['a'], ziel_lagerort_id: 'o2', ballen: { anzahl: 2, art: 'rund', kg_je_ballen: 200 } })
    expect(snap.lagerorte.find((x) => x.id === 'o2')!.plan!.elemente[0].aus_entnahme).toBe(r.id)
  })
})

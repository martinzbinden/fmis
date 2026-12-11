// Grundriss eines Lagerorts (seit 0.54): Boxen, Rundballen und Quaderballen als Rechtecke auf einer Grundfläche in Metern.
// Seit 0.55 dazu die Behälter Hochsilo, Betonsilo, Siloschlauch und Fahrsilo, die Reihe entlang einer Linie und die Lage der
// Fläche auf der Landkarte (Luftbild, siehe lib/luftbild.ts).
// Rein rechnerisch, ohne React (testbar); gezeichnet wird in components/LagerPlanAnsicht.tsx und LagerPlanBearbeiten.tsx.
// Alle Änderungen liefern einen NEUEN Plan; der alte bleibt unverändert (Rückgängig = alten Plan zurückholen).
//
// Form (im Feld `plan` der Zeile in `lagerorte`, siehe Typ LagerPlan in types.ts):
//   Lage und Grösse sind Mass auf dem Plan: (x, y) ist die linke obere Ecke des Rechtecks, b × t seine Breite und Tiefe NACH dem
//   Drehen (Rundballen: b = Durchmesser, t = b). `drehung` (0 oder 90) merkt sich nur, wie ein Element liegt; «drehen» tauscht
//   b und t um den Mittelpunkt. Ballen = Σ `lagen` (so viele liegen an der Stelle übereinander).
//   Rund sind Rundballen, Hochsilo und Betonsilo (b = Durchmesser, t = b). Behälter (Box, Silos, Siloschlauch, Fahrsilo) tragen einen
//   Namen, eine freiwillige Höhe `hoehe_m` (Volumen = nur Geometrie) und können mehrere Schnitte enthalten (`schnitte`).
// Grenzen: Plan höchstens 200 × 200 m, höchstens 400 Elemente, 1–9 Lagen. Beim Laden wird bereinigt (planBereinigen), nie abgebrochen.

import type { Store } from '../db/store'
import type { LagerBelueftung, LagerDichteTyp, LagerEntnahme, LagerPlan, LagerPlanElement, LagerPlanLage, LagerPlanTyp, LagerSchicht } from '../types'
import type { LagerBestand } from './lager'
import { lv95ToWgs84 } from './lv95'
import { belueftungBereinigen } from './belueftung'

export type { LagerDichteTyp, LagerEntnahme, LagerPlan, LagerPlanElement, LagerPlanLage, LagerPlanTyp, LagerSchicht } from '../types'

export const PLAN_TYPEN: LagerPlanTyp[] = ['rundballen', 'quaderballen', 'box', 'hochsilo', 'betonsilo', 'siloschlauch', 'fahrsilo']
export const PLAN_TYP_LABEL: Record<LagerPlanTyp, string> = {
  box: 'Box',
  rundballen: 'Rundballen',
  quaderballen: 'Quaderballen',
  hochsilo: 'Hochsilo',
  betonsilo: 'Betonsilo',
  siloschlauch: 'Siloschlauch',
  fahrsilo: 'Fahrsilo',
}
/** Mehrzahl für die Zählung */
export const PLAN_TYP_PLURAL: Record<LagerPlanTyp, string> = {
  box: 'Boxen',
  rundballen: 'Rundballen',
  quaderballen: 'Quaderballen',
  hochsilo: 'Hochsilos',
  betonsilo: 'Betonsilos',
  siloschlauch: 'Siloschläuche',
  fahrsilo: 'Fahrsilos',
}
/** Behälter: tragen Namen, Höhe und mehrere Schnitte; sie haben keine Lagen */
export const BEHAELTER_TYPEN: LagerPlanTyp[] = ['box', 'hochsilo', 'betonsilo', 'siloschlauch', 'fahrsilo']
export const istBehaelter = (t: LagerPlanTyp): boolean => BEHAELTER_TYPEN.includes(t)
export const istBallen = (t: LagerPlanTyp): boolean => t === 'rundballen' || t === 'quaderballen'
/** Runde Elemente: b = Durchmesser, t = b */
export const istRund = (t: LagerPlanTyp): boolean => t === 'rundballen' || t === 'hochsilo' || t === 'betonsilo'
/** Behälter ohne Höhe: der Siloschlauch rechnet Länge × Querschnitt */
const TYPEN_BEKANNT = new Set<string>(PLAN_TYPEN)
/**
 * Höchste Zahl Schnitte (Schichten) in einem Behälter. Seit 0.56 12 statt 6: ein Betrieb mit vier Schnitten auf drei Parzellen
 * füllt ein Fahrsilo oder einen Siloschlauch leicht mit zehn und mehr Schichten; die Zeile bleibt winzig (je Schicht rund 60 Byte).
 */
export const MAX_SCHNITTE_BEHAELTER = 12
/** Höchste Dichte (kg TS/m³) und Dicke/Länge (m) einer Schicht, die beim Laden noch gilt (Schutz vor kaputten Eingaben) */
export const DICHTE_MAX = 1000
export const DICKE_MAX_M = 200
export const HOEHE_MAX_M = 100

/** Raster-Fang beim Verschieben und Ziehen (m) */
export const RASTER_M = 0.1
/** Vorgabe der Grundfläche (m), im Plan änderbar */
export const VORGABE_FLAECHE = { breite_m: 12, tiefe_m: 8 }
export const FLAECHE_MIN_M = 1
export const FLAECHE_MAX_M = 200
export const MASS_MIN_M = 0.3
export const MAX_ELEMENTE = 400
export const MAX_LAGEN = 9

/**
 * Vorgabemasse der Elemente (m), im Bearbeiten je Element änderbar. ANNAHME, ZU PRÜFEN: Rundballen Ø 1,25 m (wie im
 * Richtwertkatalog der Ballen); Quaderballen 2,0 × 1,2 m (Länge × Breite wie im Richtwertkatalog der
 * Ballen, `weideleistung-kennwerte.ts`; andere Formate von Hand); Box 4 × 4 m (Gruppenbox oder Futterlager, je nach Betrieb sehr verschieden).
 * Die eigenen Ballenarten im Store führen nur das Gewicht, keine Masse; sie lassen sich hier nicht verwenden.
 * Seit 0.55 (alle Annahme, zu prüfen, je Element änderbar): Hochsilo Ø 3,5 m, Betonsilo Ø 5 m, Siloschlauch 60 × 2,7 m
 * (Länge × Durchmesser), Fahrsilo 30 × 8 m (Länge × Breite).
 */
export const VORGABE_MASSE: Record<LagerPlanTyp, { b: number; t: number }> = {
  rundballen: { b: 1.25, t: 1.25 },
  quaderballen: { b: 2.0, t: 1.2 },
  box: { b: 4, t: 4 },
  hochsilo: { b: 3.5, t: 3.5 },
  betonsilo: { b: 5, t: 5 },
  siloschlauch: { b: 60, t: 2.7 },
  fahrsilo: { b: 30, t: 8 },
}

/**
 * Rundballen-Durchmesser als Vorgabe des Betriebs (seit 0.61, Betriebseinstellung, geht mit Sicherung und Cloud mit).
 * Fehlt sie oder ist sie ausserhalb 0,8–2,0 m, gilt `VORGABE_MASSE.rundballen` (1,25 m). Gilt für neue Ballen im Grundriss
 * und im Dialog «Umlagern / pressen»; vorhandene Ballen behalten ihr Mass.
 */
export const RUNDBALLEN_D_KEY = 'rundballen_durchmesser_m'
export const RUNDBALLEN_D_MIN = 0.8
export const RUNDBALLEN_D_MAX = 2.0
export function rundballenDurchmesser(wert: unknown): number {
  const v = typeof wert === 'number' ? wert : typeof wert === 'string' ? Number(wert.replace(',', '.')) : NaN
  return Number.isFinite(v) && v >= RUNDBALLEN_D_MIN && v <= RUNDBALLEN_D_MAX ? rund2(v) : VORGABE_MASSE.rundballen.b
}

/** Vorgabemasse einer Art mit dem Rundballen-Durchmesser des Betriebs */
export function vorgabeMasse(typ: LagerPlanTyp, rundD: number = VORGABE_MASSE.rundballen.b): { b: number; t: number } {
  return typ === 'rundballen' ? { b: rundD, t: rundD } : VORGABE_MASSE[typ]
}

/** Farben der Schnitte (unterscheidbar, hell genug für dunkle Schrift); ohne Schnitt grau. Der Plan trägt zusätzlich die Nummer. */
export const SCHNITT_FARBEN = ['#f2b25c', '#7cc4ee', '#6fd3a8', '#efe36a', '#e2a0c5', '#a9b8ff', '#f0997a', '#b5e07a']
export const OHNE_SCHNITT_FARBE = '#d1d5db'
export const schnittFarbe = (index: number): string => (index < 0 ? OHNE_SCHNITT_FARBE : SCHNITT_FARBEN[index % SCHNITT_FARBEN.length])

const EPS = 1e-6
export const rund2 = (v: number): number => Math.round(v * 100) / 100
/** auf das Raster einrasten (ohne Gleitkomma-Rest) */
export const fang = (v: number, raster = RASTER_M): number => rund2(Math.round(v / raster + EPS) * raster)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const zw = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)
/** Grad auf 0 bis unter 360, auf 0,1° gerundet */
export const gradNormal = (g: number): number => {
  const r = Math.round((((g % 360) + 360) % 360) * 10) / 10
  return r >= 360 ? 0 : r
}

export function planNeu(breite_m = VORGABE_FLAECHE.breite_m, tiefe_m = VORGABE_FLAECHE.tiefe_m): LagerPlan {
  return { breite_m: zw(rund2(breite_m), FLAECHE_MIN_M, FLAECHE_MAX_M), tiefe_m: zw(rund2(tiefe_m), FLAECHE_MIN_M, FLAECHE_MAX_M), bild: null, elemente: [] }
}

export const planGleich = (a: LagerPlan | null | undefined, b: LagerPlan | null | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

// ---------- Prüfen und bereinigen ----------

export interface PlanBereinigt {
  plan: LagerPlan | null
  /** Elemente, die nicht gerettet werden konnten (unbekannter Typ, keine Zahlen) */
  verworfen: number
  /** Elemente und Werte, die korrigiert wurden (zurück in die Fläche, Grösse oder Lagen begrenzt) */
  korrigiert: number
}

/**
 * Prüft einen gespeicherten Plan (aus IndexedDB, Sicherung oder Cloud) und liefert einen gültigen: ungültige Flächenmasse
 * werden zur Vorgabe, Elemente mit unbekanntem Typ oder ohne Zahlen fallen weg, alle anderen kommen in die Fläche. Ohne Objekt: null.
 */
export function planBereinigen(raw: unknown): PlanBereinigt {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { plan: null, verworfen: 0, korrigiert: 0 }
  const r = raw as Record<string, unknown>
  let korrigiert = 0
  let verworfen = 0
  const flaeche = (v: unknown, vorgabe: number) => {
    if (!num(v) || v < FLAECHE_MIN_M) {
      korrigiert++
      return vorgabe
    }
    if (v > FLAECHE_MAX_M) {
      korrigiert++
      return FLAECHE_MAX_M
    }
    return rund2(v)
  }
  const breite = flaeche(r.breite_m, VORGABE_FLAECHE.breite_m)
  const tiefe = flaeche(r.tiefe_m, VORGABE_FLAECHE.tiefe_m)
  const bild = typeof r.bild === 'string' && r.bild.startsWith('data:image/') ? r.bild : null
  const quelle = bild && (r.bild_quelle === 'swisstopo' || r.bild_quelle === 'eigen') ? r.bild_quelle : null
  const lageRoh = r.lage && typeof r.lage === 'object' && !Array.isArray(r.lage) ? (r.lage as Record<string, unknown>) : null
  const lage = lageRoh && num(lageRoh.e) && num(lageRoh.n) && num(lageRoh.drehung_grad) ? { e: lageRoh.e, n: lageRoh.n, drehung_grad: gradNormal(lageRoh.drehung_grad) } : null
  const elemente: LagerPlanElement[] = []
  const ids = new Set<string>()
  const liste = Array.isArray(r.elemente) ? r.elemente : []
  for (const e of liste) {
    if (!e || typeof e !== 'object') {
      verworfen++
      continue
    }
    const x = e as Record<string, unknown>
    const typ = x.typ
    if (typeof typ !== 'string' || !TYPEN_BEKANNT.has(typ) || !num(x.x) || !num(x.y) || !num(x.b) || !num(x.t) || elemente.length >= MAX_ELEMENTE) {
      verworfen++
      continue
    }
    let b = zw(x.b, MASS_MIN_M, breite)
    let t = zw(x.t, MASS_MIN_M, tiefe)
    if (istRund(typ as LagerPlanTyp)) {
      t = b = Math.min(b, tiefe)
    }
    const px = zw(x.x, 0, breite - b)
    const py = zw(x.y, 0, tiefe - t)
    const behaelter = istBehaelter(typ as LagerPlanTyp)
    const lagen = behaelter ? 1 : num(x.lagen) && Number.isInteger(x.lagen) && x.lagen >= 1 && x.lagen <= MAX_LAGEN ? x.lagen : 1
    if (px !== x.x || py !== x.y || b !== x.b || t !== x.t || (!behaelter && lagen !== (num(x.lagen) ? x.lagen : 1))) korrigiert++
    let id = typeof x.id === 'string' && x.id && !ids.has(x.id) ? x.id : ''
    if (!id) id = `e${elemente.length + 1}-${Math.random().toString(36).slice(2, 7)}`
    ids.add(id)
    const el: LagerPlanElement = {
      id,
      typ: typ as LagerPlanTyp,
      x: rund2(px),
      y: rund2(py),
      b: rund2(b),
      t: rund2(t),
      drehung: x.drehung === 90 || x.drehung === 270 ? 90 : 0,
      lagen,
      name: typeof x.name === 'string' && x.name.trim() ? x.name.trim().slice(0, 40) : null,
      schnitt: typeof x.schnitt === 'string' && x.schnitt ? x.schnitt : null,
    }
    if (behaelter) {
      if (num(x.hoehe_m) && x.hoehe_m > 0) el.hoehe_m = rund2(Math.min(x.hoehe_m, HOEHE_MAX_M))
      const liste = Array.isArray(x.schnitte) ? [...new Set(x.schnitte.filter((q): q is string => typeof q === 'string' && q !== ''))].slice(0, MAX_SCHNITTE_BEHAELTER) : []
      if (liste.length) {
        el.schnitte = liste
        el.schnitt = liste[0]
      }
      // seit 0.56: Futterschichten; sie bestimmen Menge und Reihenfolge von `schnitte`. Felder nur, wenn da (Pläne aus 0.55 bleiben gleich)
      const schichten = schichtenBereinigen(x.schichten)
      if (schichten.length) {
        el.schichten = schichten
        el.schnitte = schichten.map((q) => q.schnitt)
        el.schnitt = schichten[0].schnitt
      }
      if (x.entnahme === 'oben' || x.entnahme === 'unten' || x.entnahme === 'stirn') el.entnahme = x.entnahme
      if (x.dichte_typ === 'loose_l' || x.dichte_typ === 'loose_m' || x.dichte_typ === 'loose_h' || x.dichte_typ === 'bales') el.dichte_typ = x.dichte_typ
      if (num(x.dichte_kg_ts_m3) && x.dichte_kg_ts_m3 > 0) el.dichte_kg_ts_m3 = Math.round(Math.min(x.dichte_kg_ts_m3, DICHTE_MAX) * 10) / 10
      // seit 0.57: Heubelüftung, nur an Boxen
      if (typ === 'box') {
        const bel = belueftungBereinigen(x.belueftung)
        if (bel) el.belueftung = bel
      }
      // seit 0.58: kg TS entfernter, abgetragener Schichten
      if (num(x.abgetragen_kg_ts) && x.abgetragen_kg_ts > 0) el.abgetragen_kg_ts = Math.round(x.abgetragen_kg_ts * 10) / 10
    } else if (typeof x.aus_entnahme === 'string' && x.aus_entnahme) {
      // seit 0.58: Ballen, die beim Umlagern gepresst wurden
      el.aus_entnahme = x.aus_entnahme
    }
    elemente.push(el)
  }
  const plan: LagerPlan = { breite_m: breite, tiefe_m: tiefe, bild, elemente }
  // freiwillige Felder nur, wenn da: Pläne aus 0.54 bleiben unverändert
  if (quelle) plan.bild_quelle = quelle
  if (lage) plan.lage = lage
  return { plan, verworfen, korrigiert }
}

/** Schichten aus gespeicherten Daten: nur Objekte mit Schnitt-ID, ohne Doppelte, höchstens MAX_SCHNITTE_BEHAELTER; ungültige Dicke (≤ 0, keine Zahl) fällt weg, die Schicht bleibt */
function schichtenBereinigen(raw: unknown): LagerSchicht[] {
  if (!Array.isArray(raw)) return []
  const aus: LagerSchicht[] = []
  const ids = new Set<string>()
  for (const q of raw) {
    if (aus.length >= MAX_SCHNITTE_BEHAELTER) break
    if (!q || typeof q !== 'object') continue
    const r = q as Record<string, unknown>
    if (typeof r.schnitt !== 'string' || !r.schnitt || ids.has(r.schnitt)) continue
    ids.add(r.schnitt)
    aus.push(num(r.dicke_m) && r.dicke_m > 0 ? { schnitt: r.schnitt, dicke_m: rund2(Math.min(r.dicke_m, DICKE_MAX_M)) } : { schnitt: r.schnitt })
  }
  return aus
}

// ---------- Einzelne Elemente ----------

const mitElement = (plan: LagerPlan, id: string, f: (e: LagerPlanElement) => LagerPlanElement): LagerPlan => ({ ...plan, elemente: plan.elemente.map((e) => (e.id === id ? f(e) : e)) })
export const elementSuchen = (plan: LagerPlan, id: string | null): LagerPlanElement | null => (id ? (plan.elemente.find((e) => e.id === id) ?? null) : null)

/** Lage so verschieben, dass das Rechteck ganz in der Fläche bleibt */
export function inFlaeche(plan: Pick<LagerPlan, 'breite_m' | 'tiefe_m'>, x: number, y: number, b: number, t: number): { x: number; y: number } {
  return { x: rund2(zw(x, 0, Math.max(0, plan.breite_m - b))), y: rund2(zw(y, 0, Math.max(0, plan.tiefe_m - t))) }
}

/** Element an die Stelle (x, y) setzen: Raster-Fang, in der Fläche halten */
export function elementVerschieben(plan: LagerPlan, id: string, x: number, y: number, raster = RASTER_M): LagerPlan {
  return mitElement(plan, id, (e) => ({ ...e, ...inFlaeche(plan, fang(x, raster), fang(y, raster), e.b, e.t) }))
}

/** Um (dx, dy) Meter verschieben (Pfeiltasten), mit Raster-Fang */
export const elementRuecken = (plan: LagerPlan, id: string, dx: number, dy: number): LagerPlan => {
  const e = elementSuchen(plan, id)
  return e ? elementVerschieben(plan, id, e.x + dx, e.y + dy) : plan
}

/** Grösse ändern (m, auf 1 cm gerundet, nicht kleiner als 0,3 m, nicht grösser als die Fläche); Rundballen bleiben rund. Die obere linke Ecke bleibt. */
export function elementGroesse(plan: LagerPlan, id: string, b: number, t: number): LagerPlan {
  return mitElement(plan, id, (e) => {
    let nb = zw(rund2(num(b) ? b : e.b), MASS_MIN_M, plan.breite_m)
    let nt = zw(rund2(num(t) ? t : e.t), MASS_MIN_M, plan.tiefe_m)
    if (istRund(e.typ)) nt = nb = Math.min(nb, nt, plan.breite_m, plan.tiefe_m)
    return { ...e, b: nb, t: nt, ...inFlaeche(plan, e.x, e.y, nb, nt) }
  })
}

/** Um 90° drehen: b und t tauschen, um den Mittelpunkt; danach Raster und Fläche. Rundballen bleiben gleich (nur `drehung` wechselt nicht). */
export function elementDrehen(plan: LagerPlan, id: string): LagerPlan {
  return mitElement(plan, id, (e) => {
    if (istRund(e.typ)) return e
    const mx = e.x + e.b / 2
    const my = e.y + e.t / 2
    const nb = Math.min(e.t, plan.breite_m)
    const nt = Math.min(e.b, plan.tiefe_m)
    return { ...e, b: nb, t: nt, drehung: e.drehung === 90 ? 0 : 90, ...inFlaeche(plan, fang(mx - nb / 2), fang(my - nt / 2), nb, nt) }
  })
}

export function elementLagen(plan: LagerPlan, id: string, lagen: number): LagerPlan {
  return mitElement(plan, id, (e) => ({ ...e, lagen: zw(Math.round(num(lagen) ? lagen : 1), 1, MAX_LAGEN) }))
}

export const elementName = (plan: LagerPlan, id: string, name: string): LagerPlan => mitElement(plan, id, (e) => ({ ...e, name: name.trim() ? name.slice(0, 40) : null }))
export const elementSchnitt = (plan: LagerPlan, id: string, schnitt: string | null): LagerPlan => mitElement(plan, id, (e) => ({ ...e, schnitt: schnitt || null }))

/** Schnitte eines Elements: bei Behältern `schnitte`, sonst (und bei alten Plänen) der eine `schnitt` */
export const elementSchnitte = (e: Pick<LagerPlanElement, 'schnitt' | 'schnitte'>): string[] => (e.schnitte && e.schnitte.length ? e.schnitte : e.schnitt ? [e.schnitt] : [])

/**
 * Schnitte eines Behälters setzen (Reihenfolge der Liste, ohne Doppelte); `schnitt` bleibt der erste, für alte Leser.
 * Hat der Behälter schon Schichten (seit 0.56), bleiben die Dicken der Schnitte, die bleiben; neue Schnitte kommen ohne Dicke.
 */
export function elementSchnitteSetzen(plan: LagerPlan, id: string, ids: string[]): LagerPlan {
  const liste = [...new Set(ids.filter(Boolean))].slice(0, MAX_SCHNITTE_BEHAELTER)
  return mitElement(plan, id, (e) => {
    if (!istBehaelter(e.typ)) return e
    const { schnitte: _alt, schichten: _s, ...rest } = e
    void _alt
    void _s
    if (!liste.length) return { ...rest, schnitt: null }
    const neu: LagerPlanElement = { ...rest, schnitte: liste, schnitt: liste[0] }
    if (e.schichten) {
      const dicke = new Map(e.schichten.map((q) => [q.schnitt, q.dicke_m]))
      neu.schichten = liste.map((q) => (dicke.get(q) != null ? { schnitt: q, dicke_m: dicke.get(q) } : { schnitt: q }))
    }
    return neu
  })
}

// ---------- Futterschichten (seit 0.56) ----------

/** Schichten eines Behälters in Füllreihenfolge (erste = unten bzw. hinten): `schichten`, sonst (alte Pläne) aus `schnitte` ohne Dicke */
export const elementSchichten = (e: Pick<LagerPlanElement, 'schnitt' | 'schnitte' | 'schichten'>): LagerSchicht[] =>
  e.schichten && e.schichten.length ? e.schichten : elementSchnitte(e).map((q) => ({ schnitt: q }))

/**
 * Schichten eines Behälters setzen: Reihenfolge, Dicken. `schnitte` und `schnitt` folgen daraus (gleiche Menge, gleiche Reihenfolge).
 * Doppelte, leere IDs und ungültige Dicken (≤ 0) fallen weg; höchstens MAX_SCHNITTE_BEHAELTER.
 */
export function elementSchichtenSetzen(plan: LagerPlan, id: string, schichten: LagerSchicht[]): LagerPlan {
  const liste = schichtenBereinigen(schichten)
  return mitElement(plan, id, (e) => {
    if (!istBehaelter(e.typ)) return e
    const { schnitte: _a, schichten: _b, ...rest } = e
    void _a
    void _b
    return liste.length ? { ...rest, schichten: liste, schnitte: liste.map((q) => q.schnitt), schnitt: liste[0].schnitt } : { ...rest, schnitt: null }
  })
}

/** Eine Schicht um `delta` Plätze in der Füllreihenfolge verschieben (−1 = früher gefüllt, +1 = später); am Rand bleibt sie */
export function schichtVerschieben(plan: LagerPlan, id: string, schnitt: string, delta: number): LagerPlan {
  const e = elementSuchen(plan, id)
  if (!e) return plan
  const l = [...elementSchichten(e)]
  const i = l.findIndex((q) => q.schnitt === schnitt)
  const j = i + Math.sign(delta)
  if (i < 0 || j < 0 || j >= l.length) return plan
  ;[l[i], l[j]] = [l[j], l[i]]
  return elementSchichtenSetzen(plan, id, l)
}

/** Dicke einer Schicht von Hand setzen (m); null oder ungültig = zurück auf die Schätzung */
export function schichtDickeSetzen(plan: LagerPlan, id: string, schnitt: string, dicke: number | null): LagerPlan {
  const e = elementSuchen(plan, id)
  if (!e) return plan
  const gueltig = dicke != null && num(dicke) && dicke > 0
  return elementSchichtenSetzen(
    plan,
    id,
    elementSchichten(e).map((q) => (q.schnitt !== schnitt ? q : gueltig ? { schnitt, dicke_m: rund2(Math.min(dicke, DICKE_MAX_M)) } : { schnitt })),
  )
}

/** Schichten nach Datum des Schnitts ordnen (älteste zuerst = unten); Schnitte ohne bekanntes Datum bleiben hinten in ihrer Reihenfolge, Gleiches bleibt in der alten Reihenfolge */
export function schichtenNachDatum(plan: LagerPlan, id: string, datum: (schnitt: string) => string | null): LagerPlan {
  const e = elementSuchen(plan, id)
  if (!e) return plan
  const l = elementSchichten(e).map((q, i) => ({ q, i, d: datum(q.schnitt) }))
  l.sort((a, b) => (a.d == null && b.d == null ? a.i - b.i : a.d == null ? 1 : b.d == null ? -1 : a.d < b.d ? -1 : a.d > b.d ? 1 : a.i - b.i))
  return elementSchichtenSetzen(plan, id, l.map((x) => x.q))
}

export function elementEntnahme(plan: LagerPlan, id: string, entnahme: LagerEntnahme | null): LagerPlan {
  return mitElement(plan, id, (e) => {
    if (!istBehaelter(e.typ)) return e
    const { entnahme: _a, ...rest } = e
    void _a
    return entnahme ? { ...rest, entnahme } : rest
  })
}

export function elementDichteTyp(plan: LagerPlan, id: string, typ: LagerDichteTyp | null): LagerPlan {
  return mitElement(plan, id, (e) => {
    if (!istBehaelter(e.typ)) return e
    const { dichte_typ: _a, ...rest } = e
    void _a
    return typ ? { ...rest, dichte_typ: typ } : rest
  })
}

/** Dichte (kg TS/m³) eines Behälters; null oder ungültig = zurück auf die Vorgabe der Art */
export function elementDichte(plan: LagerPlan, id: string, dichte: number | null): LagerPlan {
  return mitElement(plan, id, (e) => {
    if (!istBehaelter(e.typ)) return e
    const { dichte_kg_ts_m3: _a, ...rest } = e
    void _a
    return dichte != null && num(dichte) && dichte > 0 ? { ...rest, dichte_kg_ts_m3: Math.round(Math.min(dichte, DICHTE_MAX) * 10) / 10 } : rest
  })
}

/** Belüftungsangaben einer Box (seit 0.57); null oder nichts Brauchbares entfernt sie */
export function elementBelueftung(plan: LagerPlan, id: string, b: LagerBelueftung | null): LagerPlan {
  return mitElement(plan, id, (e) => {
    if (e.typ !== 'box') return e
    const { belueftung: _a, ...rest } = e
    void _a
    const sauber = belueftungBereinigen(b)
    return sauber ? { ...rest, belueftung: sauber } : rest
  })
}

/** Höhe eines Behälters (m); leer oder ungültig entfernt sie */
export function elementHoehe(plan: LagerPlan, id: string, hoehe: number | null): LagerPlan {
  return mitElement(plan, id, (e) => {
    if (!istBehaelter(e.typ)) return e
    const { hoehe_m: _alt, ...rest } = e
    void _alt
    return hoehe != null && num(hoehe) && hoehe > 0 ? { ...rest, hoehe_m: rund2(Math.min(hoehe, HOEHE_MAX_M)) } : rest
  })
}

/**
 * Volumen eines Behälters in m³ (nur Geometrie, keine Umrechnung in kg oder TS): rund π r² h, Fahrsilo und Box Länge × Breite × Höhe,
 * Siloschlauch π r² × Länge (ohne Höhe). Ohne Höhe (ausser Siloschlauch) null.
 */
export function behaelterVolumen(e: Pick<LagerPlanElement, 'typ' | 'b' | 't' | 'hoehe_m'>): number | null {
  if (e.typ === 'siloschlauch') {
    const laenge = Math.max(e.b, e.t)
    const d = Math.min(e.b, e.t)
    return Math.round(Math.PI * (d / 2) ** 2 * laenge * 10) / 10
  }
  if (!istBehaelter(e.typ) || e.hoehe_m == null || !(e.hoehe_m > 0)) return null
  const flaeche = istRund(e.typ) ? Math.PI * (e.b / 2) ** 2 : e.b * e.t
  return Math.round(flaeche * e.hoehe_m * 10) / 10
}
export const elementLoeschen = (plan: LagerPlan, id: string): LagerPlan => ({ ...plan, elemente: plan.elemente.filter((e) => e.id !== id) })

const neueId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `e-${Math.random().toString(36).slice(2, 10)}`)

const ueberlappt = (a: { x: number; y: number; b: number; t: number }, b: { x: number; y: number; b: number; t: number }) =>
  a.x < b.x + b.b - EPS && b.x < a.x + a.b - EPS && a.y < b.y + b.t - EPS && b.y < a.y + a.t - EPS

/** Erste freie Stelle für ein Rechteck b × t (Suche zeilenweise in Schritten von 0,5 m); null, wenn keine frei ist */
export function freiePosition(plan: LagerPlan, b: number, t: number): { x: number; y: number } | null {
  if (b > plan.breite_m + EPS || t > plan.tiefe_m + EPS) return null
  const schritt = 0.5
  for (let y = 0; y <= plan.tiefe_m - t + EPS; y += schritt) {
    for (let x = 0; x <= plan.breite_m - b + EPS; x += schritt) {
      const r = { x: rund2(x), y: rund2(y), b, t }
      if (!plan.elemente.some((e) => ueberlappt(r, e))) return { x: r.x, y: r.y }
    }
  }
  return null
}

/** Nächster freier Name «Box n», «Hochsilo n» … (je Art gezählt) */
export function behaelterNameNeu(plan: LagerPlan, typ: LagerPlanTyp = 'box'): string {
  const benutzt = new Set(plan.elemente.filter((e) => e.name).map((e) => e.name))
  let n = 1
  while (benutzt.has(`${PLAN_TYP_LABEL[typ]} ${n}`)) n++
  return `${PLAN_TYP_LABEL[typ]} ${n}`
}
export const boxNameNeu = (plan: LagerPlan): string => behaelterNameNeu(plan, 'box')

export interface ElementOpt {
  b?: number
  t?: number
  lagen?: number
  name?: string | null
  schnitt?: string | null
  schnitte?: string[]
  hoehe_m?: number
  entnahme?: LagerEntnahme
  x?: number
  y?: number
}

function neuesElement(plan: LagerPlan, typ: LagerPlanTyp, o: ElementOpt, pos: { x: number; y: number }): LagerPlanElement {
  const v = VORGABE_MASSE[typ]
  let b = zw(rund2(o.b ?? v.b), MASS_MIN_M, plan.breite_m)
  let t = zw(rund2(o.t ?? v.t), MASS_MIN_M, plan.tiefe_m)
  if (istRund(typ)) t = b = Math.min(b, t)
  const p = inFlaeche(plan, pos.x, pos.y, b, t)
  const behaelter = istBehaelter(typ)
  const el: LagerPlanElement = {
    id: neueId(),
    typ,
    ...p,
    b,
    t,
    drehung: 0,
    lagen: behaelter ? 1 : zw(Math.round(o.lagen ?? 1), 1, MAX_LAGEN),
    name: behaelter ? (o.name === undefined ? behaelterNameNeu(plan, typ) : o.name) : null,
    schnitt: o.schnitt ?? o.schnitte?.[0] ?? null,
  }
  if (behaelter) {
    if (o.hoehe_m != null && o.hoehe_m > 0) el.hoehe_m = rund2(Math.min(o.hoehe_m, HOEHE_MAX_M))
    if (o.schnitte?.length) el.schnitte = o.schnitte.slice(0, MAX_SCHNITTE_BEHAELTER)
    if (o.entnahme) el.entnahme = o.entnahme
  }
  return el
}

/** Ein Element einfügen, an der ersten freien Stelle (oder bei `x`, `y`; ohne freie Stelle in der Mitte). Gibt den Plan und die ID zurück. */
export function elementNeu(plan: LagerPlan, typ: LagerPlanTyp, o: ElementOpt = {}): { plan: LagerPlan; id: string | null } {
  if (plan.elemente.length >= MAX_ELEMENTE) return { plan, id: null }
  const probe = neuesElement(plan, typ, o, { x: 0, y: 0 })
  const pos = num(o.x) && num(o.y) ? { x: fang(o.x), y: fang(o.y) } : (freiePosition(plan, probe.b, probe.t) ?? { x: fang((plan.breite_m - probe.b) / 2), y: fang((plan.tiefe_m - probe.t) / 2) })
  const e = neuesElement(plan, typ, o, pos)
  return { plan: { ...plan, elemente: [...plan.elemente, e] }, id: e.id }
}

/** Nächste Zahl im Namen hochzählen («Box 1» → «Box 2»); ohne Zahl «… 2» */
function naechsterName(plan: LagerPlan, name: string | null): string | null {
  if (!name) return null
  const m = /^(.*?)(\d+)$/.exec(name.trim())
  const kopf = m ? m[1] : `${name.trim()} `
  let n = m ? Number(m[2]) + 1 : 2
  const benutzt = new Set(plan.elemente.map((e) => e.name))
  while (benutzt.has(`${kopf}${n}`)) n++
  return `${kopf}${n}`.slice(0, 40)
}

/** Duplizieren: rechts daneben (Abstand 0), sonst darunter, sonst um 0,5 m versetzt; ID des Duplikats im Ergebnis */
export function elementDuplizieren(plan: LagerPlan, id: string): { plan: LagerPlan; id: string | null } {
  const e = elementSuchen(plan, id)
  if (!e || plan.elemente.length >= MAX_ELEMENTE) return { plan, id: null }
  const passt = (x: number, y: number) => x >= -EPS && y >= -EPS && x + e.b <= plan.breite_m + EPS && y + e.t <= plan.tiefe_m + EPS
  const kand = [
    { x: e.x + e.b, y: e.y },
    { x: e.x, y: e.y + e.t },
    { x: e.x - e.b, y: e.y },
    { x: e.x, y: e.y - e.t },
  ]
  const frei = kand.find((k) => passt(k.x, k.y) && !plan.elemente.some((o) => ueberlappt({ ...k, b: e.b, t: e.t }, o)))
  const pos = frei ?? kand.find((k) => passt(k.x, k.y)) ?? inFlaeche(plan, e.x + 0.5, e.y + 0.5, e.b, e.t)
  const kopie: LagerPlanElement = { ...e, id: neueId(), ...inFlaeche(plan, fang(pos.x), fang(pos.y), e.b, e.t), name: istBehaelter(e.typ) ? naechsterName(plan, e.name) : e.name }
  return { plan: { ...plan, elemente: [...plan.elemente, kopie] }, id: kopie.id }
}

// ---------- Reihe einfügen ----------

export interface ReiheEingabe {
  typ: LagerPlanTyp
  /** Ballen je Reihe (nebeneinander in x-Richtung) */
  anzahl: number
  /** Anzahl Reihen (untereinander in y-Richtung) */
  reihen: number
  lagen?: number
  b?: number
  t?: number
  schnitt?: string | null
}

export interface ReiheErgebnis {
  plan: LagerPlan
  ids: string[]
  eingefuegt: number
  gewuenscht: number
  /** alle gewünschten sind eingefügt */
  passt: boolean
  /** Satz für die Oberfläche, wenn nicht alle passen oder die Reihe auf anderen Elementen liegt; sonst null */
  meldung: string | null
}

/**
 * n × m gleiche Elemente mit Abstand 0 in einem Rechteck. Passt es nicht in die Fläche, werden so viele Spalten und Reihen
 * eingefügt, wie passen (das Ergebnis sagt es). Das Rechteck kommt an die erste freie Stelle, sonst oben links über andere.
 */
export function reiheEinfuegen(plan: LagerPlan, o: ReiheEingabe): ReiheErgebnis {
  const v = VORGABE_MASSE[o.typ]
  let b = zw(rund2(o.b ?? v.b), MASS_MIN_M, FLAECHE_MAX_M)
  let t = zw(rund2(o.t ?? v.t), MASS_MIN_M, FLAECHE_MAX_M)
  if (istRund(o.typ)) t = b
  const cols = Math.max(1, Math.floor(num(o.anzahl) ? o.anzahl : 1))
  const rows = Math.max(1, Math.floor(num(o.reihen) ? o.reihen : 1))
  const name = PLAN_TYP_LABEL[o.typ]
  const passCols = Math.floor((plan.breite_m + EPS) / b)
  const passRows = Math.floor((plan.tiefe_m + EPS) / t)
  let c = Math.min(cols, passCols)
  let r = Math.min(rows, passRows)
  const frei = Math.max(0, MAX_ELEMENTE - plan.elemente.length)
  while (c * r > frei && (c > 1 || r > 1)) {
    if (c >= r && c > 1) c--
    else r--
  }
  if (c < 1 || r < 1 || c * r > frei) {
    return { plan, ids: [], eingefuegt: 0, gewuenscht: cols * rows, passt: false, meldung: `${name} ${b} × ${t} m passt nicht (mehr) in die Fläche; nichts eingefügt.` }
  }
  const pos = freiePosition(plan, c * b, r * t)
  const start = pos ?? { x: 0, y: 0 }
  const neu: LagerPlanElement[] = []
  let laufend = plan
  for (let j = 0; j < r; j++) {
    for (let i = 0; i < c; i++) {
      const e = neuesElement(laufend, o.typ, { b, t, lagen: o.lagen, schnitt: o.schnitt }, { x: start.x + i * b, y: start.y + j * t })
      neu.push(e)
      laufend = { ...laufend, elemente: [...laufend.elemente, e] }
    }
  }
  const alle = c * r === cols * rows
  const teile: string[] = []
  if (!alle) teile.push(`Es passen nur ${c} × ${r} = ${c * r} von ${cols} × ${rows} = ${cols * rows} ${name}; ${c * r} wurden eingefügt.`)
  if (!pos) teile.push('Es ist kein freier Platz mehr: die Reihe liegt oben links über anderen Elementen.')
  return { plan: laufend, ids: neu.map((e) => e.id), eingefuegt: c * r, gewuenscht: cols * rows, passt: alle, meldung: teile.length ? teile.join(' ') : null }
}

// ---------- Element passt nicht in die Fläche ----------

export interface ElementPasst {
  passt: boolean
  /** Vorgabemass (oder gewünschtes Mass) */
  b: number
  t: number
  /** Fläche, die gross genug wäre (nie kleiner als jetzt, höchstens 200 m) */
  flaeche: { breite_m: number; tiefe_m: number }
  /** auch die grösste Fläche reicht nicht (200 m) */
  zuGross: boolean
  /** Mass, das in die jetzige Fläche passt (Rundes bleibt rund) */
  verkleinert: { b: number; t: number }
}

/** Passt ein Element mit dem Mass (Vorgabe der Art oder `o.b`, `o.t`) in die Fläche? Sonst beide Auswege: Fläche vergrössern oder verkleinern. */
export function elementPasst(plan: Pick<LagerPlan, 'breite_m' | 'tiefe_m'>, typ: LagerPlanTyp, o: { b?: number; t?: number } = {}): ElementPasst {
  const v = VORGABE_MASSE[typ]
  const b = rund2(o.b ?? v.b)
  const t = istRund(typ) ? b : rund2(o.t ?? v.t)
  const passt = b <= plan.breite_m + EPS && t <= plan.tiefe_m + EPS
  const flaeche = { breite_m: Math.min(FLAECHE_MAX_M, Math.max(plan.breite_m, Math.ceil(b))), tiefe_m: Math.min(FLAECHE_MAX_M, Math.max(plan.tiefe_m, Math.ceil(t))) }
  const rb = istRund(typ) ? zw(Math.min(b, plan.breite_m, plan.tiefe_m), MASS_MIN_M, FLAECHE_MAX_M) : zw(Math.min(b, plan.breite_m), MASS_MIN_M, FLAECHE_MAX_M)
  return {
    passt,
    b,
    t,
    flaeche,
    zuGross: b > FLAECHE_MAX_M || t > FLAECHE_MAX_M,
    verkleinert: { b: rb, t: istRund(typ) ? rb : zw(Math.min(t, plan.tiefe_m), MASS_MIN_M, FLAECHE_MAX_M) },
  }
}

/** Fläche ändern, Elemente bleiben (Lage von links oben), was ausserhalb läge, kommt in die Fläche */
export function flaecheSetzen(plan: LagerPlan, breite_m: number, tiefe_m: number): { plan: LagerPlan; geschoben: boolean } {
  const neu = planBereinigen({ ...plan, breite_m, tiefe_m }).plan!
  const geschoben = neu.elemente.some((e, i) => e.x !== plan.elemente[i]?.x || e.y !== plan.elemente[i]?.y || e.b !== plan.elemente[i]?.b || e.t !== plan.elemente[i]?.t)
  return { plan: neu, geschoben }
}

// ---------- Reihe entlang einer Linie (seit 0.55) ----------

export type LinienTyp = 'rundballen' | 'quaderballen' | 'siloschlauch' | 'fahrsilo'
export const LINIEN_TYPEN: LinienTyp[] = ['rundballen', 'quaderballen', 'siloschlauch', 'fahrsilo']
/** Ein einzelnes Element entlang der Linie (statt einer Reihe von Ballen) */
export const linieEinzeln = (t: LagerPlanTyp): boolean => t === 'siloschlauch' || t === 'fahrsilo'
/** Linie ist nur waagrecht oder senkrecht möglich */
export const linieAchsen = (t: LagerPlanTyp): boolean => t !== 'rundballen'

export interface Punkt {
  x: number
  y: number
}

export interface LinieEingabe {
  typ: LinienTyp
  /** Anfang und Ende der gezogenen Linie auf dem Plan (m) */
  von: Punkt
  bis: Punkt
  /** Mass in Linienrichtung (Rundballen: Durchmesser; Quaderballen, Siloschlauch, Fahrsilo: Länge, bei Schlauch und Fahrsilo ersetzt die Linie sie) */
  b?: number
  /** Mass quer zur Linie (Quaderballen: Breite; Schlauch: Durchmesser; Fahrsilo: Breite) */
  t?: number
  /** Reihen nebeneinander (nur Ballen); weitere Reihen liegen rechtwinklig rechts der Linie, in Zeichenrichtung */
  reihen?: number
  lagen?: number
  schnitt?: string | null
  schnitte?: string[]
}

export interface LinieErgebnis {
  plan: LagerPlan
  elemente: LagerPlanElement[]
  ids: string[]
  /** Länge der (gegebenenfalls eingerasteten) Linie in m */
  laenge: number
  /** Stellen je Reihe, Reihen, Lagen (Ballen) */
  jeReihe: number
  reihen: number
  lagen: number
  gewuenscht: number
  eingefuegt: number
  /** Anzahl Ballen im Ergebnis (Σ Lagen) bzw. 1 für ein Element */
  summe: number
  weggelassen: number
  eingerastet: 'waagrecht' | 'senkrecht' | null
  /** Zeile vor dem Einfügen, z. B. «12 Rundballen × 2 Reihen × 2 Lagen = 48» */
  text: string
  /** Hinweise (Einrasten, Weggelassenes, Verschobenes); leer, wenn nichts zu sagen ist */
  hinweise: string[]
  /** gezeichnet wird die Linie von ... bis ... (nach dem Einrasten) */
  linie: { von: Punkt; bis: Punkt }
}

const ausserhalb = (plan: Pick<LagerPlan, 'breite_m' | 'tiefe_m'>, e: { x: number; y: number; b: number; t: number }) =>
  e.x < -EPS || e.y < -EPS || e.x + e.b > plan.breite_m + EPS || e.y + e.t > plan.tiefe_m + EPS
const zahlM = (v: number) => String(rund2(v)).replace('.', ',')

/**
 * Füllt eine gezogene Linie massstäblich. Ballen: Anzahl = Länge ÷ Mass in Linienrichtung (gerundet, mindestens 1); die Linie
 * ist die Mittellinie der ersten Reihe, weitere Reihen liegen rechtwinklig rechts davon. Rundballen folgen der Linie in jedem
 * Winkel; Quaderballen, Siloschlauch und Fahrsilo kennen nur 0° und 90°: die Linie rastet auf die nähere Achse ein.
 * Siloschlauch und Fahrsilo ergeben EIN Element mit der Länge der Linie. Nichts wird gestaucht: was nicht in die Fläche passt,
 * wird weggelassen (Ballen) bzw. das eine Element in die Fläche geschoben, und das Ergebnis sagt es.
 */
export function linieBerechnen(plan: LagerPlan, o: LinieEingabe): LinieErgebnis {
  const typ: LagerPlanTyp = o.typ
  const v = VORGABE_MASSE[typ]
  const hinweise: string[] = []
  const dxR = o.bis.x - o.von.x
  const dyR = o.bis.y - o.von.y
  let dx = dxR
  let dy = dyR
  let eingerastet: LinieErgebnis['eingerastet'] = null
  if (linieAchsen(typ)) {
    const winkel = Math.abs((Math.atan2(Math.abs(dyR), Math.abs(dxR)) * 180) / Math.PI) // 0° = waagrecht, 90° = senkrecht
    if (Math.abs(dxR) >= Math.abs(dyR)) {
      dy = 0
      eingerastet = 'waagrecht'
      if (winkel >= 1) hinweise.push(`${PLAN_TYP_LABEL[typ]} kennen nur 0° und 90°: die Linie ist waagrecht eingerastet.`)
    } else {
      dx = 0
      eingerastet = 'senkrecht'
      if (90 - winkel >= 1) hinweise.push(`${PLAN_TYP_LABEL[typ]} kennen nur 0° und 90°: die Linie ist senkrecht eingerastet.`)
    }
  }
  const laenge = Math.hypot(dx, dy)
  const ux = laenge > 0 ? dx / laenge : 1
  const uy = laenge > 0 ? dy / laenge : 0
  const linie = { von: { ...o.von }, bis: { x: rund2(o.von.x + dx), y: rund2(o.von.y + dy) } }
  const lagen = istBallen(typ) ? zw(Math.round(o.lagen ?? 1), 1, MAX_LAGEN) : 1
  const schnitte = o.schnitte?.length ? o.schnitte : o.schnitt ? [o.schnitt] : []
  const frei = Math.max(0, MAX_ELEMENTE - plan.elemente.length)
  let laufend = plan
  const neu: LagerPlanElement[] = []
  const einsetzen = (e: LagerPlanElement) => {
    neu.push(e)
    laufend = { ...laufend, elemente: [...laufend.elemente, e] }
  }
  const leer = (text: string): LinieErgebnis => ({ plan, elemente: [], ids: [], laenge, jeReihe: 0, reihen: 0, lagen, gewuenscht: 0, eingefuegt: 0, summe: 0, weggelassen: 0, eingerastet, text, hinweise, linie })

  if (linieEinzeln(typ)) {
    const quer = zw(rund2(o.t ?? v.t), MASS_MIN_M, FLAECHE_MAX_M)
    const lang = zw(rund2(laenge > 0 ? laenge : (o.b ?? v.b)), MASS_MIN_M, FLAECHE_MAX_M)
    if (frei < 1) return leer('Mehr Elemente passen nicht auf den Plan.')
    const waag = eingerastet !== 'senkrecht'
    const b = waag ? lang : quer
    const t = waag ? quer : lang
    const mx = o.von.x + dx / 2
    const my = o.von.y + dy / 2
    const wunsch = { x: rund2(mx - b / 2), y: rund2(my - t / 2) }
    const e = neuesElement(plan, typ, { b, t, schnitte: schnitte.length ? schnitte : undefined, schnitt: schnitte[0] ?? null }, wunsch)
    if (waag === false) e.drehung = 90
    if (Math.abs(e.x - wunsch.x) > 0.05 || Math.abs(e.y - wunsch.y) > 0.05) hinweise.push(`${PLAN_TYP_LABEL[typ]} wurde in die Fläche geschoben (die Linie lag am Rand).`)
    if (e.b < b - 0.005 || e.t < t - 0.005) hinweise.push(`${PLAN_TYP_LABEL[typ]} ist länger als die Fläche und wurde auf ${zahlM(e.b)} × ${zahlM(e.t)} m verkürzt.`)
    einsetzen(e)
    return {
      plan: laufend, elemente: neu, ids: [e.id], laenge: waag ? e.b : e.t, jeReihe: 1, reihen: 1, lagen: 1, gewuenscht: 1, eingefuegt: 1, summe: 1, weggelassen: 0, eingerastet, hinweise, linie,
      text: `${PLAN_TYP_LABEL[typ]} ${zahlM(e.b)} × ${zahlM(e.t)} m entlang der Linie`,
    }
  }

  // Ballen
  const rund = typ === 'rundballen'
  const laengs = zw(rund2(o.b ?? v.b), MASS_MIN_M, FLAECHE_MAX_M) // Mass in Linienrichtung bei waagrechter Linie: Breite x
  const quer = rund ? laengs : zw(rund2(o.t ?? v.t), MASS_MIN_M, FLAECHE_MAX_M)
  const waag = rund || eingerastet !== 'senkrecht'
  // Schritt entlang der Linie: bei waagrechter Linie x-Mass, bei senkrechter das y-Mass des gedrehten Ballens (= `laengs`)
  const schritt = laengs
  const querSchritt = quer
  const jeReihe = Math.max(1, Math.round(laenge / schritt))
  const reihen = Math.max(1, Math.floor(o.reihen ?? 1))
  const gewuenscht = jeReihe * reihen
  // Rechtsnormale in Bildschirmrichtung (y nach unten): (-uy, ux)
  const nx = -uy
  const ny = ux
  const kand: LagerPlanElement[] = []
  let weg = 0
  for (let j = 0; j < reihen; j++) {
    for (let i = 0; i < jeReihe; i++) {
      const cx = o.von.x + ux * schritt * (i + 0.5) + nx * querSchritt * j
      const cy = o.von.y + uy * schritt * (i + 0.5) + ny * querSchritt * j
      const b = rund ? laengs : waag ? laengs : quer
      const t = rund ? laengs : waag ? quer : laengs
      const el: LagerPlanElement = { id: neueId(), typ, x: rund2(cx - b / 2), y: rund2(cy - t / 2), b, t, drehung: waag ? 0 : 90, lagen, name: null, schnitt: schnitte[0] ?? null }
      if (ausserhalb(plan, el) || kand.length + neu.length >= frei) weg++
      else kand.push(el)
    }
  }
  for (const e of kand) einsetzen(e)
  const anzahlName = PLAN_TYP_LABEL[typ]
  const summe = neu.length * lagen
  const grund = `${jeReihe} ${anzahlName} × ${reihen} ${reihen === 1 ? 'Reihe' : 'Reihen'} × ${lagen} ${lagen === 1 ? 'Lage' : 'Lagen'}`
  const text = weg > 0 ? `${grund} = ${gewuenscht * lagen}; davon passen ${summe} in die Fläche` : `${grund} = ${summe}`
  if (weg > 0) hinweise.push(`${weg} von ${gewuenscht} Stellen liegen nicht ganz in der Fläche und wurden weggelassen.`)
  return { plan: laufend, elemente: neu, ids: neu.map((e) => e.id), laenge, jeReihe, reihen, lagen, gewuenscht, eingefuegt: neu.length, summe, weggelassen: weg, eingerastet, text, hinweise, linie }
}

// ---------- Zählung ----------

export type NeueArtenZaehlung = Record<'hochsilo' | 'betonsilo' | 'siloschlauch' | 'fahrsilo', number>
const neueArten = (): NeueArtenZaehlung => ({ hochsilo: 0, betonsilo: 0, siloschlauch: 0, fahrsilo: 0 })

export interface BehaelterZeile {
  id: string
  typ: LagerPlanTyp
  name: string
  hoehe_m: number | null
  /** m³ (nur Geometrie), null ohne Höhe */
  volumen_m3: number | null
  schnitte: string[]
}

export interface PlanZaehlung {
  rundballen: number
  quaderballen: number
  /** Rundballen + Quaderballen (Σ Lagen) */
  ballen: number
  boxen: number
  /** Silos, Siloschläuche und Fahrsilos (je Stück) */
  silos: NeueArtenZaehlung
  /** Namen aller Behälter (Box, Silos, Schlauch, Fahrsilo) in der Reihenfolge des Plans */
  boxNamen: string[]
  /** alle Behälter mit Höhe, Volumen und Schnitten */
  behaelter: BehaelterZeile[]
  /** Σ Volumen der Behälter, soweit bekannt (m³) */
  volumen_m3: number
  /** je Schnitt (und «ohne Schnitt» als null), in der Reihenfolge des ersten Auftretens; Behälter mit mehreren Schnitten zählen bei jedem */
  jeSchnitt: { schnitt: string | null; rundballen: number; quaderballen: number; ballen: number; boxen: number; silos: NeueArtenZaehlung }[]
}

export function planZaehlen(plan: LagerPlan | null | undefined): PlanZaehlung {
  const z: PlanZaehlung = { rundballen: 0, quaderballen: 0, ballen: 0, boxen: 0, silos: neueArten(), boxNamen: [], behaelter: [], volumen_m3: 0, jeSchnitt: [] }
  if (!plan) return z
  const je = new Map<string | null, PlanZaehlung['jeSchnitt'][number]>()
  const zeile = (s: string | null) => {
    const q = je.get(s) ?? { schnitt: s, rundballen: 0, quaderballen: 0, ballen: 0, boxen: 0, silos: neueArten() }
    je.set(s, q)
    return q
  }
  for (const e of plan.elemente) {
    const ids = elementSchnitte(e)
    const ziele = ids.length ? ids : [null]
    if (istBehaelter(e.typ)) {
      const vol = behaelterVolumen(e)
      z.behaelter.push({ id: e.id, typ: e.typ, name: e.name ?? PLAN_TYP_LABEL[e.typ], hoehe_m: e.hoehe_m ?? null, volumen_m3: vol, schnitte: ids })
      z.boxNamen.push(e.name ?? PLAN_TYP_LABEL[e.typ])
      if (vol != null) z.volumen_m3 = Math.round((z.volumen_m3 + vol) * 10) / 10
      if (e.typ === 'box') z.boxen++
      else z.silos[e.typ as keyof NeueArtenZaehlung]++
      for (const s of ziele) {
        const q = zeile(s)
        if (e.typ === 'box') q.boxen++
        else q.silos[e.typ as keyof NeueArtenZaehlung]++
      }
      continue
    }
    const q = zeile(ids[0] ?? null)
    if (e.typ === 'rundballen') {
      z.rundballen += e.lagen
      q.rundballen += e.lagen
    } else {
      z.quaderballen += e.lagen
      q.quaderballen += e.lagen
    }
    q.ballen += e.lagen
  }
  z.ballen = z.rundballen + z.quaderballen
  z.jeSchnitt = [...je.values()]
  return z
}

/** «24 Rundballen, 2 Boxen, 1 Hochsilo»; leerer Plan: «noch nichts eingezeichnet» */
export function zaehlText(z: Pick<PlanZaehlung, 'rundballen' | 'quaderballen' | 'boxen'> & { silos?: NeueArtenZaehlung }): string {
  const t: string[] = []
  if (z.rundballen) t.push(`${z.rundballen} Rundballen`)
  if (z.quaderballen) t.push(`${z.quaderballen} Quaderballen`)
  if (z.boxen) t.push(`${z.boxen} ${z.boxen === 1 ? 'Box' : 'Boxen'}`)
  for (const a of ['hochsilo', 'betonsilo', 'siloschlauch', 'fahrsilo'] as const) {
    const n = z.silos?.[a] ?? 0
    if (n) t.push(`${n} ${n === 1 ? PLAN_TYP_LABEL[a] : PLAN_TYP_PLURAL[a]}`)
  }
  return t.length ? t.join(', ') : 'noch nichts eingezeichnet'
}

/** Volumen für die Anzeige: «48,1 m³» */
export const volumenText = (v: number): string => `${String(v).replace('.', ',')} m³`

// ---------- Schnitte des Lagerorts ----------

export interface PlanSchnitt {
  id: string
  datum: string
  parzelle: string
  /** eingelagerte Menge in der Einheit des Schnitts (ganzer Schnitt: Ertrag) */
  menge: number | null
  einheit: string | null
  /** liegt noch im Bestand des Lagerorts (nach «leer seit») */
  aktuell: boolean
  /** kg TS des Schnitts an diesem Lagerort (seit 0.56); null ohne Gewicht oder TS */
  kg_ts?: number | null
}

/** Schnitte, die am Ort eingelagert sind (nach `leer_seit`), für die Zuordnung im Plan */
export function planSchnitte(s: Store, b: LagerBestand): PlanSchnitt[] {
  const aus = b.schnitte.map((x) => ({
    id: x.usage_id,
    datum: x.datum,
    parzelle: x.parzelle,
    menge: x.menge ?? s.get('usage_entries', x.usage_id)?.yield_amount ?? null,
    einheit: x.einheit,
    aktuell: true,
    kg_ts: x.kg_ts,
  }))
  // seit 0.58: Chargen, die hierher umgelagert oder gepresst wurden (zählen für Nummer, Farbe und Legende wie eigene Schnitte)
  const parzellen = new Map(s.rows('parcels', true).map((p) => [p.id, p.name]))
  for (const u of b.umlagerungen_ein)
    for (const c of u.chargen) {
      if (aus.some((x) => x.id === c.schnitt)) continue
      const us = s.get('usage_entries', c.schnitt)
      if (!us || us.deleted_at) continue
      aus.push({ id: c.schnitt, datum: us.entry_date, parzelle: parzellen.get(us.parcel_id) ?? '?', menge: null, einheit: null, aktuell: true, kg_ts: c.kg_ts })
    }
  return aus
}

/** IDs der Schnitte in fester Reihenfolge (Nummer und Farbe): erst die des Orts nach Datum, dann unbekannte im Plan nach Auftreten */
export function schnittReihenfolge(plan: LagerPlan | null | undefined, schnitte: PlanSchnitt[]): string[] {
  const ids = schnitte.map((x) => x.id)
  for (const e of plan?.elemente ?? []) for (const q of elementSchnitte(e)) if (!ids.includes(q)) ids.push(q)
  return ids
}

/**
 * Hinweise, wenn die Zahl der Rundballen im Plan nicht zu den eingelagerten passt. Nur für Schnitte in der Einheit «Rundballen»;
 * gezählt werden die Rundballen (Σ Lagen) mit diesem Schnitt, ohne die gepresst aus einer Umlagerung (seit 0.58; die stehen bei der Umlagerung). Kein Fehler: Ballen können entnommen oder noch nicht eingezeichnet sein.
 */
export function ballenAbgleich(plan: LagerPlan | null | undefined, schnitte: PlanSchnitt[]): string[] {
  if (!plan) return []
  const rb = schnitte.filter((x) => x.einheit === 'rb' && x.menge != null)
  if (rb.length === 0) return []
  const hinweise: string[] = []
  const imPlan = (id: string) => plan.elemente.filter((e) => e.typ === 'rundballen' && e.schnitt === id && !e.aus_entnahme).reduce((a, e) => a + e.lagen, 0)
  for (const x of rb) {
    const n = imPlan(x.id)
    if (n > 0 && n !== x.menge) hinweise.push(`Schnitt vom ${x.datum.slice(8, 10)}.${x.datum.slice(5, 7)}.${x.datum.slice(0, 4)} (${x.parzelle}): im Plan ${n} Rundballen, eingelagert ${x.menge}.`)
  }
  const sollGesamt = rb.reduce((a, x) => a + (x.menge ?? 0), 0)
  const planGesamt = plan.elemente.filter((e) => e.typ === 'rundballen' && !e.aus_entnahme).reduce((a, e) => a + e.lagen, 0)
  if (planGesamt !== sollGesamt) hinweise.unshift(`Im Plan stehen ${planGesamt} Rundballen, eingelagert sind ${sollGesamt} (Schnitte in Rundballen). Das kann sein, wenn Ballen entnommen wurden oder noch nicht eingezeichnet sind.`)
  return hinweise
}

// ---------- Grösse der Zeile ----------

/** Höchste Grösse der Zeile eines Lagerorts (Foto und Planbild eingerechnet); die Cloud nimmt je Zeile höchstens 4 MB */
export const ZEILE_MAX_BYTE = 3_000_000

/** Meldung, wenn die Zeile zu gross wäre; sonst null */
export function zeileZuGross(zeile: unknown): string | null {
  const n = new TextEncoder().encode(JSON.stringify(zeile)).length
  if (n <= ZEILE_MAX_BYTE) return null
  return `Der Lagerort wäre ${(n / 1e6).toFixed(1).replace('.', ',')} MB gross (Foto und Planbild zusammen); erlaubt sind ${ZEILE_MAX_BYTE / 1e6} MB, die Cloud nimmt höchstens 4 MB je Zeile. Bitte das Planbild oder das Foto entfernen oder ein kleineres Bild wählen.`
}

/** Planbild: längste Seite 1400 px, JPEG 60 % (ein Plan braucht keine Fotoqualität; rund 100–400 kB) */
export const PLAN_BILD = { max: 1400, qualitaet: 0.6 }

/**
 * Plan in der Zeile des Lagerorts speichern (null = Grundriss entfernen). Prüft Plan und Zeilengrösse. Hat der Lagerort noch keinen
 * Standort und der Plan eine Lage aus dem Luftbild, wird der Mittelpunkt zum Standort (`standortGesetzt`).
 */
export function lagerPlanSpeichern(s: Store, id: string, plan: LagerPlan | null): { ok: true; standortGesetzt: boolean } | { ok: false; meldung: string } {
  const alt = s.get('lagerorte', id)
  if (!alt) return { ok: false, meldung: 'Der Lagerort gibt es nicht mehr.' }
  const sauber = plan ? planBereinigen(plan).plan : null
  const gross = zeileZuGross({ ...alt, plan: sauber })
  if (gross) return { ok: false, meldung: gross }
  const standort = !alt.geometry && sauber?.lage ? lv95ToWgs84([sauber.lage.e, sauber.lage.n]) : null
  if (standort) s.put('lagerorte', { id, plan: sauber, geometry: JSON.stringify({ type: 'Point', coordinates: [Math.round(standort[0] * 1e6) / 1e6, Math.round(standort[1] * 1e6) / 1e6] }), accuracy_m: null })
  else s.put('lagerorte', { id, plan: sauber })
  return { ok: true, standortGesetzt: !!standort }
}

// ---------- Fläche aus dem Luftbild (seit 0.55) ----------

export interface LuftbildUebernahme {
  breite_m: number
  tiefe_m: number
  lage: LagerPlanLage
  /** Luftbild als Daten-URL; null, wenn es nicht geladen werden konnte */
  bild: string | null
}

/**
 * Masse, Lage und Luftbild in den Plan übernehmen (ohne Plan: neuer Plan). Vorhandene Elemente bleiben, ihre Lage zählt von der
 * linken oberen Ecke; was ausserhalb läge, kommt in die Fläche. Ohne Bild verliert ein älteres Luftbild seine Gültigkeit (es passt
 * nicht mehr zur Fläche); ein eigenes Planbild bleibt.
 */
export function planAusLuftbild(plan: LagerPlan | null, o: LuftbildUebernahme): { plan: LagerPlan; geschoben: boolean } {
  const basis = plan ?? planNeu(o.breite_m, o.tiefe_m)
  const { plan: p, geschoben } = flaecheSetzen(basis, o.breite_m, o.tiefe_m)
  const neu: LagerPlan = { ...p, lage: { e: Math.round(o.lage.e * 100) / 100, n: Math.round(o.lage.n * 100) / 100, drehung_grad: gradNormal(o.lage.drehung_grad) } }
  if (o.bild) {
    neu.bild = o.bild
    neu.bild_quelle = 'swisstopo'
  } else if (neu.bild_quelle === 'swisstopo') {
    neu.bild = null
    delete neu.bild_quelle
  }
  return { plan: neu, geschoben }
}

/** Eigenes Planbild setzen (Herkunft «eigen») oder entfernen (null) */
export function planBildSetzen(plan: LagerPlan, bild: string | null): LagerPlan {
  const { bild_quelle: _q, ...rest } = plan
  void _q
  return bild ? { ...rest, bild, bild_quelle: 'eigen' } : { ...rest, bild: null }
}

/** Das Bild des Plans ist ein Luftbild von swisstopo */
export const hatLuftbild = (plan: Pick<LagerPlan, 'bild' | 'bild_quelle'> | null | undefined): boolean => !!plan?.bild && plan.bild_quelle === 'swisstopo'

export const LUFTBILD_VERMERK = 'Luftbild © swisstopo'
export const LUFTBILD_HINWEIS = 'Das Luftbild kann mehrere Jahre alt sein. Der Plan zeigt den heutigen Inhalt, nicht das Bild.'

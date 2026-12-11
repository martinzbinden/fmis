// Futterschichten in Boxen und Silos (seit 0.56): Reihenfolge der Qualitäten, geschätzte Dicken, Entnahme von oben, unten oder von
// der Stirnseite. Rein rechnerisch, ohne React (testbar). Die Daten stehen im Behälter des Grundrisses (`schichten`, `entnahme`,
// `dichte_kg_ts_m3`, `dichte_typ`, siehe LagerPlanElement in types.ts); gerechnet wird aus den kg TS der Schnitte am Lagerort
// (lagerUebersicht) und den Futterwerten der Schnitte.
//
// Wie gerechnet?  (ALLES ANNAHMEN, ZU PRÜFEN, ausser wo eine Quelle steht)
//   Dicke einer Schicht = kg TS des Schnitts im Behälter ÷ (Dichte in kg TS/m³ × Grundfläche in m²).
//     Grundfläche: rund π r², Box und Fahrsilo Breite × Tiefe; Siloschlauch: Querschnitt π r², «Dicke» ist dann die Länge in m.
//   Liegt ein Schnitt in mehreren Behältern desselben Plans, wird seine kg TS gleichmässig auf diese verteilt.
//   Dichte Dürrfutter (Heu, Emd): Frischdichte der gewählten Stufe × TS-Anteil des Schnitts. Stufen und Frischdichten aus
//     DryWatch `DICHTE_OPTIONEN` (agff-drywatch-hacs, src/core/konfig.js): leicht 60, mittel 80, fest 100, Ballen 130 kg FS/m³;
//     Vorgabe «mittel». Ohne TS-Gehalt beim Schnitt wird mit 85 % gerechnet (Annahme, zu prüfen; kein Wert aus einer Quelle).
//   Dichte Silage: Vorgabe je Art des Behälters (Hochsilo, Betonsilo 225; Fahrsilo 205; Siloschlauch und Box 200 kg TS/m³).
//     ANNAHME, ZU PRÜFEN, keine belegte Quelle: sie liegen in der Mitte üblicher Richtwerte (Hochsilo/Betonsilo 200–250,
//     Fahrsilo 180–230). Im Repo steht nur «Ballensilage 150–170 kg TS/m³ bei 40–50 % TS» (top agrar, weideleistung-kennwerte.ts),
//     das gilt für Ballen, nicht für Silos. Die Dichte steigt in hohen Silos nach unten durch das Eigengewicht; hier gilt ein Wert.
//   Eine eigene Dichte am Behälter ersetzt beide Vorgaben; eine von Hand gesetzte Dicke ersetzt die Schätzung («eigen»).
//   Entnahme: oben = zuletzt Eingefülltes zuerst; unten = zuerst Eingefülltes zuerst; Stirn = alle Schichten zugleich (Anschnitt,
//     Mischung nach Dicke gewichtet). Siloschlauch (ANNAHME): die Schnitte liegen hintereinander; wer zuerst gefüllt wurde, liegt am
//     geschlossenen Ende (hinten), der zuletzt gefüllte am anderen Ende. Vorgabe «oben» = Anschnitt am zuletzt gefüllten Ende.
//   Abtragen der Entnahmen: nur wenn der Lagerort genau einen Behälter mit Schichten hat. Entnommene kg TS (seit «leer seit»)
//     werden in Dicke umgerechnet (kg ÷ (Dichte × Fläche)) und Schicht um Schicht in Entnahmerichtung abgetragen. Bei Stirn
//     schrumpft die Länge des Anschnitts um den entnommenen Anteil der Gesamtmenge (alle Schichten gleich).

import type { Store } from '../db/store'
import { ernteBelueftungBereinigen } from './belueftung'
import type { ErnteBelueftung, LagerArt, LagerDichteTyp, LagerEntnahme, LagerPlanTyp } from '../types'
import { ERNTE_TYPEN } from './ernte'
import type { LagerBestand } from './lager'
import { FLAECHE_MAX_M, HOEHE_MAX_M, MASS_MIN_M, VORGABE_MASSE, elementNeu, elementSchichten, elementSchichtenSetzen, istBehaelter, istRund, planNeu, planZaehlen, rund2, type LagerPlan, type LagerPlanElement } from './lagerPlan'

// ---------- Vorgaben ----------

/** Vorgabe der Entnahme je Art (Annahme, zu prüfen; je Behälter änderbar) */
export const ENTNAHME_VORGABE: Record<LagerPlanTyp, LagerEntnahme> = {
  box: 'oben',
  hochsilo: 'oben',
  betonsilo: 'oben',
  siloschlauch: 'oben',
  fahrsilo: 'stirn',
  rundballen: 'oben',
  quaderballen: 'oben',
}

/** Entnahmen, die ein Behälter anbietet: der Siloschlauch kennt kein «Stirn» (er hat zwei Enden) */
export const entnahmenFuer = (typ: LagerPlanTyp): LagerEntnahme[] => (typ === 'siloschlauch' ? ['oben', 'unten'] : ['oben', 'unten', 'stirn'])

/** Entnahme eines Behälters: eigene Wahl, sonst Vorgabe der Art */
export function entnahmeVon(e: Pick<LagerPlanElement, 'typ' | 'entnahme'>): LagerEntnahme {
  const w = e.entnahme ?? ENTNAHME_VORGABE[e.typ]
  return entnahmenFuer(e.typ).includes(w) ? w : ENTNAHME_VORGABE[e.typ]
}

export function entnahmeText(typ: LagerPlanTyp, w: LagerEntnahme): string {
  if (typ === 'siloschlauch') return w === 'unten' ? 'am zuerst gefüllten Ende (hinten)' : 'am zuletzt gefüllten Ende (vorn)'
  if (w === 'oben') return 'von oben (zuletzt Eingefülltes zuerst)'
  if (w === 'unten') return 'von unten (zuerst Eingefülltes zuerst)'
  return 'von der Stirnseite (Anschnitt, alle Schichten zugleich)'
}
export const entnahmeKurz = (typ: LagerPlanTyp, w: LagerEntnahme): string =>
  typ === 'siloschlauch' ? (w === 'unten' ? 'am hinteren Ende' : 'am vorderen Ende') : w === 'oben' ? 'von oben' : w === 'unten' ? 'von unten' : 'Stirn'

/** Lagerungsdichte von Dürrfutter: Kennungen und Frischdichten (kg FS/m³) wie DryWatch `DICHTE_OPTIONEN` */
export const DICHTE_STUFEN: { id: LagerDichteTyp; name: string; fs_kg_m3: number }[] = [
  { id: 'loose_l', name: 'Leicht', fs_kg_m3: 60 },
  { id: 'loose_m', name: 'Mittel', fs_kg_m3: 80 },
  { id: 'loose_h', name: 'Fest', fs_kg_m3: 100 },
  { id: 'bales', name: 'Ballen', fs_kg_m3: 130 },
]
export const DICHTE_STUFE_VORGABE: LagerDichteTyp = 'loose_m'
export const DICHTE_QUELLE = 'DryWatch DICHTE_OPTIONEN (agff-drywatch-hacs, src/core/konfig.js): leicht 60, mittel 80, fest 100, Ballen 130 kg FS/m³'
/** TS-Gehalt, mit dem gerechnet wird, wenn der Schnitt keinen hat (%); Annahme, zu prüfen */
export const TS_ANNAHME_PCT = 85

/** Dichte von Silage in kg TS/m³ je Art. ANNAHME, ZU PRÜFEN, keine belegte Quelle (Mitte üblicher Richtwerte). */
export const DICHTE_SILAGE: Record<LagerPlanTyp, number> = {
  box: 200,
  hochsilo: 225,
  betonsilo: 225,
  siloschlauch: 200,
  fahrsilo: 205,
  rundballen: 200,
  quaderballen: 200,
}

export const SCHICHTEN_KENNWERTE = [
  'Dicke = kg TS des Schnitts im Behälter ÷ (Dichte in kg TS/m³ × Grundfläche); beim Siloschlauch Länge = kg TS ÷ (Dichte × Querschnitt)',
  `Dürrfutter: Dichte = Frischdichte der Stufe × TS-Anteil (Quelle: ${DICHTE_QUELLE}); ohne TS beim Schnitt ${TS_ANNAHME_PCT} % (Annahme, zu prüfen)`,
  `Silage: Hochsilo und Betonsilo ${DICHTE_SILAGE.hochsilo}, Fahrsilo ${DICHTE_SILAGE.fahrsilo}, Siloschlauch und Box ${DICHTE_SILAGE.siloschlauch} kg TS/m³ (Annahme, zu prüfen, keine belegte Quelle)`,
  'Liegt ein Schnitt in mehreren Behältern, wird seine Menge gleichmässig verteilt',
  'Siloschlauch (Annahme, zu prüfen): zuerst Gefülltes liegt am geschlossenen Ende; Vorgabe: Anschnitt am zuletzt gefüllten Ende',
]

// ---------- Eingaben ----------

export type Futterart = 'duerr' | 'silage'

/** Angaben zu einem Schnitt für die Schichten */
export interface SchnittInfo {
  datum: string | null
  parzelle: string | null
  /** wievielter Schnitt (erfasster Schnitt dieser Parzelle im Jahr, nach Datum); null, wenn unbekannt */
  nr: number | null
  art: Futterart | null
  ts_pct: number | null
  nel: number | null
  rp: number | null
  /** Futterwerte sind eine Prognose aus Pratum */
  prognose: boolean
  /** Zusammenfassungen der Heubelüftung aus DryWatch (seit 0.57), geprüft */
  belueftung?: ErnteBelueftung[]
}

export interface SchichtKontext {
  info: Map<string, SchnittInfo>
  /** kg TS des Schnitts am Lagerort (nach «leer seit»); fehlt oder null = nicht rechenbar */
  kg_ts: Map<string, number | null>
  /** Σ entnommene kg TS am Lagerort (nach «leer seit»); null = nicht bekannt. Seit 0.58 inkl. Umlagerungen ohne Zuordnung zu einer Schicht. */
  entnommen_kg_ts: number | null
  /** seit 0.58: Umlagerungen mit gewähltem Behälter und Charge: Behälter-ID → Schnitt-ID → kg TS; werden direkt bei dieser Schicht abgezogen */
  umgelagert?: Map<string, Map<string, number>>
}

/** Kontext aus dem Store und der Lager-Übersicht des Orts */
export function schichtKontext(s: Store, b: LagerBestand): SchichtKontext {
  const parzellen = new Map(s.rows('parcels', true).map((p) => [p.id, p.name]))
  const ernten = s.rows('usage_entries').filter((u) => ERNTE_TYPEN.has(u.usage_type))
  const ids = new Set<string>(b.schnitte.map((x) => x.usage_id))
  for (const e of b.ort.plan?.elemente ?? []) for (const q of elementSchichten(e)) ids.add(q.schnitt)
  const info = new Map<string, SchnittInfo>()
  for (const id of ids) {
    const u = s.get('usage_entries', id)
    if (!u || u.deleted_at) continue
    const jahr = u.entry_date.slice(0, 4)
    const gleiche = ernten.filter((x) => x.parcel_id === u.parcel_id && x.entry_date.startsWith(jahr)).sort((a, c) => (a.entry_date < c.entry_date ? -1 : a.entry_date > c.entry_date ? 1 : a.id < c.id ? -1 : 1))
    const i = gleiche.findIndex((x) => x.id === u.id)
    const e = u.ernte ?? null
    info.set(id, {
      datum: u.entry_date,
      parzelle: parzellen.get(u.parcel_id) ?? null,
      nr: i >= 0 ? i + 1 : null,
      art: u.usage_type === 'silage' || u.usage_type === 'eingrasen' ? 'silage' : u.usage_type === 'duerrfutter_bel' || u.usage_type === 'duerrfutter_unbel' ? 'duerr' : null,
      ts_pct: e?.ts_pct != null && e.ts_pct > 0 ? e.ts_pct : null,
      nel: e?.nel_mj ?? null,
      rp: e?.rp_g ?? null,
      prognose: e?.werte_quelle === 'pratum',
      belueftung: ernteBelueftungBereinigen(e?.belueftung),
    })
  }
  // Umlagerungen: mit Behälter und Charge direkt bei der Schicht abziehen, alle anderen zählen im Pool der Entnahmen (Reihenfolge)
  const umgelagert = new Map<string, Map<string, number>>()
  let pool = b.entnommen_kg_ts
  const elemente = new Map((b.ort.plan?.elemente ?? []).map((e) => [e.id, e]))
  for (const u of b.umlagerungen_aus) {
    const el = u.quelle_element ? elemente.get(u.quelle_element) : undefined
    const schichten = el ? new Set(elementSchichten(el).map((q) => q.schnitt)) : new Set<string>()
    for (const c of u.chargen) {
      if (c.kg_ts == null) continue
      if (el && schichten.has(c.schnitt)) {
        const je = umgelagert.get(el.id) ?? umgelagert.set(el.id, new Map()).get(el.id)!
        je.set(c.schnitt, (je.get(c.schnitt) ?? 0) + c.kg_ts)
      } else if (!el) pool += c.kg_ts // Behälter nicht mehr da oder keiner gewählt; ist die Schicht entfernt, zählt die Umlagerung nicht mehr (die Schicht gibt es nicht mehr)
    }
  }
  return { info, kg_ts: new Map(b.schnitte.map((x) => [x.usage_id, x.kg_ts])), entnommen_kg_ts: pool, umgelagert }
}

// ---------- Ergebnis ----------

export type SchichtStatus = 'voll' | 'angebrochen' | 'abgetragen'

export interface SchichtZeile {
  schnitt: string
  /** Schnitt ist noch bekannt (nicht gelöscht) */
  bekannt: boolean
  datum: string | null
  parzelle: string | null
  nr: number | null
  /** kg TS im Behälter (Anteil des Schnitts); null ohne Gewicht */
  kg_ts: number | null
  /** verwendete Dichte (kg TS/m³) und Herkunft */
  dichte: number | null
  dichte_herkunft: 'eigen' | 'stufe' | 'vorgabe'
  /** TS-Gehalt des Schnitts (%), null wenn nicht erfasst */
  ts_pct: number | null
  /** TS wurde mit 85 % angenommen (Dürrfutter ohne TS beim Schnitt) */
  ts_angenommen: boolean
  /** volle Dicke in m (Siloschlauch: Länge); null, wenn weder von Hand noch rechenbar */
  dicke_m: number | null
  /** Dicke wurde von Hand gesetzt */
  eigen: boolean
  /** geschätzte Dicke, auch wenn eine eigene gilt (für «zurück auf Schätzung» und den Vergleich) */
  geschaetzt_m: number | null
  /** Dicke nach Abzug der Entnahmen; ohne Entnahmen = dicke_m */
  rest_m: number | null
  /** kg TS, die aus dieser Schicht umgelagert/gepresst wurden (seit 0.58, bei der Umlagerung gewählt) */
  umgelagert_kg_ts: number
  /** kg TS, die der Pool der übrigen Entnahmen aus dieser Schicht abgetragen hat (seit 0.58, für «leere Schicht entfernen») */
  allg_kg_ts: number
  status: SchichtStatus
  nel: number | null
  rp: number | null
  prognose: boolean
}

export interface SchichtenRechnung {
  id: string
  name: string
  typ: LagerPlanTyp
  /** Schichten in Füllreihenfolge (erste = unten bzw. hinten) */
  zeilen: SchichtZeile[]
  entnahme: LagerEntnahme
  /** Grundfläche bzw. Querschnitt in m² */
  flaeche_m2: number
  /** Siloschlauch: Dicke ist eine Länge */
  laengs: boolean
  /** Σ volle Dicke aller Schichten mit bekannter Dicke (m) */
  gesamt_m: number
  /** Σ Restdicke (m) */
  rest_m: number
  /** Schichten ohne bekannte Dicke */
  ohne_dicke: number
  /** Höhe bzw. beim Schlauch Länge des Behälters, wenn bekannt */
  grenze_m: number | null
  ueberfuellt: boolean
  /** nächste Schicht bei Entnahme oben oder unten (nicht abgetragen); null bei Stirn oder wenn nichts mehr da ist */
  naechste: SchichtZeile | null
  /** Stirn: Mischung nach Dicke gewichtet; null bei oben/unten */
  mischung: { nel: number | null; rp: number | null; ohne_wert: number; ohne_prognose: number } | null
  /** Entnahmen wurden abgetragen */
  abgetragen: boolean
  /** bei Stirn: Anteil der Länge, der noch da ist (0–1); sonst null */
  stirn_rest: number | null
  hinweise: string[]
}

const posZ = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/** Grundfläche (m²) bzw. Querschnitt eines Behälters; beim Siloschlauch Querschnitt des Schlauchs */
export function behaelterFlaeche(e: Pick<LagerPlanElement, 'typ' | 'b' | 't'>): number {
  if (e.typ === 'siloschlauch') return Math.PI * (Math.min(e.b, e.t) / 2) ** 2
  return istRund(e.typ) ? Math.PI * (e.b / 2) ** 2 : e.b * e.t
}

/** Länge des Siloschlauchs bzw. Höhe, wenn bekannt */
const grenzeVon = (e: LagerPlanElement): number | null => (e.typ === 'siloschlauch' ? Math.max(e.b, e.t) : posZ(e.hoehe_m) ? e.hoehe_m : null)

function rechneEine(e: LagerPlanElement, ctx: SchichtKontext, mehrfach: Map<string, number>, entnommen: number | null): SchichtenRechnung {
  const flaeche = behaelterFlaeche(e)
  const entnahme = entnahmeVon(e)
  const stufe = DICHTE_STUFEN.find((x) => x.id === (e.dichte_typ ?? DICHTE_STUFE_VORGABE)) ?? DICHTE_STUFEN[1]
  const hinweise: string[] = []
  const zeilen: SchichtZeile[] = elementSchichten(e).map((q) => {
    const info = ctx.info.get(q.schnitt) ?? null
    const gesamt = ctx.kg_ts.get(q.schnitt) ?? null
    const n = Math.max(1, mehrfach.get(q.schnitt) ?? 1)
    const kg = gesamt != null ? gesamt / n : null
    const art: Futterart = info?.art ?? (e.typ === 'box' ? 'duerr' : 'silage')
    let dichte: number
    let herkunft: SchichtZeile['dichte_herkunft']
    let tsAng = false
    if (posZ(e.dichte_kg_ts_m3)) {
      dichte = e.dichte_kg_ts_m3
      herkunft = 'eigen'
    } else if (art === 'duerr') {
      const ts = info?.ts_pct ?? null
      tsAng = ts == null
      dichte = (stufe.fs_kg_m3 * (ts ?? TS_ANNAHME_PCT)) / 100
      herkunft = 'stufe'
    } else {
      dichte = DICHTE_SILAGE[e.typ]
      herkunft = 'vorgabe'
    }
    const geschaetzt = kg != null && kg > 0 && flaeche > 0 ? rund3(kg / (dichte * flaeche)) : null
    const eigen = posZ(q.dicke_m)
    const dicke = eigen ? q.dicke_m! : geschaetzt
    return {
      schnitt: q.schnitt,
      bekannt: !!info,
      datum: info?.datum ?? null,
      parzelle: info?.parzelle ?? null,
      nr: info?.nr ?? null,
      kg_ts: kg,
      dichte: rund1(dichte),
      dichte_herkunft: herkunft,
      ts_pct: info?.ts_pct ?? null,
      ts_angenommen: tsAng,
      dicke_m: dicke,
      eigen,
      geschaetzt_m: geschaetzt,
      rest_m: dicke,
      umgelagert_kg_ts: 0,
      allg_kg_ts: 0,
      status: 'voll',
      nel: info?.nel ?? null,
      rp: info?.rp ?? null,
      prognose: info?.prognose ?? false,
    }
  })
  const laengs = e.typ === 'siloschlauch'
  // Entnahmen abtragen
  let abgetragen = false
  let stirnRest: number | null = null
  // 1. Umlagerungen mit gewählter Schicht (seit 0.58) direkt bei der Schicht
  const zugeordnet = ctx.umgelagert?.get(e.id)
  const kgVoll = (z: SchichtZeile) => (z.dicke_m != null && z.dichte != null ? z.dicke_m * z.dichte * flaeche : null)
  if (zugeordnet) {
    for (const z of zeilen) {
      const u = zugeordnet.get(z.schnitt) ?? 0
      if (u <= 0) continue
      z.umgelagert_kg_ts = u
      const kg = kgVoll(z)
      if (kg == null || kg <= 0 || z.dicke_m == null) {
        hinweise.push('Eine Schicht mit Umlagerung hat keine Dicke: der umgelagerte Anteil lässt sich nicht abziehen.')
        continue
      }
      z.rest_m = Math.max(0, rund3(z.dicke_m * (1 - Math.min(u, kg) / kg)))
      z.status = z.rest_m <= 1e-9 ? 'abgetragen' : 'angebrochen'
      if (z.status === 'abgetragen') z.rest_m = 0
      if (u > kg * (1 + 1e-6)) hinweise.push('Aus einer Schicht wurde mehr umgelagert, als sie enthält: Schichten, Dicken oder Mengen prüfen.')
      abgetragen = true
    }
  }
  // 2. übrige Entnahmen der Reihe nach (abzüglich dessen, was entfernte leere Schichten schon gebraucht haben)
  const poolKg = entnommen != null ? Math.max(0, entnommen - (e.abgetragen_kg_ts ?? 0)) : null
  if (poolKg != null && poolKg > 0 && zeilen.length) {
    const kgSchicht = (z: SchichtZeile) => (z.rest_m != null && z.dichte != null ? z.rest_m * z.dichte * flaeche : null)
    const entnommen = poolKg
    if (entnahme === 'stirn') {
      const summe = zeilen.reduce((a, z) => a + (kgSchicht(z) ?? 0), 0)
      if (summe > 0) {
        stirnRest = Math.max(0, 1 - entnommen / summe)
        abgetragen = true
      }
    } else {
      let rest = entnommen
      const reihe = entnahme === 'oben' ? [...zeilen].reverse() : zeilen
      for (const z of reihe) {
        if (rest <= 0) break
        if (z.status === 'abgetragen') continue
        const kg = kgSchicht(z)
        if (kg == null || kg <= 0 || z.rest_m == null) {
          hinweise.push('Eine Schicht hat keine Dicke: weiter abgetragen wird nicht, die Entnahme ist ab da nicht zuordenbar.')
          break
        }
        const nimm = Math.min(rest, kg)
        z.rest_m = rund3(z.rest_m * (1 - nimm / kg))
        z.allg_kg_ts += nimm
        z.status = z.rest_m <= 1e-9 ? 'abgetragen' : nimm > 1e-9 || z.status === 'angebrochen' ? 'angebrochen' : 'voll'
        if (z.status === 'abgetragen') z.rest_m = 0
        rest -= nimm
        abgetragen = true
      }
      if (rest > 1e-6 && !hinweise.length) hinweise.push('Es wurde mehr entnommen, als die Schichten enthalten: Schichten oder Dicken passen nicht zu den Entnahmen.')
    }
  }
  const mitDicke = zeilen.filter((z) => z.dicke_m != null)
  const gesamt = mitDicke.reduce((a, z) => a + z.dicke_m!, 0)
  const restSumme = mitDicke.reduce((a, z) => a + (z.rest_m ?? 0), 0)
  const grenze = grenzeVon(e)
  const ueberfuellt = grenze != null && gesamt > grenze * (1 + 1e-6)
  const ohneDicke = zeilen.length - mitDicke.length
  if (ohneDicke) hinweise.push(`${ohneDicke} Schicht(en) ohne Dicke (kein Gewicht oder TS beim Schnitt): bitte von Hand eintragen.`)
  if (zeilen.some((z) => !z.bekannt)) hinweise.push('Ein Schnitt ist nicht mehr vorhanden (gelöscht): seine Schicht hat keine Angaben.')
  if (zeilen.some((z) => z.ts_angenommen)) hinweise.push(`Bei Schnitten ohne TS-Gehalt wurde mit ${TS_ANNAHME_PCT} % gerechnet (Annahme, zu prüfen).`)
  if (zeilen.some((z) => (mehrfach.get(z.schnitt) ?? 1) > 1)) hinweise.push('Ein Schnitt liegt in mehreren Behältern dieses Plans: seine Menge ist gleichmässig auf diese verteilt.')
  if (ueberfuellt) hinweise.push(`Die Schichten sind zusammen ${fmt2(gesamt)} m ${laengs ? 'lang' : 'dick'}, der Behälter ist nur ${fmt2(grenze!)} m ${laengs ? 'lang' : 'hoch'}: Dichte, Dicken oder Zuordnung prüfen.`)
  let naechste: SchichtZeile | null = null
  if (entnahme !== 'stirn') {
    const reihe = entnahme === 'oben' ? [...zeilen].reverse() : zeilen
    naechste = reihe.find((z) => z.status !== 'abgetragen') ?? null
  }
  let mischung: SchichtenRechnung['mischung'] = null
  if (entnahme === 'stirn') {
    const zaehlt = zeilen.filter((z) => z.dicke_m != null && z.nel != null && !z.prognose)
    const w = zaehlt.reduce((a, z) => a + z.dicke_m!, 0)
    const rpZ = zeilen.filter((z) => z.dicke_m != null && z.rp != null && !z.prognose)
    const wr = rpZ.reduce((a, z) => a + z.dicke_m!, 0)
    mischung = {
      nel: w > 0 ? zaehlt.reduce((a, z) => a + z.dicke_m! * z.nel!, 0) / w : null,
      rp: wr > 0 ? rpZ.reduce((a, z) => a + z.dicke_m! * z.rp!, 0) / wr : null,
      ohne_wert: zeilen.filter((z) => z.nel == null).length,
      ohne_prognose: zeilen.filter((z) => z.prognose).length,
    }
  }
  return {
    id: e.id,
    name: e.name ?? '',
    typ: e.typ,
    zeilen,
    entnahme,
    flaeche_m2: rund2(flaeche),
    laengs,
    gesamt_m: rund3(gesamt),
    rest_m: rund3(restSumme),
    ohne_dicke: ohneDicke,
    grenze_m: grenze,
    ueberfuellt,
    naechste,
    mischung,
    abgetragen,
    stirn_rest: stirnRest,
    hinweise,
  }
}

const rund3 = (v: number) => Math.round(v * 1000) / 1000
const rund1 = (v: number) => Math.round(v * 10) / 10
/** Zahl mit Komma, genau zwei Stellen */
export const fmt2 = (v: number): string => v.toFixed(2).replace('.', ',')

/** Hat ein Behälter Schichten (auch aus alten Plänen: `schnitte`)? */
export const hatSchichten = (e: LagerPlanElement): boolean => istBehaelter(e.typ) && elementSchichten(e).length > 0

/**
 * Schichten aller Behälter des Plans, die welche haben. Die Entnahmen des Lagerorts werden nur abgetragen, wenn es genau einen
 * solchen Behälter gibt (`eindeutig`); sonst sind sie keinem Behälter zuzuordnen.
 */
export function planSchichten(plan: LagerPlan | null | undefined, ctx: SchichtKontext): { rechnungen: SchichtenRechnung[]; eindeutig: boolean; entnahmen_nicht_zuordenbar: boolean } {
  const behaelter = (plan?.elemente ?? []).filter(hatSchichten)
  const mehrfach = new Map<string, number>()
  for (const e of behaelter) for (const q of elementSchichten(e)) mehrfach.set(q.schnitt, (mehrfach.get(q.schnitt) ?? 0) + 1)
  const eindeutig = behaelter.length === 1
  const rechnungen = behaelter.map((e) => rechneEine(e, ctx, mehrfach, eindeutig ? ctx.entnommen_kg_ts : null))
  const hatEntnahmen = (ctx.entnommen_kg_ts ?? 0) > 0
  const nicht = behaelter.length > 1 && hatEntnahmen
  if (nicht) for (const r of rechnungen) r.hinweise.push('Dieser Lagerort hat mehrere Behälter mit Schichten: Entnahmen lassen sich keinem zuordnen, gezeigt wird der volle Stapel.')
  return { rechnungen, eindeutig, entnahmen_nicht_zuordenbar: nicht }
}

/** Rechnung für einen einzelnen Behälter (Bearbeiten: sieht die Schichten, wie sie gerade sind) */
export function behaelterSchichten(plan: LagerPlan, id: string, ctx: SchichtKontext): SchichtenRechnung | null {
  const alle = planSchichten(plan, ctx)
  const r = alle.rechnungen.find((x) => x.id === id)
  if (r) return r
  const e = plan.elemente.find((x) => x.id === id)
  return e && istBehaelter(e.typ) ? rechneEine(e, ctx, new Map(), null) : null
}

// ---------- Texte ----------

const komma = (v: number, d: number) => v.toFixed(d).replace('.', ',')

/** «2. Schnitt Matte» bzw. «Schnitt Matte» bzw. «Schnitt vom 12.06.2026» */
export function schichtName(z: Pick<SchichtZeile, 'nr' | 'parzelle' | 'datum' | 'bekannt'>): string {
  if (!z.bekannt) return 'Schnitt nicht mehr vorhanden'
  const kopf = z.nr ? `${z.nr}. Schnitt` : 'Schnitt'
  return z.parzelle ? `${kopf} ${z.parzelle}` : z.datum ? `${kopf} vom ${datumKurz(z.datum)}` : kopf
}
export const datumKurz = (d: string): string => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`

export const nelText = (z: Pick<SchichtZeile, 'nel' | 'prognose'>, prognoseLabel: string): string =>
  z.nel != null ? `NEL ${komma(z.nel, 2)} MJ${z.prognose ? ` (${prognoseLabel})` : ''}` : 'NEL –'

/** «Als Nächstes: 2. Schnitt Matte (NEL 5,60 MJ)»; bei Stirn die Mischung; null ohne Schichten */
export function naechsteText(r: SchichtenRechnung, prognoseLabel: string): string | null {
  if (r.mischung) {
    const m = r.mischung
    const wo = r.typ === 'fahrsilo' ? 'Anschnitt' : 'Anschnitt von der Stirnseite'
    return `${wo}: Mischung aller Schichten, Ø NEL ${m.nel != null ? `${komma(m.nel, 2)} MJ` : '–'}${m.rp != null ? `, Ø RP ${komma(m.rp, 0)} g` : ''}`
  }
  if (!r.naechste) return r.zeilen.length ? 'Alle Schichten sind abgetragen' : null
  return `Als Nächstes: ${schichtName(r.naechste)} (${nelText(r.naechste, prognoseLabel)})`
}

/** Kurzzeile für die Karte auf «Lager»: «Als Nächstes: 2. Schnitt Matte, NEL 5,6» */
export function naechsteKurz(r: SchichtenRechnung): string | null {
  if (r.mischung) return `Anschnitt: Mischung, Ø NEL ${r.mischung.nel != null ? komma(r.mischung.nel, 1) : '–'}`
  if (!r.naechste) return r.zeilen.length ? 'Alle Schichten abgetragen' : null
  return `Als Nächstes: ${schichtName(r.naechste)}, NEL ${r.naechste.nel != null ? komma(r.naechste.nel, 1) : '–'}${r.naechste.prognose ? ' (Prognose)' : ''}`
}

/**
 * Schichten im Aufbau von DryWatch (Schicht = h in m, ts in %, typ, dichte?): vorbereitet für eine spätere Übernahme der
 * Heubelüftungsdaten. Reihenfolge wie im Behälter (unterste zuerst); ob DryWatch dieselbe Reihenfolge und bei `dichte` kg FS/m³ meint,
 * ist nicht geprüft. Nur Schichten mit bekannter Dicke; Siloschlauch (Länge) hat in DryWatch kein Gegenstück.
 */
export function drywatchSchichten(e: Pick<LagerPlanElement, 'dichte_typ' | 'dichte_kg_ts_m3'>, r: SchichtenRechnung): { h: number; ts: number; typ: LagerDichteTyp; dichte?: number }[] {
  return r.zeilen
    .filter((z) => z.dicke_m != null && !r.laengs)
    .map((z) => {
      const ts = z.ts_pct ?? TS_ANNAHME_PCT
      const o: { h: number; ts: number; typ: LagerDichteTyp; dichte?: number } = { h: z.dicke_m!, ts, typ: e.dichte_typ ?? DICHTE_STUFE_VORGABE }
      if (posZ(e.dichte_kg_ts_m3)) o.dichte = rund1((e.dichte_kg_ts_m3 * 100) / ts)
      return o
    })
}

/** Zusammenfassung für die Anzeige im Lese-Blatt: gibt es überhaupt Schichten im Plan */
export const planHatSchichten = (plan: LagerPlan | null | undefined): boolean => !!plan && planZaehlen(plan).behaelter.some((q) => q.schnitte.length > 0)

// ---------- Lagerort ohne Grundriss: «Schichten erfassen» ----------

/** Welcher Behälter zu einer Art des Lagerorts passt; Ballenlager und Anderes Lager haben keinen */
export const ART_ZU_BEHAELTER: Partial<Record<LagerArt, LagerPlanTyp>> = {
  heustock: 'box',
  box: 'box',
  hochsilo: 'hochsilo',
  betonsilo: 'betonsilo',
  siloschlauch: 'siloschlauch',
  fahrsilo: 'fahrsilo',
}

export interface SchichtenAnlage {
  /** Breite bzw. Durchmesser bzw. Länge des Schlauchs (m) */
  b: number
  /** Tiefe bzw. Durchmesser des Schlauchs; bei runden Silos wie b */
  t: number
  /** Höhe (m); beim Siloschlauch ohne Bedeutung */
  hoehe_m?: number | null
  entnahme: LagerEntnahme
  /** Schnitte in Füllreihenfolge (älteste zuerst) */
  schnitte: string[]
  name: string
}

/**
 * Plan mit genau einem Behälter für einen Lagerort ohne Grundriss: Fläche = Mass des Behälters. Nutzt dieselben Funktionen wie der
 * Editor (planNeu, elementNeu, elementSchichtenSetzen); es gibt kein zweites Datenmodell. null, wenn die Masse nicht passen.
 */
export function planFuerSchichten(typ: LagerPlanTyp, o: SchichtenAnlage): LagerPlan | null {
  if (!istBehaelter(typ)) return null
  const ok = (v: number) => Number.isFinite(v) && v >= MASS_MIN_M && v <= FLAECHE_MAX_M
  const b = rund2(o.b)
  const t = istRund(typ) ? b : rund2(o.t)
  if (!ok(b) || !ok(t)) return null
  const h = o.hoehe_m != null && Number.isFinite(o.hoehe_m) && o.hoehe_m > 0 && o.hoehe_m <= HOEHE_MAX_M ? o.hoehe_m : undefined
  // die Fläche ist mindestens 1 × 1 m (Grenze des Plans); kleinere Behälter sind unüblich
  const plan = planNeu(b, t)
  const { plan: p, id } = elementNeu(plan, typ, { b, t, name: o.name.slice(0, 40) || undefined, hoehe_m: typ === 'siloschlauch' ? undefined : h, entnahme: o.entnahme, x: 0, y: 0 })
  if (!id) return null
  return elementSchichtenSetzen(p, id, o.schnitte.map((q) => ({ schnitt: q })))
}

/** Vorgabemasse (b, t) der Art für das Formular «Schichten erfassen» */
export const anlageVorgabe = (typ: LagerPlanTyp): { b: number; t: number; hoehe_m: number | null } => ({
  ...VORGABE_MASSE[typ],
  hoehe_m: typ === 'siloschlauch' ? null : typ === 'box' ? 3 : typ === 'fahrsilo' ? 2.5 : 10,
})

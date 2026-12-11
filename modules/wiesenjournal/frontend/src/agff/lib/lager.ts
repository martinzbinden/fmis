// Lagerorte (seit 0.53): wo das Futter liegt, was eingelagert und entnommen wurde, Bestand und mittlerer Futterwert je Ort.
// Rein auf dem Store, ohne Oberfläche (testbar). Der Grundriss (seit 0.54, freiwillig) steht im Feld `plan` der Zeile; Rechnen
// und Prüfen in lagerPlan.ts. Die Zuordnung (Schnitt → Ort, Entnahme → Ort) bleibt davon unberührt.
//
// Wie gerechnet?
//   Einlagern:  Anteil eines Ortes am Schnitt = Menge am Ort ÷ Ertragsmenge des Schnitts (ganzer Schnitt: 1);
//               kg TS am Ort = Anteil × kg TS des Schnitts (ernteRechnen). Mengen in der Ertragseinheit des Schnitts.
//   Zu viel:    Summe der Mengen über dem Ertrag wird nicht gekürzt, sondern gemeldet (Feld `zu_viel`).
//   Entnahme:   kg TS = kg × TS-Gehalt (stockKgTs, wie bei «Entnahme aus dem Lager»).
//   Bestand:    Σ eingelagerte kg TS − Σ entnommene kg TS, über alle Jahre; nur Bewegungen NACH `leer_seit`
//               (Schnitt: Datum, Entnahme: letzter Tag des Zeitraums). Negativ wird als negativ gezeigt.
//   Umlagern (seit 0.58): Entnahme mit `art: 'umgelagert'` zieht beim Quellort ab (`umgelagert_aus_kg_ts`) und zählt beim Zielort
//               dazu (`umgelagert_ein_kg_ts`); `entnommen_kg_ts` ist nur das Verfütterte. Bestand = eingelagert + umgelagert ein
//               − entnommen − umgelagert aus. kg TS mit dem TS der Entnahme, sonst dem des (ersten) Ursprungsschnitts.
//   Ohne Gewicht: Schnitt oder Entnahme ohne rechenbare kg TS zählt nicht und wird mit Anzahl ausgewiesen.
//   Futterwert: NEL, APDE, APDN, RP, RF nach kg TS gewichtet (wie ernteSumme). Prognosewerte aus Pratum
//               (`werte_quelle: 'pratum'`) bleiben aus dem Mittel weg; ihre Anzahl wird ausgewiesen.

import type { Store } from '../db/store'
import type { LagerArt, Lagerort, StockEntnahme, UsageEntry } from '../types'
import { ERNTE_TYPEN, ernteRechnen, ernteSumme, FUTTERWERTE, type ErnteZeile, type Futterwert } from './ernte'
import { planBereinigen, zeileZuGross } from './lagerPlan'
import { chargenKgTs, istUmlagerung } from './lagerUmlagern'
import { stockKgTs } from './weideKontrollen'
import type { Kennwert } from './weideleistung-kennwerte'

export const LAGER_ARTEN: LagerArt[] = ['heustock', 'hochsilo', 'betonsilo', 'siloschlauch', 'fahrsilo', 'ballenlager', 'box', 'andere']
export const LAGER_ART_LABEL: Record<LagerArt, string> = {
  heustock: 'Heustock',
  hochsilo: 'Hochsilo',
  betonsilo: 'Betonsilo',
  siloschlauch: 'Siloschlauch',
  fahrsilo: 'Fahrsilo',
  ballenlager: 'Ballenlager',
  box: 'Box',
  andere: 'Anderes Lager',
}

export const LAGER_KENNWERTE: Kennwert[] = [
  {
    text: 'Eingelagert: kg TS am Ort = Menge am Ort ÷ Ertrag des Schnitts × kg TS des Schnitts (ganzer Schnitt: 100 %); eine Summe der Mengen über dem Ertrag wird gemeldet, nicht gekürzt',
    quelle: 'eigene Rechnung auf der Ernte (kg TS wie «Ernte»)',
  },
  {
    text: 'Bestand = Σ eingelagerte kg TS − Σ entnommene kg TS (kg × TS-Gehalt), nur Bewegungen nach «Lager ist leer»; ohne Gewicht oder TS zählt eine Bewegung nicht und wird ausgewiesen',
    quelle: 'eigene Rechnung (Entnahme wie bei «Entnahme aus dem Lager»)',
    zuPruefen: 'Verluste (Gärverluste, Bröckelverluste, Feuchtigkeit) sind nicht berücksichtigt; der Bestand ist ein Buchbestand, keine Messung',
  },
  {
    text: 'Ø Futterwert des Eingelagerten (NEL, APDE, APDN, RP, RF) nach kg TS gewichtet; Prognosewerte aus Pratum zählen nicht mit',
    quelle: 'wie die Summen auf «Ernte»',
  },
]

const pos = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/** Lagerorte in der Reihenfolge der Liste: aktive zuerst, dann nach Reihenfolge und Name; ein Plan wird dabei geprüft und bereinigt */
export function lagerorteListe(s: Store): Lagerort[] {
  return s
    .rows('lagerorte')
    .map((o) => (o.plan ? { ...o, plan: planBereinigen(o.plan).plan } : o))
    .sort((a, b) => Number(b.aktiv) - Number(a.aktiv) || a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de'))
}

/** ID → Name der (nicht gelöschten) Lagerorte */
export function lagerNamen(s: Store): Map<string, string> {
  return new Map(s.rows('lagerorte').map((o) => [o.id, o.name]))
}

/** Standort eines Lagerorts als [Breite, Länge]; null ohne gültigen Punkt */
export function lagerLatLng(o: Pick<Lagerort, 'geometry'>): [number, number] | null {
  try {
    const g = JSON.parse(o.geometry ?? '') as { coordinates?: [number, number] }
    const c = g.coordinates
    return c && Number.isFinite(c[0]) && Number.isFinite(c[1]) ? [c[1], c[0]] : null
  } catch {
    return null
  }
}

export const lagerPunkt = (lat: number, lng: number): string => JSON.stringify({ type: 'Point', coordinates: [lng, lat] })

// ---------- Verteilung eines Schnitts ----------

export interface LagerVerteilung {
  /** je Eintrag: Anteil (0–1) und kg TS; null, wenn nicht rechenbar */
  anteile: { ort: string; menge: number | null; anteil: number | null; kg_ts: number | null }[]
  /** Summe der Mengen (nur Einträge mit Menge) */
  summe_menge: number
  ertrag: number | null
  /** Summe der Mengen ist grösser als der Ertrag */
  zu_viel: boolean
  kg_ts_schnitt: number | null
}

/** Verteilung eines Schnitts auf seine Lagerorte (ohne Rücksicht darauf, ob der Ort noch existiert) */
export function lagerVerteilung(u: Pick<UsageEntry, 'yield_amount' | 'yield_unit' | 'ernte'>): LagerVerteilung {
  const lager = u.ernte?.lager ?? []
  const ertrag = pos(u.yield_amount != null ? Number(u.yield_amount) : null) ? Number(u.yield_amount) : null
  const kg = ernteRechnen(u, null).kg_ts
  const ganz = lager.length === 1 && lager[0].menge == null
  const summe = lager.reduce((a, x) => a + (pos(x.menge) ? x.menge : 0), 0)
  const anteile = lager.map((x) => {
    const anteil = ganz ? 1 : pos(x.menge) && ertrag != null ? x.menge / ertrag : null
    return { ort: x.ort, menge: x.menge, anteil, kg_ts: anteil != null && kg != null ? anteil * kg : null }
  })
  return { anteile, summe_menge: summe, ertrag, zu_viel: ertrag != null && summe > ertrag * (1 + 1e-9), kg_ts_schnitt: kg }
}

// ---------- Bestand je Ort ----------

export interface LagerSchnittZeile {
  usage_id: string
  parcel_id: string
  parzelle: string
  datum: string
  menge: number | null
  einheit: UsageEntry['yield_unit']
  /** Anteil am Schnitt (0–1) */
  anteil: number | null
  kg_ts: number | null
  prognose: boolean
  zu_viel: boolean
}

export interface LagerEntnahmeZeile {
  id: string
  bis: string
  kg: number | null
  bezug: 'fs' | 'ts'
  kg_ts: number | null
}

/** Umlagerung aus Sicht eines Orts (seit 0.58) */
export interface LagerUmlagerungZeile {
  id: string
  bis: string
  /** Gegenseite: Zielort (bei «aus») bzw. Quellort (bei «ein»); null = nicht zugeordnet */
  anderer_ort: string | null
  anderer_name: string | null
  kg: number | null
  kg_ts: number | null
  /** Ursprungschargen mit ihrem Anteil an den kg TS */
  chargen: { schnitt: string; kg_ts: number | null }[]
  quelle_element: string | null
  ballen: StockEntnahme['ballen']
}

export interface LagerBestand {
  ort: Lagerort
  eingelagert_kg_ts: number
  /** nur Verfüttertes (seit 0.58; Umlagerungen stehen in `umgelagert_aus_kg_ts`) */
  entnommen_kg_ts: number
  /** seit 0.58: weggebrachtes bzw. angekommenes Futter durch Umlagern/Pressen, kg TS */
  umgelagert_aus_kg_ts: number
  umgelagert_ein_kg_ts: number
  umlagerungen_aus: LagerUmlagerungZeile[]
  umlagerungen_ein: LagerUmlagerungZeile[]
  bestand_kg_ts: number
  /** Schnitte und Entnahmen nach `leer_seit`, neueste zuletzt */
  schnitte: LagerSchnittZeile[]
  entnahmen: LagerEntnahmeZeile[]
  /** Anzahl Schnitte / Entnahmen, die ohne kg TS nicht zählen */
  ohne_gewicht_schnitte: number
  ohne_gewicht_entnahmen: number
  /** Schnitte, deren Mengen den Ertrag übersteigen */
  zu_viel_schnitte: number
  /** Mittel je kg TS (ohne Prognosewerte); null ohne Wert */
  mittel: Record<Futterwert, number | null>
  /** Schnitte mit Prognosewerten aus Pratum, nicht im Mittel */
  prognose_schnitte: number
  /** Meldungen für die Oberfläche */
  hinweise: string[]
}

const nach = (datum: string, leer: string | null) => !leer || datum > leer

/** Bestand und Einzelheiten aller (nicht gelöschten) Lagerorte, in der Reihenfolge von `lagerorteListe` */
export function lagerUebersicht(s: Store): LagerBestand[] {
  const orte = lagerorteListe(s)
  const parzellen = new Map(s.rows('parcels', true).map((p) => [p.id, p.name]))
  const schnitte = new Map<string, LagerSchnittZeile[]>()
  for (const u of s.rows('usage_entries')) {
    if (!ERNTE_TYPEN.has(u.usage_type) || !u.ernte?.lager?.length) continue
    const v = lagerVerteilung(u)
    // gleicher Ort mehrfach im selben Schnitt: zusammenfassen
    const je = new Map<string, { menge: number | null; anteil: number | null; kg_ts: number | null }>()
    for (const a of v.anteile) {
      const alt = je.get(a.ort)
      if (!alt) je.set(a.ort, { menge: a.menge, anteil: a.anteil, kg_ts: a.kg_ts })
      else
        je.set(a.ort, {
          menge: alt.menge != null || a.menge != null ? (alt.menge ?? 0) + (a.menge ?? 0) : null,
          anteil: alt.anteil != null && a.anteil != null ? alt.anteil + a.anteil : null,
          kg_ts: alt.kg_ts != null && a.kg_ts != null ? alt.kg_ts + a.kg_ts : null,
        })
    }
    for (const [ort, a] of je) {
      ;(schnitte.get(ort) ?? schnitte.set(ort, []).get(ort)!).push({
        usage_id: u.id,
        parcel_id: u.parcel_id,
        parzelle: parzellen.get(u.parcel_id) ?? '?',
        datum: u.entry_date,
        menge: a.menge,
        einheit: u.yield_unit,
        anteil: a.anteil,
        kg_ts: a.kg_ts,
        prognose: u.ernte?.werte_quelle === 'pratum',
        zu_viel: v.zu_viel,
      })
    }
  }
  const entnahmen = new Map<string, StockEntnahme[]>()
  const umAus = new Map<string, StockEntnahme[]>()
  const umEin = new Map<string, StockEntnahme[]>()
  const push = (m: Map<string, StockEntnahme[]>, k: string, e: StockEntnahme) => (m.get(k) ?? m.set(k, []).get(k)!).push(e)
  const namen = lagerNamen(s)
  for (const e of s.rows('stock_entnahmen')) {
    if (istUmlagerung(e)) {
      if (e.lagerort_id) push(umAus, e.lagerort_id, e)
      if (e.ziel_lagerort_id) push(umEin, e.ziel_lagerort_id, e)
    } else if (e.lagerort_id) push(entnahmen, e.lagerort_id, e)
  }
  const sortE = (a: StockEntnahme, b: StockEntnahme) => (a.bis < b.bis ? -1 : a.bis > b.bis ? 1 : a.id < b.id ? -1 : 1)
  /** kg TS einer Umlagerung: eigener TS, sonst TS des ersten Ursprungsschnitts */
  const umKgTs = (e: StockEntnahme): number | null => {
    const k = stockKgTs(s, e)
    if (k != null || e.kg == null || e.bezug === 'ts') return k
    const ts = e.chargen?.map((c) => s.get('usage_entries', c)?.ernte?.ts_pct).find((t) => t != null && t > 0)
    return ts != null ? (e.kg * ts) / 100 : null
  }
  const umZeile = (e: StockEntnahme, ander: string | null | undefined): LagerUmlagerungZeile => {
    const kgTs = umKgTs(e)
    return { id: e.id, bis: e.bis, anderer_ort: ander ?? null, anderer_name: ander ? (namen.get(ander) ?? null) : null, kg: e.kg, kg_ts: kgTs, chargen: chargenKgTs(e.chargen, kgTs), quelle_element: e.quelle_element ?? null, ballen: e.ballen ?? null }
  }

  return orte.map((ort) => {
    const sz = (schnitte.get(ort.id) ?? []).filter((x) => nach(x.datum, ort.leer_seit)).sort((a, b) => (a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : a.usage_id < b.usage_id ? -1 : 1))
    const ez = (entnahmen.get(ort.id) ?? [])
      .filter((e) => nach(e.bis, ort.leer_seit))
      .sort((a, b) => (a.bis < b.bis ? -1 : a.bis > b.bis ? 1 : a.id < b.id ? -1 : 1))
      .map<LagerEntnahmeZeile>((e) => ({ id: e.id, bis: e.bis, kg: e.kg, bezug: e.bezug, kg_ts: stockKgTs(s, e) }))
    const uaus = (umAus.get(ort.id) ?? []).filter((e) => nach(e.bis, ort.leer_seit)).sort(sortE).map((e) => umZeile(e, e.ziel_lagerort_id))
    const uein = (umEin.get(ort.id) ?? []).filter((e) => nach(e.bis, ort.leer_seit)).sort(sortE).map((e) => umZeile(e, e.lagerort_id))
    const umAusKg = uaus.reduce((a, x) => a + (x.kg_ts ?? 0), 0)
    const umEinKg = uein.reduce((a, x) => a + (x.kg_ts ?? 0), 0)
    const ein = sz.reduce((a, x) => a + (x.kg_ts ?? 0), 0)
    const aus = ez.reduce((a, x) => a + (x.kg_ts ?? 0), 0)
    const ohneS_ = sz.filter((x) => x.kg_ts == null).length
    const ohneE = ez.filter((x) => x.kg_ts == null).length
    const zuViel = new Set(sz.filter((x) => x.zu_viel).map((x) => x.usage_id)).size
    // Mittel: Zeilen mit kg TS am Ort, ohne Prognose; ernteSumme braucht nur ernte und r.kg_ts
    const zeilen = sz
      .filter((x) => x.kg_ts != null && !x.prognose)
      .map((x) => ({ ernte: s.get('usage_entries', x.usage_id)?.ernte ?? null, r: { kg_ts: x.kg_ts } }) as unknown as ErnteZeile)
    // umgelagerte Chargen zählen mit ihrem Futterwert zum Mittel am Zielort (ohne Prognose)
    for (const u of uein)
      for (const c of u.chargen) {
        const us = s.get('usage_entries', c.schnitt)
        if (c.kg_ts == null || !us?.ernte || us.ernte.werte_quelle === 'pratum') continue
        zeilen.push({ ernte: us.ernte, r: { kg_ts: c.kg_ts } } as unknown as ErnteZeile)
      }
    const summe = ernteSumme(zeilen)
    const prognose = sz.filter((x) => x.kg_ts != null && x.prognose).length
    const bestand = ein + umEinKg - aus - umAusKg
    const hinweise: string[] = []
    if (bestand < 0) hinweise.push('Bestand negativ: mehr entnommen als eingelagert erfasst. Es fehlen eingelagerte Schnitte, oder die Entnahmen sind zu hoch.')
    if (ohneS_) hinweise.push(`${ohneS_} Schnitt(e) ohne Gewicht oder TS nicht gezählt.`)
    if (ohneE) hinweise.push(`${ohneE} Entnahme(n) ohne kg oder TS nicht gezählt.`)
    const ohneU = uaus.filter((x) => x.kg_ts == null).length
    if (ohneU) hinweise.push(`${ohneU} Umlagerung(en) ohne kg oder TS nicht abgezogen.`)
    if (zuViel) hinweise.push(`${zuViel} Schnitt(e): mehr verteilt, als geerntet wurde.`)
    if (prognose) hinweise.push(`${prognose} Schnitt(e) nur mit Prognosewerten aus Pratum, nicht im Ø Futterwert.`)
    return {
      ort,
      eingelagert_kg_ts: ein,
      entnommen_kg_ts: aus,
      umgelagert_aus_kg_ts: umAusKg,
      umgelagert_ein_kg_ts: umEinKg,
      umlagerungen_aus: uaus,
      umlagerungen_ein: uein,
      bestand_kg_ts: bestand,
      schnitte: sz,
      entnahmen: ez,
      ohne_gewicht_schnitte: ohneS_,
      ohne_gewicht_entnahmen: ohneE,
      zu_viel_schnitte: zuViel,
      mittel: Object.fromEntries(FUTTERWERTE.map((k) => [k, summe.mittel[k]])) as Record<Futterwert, number | null>,
      prognose_schnitte: prognose,
      hinweise,
    }
  })
}

// ---------- Ändern ----------

export interface LagerBetroffen {
  schnitte: number
  entnahmen: number
}

/** Wie viele Schnitte und Entnahmen auf den Ort zeigen */
export function lagerBetroffen(s: Store, id: string): LagerBetroffen {
  return {
    schnitte: s.rows('usage_entries').filter((u) => u.ernte?.lager?.some((a) => a.ort === id)).length,
    entnahmen: s.rows('stock_entnahmen').filter((e) => e.lagerort_id === id || e.ziel_lagerort_id === id).length,
  }
}

/**
 * Lagerort löschen (weich). Schnitte und Entnahmen, die darauf zeigen, verlieren nur die Zuordnung; Mengen, Gewicht und
 * Futterwerte bleiben. Gibt zurück, wie viele es betraf.
 */
export function lagerLoeschen(s: Store, id: string): LagerBetroffen {
  const n = lagerBetroffen(s, id)
  s.batch(() => {
    for (const u of s.rows('usage_entries')) {
      if (!u.ernte?.lager?.some((a) => a.ort === id)) continue
      s.put('usage_entries', { id: u.id, ernte: { ...u.ernte, lager: u.ernte.lager.filter((a) => a.ort !== id) } })
    }
    for (const e of s.rows('stock_entnahmen')) {
      if (e.lagerort_id === id) s.put('stock_entnahmen', { id: e.id, lagerort_id: null, ...(e.quelle_element ? { quelle_element: null } : {}) })
      if (e.ziel_lagerort_id === id) s.put('stock_entnahmen', { id: e.id, ziel_lagerort_id: null })
    }
    s.softDelete('lagerorte', id)
  })
  return n
}

/** «Lager ist leer»: ab jetzt zählen nur noch spätere Bewegungen. Gibt den früheren Wert für «Rückgängig» zurück. */
export function lagerLeerSetzen(s: Store, id: string, datum: string): string | null {
  const alt = s.get('lagerorte', id)?.leer_seit ?? null
  s.put('lagerorte', { id, leer_seit: datum })
  return alt
}

export function lagerLeerZuruecksetzen(s: Store, id: string, alt: string | null): void {
  s.put('lagerorte', { id, leer_seit: alt })
}

export interface LagerEingabe {
  id?: string
  name: string
  art: LagerArt
  geometry: string | null
  accuracy_m: number | null
  photo: string | null
  aktiv: boolean
  notes: string | null
}

/** Lagerort speichern (neu oder ändern); `leer_seit` und `plan` bleiben, wie sie sind. Wirft einen Error mit Meldung, wenn die Zeile zu gross wäre. */
export function lagerSpeichern(s: Store, e: LagerEingabe): string {
  const id = e.id ?? crypto.randomUUID()
  const alt = s.get('lagerorte', id)
  const gross = zeileZuGross({ ...(alt ?? {}), photo: e.photo })
  if (gross) throw new Error(gross)
  const sort = alt?.sort_order ?? Math.max(0, ...s.rows('lagerorte').map((o) => o.sort_order)) + 10
  s.put('lagerorte', {
    id,
    name: e.name.trim(),
    art: e.art,
    geometry: e.geometry,
    accuracy_m: e.accuracy_m,
    photo: e.photo,
    aktiv: e.aktiv,
    notes: e.notes?.trim() || null,
    sort_order: sort,
  })
  return id
}

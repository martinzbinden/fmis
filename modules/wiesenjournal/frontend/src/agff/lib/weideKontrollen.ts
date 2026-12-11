// Brix, Entnahme aus dem Lager und Herdenstruktur (seit 0.42, nach den Blättern «BRIX», «Entnahme Stock» und
// «8_STRUCTURE TROUPEAU» im Excel «Suivi pâture» von Grangeneuve). Rein auf dem Store, ohne Oberfläche (testbar).
//
// Wie gerechnet?
//   Brix:    Mittel der Proben morgens und Mittel der Proben abends (je bis 3 Proben, wie Spalten E und I im Excel);
//            Tagesmittel = Mittel aus Morgen- und Abendmittel (nur eines gemessen: dieses).
//   Lager:   kg TS = kg (TS) oder kg FS × TS-Gehalt; kg TS je Kuh und Tag = kg TS ÷ (Kühe × Tage), wie im Excel
//            (z. B. 2190 kg ÷ (42 Kühe × 7 Tage) = 7.45 kg). Vergleich mit der Stallration derselben Tage (dasselbe
//            Futtermittel, ohne Futtermittel: alles Grundfutter der Ration); Hinweis ab 20 % Abweichung.
//   Herde:   Anteile der Laktationsgruppen an den Kühen der Gruppen; R² zwischen Laktationstagen und Milch je Kuh über
//            alle Kontrollen (wie Zelle E17 im Excel, Funktion RSQ).

import type { Store } from '../db/store'
import type { BrixTag, Milchkontrolle, StockEntnahme } from '../types'
import { addDaysIso } from './format'
import { istUmlagerung } from './lagerUmlagern'
import { feld, zahl } from './weideEinrichten'
import type { Kennwert } from './weideleistung-kennwerte'
import { kueheLautHerden, postenLesen, rationAm, saisonLesen, wocheVon } from './weideleistung'

/** Hinweis, wenn die Entnahme je Kuh und Tag so stark von der Ration abweicht (%). Eigene Annahme, zu prüfen. */
export const STOCK_TOLERANZ_PCT = 20
export const BRIX_PROBEN = 3

export const KONTROLLEN_KENNWERTE: Kennwert[] = [
  {
    text: 'Brix: Mittel der bis 3 Proben morgens und abends; Tagesmittel = Mittel aus Morgen- und Abendwert',
    quelle: 'Excel «Suivi pâture» von Grangeneuve, Blatt «BRIX» (Spalten E und I)',
    zuPruefen: 'Tagesmittel aus Morgen und Abend ist eine eigene Festlegung; das Excel zeigt nur die beiden Mittel',
  },
  {
    text: `Entnahme aus dem Lager: kg TS ÷ (Kühe × Tage); Hinweis ab ${STOCK_TOLERANZ_PCT} % Abweichung von der Stallration`,
    quelle: 'Excel «Suivi pâture» von Grangeneuve, Blatt «Entnahme Stock» (kg je Woche, Futterplan kg TS je Kuh und Tag)',
    zuPruefen: `Ob die kg im Excel Frisch- oder Trockensubstanz sind, ist nicht angeschrieben; Toleranz ${STOCK_TOLERANZ_PCT} % ist eine eigene Annahme`,
  },
  {
    text: 'Herdenstruktur: Anteile der Kühe unter 60, 60–200 und über 200 Laktationstagen, Erst- und Mehrlaktierende; R² Laktationstage ↔ Milch je Kuh',
    quelle: 'Excel «Suivi pâture» von Grangeneuve, Blatt «8_STRUCTURE TROUPEAU»',
  },
]

const mittel = (l: number[]) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null)

// ---------- Brix ----------

/** gültige Proben (0–40 °Brix, höchstens 3 je Zeit) */
export function brixLesen(b: unknown): BrixTag | null {
  if (!b || typeof b !== 'object') return null
  const l = (v: unknown) =>
    (Array.isArray(v) ? v : [])
      .map(Number)
      .filter((x) => Number.isFinite(x) && x >= 0 && x <= 40)
      .slice(0, BRIX_PROBEN)
  const r = { morgen: l((b as BrixTag).morgen), abend: l((b as BrixTag).abend) }
  return r.morgen.length || r.abend.length ? r : null
}

/** Brix aus den Eingabefeldern (je bis 3 morgens und abends, Auswertung und Tagesmeldung): leere Felder zählen nicht, sonst wie brixLesen */
export function brixAusFeldern(morgen: string[], abend: string[]): BrixTag | null {
  const w = (l: string[]) => l.map(zahl).filter((x): x is number => x != null)
  return brixLesen({ morgen: w(morgen), abend: w(abend) })
}

/** Eingabefelder (je BRIX_PROBEN, leer = '') aus einer gespeicherten Messung */
export function brixFelder(b: unknown): { morgen: string[]; abend: string[] } {
  const r = brixLesen(b)
  const f = (l: number[] | undefined) => Array.from({ length: BRIX_PROBEN }, (_, i) => feld(l?.[i]))
  return { morgen: f(r?.morgen), abend: f(r?.abend) }
}

export interface BrixMittel {
  morgen: number | null
  abend: number | null
  tag: number | null
}

export function brixMittel(b: BrixTag | null | undefined): BrixMittel {
  const r = brixLesen(b)
  const morgen = r ? mittel(r.morgen) : null
  const abend = r ? mittel(r.abend) : null
  const beide = [morgen, abend].filter((x): x is number => x != null)
  return { morgen, abend, tag: mittel(beide) }
}

export interface BrixZeile extends BrixMittel {
  datum: string
  proben: BrixTag
  niederschlag_mm: number | null
}

export function brixJahr(s: Store, jahr: number): BrixZeile[] {
  return s
    .rows('daily_farm_log')
    .filter((l) => l.entry_date.startsWith(`${jahr}-`) && brixLesen(l.brix))
    .map((l) => ({ datum: l.entry_date, proben: brixLesen(l.brix)!, niederschlag_mm: l.niederschlag_mm, ...brixMittel(l.brix) }))
    .sort((a, b) => (a.datum < b.datum ? -1 : 1))
}

/** Brix eines Tages speichern (null oder keine Probe = löschen; der Tageseintrag bleibt) */
export function brixSpeichern(s: Store, datum: string, b: BrixTag | null): void {
  const log = s.rows('daily_farm_log').find((l) => l.entry_date === datum)
  const r = brixLesen(b)
  if (!log && !r) return
  s.put('daily_farm_log', { id: log?.id ?? crypto.randomUUID(), entry_date: datum, brix: r })
}

// ---------- Entnahme aus dem Lager ----------

export interface StockErgebnis {
  von: string
  kg_ts: number | null
  kuehe: number | null
  kuehe_quelle: 'eingetragen' | 'woche' | 'herde' | null
  kg_ts_kuh_tag: number | null
  /** kg TS je Kuh und Tag laut Stallration (Mittel der Tage mit Ration) */
  ration_kg_ts: number | null
  /** womit verglichen wird */
  ration_text: string
  abweichung_pct: number | null
  hinweis: string | null
  fehlt: 'kg' | 'ts' | 'kuehe' | null
}

/** TS-Gehalt (%) einer Entnahme: bei «TS» 100, sonst eigener Wert, sonst der des Futtermittels; null = unbekannt */
export function stockTs(s: Store, e: Pick<StockEntnahme, 'bezug' | 'ts_pct' | 'futtermittel_id'>): number | null {
  const f = e.futtermittel_id ? s.rows('futtermittel', true).find((x) => x.id === e.futtermittel_id) ?? null : null
  return e.bezug === 'ts' ? 100 : e.ts_pct ?? f?.ts_pct ?? null
}

/** kg TS einer Entnahme (kg × TS-Gehalt); null, wenn kg oder TS fehlen. Auch für den Bestand je Lagerort (lib/lager.ts). */
export function stockKgTs(s: Store, e: Pick<StockEntnahme, 'kg' | 'bezug' | 'ts_pct' | 'futtermittel_id'>): number | null {
  const ts = stockTs(s, e)
  return e.kg == null || ts == null ? null : (e.kg * ts) / 100
}

export function stockRechnen(s: Store, e: StockEntnahme): StockErgebnis {
  const tage = Math.max(1, Math.round(e.tage || 7))
  const von = addDaysIso(e.bis, -(tage - 1))
  const f = e.futtermittel_id ? s.rows('futtermittel', true).find((x) => x.id === e.futtermittel_id) ?? null : null
  const ts = stockTs(s, e)
  const kg_ts = stockKgTs(s, e)
  const z = saisonLesen(s, Number(e.bis.slice(0, 4)))
  // Kühe: eingetragen, sonst aus der Weidewoche, in die das Ende fällt, sonst aus der Herde
  const woche = s.rows('weide_wochen').find((w) => w.kuehe != null && w.bis >= e.bis && wocheVon(w.bis) <= e.bis)
  const herde = kueheLautHerden(s, z)
  const [kuehe, kuehe_quelle] =
    e.kuehe != null && e.kuehe > 0 ? [e.kuehe, 'eingetragen' as const] : woche?.kuehe ? [woche.kuehe, 'woche' as const] : herde ? [herde, 'herde' as const] : [null, null]
  const kg_ts_kuh_tag = kg_ts != null && kuehe ? kg_ts / (kuehe * tage) : null
  // Ration derselben Tage: dasselbe Futtermittel, ohne Futtermittel alles Grundfutter
  const futter = new Map(s.rows('futtermittel', true).map((x) => [x.id, x]))
  const jeTag: number[] = []
  for (let d = von; d <= e.bis; d = addDaysIso(d, 1)) {
    const r = rationAm(s, z, d)
    if (!r) continue
    let sum = 0
    for (const p of postenLesen(r)) {
      const pf = futter.get(p.futtermittel_id)
      if (e.futtermittel_id ? p.futtermittel_id !== e.futtermittel_id : (pf?.gruppe ?? 'grund') !== 'grund') continue
      const pts = p.ts_pct ?? pf?.ts_pct ?? null
      if (pts != null) sum += (Number(p.kg_fs) * pts) / 100
    }
    jeTag.push(sum)
  }
  const ration_kg_ts = jeTag.length ? mittel(jeTag) : null
  const abweichung_pct = kg_ts_kuh_tag != null && ration_kg_ts ? ((kg_ts_kuh_tag - ration_kg_ts) / ration_kg_ts) * 100 : null
  const fehlt = e.kg == null ? 'kg' : ts == null ? 'ts' : !kuehe ? 'kuehe' : null
  return {
    von,
    kg_ts,
    kuehe,
    kuehe_quelle,
    kg_ts_kuh_tag,
    ration_kg_ts,
    ration_text: f ? `${f.name} in der Stallration` : 'Grundfutter der Stallration',
    abweichung_pct,
    hinweis:
      abweichung_pct != null && Math.abs(abweichung_pct) > STOCK_TOLERANZ_PCT
        ? `${abweichung_pct > 0 ? 'mehr' : 'weniger'} als laut Ration (${Math.round(abweichung_pct)} %) – Ration, Kühe oder Gewicht prüfen`
        : kg_ts_kuh_tag != null && ration_kg_ts == null
          ? 'keine Ration zum Vergleich'
          : null,
    fehlt,
  }
}

export interface StockZeile {
  e: StockEntnahme
  name: string
  /** Name des Lagerorts (seit 0.53); null = keinem Ort zugeordnet */
  lager: string | null
  r: StockErgebnis
}

export function stockJahr(s: Store, jahr: number): StockZeile[] {
  const futter = new Map(s.rows('futtermittel', true).map((x) => [x.id, x.name]))
  const orte = new Map(s.rows('lagerorte').map((x) => [x.id, x.name]))
  return s
    .rows('stock_entnahmen')
    // Umlagern/Pressen (seit 0.58) ist keine Verfütterung: nicht in der Auswertung «Entnahme aus dem Lager»
    .filter((e) => !istUmlagerung(e) && e.bis.startsWith(`${jahr}-`))
    .sort((a, b) => (a.bis < b.bis ? -1 : 1))
    .map((e) => ({ e, name: e.futtermittel_id ? futter.get(e.futtermittel_id) ?? '?' : 'Grundfutter', lager: (e.lagerort_id && orte.get(e.lagerort_id)) || null, r: stockRechnen(s, e) }))
}

// ---------- Herdenstruktur ----------

export interface Herdenstruktur {
  /** Kühe in den Laktationsgruppen (Summe) */
  gruppen: number | null
  pct_unter60: number | null
  pct_60_200: number | null
  pct_ueber200: number | null
  pct_erst: number | null
  hinweis: string | null
}

export function herdenstruktur(m: Milchkontrolle): Herdenstruktur {
  const g = [m.kuehe_unter60, m.kuehe_60_200, m.kuehe_ueber200]
  const n = g.some((x) => x != null) ? g.reduce<number>((a, b) => a + (b ?? 0), 0) : null
  const l = m.erstlaktierende != null || m.mehrlaktierende != null ? (m.erstlaktierende ?? 0) + (m.mehrlaktierende ?? 0) : null
  const pct = (x: number | null, von: number | null) => (x != null && von ? (x / von) * 100 : null)
  const ungleich = [n, l].filter((x) => x != null && m.kuehe != null && x !== m.kuehe)
  return {
    gruppen: n,
    pct_unter60: pct(m.kuehe_unter60, n),
    pct_60_200: pct(m.kuehe_60_200, n),
    pct_ueber200: pct(m.kuehe_ueber200, n),
    pct_erst: pct(m.erstlaktierende, l),
    hinweis: ungleich.length ? `Gruppen ergeben ${ungleich[0]} Kühe, gemolken ${m.kuehe}` : null,
  }
}

/** Bestimmtheitsmass R² (wie RSQ im Excel); null bei weniger als 3 Paaren oder ohne Streuung */
export function bestimmtheitsmass(x: number[], y: number[]): number | null {
  const n = Math.min(x.length, y.length)
  if (n < 3) return null
  const mx = x.slice(0, n).reduce((a, b) => a + b, 0) / n
  const my = y.slice(0, n).reduce((a, b) => a + b, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my)
    sxx += (x[i] - mx) ** 2
    syy += (y[i] - my) ** 2
  }
  return sxx && syy ? (sxy * sxy) / (sxx * syy) : null
}

export interface MilchkontrolleZeile {
  m: Milchkontrolle
  h: Herdenstruktur
}

export function milchkontrollenJahr(s: Store, jahr: number | null): { zeilen: MilchkontrolleZeile[]; r2: number | null } {
  const zeilen = s
    .rows('milchkontrollen')
    .filter((m) => jahr == null || m.datum.startsWith(`${jahr}-`))
    .sort((a, b) => (a.datum < b.datum ? -1 : 1))
    .map((m) => ({ m, h: herdenstruktur(m) }))
  const paare = zeilen.filter((z) => z.m.laktationstage != null && z.m.milch_kg_kuh != null)
  return { zeilen, r2: bestimmtheitsmass(paare.map((z) => z.m.laktationstage!), paare.map((z) => z.m.milch_kg_kuh!)) }
}

/** Für die Anzeige einer Saison: deren Kontrollen, sonst die des letzten früheren Jahres mit Kontrollen */
export function milchkontrollenAnzeige(s: Store, jahr: number): { jahr: number; zeilen: MilchkontrolleZeile[]; r2: number | null } {
  const j = milchkontrollenJahr(s, jahr)
  if (j.zeilen.length) return { jahr, ...j }
  const frueher = s.rows('milchkontrollen').map((m) => Number(m.datum.slice(0, 4))).filter((x) => x < jahr)
  if (!frueher.length) return { jahr, ...j }
  const letztes = Math.max(...frueher)
  return { jahr: letztes, ...milchkontrollenJahr(s, letztes) }
}

// ---------- CSV ----------

const zahlCsv = (v: number | null | undefined, st = 2) => (v == null ? '' : String(Math.round(v * 10 ** st) / 10 ** st).replace('.', ','))

export function kontrollenCsv(s: Store, jahr: number, was: 'brix' | 'stock' | 'herde'): string {
  const out: string[] = []
  if (was === 'brix') {
    out.push('Datum;Morgen 1;Morgen 2;Morgen 3;Mittel morgens;Abend 1;Abend 2;Abend 3;Mittel abends;Tagesmittel;Niederschlag mm')
    for (const z of brixJahr(s, jahr)) {
      const p = (l: number[]) => [0, 1, 2].map((i) => zahlCsv(l[i] ?? null, 1))
      out.push([z.datum, ...p(z.proben.morgen), zahlCsv(z.morgen), ...p(z.proben.abend), zahlCsv(z.abend), zahlCsv(z.tag), zahlCsv(z.niederschlag_mm, 1)].join(';'))
    }
  } else if (was === 'stock') {
    out.push('von;bis;Tage;Futtermittel;kg;Bezug;TS %;kg TS;Kühe;kg TS je Kuh und Tag;Ration kg TS je Kuh und Tag;Abweichung %;Hinweis;Lagerort')
    for (const { e, name, lager, r } of stockJahr(s, jahr))
      out.push(
        [r.von, e.bis, e.tage, name.replace(/;/g, ','), zahlCsv(e.kg, 1), e.bezug.toUpperCase(), zahlCsv(e.bezug === 'ts' ? 100 : e.ts_pct, 1), zahlCsv(r.kg_ts, 1), r.kuehe ?? '', zahlCsv(r.kg_ts_kuh_tag), zahlCsv(r.ration_kg_ts), zahlCsv(r.abweichung_pct, 0), r.hinweis ?? '', (lager ?? '').replace(/;/g, ',')].join(';'),
      )
  } else {
    out.push('Datum;Kühe;Laktationstage;kg Milch je Kuh;unter 60 Tage;60–200 Tage;über 200 Tage;Erstlaktierende;Mehrlaktierende;% unter 60;% 60–200;% über 200;% Erstlaktierende')
    for (const { m, h } of milchkontrollenJahr(s, jahr).zeilen)
      out.push(
        [m.datum, m.kuehe ?? '', zahlCsv(m.laktationstage, 0), zahlCsv(m.milch_kg_kuh, 1), m.kuehe_unter60 ?? '', m.kuehe_60_200 ?? '', m.kuehe_ueber200 ?? '', m.erstlaktierende ?? '', m.mehrlaktierende ?? '', zahlCsv(h.pct_unter60, 0), zahlCsv(h.pct_60_200, 0), zahlCsv(h.pct_ueber200, 0), zahlCsv(h.pct_erst, 0)].join(';'),
      )
  }
  return out.join('\r\n') + '\r\n'
}

// Ernte mit Gewicht, TS und Futterwert (seit 0.40, nach dem «Rapport de récolte» von Grangeneuve). Rein auf dem Store.
//
// Wie gerechnet? (wie im Excel, Spalten F–I und S–W, Zeilen 26/27)
//   kg Frischsubstanz = Menge × kg je Einheit (Fuder/Ladewagen, Ballen, Stück); bei «kg» die Menge selbst
//   kg TS = kg Frischsubstanz × TS % / 100; bei «dt TS» Menge × 100
//   kg TS je ha = kg TS / geerntete Fläche (ha); dt TS = kg TS / 100
//   Summe eines Futterwerts = Σ Wert je kg TS × kg TS; Mittel = Summe / Σ kg TS der Schnitte mit diesem Wert (nach kg TS
//   gewichtet). Im Excel steht in H «dt MS/parcelle», gerechnet sind aber kg TS (Beschriftung falsch, Werte richtig).

import type { Store } from '../db/store'
import type { ErnteAngaben, LagerAnteil, Parcel, UsageEntry, YieldUnit } from '../types'
import type { Kennwert } from './weideleistung-kennwerte'
import { YIELD_UNIT_LABEL } from './format'
import { belueftungCsv } from './belueftung'

/** Nutzungen mit Ernte */
export const ERNTE_TYPEN = new Set(['eingrasen', 'silage', 'duerrfutter_bel', 'duerrfutter_unbel'])
/** Einheiten, bei denen das Gewicht je Einheit gebraucht wird */
export const EINHEIT_MIT_GEWICHT = new Set<YieldUnit>(['fu', 'rb', 'st'])

export const FUTTERWERTE = ['nel_mj', 'apde_g', 'apdn_g', 'rp_g', 'rf_g'] as const
export type Futterwert = (typeof FUTTERWERTE)[number]
export const FUTTERWERT_LABEL: Record<Futterwert, { kurz: string; einheit: string }> = {
  nel_mj: { kurz: 'NEL', einheit: 'MJ' },
  apde_g: { kurz: 'APDE', einheit: 'g' },
  apdn_g: { kurz: 'APDN', einheit: 'g' },
  rp_g: { kurz: 'RP', einheit: 'g' },
  rf_g: { kurz: 'RF', einheit: 'g' },
}

/**
 * Abzug bei Bodentrocknung gegenüber Belüftung: NEL × 0.96, APDE × 0.97. Quelle: «Rapport de récolte» von Grangeneuve,
 * Zellen N9/O9, N13/O13, N14/O14 (=5.8*0.96, =95*0.97). Nur ein Angebot im Editor; zu prüfen mit den Agroscope-Tabellen.
 */
export const BODENTROCKNUNG_FAKTOR = { nel_mj: 0.96, apde_g: 0.97 } as const

export const ERNTE_KENNWERTE: Kennwert[] = [
  {
    text: 'Ernte: kg TS = Menge × kg je Einheit × TS %; kg TS je ha = kg TS / geerntete Fläche; Mittel der Futterwerte nach kg TS gewichtet',
    quelle: '«Rapport de récolte» von Grangeneuve, Spalten F–I und Zeilen 26/27',
  },
  {
    text: 'Abzug Bodentrocknung: NEL −4 %, APDE −3 % gegenüber Belüftung (Knopf im Editor)',
    quelle: '«Rapport de récolte» von Grangeneuve, Zellen N9/O9',
    zuPruefen: 'Faktoren aus dem Excel, nicht aus den Agroscope-Tabellen belegt',
  },
]

export const ERNTE_LEER: ErnteAngaben = {
  kg_je_einheit: null, ballenart: null, ts_pct: null, flaeche_a: null, stadium: null, botanik: null, bodentrocknung: null,
  nel_mj: null, apde_g: null, apdn_g: null, rp_g: null, rf_g: null, werte_quelle: null, werte_ref: null,
}

const pos = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

export interface ErnteRechnung {
  kg_fs: number | null
  kg_ts: number | null
  flaeche_ha: number | null
  kg_ts_ha: number | null
  /** was für kg TS fehlt */
  fehlt: 'menge' | 'gewicht' | 'ts' | null
}

/** kg FS, kg TS und kg TS je ha eines Schnitts */
export function ernteRechnen(u: Pick<UsageEntry, 'yield_amount' | 'yield_unit' | 'ernte'>, parzelleA: number | null): ErnteRechnung {
  const e = u.ernte ?? null
  const flA = pos(e?.flaeche_a) ? e.flaeche_a : pos(parzelleA) ? parzelleA : null
  const flaeche_ha = flA != null ? flA / 100 : null
  const menge = u.yield_amount != null ? Number(u.yield_amount) : null
  let kg_fs: number | null = null
  let kg_ts: number | null = null
  let fehlt: ErnteRechnung['fehlt'] = null
  if (!pos(menge) || !u.yield_unit) fehlt = 'menge'
  else if (u.yield_unit === 'dt_ts') kg_ts = menge * 100
  else {
    if (u.yield_unit === 'kg') kg_fs = menge
    else if (pos(e?.kg_je_einheit)) kg_fs = menge * e.kg_je_einheit
    else fehlt = 'gewicht'
    if (kg_fs != null) {
      if (pos(e?.ts_pct)) kg_ts = (kg_fs * e.ts_pct) / 100
      else fehlt = 'ts'
    }
  }
  return { kg_fs, kg_ts, flaeche_ha, kg_ts_ha: kg_ts != null && flaeche_ha ? kg_ts / flaeche_ha : null, fehlt }
}

export interface ErnteZeile {
  id: string
  parcel_id: string
  datum: string
  /** n-ter Schnitt der Parzelle im Jahr */
  nr: number
  usage_type: string
  menge: number | null
  einheit: YieldUnit | null
  ernte: ErnteAngaben | null
  /** wo der Schnitt liegt (Namen der Lagerorte, mit Menge); leer = nicht erfasst */
  lager: string
  r: ErnteRechnung
}

export interface ErnteSumme {
  schnitte: number
  /** Schnitte ohne kg TS */
  ohne_ts: number
  kg_ts: number
  /** Σ Wert × kg TS (MJ bzw. g) */
  summen: Record<Futterwert, number>
  /** nach kg TS gewichtetes Mittel je kg TS; null ohne Wert */
  mittel: Record<Futterwert, number | null>
  /** kg TS, auf die sich das Mittel bezieht */
  kg_ts_mit: Record<Futterwert, number>
  /** Schnitte mit kg TS und Prognosewerten aus Pratum: zählen zur Menge, nicht zum Mittel und nicht zu den Summen (seit 0.55.1) */
  prognosen: number
  /**
   * Mittel nur aus den Prognosen, je Futterwert nur dort, wo kein gemessener Wert vorhanden ist (sonst null). Die Anzeige zeigt es
   * gekennzeichnet als «Prognose» statt eines leeren Felds.
   */
  mittel_prognose: Record<Futterwert, number | null>
}

/** Prognosewerte aus Pratum (vor der Ernte geschätzt, keine Analyse des fertigen Futters) */
export const istPrognose = (e: ErnteAngaben | null | undefined): boolean => e?.werte_quelle === 'pratum'

export function ernteSumme(zeilen: ErnteZeile[]): ErnteSumme {
  const leer = () => ({ nel_mj: 0, apde_g: 0, apdn_g: 0, rp_g: 0, rf_g: 0 })
  const summen = leer()
  const kg_ts_mit = leer()
  const p_summen = leer()
  const p_kg = leer()
  let kg = 0
  let ohne = 0
  let prognosen = 0
  for (const z of zeilen) {
    if (z.r.kg_ts == null) {
      ohne++
      continue
    }
    kg += z.r.kg_ts
    const prognose = istPrognose(z.ernte)
    if (prognose) prognosen++
    for (const k of FUTTERWERTE) {
      const v = z.ernte?.[k]
      if (v == null || !Number.isFinite(v)) continue
      if (prognose) {
        p_summen[k] += v * z.r.kg_ts
        p_kg[k] += z.r.kg_ts
      } else {
        summen[k] += v * z.r.kg_ts
        kg_ts_mit[k] += z.r.kg_ts
      }
    }
  }
  const mittel = Object.fromEntries(FUTTERWERTE.map((k) => [k, kg_ts_mit[k] > 0 ? summen[k] / kg_ts_mit[k] : null])) as Record<Futterwert, number | null>
  const mittel_prognose = Object.fromEntries(FUTTERWERTE.map((k) => [k, kg_ts_mit[k] === 0 && p_kg[k] > 0 ? p_summen[k] / p_kg[k] : null])) as Record<Futterwert, number | null>
  return { schnitte: zeilen.length, ohne_ts: ohne, kg_ts: kg, summen, mittel, kg_ts_mit, prognosen, mittel_prognose }
}

export interface ErnteParzelle {
  parcel_id: string
  name: string
  ha: number | null
  zeilen: ErnteZeile[]
  summe: ErnteSumme
  /** Jahresertrag kg TS je ha Parzelle */
  kg_ts_ha: number | null
}

/** Ernte-Übersicht eines Jahres: je Parzelle die Schnitte mit Summen, dazu die Saison */
export function ernteUebersicht(s: Store, jahr: number): { parzellen: ErnteParzelle[]; saison: ErnteSumme } {
  const parcels = new Map<string, Parcel>(s.rows('parcels', true).map((p) => [p.id, p]))
  const orte = new Map(s.rows('lagerorte').map((o) => [o.id, o.name]))
  const je = new Map<string, UsageEntry[]>()
  for (const u of s.rows('usage_entries')) {
    if (!ERNTE_TYPEN.has(u.usage_type) || !u.entry_date.startsWith(`${jahr}-`)) continue
    ;(je.get(u.parcel_id) ?? je.set(u.parcel_id, []).get(u.parcel_id)!).push(u)
  }
  const parzellen: ErnteParzelle[] = []
  for (const [pid, l] of je) {
    const p = parcels.get(pid)
    l.sort((a, b) => (a.entry_date < b.entry_date ? -1 : a.entry_date > b.entry_date ? 1 : a.id < b.id ? -1 : 1))
    const zeilen = l.map<ErnteZeile>((u, i) => ({
      id: u.id,
      parcel_id: pid,
      datum: u.entry_date,
      nr: i + 1,
      usage_type: u.usage_type,
      menge: u.yield_amount,
      einheit: u.yield_unit,
      ernte: u.ernte ?? null,
      lager: lagerText(u.ernte?.lager, orte, u.yield_unit, (n) => String(Math.round(n * 100) / 100).replace('.', ',')),
      r: ernteRechnen(u, p?.area_a ?? null),
    }))
    const summe = ernteSumme(zeilen)
    const ha = p?.area_a != null && p.area_a > 0 ? p.area_a / 100 : null
    parzellen.push({ parcel_id: pid, name: p?.name ?? '?', ha, zeilen, summe, kg_ts_ha: ha && summe.kg_ts > 0 ? summe.kg_ts / ha : null })
  }
  parzellen.sort((a, b) => {
    const pa = parcels.get(a.parcel_id)
    const pb = parcels.get(b.parcel_id)
    return (pa?.sort_order ?? 0) - (pb?.sort_order ?? 0) || a.name.localeCompare(b.name, 'de')
  })
  return { parzellen, saison: ernteSumme(parzellen.flatMap((p) => p.zeilen)) }
}

/** Abzug Bodentrocknung auf NEL und APDE anwenden (gerundet wie im Excel auf 3 bzw. 2 Stellen) */
export function bodentrocknungAbzug(e: ErnteAngaben): ErnteAngaben {
  return {
    ...e,
    nel_mj: e.nel_mj != null ? Math.round(e.nel_mj * BODENTROCKNUNG_FAKTOR.nel_mj * 1000) / 1000 : null,
    apde_g: e.apde_g != null ? Math.round(e.apde_g * BODENTROCKNUNG_FAKTOR.apde_g * 100) / 100 : null,
  }
}

/** Futterwerte (aus der Futterwert-App) in einen Schnitt übernehmen; TS nur, wenn gewünscht */
export function futterwerteInSchnitt(
  s: Store,
  id: string,
  w: { nel_mj: number; apde_g: number | null; apdn_g: number | null; rp_g: number | null; rf_g: number | null; ts_pct?: number | null; ref: string },
): void {
  const u = s.get('usage_entries', id)
  if (!u) throw new Error('Schnitt nicht gefunden')
  const alt = { ...ERNTE_LEER, ...(u.ernte ?? {}) }
  s.put('usage_entries', {
    id,
    ernte: {
      ...alt,
      nel_mj: w.nel_mj,
      apde_g: w.apde_g,
      apdn_g: w.apdn_g,
      rp_g: w.rp_g,
      rf_g: w.rf_g,
      ...(w.ts_pct != null ? { ts_pct: w.ts_pct } : {}),
      werte_quelle: 'futterwert',
      werte_ref: w.ref,
    },
  })
}

/**
 * Wo ein Schnitt liegt, als Text («Heustock Nord (6 Fuder); Box 2 (6 Fuder)»; ganzer Schnitt: nur der Name). Unbekannte oder
 * gelöschte Orte werden ausgelassen.
 */
export function lagerText(lager: LagerAnteil[] | null | undefined, orte: ReadonlyMap<string, string>, einheit: YieldUnit | null, fmt: (n: number) => string): string {
  return (lager ?? [])
    .filter((a) => orte.has(a.ort))
    .map((a) => (a.menge == null ? orte.get(a.ort)! : `${orte.get(a.ort)} (${fmt(a.menge)}${einheit ? ` ${YIELD_UNIT_LABEL[einheit] ?? einheit}` : ''})`))
    .join('; ')
}

const z = (v: number | null | undefined, st = 1) => (v == null || !Number.isFinite(v) ? '' : v.toFixed(st).replace('.', ','))
const text = (v: string) => (/[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

/** CSV der Ernte (Semikolon, Dezimalkomma): eine Zeile je Schnitt, je Parzelle eine Summe, am Schluss die Saison */
export function ernteCsv(s: Store, jahr: number): string {
  const { parzellen, saison } = ernteUebersicht(s, jahr)
  const kopf = [
    'Parzelle', 'Schnitt', 'Datum', 'Nutzung', 'Menge', 'Einheit', 'kg je Einheit', 'TS %', 'Fläche ha', 'kg FS', 'kg TS', 'dt TS', 'kg TS/ha', 'Stadium', 'Botanik',
    'Bodentrocknung', 'Lagerort', 'NEL MJ/kg TS', 'APDE g/kg TS', 'APDN g/kg TS', 'RP g/kg TS', 'RF g/kg TS', 'Futterwerte Herkunft', 'Belüftung',
  ]
  const out = [kopf.join(';')]
  const summe = (name: string, x: ErnteSumme, ha: number | null) =>
    [text(name), 'Summe', '', '', '', '', '', '', z(ha, 2), '', z(x.kg_ts, 0), z(x.kg_ts / 100, 1), z(ha && x.kg_ts ? x.kg_ts / ha : null, 0), '', '', '', '',
      z(x.mittel.nel_mj, 2), z(x.mittel.apde_g, 1), z(x.mittel.apdn_g, 1), z(x.mittel.rp_g, 1), z(x.mittel.rf_g, 1),
      x.prognosen ? `gewichtet nach kg TS, ohne ${x.prognosen} Prognose(n)` : 'gewichtet nach kg TS', ''].join(';')
  for (const p of parzellen) {
    for (const r of p.zeilen) {
      const e = r.ernte
      out.push(
        [
          text(p.name), r.nr, r.datum, r.usage_type, z(r.menge, 2), r.einheit ?? '', z(e?.kg_je_einheit, 0), z(e?.ts_pct, 1), z(r.r.flaeche_ha, 2), z(r.r.kg_fs, 0),
          z(r.r.kg_ts, 0), z(r.r.kg_ts != null ? r.r.kg_ts / 100 : null, 1), z(r.r.kg_ts_ha, 0), z(e?.stadium, 1), text(e?.botanik ?? ''),
          e?.bodentrocknung == null ? '' : e.bodentrocknung ? 'ja' : 'nein', text(r.lager), z(e?.nel_mj, 2), z(e?.apde_g, 1), z(e?.apdn_g, 1), z(e?.rp_g, 1), z(e?.rf_g, 1),
          text(
            e?.werte_quelle === 'futterwert'
              ? (e.werte_ref ?? 'Futterwert-App')
              : e?.werte_quelle === 'pratum'
                ? `Prognose aus Pratum${e.werte_ref ? ` (${e.werte_ref})` : ''}`
                : e?.werte_quelle === 'eigen'
                  ? 'eigen'
                  : '',
          ),
          text(belueftungCsv(e?.belueftung)),
        ].join(';'),
      )
    }
    out.push(summe(p.name, p.summe, p.ha))
  }
  out.push(summe(`Saison ${jahr}`, saison, null))
  return out.join('\r\n') + '\r\n'
}

// FMIS: Inventur je Lagerort (Tabelle lager_inventuren, schema/0033; das AGFF-Journal kennt sie nicht). Rein, ohne Oberfläche.
//
//   Bestand = letzte Inventur + Bewegungen NACH ihrem Datum. Sie ersetzt alles bis und mit diesem Tag, auch ein «leer seit»
//   am selben Tag oder früher; ein späteres «leer seit» setzt sie ausser Kraft. Mehrere Zeilen am selben Tag gelten zusammen,
//   je Futterart die zuletzt geänderte.
//
// Gleich rechnet der Server für die Buchhaltung (backend/app/lager_bestand.py); beide prüfen testdaten/lager_inventar.json.
// Die Bewegungen rechnet lagerUebersicht aus dem Spiegel, unverändert: Sie bekommt das Datum der Inventur als «leer seit».

import type { Store } from '../db/store'
import type { LagerArt, Lagerort } from '../types'
import { lagerUebersicht, type LagerBestand } from '../lib/lager'
import { DICHTE_SILAGE, DICHTE_STUFEN, DICHTE_STUFE_VORGABE } from '../lib/lagerSchichten'
import { ballenAuswahl, gewichtBeiTs, type BallenWahl } from '../lib/weideBallen'

export const INVENTUR_ARTEN = ['duerrfutter_belueftet', 'duerrfutter_unbelueftet', 'silage'] as const
export type InventurArt = (typeof INVENTUR_ARTEN)[number]
export const INVENTUR_ART_LABEL: Record<InventurArt, string> = {
  duerrfutter_belueftet: 'Heu/Emd belüftet',
  duerrfutter_unbelueftet: 'Heu/Emd unbelüftet',
  silage: 'Silage',
}

export type InventurEingabe = 'm3' | 'ballen' | 'dt_heu' | 'kg_ts'
export const EINGABE_LABEL: Record<InventurEingabe, string> = { m3: 'm³', ballen: 'Ballen', dt_heu: 'dt Lagerheu', kg_ts: 'kg TS' }

/** TS-Gehalt von lagertrockenem Dürrfutter, wie im Export (TS_LAGER) */
export const TS_LAGERHEU = 88
export const TS_VORGABE: Record<InventurArt, number> = { duerrfutter_belueftet: TS_LAGERHEU, duerrfutter_unbelueftet: TS_LAGERHEU, silage: 40 }

export interface Inventur {
  id: string
  lagerort_id: string
  datum: string
  art: InventurArt
  kg_ts: number
  eingabe: InventurEingabe
  menge: number | null
  kg_je_ballen: number | null
  raumgewicht: number | null
  ts_pct: number | null
  notes: string | null
  updated_at: string
}

const zahl = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const zeit = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ''))

/** Zeile aus pglite (numeric als Text, date als Date) */
export function inventurVonDb(r: Record<string, unknown>): Inventur {
  return {
    id: String(r.id),
    lagerort_id: String(r.lagerort_id),
    datum: zeit(r.datum).slice(0, 10),
    art: r.art as InventurArt,
    kg_ts: zahl(r.kg_ts) ?? 0,
    eingabe: r.eingabe as InventurEingabe,
    menge: zahl(r.menge),
    kg_je_ballen: zahl(r.kg_je_ballen),
    raumgewicht: zahl(r.raumgewicht),
    ts_pct: zahl(r.ts_pct),
    notes: (r.notes as string | null) ?? null,
    updated_at: zeit(r.updated_at),
  }
}

// ---------- Bestand ----------

/** Geltende Inventur eines Orts: alle Zeilen des letzten Tages, je Art die zuletzt geänderte; null ohne (oder mit späterem «leer seit») */
export function geltendeInventur(ort: Pick<Lagerort, 'id' | 'leer_seit'>, inventuren: Inventur[]): { datum: string; zeilen: Inventur[]; kg_ts: number } | null {
  const hier = inventuren.filter((i) => i.lagerort_id === ort.id && INVENTUR_ARTEN.includes(i.art))
  const datum = hier.reduce((a, i) => (i.datum > a ? i.datum : a), '')
  if (!datum || (ort.leer_seit && ort.leer_seit > datum)) return null
  const neuer = (a: Inventur, b: Inventur) => (a.updated_at === b.updated_at ? a.id > b.id : a.updated_at > b.updated_at)
  const zeilen = INVENTUR_ARTEN.flatMap((art) => {
    const z = hier.filter((i) => i.datum === datum && i.art === art)
    return z.length ? [z.reduce((a, b) => (neuer(b, a) ? b : a))] : []
  })
  return { datum, zeilen, kg_ts: zeilen.reduce((a, i) => a + i.kg_ts, 0) }
}

export interface BestandMitInventur {
  /** Bewegungen seit der Inventur; `bestand_kg_ts` darin ist ohne die Inventur */
  seither: LagerBestand
  inventur: { datum: string; zeilen: Inventur[]; kg_ts: number } | null
  bestand_kg_ts: number
}

export function bestandMitInventur(s: Store, inventuren: Inventur[]): BestandMitInventur[] {
  const gilt = new Map(s.rows('lagerorte').map((o) => [o.id, geltendeInventur(o, inventuren)]))
  // derselbe Store, nur mit dem Datum der Inventur als «leer seit»; geschrieben wird darüber nichts
  const sicht = Object.create(s) as Store
  sicht.rows = ((t: 'lagerorte', geloeschte?: boolean) => {
    const zeilen = s.rows(t, geloeschte)
    return t === 'lagerorte' ? zeilen.map((o) => ({ ...o, leer_seit: gilt.get(o.id)?.datum ?? o.leer_seit })) : zeilen
  }) as Store['rows']
  return lagerUebersicht(sicht).map((seither) => {
    const inventur = gilt.get(seither.ort.id) ?? null
    return { seither, inventur, bestand_kg_ts: (inventur?.kg_ts ?? 0) + seither.bestand_kg_ts }
  })
}

// ---------- Eingabe ----------

/** Stichtag zum Vorbelegen: 31.12., im Januar und Februar der des Vorjahres */
export function inventurStichtag(heute: string): string {
  const jahr = Number(heute.slice(0, 4))
  return `${Number(heute.slice(5, 7)) <= 2 ? jahr - 1 : jahr}-12-31`
}

/** Zahl aus einem Eingabefeld: Komma oder Punkt, Tausenderzeichen erlaubt; null, wenn leer oder keine Zahl ab 0 */
export function zahlLesen(t: string): number | null {
  const x = t.replace(/['’\s]/g, '').replace(',', '.')
  return /^\d+(\.\d*)?$|^\.\d+$/.test(x) ? Number(x) : null
}

export interface Messung {
  eingabe: InventurEingabe
  menge: number | null
  kg_je_ballen: number | null
  raumgewicht: number | null
  ts_pct: number | null
}

/** kg TS aus der Eingabe, auf 0,1 kg; null, solange etwas fehlt */
export function messungKgTs(m: Messung): number | null {
  if (m.menge == null || m.menge < 0) return null
  const ts = m.ts_pct != null && m.ts_pct > 0 && m.ts_pct <= 100 ? m.ts_pct / 100 : null
  const mal = (je: number | null) => (je != null && je > 0 && ts != null ? m.menge! * je * ts : null)
  const kg =
    m.eingabe === 'kg_ts' ? m.menge : m.eingabe === 'dt_heu' ? (m.menge * 100 * TS_LAGERHEU) / 100 : mal(m.eingabe === 'ballen' ? m.kg_je_ballen : m.raumgewicht)
  return kg == null ? null : Math.round(kg * 10) / 10
}

const SILOS: LagerArt[] = ['hochsilo', 'betonsilo', 'siloschlauch', 'fahrsilo']

export const artVorschlag = (ort: LagerArt): InventurArt => (SILOS.includes(ort) || ort === 'ballenlager' ? 'silage' : 'duerrfutter_belueftet')
export const eingabeVorschlag = (ort: LagerArt): InventurEingabe => (ort === 'ballenlager' ? 'ballen' : 'm3')

/** Stufen für loses Dürrfutter (kg FS/m³); «Ballen» wird gezählt, nicht vermessen */
export const STUFEN_LOSE = DICHTE_STUFEN.filter((x) => x.id !== 'bales')

/** Raumgewicht zum Vorbelegen in kg FS/m³. Silage: die Richtwerte sind kg TS/m³, umgerechnet mit dem TS-Gehalt. */
export function raumgewichtVorgabe(art: InventurArt, ort: LagerArt, ts: number): number {
  if (art !== 'silage') return DICHTE_STUFEN.find((x) => x.id === DICHTE_STUFE_VORGABE)!.fs_kg_m3
  return Math.round(silageDichte(ort) / (ts / 100))
}

/** Richtwert Silage in kg TS/m³ je Art des Lagers */
export const silageDichte = (ort: LagerArt): number => DICHTE_SILAGE[ort as keyof typeof DICHTE_SILAGE] ?? DICHTE_SILAGE.box

/** Ballenarten, die zur Futterart passen (eigene zuerst), Gewicht auf den TS-Gehalt umgerechnet */
export function ballenZurWahl(s: Store, art: InventurArt, ts: number): (BallenWahl & { kg: number })[] {
  const heu = art !== 'silage'
  return ballenAuswahl(s, heu ? 88 : 40)
    .filter((b) => b.ts_pct == null || b.ts_pct >= 70 === heu)
    .map((b) => ({ ...b, kg: Math.round(gewichtBeiTs(b.gewicht_kg, b.ts_pct, ts)) }))
}

/** Was eingegeben wurde, z.B. «120 m³ × 80 kg, 88 % TS» */
export function messungText(i: Inventur, fmt: (v: number) => string): string {
  if (i.menge == null) return ''
  const ts = i.ts_pct != null ? `, ${fmt(i.ts_pct)} % TS` : ''
  if (i.eingabe === 'm3') return `${fmt(i.menge)} m³ × ${fmt(i.raumgewicht ?? 0)} kg${ts}`
  if (i.eingabe === 'ballen') return `${fmt(i.menge)} Ballen × ${fmt(i.kg_je_ballen ?? 0)} kg${ts}`
  return i.eingabe === 'dt_heu' ? `${fmt(i.menge)} dt Lagerheu` : ''
}

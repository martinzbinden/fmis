// «Qualität schätzen» (seit 0.52): Schnittstelle zu Pratum (Prognose vor der Ernte) und zur Futter-App (fertiges Futter).
// Beschrieben in docs/schnittstelle-qualitaet.md (Fassung 1). Alles steht in der Adresse (Hash bzw. Abfrage), nichts geht an
// einen Server; übergeben werden nur der Parzellenname und Werte der Schnitte, nie Betriebsdaten.

import type { Store } from '../db/store'
import type { ErnteAngaben, UsageEntry } from '../types'
import { ERNTE_TYPEN } from './ernte'

/** Futterart der Schnittstelle */
export type Futterart = 'gruen' | 'silage' | 'heu' | 'bodenheu'
export const FUTTERARTEN: readonly Futterart[] = ['gruen', 'silage', 'heu', 'bodenheu']

/** Nutzung → geplante Futterart */
export const FUTTERART_AUS_NUTZUNG: Record<string, Futterart> = {
  eingrasen: 'gruen',
  silage: 'silage',
  duerrfutter_bel: 'heu',
  duerrfutter_unbel: 'bodenheu',
}
/** Futterart → Nutzung (Umkehrung, für den Rückweg) */
export const NUTZUNG_AUS_FUTTERART: Record<Futterart, string> = {
  gruen: 'eingrasen',
  silage: 'silage',
  heu: 'duerrfutter_bel',
  bodenheu: 'duerrfutter_unbel',
}

/** erlaubte Codes des botanischen Typs (Bestand) */
export const BESTAND_CODES: readonly string[] = ['G', 'GR', 'A', 'AR', 'L', 'KF', 'KG', 'ITRG', 'LUZ']

export const BEZ_MAX = 60
export const REF_MAX = 66

/** Herkunftsmarke im Journal für «Prognose aus Pratum» */
export const PRATUM_LABEL = 'Prognose aus Pratum'

export interface Adressen {
  pratum: string
  futter: string
}

/** Adressen der beiden Apps: relativ zur eigenen Herkunft; lokal (localhost, 127.0.0.1) feste Entwicklungsadressen */
export function qualitaetAdressen(loc: { hostname: string; origin: string } = window.location): Adressen {
  if (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1') {
    return { pratum: 'http://localhost:8840/pratum/', futter: 'https://dev-app.graswachstum.ch/futter/' }
  }
  return { pratum: `${loc.origin}/pratum/`, futter: `${loc.origin}/futter/` }
}

const REF_ZEICHEN = /^[A-Za-z0-9_-]+$/

/** Bezug im Journal: `s-<ID des Schnitts>` oder `p-<ID der Parzelle>`; null, wenn die ID nicht in die Schnittstelle passt */
export function qualitaetRef(art: 's' | 'p', id: string | null | undefined): string | null {
  if (!id || !REF_ZEICHEN.test(id)) return null
  const r = `${art}-${id}`
  return r.length <= REF_MAX ? r : null
}

/** `s-…`/`p-…` lesen; ungültig → null */
export function qualitaetRefLesen(v: string | null | undefined): { art: 's' | 'p'; id: string } | null {
  const m = /^([sp])-(.+)$/.exec((v ?? '').trim())
  if (!m || v!.trim().length > REF_MAX || !REF_ZEICHEN.test(m[2])) return null
  return { art: m[1] as 's' | 'p', id: m[2] }
}

/** Bestand aus dem botanischen Typ des Journals (Grossbuchstaben, getrimmt); sonst null */
export function bestandAusBotanik(b: string | null | undefined): string | null {
  const c = (b ?? '').trim().toUpperCase()
  return BESTAND_CODES.includes(c) ? c : null
}

const istDatum = (v: string | null | undefined): v is string => {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

export const heuteIso = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * `1` = erste Schnittnutzung des Jahres auf der Parzelle, `f` = Folgeaufwuchs. Gezählt werden Schnitte (Eingrasen, Silage,
 * Dürrfutter) derselben Parzelle im Jahr von `datum`, die vor `datum` liegen (der Schnitt `ohneId` selbst nicht).
 */
export function aufwuchsFuer(s: Store, parcelId: string, datum: string, ohneId?: string | null): '1' | 'f' {
  const jahr = datum.slice(0, 4)
  const frueher = s
    .rows('usage_entries')
    .some((u: UsageEntry) => u.parcel_id === parcelId && u.id !== ohneId && ERNTE_TYPEN.has(u.usage_type) && u.entry_date.startsWith(`${jahr}-`) && u.entry_date < datum)
  return frueher ? 'f' : '1'
}

export interface QualitaetEingabe {
  /** Name der Parzelle (Pflicht) */
  bez: string
  /** Datum des Schnitts; ohne Angabe heute */
  datum?: string | null
  usage_type?: string | null
  aufwuchs?: '1' | 'f' | null
  stadium?: number | null
  /** botanischer Typ wie im Journal; nur gültige Codes gehen mit */
  botanik?: string | null
  ref?: string | null
}

/** Parameter nach Schnittstelle A/B, schon für die Adresse kodiert (`%20` statt `+`) */
export function qualitaetParameter(e: QualitaetEingabe): string {
  const p: [string, string][] = [['v', '1']]
  p.push(['bez', (e.bez.trim() || 'Parzelle').slice(0, BEZ_MAX)])
  p.push(['datum', istDatum(e.datum) ? e.datum : heuteIso()])
  const fa = e.usage_type ? FUTTERART_AUS_NUTZUNG[e.usage_type] : undefined
  if (fa) p.push(['fa', fa])
  if (e.aufwuchs === '1' || e.aufwuchs === 'f') p.push(['aufwuchs', e.aufwuchs])
  // Stadium 1–7 (ganze Zahl; Zwischenwerte des Journals werden gerundet)
  if (e.stadium != null && Number.isFinite(e.stadium) && e.stadium >= 1 && e.stadium <= 7) p.push(['stadium', String(Math.round(e.stadium))])
  const bestand = bestandAusBotanik(e.botanik)
  if (bestand) p.push(['bestand', bestand])
  if (e.ref && qualitaetRefLesen(e.ref)) p.push(['ref', e.ref])
  return p.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
}

/** Adresse zu Pratum (A) oder zur Futter-App (B) */
export function qualitaetLink(ziel: 'pratum' | 'futter', e: QualitaetEingabe, adressen: Adressen = qualitaetAdressen()): string {
  return `${ziel === 'pratum' ? adressen.pratum : adressen.futter}#/aus-journal?${qualitaetParameter(e)}`
}

/** Aus dem Journal heraus gibt es die Knöpfe nur online (nicht im Offline-Paket) */
export const qualitaetVerfuegbar = (): boolean => !__OFFLINE__

/** Rückweg (C): die neuen, freiwilligen Parameter, geprüft; Ungültiges fällt weg */
export interface QualitaetRueckweg {
  quelle: 'futterwert' | 'pratum'
  ref: { art: 's' | 'p'; id: string } | null
  stadium: number | null
  bestand: string | null
  bodentrocknung: boolean | null
  fa: Futterart | null
  datum: string | null
}

export function qualitaetRueckwegLesen(q: URLSearchParams): QualitaetRueckweg {
  const st = Number((q.get('stadium') ?? '').replace(',', '.'))
  const bt = q.get('bodentrocknung')
  const fa = q.get('fa')
  const datum = q.get('datum')
  const bestand = bestandAusBotanik(q.get('bestand'))
  return {
    quelle: q.get('quelle') === 'pratum' ? 'pratum' : 'futterwert',
    ref: qualitaetRefLesen(q.get('ref')),
    stadium: q.get('stadium') != null && q.get('stadium') !== '' && Number.isFinite(st) && st >= 1 && st <= 7 ? st : null,
    bestand,
    bodentrocknung: bt === '1' ? true : bt === '0' ? false : null,
    fa: FUTTERARTEN.includes(fa as Futterart) ? (fa as Futterart) : null,
    datum: istDatum(datum) ? datum : null,
  }
}

// ---------- Übernahme in einen Schnitt ----------

export type UebernahmeFeld = 'futterwerte' | 'ts' | 'stadium' | 'botanik' | 'bodentrocknung'

export interface UebernahmeWerte {
  nel_mj: number
  apde_g: number | null
  apdn_g: number | null
  rp_g: number | null
  rf_g: number | null
  ts_pct: number | null
  stadium: number | null
  botanik: string | null
  bodentrocknung: boolean | null
}

export interface UebernahmePosten {
  feld: UebernahmeFeld
  label: string
  /** neuer Wert als Text */
  neu: string
  /** bisheriger, abweichender Wert als Text; null = bisher leer oder gleich */
  bisher: string | null
}

const zahlText = (v: number | null | undefined, nk = 2) => (v == null ? '–' : String(Math.round(v * 10 ** nk) / 10 ** nk).replace('.', ','))
const werteText = (e: Pick<ErnteAngaben, 'nel_mj' | 'apde_g' | 'apdn_g' | 'rp_g' | 'rf_g'>) =>
  `NEL ${zahlText(e.nel_mj)} · APDE ${zahlText(e.apde_g)} · APDN ${zahlText(e.apdn_g)} · RP ${zahlText(e.rp_g)} · RF ${zahlText(e.rf_g)}`

/** Was würde geschrieben, und wo weicht es vom Bisherigen ab? (Schnitt `alt` = null: neuer Schnitt) */
export function uebernahmePosten(alt: ErnteAngaben | null, w: UebernahmeWerte, mitTs: boolean): UebernahmePosten[] {
  const out: UebernahmePosten[] = []
  const a = alt
  const gleichWerte =
    !!a && a.nel_mj === w.nel_mj && (a.apde_g ?? null) === w.apde_g && (a.apdn_g ?? null) === w.apdn_g && (a.rp_g ?? null) === w.rp_g && (a.rf_g ?? null) === w.rf_g
  out.push({ feld: 'futterwerte', label: 'Futterwerte je kg TS', neu: werteText(w), bisher: a && a.nel_mj != null && !gleichWerte ? werteText(a) : null })
  if (mitTs && w.ts_pct != null) {
    out.push({ feld: 'ts', label: 'TS bei der Ernte', neu: `${zahlText(w.ts_pct, 1)} %`, bisher: a?.ts_pct != null && a.ts_pct !== w.ts_pct ? `${zahlText(a.ts_pct, 1)} %` : null })
  }
  if (w.stadium != null) {
    out.push({ feld: 'stadium', label: 'Stadium', neu: zahlText(w.stadium, 1), bisher: a?.stadium != null && a.stadium !== w.stadium ? zahlText(a.stadium, 1) : null })
  }
  if (w.botanik != null) {
    out.push({ feld: 'botanik', label: 'Botanischer Typ', neu: w.botanik, bisher: a?.botanik && a.botanik.trim().toUpperCase() !== w.botanik ? a.botanik : null })
  }
  if (w.bodentrocknung != null) {
    const t = (b: boolean) => (b ? 'ja' : 'nein')
    out.push({ feld: 'bodentrocknung', label: 'Bodentrocknung', neu: t(w.bodentrocknung), bisher: a?.bodentrocknung != null && a.bodentrocknung !== w.bodentrocknung ? t(a.bodentrocknung) : null })
  }
  return out
}

/**
 * Posten, die ohne Zutun NICHT geschrieben werden. Eine Prognose aus Pratum ersetzt abweichende bisherige Angaben nur auf
 * Wunsch (Analyse oder Schätzung des fertigen Futters gehen vor); eine ältere Prognose wird durch die neue ersetzt. Werte
 * aus der Futter-App ersetzen wie bisher.
 */
export function vorgabeAbgewaehlt(alt: ErnteAngaben | null, posten: UebernahmePosten[], quelle: 'futterwert' | 'pratum'): Set<UebernahmeFeld> {
  const aus = new Set<UebernahmeFeld>()
  if (quelle !== 'pratum') return aus
  for (const p of posten) {
    if (p.bisher == null) continue
    if (p.feld === 'futterwerte' && alt?.werte_quelle === 'pratum') continue
    aus.add(p.feld)
  }
  return aus
}

/** Herkunftsvermerk (`werte_ref`) einer Übergabe aus Pratum oder der Futter-App */
export const werteRef = (quelle: 'futterwert' | 'pratum', probe: string | null): string => {
  const app = quelle === 'pratum' ? 'agff-app-pratum' : 'agff-app-futterwert'
  return probe ? `Probe ${probe} (${app})` : app
}

/** Gewählte Posten in den Schnitt schreiben (nur ein `put` auf dem Store); Gewicht und übrige Angaben bleiben */
export function uebernahmeSchreiben(s: Store, id: string, w: UebernahmeWerte, gewaehlt: ReadonlySet<UebernahmeFeld>, quelle: 'futterwert' | 'pratum', ref: string): void {
  const u = s.get('usage_entries', id)
  if (!u) throw new Error('Schnitt nicht gefunden')
  const e: ErnteAngaben = {
    kg_je_einheit: null, ts_pct: null, flaeche_a: null, stadium: null, botanik: null, bodentrocknung: null,
    nel_mj: null, apde_g: null, apdn_g: null, rp_g: null, rf_g: null, werte_quelle: null, werte_ref: null,
    ...(u.ernte ?? {}),
  }
  if (gewaehlt.has('futterwerte')) {
    e.nel_mj = w.nel_mj
    e.apde_g = w.apde_g
    e.apdn_g = w.apdn_g
    e.rp_g = w.rp_g
    e.rf_g = w.rf_g
    e.werte_quelle = quelle
    e.werte_ref = ref
  }
  if (gewaehlt.has('ts') && w.ts_pct != null) e.ts_pct = w.ts_pct
  if (gewaehlt.has('stadium') && w.stadium != null) e.stadium = w.stadium
  if (gewaehlt.has('botanik') && w.botanik != null) e.botanik = w.botanik
  if (gewaehlt.has('bodentrocknung') && w.bodentrocknung != null) e.bodentrocknung = w.bodentrocknung
  s.put('usage_entries', { id, ernte: e })
}

/** Neuen Schnitt anlegen: derselbe Weg wie in der Tagesmaske (`put` auf `usage_entries`, neue UUID) */
export function schnittAnlegen(s: Store, a: { parcel_id: string; datum: string; usage_type: string }): string {
  if (!ERNTE_TYPEN.has(a.usage_type)) throw new Error('Keine Schnitt-Nutzung')
  if (!s.get('parcels', a.parcel_id)) throw new Error('Parzelle nicht gefunden')
  const id = crypto.randomUUID()
  s.put('usage_entries', {
    id,
    parcel_id: a.parcel_id,
    entry_date: a.datum,
    usage_type: a.usage_type as UsageEntry['usage_type'],
    day_only: false,
    ernte: null,
  })
  return id
}

// Heubelüftung (seit 0.57): Angaben zu Rost und Lüfter an einer Box (Stufe A), Adresse zu DryWatch (Journal → DryWatch) und Rückweg
// der Zusammenfassung je Futtercharge (DryWatch → Journal). Schnittstelle: docs/schnittstelle-belueftung.md (Fassung 1).
// Alles steht in der Adresse (A im Hash, B in der Abfrage), nichts geht an einen Server; gespeichert wird erst nach Bestätigung.
// Das Journal rechnet nichts aus diesen Werten: es zeigt sie beim Schnitt an.

import type { Store } from '../db/store'
import type { BelueftungBau, ErnteAngaben, ErnteBelueftung, LagerBelueftung, LagerLuefter, LagerLuefterEigen, LagerPlanElement } from '../types'
import { ERNTE_LEER } from './ernte'
import type { SchichtZeile } from './lagerSchichten'

export type { BelueftungBau, ErnteBelueftung, LagerBelueftung, LagerLuefter, LagerLuefterEigen } from '../types'

// ---------- Rosthöhe nach Kittl ----------

/**
 * Empfohlene Rosthöhe in cm nach Kittl in Abhängigkeit der Stockfläche in m². Kopie der Tabelle `kittlRostTabelle` aus DryWatch
 * (agff-drywatch-hacs, `src/core/konfig.js`, RICHTWERTE); die Rechnung entspricht `rostHoeheKittl` in `src/core/lager.js`
 * (linear interpoliert, über 300 m² mit der Steigung der letzten beiden Stützstellen verlängert, auf ganze cm gerundet).
 */
export const KITTL_ROST_TABELLE: readonly { flaeche: number; rostCm: number }[] = [
  { flaeche: 40, rostCm: 41 }, { flaeche: 50, rostCm: 43 }, { flaeche: 60, rostCm: 44 },
  { flaeche: 70, rostCm: 46 }, { flaeche: 80, rostCm: 47 }, { flaeche: 90, rostCm: 49 },
  { flaeche: 100, rostCm: 50 }, { flaeche: 110, rostCm: 52 }, { flaeche: 120, rostCm: 53 },
  { flaeche: 130, rostCm: 55 }, { flaeche: 140, rostCm: 56 }, { flaeche: 150, rostCm: 58 },
  { flaeche: 160, rostCm: 59 }, { flaeche: 170, rostCm: 61 }, { flaeche: 180, rostCm: 63 },
  { flaeche: 190, rostCm: 64 }, { flaeche: 200, rostCm: 66 }, { flaeche: 210, rostCm: 67 },
  { flaeche: 220, rostCm: 69 }, { flaeche: 230, rostCm: 70 }, { flaeche: 240, rostCm: 72 },
  { flaeche: 250, rostCm: 73 }, { flaeche: 260, rostCm: 75 }, { flaeche: 270, rostCm: 76 },
  { flaeche: 280, rostCm: 78 }, { flaeche: 290, rostCm: 79 }, { flaeche: 300, rostCm: 81 },
]
export const KITTL_QUELLE = 'Kittl (Rosthöhe nach Stockfläche), Tabelle aus DryWatch'

export function rostHoeheKittl(flaeche: number): number {
  const tab = KITTL_ROST_TABELLE
  const a = Math.max(1, Number.isFinite(flaeche) ? flaeche : 1)
  if (a <= tab[0].flaeche) return tab[0].rostCm
  for (let i = 1; i < tab.length; i++) {
    const vor = tab[i - 1]
    const nach = tab[i]
    if (a <= nach.flaeche) return Math.round(vor.rostCm + ((nach.rostCm - vor.rostCm) * (a - vor.flaeche)) / Math.max(1, nach.flaeche - vor.flaeche))
  }
  const letzte = tab[tab.length - 1]
  const vorletzte = tab[tab.length - 2]
  const steigung = (letzte.rostCm - vorletzte.rostCm) / Math.max(1, letzte.flaeche - vorletzte.flaeche)
  return Math.round(letzte.rostCm + (a - letzte.flaeche) * steigung)
}

// ---------- Angaben an der Box (Stufe A) ----------

export const ROST_MAX_CM = 200
export const NAME_MAX = 60
export const NOTIZ_MAX = 200
export const BAU_LABEL: Record<BelueftungBau, string> = { rost: 'Rost', kanal: 'Mittelkanal / Luftkanäle', andere: 'andere Bauart' }
const BAU_WERTE = new Set<string>(['rost', 'kanal', 'andere'])

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const rund1 = (v: number) => Math.round(v * 10) / 10
const rund2 = (v: number) => Math.round(v * 100) / 100
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const dez = (v: number, nk = 2) => String(Math.round(v * 10 ** nk) / 10 ** nk).replace('.', ',')

/**
 * Prüft gespeicherte Belüftungsangaben (Plan aus IndexedDB, Sicherung oder Cloud): ungültige Felder fallen weg, ein Lüfter aus der Liste
 * schliesst den eigenen aus. Nichts Brauchbares → null. Felder erscheinen nur, wenn sie da sind (alte Pläne bleiben unverändert).
 */
export function belueftungBereinigen(raw: unknown): LagerBelueftung | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const aus: LagerBelueftung = {}
  if (num(r.rost_cm) && r.rost_cm > 0) aus.rost_cm = rund1(Math.min(r.rost_cm, ROST_MAX_CM))
  if (r.rost_auto === true) aus.rost_auto = true
  if (typeof r.bau === 'string' && BAU_WERTE.has(r.bau)) aus.bau = r.bau as BelueftungBau
  const lf = r.lf && typeof r.lf === 'object' && !Array.isArray(r.lf) ? (r.lf as Record<string, unknown>) : null
  const hersteller = lf ? text(lf.hersteller, NAME_MAX) : ''
  const modell = lf ? text(lf.modell, NAME_MAX) : ''
  if (lf && hersteller && modell && !/[~;]/.test(hersteller + modell)) {
    const l: LagerLuefter = { hersteller, modell }
    const hn = text(lf.handelsname, NAME_MAX)
    if (hn) l.handelsname = hn
    if (num(lf.kw) && lf.kw > 0 && lf.kw <= 500) l.kw = rund2(lf.kw)
    aus.lf = l
  } else {
    const e = r.lf_eigen && typeof r.lf_eigen === 'object' && !Array.isArray(r.lf_eigen) ? (r.lf_eigen as Record<string, unknown>) : null
    const name = e ? text(e.name, NAME_MAX) : ''
    if (e && name) {
      const l: LagerLuefterEigen = { name }
      if (num(e.kw) && e.kw > 0 && e.kw <= 500) l.kw = rund2(e.kw)
      if (num(e.q_m3s) && e.q_m3s > 0 && e.q_m3s <= 100) l.q_m3s = rund2(e.q_m3s)
      if (num(e.p_mbar) && e.p_mbar > 0 && e.p_mbar <= 50) l.p_mbar = rund2(e.p_mbar)
      aus.lf_eigen = l
    }
  }
  const notiz = text(r.notiz, NOTIZ_MAX)
  if (notiz) aus.notiz = notiz
  return Object.keys(aus).length ? aus : null
}

/** Rosthöhe, die gilt: eigener Wert, sonst Kittl aus der Stockfläche (m²) */
export function rostEffektiv(b: Pick<LagerBelueftung, 'rost_cm' | 'rost_auto'>, flaeche_m2: number): { cm: number; kittl: boolean } {
  if (!b.rost_auto && b.rost_cm != null) return { cm: b.rost_cm, kittl: false }
  return { cm: rostHoeheKittl(flaeche_m2), kittl: true }
}

/** Bezeichnung des Lüfters für die Anzeige: «Lanker/Aebi BL 19, 7,5 kW»; ohne Lüfter null */
export function luefterKurz(b: Pick<LagerBelueftung, 'lf' | 'lf_eigen'>): string | null {
  if (b.lf) {
    const name = `${b.lf.hersteller}${b.lf.handelsname ? ` ${b.lf.handelsname}` : ` ${b.lf.modell}`}`
    return `${name}${b.lf.kw != null ? `, ${dez(b.lf.kw)} kW` : ''}`
  }
  if (b.lf_eigen) return `${b.lf_eigen.name}${b.lf_eigen.kw != null ? `, ${dez(b.lf_eigen.kw)} kW` : ''}`
  return null
}

/** Knappe Zeile fürs Lesen: «Rost 50 cm (Kittl) · Lüfter Lanker/Aebi BL 19, 7,5 kW» */
export function belueftungText(b: LagerBelueftung, flaeche_m2: number): string {
  const rost = rostEffektiv(b, flaeche_m2)
  const lf = luefterKurz(b)
  return [`Rost ${dez(rost.cm, 1)} cm (${rost.kittl ? 'Kittl' : 'eigen'})`, lf ? `Lüfter ${lf}` : 'kein Lüfter gewählt', b.bau && b.bau !== 'rost' ? BAU_LABEL[b.bau] : null].filter(Boolean).join(' · ')
}

// ---------- Bezug ----------

const REF_ZEICHEN = /^[A-Za-z0-9_-]+$/
export const REF_MAX = 90
export const SCHNITT_ID_MAX = 40
export const SCHNITT_NAME_MAX = 60

/** Bezug im Journal `b-<Lagerort-ID>-<Element-ID>`; null, wenn er nicht in die Schnittstelle passt (Zeichen, Länge) */
export function belueftungRef(ortId: string, elementId: string): string | null {
  if (!REF_ZEICHEN.test(ortId) || !REF_ZEICHEN.test(elementId)) return null
  const r = `b-${ortId}-${elementId}`
  return r.length <= REF_MAX ? r : null
}

/** Der Bezug einer Rückweg-Adresse gehört zu dieser Form (nur Zeichen und Länge werden geprüft) */
export const belueftungRefGueltig = (v: unknown): v is string => typeof v === 'string' && v.length <= REF_MAX && /^b-[A-Za-z0-9_-]+$/.test(v)

// ---------- Adresse zu DryWatch (A) ----------

/** Adresse von DryWatch aus der Build-Variable `VITE_DRYWATCH_URL`; null = Knopf ausgeblendet (leer, ungültig oder Offline-Paket) */
export function drywatchBasis(wert: string | undefined = import.meta.env.VITE_DRYWATCH_URL, offline: boolean = __OFFLINE__): string | null {
  if (offline) return null
  const w = (wert ?? '').trim()
  if (!/^https?:\/\/[^\s#?]+$/.test(w)) return null
  return w.endsWith('/') ? w : `${w}/`
}

/** Adresse der Rückweg-Seite im Journal (Ursprung und Pfad), z. B. `https://dev-app.graswachstum.ch/journal/lager/belueftung` */
export function belueftungRueckwegAdresse(loc: { origin: string } = window.location, basis: string = import.meta.env.BASE_URL): string {
  return `${loc.origin}${basis.endsWith('/') ? basis : `${basis}/`}lager/belueftung`
}

export interface DrywatchEingabe {
  /** Adresse von DryWatch (drywatchBasis) */
  basis: string
  zurueck: string
  ortId: string
  ortName: string
  el: Pick<LagerPlanElement, 'id' | 'typ' | 'name' | 'b' | 't' | 'hoehe_m' | 'dichte_typ' | 'dichte_kg_ts_m3' | 'belueftung'>
  /** Schichten von unten nach oben (SchichtenRechnung.zeilen) */
  schichten?: readonly Pick<SchichtZeile, 'schnitt' | 'bekannt' | 'datum' | 'dicke_m' | 'ts_pct'>[]
}

const istDatum = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

const k = (p: [string, string][]) => p.map(([a, b]) => `${a}=${encodeURIComponent(b)}`).join('&')
const zahl = (v: number) => String(v)

/**
 * Adresse A: `<DryWatch>#/aus-journal?…` für eine Box mit Belüftungsangaben. Fehlende Werte fehlen in der Adresse (nie geraten).
 * Schichten ohne Dicke, ohne Datum oder mit einer Schnitt-ID, die nicht in die Schnittstelle passt, bleiben weg (höchstens 12).
 * null, wenn kein gültiger Bezug oder keine Fläche herauskommt oder keine Belüftung hinterlegt ist.
 */
export function drywatchAdresse(e: DrywatchEingabe): string | null {
  const b = e.el.belueftung
  if (!b || e.el.typ !== 'box') return null
  const ref = belueftungRef(e.ortId, e.el.id)
  const flaeche = rund2(e.el.b * e.el.t)
  if (!ref || !(flaeche > 0)) return null
  const p: [string, string][] = [['v', '1'], ['ref', ref]]
  p.push(['name', `${e.ortName.trim()} · ${(e.el.name ?? 'Box').trim()}`.slice(0, SCHNITT_NAME_MAX)])
  p.push(['flaeche', zahl(flaeche)])
  if (!b.rost_auto && b.rost_cm != null && b.rost_cm > 0) p.push(['rost_cm', zahl(b.rost_cm)])
  if (e.el.hoehe_m != null && e.el.hoehe_m > 0) p.push(['hoehe', zahl(e.el.hoehe_m)])
  if (b.lf) p.push(['lf', `${b.lf.hersteller}~${b.lf.modell}`])
  else if (b.lf_eigen) {
    p.push(['lf_name', b.lf_eigen.name])
    if (b.lf_eigen.kw != null) p.push(['lf_kw', zahl(b.lf_eigen.kw)])
    if (b.lf_eigen.q_m3s != null) p.push(['lf_q', zahl(b.lf_eigen.q_m3s)])
    if (b.lf_eigen.p_mbar != null) p.push(['lf_p', zahl(b.lf_eigen.p_mbar)])
  }
  if (b.bau) p.push(['bau', b.bau])
  const typ = e.el.dichte_typ ?? 'loose_m'
  const sch: string[] = []
  const dat: string[] = []
  for (const z of e.schichten ?? []) {
    if (sch.length >= 12) break
    if (!z.bekannt || z.dicke_m == null || !(z.dicke_m > 0) || !istDatum(z.datum) || !REF_ZEICHEN.test(z.schnitt) || z.schnitt.length > SCHNITT_ID_MAX) continue
    const ts = z.ts_pct != null && z.ts_pct > 0 && z.ts_pct <= 100 ? rund1(z.ts_pct) : null
    const dichte = ts != null && e.el.dichte_kg_ts_m3 != null && e.el.dichte_kg_ts_m3 > 0 ? rund1((e.el.dichte_kg_ts_m3 * 100) / ts) : null
    sch.push(`${z.schnitt}:${zahl(rund2(z.dicke_m))}:${ts != null ? zahl(ts) : ''}:${typ}${dichte != null ? `:${zahl(dichte)}` : ''}`)
    dat.push(z.datum)
  }
  if (sch.length) {
    p.push(['sch', sch.join(';')])
    p.push(['dat', dat.join(';')])
  }
  p.push(['zurueck', e.zurueck])
  return `${e.basis}#/aus-journal?${k(p)}`
}

// ---------- Zusammenfassung je Charge (B und gespeichert) ----------

const ZEIT = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/

/** `YYYY-MM-DD` oder `YYYY-MM-DDTHH:MM[:SS]` prüfen und als `YYYY-MM-DDTHH:MM` liefern; sonst null */
export function zeitNormal(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const m = ZEIT.exec(v.trim())
  if (!m || !istDatum(m[1])) return null
  const h = m[2] != null ? Number(m[2]) : 0
  const mi = m[3] != null ? Number(m[3]) : 0
  if (h > 23 || mi > 59) return null
  return `${m[1]}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`
}

export interface BelueftungCharge {
  /** ID des Schnitts; null = die Charge hat keinen Bezug zu einem Schnitt (DryWatch kannte keine Einfuhrdaten) */
  schnitt: string | null
  von: string
  bis: string
  messungen: number
  stunden?: number
  kwh?: number
  wasser_l?: number
  t_abluft_max?: number
  rf_abluft_letzt?: number
  ts_ende?: number
  hinweis?: string
}

/** Wertebereiche der freiwilligen Zahlen: [min, max, Nachkommastellen] */
const BEREICH: Record<'stunden' | 'kwh' | 'wasser_l' | 't_abluft_max' | 'rf_abluft_letzt' | 'ts_ende', [number, number, number]> = {
  stunden: [0, 24 * 366, 1],
  kwh: [0, 1_000_000, 1],
  wasser_l: [0, 10_000_000, 0],
  t_abluft_max: [-40, 100, 1],
  rf_abluft_letzt: [0, 100, 0],
  ts_ende: [1, 100, 1],
}
const ZAHL_FELDER = Object.keys(BEREICH) as (keyof typeof BEREICH)[]
export const HINWEIS_MAX = 200
export const MESSUNGEN_MAX = 1_000_000

/** Eine Charge prüfen. null = Pflichtangaben fehlen oder sind ungültig; `verworfen` zählt freiwillige Werte, die ungültig waren und wegfielen */
export function chargeLesen(raw: unknown): { charge: BelueftungCharge; verworfen: number } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const von = zeitNormal(r.von)
  const bis = zeitNormal(r.bis)
  if (!von || !bis || bis < von) return null
  if (!num(r.messungen) || !Number.isInteger(r.messungen) || r.messungen < 0 || r.messungen > MESSUNGEN_MAX) return null
  let verworfen = 0
  let schnitt: string | null = null
  if (r.schnitt != null) {
    if (typeof r.schnitt === 'string' && REF_ZEICHEN.test(r.schnitt) && r.schnitt.length <= SCHNITT_ID_MAX) schnitt = r.schnitt
    else return null
  }
  const c: BelueftungCharge = { schnitt, von, bis, messungen: r.messungen }
  for (const f of ZAHL_FELDER) {
    const v = r[f]
    if (v == null) continue
    const [lo, hi, nk] = BEREICH[f]
    if (num(v) && v >= lo && v <= hi) c[f] = Math.round(v * 10 ** nk) / 10 ** nk
    else verworfen++
  }
  if (r.hinweis != null) {
    const h = text(r.hinweis, HINWEIS_MAX)
    if (typeof r.hinweis === 'string' && h) c.hinweis = h
    else verworfen++
  }
  return { charge: c, verworfen }
}

export const Z_MAX = 6000
export const CHARGEN_MAX = 24

export interface BelueftungRueckweg {
  ref: string
  quelle: 'drywatch' | 'drywatch-ha'
  /** Name des Lagers bei DryWatch */
  lager: string
  stand: string
  chargen: BelueftungCharge[]
  /** freiwillige Werte, die ungültig waren und weggelassen wurden */
  verworfen: number
}

export type RueckwegErgebnis = { ok: true; wert: BelueftungRueckweg } | { ok: false; meldung: string }

/** `z` entschlüsseln (base64url ohne `=`, UTF-8, JSON); null bei jedem Fehler */
export function zDekodieren(z: string): unknown | null {
  if (!z || z.length > Z_MAX || !/^[A-Za-z0-9_-]+$/.test(z)) return null
  try {
    const b64 = z.replace(/-/g, '+').replace(/_/g, '/')
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0))
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return null
  }
}

/**
 * Rückweg B lesen und streng prüfen: `v=1`, `quelle`, `ref` (freiwillig, sonst leer), `z` (höchstens 6000 Zeichen). Eine Charge mit
 * ungültigen Pflichtangaben macht die ganze Zusammenfassung ungültig (es wird nichts halb übernommen).
 */
export function belueftungRueckwegLesen(q: URLSearchParams): RueckwegErgebnis {
  if (q.get('v') !== '1') return { ok: false, meldung: 'Diese Version der Schnittstelle kennt das Journal nicht (v=1 erwartet).' }
  const quelle = q.get('quelle')
  if (quelle !== 'drywatch' && quelle !== 'drywatch-ha') return { ok: false, meldung: 'Die Quelle der Zusammenfassung fehlt oder ist unbekannt.' }
  const zRoh = q.get('z') ?? ''
  if (zRoh.length > Z_MAX) return { ok: false, meldung: `Die Zusammenfassung ist zu lang (höchstens ${Z_MAX} Zeichen).` }
  const j = zDekodieren(zRoh)
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, meldung: 'Die Zusammenfassung lässt sich nicht lesen.' }
  const o = j as Record<string, unknown>
  const stand = zeitNormal(o.stand)
  if (!stand) return { ok: false, meldung: 'In der Zusammenfassung fehlt der Stand (Datum und Uhrzeit).' }
  if (!Array.isArray(o.chargen) || o.chargen.length === 0) return { ok: false, meldung: 'Die Zusammenfassung enthält keine Chargen.' }
  if (o.chargen.length > CHARGEN_MAX) return { ok: false, meldung: `Die Zusammenfassung enthält zu viele Chargen (höchstens ${CHARGEN_MAX}).` }
  const chargen: BelueftungCharge[] = []
  let verworfen = 0
  for (const c of o.chargen) {
    const l = chargeLesen(c)
    if (!l) return { ok: false, meldung: 'Eine Charge der Zusammenfassung ist ungültig (Zeitraum, Messungen oder Schnitt).' }
    chargen.push(l.charge)
    verworfen += l.verworfen
  }
  const refRoh = q.get('ref')
  return {
    ok: true,
    wert: {
      ref: refRoh && belueftungRefGueltig(refRoh) ? refRoh : '',
      quelle,
      lager: text(o.lager, NAME_MAX),
      stand,
      chargen,
      verworfen,
    },
  }
}

// ---------- Speichern beim Schnitt ----------

/** Höchste Zahl Einträge (Behälter) je Schnitt */
export const EINTRAEGE_MAX = 8

/** Gespeicherte Einträge prüfen: ungültige fallen weg, je `ref` nur der letzte, höchstens EINTRAEGE_MAX */
export function ernteBelueftungBereinigen(raw: unknown): ErnteBelueftung[] {
  if (!Array.isArray(raw)) return []
  const je = new Map<string, ErnteBelueftung>()
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue
    const r = x as Record<string, unknown>
    const l = chargeLesen({ ...r, schnitt: null })
    const stand = zeitNormal(r.stand)
    const ref = typeof r.ref === 'string' && (r.ref === '' || belueftungRefGueltig(r.ref)) ? r.ref : null
    const quelle = r.quelle === 'drywatch-ha' ? 'drywatch-ha' : r.quelle === 'drywatch' ? 'drywatch' : null
    if (!l || !stand || ref == null || !quelle) continue
    const { schnitt: _s, ...rest } = l.charge
    void _s
    const e: ErnteBelueftung = { ref, quelle, stand, ...rest }
    const lager = text(r.lager, NAME_MAX)
    if (lager) e.lager = lager
    je.delete(ref)
    je.set(ref, e)
  }
  return [...je.values()].slice(-EINTRAEGE_MAX)
}

/** Eintrag aus einer geprüften Zusammenfassung und einer ihrer Chargen */
export function eintragAus(z: Pick<BelueftungRueckweg, 'ref' | 'quelle' | 'lager' | 'stand'>, c: BelueftungCharge): ErnteBelueftung {
  const { schnitt: _s, ...rest } = c
  void _s
  const e: ErnteBelueftung = { ref: z.ref, quelle: z.quelle, stand: z.stand, ...rest }
  if (z.lager) e.lager = z.lager
  return e
}

/**
 * Einträge in die Schnitte schreiben: je Schnitt (`id`) ein einziger `put`; ein Eintrag mit demselben `ref` ersetzt den bisherigen,
 * Einträge anderer Behälter bleiben. Gewicht und übrige Ernteangaben bleiben. Gibt die Zahl der geschriebenen Schnitte zurück.
 */
export function belueftungSpeichern(s: Store, posten: { id: string; eintrag: ErnteBelueftung }[]): number {
  const je = new Map<string, ErnteBelueftung[]>()
  for (const p of posten) (je.get(p.id) ?? je.set(p.id, []).get(p.id)!).push(p.eintrag)
  let n = 0
  for (const [id, neue] of je) {
    const u = s.get('usage_entries', id)
    if (!u || u.deleted_at) continue
    const alt = ernteBelueftungBereinigen(u.ernte?.belueftung)
    const refs = new Set(neue.map((x) => x.ref))
    const ernte: ErnteAngaben = { ...ERNTE_LEER, ...(u.ernte ?? {}), belueftung: ernteBelueftungBereinigen([...alt.filter((x) => !refs.has(x.ref)), ...neue]) }
    s.put('usage_entries', { id, ernte })
    n++
  }
  return n
}

/** Eintrag eines Behälters beim Schnitt entfernen */
export function belueftungEntfernen(s: Store, id: string, ref: string): void {
  const u = s.get('usage_entries', id)
  if (!u?.ernte) return
  const rest = ernteBelueftungBereinigen(u.ernte.belueftung).filter((x) => x.ref !== ref)
  const { belueftung: _b, ...ohne } = u.ernte
  void _b
  s.put('usage_entries', { id, ernte: rest.length ? { ...ohne, belueftung: rest } : (ohne as ErnteAngaben) })
}

// ---------- Anzeige ----------

const tm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`

/** Zeitraum kurz: «12.–18.06.», über Monatsgrenzen «28.06.–03.07.», über Jahresgrenzen mit Jahr, ein Tag «12.06.» */
export function zeitraumKurz(von: string, bis: string): string {
  const a = von.slice(0, 10)
  const b = bis.slice(0, 10)
  if (a === b) return tm(a)
  if (a.slice(0, 4) !== b.slice(0, 4)) return `${tm(a)}${a.slice(0, 4)}–${tm(b)}${b.slice(0, 4)}`
  if (a.slice(5, 7) === b.slice(5, 7)) return `${a.slice(8, 10)}.–${tm(b)}`
  return `${tm(a)}–${tm(b)}`
}

/** Kurzzeile eines Eintrags, nur vorhandene Werte: «belüftet 12.–18.06., 120 h, 980 kWh, Abluft max 31 °C» */
export function belueftungKurz(b: ErnteBelueftung | BelueftungCharge): string {
  const t = [`belüftet ${zeitraumKurz(b.von, b.bis)}`]
  if (b.stunden != null) t.push(`${dez(b.stunden, 1)} h`)
  if (b.kwh != null) t.push(`${dez(b.kwh, 1)} kWh`)
  if (b.t_abluft_max != null) t.push(`Abluft max ${dez(b.t_abluft_max, 1)} °C`)
  return t.join(', ')
}

/** Alle vorhandenen Werte, einzeln, für Vorschau und Dialog */
export function belueftungWerte(b: ErnteBelueftung | BelueftungCharge): string[] {
  const w = [`Zeitraum ${zeitraumKurz(b.von, b.bis)}`, `${b.messungen} Messungen`]
  if (b.stunden != null) w.push(`Lüfter ${dez(b.stunden, 1)} h`)
  if (b.kwh != null) w.push(`${dez(b.kwh, 1)} kWh`)
  if (b.wasser_l != null) w.push(`${dez(b.wasser_l, 0)} l Wasser`)
  if (b.t_abluft_max != null) w.push(`Abluft max ${dez(b.t_abluft_max, 1)} °C`)
  if (b.rf_abluft_letzt != null) w.push(`rF Abluft zuletzt ${dez(b.rf_abluft_letzt, 0)} %`)
  if (b.ts_ende != null) w.push(`TS am Ende ${dez(b.ts_ende, 1)} %`)
  return w
}

/** Spalte «Belüftung» der CSV: ein Eintrag je Behälter, getrennt durch « | » */
export function belueftungCsv(l: ErnteBelueftung[] | undefined): string {
  return ernteBelueftungBereinigen(l)
    .map((b) => `${b.lager ? `${b.lager}: ` : ''}${belueftungKurz(b)}`)
    .join(' | ')
}

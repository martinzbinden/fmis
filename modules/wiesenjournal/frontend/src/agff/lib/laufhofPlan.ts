// Laufhof nach Wochentag-Schema (seit 0.64) – reine Funktionen, getestet in laufhofPlan.test.ts. Logik wie im FMIS
// (modules/tiere laufhofPlan.ts), angepasst an die Herden und die Tagesmeldung des Journals.
//
// Eine Herde im Stall mit Laufhof (Aufenthalt «Stall, Laufhof») geht an festen Wochentagen in den Laufhof (z.B. Kühe
// Di/Do/Sa). Das Schema steht an der Herde (`laufhof_tage`). Reicht es im Wintermonat (Nov–Apr) nicht für die
// RAUS-Vorgabe von 13 Auslauftagen, kommen Ergänzungstage dazu (`laufhof_extra`, z.B. Mi), so viele wie nötig; reichen
// auch die nicht, weitere Tage («Zusatztag»). Im Sommer zählen nur Weidetage (26 je Monat): keine Prüfung.
//
// Vorschlag nur an Tagen, an denen die Herde im Stall mit Laufhof steht (nicht auf der Weide) und der Laufhof der
// Kategorie noch leer ist (kein Eintrag in der Tagesmeldung). Bestehende Einträge bleiben immer unberührt, die Zukunft
// wird nie eingetragen, nur als «noch einplanen» gezeigt.
//
// Hat eine Herde ein Schema, gilt «Stall, Laufhof» nicht mehr als Laufhof an jedem Tag (kein Auto-L, siehe
// herden.ts stallAuslauf), sondern nur an den Tagen des Schemas, sobald sie eingetragen sind.

import type { Store } from '../db/store'
import { addDaysIso } from './format'
import { laufhofSetzen } from './laufhof'
import type { AnimalCategory, DailyFarmLog, Herde, HerdenAufenthalt, LaufhofWert } from '../types'

/** ISO-Wochentage 1 = Mo … 7 = So */
export const WOCHENTAGE = [1, 2, 3, 4, 5, 6, 7] as const
export const WOCHENTAG_KURZ: Record<number, string> = { 1: 'Mo', 2: 'Di', 3: 'Mi', 4: 'Do', 5: 'Fr', 6: 'Sa', 7: 'So' }

/** RAUS (DZV Anh. 6 B Ziff. 2.1): Winter (1.11.–30.4.) mind. 13 Tage mit Weide oder Auslauffläche je Monat */
export const RAUS_WINTER_TAGE = 13
/** RAUS Sommer (1.5.–31.10.): mind. 26 Weidetage je Monat; der Laufhof zählt dort nicht */
export const RAUS_SOMMER_WEIDETAGE = 26

/** '2,4,6' → [2, 4, 6]; Unbekanntes fällt weg, null/leer → []. */
export function tageLesen(s: string | null | undefined): number[] {
  if (!s) return []
  const set = new Set<number>()
  for (const teil of s.split(',')) {
    const n = Number(teil.trim())
    if (Number.isInteger(n) && n >= 1 && n <= 7) set.add(n)
  }
  return [...set].sort((a, b) => a - b)
}

/** [6, 2, 4] → '2,4,6'; keine Tage → null (kein Schema). */
export function tageSchreiben(tage: Iterable<number>): string | null {
  const l = tageLesen([...tage].join(','))
  return l.length ? l.join(',') : null
}

/** '2,4,6' → 'Di, Do, Sa' */
export const tageText = (s: string | null | undefined) =>
  tageLesen(s)
    .map((d) => WOCHENTAG_KURZ[d])
    .join(', ')

/** ISO-Wochentag eines Tages (JJJJ-MM-TT), in UTC gerechnet wie addDaysIso. */
export function isoWochentag(datum: string): number {
  const d = new Date(`${datum}T00:00:00Z`).getUTCDay()
  return d === 0 ? 7 : d
}

/** «Di 8.12.» */
export const tagKurz = (d: string) => `${WOCHENTAG_KURZ[isoWochentag(d)]} ${Number(d.slice(8))}.${Number(d.slice(5, 7))}.`

export const hatSchema = (h: Pick<Herde, 'laufhof_tage'>) => tageLesen(h.laufhof_tage).length > 0

/** Wintermonat (Nov–Apr) im Format JJJJ-MM */
export const istWintermonat = (monat: string) => {
  const m = Number(monat.slice(5, 7))
  return m >= 11 || m <= 4
}

export const tageImMonat = (monat: string) => new Date(Date.UTC(Number(monat.slice(0, 4)), Number(monat.slice(5, 7)), 0)).getUTCDate()

/** Tierkategorien mit RAUS (Rindergattung, Schafe); Legehennen haben eine eigene Regel und werden hier nicht geprüft. */
export const mitRaus = (k: AnimalCategory) => k !== 'legehennen'

// ---------- Stand je Herde und Tag ----------

/** Was an einem Tag für eine Herde gilt (für die RAUS-Rechnung und den Vorschlag). */
export interface TagStand {
  /** die Herde hat an dem Tag einen Aufenthalt (Tage mit Tieren) */
  anwesend: boolean
  /** Weide oder Laufhof ist erfasst bzw. gilt (zählt für RAUS) */
  auslauf: boolean
  /** Laufhofgang möglich und noch nicht erfasst: Stall mit Laufhof, Herde mit Schema, Laufhof der Kategorie leer */
  offen: boolean
}

export interface PlanIndex {
  tag(herde: Herde, datum: string): TagStand
  /** Aufenthalt am Tag (null: nirgends erfasst) */
  aufenthalt(herde: Herde, datum: string): HerdenAufenthalt | null
  /** Tagesmeldungen nach Datum */
  logs: ReadonlyMap<string, DailyFarmLog>
}

const gilt = (a: HerdenAufenthalt, d: string) => a.von <= d && (a.bis == null || d <= a.bis)

/** Wert der Tagesmeldung für die Kategorie (null = leer). */
export function logWert(log: DailyFarmLog | undefined, kategorie: AnimalCategory): LaufhofWert {
  return ((log as unknown as Record<string, LaufhofWert> | undefined)?.[`laufhof_${kategorie}`] ?? null) as LaufhofWert
}

/** Index über den Store (Aufenthalte je Herde, Tagesmeldungen je Tag); einmal bilden, dann je Tag abfragen. */
export function planIndex(s: Store): PlanIndex {
  const aufenthalte = new Map<string, HerdenAufenthalt[]>()
  for (const a of s.rows('herden_aufenthalte')) (aufenthalte.get(a.herde_id) ?? aufenthalte.set(a.herde_id, []).get(a.herde_id)!).push(a)
  const logs = new Map<string, DailyFarmLog>(s.rows('daily_farm_log').map((l) => [l.entry_date, l]))
  const aufenthalt = (h: Herde, d: string) => aufenthalte.get(h.id)?.find((a) => gilt(a, d)) ?? null
  return {
    logs,
    aufenthalt,
    tag(h, d) {
      const a = aufenthalt(h, d)
      if (!a || !h.aktiv || (h.anzahl != null && h.anzahl <= 0)) return { anwesend: false, auslauf: false, offen: false }
      const aussen = s.auslaufVonAussen?.(d, h.kategorie)
      if (aussen) return { anwesend: true, auslauf: aussen.wert !== '0', offen: false }
      const von = logWert(logs.get(d), h.kategorie)
      if (von) return { anwesend: true, auslauf: von !== '0', offen: false }
      if (a.ort === 'weide') return { anwesend: true, auslauf: true, offen: false }
      if (a.auslauf === 'L') return hatSchema(h) ? { anwesend: true, auslauf: false, offen: true } : { anwesend: true, auslauf: true, offen: false }
      return { anwesend: true, auslauf: false, offen: false }
    },
  }
}

/** Herde steht an dem Tag im Stall mit Laufhof (Voraussetzung für Schema, Vorschlag und Erinnerung). */
export function imLaufhofStall(idx: PlanIndex, h: Herde, datum: string): boolean {
  const a = idx.aufenthalt(h, datum)
  return !!a && a.ort === 'stall' && a.auslauf === 'L' && idx.tag(h, datum).anwesend
}

// ---------- Vorschlag ----------

/** schema = Wochentag des Schemas, ergaenzung = Ergänzungstag (bei Bedarf), zusatz = weiterer Tag, weil auch die
 * Ergänzungstage nicht reichen */
export type VorschlagArt = 'schema' | 'ergaenzung' | 'zusatz'
export interface VorschlagTag {
  datum: string
  art: VorschlagArt
}
export const VORSCHLAG_TEXT: Record<VorschlagArt, string> = { schema: 'nach Schema', ergaenzung: 'Ergänzungstag', zusatz: 'Zusatztag' }

/** Tage nach Wochentag-Schema von `von` bis `bis` (inklusive), an denen der Laufhofgang offen ist. */
export function schemaTage(idx: PlanIndex, h: Herde, von: string, bis: string): VorschlagTag[] {
  const tage = new Set(tageLesen(h.laufhof_tage))
  const out: VorschlagTag[] = []
  if (!tage.size) return out
  for (let d = von; d <= bis; d = addDaysIso(d, 1)) if (tage.has(isoWochentag(d)) && idx.tag(h, d).offen) out.push({ datum: d, art: 'schema' })
  return out
}

/** Bis wann die Laufhofgänge als erfasst gelten: `laufhof_erfasst_bis`, sonst der letzte Tag mit Laufhof-Eintrag der
 * Kategorie bis `heute`; null = nichts bekannt. */
export function erfasstBis(h: Herde, logs: ReadonlyMap<string, DailyFarmLog>, heute: string): string | null {
  if (h.laufhof_erfasst_bis) return h.laufhof_erfasst_bis
  let letzter: string | null = null
  for (const [d, l] of logs) if (d <= heute && logWert(l, h.kategorie) && (!letzter || d > letzter)) letzter = d
  return letzter
}

export interface MonatsPlan {
  monat: string
  /** Vorgabe, anteilig auf die Tage mit Tieren im ganzen Monat */
  soll: number
  /** Tage mit Tieren im Monat (Zukunft: nach heutigem Stand angenommen) */
  anwesend: number
  /** Auslauftage, die schon stehen (Weide, erfasster Laufhof, Laufhof ständig) */
  erfasst: number
  /** offene Schema-Tage ab `annahmeAb`, als Laufhofgang angenommen */
  angenommen: number
  /** erfasst + angenommen */
  voraussicht: number
  /** nötige Zusatztage in der Reihenfolge des Vorschlags (Ergänzungstage zuerst) */
  ergaenzung: VorschlagTag[]
  /** fehlen auch mit allen möglichen Tagen noch */
  fehlt: number
}

/**
 * RAUS-Rechnung eines Wintermonats (Sommer: null) über den ganzen Monat: was steht, plus die offenen Schema-Tage ab
 * `annahmeAb` (Standard heute; sonst der erste noch nicht bestätigte Tag) als angenommene Laufhofgänge. Fehlt es gegen
 * die Vorgabe, werden Tage gewählt: zuerst Ergänzungstage, dann weitere Tage; je zuerst ab heute aufsteigend (noch
 * machbar), dann offene vergangene Tage, jüngste zuerst, zuletzt Tage vor `annahmeAb`.
 */
export function monatsPlan(idx: PlanIndex, h: Herde, monat: string, heute: string, annahmeAb: string = heute): MonatsPlan | null {
  if (!istWintermonat(monat) || !mitRaus(h.kategorie)) return null
  const n = tageImMonat(monat)
  const schema = new Set(tageLesen(h.laufhof_tage))
  const extra = new Set(tageLesen(h.laufhof_extra).filter((d) => !schema.has(d)))
  const start = annahmeAb < heute ? annahmeAb : heute
  let anwesend = 0
  let erfasst = 0
  let angenommen = 0
  const kandidaten: VorschlagTag[] = []
  for (let i = 1; i <= n; i++) {
    const d = `${monat}-${String(i).padStart(2, '0')}`
    const t = idx.tag(h, d)
    if (!t.anwesend) continue
    anwesend++
    if (!t.offen) {
      if (t.auslauf) erfasst++
      continue
    }
    const wt = isoWochentag(d)
    if (schema.has(wt) && d >= start) angenommen++
    else kandidaten.push({ datum: d, art: extra.has(wt) ? 'ergaenzung' : 'zusatz' })
  }
  if (anwesend === 0) return null
  const soll = Math.ceil((RAUS_WINTER_TAGE * anwesend) / n)
  const voraussicht = erfasst + angenommen
  const brauche = Math.max(0, soll - voraussicht)
  const band = (d: string) => (d >= heute ? 0 : d >= start ? 1 : 2)
  const sortiert = [...kandidaten].sort((a, b) => {
    if (a.art !== b.art) return a.art === 'ergaenzung' ? -1 : 1
    const ba = band(a.datum)
    const bb = band(b.datum)
    if (ba !== bb) return ba - bb
    return ba === 0 ? a.datum.localeCompare(b.datum) : b.datum.localeCompare(a.datum)
  })
  const ergaenzung = sortiert.slice(0, brauche).sort((a, b) => a.datum.localeCompare(b.datum))
  return { monat, soll, anwesend, erfasst, angenommen, voraussicht, ergaenzung, fehlt: brauche - ergaenzung.length }
}

// ---------- Monatsprüfung ----------

export type PlanWarnung = 'verfehlt' | 'knapp'

/** knapp = mit Zusatztagen erreichbar, verfehlt = auch so nicht; null = Vorgabe voraussichtlich erreicht. */
export function planWarnung(plan: MonatsPlan | null): PlanWarnung | null {
  if (!plan || plan.voraussicht >= plan.soll) return null
  return plan.fehlt > 0 ? 'verfehlt' : 'knapp'
}

export interface HerdenPruefung {
  herde: Herde
  plan: MonatsPlan
  warnung: PlanWarnung
  /** die Herde hat ein Wochenschema (Rechnung nach Schema), sonst «bisher» */
  schema: boolean
}

/** Warnungen eines Wintermonats je aktive Herde (leer im Sommer). `heute` bestimmt, was schon vergangen ist. */
export function monatsPruefung(s: Store, monat: string, heute: string, herden: readonly Herde[]): HerdenPruefung[] {
  if (!istWintermonat(monat)) return []
  const idx = planIndex(s)
  const out: HerdenPruefung[] = []
  for (const h of herden) {
    if (!h.aktiv || h.deleted_at) continue
    const bis = erfasstBis(h, idx.logs, heute)
    const plan = monatsPlan(idx, h, monat, heute, bis ? addDaysIso(bis, 1) : heute)
    const warnung = planWarnung(plan)
    if (plan && warnung) out.push({ herde: h, plan, warnung, schema: hatSchema(h) })
  }
  return out
}

// ---------- Erinnerung «Laufhof nachtragen» ----------

/** Erinnerung erst, wenn «erfasst bis» mehr als so viele Tage hinter gestern liegt. */
export const ERINNERUNG_TOLERANZ_TAGE = 2
/** Ohne jeden Anhaltspunkt (kein Datum, kein Laufhof-Eintrag): so viele Tage zurück vorschlagen */
export const ERINNERUNG_STANDARD_TAGE = 14
/** höchstens so weit zurück; Älteres von Hand in der Übersicht */
export const ERINNERUNG_MAX_TAGE = 62

export interface LaufhofErinnerung {
  herde: Herde
  /** erfasst bis (oder letzter Laufhof-Eintrag), null = unbekannt */
  erfasstBis: string | null
  /** offene Tage von … bis heute */
  von: string
  bis: string
  /** Vorschlag: Schema-Tage und nötige Ergänzungstage im offenen Zeitraum */
  tage: VorschlagTag[]
  /** ältere offene Tage als ERINNERUNG_MAX_TAGE wurden weggelassen */
  gekuerzt: boolean
}

function monateZwischen(von: string, bis: string): string[] {
  const out: string[] = []
  for (let m = von.slice(0, 7); m <= bis.slice(0, 7); ) {
    out.push(m)
    const j = Number(m.slice(0, 4))
    const mo = Number(m.slice(5, 7))
    m = mo === 12 ? `${j + 1}-01` : `${j}-${String(mo + 1).padStart(2, '0')}`
  }
  return out
}

/**
 * Erinnerung für eine Herde mit Schema, die heute im Stall mit Laufhof steht: wenn «erfasst bis» mehr als 2 Tage hinter
 * gestern liegt (bzw. ohne Datum der letzte Laufhof-Eintrag so alt ist). Vorschlag für die offenen Tage bis heute:
 * Schema-Tage und die nach monatsPlan nötigen Ergänzungstage, soweit sie in den offenen Zeitraum fallen (keine Zusatztage).
 */
export function laufhofErinnerung(idx: PlanIndex, h: Herde, heute: string): LaufhofErinnerung | null {
  if (!h.aktiv || h.deleted_at || !hatSchema(h) || !mitRaus(h.kategorie) || !imLaufhofStall(idx, h, heute)) return null
  const bis = erfasstBis(h, idx.logs, heute)
  const gestern = addDaysIso(heute, -1)
  if (bis && bis >= addDaysIso(gestern, -ERINNERUNG_TOLERANZ_TAGE)) return null
  const fruehestens = addDaysIso(heute, -(ERINNERUNG_MAX_TAGE - 1))
  let von = bis ? addDaysIso(bis, 1) : addDaysIso(heute, -(ERINNERUNG_STANDARD_TAGE - 1))
  const gekuerzt = von < fruehestens
  if (gekuerzt) von = fruehestens
  const tage = schemaTage(idx, h, von, heute)
  const genommen = new Set(tage.map((d) => d.datum))
  for (const monat of monateZwischen(von, heute)) {
    const plan = monatsPlan(idx, h, monat, heute, von)
    for (const e of plan?.ergaenzung ?? []) {
      if (e.art === 'ergaenzung' && e.datum >= von && e.datum <= heute && !genommen.has(e.datum)) {
        tage.push(e)
        genommen.add(e.datum)
      }
    }
  }
  tage.sort((a, b) => a.datum.localeCompare(b.datum))
  return { herde: h, erfasstBis: bis, von, bis: heute, tage, gekuerzt }
}

/** Erinnerungen aller Herden, in der Reihenfolge der Herden. */
export function laufhofErinnerungen(s: Store, herden: readonly Herde[], heute: string): LaufhofErinnerung[] {
  const idx = planIndex(s)
  return herden.map((h) => laufhofErinnerung(idx, h, heute)).filter((r): r is LaufhofErinnerung => r != null)
}

// ---------- Schreiben ----------

/**
 * Laufhof «L» an den Tagen der Kategorie der Herde eintragen (Zukunft nie, bereits gesetzte Tage bleiben) und, wenn
 * `erfasstBis` gegeben ist, «erfasst bis» der Herde setzen: ein Speichervorgang. Gibt die Anzahl und ein Rückgängig zurück
 * (setzt die Tage und «erfasst bis» auf den vorherigen Stand).
 */
export function laufhofEintragen(s: Store, h: Herde, tage: readonly string[], heute: string, erfasstBis?: string): { anzahl: number; rueck: () => void } {
  const vorher = new Map<string, LaufhofWert>()
  for (const d of tage) {
    if (d > heute) continue
    const l = s.rows('daily_farm_log').find((x) => x.entry_date === d)
    if (logWert(l, h.kategorie) || s.auslaufVonAussen?.(d, h.kategorie)) continue
    vorher.set(d, null)
  }
  const altBis = s.get('herden', h.id)?.laufhof_erfasst_bis ?? null
  s.batch(() => {
    for (const d of vorher.keys()) laufhofSetzen(s, d, h.kategorie, 'L')
    if (erfasstBis) s.put('herden', { id: h.id, laufhof_erfasst_bis: erfasstBis })
  })
  return {
    anzahl: vorher.size,
    rueck: () =>
      s.batch(() => {
        for (const [d, w] of vorher) laufhofSetzen(s, d, h.kategorie, w)
        if (erfasstBis) s.put('herden', { id: h.id, laufhof_erfasst_bis: altBis })
      }),
  }
}

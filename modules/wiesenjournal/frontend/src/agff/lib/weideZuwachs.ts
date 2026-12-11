// Graszuwachs und Futteraufnahme aus dem Herbometer (seit 0.39, nach dem Excel «Suivi pâture» von Grangeneuve, Blätter
// «3_CROISSANCE» und «4_INGESTION»). Rein auf dem Store, ohne Oberfläche (testbar).
//
// Wie gerechnet? Zwischen zwei Messungen derselben Parzelle wächst das Gras um (Höhe 2 − Höhe 1) × Dichte kg TS je ha;
// geteilt durch die Tage dazwischen gibt das den Zuwachs in kg TS je ha und Tag. Das gilt nur, wenn dazwischen weder
// beweidet noch geschnitten wurde; sonst zählt das Intervall nicht (das Excel nimmt jede nicht negative Differenz, auch
// mit Beweidung dazwischen, und rechnet je Koppel statt je ha – siehe docs/vergleich-grangeneuve.md).

import type { Store } from '../db/store'
import { addDaysIso, daysBetween } from './format'
import { HERBOMETER_VORGABE, type HerbometerEinstellung } from './weideleistung-kennwerte'
import { saisonAuswerten, saisonLesen } from './weideleistung'
import type { UsageEntry } from '../types'

export const HERBOMETER_KEY = 'herbometer'

export function herbometerLesen(s: Store): HerbometerEinstellung {
  const v = s.getSetting<Partial<HerbometerEinstellung> | null>(HERBOMETER_KEY, null)
  const e = { ...HERBOMETER_VORGABE, ...(v ?? {}) }
  return {
    je: e.je === 'cm' ? 'cm' : 'klick',
    klick_cm: e.klick_cm > 0 ? e.klick_cm : HERBOMETER_VORGABE.klick_cm,
    dichte: e.dichte > 0 ? e.dichte : HERBOMETER_VORGABE.dichte,
    ziel_unten: Number.isFinite(e.ziel_unten) ? e.ziel_unten : HERBOMETER_VORGABE.ziel_unten,
    ziel_oben: Number.isFinite(e.ziel_oben) ? e.ziel_oben : HERBOMETER_VORGABE.ziel_oben,
  }
}

/** Einstellung speichern; beim Wechsel der Einheit werden Dichte und Zielband umgerechnet (gleiche Bedeutung). */
export function herbometerSchreiben(s: Store, teil: Partial<HerbometerEinstellung>): HerbometerEinstellung {
  const alt = herbometerLesen(s)
  let neu = { ...alt, ...teil }
  if (teil.je && teil.je !== alt.je && teil.dichte == null) {
    const f = teil.je === 'cm' ? neu.klick_cm : 1 / neu.klick_cm // Höhe: cm = Klicks × klick_cm
    neu = { ...neu, dichte: rund(alt.dichte / f, 1), ziel_unten: rund(alt.ziel_unten * f, 1), ziel_oben: rund(alt.ziel_oben * f, 1) }
  }
  s.setSetting(HERBOMETER_KEY, neu)
  return neu
}

const rund = (v: number, st: number) => Math.round(v * 10 ** st) / 10 ** st
export const einheitText = (e: Pick<HerbometerEinstellung, 'je'>) => (e.je === 'klick' ? 'Klicks' : 'cm')

/** Höhe eines Eintrags in der Einheit der Einstellung (Klicks oder cm); null ohne Wert */
export function hoeheIn(u: Pick<UsageEntry, 'value_num' | 'klicks'>, e: HerbometerEinstellung): number | null {
  const klicks = u.klicks != null && u.klicks > 0 ? Number(u.klicks) : null
  const cm = u.value_num != null && u.value_num > 0 ? Number(u.value_num) : null
  if (e.je === 'klick') return klicks ?? (cm != null ? cm / e.klick_cm : null)
  return cm ?? (klicks != null ? klicks * e.klick_cm : null)
}

/** Werte zum Speichern einer Messung in der Einheit der Einstellung: Klicks (falls so gemessen) und cm */
export function hoeheSpeicherwerte(wert: number, e: HerbometerEinstellung, herbometer: boolean): { value_num: number; klicks: number | null } {
  if (e.je === 'klick' && herbometer) return { value_num: rund(wert * e.klick_cm, 2), klicks: wert }
  return { value_num: wert, klicks: null }
}

/** Nutzungen, nach denen das Gras neu anfängt (Schnitt, Säuberungsschnitt, Weide putzen) */
const SCHNITT = new Set(['eingrasen', 'silage', 'duerrfutter_bel', 'duerrfutter_unbel', 'saeuberungsschnitt', 'weide_putzen'])
/** längstes Intervall, das noch als Zuwachs zählt (Tage) */
export const ZUWACHS_MAX_TAGE = 21

export type ZuwachsStatus = 'ok' | 'beweidet' | 'geschnitten' | 'negativ' | 'luecke'

export interface ZuwachsIntervall {
  parcel_id: string
  von: string
  bis: string
  tage: number
  /** Höhen in der Einheit der Einstellung */
  hoehe_von: number
  hoehe_bis: number
  status: ZuwachsStatus
  /** nur bei Status ok */
  kg_ts_ha_tag: number | null
}

/** Messungen der Grasaufwuchshöhe eines Jahres je Parzelle, nach Datum (vor dem Beweiden zuerst) */
function messungenJeParzelle(s: Store, jahr: number): Map<string, UsageEntry[]> {
  const out = new Map<string, UsageEntry[]>()
  for (const u of s.rows('usage_entries')) {
    if (u.usage_type !== 'aufwuchshoehe' || !u.entry_date.startsWith(`${jahr}-`)) continue
    if (!((u.value_num ?? 0) > 0 || (u.klicks ?? 0) > 0)) continue
    ;(out.get(u.parcel_id) ?? out.set(u.parcel_id, []).get(u.parcel_id)!).push(u)
  }
  const rang = (u: UsageEntry) => (u.hoehe_bezug === 'nach' ? 1 : 0)
  for (const l of out.values()) l.sort((a, b) => (a.entry_date < b.entry_date ? -1 : a.entry_date > b.entry_date ? 1 : rang(a) - rang(b)))
  return out
}

/**
 * Alle Intervalle zwischen aufeinanderfolgenden Messungen je Parzelle. Beweidung zählt an den Tagen [von, bis) – am Tag der
 * ersten Messung nicht, wenn sie «nach dem Beweiden» war; am Tag der zweiten nur, wenn sie «nach dem Beweiden» war.
 */
export function zuwachsIntervalle(s: Store, jahr: number, e: HerbometerEinstellung = herbometerLesen(s)): ZuwachsIntervall[] {
  const auf = s.rows('herden_aufenthalte').filter((a) => a.ort === 'weide' && a.parcel_id)
  const nutz = s.rows('usage_entries')
  const out: ZuwachsIntervall[] = []
  for (const [pid, l] of messungenJeParzelle(s, jahr)) {
    const aufP = auf.filter((a) => a.parcel_id === pid)
    const weideP = nutz.filter((u) => u.parcel_id === pid && u.usage_type === 'weide').map((u) => u.entry_date)
    const schnittP = nutz.filter((u) => u.parcel_id === pid && SCHNITT.has(u.usage_type)).map((u) => u.entry_date)
    for (let i = 1; i < l.length; i++) {
      const m1 = l[i - 1]
      const m2 = l[i]
      const tage = daysBetween(m1.entry_date, m2.entry_date)
      if (tage <= 0) continue
      const h1 = hoeheIn(m1, e) as number
      const h2 = hoeheIn(m2, e) as number
      // Tage, an denen eine Beweidung das Wachstum stört
      const ab = m1.hoehe_bezug === 'nach' ? addDaysIso(m1.entry_date, 1) : m1.entry_date
      const bis = m2.hoehe_bezug === 'nach' ? m2.entry_date : addDaysIso(m2.entry_date, -1)
      const beweidet = ab <= bis && (aufP.some((a) => a.von <= bis && (a.bis == null || a.bis >= ab)) || weideP.some((d) => d >= ab && d <= bis))
      const geschnitten = schnittP.some((d) => d >= m1.entry_date && d < m2.entry_date)
      const status: ZuwachsStatus = geschnitten ? 'geschnitten' : beweidet ? 'beweidet' : tage > ZUWACHS_MAX_TAGE ? 'luecke' : h2 - h1 < -0.01 ? 'negativ' : 'ok'
      out.push({
        parcel_id: pid,
        von: m1.entry_date,
        bis: m2.entry_date,
        tage,
        hoehe_von: h1,
        hoehe_bis: h2,
        status,
        kg_ts_ha_tag: status === 'ok' ? ((h2 - h1) * e.dichte) / tage : null,
      })
    }
  }
  return out.sort((a, b) => (a.bis < b.bis ? -1 : a.bis > b.bis ? 1 : a.parcel_id < b.parcel_id ? -1 : 1))
}

/** letzter Tag der Woche (Wochentag `wochenende`, 0 = Sonntag), in die der Tag fällt */
export function wocheBis(iso: string, wochenende: number): string {
  let d = iso
  while (new Date(d + 'T12:00:00Z').getUTCDay() !== wochenende) d = addDaysIso(d, 1)
  return d
}

export interface ZuwachsWoche {
  bis: string
  /** Mittel über die Parzellen mit Wert, nach Fläche gewichtet (ohne Fläche: einfaches Mittel) */
  mittel: number | null
  /** je Parzelle: Zuwachs kg TS je ha und Tag (Mittel der Intervalle, die in der Woche enden) */
  parzellen: Record<string, number>
}

/** Zuwachs je Woche (Woche des Intervallendes), gemittelt über die Weidefläche */
export function zuwachsWochen(s: Store, jahr: number, intervalle = zuwachsIntervalle(s, jahr)): ZuwachsWoche[] {
  const we = saisonLesen(s, jahr).wochenende ?? 0
  const wochen = new Map<string, Map<string, number[]>>()
  for (const i of intervalle) {
    if (i.kg_ts_ha_tag == null) continue
    const b = wocheBis(i.bis, we)
    const w = wochen.get(b) ?? wochen.set(b, new Map()).get(b)!
    ;(w.get(i.parcel_id) ?? w.set(i.parcel_id, []).get(i.parcel_id)!).push(i.kg_ts_ha_tag)
  }
  return [...wochen]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([bis, m]) => {
      const parzellen: Record<string, number> = {}
      for (const [pid, l] of m) parzellen[pid] = l.reduce((a, b) => a + b, 0) / l.length
      return { bis, mittel: flaechenMittel(s, parzellen), parzellen }
    })
}

/** nach Fläche gewichtetes Mittel; fehlt eine Fläche, das einfache Mittel */
export function flaechenMittel(s: Store, werte: Record<string, number>): number | null {
  const l = Object.entries(werte)
  if (!l.length) return null
  const fl = l.map(([pid]) => Number(s.get('parcels', pid)?.area_a ?? 0))
  if (fl.every((a) => a > 0)) {
    const sum = fl.reduce((a, b) => a + b, 0)
    return l.reduce((a, [, v], i) => a + v * fl[i], 0) / sum
  }
  return l.reduce((a, [, v]) => a + v, 0) / l.length
}

export interface AufnahmeWoche {
  bis: string
  zuwachs: number | null
  flaeche_ha: number | null
  kuehe: number | null
  /** kg TS je Kuh und Tag aus dem Zuwachs auf der Weidefläche der Woche */
  kg_ts_kuh_tag: number | null
}

/**
 * Futteraufnahme aus dem Zuwachs (wie «4_INGESTION»): je abgeschlossene Weidewoche Zuwachs × Weidefläche / Kühe; die Saison als
 * Σ(Zuwachs × ha) / Σ Kühe über die Wochen mit Wert. Grobe Gegenprobe zur Anteilsmethode (Weidereste fehlen).
 */
export function futteraufnahme(s: Store, jahr: number, wochen = zuwachsWochen(s, jahr)): { wochen: AufnahmeWoche[]; saison: number | null } {
  const z = new Map(wochen.map((w) => [w.bis, w.mittel]))
  let summe = 0
  let kuehe = 0
  const out = saisonAuswerten(s, jahr).map(({ woche: w }) => {
    const zuwachs = z.get(w.bis) ?? null
    const ha = w.flaeche_a != null && w.flaeche_a > 0 ? w.flaeche_a / 100 : null
    const k = w.kuehe != null && w.kuehe > 0 ? w.kuehe : null
    const kg = zuwachs != null && ha != null && k != null ? (zuwachs * ha) / k : null
    if (kg != null) {
      summe += (zuwachs as number) * (ha as number)
      kuehe += k as number
    }
    return { bis: w.bis, zuwachs, flaeche_ha: ha, kuehe: k, kg_ts_kuh_tag: kg }
  })
  return { wochen: out, saison: kuehe > 0 ? summe / kuehe : null }
}

export interface AngebotParzelle {
  parcel_id: string
  name: string
  ha: number | null
  datum: string
  hoehe: number
  /** kg TS je ha über dem Boden (Höhe × Dichte) */
  kg_ts_ha: number
  /** kg TS über der unteren Grenze des Zielbands auf der ganzen Parzelle */
  verfuegbar_kg_ts: number | null
  lage: 'unter' | 'im' | 'ueber'
}

/**
 * Futterangebot am Stichtag (Grundlage des Weidekeils): je Parzelle die letzte Höhe der letzten `tage` Tage, nach Höhe
 * sortiert (höchste zuerst), mit Lage zum Zielband. Summe: kg TS über der unteren Grenze.
 */
export function futterangebot(s: Store, jahr: number, stichtag: string, tage = 14, e = herbometerLesen(s)): { parzellen: AngebotParzelle[]; summe_kg_ts: number } {
  const ab = addDaysIso(stichtag, -tage)
  const out: AngebotParzelle[] = []
  for (const [pid, l] of messungenJeParzelle(s, jahr)) {
    const m = l.filter((u) => u.entry_date <= stichtag && u.entry_date > ab).pop()
    if (!m) continue
    const p = s.get('parcels', pid)
    const h = hoeheIn(m, e) as number
    const ha = p?.area_a != null && p.area_a > 0 ? p.area_a / 100 : null
    out.push({
      parcel_id: pid,
      name: p?.name ?? '?',
      ha,
      datum: m.entry_date,
      hoehe: h,
      kg_ts_ha: h * e.dichte,
      verfuegbar_kg_ts: ha != null ? Math.max(0, h - e.ziel_unten) * e.dichte * ha : null,
      lage: h < e.ziel_unten ? 'unter' : h > e.ziel_oben ? 'ueber' : 'im',
    })
  }
  out.sort((a, b) => b.hoehe - a.hoehe || a.name.localeCompare(b.name, 'de'))
  return { parzellen: out, summe_kg_ts: out.reduce((a, p) => a + (p.verfuegbar_kg_ts ?? 0), 0) }
}

export interface ZuwachsParzelle {
  /** Mittel der gültigen Intervalle, nach Tagen gewichtet */
  mittel: number | null
  intervalle: number
  letzte_hoehe: number | null
  letzte_datum: string | null
}

/** Zuwachs und letzte Höhe je Parzelle der Saison (Übersicht je Parzelle) */
export function zuwachsJeParzelle(s: Store, jahr: number, e = herbometerLesen(s)): Map<string, ZuwachsParzelle> {
  const out = new Map<string, ZuwachsParzelle>()
  for (const [pid, l] of messungenJeParzelle(s, jahr)) {
    const m = l[l.length - 1]
    out.set(pid, { mittel: null, intervalle: 0, letzte_hoehe: hoeheIn(m, e), letzte_datum: m.entry_date })
  }
  const summe = new Map<string, { kg: number; tage: number }>()
  for (const i of zuwachsIntervalle(s, jahr, e)) {
    if (i.kg_ts_ha_tag == null) continue
    const x = summe.get(i.parcel_id) ?? { kg: 0, tage: 0 }
    x.kg += i.kg_ts_ha_tag * i.tage
    x.tage += i.tage
    summe.set(i.parcel_id, x)
    out.get(i.parcel_id)!.intervalle++
  }
  for (const [pid, x] of summe) out.get(pid)!.mittel = x.kg / x.tage
  return out
}

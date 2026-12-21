// Besatz- und Ruhedauer je Parzelle und Umtrieb (seit 0.41, nach dem Blatt «6_DURéE PATURE» im Excel «Suivi pâture» von
// Grangeneuve). Rein auf dem Store, ohne Oberfläche (testbar).
//
// Wie gerechnet? Alle Weidetage einer Parzelle im Jahr (Herden-Aufenthalte aller Herden und Nutzungen «Weide») werden zu
// Umtrieben zusammengefasst: aufeinanderfolgende Tage sind ein Umtrieb, ein Tag ohne Weide beginnt einen neuen.
//   Besatzdauer = Tage des Umtriebs (von und bis mitgezählt); Hinweis, wenn länger als die Vorgabe (3 Tage wie im Excel)
//   Ruhedauer   = Tage ohne Weide zwischen dem Ende des vorigen und dem Beginn dieses Umtriebs
// Eingetragene Umtriebe (`weide_parzellen.umtriebe`) gehen für ihre Parzelle vor.

import type { Store } from '../db/store'
import { addDaysIso, daysBetween, todayIso } from './format'
import type { UmtriebEingetragen } from '../types'
import type { Kennwert } from './weideleistung-kennwerte'

export const UMTRIEB_KEY = 'umtrieb'
/** Vorgabe: längste Besatzdauer ohne Hinweis (Tage). Quelle: Excel Grangeneuve, Blatt «6_DURéE PATURE», Spalte D «Durée max. 3j.» */
export const BESATZ_MAX_TAGE = 3

export const UMTRIEB_KENNWERTE: Kennwert[] = [
  {
    text: `Besatzdauer = Weidetage am Stück auf einer Parzelle; Hinweis ab ${BESATZ_MAX_TAGE + 1} Tagen (einstellbar); Ruhedauer = Tage ohne Weide dazwischen`,
    quelle: 'Excel «Suivi pâture» von Grangeneuve, Blatt «6_DURéE PATURE» (Durée max. 3j.)',
    zuPruefen: 'Vorgabe 3 Tage für Umtriebsweide aus dem Excel; ein Tag Unterbruch beginnt einen neuen Umtrieb',
  },
]

export function besatzMaxLesen(s: Store): number {
  const v = s.getSetting<{ besatz_max_tage?: number } | null>(UMTRIEB_KEY, null)
  return v?.besatz_max_tage != null && v.besatz_max_tage > 0 ? v.besatz_max_tage : BESATZ_MAX_TAGE
}

export function besatzMaxSchreiben(s: Store, tage: number): void {
  s.setSetting(UMTRIEB_KEY, { besatz_max_tage: tage })
}

export function umtriebeLesen(json: string | null | undefined): UmtriebEingetragen[] | null {
  if (json == null) return null
  try {
    const l = JSON.parse(json)
    if (!Array.isArray(l)) return null
    return l
      .filter((x) => x && /^\d{4}-\d{2}-\d{2}$/.test(x.von) && /^\d{4}-\d{2}-\d{2}$/.test(x.bis) && x.von <= x.bis)
      .map((x) => ({ von: x.von, bis: x.bis }))
      .sort((a, b) => (a.von < b.von ? -1 : 1))
  } catch {
    return null
  }
}

export interface Umtrieb {
  nr: number
  von: string
  bis: string
  /** Besatzdauer in Tagen */
  tage: number
  /** Ruhetage vor diesem Umtrieb (null beim ersten) */
  ruhe: number | null
  /** Schnitte in der Ruhezeit davor */
  schnitte: string[]
  zu_lang: boolean
}

export interface UmtriebeParzelle {
  parcel_id: string
  name: string
  quelle: 'journal' | 'eingetragen'
  umtriebe: Umtrieb[]
  besatz_mittel: number | null
  ruhe_mittel: number | null
}

const SCHNITT = new Set(['eingrasen', 'silage', 'duerrfutter_bel', 'duerrfutter_unbel', 'saeuberungsschnitt'])

/** Tage (sortiert, ohne Doppel) zu Umtrieben am Stück */
export function umtriebeAusTagen(tage: string[], schnitte: string[] = [], max = BESATZ_MAX_TAGE): Umtrieb[] {
  const l = [...new Set(tage)].sort()
  const out: Umtrieb[] = []
  for (const d of l) {
    const letzter = out[out.length - 1]
    if (letzter && d === addDaysIso(letzter.bis, 1)) letzter.bis = d
    else out.push({ nr: out.length + 1, von: d, bis: d, tage: 0, ruhe: null, schnitte: [], zu_lang: false })
  }
  return fertig(out, schnitte, max)
}

function fertig(out: Umtrieb[], schnitte: string[], max: number): Umtrieb[] {
  out.forEach((u, i) => {
    u.nr = i + 1
    u.tage = daysBetween(u.von, u.bis) + 1
    u.zu_lang = u.tage > max
    const vor = out[i - 1]
    if (vor) {
      u.ruhe = Math.max(0, daysBetween(vor.bis, u.von) - 1)
      u.schnitte = schnitte.filter((d) => d > vor.bis && d < u.von).sort()
    }
  })
  return out
}

/** Umtriebe je Parzelle eines Jahres; Parzellen ohne Weide fehlen */
export function umtriebeJahr(s: Store, jahr: number, max = besatzMaxLesen(s)): UmtriebeParzelle[] {
  const anfang = `${jahr}-01-01`
  const ende = `${jahr}-12-31`
  const tage = new Map<string, string[]>()
  const dazu = (pid: string, d: string) => (tage.get(pid) ?? tage.set(pid, []).get(pid)!).push(d)
  for (const a of s.rows('herden_aufenthalte')) {
    if (a.ort !== 'weide' || !a.parcel_id || a.von > ende || (a.bis != null && a.bis < anfang)) continue
    // offene Aufenthalte bis heute (Ortszeit; UTC war zwischen 0 und 1/2 Uhr noch gestern) bzw. Jahresende
    const heute = todayIso()
    const bis = a.bis ?? (heute < ende ? heute : ende)
    for (let d = a.von < anfang ? anfang : a.von; d <= bis && d <= ende; d = addDaysIso(d, 1)) dazu(a.parcel_id, d)
  }
  const schnitte = new Map<string, string[]>()
  for (const u of s.rows('usage_entries')) {
    if (!u.entry_date.startsWith(`${jahr}-`)) continue
    if (u.usage_type === 'weide') dazu(u.parcel_id, u.entry_date)
    else if (SCHNITT.has(u.usage_type)) (schnitte.get(u.parcel_id) ?? schnitte.set(u.parcel_id, []).get(u.parcel_id)!).push(u.entry_date)
  }
  const eingetragen = new Map(
    s
      .rows('weide_parzellen')
      .filter((w) => w.jahr === jahr && w.umtriebe != null)
      .map((w) => [w.parcel_id, umtriebeLesen(w.umtriebe) ?? []] as const),
  )
  const ids = new Set([...tage.keys(), ...eingetragen.keys()])
  const out: UmtriebeParzelle[] = []
  for (const pid of ids) {
    const p = s.get('parcels', pid)
    const e = eingetragen.get(pid)
    const sch = schnitte.get(pid) ?? []
    const umtriebe = e
      ? fertig(e.map((x) => ({ nr: 0, von: x.von, bis: x.bis, tage: 0, ruhe: null, schnitte: [], zu_lang: false })), sch, max)
      : umtriebeAusTagen(tage.get(pid) ?? [], sch, max)
    const ruhe = umtriebe.filter((u) => u.ruhe != null).map((u) => u.ruhe as number)
    out.push({
      parcel_id: pid,
      name: p?.name ?? '?',
      quelle: e ? 'eingetragen' : 'journal',
      umtriebe,
      besatz_mittel: umtriebe.length ? umtriebe.reduce((a, u) => a + u.tage, 0) / umtriebe.length : null,
      ruhe_mittel: ruhe.length ? ruhe.reduce((a, b) => a + b, 0) / ruhe.length : null,
    })
  }
  const rang = new Map(s.rows('parcels', true).map((p) => [p.id, p.sort_order]))
  return out.sort((a, b) => (rang.get(a.parcel_id) ?? 0) - (rang.get(b.parcel_id) ?? 0) || a.name.localeCompare(b.name, 'de'))
}

/** Umtriebe einer Parzelle eintragen (null = wieder aus dem Journal) */
export function umtriebeSpeichern(s: Store, jahr: number, parcelId: string, umtriebe: UmtriebEingetragen[] | null): void {
  const da = s.rows('weide_parzellen').find((w) => w.jahr === jahr && w.parcel_id === parcelId)
  const json = umtriebe ? JSON.stringify([...umtriebe].sort((a, b) => (a.von < b.von ? -1 : 1))) : null
  if (!json && da && !da.weidebeginn && !da.weideende && da.schnitte == null) {
    s.softDelete('weide_parzellen', da.id)
    return
  }
  if (!json && !da) return
  s.put('weide_parzellen', { id: da?.id ?? crypto.randomUUID(), parcel_id: parcelId, jahr, umtriebe: json })
}

/** CSV (Semikolon): eine Zeile je Umtrieb, wie Blatt «6_DURéE PATURE» je Parzelle */
export function umtriebeCsv(s: Store, jahr: number): string {
  const max = besatzMaxLesen(s)
  const text = (v: string) => (/[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const out = ['Parzelle;Umtrieb;von;bis;Besatzdauer Tage;Ruhedauer davor Tage;Schnitte in der Ruhezeit;Hinweis;Herkunft']
  for (const p of umtriebeJahr(s, jahr, max))
    for (const u of p.umtriebe)
      out.push(
        [text(p.name), u.nr, u.von, u.bis, u.tage, u.ruhe ?? '', u.schnitte.join(' '), u.zu_lang ? `länger als ${max} Tage` : '', p.quelle === 'eingetragen' ? 'eingetragen' : 'Journal'].join(';'),
      )
  return out.join('\r\n') + '\r\n'
}

// Weidewoche abschliessen (Konzept 4.2): welche Woche fällig ist, Entwurf mit allem Bekannten vorgetragen, Abschluss mit
// Rückgängig. Rein auf dem Store, ohne Oberfläche (testbar).

import type { Store } from '../db/store'
import { addDaysIso } from './format'
import {
  flaecheVorschlag,
  kontextHinweise,
  kueheLautHerden,
  saisonLesen,
  weidebeginn,
  weidetageKuehe,
  wocheEingabe,
  wocheRechnen,
  wocheVon,
  wochenDesJahres,
  type FlaechenVorschlag,
  type Hinweis,
  type WeideSaison,
  type WochenErgebnis,
} from './weideleistung'
import type { WeideWoche } from '../types'
import { herbometerLesen, hoeheSpeicherwerte } from './weideZuwachs'

const wochentag = (iso: string) => new Date(iso + 'T12:00:00Z').getUTCDay()

/** Letzter Tag der zuletzt vollendeten Woche vor `heute` (Woche endet am Wochentag `wochenende`). */
export function letztesWochenende(heute: string, wochenende: number): string {
  let d = addDaysIso(heute, -1)
  while (wochentag(d) !== wochenende) d = addDaysIso(d, -1)
  return d
}

/** Weidetage der Woche (ab Weidebeginn) */
export function weidetageWoche(s: Store, jahr: number, bis: string): string[] {
  const z = saisonLesen(s, jahr)
  const beginn = weidebeginn(s, jahr, z)
  return weidetageKuehe(s, z.herden, wocheVon(bis), bis).filter((d) => !beginn || d >= beginn)
}

/** Hat die Weidegruppe in der Woche Herden-Aufenthalte (Weide oder Stall)? */
export function aufenthalteInWoche(s: Store, z: WeideSaison, bis: string): boolean {
  const ids = new Set(z.herden)
  const von = wocheVon(bis)
  return s.rows('herden_aufenthalte').some((a) => ids.has(a.herde_id) && a.von <= bis && (a.bis == null || a.bis >= von))
}

/**
 * Woche direkt eintragen (seit 0.37): Die Saison ist auf «Angaben direkt eintragen» gestellt und die Weidegruppe hat in
 * der Woche keine Aufenthalte. Dann fragt die Wochenkarte Weidetage und Weidefläche, statt sie abzuleiten.
 */
export function wocheDirekt(s: Store, jahr: number, bis: string): boolean {
  const z = saisonLesen(s, jahr)
  return !!z.direkt && !aufenthalteInWoche(s, z, bis)
}

/** Tage der Woche zwischen Weidebeginn und eingetragenem Weideende (Vorschlag für direkt eingetragene Wochen) */
export function tageInSaison(s: Store, jahr: number, bis: string): number {
  const z = saisonLesen(s, jahr)
  const beginn = weidebeginn(s, jahr, z)
  if (!beginn) return 0
  const ende = z.weideende ?? null
  let n = 0
  for (let d = wocheVon(bis); d <= bis; d = addDaysIso(d, 1)) if (d >= beginn && (!ende || d <= ende) && d.startsWith(`${jahr}-`)) n++
  return n
}

export interface FaelligeWochen {
  jahr: number
  /** die zuletzt vollendete Woche, wenn sie Weidetage hat und offen ist */
  aktuell: string | null
  /** frühere offene Wochen mit Weidetagen (neueste zuerst, höchstens 8) */
  verpasst: string[]
}

/** Was auf «Heute» abzuschliessen ist (nur bei eingeschalteter Weideleistung). */
export function faelligeWochen(s: Store, heute: string): FaelligeWochen | null {
  const jahr = Number(heute.slice(0, 4))
  // Anfang Januar: die letzte Woche kann noch im Vorjahr liegen
  for (const j of [jahr, jahr - 1]) {
    const z = saisonLesen(s, j)
    if (!z.aktiv || (!z.herden.length && !z.direkt)) continue
    const zu = new Set(wochenDesJahres(s, j).filter((w) => w.abgeschlossen).map((w) => w.bis))
    // direkt eingetragen: ohne Aufenthalte zählt jede Woche zwischen Weidebeginn und Weideende
    const tage = (bis: string) => (z.direkt && !aufenthalteInWoche(s, z, bis) ? tageInSaison(s, j, bis) : weidetageWoche(s, j, bis).length)
    const offen = (bis: string) => bis.startsWith(`${j}-`) && !zu.has(bis) && tage(bis) > 0
    const letzte = letztesWochenende(heute, z.wochenende)
    const verpasst: string[] = []
    const beginn = weidebeginn(s, j, z)
    for (let b = addDaysIso(letzte, -7); beginn && b >= beginn && verpasst.length < 8; b = addDaysIso(b, -7)) if (offen(b)) verpasst.push(b)
    const aktuell = offen(letzte) ? letzte : null
    if (aktuell || verpasst.length) return { jahr: j, aktuell, verpasst }
  }
  return null
}

/** Die zuletzt abgeschlossene Woche vor `bis` */
function vorwoche(s: Store, jahr: number, bis: string): WeideWoche | null {
  const l = wochenDesJahres(s, jahr).filter((w) => w.abgeschlossen && w.bis < bis)
  return l[l.length - 1] ?? null
}

export interface WochenEntwurf {
  woche: WeideWoche
  /** neu (noch nie gespeichert) */
  neu: boolean
  flaeche: FlaechenVorschlag
  /** Fett/Eiweiss seit so vielen Wochen unverändert vorgetragen */
  gehalteWochen: number
  /** Weidetage und Weidefläche direkt eingetragen (keine Aufenthalte der Weidegruppe in der Woche, seit 0.37) */
  direkt: boolean
}

/** Entwurf einer Woche: gespeicherte Werte oder das Bekannte (Herden, Fläche, Vorwoche) vorgetragen. */
export function wochenEntwurf(s: Store, jahr: number, bis: string): WochenEntwurf {
  const z = saisonLesen(s, jahr)
  const flaeche = flaecheVorschlag(s, z, wocheVon(bis), bis)
  const direkt = wocheDirekt(s, jahr, bis)
  const da = s.rows('weide_wochen').find((w) => w.bis === bis) ?? null
  const vor = vorwoche(s, jahr, bis)
  // direkt: gespeicherte Weidetage bleiben; sonst immer aus den Aufenthalten
  const weidetage = direkt ? (da?.weidetage ?? tageInSaison(s, jahr, bis)) : weidetageWoche(s, jahr, bis).length
  let gehalteWochen = 0
  if (vor) {
    const l = wochenDesJahres(s, jahr).filter((w) => w.abgeschlossen && w.bis < bis)
    for (let i = l.length - 1; i >= 0 && l[i].fett_pct === vor.fett_pct && l[i].eiweiss_pct === vor.eiweiss_pct; i--) gehalteWochen++
  }
  if (da) return { woche: { ...da, weidetage }, neu: false, flaeche, gehalteWochen, direkt }
  const woche: WeideWoche = {
    id: crypto.randomUUID(),
    bis,
    weidetage,
    kuehe: kueheLautHerden(s, z) ?? vor?.kuehe ?? null,
    milch_kg: null,
    milch_tage: 7,
    kaelbermilch_kg_tag: vor?.kaelbermilch_kg_tag ?? 0,
    hausmilch_kg_tag: vor?.hausmilch_kg_tag ?? 0,
    fett_pct: vor?.fett_pct ?? null,
    eiweiss_pct: vor?.eiweiss_pct ?? null,
    laktose_pct: vor?.laktose_pct ?? null,
    harnstoff_mg_dl: null,
    zellzahl: null,
    laktationstage: null,
    weidestunden: vor?.weidestunden ?? null,
    // direkt: Fläche der Vorwoche, sonst die gewählte Weidefläche
    flaeche_a: (direkt ? (vor?.flaeche_a ?? null) : null) ?? (flaeche.flaeche_a || null),
    abgeschlossen: false,
    hinweise_ok: '[]',
    notes: null,
    updated_at: '',
    deleted_at: null,
  }
  return { woche, neu: true, flaeche, gehalteWochen, direkt }
}

/** Ergebnis und alle Hinweise eines Entwurfs (ohne die mit «stimmt so» bestätigten). */
export function entwurfRechnen(s: Store, jahr: number, w: WeideWoche): { ergebnis: WochenErgebnis; hinweise: Hinweis[]; bestaetigt: Hinweis[] } {
  const ergebnis = wocheRechnen(wocheEingabe(s, jahr, w))
  const alle = [...ergebnis.hinweise, ...kontextHinweise(s, jahr, w, ergebnis)]
  let ok: Set<string>
  try {
    ok = new Set(JSON.parse(w.hinweise_ok || '[]'))
  } catch {
    ok = new Set()
  }
  return { ergebnis, hinweise: alle.filter((h) => !ok.has(h.code)), bestaetigt: alle.filter((h) => ok.has(h.code)) }
}

/** Kumuliert seit Weidebeginn bis und mit dieser Woche (die Woche selbst mit dem Entwurf gerechnet). */
export function kumuliertMit(s: Store, jahr: number, w: WeideWoche, e: WochenErgebnis): number | null {
  if (e.ecm_ha_woche_kuehe == null) return null
  let summe = e.ecm_ha_woche_kuehe
  for (const x of wochenDesJahres(s, jahr)) {
    if (!x.abgeschlossen || x.bis >= w.bis) continue
    summe += wocheRechnen(wocheEingabe(s, jahr, x)).ecm_ha_woche_kuehe ?? 0
  }
  return summe
}

/** Wie kumuliertMit, aber Energie (MJ NEL je ha) – für Weidegruppen ohne Milch */
export function kumuliertMjMit(s: Store, jahr: number, w: WeideWoche, e: WochenErgebnis): number | null {
  if (e.mj_ha_woche == null) return null
  let summe = e.mj_ha_woche
  for (const x of wochenDesJahres(s, jahr)) {
    if (!x.abgeschlossen || x.bis >= w.bis) continue
    summe += wocheRechnen(wocheEingabe(s, jahr, x)).mj_ha_woche ?? 0
  }
  return summe
}

/** Woche abschliessen; liefert eine Funktion für «Rückgängig» (alter Stand bzw. löschen). */
export function wocheAbschliessen(s: Store, w: WeideWoche): () => void {
  const vorher = s.get('weide_wochen', w.id)
  const { updated_at: _u, deleted_at: _d, ...rest } = w
  void _u
  void _d
  s.put('weide_wochen', { ...rest, abgeschlossen: true })
  return () => {
    if (vorher) s.put('weide_wochen', vorher)
    else s.softDelete('weide_wochen', w.id)
  }
}

/** Abgeschlossene Woche wieder öffnen (zum Bearbeiten) */
export function wocheOeffnen(s: Store, id: string): void {
  s.put('weide_wochen', { id, abgeschlossen: false })
}

/** Parzellen, auf denen die Kühe in der Woche weideten (für die Wuchshöhe) */
export function beweideteParzellen(s: Store, jahr: number, bis: string): { id: string; name: string }[] {
  const z = saisonLesen(s, jahr)
  const ids = new Set(z.herden)
  const von = wocheVon(bis)
  const out = new Map<string, string>()
  for (const a of s.rows('herden_aufenthalte')) {
    if (!ids.has(a.herde_id) || a.ort !== 'weide' || !a.parcel_id || a.von > bis || (a.bis != null && a.bis < von)) continue
    const p = s.get('parcels', a.parcel_id)
    if (p) out.set(p.id, p.name)
  }
  return [...out].map(([id, name]) => ({ id, name }))
}

/**
 * Wuchshöhe zur Woche speichern (Pflege-Eintrag am letzten Tag der Woche, Messart der Saison). Mit dem Herbometer und der
 * Einstellung «Klicks» (seit 0.39) sind die Werte Klicks; gespeichert werden dann Klicks und cm.
 */
export function wuchshoeheSpeichern(s: Store, jahr: number, bis: string, werte: { parcel_id: string; cm: number }[]): string[] {
  const z = saisonLesen(s, jahr)
  const he = herbometerLesen(s)
  const ids: string[] = []
  s.batch(() => {
    for (const w of werte) {
      if (!(w.cm > 0)) continue
      const id = crypto.randomUUID()
      const h = hoeheSpeicherwerte(w.cm, he, z.messart === 'herbometer')
      s.put('usage_entries', { id, parcel_id: w.parcel_id, entry_date: bis, usage_type: 'aufwuchshoehe', ...h, messart: z.messart, hoehe_bezug: null, day_only: false })
      ids.push(id)
    }
  })
  return ids
}

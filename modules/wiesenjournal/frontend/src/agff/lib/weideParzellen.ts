// Leistung je Parzelle (Konzept 5, Etappe 7): Die Weideenergie jeder abgeschlossenen Woche wird nach Tieren × Tagen auf
// die beweideten Parzellen verteilt – das kann nur das Journal, weil es die Aufenthalte je Parzelle kennt. Schnitterträge
// in dt TS ergänzen die Flächenproduktivität (wie LWK NRW), mit einem Richtwert für die Energie («zu prüfen»).

import type { Store } from '../db/store'
import { addDaysIso } from './format'
import { saisonAuswerten, saisonLesen, wocheVon } from './weideleistung'
import { NEL_SCHNITTGUT } from './weideleistung-kennwerte'
import { ernteRechnen } from './ernte'
import type { HerdenAufenthalt, SchnittEingetragen, WeideParzelle, YieldUnit } from '../types'

const SCHNITT = new Set(['eingrasen', 'silage', 'duerrfutter_bel', 'duerrfutter_unbel'])

export interface ParzellenLeistung {
  parcel_id: string
  name: string
  ha: number | null
  /** Tiertage auf der Parzelle in den abgeschlossenen Wochen: Milchkühe bzw. übrige Tiere */
  kuhtage: number
  tiertage_uebrige: number
  /** aus der Weide (MJ NEL) und als Milch (kg ECM) */
  weide_mj: number
  weide_ecm: number
  /** Schnitte im Jahr: Anzahl und Erträge nach Einheit */
  schnitte: number
  ertraege: { einheit: YieldUnit; menge: number }[]
  /** Energie aus Schnitten mit kg TS (dt TS oder Gewicht und TS); NEL des Schnitts, sonst Richtwert NEL_SCHNITTGUT */
  schnitt_mj: number
}

const gilt = (a: HerdenAufenthalt, d: string) => a.von <= d && (a.bis == null || d <= a.bis)

export interface ParzellenAuswertung {
  zeilen: ParzellenLeistung[]
  /** Weideenergie aus Wochen ohne Aufenthalte (z.B. importiert): keiner Parzelle zuzuordnen */
  ohne_parzelle_mj: number
}

export function parzellenLeistung(s: Store, jahr: number): ParzellenAuswertung {
  const z = saisonLesen(s, jahr)
  const kuhHerden = new Set(z.herden)
  const herden = new Map(s.rows('herden').map((h) => [h.id, h]))
  const auf = s.rows('herden_aufenthalte').filter((a) => a.ort === 'weide' && a.parcel_id)
  const out = new Map<string, ParzellenLeistung>()
  const zeile = (id: string) => {
    let r = out.get(id)
    if (!r) {
      const p = s.get('parcels', id)
      r = { parcel_id: id, name: p?.name ?? '?', ha: p?.area_a != null ? p.area_a / 100 : null, kuhtage: 0, tiertage_uebrige: 0, weide_mj: 0, weide_ecm: 0, schnitte: 0, ertraege: [], schnitt_mj: 0 }
      out.set(id, r)
    }
    return r
  }
  let ohne = 0
  for (const { woche: w, ergebnis: e } of saisonAuswerten(s, jahr)) {
    if (e.weide_mj_kuehe == null || !w.weidetage) continue
    const tage: string[] = []
    for (let d = wocheVon(w.bis); d <= w.bis; d = addDaysIso(d, 1)) tage.push(d)
    // Kühe: Gewicht je Parzelle nach Kuhtagen
    const kuh = new Map<string, number>()
    for (const d of tage)
      for (const a of auf) {
        const h = herden.get(a.herde_id)
        if (!h?.anzahl || !kuhHerden.has(h.id) || !gilt(a, d)) continue
        kuh.set(a.parcel_id as string, (kuh.get(a.parcel_id as string) ?? 0) + h.anzahl)
      }
    // Übrige Herden: ihre Wochenenergie gleichmässig auf ihre Tage auf der Kuhweide der Woche
    const woche = new Set([...z.flaeche, ...kuh.keys()])
    const uebrig = new Map<string, { mj: number; ecm: number; tiere: number }>()
    for (const u of e.uebrige) {
      const h = herden.get(u.id)
      if (!h?.anzahl) continue
      const tageH: { d: string; pid: string }[] = []
      for (const d of tage) {
        const a = auf.find((x) => x.herde_id === h.id && gilt(x, d) && woche.has(x.parcel_id as string))
        if (a) tageH.push({ d, pid: a.parcel_id as string })
      }
      for (const { pid } of tageH) {
        const x = uebrig.get(pid) ?? { mj: 0, ecm: 0, tiere: 0 }
        x.mj += (u.mj * w.weidetage) / tageH.length
        x.ecm += ((u.ecm ?? 0) * w.weidetage) / tageH.length
        x.tiere += h.anzahl
        uebrig.set(pid, x)
      }
    }
    const summeKuh = [...kuh.values()].reduce((a, b) => a + b, 0)
    const mjKuehe = e.weide_mj_kuehe * w.weidetage
    const ecmKuehe = (e.ecm_weide ?? 0) * w.weidetage
    if (!summeKuh) ohne += mjKuehe
    for (const [pid, n] of kuh) {
      const r = zeile(pid)
      r.kuhtage += n
      r.weide_mj += (mjKuehe * n) / summeKuh
      r.weide_ecm += (ecmKuehe * n) / summeKuh
    }
    for (const [pid, x] of uebrig) {
      const r = zeile(pid)
      r.tiertage_uebrige += x.tiere
      r.weide_mj += x.mj
      r.weide_ecm += x.ecm
    }
  }
  // Schnitte des Jahrs auf Parzellen mit Weide oder der Weidefläche
  const plattform = new Set([...z.flaeche, ...out.keys()])
  for (const u of s.rows('usage_entries')) {
    if (!SCHNITT.has(u.usage_type) || !u.entry_date.startsWith(`${jahr}-`) || !plattform.has(u.parcel_id)) continue
    const r = zeile(u.parcel_id)
    r.schnitte++
    if (u.yield_amount != null && u.yield_unit) {
      const e = r.ertraege.find((x) => x.einheit === u.yield_unit)
      if (e) e.menge += Number(u.yield_amount)
      else r.ertraege.push({ einheit: u.yield_unit, menge: Number(u.yield_amount) })
    }
    // Energie des Schnitts: kg TS aus dt TS oder aus Gewicht und TS (Ernte-Angaben, seit 0.40), NEL des Schnitts oder Richtwert
    const kgTs = ernteRechnen(u, s.get('parcels', u.parcel_id)?.area_a ?? null).kg_ts
    if (kgTs != null) r.schnitt_mj += kgTs * (u.ernte?.nel_mj ?? NEL_SCHNITTGUT)
  }
  const zeilen = [...out.values()].sort((a, b) => (b.ha ? (b.weide_mj + b.schnitt_mj) / b.ha : 0) - (a.ha ? (a.weide_mj + a.schnitt_mj) / a.ha : 0))
  return { zeilen, ohne_parzelle_mj: ohne }
}

// ---------- Übersicht je Parzelle (seit 0.37, Wunsch aus der Praxis) ----------
// Zu jeder Fläche: ha, Weidebeginn und -ende, Schnitte (Datum, Ertrag) und die letzte Beweidung vor jedem Schnitt. Alles
// aus Herden-Aufenthalten und Nutzungen abgeleitet; wer das Journal nicht vollständig führt, trägt die Angaben je Parzelle
// ein (`weide_parzellen`). Eingetragenes geht vor Abgeleitetem, jedes Feld für sich.

export type Herkunft = 'journal' | 'eingetragen'

export interface UebersichtSchnitt {
  datum: string
  ertraege: { einheit: YieldUnit; menge: number }[]
  /** letzte Beweidung vor dem Schnitt (nach dem vorigen Schnitt); null = keine Weide davor */
  letzte_weide: string | null
  letzte_weide_quelle: Herkunft | null
  /** Tage von der letzten Beweidung bis zum Schnitt */
  tage_seit_weide: number | null
}

export interface ParzellenUebersicht {
  parcel_id: string
  name: string
  ha: number | null
  weidebeginn: string | null
  weidebeginn_quelle: Herkunft | null
  weideende: string | null
  weideende_quelle: Herkunft | null
  /** ein Aufenthalt ist noch offen (Weideende steht noch nicht fest) */
  weide_laeuft: boolean
  /** Weide reicht über den Jahreswechsel: Beginn bzw. Ende sind auf die Saison (1.1.–31.12.) gekürzt */
  jahreswechsel: boolean
  /** Tage mit Weide in der Saison laut Aufenthalten (alle Herden) */
  weidetage: number
  schnitte: UebersichtSchnitt[]
  schnitte_quelle: Herkunft
  /** Mähweide: Schnitt und Weide auf derselben Parzelle in der Saison */
  maehweide: boolean
  /** ID der eingetragenen Angaben (weide_parzellen), wenn vorhanden */
  eingetragen_id: string | null
}

export interface NutzungEingabe {
  jahr: number
  parzellen: { id: string; name: string; area_a: number | null }[]
  /** Weide-Aufenthalte (alle Herden) auf diesen Parzellen; bis null = offen */
  aufenthalte: { parcel_id: string; von: string; bis: string | null }[]
  /** Schnittnutzungen aus dem Journal */
  schnitte: { parcel_id: string; datum: string; menge: number | null; einheit: YieldUnit | null }[]
  /** eingetragene Angaben je Parzelle */
  eingetragen: Pick<WeideParzelle, 'id' | 'parcel_id' | 'weidebeginn' | 'weideende' | 'schnitte'>[]
  /** heute (für offene Aufenthalte); fehlt = bis Jahresende */
  heute?: string
}

const tageZwischen = (von: string, bis: string) => Math.round((Date.parse(bis + 'T00:00:00Z') - Date.parse(von + 'T00:00:00Z')) / 86400000)

/** eingetragene Schnitte lesen (ungültige Zeilen fallen weg); null = keine eingetragen */
export function schnitteLesen(json: string | null | undefined): SchnittEingetragen[] | null {
  if (json == null) return null
  try {
    const l = JSON.parse(json)
    if (!Array.isArray(l)) return null
    return l
      .filter((x) => x && typeof x.datum === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.datum))
      .map((x) => ({
        datum: x.datum,
        menge: x.menge != null && Number.isFinite(Number(x.menge)) ? Number(x.menge) : null,
        einheit: x.einheit ?? null,
        letzte_weide: typeof x.letzte_weide === 'string' && x.letzte_weide ? x.letzte_weide : null,
      }))
      .sort((a, b) => (a.datum < b.datum ? -1 : 1))
  } catch {
    return null
  }
}

/** Übersicht je Parzelle (rein): Eingabe aus dem Store oder aus Tests. */
export function parzellenNutzung(e: NutzungEingabe): ParzellenUebersicht[] {
  const anfang = `${e.jahr}-01-01`
  const ende = `${e.jahr}-12-31`
  const eingetragen = new Map(e.eingetragen.map((x) => [x.parcel_id, x]))
  return e.parzellen.map((p) => {
    // Weidetage der Saison (auf das Jahr gekürzt)
    const tage = new Set<string>()
    let jahreswechsel = false
    let laeuft = false
    for (const a of e.aufenthalte) {
      if (a.parcel_id !== p.id) continue
      if (a.von > ende || (a.bis != null && a.bis < anfang)) continue
      if (a.bis == null) laeuft = true
      if (a.von < anfang || (a.bis != null && a.bis > ende)) jahreswechsel = true
      const von = a.von < anfang ? anfang : a.von
      // ein offener Aufenthalt zählt bis `heute` (falls angegeben), sonst bis Jahresende
      const bis = a.bis == null ? (e.heute && e.heute < ende ? e.heute : ende) : a.bis > ende ? ende : a.bis
      for (let d = von; d <= bis; d = addDaysIso(d, 1)) tage.add(d)
    }
    const sortiert = [...tage].sort()
    const m = eingetragen.get(p.id)
    const wb = m?.weidebeginn ?? null
    const we = m?.weideende ?? null
    const weidebeginn = wb ?? sortiert[0] ?? null
    const weideendeAbgeleitet = laeuft ? null : (sortiert[sortiert.length - 1] ?? null)
    const weideende = we ?? weideendeAbgeleitet
    // Schnitte: eingetragene ersetzen die aus dem Journal
    const eigene = schnitteLesen(m?.schnitte)
    let schnitte: { datum: string; ertraege: { einheit: YieldUnit; menge: number }[]; letzte: string | null }[]
    if (eigene) {
      schnitte = eigene.map((x) => ({ datum: x.datum, ertraege: x.menge != null && x.einheit ? [{ einheit: x.einheit, menge: x.menge }] : [], letzte: x.letzte_weide }))
    } else {
      // mehrere Einträge am selben Tag (z.B. Silage und Dürrfutter) sind ein Schnitt
      const jeTag = new Map<string, { einheit: YieldUnit; menge: number }[]>()
      for (const s of e.schnitte) {
        if (s.parcel_id !== p.id || s.datum < anfang || s.datum > ende) continue
        const l = jeTag.get(s.datum) ?? []
        if (s.menge != null && s.einheit) {
          const x = l.find((y) => y.einheit === s.einheit)
          if (x) x.menge += s.menge
          else l.push({ einheit: s.einheit, menge: s.menge })
        }
        jeTag.set(s.datum, l)
      }
      schnitte = [...jeTag].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([datum, ertraege]) => ({ datum, ertraege, letzte: null }))
    }
    // letzte Beweidung vor jedem Schnitt: letzter Weidetag nach dem vorigen Schnitt und vor diesem
    const liste: UebersichtSchnitt[] = schnitte.map((x, i) => {
      const vorher = i > 0 ? schnitte[i - 1].datum : null
      let abgeleitet: string | null = null
      for (const d of sortiert) if (d < x.datum && (!vorher || d > vorher)) abgeleitet = d
      const letzte = x.letzte ?? abgeleitet
      return {
        datum: x.datum,
        ertraege: x.ertraege,
        letzte_weide: letzte,
        letzte_weide_quelle: x.letzte ? 'eingetragen' : abgeleitet ? 'journal' : null,
        tage_seit_weide: letzte ? tageZwischen(letzte, x.datum) : null,
      }
    })
    const weide = weidebeginn != null || tage.size > 0 || laeuft
    return {
      parcel_id: p.id,
      name: p.name,
      ha: p.area_a != null ? p.area_a / 100 : null,
      weidebeginn,
      weidebeginn_quelle: wb ? 'eingetragen' : weidebeginn ? 'journal' : null,
      weideende,
      weideende_quelle: we ? 'eingetragen' : weideende ? 'journal' : null,
      weide_laeuft: !we && laeuft,
      jahreswechsel,
      weidetage: tage.size,
      schnitte: liste,
      schnitte_quelle: eigene ? 'eingetragen' : 'journal',
      maehweide: weide && liste.length > 0,
      eingetragen_id: m?.id ?? null,
    }
  })
}

/**
 * Übersicht je Parzelle aus dem Store: Parzellen der Saison, die zur Weidefläche gehören, in der Saison beweidet wurden
 * (alle Herden) oder eingetragene Angaben haben. `ohneEingetragen`: nur was das Journal ergibt (Hinweis in der Maske).
 */
export function parzellenUebersicht(s: Store, jahr: number, heute?: string, ohneEingetragen = false): ParzellenUebersicht[] {
  const z = saisonLesen(s, jahr)
  const anfang = `${jahr}-01-01`
  const ende = `${jahr}-12-31`
  const parzellen = s.rows('parcels').filter((p) => p.season_year === jahr)
  const inSaison = new Set(parzellen.map((p) => p.id))
  const aufenthalte = s
    .rows('herden_aufenthalte')
    .filter((a) => a.ort === 'weide' && a.parcel_id && inSaison.has(a.parcel_id) && a.von <= ende && (a.bis == null || a.bis >= anfang))
    .map((a) => ({ parcel_id: a.parcel_id as string, von: a.von, bis: a.bis }))
  const eingetragen = s.rows('weide_parzellen').filter((w) => w.jahr === jahr && inSaison.has(w.parcel_id))
  const zeigen = new Set([...z.flaeche.filter((id) => inSaison.has(id)), ...aufenthalte.map((a) => a.parcel_id), ...eingetragen.map((w) => w.parcel_id)])
  const schnitte = s
    .rows('usage_entries')
    .filter((u) => SCHNITT.has(u.usage_type) && zeigen.has(u.parcel_id) && u.entry_date >= anfang && u.entry_date <= ende)
    .map((u) => ({ parcel_id: u.parcel_id, datum: u.entry_date, menge: u.yield_amount != null ? Number(u.yield_amount) : null, einheit: u.yield_unit }))
  const rang = new Map(parzellen.map((p) => [p.id, p.sort_order]))
  return parzellenNutzung({
    jahr,
    parzellen: parzellen
      .filter((p) => zeigen.has(p.id))
      .sort((a, b) => (rang.get(a.id) ?? 0) - (rang.get(b.id) ?? 0) || a.name.localeCompare(b.name, 'de')),
    aufenthalte,
    schnitte,
    eingetragen: ohneEingetragen ? [] : eingetragen,
    heute,
  })
}

/** Eingetragene Angaben einer Parzelle speichern; alle Felder null → Zeile löschen (alles wieder aus dem Journal) */
export function weideParzelleSpeichern(
  s: Store,
  jahr: number,
  parcelId: string,
  teil: { weidebeginn: string | null; weideende: string | null; schnitte: SchnittEingetragen[] | null },
): string | null {
  const da = s.rows('weide_parzellen').find((w) => w.jahr === jahr && w.parcel_id === parcelId)
  const schnitte = teil.schnitte ? JSON.stringify([...teil.schnitte].sort((a, b) => (a.datum < b.datum ? -1 : 1))) : null
  // eingetragene Umtriebe (seit 0.41) halten die Zeile, auch wenn hier alles leer ist
  if (!teil.weidebeginn && !teil.weideende && schnitte == null && !da?.umtriebe) {
    if (da) s.softDelete('weide_parzellen', da.id)
    return null
  }
  const id = da?.id ?? crypto.randomUUID()
  s.put('weide_parzellen', { id, parcel_id: parcelId, jahr, weidebeginn: teil.weidebeginn || null, weideende: teil.weideende || null, schnitte })
  return id
}

/** Parzelle ohne Aufenthalte zur Übersicht nehmen (leere Angaben, damit sie erscheint) */
export function weideParzelleDazu(s: Store, jahr: number, parcelId: string): string {
  const da = s.rows('weide_parzellen').find((w) => w.jahr === jahr && w.parcel_id === parcelId)
  if (da) return da.id
  const id = crypto.randomUUID()
  s.put('weide_parzellen', { id, parcel_id: parcelId, jahr })
  return id
}

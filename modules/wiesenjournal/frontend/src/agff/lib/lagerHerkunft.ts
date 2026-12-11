// Rückverfolgung (seit 0.58): wo liegt ein Schnitt (eine Charge) heute? Eingelagert in welchem Ort und Behälter (Schicht), und was
// davon umgelagert oder zu Ballen gepresst wurde. Rein auf dem Store (testbar).

import type { Store } from '../db/store'
import type { LagerPlanElement, StockEntnahme, UmlagerBallen } from '../types'
import { elementSchichten } from './lagerPlan'
import { istUmlagerung } from './lagerUmlagern'

export interface ChargeUmlagerung {
  id: string
  datum: string
  /** Ballen oder kg, schon als Text («14 Rundballen», «2,1 t»); null ohne Angabe */
  menge: string | null
  gepresst: boolean
  /** Name des Zielorts; null = keinem Ort zugeordnet */
  ziel: string | null
}

export interface ChargeLagerung {
  ort_id: string
  ort: string
  /** Behälter und Schichtnummer von unten (1 = zuerst gefüllt), wenn der Plan die Charge in einem Behälter zeigt */
  behaelter: string | null
  schicht: number | null
  /** der Ort ist nur über eine Umlagerung ins Spiel gekommen (die Charge ist nicht dort «eingelagert») */
  nur_umlagerung: boolean
  umlagerungen: ChargeUmlagerung[]
}

const datumKurz = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`
const komma = (v: number, d = 1) => v.toFixed(d).replace('.', ',')

/** «14 Rundballen», «1 Quaderballen»; ohne Ballen «2,1 t» bzw. «850 kg» (Frischsubstanz) */
export function umlagerMenge(b: UmlagerBallen | null | undefined, kg: number | null): string | null {
  if (b && b.anzahl > 0) return `${b.anzahl} ${b.art === 'rund' ? 'Rundballen' : 'Quaderballen'}`
  if (kg != null && kg > 0) return kg >= 1000 ? `${komma(kg / 1000)} t` : `${Math.round(kg)} kg`
  return null
}

/** Wo die Charge heute liegt: je Lagerort eine Zeile. Leer, wenn der Schnitt nirgends eingelagert ist. */
export function chargeLagerung(s: Store, usageId: string): ChargeLagerung[] {
  const u = s.get('usage_entries', usageId)
  if (!u || u.deleted_at) return []
  const orte = new Map(s.rows('lagerorte').map((o) => [o.id, o]))
  const alle = s.rows('stock_entnahmen').filter((e) => istUmlagerung(e) && e.chargen?.includes(usageId))
  const zeile = (e: StockEntnahme): ChargeUmlagerung => ({
    id: e.id,
    datum: e.bis,
    menge: umlagerMenge(e.ballen, e.kg),
    gepresst: !!e.ballen && e.ballen.anzahl > 0,
    ziel: e.ziel_lagerort_id ? (orte.get(e.ziel_lagerort_id)?.name ?? null) : null,
  })
  const aus: ChargeLagerung[] = []
  const gesehen = new Set<string>()
  const eingelagert = (u.ernte?.lager ?? []).map((a) => a.ort)
  for (const id of [...new Set(eingelagert)]) {
    const o = orte.get(id)
    if (!o) continue
    gesehen.add(id)
    const el = (o.plan?.elemente ?? []).find((x) => elementSchichten(x).some((q) => q.schnitt === usageId))
    const nr = el ? elementSchichten(el).findIndex((q) => q.schnitt === usageId) + 1 : null
    aus.push({ ort_id: id, ort: o.name, behaelter: el ? (el.name ?? null) : null, schicht: nr, nur_umlagerung: false, umlagerungen: alle.filter((e) => e.lagerort_id === id).map(zeile) })
  }
  // Umlagerungen aus Orten, in denen die Charge nicht selbst eingelagert ist (z. B. weitergereicht): eigene Zeile je Quellort
  for (const e of alle) {
    if (!e.lagerort_id || gesehen.has(e.lagerort_id)) continue
    const o = orte.get(e.lagerort_id)
    if (!o) continue
    gesehen.add(e.lagerort_id)
    aus.push({ ort_id: o.id, ort: o.name, behaelter: null, schicht: null, nur_umlagerung: true, umlagerungen: alle.filter((x) => x.lagerort_id === o.id).map(zeile) })
  }
  return aus
}

/** Text einer Zeile: «Box 2 (Schicht 3) – davon 14 Rundballen gepresst am 12.01., Ballenlager Ost» */
export function chargeText(z: ChargeLagerung): string {
  const kopf = z.behaelter ? `${z.ort}, ${z.behaelter}${z.schicht ? ` (Schicht ${z.schicht})` : ''}` : z.ort
  const teile = z.umlagerungen
    .slice()
    .sort((a, b) => (a.datum < b.datum ? -1 : 1))
    .map((x) => `${x.menge ? `${x.menge} ` : ''}${x.gepresst ? 'gepresst' : 'umgelagert'} am ${datumKurz(x.datum)}${x.ziel ? `, ${x.ziel}` : ''}`)
  return teile.length ? `${kopf} – davon ${teile.join('; ')}` : kopf
}

const fmtDatum = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`

/**
 * Einzelheiten eines gepressten Ballens für Tooltip und Detail: Charge (Parzelle, Datum, TS, NEL) und «gepresst am … aus Box …».
 * null, wenn der Ballen nicht aus einer Umlagerung stammt.
 */
export function ballenDetail(s: Store, e: Pick<LagerPlanElement, 'aus_entnahme' | 'schnitt'>): string | null {
  if (!e.aus_entnahme) return null
  const x = s.get('stock_entnahmen', e.aus_entnahme)
  const u = e.schnitt ? s.get('usage_entries', e.schnitt) : null
  const teile: string[] = []
  if (u) {
    const p = s.get('parcels', u.parcel_id) ?? s.rows('parcels', true).find((q) => q.id === u.parcel_id)
    const w: string[] = []
    if (u.ernte?.ts_pct != null) w.push(`TS ${komma(u.ernte.ts_pct, 0)} %`)
    if (u.ernte?.nel_mj != null) w.push(`NEL ${komma(u.ernte.nel_mj, 2)} MJ`)
    teile.push(`Charge: Schnitt ${p?.name ?? ''} vom ${fmtDatum(u.entry_date)}${w.length ? ` (${w.join(', ')})` : ''}`.replace('Schnitt  vom', 'Schnitt vom'))
  }
  if (x) {
    const quelle = x.lagerort_id ? s.get('lagerorte', x.lagerort_id) : null
    const el = quelle?.plan?.elemente.find((q) => q.id === x.quelle_element)
    teile.push(`gepresst am ${fmtDatum(x.bis)}${quelle ? ` aus ${el?.name ? `${el.name} (${quelle.name})` : quelle.name}` : ''}`)
  }
  return teile.length ? teile.join(', ') : null
}

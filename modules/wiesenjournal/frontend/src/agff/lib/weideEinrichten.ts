// Weideleistung einrichten (Assistent, Konzept 4.1): Vorschläge und Speichern, ohne Oberfläche (testbar).

import type { Store } from '../db/store'
import { FUTTER_KATALOG } from './weideleistung-kennwerte'
import { postenLesen } from './weideleistung'
import type { Futtermittel, FutterGruppe, Parcel, RationPosten } from '../types'

/** Zahl aus einem Eingabefeld (Komma oder Punkt); leer oder ungültig → null */
export function zahl(t: string | number | null | undefined): number | null {
  if (t == null) return null
  const s = String(t).trim().replace(/['’\s]/g, '').replace(',', '.')
  if (!s) return null
  const v = Number(s)
  return Number.isFinite(v) ? v : null
}

/** Zahl für ein Eingabefeld (Komma) */
export const feld = (v: number | null | undefined) => (v == null ? '' : String(Math.round(v * 1000) / 1000).replace('.', ','))

const weideParzellen = (s: Store, herdenIds: string[], jahr: number) => {
  const ids = new Set(herdenIds)
  const out = new Set<string>()
  for (const a of s.rows('herden_aufenthalte')) {
    if (!ids.has(a.herde_id) || a.ort !== 'weide' || !a.parcel_id) continue
    const p = s.get('parcels', a.parcel_id)
    if (p?.season_year === jahr) out.add(p.id)
  }
  return out
}

/**
 * Vorschlag für die Weidefläche der Kühe: Parzellen der Saison, auf denen die Kuhherden in der Saison waren; sonst die
 * Parzellen mit gleichem Namen wie die Kuhweiden des Vorjahrs.
 */
export function flaecheVorschlagen(s: Store, jahr: number, herdenIds: string[]): string[] {
  const jetzt = weideParzellen(s, herdenIds, jahr)
  if (jetzt.size) return [...jetzt]
  const vorjahr = weideParzellen(s, herdenIds, jahr - 1)
  const namen = new Set([...vorjahr].map((id) => s.get('parcels', id)?.name).filter(Boolean))
  return s
    .rows('parcels')
    .filter((p) => p.season_year === jahr && namen.has(p.name))
    .map((p) => p.id)
}

/** Parzellen der Saison für die Auswahl: zuerst die vorgeschlagenen/gewählten, dann Futterflächen, dann der Rest. */
export function parzellenFuerAuswahl(s: Store, jahr: number, oben: string[]): Parcel[] {
  const o = new Set(oben)
  const rang = (p: Parcel) => (o.has(p.id) ? 0 : p.category === 'futter' ? 1 : 2)
  return s
    .rows('parcels')
    .filter((p) => p.season_year === jahr)
    .sort((a, b) => rang(a) - rang(b) || a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de'))
}

/** Futtermittel aus der Grundliste übernehmen (oder das schon übernommene wiederverwenden). */
export function futterAusKatalog(s: Store, key: string): string {
  const k = FUTTER_KATALOG.find((x) => x.key === key)
  if (!k) throw new Error(`Futtermittel ${key} fehlt in der Grundliste`)
  const da = s.rows('futtermittel').find((f) => f.name === k.name && f.quelle_ref === k.quelle_ref)
  if (da) return da.id
  const id = crypto.randomUUID()
  s.put('futtermittel', {
    id,
    name: k.name,
    gruppe: k.gruppe,
    ts_pct: k.ts_pct,
    nel_mj: k.nel_mj,
    rp_g: k.rp_g,
    apde_g: k.apde_g,
    quelle: k.quelle,
    quelle_ref: k.quelle_ref,
    notes: k.zuPruefen ? `zu prüfen: ${k.zuPruefen}` : null,
    sort_order: s.rows('futtermittel').length,
  })
  return id
}

export function futterNeu(s: Store, f: { name: string; gruppe: FutterGruppe; ts_pct: number | null; nel_mj: number | null; rp_g?: number | null; quelle?: Futtermittel['quelle'] }): string {
  const id = crypto.randomUUID()
  s.put('futtermittel', { id, rp_g: null, quelle: 'eigen', ...f, name: f.name.trim(), sort_order: s.rows('futtermittel').length })
  return id
}

export interface FutterwertUebergabe {
  name: string
  gruppe: FutterGruppe
  ts_pct: number | null
  nel_mj: number
  rp_g: number | null
  apde_g: number | null
  probe: string | null
}

const zahlIn = (v: string | null, min: number, max: number): number | null => {
  const n = zahl(v)
  return n != null && n >= min && n <= max ? n : null
}

/**
 * Werte aus der Adresse von agff-app-futterwert lesen (Etappe 9, Variante A: nur Futterwerte, keine Betriebsdaten).
 * Unplausibles fällt weg; ohne gültiges NEL null.
 */
export function futterwertLesen(q: URLSearchParams): FutterwertUebergabe | null {
  const nel = zahlIn(q.get('nel'), 3, 9.5)
  if (nel == null) return null
  const g = q.get('gruppe')
  const name = (q.get('name') ?? '').trim().slice(0, 80) || 'Futter aus der Futterwert-App'
  const probe = (q.get('probe') ?? '').trim().slice(0, 40) || null
  return {
    name,
    gruppe: g === 'saft' || g === 'kraft' ? g : 'grund',
    ts_pct: zahlIn(q.get('ts'), 5, 100),
    nel_mj: nel,
    rp_g: zahlIn(q.get('rp'), 0, 600),
    apde_g: zahlIn(q.get('apde'), 0, 300),
    probe,
  }
}

export const futterwertRef = (probe: string | null) => (probe ? `Probe ${probe} (agff-app-futterwert)` : 'agff-app-futterwert')

/** Futtermittel aus der Futterwert-App anlegen oder (gleicher Name und gleiche Probe) die Werte ersetzen. */
export function futterAusFutterwert(s: Store, f: FutterwertUebergabe): { id: string; ersetzt: boolean } {
  const ref = futterwertRef(f.probe)
  const da = s.rows('futtermittel').find((x) => x.quelle === 'futterwert' && x.name === f.name && x.quelle_ref === ref)
  const id = da?.id ?? crypto.randomUUID()
  s.put('futtermittel', {
    id,
    name: f.name,
    gruppe: f.gruppe,
    ts_pct: f.ts_pct,
    nel_mj: f.nel_mj,
    rp_g: f.rp_g,
    apde_g: f.apde_g,
    quelle: 'futterwert',
    quelle_ref: ref,
    notes: null,
    ...(da ? {} : { sort_order: s.rows('futtermittel').length }),
  })
  return { id, ersetzt: !!da }
}

/** NEL je kg TS aus dem Wert vom Etikett (MJ NEL je kg Futter, wie geliefert) */
export function nelAusEtikett(nelJeKgFutter: number, tsPct: number): number | null {
  return tsPct > 0 ? Math.round((nelJeKgFutter / (tsPct / 100)) * 100) / 100 : null
}

export function futtermittelListe(s: Store): Futtermittel[] {
  return s.rows('futtermittel').sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de'))
}

/**
 * Ration ab `giltAb` speichern (gemeinsam für alle Kuhherden). Gibt es schon eine Ration mit diesem Datum, wird sie
 * ersetzt; sonst kommt eine neue dazu (frühere bleiben für die vergangenen Wochen gültig).
 */
export function rationSpeichern(s: Store, giltAb: string, posten: RationPosten[]): string {
  const sauber = posten
    .filter((p) => p.futtermittel_id && p.kg_fs > 0)
    .map((p) => ({
      futtermittel_id: p.futtermittel_id,
      kg_fs: Math.round(p.kg_fs * 1000) / 1000,
      // eigener TS-Gehalt und Herkunft aus dem Ballenrechner nur, wenn gesetzt (ältere Rationen bleiben gleich)
      ...(p.ts_pct != null && p.ts_pct > 0 ? { ts_pct: p.ts_pct } : {}),
      ...(p.ballen ? { ballen: p.ballen } : {}),
    }))
  const da = s.rows('stallrationen').find((r) => r.herde_id == null && r.gilt_ab === giltAb)
  const id = da?.id ?? crypto.randomUUID()
  s.put('stallrationen', { id, gilt_ab: giltAb, herde_id: null, posten: JSON.stringify(sauber) })
  return id
}

/** Gleiche Ration (ohne Reihenfolge)? */
export function gleicheRation(a: RationPosten[], b: RationPosten[]): boolean {
  const k = (l: RationPosten[]) =>
    l
      .filter((p) => p.kg_fs > 0)
      .map((p) => `${p.futtermittel_id}:${Math.round(p.kg_fs * 1000)}:${p.ts_pct ?? ''}`)
      .sort()
      .join('|')
  return k(a) === k(b)
}

export { postenLesen }

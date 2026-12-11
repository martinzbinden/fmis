// Ballenrechner (seit 0.37): Wer Grundfutter in Ballen füttert, kennt eher «3 Rundballen je Woche» als «kg je Kuh und Tag».
// Der Rechner macht aus Ballen je Tag oder Woche, Tierzahl und Ballengewicht die kg Frischsubstanz je Tier und Tag; die
// Ration bleibt in kg. Richtwerte für das Gewicht in BALLEN_KATALOG (weideleistung-kennwerte.ts), eigene Ballenarten in der
// Tabelle `ballenarten`. Rein auf dem Store, ohne Oberfläche (testbar).

import type { Store } from '../db/store'
import { BALLEN_KATALOG, BALLEN_UNSICHERHEIT } from './weideleistung-kennwerte'
import { mjJeKgFs, saisonAuswerten, saisonLesen, kueheLautHerden } from './weideleistung'
import type { Ballenart, BallenHerkunft, Futtermittel, RationPosten } from '../types'

export const katalogArt = (key: string) => `katalog:${key}`

/** Ballenart zur Auswahl: Richtwert aus dem Katalog oder eigene */
export interface BallenWahl {
  art: string
  name: string
  groesse: string | null
  gewicht_kg: number
  /** TS-Bezug des Gewichts; null = so gewogen bzw. geschätzt, keine Umrechnung */
  ts_pct: number | null
  bestimmt: 'richtwert' | 'gewogen' | 'geschaetzt'
  quelle: string | null
  zuPruefen: string | null
}

export function ballenartenListe(s: Store): Ballenart[] {
  return s.rows('ballenarten').sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de'))
}

/** Alle Ballenarten zur Auswahl: zuerst die eigenen, dann die Richtwerte (zum Futter passende zuerst). */
export function ballenAuswahl(s: Store, tsFutter: number | null = null): BallenWahl[] {
  const eigene: BallenWahl[] = ballenartenListe(s)
    .filter((b) => b.gewicht_kg != null && b.gewicht_kg > 0)
    .map((b) => ({ art: b.id, name: b.name, groesse: null, gewicht_kg: b.gewicht_kg as number, ts_pct: b.ts_pct, bestimmt: b.bestimmt, quelle: null, zuPruefen: null }))
  const heu = tsFutter != null && tsFutter >= 70
  const katalog = [...BALLEN_KATALOG]
    .sort((a, b) => (tsFutter == null ? 0 : Number((b.fuer === 'heu') === heu) - Number((a.fuer === 'heu') === heu)))
    .map<BallenWahl>((k) => ({ art: katalogArt(k.key), name: k.name, groesse: k.groesse, gewicht_kg: k.gewicht_kg, ts_pct: k.ts_pct, bestimmt: 'richtwert', quelle: k.quelle, zuPruefen: k.zuPruefen }))
  return [...eigene, ...katalog]
}

/**
 * Gewicht je Ballen (kg Frischsubstanz) beim TS-Gehalt `ts`: Hat die Ballenart einen TS-Bezug, bleibt die Trockenmasse je
 * Ballen gleich (gleiches Volumen) und das Frischgewicht ändert mit dem Wasser. Ohne Bezug oder ohne TS gilt das Gewicht so.
 */
export function gewichtBeiTs(gewichtKg: number, tsBezug: number | null, ts: number | null): number {
  if (!(tsBezug != null && tsBezug > 0 && ts != null && ts > 0)) return gewichtKg
  return (gewichtKg * tsBezug) / ts
}

/** kg Frischsubstanz je Tier und Tag aus Ballen je Tag bzw. Woche für die ganze Gruppe; null bei fehlender Angabe */
export function kgJeTierUndTag(anzahl: number | null, je: 'tag' | 'woche', tiere: number | null, kgBallen: number | null): number | null {
  if (!(anzahl != null && anzahl > 0 && tiere != null && tiere > 0 && kgBallen != null && kgBallen > 0)) return null
  return (anzahl * kgBallen) / (je === 'woche' ? 7 : 1) / tiere
}

/**
 * Um wie viel ändert sich der Weideanteil (als Anteil, 0.03 = 3 Prozentpunkte), wenn das Ballengewicht um `anteil` (±10 %)
 * daneben liegt? Anteilsmethode: a = 1 − Stallenergie / Bedarf, darum Δa = anteil · kg · MJ/kg / Bedarf je Tier.
 * Ohne Begrenzung auf 0–100 % gerechnet.
 */
export function weideanteilAenderung(kgFsTag: number, mjJeKg: number | null, bedarfJeTier: number | null, anteil = BALLEN_UNSICHERHEIT): number | null {
  if (mjJeKg == null || !(bedarfJeTier != null && bedarfJeTier > 0) || !(kgFsTag > 0)) return null
  return (anteil * kgFsTag * mjJeKg) / bedarfJeTier
}

/** MJ NEL je kg Frischsubstanz eines Postens (eigener TS-Gehalt geht vor dem des Futtermittels) */
export function postenMjJeKg(p: Pick<RationPosten, 'ts_pct'>, f: Pick<Futtermittel, 'ts_pct' | 'nel_mj'> | null | undefined): number | null {
  if (!f) return null
  return mjJeKgFs({ ts_pct: p.ts_pct ?? f.ts_pct, nel_mj: f.nel_mj })
}

export interface BedarfJeTier {
  /** MJ NEL je Tier und Tag */
  mj: number
  /** aus der Woche bis … */
  bis: string
}

/** Bedarf je Tier der zuletzt abgeschlossenen Woche (bis und mit `bis`), für den Hinweis zur Unsicherheit */
export function bedarfJeTierLetzteWoche(s: Store, jahr: number, bis: string | null = null): BedarfJeTier | null {
  const l = saisonAuswerten(s, jahr).filter((z) => (!bis || z.woche.bis <= bis) && z.ergebnis.bedarf != null && (z.woche.kuehe ?? 0) > 0)
  const z = l[l.length - 1]
  return z ? { mj: (z.ergebnis.bedarf as number) / (z.woche.kuehe as number), bis: z.woche.bis } : null
}

/** Tierzahl als Vorschlag für den Rechner: aus den Herden der Weidegruppe, sonst aus der letzten Woche */
export function tiereVorschlag(s: Store, jahr: number): number | null {
  const z = saisonLesen(s, jahr)
  const herde = kueheLautHerden(s, z)
  if (herde) return herde
  const w = s
    .rows('weide_wochen')
    .filter((x) => x.bis.startsWith(`${jahr}-`) && (x.kuehe ?? 0) > 0)
    .sort((a, b) => (a.bis < b.bis ? -1 : 1))
  return w[w.length - 1]?.kuehe ?? null
}

/** Eigene Ballenart anlegen oder ändern */
export function ballenartSpeichern(s: Store, b: { id?: string; name: string; gewicht_kg: number; ts_pct: number | null; bestimmt: Ballenart['bestimmt'] }): string {
  const id = b.id ?? crypto.randomUUID()
  const sort = b.id ? undefined : Math.max(0, ...s.rows('ballenarten').map((x) => x.sort_order)) + 10
  s.put('ballenarten', { id, name: b.name.trim(), gewicht_kg: b.gewicht_kg, ts_pct: b.ts_pct, bestimmt: b.bestimmt, ...(sort != null ? { sort_order: sort } : {}) })
  return id
}

/** «3 Rundballen Silage je Woche für 20 Tiere, 600 kg je Ballen» */
export function ballenText(b: BallenHerkunft): string {
  const n = String(Math.round(b.anzahl * 100) / 100).replace('.', ',')
  return `${n} × ${b.name} je ${b.je === 'woche' ? 'Woche' : 'Tag'} für ${b.tiere} Tiere, ${Math.round(b.kg_ballen)} kg je Ballen`
}

// Aus fmis modules/wiesenjournal/frontend/src/lib/format.ts (59425bb), gekürzt.

// pglite liefert numeric-Spalten als string (Präzisionserhalt) — zentrale
// Konvertierungs- und Format-Helfer.

export function num(v: unknown): number | null {
  if (v === null || v === undefined) return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isNaN(n) ? null : n
}

export function fmtArea(v: unknown): string {
  const n = num(v)
  return n == null ? '–' : `${n.toFixed(2)} a`
}

export function fmtDate(v: string | null | undefined): string {
  if (!v) return '–'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return v
  return d.toLocaleDateString('de-CH')
}

/** Zeitraum kurz: «9.6.–16.6.2026»; ohne «bis» wie fmtDate */
export function fmtSpanne(von: string, bis?: string | null): string {
  if (!bis || bis === von) return fmtDate(von)
  return von.slice(0, 4) === bis.slice(0, 4) ? `${Number(von.slice(8, 10))}.${Number(von.slice(5, 7))}.–${fmtDate(bis)}` : `${fmtDate(von)}–${fmtDate(bis)}`
}

export function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '–'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return v
  return d.toLocaleString('de-CH', { dateStyle: 'medium', timeStyle: 'short' })
}

/** pglite liefert `date`-Spalten als JS-Date (UTC-Mitternacht) — für
 * Raster-Indizes/Vergleiche brauchen wir den reinen YYYY-MM-DD-String. */
export function isoDate(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  return String(v).slice(0, 10)
}

/** Heute in LOKALER Zeit (nicht UTC), als YYYY-MM-DD. */
export function todayIso(): string {
  return new Date().toLocaleDateString('sv')
}

// Rechnet bewusst in UTC (T00:00:00Z), nicht in der lokalen Zeitzone: mit
// lokaler Zeit (new Date(iso+'T00:00:00'), setDate/getDate) kippt
// toISOString() in Zeitzonen östlich von UTC (z.B. Europe/Zurich, UTC+1/+2)
// die lokale Mitternacht auf den Vortag zurück — addDaysIso('2026-03-01', 1)
// lieferte dann wieder '2026-03-01' statt '2026-03-02' und blieb bei
// wiederholtem Aufruf (siehe isoDateRange) für immer auf demselben Datum
// stehen (am 2026-09-29 so gefunden: DayEntryEditorClassic hing endlos beim
// Laden). UTC-Arithmetik durchgehend vermeidet das.
export function addDaysIso(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Alle Tage von `from` bis `to` (inklusive), aufsteigend. Hartes Limit statt
 * einer Endlosschleife bei vertauschten Daten — lieber ein lauter Fehler als
 * eine hängende Seite. */
/** Tage von `von` bis `bis` (ISO-Daten; negativ, wenn `bis` früher ist) */
export function daysBetween(von: string, bis: string): number {
  return Math.round((Date.parse(bis + 'T00:00:00Z') - Date.parse(von + 'T00:00:00Z')) / 86400000)
}

export function isoDateRange(from: string, to: string): string[] {
  const out: string[] = []
  let guard = 0
  for (let d = from; d <= to; d = addDaysIso(d, 1)) {
    out.push(d)
    if (++guard > 2000) throw new Error(`isoDateRange: zu viele Tage (from=${from}, to=${to}) — vertauscht?`)
  }
  return out
}

export const USAGE_TYPE_LABEL: Record<string, string> = {
  weide: 'Weide',
  eingrasen: 'Eingrasen',
  silage: 'Silage',
  duerrfutter_bel: 'Dürrfutter belüftet',
  duerrfutter_unbel: 'Dürrfutter unbelüftet',
  weide_putzen: 'Weide putzen',
  blacken_stechen: 'Blacken stechen',
  blacken_einzelstock: 'Blacken Einzelstockbehandlung',
  blacken_flaeche: 'Blacken Flächenbehandlung',
  uebersaat: 'Übersaat',
  aufwuchshoehe: 'Grasaufwuchshöhe',
  pflug: 'Pflug',
  saat: 'Saat',
  striegeln: 'Striegeln',
  saeuberungsschnitt: 'Säuberungsschnitt',
  sonstig: 'Sonstiges',
}

// Legenden-Buchstaben wie im Papier-/Excel-Journal (Titelseite der Excel).
export const USAGE_TYPE_LETTER: Record<string, string> = {
  eingrasen: 'E',
  silage: 'S',
  duerrfutter_bel: 'Db',
  duerrfutter_unbel: 'Du',
  weide_putzen: 'P',
  blacken_stechen: 'B',
  blacken_einzelstock: 'BE',
  blacken_flaeche: 'BF',
  uebersaat: 'Ü',
  aufwuchshoehe: 'H',
  pflug: 'Pf',
  saat: 'Sa',
  striegeln: 'St',
  saeuberungsschnitt: 'Ss',
  sonstig: '…',
}

/** Messart der Grasaufwuchshöhe (Weideleistung) */
export const MESSARTEN = ['herbometer', 'zollstock', 'schaetzung'] as const
export const MESSART_LABEL: Record<string, string> = { herbometer: 'Herbometer (Deckel)', zollstock: 'Zollstock / Massstab', schaetzung: 'geschätzt' }

export const ANIMAL_CATEGORIES = ['kuehe', 'rinder', 'kaelber', 'galtkuehe', 'schafe', 'legehennen'] as const
export const ANIMAL_CATEGORY_LETTER: Record<string, string> = {
  kuehe: 'X',
  rinder: 'Y',
  kaelber: 'Z',
  galtkuehe: 'G',
  schafe: 'W',
  legehennen: 'V',
}
export const ANIMAL_CATEGORY_LABEL: Record<string, string> = {
  kuehe: 'Kühe',
  rinder: 'Rinder',
  kaelber: 'Kälber',
  galtkuehe: 'Galtkühe',
  schafe: 'Schafe',
  legehennen: 'Legehennen',
}

export const YIELD_UNIT_LABEL: Record<string, string> = {
  rb: 'Rundballen',
  fu: 'Fuder',
  st: 'Stück',
  kg: 'kg',
  dt_ts: 'dt TS',
}

/** Kurzform eines Nutzungseintrags fürs Raster: Weide = Tierart-Buchstabe
 * (klein bei reiner Tagweide), sonst Legenden-Kürzel; 'sonstig' = Anfang
 * des Freitexts. */
export function usageLegend(e: {
  usage_type: string
  animal_category: string | null
  day_only: boolean
  label: string | null
}): string {
  if (e.usage_type === 'weide') {
    const letter = ANIMAL_CATEGORY_LETTER[e.animal_category ?? ''] ?? 'X'
    return e.day_only ? letter.toLowerCase() : letter
  }
  if (e.usage_type === 'sonstig') return (e.label ?? '…').slice(0, 3)
  return USAGE_TYPE_LETTER[e.usage_type] ?? '?'
}

/** Lesbare Beschreibung eines Nutzungseintrags (Journal-Liste, Tooltips). */
export function usageDescription(e: {
  usage_type: string
  animal_category: string | null
  day_only: boolean
  animal_count: number | null
  label: string | null
  value_num: number | null
  yield_amount: number | null
  yield_unit: string | null
}): string {
  const parts: string[] = []
  if (e.usage_type === 'weide') {
    parts.push(e.day_only ? 'Tagweide' : 'Weide')
    if (e.animal_category) parts.push(ANIMAL_CATEGORY_LABEL[e.animal_category])
    if (e.animal_count) parts.push(`${e.animal_count} Tiere`)
  } else {
    parts.push(USAGE_TYPE_LABEL[e.usage_type] ?? e.usage_type)
    if (e.label) parts.push(e.label)
    if (e.value_num != null) {
      parts.push(e.usage_type === 'aufwuchshoehe' ? `${e.value_num} cm` : `${e.value_num} kg/ha`)
    }
    if (e.yield_amount != null) parts.push(`${e.yield_amount} ${YIELD_UNIT_LABEL[e.yield_unit ?? ''] ?? ''}`.trim())
  }
  return parts.join(' · ')
}

// Farbfamilie je Nutzungsart (Raster, Karte).
export type UsageColorFamily = 'weide' | 'eingrasen' | 'silage' | 'duerr' | 'pflege' | 'sonstig'

export const USAGE_COLOR_FAMILY: Record<string, UsageColorFamily> = {
  weide: 'weide',
  eingrasen: 'eingrasen',
  silage: 'silage',
  duerrfutter_bel: 'duerr',
  duerrfutter_unbel: 'duerr',
  weide_putzen: 'pflege',
  blacken_stechen: 'pflege',
  blacken_einzelstock: 'pflege',
  blacken_flaeche: 'pflege',
  uebersaat: 'pflege',
  aufwuchshoehe: 'pflege',
  pflug: 'pflege',
  saat: 'pflege',
  striegeln: 'pflege',
  saeuberungsschnitt: 'pflege',
  sonstig: 'sonstig',
}

// Dunkel genug für 4.5 : 1 auf Weiss und auf der gelben Heute-Spalte (Befund R2)
export const USAGE_COLOR: Record<UsageColorFamily, string> = {
  weide: '#15803d',
  eingrasen: '#0f766e',
  silage: '#b45309',
  duerr: '#854d0e',
  pflege: '#6d28d9',
  sonstig: '#4b5563',
}

export const USAGE_COLOR_LABEL: Record<UsageColorFamily, string> = {
  weide: 'Weide',
  eingrasen: 'Eingrasen',
  silage: 'Silage',
  duerr: 'Dürrfutter',
  pflege: 'Pflege',
  sonstig: 'Sonstiges',
}

export const PARCEL_CATEGORY_LABEL: Record<string, string> = {
  futter: 'Futterfläche',
  acker: 'Ackerkultur',
  andere: 'Andere',
}
export const PARCEL_CATEGORY_COLOR: Record<string, string> = {
  futter: '#16a34a',
  acker: '#b45309',
  andere: '#6b7280',
}
export const PARCEL_SOURCE_LABEL: Record<string, string> = {
  gelan: 'GELAN',
  manual: 'manuell',
}

// Wortweise Abkürzung statt reinem Mitten-Abschneiden (CSS truncate) — für
// die schmale Kultur-Zeile auf Smartphones.
// Wortliste statt vollständigem Namens-Katalog: deckt die im GELAN-
// Kulturartenkatalog üblichen Bausteine ab und bleibt auch bei bisher
// unbekannten Kulturnamen lesbar (statt eine unvollständige Tabelle zu
// pflegen, die bei neuen Namen einfach nichts abkürzt).
const KULTUR_WORD_ABBR: [RegExp, string][] = [
  [/\(ohne weiden\)/gi, '(o.Wd)'],
  [/\(heimweiden, übrige weiden ohne sömmerungsweiden\)/gi, '(Heimweiden)'],
  [/\bwenig intensiv\b/gi, 'wenig int.'],
  [/\bextensiv\b/gi, 'ext.'],
  [/\bintensiv\b/gi, 'int.'],
  [/\bgenutzte[n]?\b/gi, ''],
  [/\bübrige[n]?\b/gi, 'üb.'],
  [/\bdauerwiesen\b/gi, 'Dauerw.'],
  [/\bdauergrünfläche\b/gi, 'DauerGrünfl.'],
  [/\bkunstwiesen\b/gi, 'Kunstw.'],
  [/\bmit beitrag\b/gi, '(mB)'],
  [/\bohne beitrag\b/gi, '(oB)'],
  [/\bohne weiden\b/gi, '(o.Wd)'],
]

export function abbreviateKultur(name: string): string {
  let s = name
  for (const [re, repl] of KULTUR_WORD_ABBR) s = s.replace(re, repl)
  return s.replace(/\s+/g, ' ').trim()
}

export const INTENSITAET_LABEL: Record<string, string> = {
  i: 'intensiv',
  wi: 'wenig intensiv',
  e: 'extensiv',
  mi: 'mittel-intensiv',
}

export const WEED_TYPE_LABEL: Record<string, string> = {
  blacken: 'Blacken',
  disteln: 'Disteln',
  andere: 'Andere',
}

export const WEED_TYPE_COLOR: Record<string, string> = {
  blacken: '#16a34a',
  disteln: '#ca8a04',
  andere: '#6b7280',
}

export const WEED_SEVERITY_LABEL: Record<string, string> = {
  einzeln: 'Einzeln',
  nest: 'Nest',
  flaechig: 'Flächig',
}

export const UNIT_LABEL: Record<string, string> = { m3: 'm³', t: 't', kg: 'kg' }

/** Zahl mit höchstens `digits` Nachkommastellen, Schweizer Tausender. */
export function fmtNum(v: unknown, digits = 1): string {
  const n = num(v)
  if (n == null) return '–'
  return n.toLocaleString('de-CH', { maximumFractionDigits: digits })
}

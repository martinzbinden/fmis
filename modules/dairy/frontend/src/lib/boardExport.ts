// Export der Tiere einer Dashboard-Spalte (pages/Board.tsx, Menü ⋮ im Spaltenkopf): TVD-Nummern als CSV, alle Daten
// als CSV oder als formatiertes PDF (A4, auf Wunsch mit Notizspalte zum Ausfüllen im Stall). Die Werte entsprechen
// der Karte (components/BoardCardView.tsx, CardProps), als schlichter Text ohne Symbole. Reine Logik; das PDF zeichnet
// buildBoardPdf mit pdf-lib, ohne DOM.

import { choiceValue, SEX_LABEL, weanedOfLastLitter, type BoardCard } from './board'
import type { CardFieldKey } from './cardFields'
import { preselectionLabel, type Preselection } from './lambRecommendation'
import { CATTLE_BANDS, type MeatValue } from './meatValue'
import type { MilkFeed, MilkSample } from './milkFeed'
import type { Lamb } from './lambs'
import { gainSinceText, type DueInfo } from './cardInfo'
import { METHOD_LABEL } from './carcassValue'
import { buildCurve, lastSegment } from './lambCurve'

/** Was die Karte aus Nebentabellen bekommt (gleiche Quellen wie in Board.tsx) */
export interface CardExtras {
  meat?: MeatValue | null
  milkFeed?: MilkFeed | null
  lastMilk?: MilkSample | null
  lambValue?: { francs: number; pct: number } | null
  /** Jungtier mit Wägungen (Feld «growth») */
  lamb?: Lamb | null
  /** erwartete Geburt (Feld «due», lib/cardInfo.ts dueInfo) */
  due?: DueInfo | null
}

export interface ExportTable {
  head: string[]
  /** Spalten mit Zahlen: im PDF rechtsbündig */
  numeric: boolean[]
  /** Spalten fett (Laufnummer) */
  bold: boolean[]
  rows: string[][]
}

// ---------- Werte als Text ----------

/** Zahl mit Punkt, ohne Tausendertrennung; `d` Nachkommastellen, ohne `d` gerundet; fehlend = leer */
export function numText(v: number | null | undefined, d?: number): string {
  if (v == null || !Number.isFinite(v)) return ''
  const s = d == null ? String(Math.round(v)) : v.toFixed(d)
  // «-0» bzw. «-0.0» nach dem Runden
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s
}

/** ISO-Datum als TT.MM.JJJJ (wie fmtDate, aber immer zweistellig); fehlend = leer */
export function dateText(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso ?? ''
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
}

interface Col {
  label: string
  numeric?: boolean
  bold?: boolean
  get: (c: BoardCard, x: CardExtras) => string
}

const BASE: Col[] = [
  { label: 'Laufnummer', bold: true, get: (c) => c.laufNr ?? '' },
  { label: 'TVD-Nr.', get: (c) => c.earTag ?? '' },
  { label: 'Name', get: (c) => c.name ?? '' },
  { label: 'Geschlecht', get: (c) => (c.sex ? (SEX_LABEL[c.sex] ?? c.sex) : '') },
  { label: 'Geburtsdatum', get: (c) => dateText(c.birthDate) },
]

/** Zucht-Mehrwert zeigt die Karte nur für weibliche Jungtiere unter 12 Monaten */
const lambValueShown = (c: BoardCard) => c.ageMonths != null && c.ageMonths < 12 && c.sex !== 'm'
/** Letzte Wägung nur aus der laufenden Laktation (wie die Karte) */
const currentMilk = (c: BoardCard, x: CardExtras) => {
  const start = c.lactationStart ?? c.lastBirth
  return x.lastMilk && (!start || x.lastMilk.date >= start) ? x.lastMilk : null
}
const meatKind = (m: MeatValue) => (m.basis && CATTLE_BANDS.has(m.band) ? `${m.basis.classLabel}${m.basis.classAssumed ? '?' : ''}` : m.kind)

const lastWeight = (x: CardExtras) => x.lamb?.weights.at(-1) ?? null
const lambGain = (x: CardExtras) => (x.lamb ? (x.lamb.gainPerDay ?? x.lamb.gainEstimated?.gain ?? null) : null)
const lastSegmentGain = (x: CardExtras) => {
  if (!x.lamb) return null
  const c = buildCurve(x.lamb)
  return c.segments.length >= 2 ? lastSegment(c) : null
}

type ExportField = Exclude<CardFieldKey, 'spark' | 'milkCurve'>

/** Spalten je Karten-Eigenschaft; die Minigrafiken (spark, milkCurve) bekommen keine */
const FIELD_COLUMNS: Record<ExportField, Col[]> = {
  weight: [
    { label: 'Letztes Gewicht Datum', get: (c) => dateText(c.weight?.latest.date) },
    { label: 'Letztes Gewicht kg', numeric: true, get: (c) => numText(c.weight?.latest.kg, 1) },
    { label: 'Gewicht Methode', get: (c) => (c.weight ? METHOD_LABEL[c.weight.latest.method] : '') },
    { label: 'Gewicht Zunahme g/Tag', numeric: true, get: (c) => numText(c.weight?.gain?.gain) },
    // ganzes Datum: der Export wird auch später noch gelesen
    { label: 'Zunahme Grundlage', get: (c) => { const g = c.weight?.gain; return g ? (g.basis === 'geschaetzt' ? 'seit Geburt (Geburtsgewicht geschätzt)' : gainSinceText(g, '')) : '' } },
  ],
  growth: [
    { label: 'Gewicht Datum', get: (_c, x) => dateText(lastWeight(x)?.date) },
    { label: 'Gewicht kg', numeric: true, get: (_c, x) => numText(lastWeight(x)?.kg, 1) },
    { label: 'Zunahme g/Tag', numeric: true, get: (_c, x) => numText(lambGain(x)) },
    { label: 'Zunahme geschätzt', get: (_c, x) => (x.lamb && x.lamb.gainPerDay == null && x.lamb.gainEstimated ? 'ja' : '') },
    { label: 'Zunahme letzter Abschnitt g/Tag', numeric: true, get: (_c, x) => numText(lastSegmentGain(x)?.gain) },
  ],
  due: [
    { label: 'Geburt erwartet', get: (_c, x) => dateText(x.due?.date) },
    { label: 'Geburt in Tagen', numeric: true, get: (_c, x) => numText(x.due?.days) },
    { label: 'Geburt Grundlage', get: (c, x) => (x.due?.date ? (c.pregnancy?.result === 'ja' ? 'trächtig untersucht' : 'belegt') : '') },
  ],
  contents: [
    { label: 'Prüfung Datum', get: (c) => dateText(c.lastLabTest?.date) },
    { label: 'Fett %', numeric: true, get: (c) => numText(c.lastLabTest?.fat, 2) },
    { label: 'Eiweiss %', numeric: true, get: (c) => numText(c.lastLabTest?.protein, 2) },
    { label: 'Laktose %', numeric: true, get: (c) => numText(c.lastLabTest?.lactose, 2) },
    { label: 'Harnstoff mg/dl', numeric: true, get: (c) => numText(c.lastLabTest?.urea) },
    { label: 'Zellzahl Prüfung (Tsd./ml)', numeric: true, get: (c) => numText(c.lastLabTest?.scc) },
  ],
  weaned: [
    { label: 'Abgesetzt letzter Wurf', numeric: true, get: (c) => (c.litterAlive == null ? '' : String(weanedOfLastLitter(c))) },
    { label: 'Lebend geboren letzter Wurf', numeric: true, get: (c) => numText(c.litterAlive) },
    { label: 'Verendet letzter Wurf', numeric: true, get: (c) => (c.litterAlive == null ? '' : numText(c.litterDead ?? 0)) },
  ],
  milk: [
    { label: 'Milch Index', numeric: true, get: (c) => numText(c.idxPerformance) },
    { label: 'Milch % Gleichaltrige', numeric: true, get: (c) => numText(c.performanceRel == null ? null : c.performanceRel * 100) },
    { label: 'Milch Tendenz', get: (c) => c.trend ?? '' },
  ],
  scc: [
    { label: 'Zellzahl Ø 12 Mt. (Zellen/ml)', numeric: true, get: (c) => numText(c.scc12m == null ? null : c.scc12m * 1000) },
    { label: 'Zellzahl Index', numeric: true, get: (c) => numText(c.idxScc) },
    { label: 'Zellzahl % Gleichaltrige', numeric: true, get: (c) => numText(c.sccRelPeers) },
  ],
  ltl: [{ label: 'Lebenstagleistung kg', numeric: true, get: (c) => numText(c.ltlMilk, 2) }],
  zw: [
    { label: 'Zuchtwert', numeric: true, get: (c) => numText(c.breedingValue ?? c.breedingEstimate?.value ?? null) },
    { label: 'Zuchtwert Herkunft', get: (c) => (c.breedingValue == null && c.breedingEstimate ? 'Schätzung' : '') },
  ],
  lambValue: [
    { label: 'Zucht-Mehrwert Fr.', numeric: true, get: (c, x) => (lambValueShown(c) && x.lambValue ? numText(x.lambValue.francs) : '') },
    { label: 'Zucht-Mehrwert Milch %', numeric: true, get: (c, x) => (lambValueShown(c) && x.lambValue ? numText(x.lambValue.pct) : '') },
  ],
  litter: [
    { label: 'Wurf letzter', numeric: true, get: (c) => numText(c.lastLitterSize) },
    { label: 'Wurf Ø', numeric: true, get: (c) => (c.lastLitterSize == null ? '' : numText(c.litterMean, 1)) },
  ],
  lambing: [
    { label: 'Ablammung Datum', get: (c) => dateText(c.lastBirth) },
    { label: 'Ablammung Tage', numeric: true, get: (c) => (c.lastBirth ? numText(c.daysSinceBirth) : '') },
  ],
  service: [
    { label: 'Belegung Datum', get: (c) => dateText(c.lastService?.date) },
    { label: 'Belegung bis', get: (c) => (c.lastService?.to && c.lastService.to !== c.lastService.date ? dateText(c.lastService.to) : '') },
    { label: 'Belegung Art', get: (c) => (c.lastService?.kind === 'kb' ? 'KB' : c.lastService?.kind === 'natursprung' ? 'Natursprung' : '') },
    { label: 'Belegung Vater', get: (c) => c.lastService?.sire ?? '' },
    { label: 'Belegung Tage', numeric: true, get: (c) => numText(c.lastService?.daysAgo) },
    { label: 'Belegungen seit Geburt', numeric: true, get: (c) => (c.lastService ? String(c.servicesSinceBirth ?? 0) : '') },
  ],
  weighings: [
    { label: 'Letzte Wägung Datum', get: (c, x) => dateText(currentMilk(c, x)?.date) },
    { label: 'Letzte Wägung kg', numeric: true, get: (c, x) => numText(currentMilk(c, x)?.kg, 1) },
    { label: 'Letzte Wägung je', get: (c, x) => { const m = currentMilk(c, x); return m ? (m.perMilking ? 'Melkung' : 'Tag') : '' } },
    { label: 'Zellzahl letzte Prüfung (Tsd./ml)', numeric: true, get: (c) => numText(c.lastScc?.value) },
    { label: 'Prüfungen Laktation', numeric: true, get: (c) => ((c.lactationStart ?? c.lastBirth) || c.weighings > 0 ? String(c.weighings) : '') },
  ],
  interval: [{ label: 'Zwischenablammzeit Tage', numeric: true, get: (c) => numText(c.intervalDays) }],
  lambMilk: [
    { label: 'Milch Lämmer kg/Tag', numeric: true, get: (c) => (c.lambMilk && c.lambMilk.lambs > 0 ? numText(c.lambMilk.perDay, 1) : '') },
    { label: 'Milch Lämmer kg total', numeric: true, get: (c) => (c.lambMilk && c.lambMilk.lambs > 0 ? numText(c.lambMilk.totalKg) : '') },
    { label: 'Lämmer ohne Wägung', numeric: true, get: (c) => (c.lambMilk ? String(c.lambMilk.missing) : '') },
  ],
  meat: [
    { label: 'Fleischwert Fr.', numeric: true, get: (_c, x) => numText(x.meat?.net) },
    { label: 'Fleischwert Klasse', get: (_c, x) => (x.meat ? meatKind(x.meat) : '') },
    { label: 'Fleischwert kg SG', numeric: true, get: (_c, x) => (x.meat ? String(Math.round(x.meat.kg * 10) / 10) : '') },
    { label: 'Fleischwert Preisgrenze', get: (_c, x) => x.meat?.boundary?.text ?? '' },
  ],
  dailyMilk: [
    { label: 'Tagesmilch gemolken kg', numeric: true, get: (_c, x) => numText(x.milkFeed?.dailyKg, 1) },
    { label: 'Tagesmilch Lämmer kg', numeric: true, get: (_c, x) => (x.milkFeed?.dailyKg != null ? numText(x.milkFeed.lambKg, 1) : '') },
    { label: 'Tagesmilch korrigiert kg', numeric: true, get: (_c, x) => (x.milkFeed?.dailyKg != null ? numText(x.milkFeed.correctedKg ?? x.milkFeed.dailyKg, 1) : '') },
  ],
  milkFeed: [
    { label: 'Milch - Futter Fr.', numeric: true, get: (_c, x) => numText(x.milkFeed?.balance) },
    { label: 'Milchgeld Fr.', numeric: true, get: (_c, x) => (x.milkFeed?.balance != null ? numText(x.milkFeed.milkValue) : '') },
    { label: 'Futter Fr.', numeric: true, get: (_c, x) => (x.milkFeed?.balance != null ? numText(x.milkFeed.feedCost) : '') },
  ],
  choice: [{ label: 'Zuchtauswahl', get: (c) => { const v = choiceValue(c); return v ? (preselectionLabel(v as Preselection) ?? 'offen') : '' } }],
}

/** Reihenfolge wie auf der Karte: Abgesetzte im Kopf, dann die Zeilen von CardProps, Zuchtauswahl darunter */
const FIELD_ORDER: ExportField[] = ['weaned', 'weight', 'growth', 'due', 'weighings', 'contents', 'milk', 'scc', 'ltl', 'zw', 'lambValue', 'litter', 'lambing', 'service', 'interval', 'lambMilk', 'meat', 'dailyMilk', 'milkFeed', 'choice']

/** Tabelle (Kopf und Zeilen) aus den Karten einer Spalte, in ihrer Reihenfolge, mit den gewählten Eigenschaften. */
export function buildExportTable(cards: BoardCard[], fields: readonly CardFieldKey[], extras: (c: BoardCard) => CardExtras): ExportTable {
  // der letzte Wurf steht auf jeder Karte (Lamm-Symbole): seine Spalten kommen immer mit
  const cols = [...BASE, ...FIELD_ORDER.filter((k) => k === 'weaned' || fields.includes(k)).flatMap((k) => FIELD_COLUMNS[k])]
  return {
    head: cols.map((c) => c.label),
    numeric: cols.map((c) => !!c.numeric),
    bold: cols.map((c) => !!c.bold),
    rows: cards.map((card) => {
      const x = extras(card)
      return cols.map((c) => c.get(card, x))
    }),
  }
}

/** Ohrmarken wie gespeichert, ohne Tiere ohne Ohrmarke */
export function tvdList(cards: Pick<BoardCard, 'earTag'>[]): string[] {
  return cards.map((c) => (c.earTag ?? '').trim()).filter((t) => t !== '')
}

// ---------- CSV ----------

const csvCell = (v: string) => (/[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
const BOM = '﻿'

/** CSV wie die übrigen Exporte: Semikolon, UTF-8 mit BOM, CRLF */
export function tableCsv(t: ExportTable): string {
  return BOM + [t.head, ...t.rows].map((r) => r.map(csvCell).join(';')).join('\r\n')
}

/** Nur TVD-Nummern, eine je Zeile, ohne Kopfzeile */
export function tvdCsv(tags: string[]): string {
  return BOM + tags.map(csvCell).join('\r\n')
}

// ---------- Dateinamen ----------

export function slug(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    // übrige Akzente (é, è, à) ohne Zeichen statt «-»
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return s || 'ohne-name'
}

export type ExportKind = 'tvd' | 'csv' | 'pdf' | 'notizen' | 'milchwaeger'
const SUFFIX: Record<ExportKind, string> = { tvd: '-tvd.csv', csv: '.csv', pdf: '.pdf', notizen: '-notizen.pdf', milchwaeger: '-milchwaeger.pdf' }

/** z.B. gruppe-melkende-2026-12-09-tvd.csv */
export function exportFileName(kind: 'gruppe' | 'merkliste', name: string, dateIso: string, what: ExportKind): string {
  return `${kind}-${slug(name)}-${dateIso.slice(0, 10)}${SUFFIX[what]}`
}

// ---------- WinAnsi (Standardschrift Helvetica) ----------

/** Zeichen, die pdf-lib mit Helvetica schreiben kann, ausser ASCII und Latin-1 (Windows-1252) */
const CP1252_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ')
const REPLACE: Record<string, string> = {
  '−': '-',
  '‐': '-',
  '‑': '-',
  '≈': '~',
  '→': '->',
  '←': '<-',
  '↗': '+',
  '↘': '-',
  '★': '*',
  '☆': '*',
  '✓': 'x',
  '✔': 'x',
  '✕': 'x',
  '✗': 'x',
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
  '♀': 'w',
  '♂': 'm',
  '⏳': '',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  '​': '',
  '\t': ' ',
  '\r': ' ',
  '\n': ' ',
}

const winAnsiOk = (ch: string) => {
  const cp = ch.codePointAt(0) ?? 0
  return (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || CP1252_EXTRA.has(ch)
}

/** Text für die Standardschrift: bekannte Zeichen ersetzen, Akzente ausserhalb Latin-1 ablegen, übrige weglassen */
export function winAnsi(text: string): string {
  let out = ''
  for (const ch of text.normalize('NFC')) {
    if (winAnsiOk(ch)) out += ch
    else if (ch in REPLACE) out += REPLACE[ch]
    else {
      const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '')
      if (base && base !== ch && [...base].every(winAnsiOk)) out += base
    }
  }
  return out.replace(/ {2,}/g, ' ')
}

// ---------- PDF: Aufteilung ----------

export type Measure = (text: string, size: number, bold: boolean) => number

const MM = 72 / 25.4
export const A4 = { w: 595.28, h: 841.89 }
export const MARGIN = 10 * MM
const PAD_X = 3
const PAD_Y = 3
const FOOTER = 18
/** je Zeile der Legende über dem Fuss (BoardPdfInput.legend) */
const LEGEND_LINE = 9.5
const SIZES = [8, 7.5, 7, 6.5]
export const MIN_SIZE = 6.5
export const NOTES_MIN = 50 * MM
const NOTES_ROW = 10 * MM
/** schmalste Spalte beim Kürzen */
const MIN_COL = 18

export interface PdfLayout {
  landscape: boolean
  width: number
  height: number
  fontSize: number
  /** Breite je Datenspalte (ohne Notizspalte) */
  colWidths: number[]
  /** Breite der Notizspalte, 0 ohne */
  notesWidth: number
  rowHeight: number
  /** Kopfzeile je Spalte, umbrochen */
  headLines: string[][]
  headHeight: number
  /** lange Zellen werden mit «…» gekürzt */
  truncated: boolean
}

/** Text in Zeilen der Breite `max` umbrechen: an Leerzeichen, zu lange Wörter mitten im Wort; höchstens `maxLines`,
 * die letzte dann mit «…» */
export function wrapWords(text: string, max: number, size: number, bold: boolean, measure: Measure, maxLines = 4): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word
    if (measure(next, size, bold) <= max) {
      line = next
      continue
    }
    if (line) lines.push(line)
    line = ''
    for (const ch of word) {
      if (line && measure(line + ch, size, bold) > max) {
        lines.push(line)
        line = ''
      }
      line += ch
    }
  }
  if (line) lines.push(line)
  if (lines.length > maxLines) return [...lines.slice(0, maxLines - 1), fitText(lines.slice(maxLines - 1).join(' '), max, size, bold, measure)]
  return lines.length ? lines : ['']
}

/** Text auf die Breite `max` kürzen, mit «…» am Ende */
export function fitText(text: string, max: number, size: number, bold: boolean, measure: Measure): string {
  if (measure(text, size, bold) <= max) return text
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (measure(`${text.slice(0, mid)}…`, size, bold) <= max) lo = mid
    else hi = mid - 1
  }
  return lo === 0 ? '…' : `${text.slice(0, lo).trimEnd()}…`
}

/** Breite je Spalte für den längsten Inhalt */
function cellWidths(t: ExportTable, size: number, measure: Measure): number[] {
  return t.head.map((_h, i) => Math.ceil(Math.max(MIN_COL - 2 * PAD_X, t.rows.reduce((m, r) => Math.max(m, measure(r[i] ?? '', size, t.bold[i])), 0)) + 2 * PAD_X))
}

/** Breite je Spalte für den Kopf: längstes Wort, und der Kopf soll in etwa drei Zeilen passen */
function headWidths(t: ExportTable, size: number, measure: Measure): number[] {
  return t.head.map((h) => Math.ceil(Math.max(...h.split(/\s+/).filter(Boolean).map((w) => measure(w, size, true)), measure(h, size, true) / 3) + 2 * PAD_X))
}

/** Natürliche Breite: Inhalt und Kopf ganz */
function naturalWidths(t: ExportTable, size: number, measure: Measure): number[] {
  const head = headWidths(t, size, measure)
  return cellWidths(t, size, measure).map((c, i) => Math.max(c, head[i]))
}

/** Von den Breiten `min` so weit Richtung `full` wachsen, wie `avail` reicht (die schmalsten Köpfe zuerst ganz) */
function growWidths(min: number[], full: number[], avail: number): number[] {
  const at = (level: number) => min.map((m, i) => Math.max(m, Math.min(full[i], level)))
  const sum = (w: number[]) => w.reduce((a, b) => a + b, 0)
  let lo = 0
  let hi = Math.max(...full)
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2
    if (sum(at(mid)) <= avail) lo = mid
    else hi = mid
  }
  return at(Math.floor(lo))
}

/** Breiten so begrenzen, dass ihre Summe `avail` nicht übersteigt (die breitesten zuerst) */
function capWidths(widths: number[], avail: number): number[] {
  if (widths.reduce((a, b) => a + b, 0) <= avail) return widths
  const sorted = [...widths].sort((a, b) => a - b)
  let rest = avail
  let cap = MIN_COL
  for (let i = 0; i < sorted.length; i++) {
    const c = rest / (sorted.length - i)
    if (sorted[i] >= c) {
      cap = Math.max(MIN_COL, Math.floor(c))
      break
    }
    rest -= sorted[i]
  }
  return widths.map((w) => Math.min(w, cap))
}

/** Hoch- oder Querformat, Schriftgrösse und Spaltenbreiten: zuerst A4 hoch, dann quer, dann kleinere Schrift
 * bis 6.5 pt, zuletzt lange Zellen kürzen. Mit Notizspalte bleibt rechts mindestens 50 mm frei. */
export function planLayout(t: ExportTable, measure: Measure, notes = false): PdfLayout {
  const reserve = notes ? NOTES_MIN : 0
  let pick: { landscape: boolean; size: number; widths: number[]; truncated: boolean } | null = null
  // A4 hoch, dann quer; quer die Schrift schrittweise verkleinern
  const tries: [boolean, number][] = [[false, SIZES[0]], ...SIZES.map((s): [boolean, number] => [true, s])]
  for (const [landscape, size] of tries) {
    const widths = naturalWidths(t, size, measure)
    if (widths.reduce((a, b) => a + b, 0) + reserve <= (landscape ? A4.h : A4.w) - 2 * MARGIN) {
      pick = { landscape, size, widths, truncated: false }
      break
    }
  }
  if (!pick) {
    // passt auch quer mit 6.5 pt nicht: zuerst brechen die Köpfe mitten im Wort um, erst dann werden lange Zellen gekürzt
    const avail = A4.h - 2 * MARGIN - reserve
    const cells = cellWidths(t, MIN_SIZE, measure)
    const widths = cells.reduce((a, b) => a + b, 0) <= avail ? growWidths(cells, naturalWidths(t, MIN_SIZE, measure), avail) : capWidths(cells, avail)
    pick = { landscape: true, size: MIN_SIZE, widths, truncated: true }
  }
  const width = pick.landscape ? A4.h : A4.w
  const height = pick.landscape ? A4.w : A4.h
  const used = pick.widths.reduce((a, b) => a + b, 0)
  const notesWidth = notes ? Math.max(NOTES_MIN, width - 2 * MARGIN - used) : 0
  const headLines = t.head.map((h, i) => wrapWords(h, pick.widths[i] - 2 * PAD_X, pick.size, true, measure))
  const lines = Math.max(1, ...headLines.map((l) => l.length))
  return {
    landscape: pick.landscape,
    width,
    height,
    fontSize: pick.size,
    colWidths: pick.widths,
    notesWidth,
    rowHeight: notes ? NOTES_ROW : Math.round(pick.size * 1.95 * 10) / 10,
    headLines,
    headHeight: lines * pick.size * 1.2 + 2 * PAD_Y,
    truncated: pick.truncated,
  }
}

/** Höhe des Titelblocks auf Seite 1 (Name, Anzahl und Datum, Sortierung/Filter) */
export const titleBlockHeight = (hasInfo: boolean) => 14 + 5 + 9 + (hasInfo ? 4 + 7.5 : 0) + 10

/** Zeilen je Seite: auf der ersten unter dem Titel, auf den übrigen nur unter der wiederholten Kopfzeile */
export function rowsPerPage(l: Pick<PdfLayout, 'height' | 'rowHeight' | 'headHeight'>, hasInfo: boolean, legendLines = 0): { first: number; others: number } {
  const body = l.height - 2 * MARGIN - FOOTER - legendLines * LEGEND_LINE - l.headHeight
  return {
    first: Math.max(1, Math.floor((body - titleBlockHeight(hasInfo)) / l.rowHeight)),
    others: Math.max(1, Math.floor(body / l.rowHeight)),
  }
}

/** Zeilen auf Seiten verteilen: [von, bis) je Seite; ohne Zeilen eine leere Seite */
export function paginate(rowCount: number, first: number, others: number): [number, number][] {
  const pages: [number, number][] = [[0, Math.min(rowCount, first)]]
  for (let start = first; start < rowCount; start += others) pages.push([start, Math.min(rowCount, start + others)])
  return pages
}

// ---------- PDF: Zeichnen ----------

export interface BoardPdfInput {
  /** z.B. «Gruppe Melkende» */
  title: string
  table: ExportTable
  /** Stand (ISO), erscheint als TT.MM.JJJJ */
  date: string
  /** kleine Zeile unter dem Titel, z.B. «Sortierung: Nummer · Suche: ZZ > 200» */
  info?: string | null
  /** Variante zum Ausdrucken: höhere Zeilen, Gitter und leere Spalte «Notizen» */
  notes?: boolean
  /** Legende über der Fusszeile jeder Seite, z.B. die Codes der Milchwägung; «\n» trennt Zeilen */
  legend?: string | null
}

/** Tabelle als A4-PDF (pdf-lib, Helvetica). Läuft ohne DOM. */
export async function buildBoardPdf(input: BoardPdfInput): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const notes = !!input.notes
  const table: ExportTable = { ...input.table, head: input.table.head.map(winAnsi), rows: input.table.rows.map((r) => r.map(winAnsi)) }
  const title = winAnsi(input.title)
  const info = input.info ? winAnsi(input.info) : ''
  const legend = input.legend ? input.legend.split('\n').map(winAnsi) : []
  const n = table.rows.length
  const sub = `${n} ${n === 1 ? 'Tier' : 'Tiere'} · Stand ${dateText(input.date)}`

  const doc = await PDFDocument.create()
  doc.setTitle(title)
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const measure: Measure = (t, s, b) => (b ? bold : font).widthOfTextAtSize(t, s)
  const l = planLayout(table, measure, notes)
  const { first, others } = rowsPerPage(l, !!info, legend.length)
  const pages = paginate(n, first, others)
  const size = l.fontSize
  const black = rgb(0, 0, 0)
  const grey = rgb(0.35, 0.35, 0.35)
  const line = notes ? rgb(0.45, 0.45, 0.45) : rgb(0.78, 0.78, 0.78)
  const lineW = notes ? 0.5 : 0.3
  const widths = notes ? [...l.colWidths, l.notesWidth] : l.colWidths
  const tableW = widths.reduce((a, b) => a + b, 0)
  const xs = widths.reduce<number[]>((acc, w) => [...acc, acc[acc.length - 1] + w], [MARGIN])
  const heads = notes ? [...l.headLines, ['Notizen']] : l.headLines
  const capH = size * 0.7

  pages.forEach(([from, to], pi) => {
    const page = doc.addPage([l.width, l.height])
    let y = l.height - MARGIN
    if (pi === 0) {
      page.drawText(fitText(title, l.width - 2 * MARGIN, 14, true, measure), { x: MARGIN, y: y - 14, size: 14, font: bold, color: black })
      y -= 14 + 5
      page.drawText(sub, { x: MARGIN, y: y - 9, size: 9, font, color: black })
      y -= 9
      if (info) {
        page.drawText(fitText(info, l.width - 2 * MARGIN, 7.5, false, measure), { x: MARGIN, y: y - 4 - 7.5, size: 7.5, font, color: grey })
        y -= 4 + 7.5
      }
      y -= 10
    }
    // Kopfzeile (auf jeder Seite)
    const headTop = y
    heads.forEach((lines, i) => {
      const w = widths[i]
      lines.forEach((text, li) => {
        const tw = measure(text, size, true)
        const right = i < table.numeric.length && table.numeric[i]
        page.drawText(text, { x: right ? xs[i] + w - PAD_X - tw : xs[i] + PAD_X, y: headTop - PAD_Y - capH - li * size * 1.2, size, font: bold, color: black })
      })
    })
    y -= l.headHeight
    page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + tableW, y }, thickness: 0.8, color: black })
    // Zeilen
    for (let r = from; r < to; r++) {
      const row = table.rows[r]
      const base = y - (l.rowHeight + capH) / 2
      row.forEach((cell, i) => {
        if (!cell) return
        const isBold = table.bold[i]
        const text = fitText(cell, widths[i] - 2 * PAD_X, size, isBold, measure)
        const tw = measure(text, size, isBold)
        page.drawText(text, { x: table.numeric[i] ? xs[i] + widths[i] - PAD_X - tw : xs[i] + PAD_X, y: base, size, font: isBold ? bold : font, color: black })
      })
      y -= l.rowHeight
      page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + tableW, y }, thickness: lineW, color: line })
    }
    // Notizen: Gitter über alle Spalten, samt Rahmen
    if (notes) {
      for (const x of xs) page.drawLine({ start: { x, y: headTop }, end: { x, y }, thickness: lineW, color: line })
      page.drawLine({ start: { x: MARGIN, y: headTop }, end: { x: MARGIN + tableW, y: headTop }, thickness: lineW, color: line })
    }
    // Fuss (darüber die Legende)
    legend.forEach((text, i) => {
      const ly = MARGIN + 11 + (legend.length - 1 - i) * LEGEND_LINE
      page.drawText(fitText(text, l.width - 2 * MARGIN, 7.5, false, measure), { x: MARGIN, y: ly, size: 7.5, font, color: black })
    })
    const foot = `Seite ${pi + 1}/${pages.length}`
    const footW = measure(foot, 7.5, false)
    page.drawText(fitText(`${title} · ${dateText(input.date)}`, l.width - 2 * MARGIN - footW - 12, 7.5, false, measure), { x: MARGIN, y: MARGIN, size: 7.5, font, color: grey })
    page.drawText(foot, { x: l.width - MARGIN - footW, y: MARGIN, size: 7.5, font, color: grey })
  })
  return doc.save()
}

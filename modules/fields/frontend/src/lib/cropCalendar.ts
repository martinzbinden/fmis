// Monatsansicht der Fruchtfolge (components/RotationMonths.tsx): Zeitraum
// Saat–Ernte je Deklaration im Fenster «August Vorjahr bis Dezember».
//
// Sind Saat und Ernte erfasst (field_declarations.start_date/end_date), gilt
// der genaue Zeitraum. Sonst ein üblicher Zeitraum aus der Tabelle unten —
// grobe, gängige Werte fürs Mittelland, nur als Annahme gezeigt. Die Kultur
// wird wie bei den ÖLN-Regeln erkannt (cropInfo in rotationRules.ts).

import { classifyKultur } from './kulturCategory'
import { cropInfo } from './rotationRules'

export interface UsualPeriod {
  /** Saatmonat 1–12 */
  sow: number
  /** Erntemonat 1–12 */
  harvest: number
  /** Saat im Vorjahr (Winterkulturen) */
  prevYear: boolean
  /** false = Kultur unbekannt, ganzes Jahr angenommen */
  known: boolean
}

const P = (sow: number, harvest: number, prevYear = false): UsualPeriod => ({ sow, harvest, prevYear, known: true })
const WHOLE_YEAR = P(1, 12)
const UNKNOWN: UsualPeriod = { ...WHOLE_YEAR, known: false }

/** Üblicher Zeitraum einer Hauptkultur (Mittelland, grob). */
export function usualPeriod(code: string, name: string | null): UsualPeriod {
  // Kunstwiesen, Dauerwiesen, Weiden: ganzes Jahr
  if (classifyKultur(code) === 'futter') return WHOLE_YEAR
  const info = cropInfo(code, name)
  if (info.kunstwiese) return WHOLE_YEAR
  if (!info.open || info.unknown) return UNKNOWN
  const n = info.label.toLowerCase()
  const sommer = /sommer/.test(n)
  const winter = /winter/.test(n)
  switch (info.kind) {
    case 'getreide':
      // Weizen, Dinkel, Gerste, Triticale, Roggen: ohne «Sommer» im Namen als Winterform
      return sommer ? P(3, 8) : P(10, 7, true)
    case 'hafer':
      return winter ? P(10, 7, true) : P(3, 8)
    case 'raps':
      return sommer ? P(4, 8) : P(8, 7, true)
    case 'mais':
      return /körner/.test(n) ? P(5, 10) : P(5, 9)
    case 'kartoffel':
      return info.frueh ? P(3, 7) : P(4, 9)
    case 'rueben':
      return P(3, 10)
    case 'proteinerbse':
    case 'erbse_getreide':
      return winter ? P(10, 7, true) : P(3, 7)
    case 'ackerbohne':
      return winter ? P(10, 7, true) : P(3, 8)
    case 'soja':
      return P(5, 9)
    case 'sonnenblume':
      return P(4, 9)
    case 'tabak':
      return P(5, 9)
    default:
      // Brachen, Säume, Nützlingsstreifen stehen das ganze Jahr
      return info.perennial ? WHOLE_YEAR : UNKNOWN
  }
}

// ---- Fenster: August des Vorjahres bis Dezember ----

export const WINDOW_MONTHS = 17
export const MONTH_ABBR = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez']

/** Lage des Monatsanfangs im Fenster des Jahres `year`: Aug Vorjahr = 0, Jan = 5, Dez = 16. */
export function monthIndex(year: number, y: number, month: number): number {
  return (y - year) * 12 + (month - 1) + 5
}

/** Die 17 Monate des Fensters. */
export function windowMonths(year: number): { y: number; month: number; label: string }[] {
  return Array.from({ length: WINDOW_MONTHS }, (_, i) => {
    const m = (i + 7) % 12
    return { y: i < 5 ? year - 1 : year, month: m + 1, label: MONTH_ABBR[m] }
  })
}

const daysIn = (y: number, month: number) => new Date(Date.UTC(y, month, 0)).getUTCDate()

/** Lage eines Datums (YYYY-MM-DD) im Fenster in Monaten; `end` = Ende des Tages. null = kein Datum. */
export function datePos(year: number, iso: string | null | undefined, end = false): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '')
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  return monthIndex(year, y, mo) + (d - 1 + (end ? 1 : 0)) / daysIn(y, mo)
}

export interface MonthDecl {
  id: string
  jahr: number
  sequence_in_year: number
  kultur_code: string
  kultur_name_de: string | null
  start_date: string | null
  end_date: string | null
}

export interface MonthBar<T extends MonthDecl = MonthDecl> {
  decl: T
  /** Lage im Fenster in Monaten (0–17) */
  start: number
  end: number
  lane: number
  /** Saat und Ernte erfasst */
  exact: boolean
  /** nur eines von beiden erfasst */
  partial: boolean
  /** Kultur erkannt (sonst grau, ganzes Jahr) */
  known: boolean
  /** Zwischenfutter (Position 2+) */
  zf: boolean
}

const clamp = (x: number) => Math.min(WINDOW_MONTHS, Math.max(0, x))

/** Balken der Deklarationen des Jahres `year` einer Parzelle, auf Zeilen (lanes) verteilt,
 * damit sich keine überlappen. Die Hauptkultur kommt zuerst (Zeile 0). Zwischenfutter ohne
 * Daten: ab Ernte der Hauptkultur, sonst August, bis Ende November. */
export function monthBars<T extends MonthDecl>(year: number, decls: T[]): MonthBar<T>[] {
  const own = decls.filter((d) => d.jahr === year).sort((a, b) => a.sequence_in_year - b.sequence_in_year)
  const bars: Omit<MonthBar<T>, 'lane'>[] = []
  let mainEnd: number | null = null
  for (const d of own) {
    const zf = d.sequence_in_year > 1
    let usualStart: number
    let usualEnd: number
    let known = true
    if (zf) {
      // nach einer Ernte zwischen Juni und Oktober gleich anschliessend, sonst ab August
      usualStart = mainEnd != null && mainEnd > monthIndex(year, year, 6) && mainEnd < monthIndex(year, year, 11) ? mainEnd : monthIndex(year, year, 8)
      usualEnd = monthIndex(year, year, 11) + 1
    } else {
      const p = usualPeriod(d.kultur_code, d.kultur_name_de)
      known = p.known
      usualStart = monthIndex(year, p.prevYear ? year - 1 : year, p.sow)
      usualEnd = monthIndex(year, year, p.harvest) + 1
    }
    const s = datePos(year, d.start_date)
    const e = datePos(year, d.end_date, true)
    let start = s ?? usualStart
    let end = e ?? usualEnd
    if (end <= start) end = e != null ? start + 1 / 30 : Math.max(start + 1, usualEnd)
    start = clamp(start)
    end = clamp(end)
    if (!zf && mainEnd == null) mainEnd = end
    if (end <= start) continue // ganz ausserhalb des Fensters
    bars.push({ decl: d, start, end, exact: s != null && e != null, partial: (s != null) !== (e != null), known, zf })
  }
  // Hauptkultur zuerst, übrige nach Beginn
  const [first, ...rest] = bars
  const ordered = first ? [first, ...rest.sort((a, b) => a.start - b.start)] : []
  const laneEnds: number[] = []
  return ordered.map((b) => {
    let lane = laneEnds.findIndex((x) => x <= b.start + 1e-9)
    if (lane < 0) lane = laneEnds.length
    laneEnds[lane] = b.end
    return { ...b, lane }
  })
}

/** «Heute» im Fenster, null wenn ausserhalb. */
export function todayPos(year: number, now: Date = new Date()): number | null {
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const p = datePos(year, iso)
  return p != null && p >= 0 && p < WINDOW_MONTHS ? p : null
}

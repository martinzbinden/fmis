// Gesundheitsmeldung für Hausgeflügel, Fassung des BLV («12h bis 72h vor der Schlachtung»): ein flaches PDF ohne
// Formularfelder, 1 Seite A4. FMIS schreibt die Angaben darum an festen Stellen darüber (lib/healthReportPdf.ts fillBlv).
// Hier nur die ausgemessenen Koordinaten und reine Funktionen; das Formular selbst liegt nur auf der Instanz.
// Masse in pt, Ursprung unten links (wie pdf-lib); y ist bei Text die Grundlinie, bei Kreuzen die Mitte des Kästchens.
//
// Von Hand bleiben: alle Unterschriften, 7 Verladehinweis, 9/10 Besondere Vorkommnisse, 12 Fahrer/in.

import type { HealthReport } from './flock'

export interface BlvText {
  x: number
  y: number
  maxWidth: number
  size: number
  text: string
}
export interface BlvPlacements {
  texts: BlvText[]
  crosses: { x: number; y: number }[]
}
/** Textbreite in pt bei gegebener Schriftgrösse */
export type Measure = (text: string, size: number) => number

const SIZE = 9
const MIN_SIZE = 6

/** Kästchen (je 7.9 × 7.9 pt), Mitte */
export const BLV_BOXES = {
  masthuehner: { x: 76.05, y: 594.75 },
  legehennen: { x: 186.6, y: 594.75 },
  andere: { x: 298.55, y: 594.75 },
  partialYes: { x: 272.5, y: 488.95 },
  partialNo: { x: 320.5, y: 488.95 },
  salmonellaYes: { x: 272.5, y: 459.65 },
  salmonellaNo: { x: 320.5, y: 459.65 },
  injuriesYes: { x: 272.5, y: 430.35 },
  injuriesNo: { x: 320.5, y: 430.35 },
  diseaseFree: { x: 76.05, y: 377.5 },
  healthy: { x: 76.05, y: 349.4 },
  withdrawal: { x: 76.05, y: 337.5 },
  noResidues: { x: 76.05, y: 325.6 },
} as const

interface Slot {
  x: number
  /** Grundlinie bei einer Zeile */
  y: number
  maxWidth: number
  /** Platz für zwei Zeilen: deren Grundlinien und die grösste Schrift dafür */
  two?: { y1: number; y2: number; size: number }
}
/** Tabellenzelle (14.7 pt hoch): Grundlinie wie die gedruckte Beschriftung, zwei kleine Zeilen haben knapp Platz */
const cell = (x: number, right: number, y: number, wrap = false): Slot => ({
  x,
  y,
  maxWidth: right - x,
  ...(wrap ? { two: { y1: y + 3.6, y2: y - 2.8, size: MIN_SIZE } } : {}),
})

export const BLV_SLOTS = {
  name: cell(272.9, 527, 679),
  address: cell(272.9, 527, 664.4),
  place: cell(272.9, 527, 649.7),
  tvd: cell(272.9, 396, 635.1),
  internal: cell(476, 528, 635.1),
  phone: cell(272.9, 527, 620.4),
  otherKind: cell(340, 527, 591.5),
  destination: cell(272.9, 527, 561),
  slaughterDate: cell(272.9, 527, 546.3),
  count: cell(307, 364, 531.7),
  age: cell(397, 527, 531.7),
  placedCount: cell(301.5, 364, 500.3),
  placedDate: cell(405, 527, 500.3),
  partialDates: cell(405, 527, 485.7, true),
  mortality: cell(267.4, 527, 471),
  salmonellaDate: cell(404, 442.5, 456.4),
  salmonellaResult: cell(484, 528, 456.4, true),
  diseases: cell(267.4, 527, 441.7, true),
  injuriesText: cell(350, 527, 427.1, true),
  // freie Zeile unter der gedruckten Überschrift
  remarks: { x: 70.95, y: 400.5, maxWidth: 458, two: { y1: 404.2, y2: 397, size: 7 } },
  reason: { x: 70.95, y: 287.5, maxWidth: 458, two: { y1: 290.5, y2: 283, size: 7 } },
  signedAt: cell(149, 264.5, 213.2, true),
  departure: cell(130, 208, 111.2),
  arrival: cell(274, 364, 111.2),
  duration: cell(423, 529, 111.2),
} satisfies Record<string, Slot>

const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'
const printable = (c: string) => (c >= ' ' && c <= '~') || (c >= '\u00a1' && c <= '\u00ff' && c !== '\u00ad') || WIN_ANSI_EXTRA.includes(c)

/** Nur Zeichen, die Helvetica (WinAnsi) kennt: Umbrüche als Leerzeichen, fremde Akzente weg, sonst «?». */
export function toWinAnsi(text: string): string {
  return [...text.normalize('NFC').replace(/\s+/g, ' ').trim()]
    .map((c) => {
      if (printable(c)) return c
      const base = c.normalize('NFD')[0]
      return printable(base) ? base : '?'
    })
    .join('')
}

/** Schätzung ohne Schrift (Helvetica: Ziffern 0.556, Grossbuchstaben um 0.67); beim Zeichnen misst die echte Schrift. */
const estimate: Measure = (text, size) => text.length * size * 0.56

function shorten(text: string, size: number, width: number, measure: Measure): string {
  if (measure(text, size) <= width) return text
  let t = text
  while (t.length > 0 && measure(`${t}…`, size) > width) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

/** Erste Zeile bis zum letzten passenden Leerzeichen (ein zu langes Wort wird getrennt), Rest in die zweite. */
function split(text: string, size: number, width: number, measure: Measure): [string, string] {
  let n = text.length
  while (n > 1 && measure(text.slice(0, n), size) > width) n--
  if (n === text.length) return [text, '']
  const space = text.lastIndexOf(' ', n)
  const at = space > 0 ? space : n
  return [text.slice(0, at).trimEnd(), text.slice(at).trimStart()]
}

/** Eine Zeile, Schrift bis 6 pt verkleinert; sonst zwei Zeilen, wo Platz ist; zuletzt gekürzt mit «…». */
function place(slot: Slot, raw: string, measure: Measure): BlvText[] {
  const text = toWinAnsi(raw)
  if (!text) return []
  const { x, y, maxWidth, two } = slot
  const at = (t: string, size: number, line: number): BlvText => ({ x, y: line, maxWidth, size, text: t })
  // mit zwei Zeilen zur Wahl die einzelne Zeile nicht kleiner als die zweizeilige Schrift
  const min = two ? two.size : MIN_SIZE
  for (let size = SIZE; size >= min; size -= 0.5) if (measure(text, size) <= maxWidth) return [at(text, size, y)]
  if (!two) return [at(shorten(text, MIN_SIZE, maxWidth, measure), MIN_SIZE, y)]
  for (let size = two.size; ; size -= 0.5) {
    const [first, rest] = split(text, size, maxWidth, measure)
    if (measure(rest, size) <= maxWidth || size <= MIN_SIZE) return [at(first, size, two.y1), at(shorten(rest, size, maxWidth, measure), size, two.y2)]
  }
}

/** Was wohin auf das flache Formular kommt (pur, getestet). Leere Angaben erzeugen nichts. */
export function blvPlacements(r: HealthReport, measure: Measure = estimate): BlvPlacements {
  const values: Record<keyof typeof BLV_SLOTS, string> = {
    name: r.holder.name,
    address: r.holder.address,
    place: r.holder.place,
    tvd: r.holder.tvd,
    internal: r.holder.internal,
    phone: r.holder.phone,
    // Truten haben hier kein eigenes Kästchen: «Andere», mit der Tierart daneben
    otherKind: r.category === 'truten' ? '(Truten)' : '',
    destination: r.destination,
    slaughterDate: r.slaughterDate,
    count: r.count,
    age: r.age,
    placedCount: r.placedCount,
    placedDate: r.placedDate,
    partialDates: r.partial === true ? r.partialDates : '',
    mortality: r.mortality,
    salmonellaDate: r.salmonella ? r.salmonellaDate : '',
    salmonellaResult: r.salmonella ? r.salmonellaResult : '',
    diseases: r.diseases,
    injuriesText: r.injuries ? r.injuriesText : '',
    remarks: r.remarks,
    reason: r.reason,
    signedAt: r.signedAt,
    departure: r.departure,
    arrival: r.arrival,
    duration: r.duration,
  }
  const texts = (Object.keys(BLV_SLOTS) as (keyof typeof BLV_SLOTS)[]).flatMap((k) => place(BLV_SLOTS[k], values[k], measure))

  const boxes: (keyof typeof BLV_BOXES)[] = [r.category === 'masthuehner' || r.category === 'legehennen' ? r.category : 'andere']
  if (r.partial != null) boxes.push(r.partial ? 'partialYes' : 'partialNo')
  boxes.push(r.salmonella ? 'salmonellaYes' : 'salmonellaNo')
  if (r.injuries != null) boxes.push(r.injuries ? 'injuriesYes' : 'injuriesNo')
  for (const k of ['diseaseFree', 'healthy', 'withdrawal', 'noResidues'] as const) if (r[k] === true) boxes.push(k)
  return { texts, crosses: boxes.map((k) => ({ ...BLV_BOXES[k] })) }
}

/** Beschriftung auf der Seite mit ihrer Grundlinie (lib/pdfText.ts) */
export interface PdfLabel {
  text: string
  x: number
  y: number
}

// Gedruckte Beschriftungen von oben bis unten; stehen sie woanders, ist es eine andere Fassung
const ANCHORS: PdfLabel[] = [
  { text: 'Name, Vorname', x: 76.1, y: 679 },
  { text: 'Legehennen', x: 194.3, y: 591.5 },
  { text: 'Schlachtbetrieb', x: 76.1, y: 561 },
  { text: 'Befund:', x: 450, y: 456.4 },
  { text: 'Grund falls', x: 70.95, y: 299.6 },
  { text: 'Fahrtdauer:', x: 368.65, y: 111.2 },
]

/** Sitzen die Beschriftungen dort, wo die Koordinaten oben gemessen sind (± 2 pt)? */
export const isBlvLayout = (labels: PdfLabel[]) =>
  ANCHORS.every((a) => labels.some((l) => Math.abs(l.x - a.x) <= 2 && Math.abs(l.y - a.y) <= 2 && l.text.trim() !== '' && (l.text.trim().startsWith(a.text) || a.text.startsWith(l.text.trim()))))

const squash = (s: string) => s.normalize('NFC').replace(/\s+/g, '').toLowerCase()

/** Erkennung am Text beim Hochladen (lib/docMeta.ts): Titel und Untertitel, unabhängig von Leerzeichen und Umbrüchen. */
export function isBlvHealthReportText(text: string): boolean {
  const t = squash(text)
  return t.includes(squash('Gesundheitsmeldung für Hausgeflügel')) && t.includes(squash('12h bis 72h vor der Schlachtung'))
}

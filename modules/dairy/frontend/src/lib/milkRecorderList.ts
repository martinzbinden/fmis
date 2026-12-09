// Liste für den Milchwäger zur Vorbereitung (pages/Board.tsx, Menü ⋮ der Spalte → «PDF für den Milchwäger»):
// je Mutterschaf Laufnummer, TVD-Nr., letzte Ablammung und ob es gewogen wird.
//
// Grundlage ist das «Reglement für die Durchführung von Leistungsprüfungen beim Milchschaf» der SMG (2019):
// - Art. 23 b: Der Standardabschluss umfasst 200 Tage der Laktation.
// - Art. 20: Die Laktationsperiode beginnt am Tag nach dem Ablammen; für ihr Ende gilt der 17. Tag nach der
//   letzten ordentlichen Probe.
// - Art. 19: Die erste Probewägung zählt ab dem 5. Tag nach dem Ablammen (spätestens am 80.).
// Eine Mindestzahl Wägungen nennt das Reglement nicht. «Genug gewogen» heisst hier deshalb: Die letzte offizielle
// Prüfung der laufenden Laktation liegt so spät, dass mit den 17 Tagen danach die 200 Tage erreicht sind
// (ab dem 183. Laktationstag). Die Frist von 25 Tagen nach dem Ablammen ist eine Vorgabe des Betriebs.

import type { BoardCard } from './board'
import { dateText, type ExportTable } from './boardExport'

/** Art. 23 b: Standardabschluss */
export const STANDARD_DAYS = 200
/** Art. 20: Tage nach der letzten ordentlichen Probe, die noch zur Laktationsperiode zählen */
export const DAYS_AFTER_LAST_TEST = 17
/** Betrieb: so viele Tage nach dem Ablammen wird noch nicht gewogen */
export const MIN_DAYS_SINCE_LAMBING = 25

export type RecorderCard = Pick<BoardCard, 'laufNr' | 'earTag' | 'lastBirth' | 'lactationStart' | 'lastOfficialTest' | 'dry'>

export interface WeighDecision {
  weigh: boolean
  /** Grund für «nein», leer bei «ja» */
  reason: string
}

const dayDiff = (fromIso: string, toIso: string) => Math.round((Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`)) / 86_400_000)

/** Beginn der laufenden Laktation: letzte Geburt, sonst das Ablammdatum aus der Milchprüfung */
export const lambingOf = (c: Pick<RecorderCard, 'lastBirth' | 'lactationStart'>): string | null => c.lastBirth ?? c.lactationStart ?? null

/** Wird das Schaf an der nächsten Milchkontrolle gewogen? */
export function weighDecision(c: RecorderCard, today: string): WeighDecision {
  const lambing = lambingOf(c)
  if (!lambing) return { weigh: false, reason: 'keine Ablammung' }
  if (c.dry) return { weigh: false, reason: 'trocken' }
  const days = dayDiff(lambing, today)
  if (days < MIN_DAYS_SINCE_LAMBING) return { weigh: false, reason: `${days} ${days === 1 ? 'Tag' : 'Tage'} seit Ablammung` }
  const last = c.lastOfficialTest && c.lastOfficialTest >= lambing ? c.lastOfficialTest : null
  if (last && dayDiff(lambing, last) + DAYS_AFTER_LAST_TEST >= STANDARD_DAYS) return { weigh: false, reason: `${STANDARD_DAYS} Tage erreicht` }
  return { weigh: true, reason: '' }
}

/** Laufnummern als Zahl sortiert, ohne Nummer zuletzt */
function byLaufNr(a: RecorderCard, b: RecorderCard): number {
  const x = a.laufNr?.trim() || ''
  const y = b.laufNr?.trim() || ''
  if (!x || !y) return x ? -1 : y ? 1 : a.earTag.localeCompare(b.earTag)
  return x.localeCompare(y, 'de-CH', { numeric: true }) || a.earTag.localeCompare(b.earTag)
}

export interface RecorderList {
  table: ExportTable
  yes: number
  no: number
  /** weggelassen: Tiere ohne Ablammung (Jungtiere, Böcke) */
  skipped: number
}

/** Tabelle für das PDF: nur Tiere mit einer Ablammung, nach Laufnummer */
export function recorderList(cards: RecorderCard[], today: string): RecorderList {
  const ewes = cards.filter((c) => lambingOf(c)).sort(byLaufNr)
  let yes = 0
  const rows = ewes.map((c) => {
    const d = weighDecision(c, today)
    if (d.weigh) yes++
    return [c.laufNr ?? '', c.earTag ?? '', dateText(lambingOf(c)), d.weigh ? 'ja' : `nein (${d.reason})`]
  })
  return {
    table: { head: ['Laufnummer', 'TVD-Nr.', 'Letzte Ablammung', 'Wägen'], numeric: [false, false, false, false], bold: [true, false, false, false], rows },
    yes,
    no: ewes.length - yes,
    skipped: cards.length - ewes.length,
  }
}

/** Erklärzeile unter dem Titel */
export function recorderInfo(l: Pick<RecorderList, 'yes' | 'no'>): string {
  return `Wägen: ${l.yes} ja, ${l.no} nein · nein: trocken, unter ${MIN_DAYS_SINCE_LAMBING} Tagen seit Ablammung oder ${STANDARD_DAYS} Tage erreicht (letzte Prüfung + ${DAYS_AFTER_LAST_TEST} Tage, SMG-Reglement Art. 20/23)`
}

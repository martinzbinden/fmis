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
// (ab dem 183. Laktationstag).
//
// Erste Wägung (Vorgabe des Betriebs): bis und mit dem 35. Tag nach dem Ablammen wird noch nicht gewogen, mit
// saugendem Lamm bis und mit dem 40. Tag. Die nächste Kontrolle folgt höchstens 40 Tage später, die erste Wägung
// fällt so spätestens auf den 80. Tag (Art. 19).
//
// Spalte «Code» für den Milchwäger (Legende in der Fusszeile): 5 = Galt, 6 = verstellt, 7 = beeinträchtigte
// Probe. Vorausgefüllt wird nur, was aus den Daten hervorgeht: 5 bei trockenen Schafen, 6 bei Schafen, die gewogen
// werden, während noch ein Lamm saugt. 7 trägt der Milchwäger von Hand ein.

import type { BoardCard } from './board'
import { dateText, type ExportTable } from './boardExport'

/** Art. 23 b: Standardabschluss */
export const STANDARD_DAYS = 200
/** Art. 20: Tage nach der letzten ordentlichen Probe, die noch zur Laktationsperiode zählen */
export const DAYS_AFTER_LAST_TEST = 17
/** Betrieb: bis und mit diesem Tag nach dem Ablammen wird noch nicht gewogen */
export const NO_WEIGH_UNTIL_DAY = 35
/** Betrieb: dasselbe, solange ein Lamm saugt */
export const NO_WEIGH_UNTIL_DAY_NURSING = 40

export type RecorderCard = Pick<BoardCard, 'laufNr' | 'earTag' | 'lastBirth' | 'lactationStart' | 'lastOfficialTest' | 'dry' | 'nursing'>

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
  const nursing = c.nursing > 0
  if (days <= (nursing ? NO_WEIGH_UNTIL_DAY_NURSING : NO_WEIGH_UNTIL_DAY)) {
    return { weigh: false, reason: `${days} ${days === 1 ? 'Tag' : 'Tage'} seit Ablammung${nursing ? ', Lamm saugt' : ''}` }
  }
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

/** Codes der Milchwägung, in der Fusszeile des PDFs */
export const RECORDER_LEGEND = 'Code: 5 = Galt · 6 = verstellt (z.B. Auen mit saugenden Lämmern, Probe wird nicht ausgewertet)\n7 = beeinträchtigte Probe (z.B. Fehler bei Probenahme, krankes Tier)'

/** Code aus den Daten: 5 trocken, 6 gewogen mit saugendem Lamm; sonst leer (7 von Hand) */
export function recorderCode(c: RecorderCard, d: WeighDecision): string {
  if (c.dry) return '5'
  if (d.weigh && c.nursing > 0) return '6'
  return ''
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
    return [c.laufNr ?? '', c.earTag ?? '', dateText(lambingOf(c)), d.weigh ? 'ja' : `nein (${d.reason})`, recorderCode(c, d)]
  })
  return {
    table: { head: ['Laufnummer', 'TVD-Nr.', 'Letzte Ablammung', 'Wägen', 'Code'], numeric: [false, false, false, false, false], bold: [true, false, false, false, true], rows },
    yes,
    no: ewes.length - yes,
    skipped: cards.length - ewes.length,
  }
}

/** Erklärzeile unter dem Titel */
export function recorderInfo(l: Pick<RecorderList, 'yes' | 'no'>): string {
  return `Wägen: ${l.yes} ja, ${l.no} nein · nein: trocken, bis ${NO_WEIGH_UNTIL_DAY} Tage seit Ablammung (mit saugendem Lamm bis ${NO_WEIGH_UNTIL_DAY_NURSING}) oder ${STANDARD_DAYS} Tage erreicht (letzte Prüfung + ${DAYS_AFTER_LAST_TEST} Tage, SMG-Reglement Art. 20/23)`
}

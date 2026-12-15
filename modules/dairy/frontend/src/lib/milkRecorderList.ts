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
// Regeln (im Export-Dialog anpassbar, components/MilkRecorderBox.tsx; je Gerät gemerkt): Schafe ohne saugendes Lamm
// (abgesetzt, am Eimer, verendet) werden ab dem 5. Tag gewogen, mit saugendem Lamm erst ab dem 36. Tag. Saugende
// Lämmer der gewogenen Schafe stehen mit Ohrmarke in der Liste, damit sie vor der Wägung wegkommen.
//
// Spalte «Code» für den Milchwäger (Legende in der Fusszeile): 5 = Galt, 6 = verstellt, 7 = beeinträchtigte
// Probe. Vorausgefüllt wird nur, was aus den Daten hervorgeht: 5 bei trockenen Schafen, 6 bei Schafen, die gewogen
// werden, während noch ein Lamm saugt (nur, wenn die Lämmer nicht vorher entfernt werden). 7 trägt der Milchwäger ein.

import type { BoardCard } from './board'
import { dateText, type ExportTable } from './boardExport'

/** Art. 20: Tage nach der letzten ordentlichen Probe, die noch zur Laktationsperiode zählen */
export const DAYS_AFTER_LAST_TEST = 17

export interface RecorderRules {
  /** ohne saugendes Lamm: wägen ab diesem Tag nach dem Ablammen */
  fromDay: number
  /** mit saugendem Lamm: wägen ab diesem Tag nach dem Ablammen */
  fromDayNursing: number
  /** saugende Lämmer der gewogenen Schafe als «vorher entfernen» aufführen */
  removeLambs: boolean
  /** Art. 23 b: nicht mehr wägen, wenn die letzte Prüfung so viele Laktationstage abdeckt; 0 = immer wägen */
  standardDays: number
}

export const DEFAULT_RECORDER_RULES: RecorderRules = { fromDay: 5, fromDayNursing: 36, removeLambs: true, standardDays: 200 }

const rulesKey = (moduleKey: string) => `${moduleKey}_milk_recorder_rules`

/** Gespeicherte Regeln prüfen; was fehlt oder unbrauchbar ist, kommt aus den Vorgaben */
export function parseRecorderRules(raw: string | null): RecorderRules {
  const out = { ...DEFAULT_RECORDER_RULES }
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<Record<keyof RecorderRules, unknown>> | null
    if (!v || typeof v !== 'object') return out
    for (const k of ['fromDay', 'fromDayNursing', 'standardDays'] as const) {
      const n = v[k]
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) out[k] = Math.round(n)
    }
    if (typeof v.removeLambs === 'boolean') out.removeLambs = v.removeLambs
  } catch {
    // Vorgaben
  }
  return out
}

export function loadRecorderRules(moduleKey: string): RecorderRules {
  try {
    return parseRecorderRules(localStorage.getItem(rulesKey(moduleKey)))
  } catch {
    return { ...DEFAULT_RECORDER_RULES }
  }
}

export function saveRecorderRules(moduleKey: string, r: RecorderRules): void {
  try {
    localStorage.setItem(rulesKey(moduleKey), JSON.stringify(r))
  } catch {
    // nur bis zum Schliessen
  }
}

export type RecorderCard = Pick<BoardCard, 'id' | 'laufNr' | 'earTag' | 'lastBirth' | 'lactationStart' | 'lastOfficialTest' | 'dry' | 'nursing'>

export interface WeighDecision {
  weigh: boolean
  /** Grund für «nein», leer bei «ja» */
  reason: string
}

const dayDiff = (fromIso: string, toIso: string) => Math.round((Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`)) / 86_400_000)

/** Beginn der laufenden Laktation: letzte Geburt, sonst das Ablammdatum aus der Milchprüfung */
export const lambingOf = (c: Pick<RecorderCard, 'lastBirth' | 'lactationStart'>): string | null => c.lastBirth ?? c.lactationStart ?? null

/** Wird das Schaf an der Milchkontrolle vom `date` gewogen? */
export function weighDecision(c: RecorderCard, date: string, rules: RecorderRules = DEFAULT_RECORDER_RULES): WeighDecision {
  const lambing = lambingOf(c)
  if (!lambing) return { weigh: false, reason: 'keine Ablammung' }
  if (c.dry) return { weigh: false, reason: 'trocken' }
  const days = dayDiff(lambing, date)
  const nursing = c.nursing > 0
  if (days < (nursing ? rules.fromDayNursing : rules.fromDay)) {
    return { weigh: false, reason: `${days} ${days === 1 ? 'Tag' : 'Tage'} seit Ablammung${nursing ? ', Lamm saugt' : ''}` }
  }
  const last = c.lastOfficialTest && c.lastOfficialTest >= lambing ? c.lastOfficialTest : null
  if (rules.standardDays > 0 && last && dayDiff(lambing, last) + DAYS_AFTER_LAST_TEST >= rules.standardDays) return { weigh: false, reason: `${rules.standardDays} Tage erreicht` }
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

/** Code aus den Daten: 5 trocken, 6 gewogen mit saugendem Lamm, das nicht vorher wegkommt; sonst leer (7 von Hand) */
export function recorderCode(c: RecorderCard, d: WeighDecision, rules: RecorderRules = DEFAULT_RECORDER_RULES): string {
  if (c.dry) return '5'
  if (d.weigh && c.nursing > 0 && !rules.removeLambs) return '6'
  return ''
}

export interface RecorderList {
  table: ExportTable
  yes: number
  no: number
  /** weggelassen: Tiere ohne Ablammung (Jungtiere, Böcke) */
  skipped: number
  /** gewogene Schafe mit saugenden Lämmern, die vorher wegmüssen (leer, wenn ausgeschaltet) */
  remove: RecorderCard[]
}

/** Tabelle für das PDF: nur Tiere mit einer Ablammung, nach Laufnummer. `lambsOf`: Ohrmarken der saugenden Lämmer */
export function recorderList(cards: RecorderCard[], date: string, rules: RecorderRules = DEFAULT_RECORDER_RULES, lambsOf: (damId: string) => string[] = () => []): RecorderList {
  const ewes = cards.filter((c) => lambingOf(c)).sort(byLaufNr)
  const rated = ewes.map((c) => ({ c, d: weighDecision(c, date, rules) }))
  const remove = rules.removeLambs ? rated.filter(({ c, d }) => d.weigh && c.nursing > 0).map(({ c }) => c) : []
  const ids = new Set(remove.map((c) => c.id))
  const yes = rated.filter(({ d }) => d.weigh).length
  const rows = rated.map(({ c, d }) => [
    c.laufNr ?? '',
    c.earTag ?? '',
    dateText(lambingOf(c)),
    d.weigh ? 'ja' : `nein (${d.reason})`,
    recorderCode(c, d, rules),
    ...(remove.length ? [ids.has(c.id) ? lambsOf(c.id).join(', ') || `${c.nursing} ohne Ohrmarke` : ''] : []),
  ])
  const more = remove.length ? 1 : 0
  return {
    table: {
      head: ['Laufnummer', 'TVD-Nr.', 'Letzte Ablammung', 'Wägen', 'Code', ...(more ? ['Lämmer vorher entfernen'] : [])],
      numeric: [false, false, false, false, false, ...(more ? [false] : [])],
      bold: [true, false, false, false, true, ...(more ? [true] : [])],
      rows,
    },
    yes,
    no: ewes.length - yes,
    skipped: cards.length - ewes.length,
    remove,
  }
}

/** Erklärzeile unter dem Titel: Datum der Wägung und die angewandten Regeln */
export function recorderInfo(l: Pick<RecorderList, 'yes' | 'no'>, date: string, rules: RecorderRules = DEFAULT_RECORDER_RULES): string {
  const end = rules.standardDays > 0 ? `, bis ${rules.standardDays} Tage geprüft sind` : ''
  return `Wägung am ${dateText(date)}: ${l.yes} ja, ${l.no} nein · ab Tag ${rules.fromDay} nach Ablammung, mit saugendem Lamm ab Tag ${rules.fromDayNursing}${end}`
}

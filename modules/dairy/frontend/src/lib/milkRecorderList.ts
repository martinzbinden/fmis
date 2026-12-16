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
// Regeln: je Tiergruppe festgelegt (Modul tiere, lib/milkRules.ts, herd_groups.milk_rules), auf allen Geräten gleich und
// dieselben wie für die Ampel der Milchwägung (lib/milkLight.ts): rot dort = «nein» hier. Jedes Tier richtet sich nach
// den Regeln seiner Gruppe, Tiere ohne Gruppe nach den Vorgaben (ohne saugendes Lamm ab dem 5. Tag, mit saugendem Lamm
// ab dem 40. Tag). Bearbeitet werden sie im Export-Dialog der Gruppenspalte (components/MilkRecorderBox.tsx) und in den
// Einstellungen der Milchwägung. Saugende Lämmer der gewogenen Schafe stehen mit Ohrmarke in der Liste, damit sie vor
// der Wägung wegkommen.
//
// Spalte «Code» für den Milchwäger (Legende in der Fusszeile): 5 = Galt, 6 = verstellt, 7 = beeinträchtigte
// Probe. Vorausgefüllt wird nur, was aus den Daten hervorgeht: 5 bei trockenen Schafen, 6 bei Schafen, die gewogen
// werden, während noch ein Lamm saugt (nur, wenn die Lämmer nicht vorher entfernt werden). 7 trägt der Milchwäger ein.

import type { BoardCard } from './board'
import { dateText, type ExportTable } from './boardExport'
import { DEFAULT_MILK_RULES, sameMilkRules, type MilkRules } from '@fmis/tiere/lib/milkRules'

/** Art. 20: Tage nach der letzten ordentlichen Probe, die noch zur Laktationsperiode zählen */
export const DAYS_AFTER_LAST_TEST = 17

/** Regeln je Tier (nach seiner Tiergruppe) oder ein Regelsatz für alle */
export type RulesOf = MilkRules | ((c: RecorderCard) => MilkRules)
const rulesFn = (r: RulesOf): ((c: RecorderCard) => MilkRules) => (typeof r === 'function' ? r : () => r)

/** Bis 12.2026 lagen die Regeln je Gerät im localStorage. Sie gelten nicht mehr (jetzt je Tiergruppe): entfernen. */
export function dropDeviceRecorderRules(moduleKey: string): void {
  try {
    localStorage.removeItem(`${moduleKey}_milk_recorder_rules`)
  } catch {
    // kein Speicher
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
export function weighDecision(c: RecorderCard, date: string, rules: MilkRules = DEFAULT_MILK_RULES): WeighDecision {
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
export function recorderCode(c: RecorderCard, d: WeighDecision, rules: MilkRules = DEFAULT_MILK_RULES): string {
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
  /** gewogene Schafe mit saugenden Lämmern, die vorher wegmüssen (nur, wo die Regeln es verlangen) */
  remove: RecorderCard[]
  /** verschiedene Regelsätze, die auf die Tiere der Liste angewandt wurden (leer ohne Tiere) */
  rules: MilkRules[]
}

/** Tabelle für das PDF: nur Tiere mit einer Ablammung, nach Laufnummer. `rules`: Regeln je Tier (nach seiner Gruppe)
 * oder einer für alle. `lambsOf`: Ohrmarken der saugenden Lämmer */
export function recorderList(cards: RecorderCard[], date: string, rules: RulesOf = DEFAULT_MILK_RULES, lambsOf: (damId: string) => string[] = () => []): RecorderList {
  const of = rulesFn(rules)
  const ewes = cards.filter((c) => lambingOf(c)).sort(byLaufNr)
  const rated = ewes.map((c) => {
    const r = of(c)
    return { c, r, d: weighDecision(c, date, r) }
  })
  const remove = rated.filter(({ c, d, r }) => r.removeLambs && d.weigh && c.nursing > 0).map(({ c }) => c)
  const ids = new Set(remove.map((c) => c.id))
  const yes = rated.filter(({ d }) => d.weigh).length
  const rows = rated.map(({ c, d, r }) => [
    c.laufNr ?? '',
    c.earTag ?? '',
    dateText(lambingOf(c)),
    d.weigh ? 'ja' : `nein (${d.reason})`,
    recorderCode(c, d, r),
    ...(remove.length ? [ids.has(c.id) ? lambsOf(c.id).join(', ') || `${c.nursing} ohne Ohrmarke` : ''] : []),
  ])
  const used: MilkRules[] = []
  for (const { r } of rated) if (!used.some((u) => sameMilkRules(u, r))) used.push(r)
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
    rules: used,
  }
}

/** Zahlen als «5» (gleich für alle) oder Bereich «5–10» */
function span(v: number[]): string {
  const lo = Math.min(...v)
  const hi = Math.max(...v)
  return lo === hi ? String(lo) : `${lo}–${hi}`
}

/** Erklärzeile unter dem Titel: Datum der Wägung und die angewandten Regeln. Gelten für die Tiere verschiedene Regeln
 * (je Tiergruppe), stehen Bereiche und «je nach Tiergruppe», nie eine Zahl, die nicht für alle gilt. */
export function recorderInfo(l: Pick<RecorderList, 'yes' | 'no' | 'rules'>, date: string): string {
  const rules = l.rules.length ? l.rules : [DEFAULT_MILK_RULES]
  const limits = rules.map((r) => r.standardDays).filter((n) => n > 0)
  const from = span(rules.map((r) => r.fromDay))
  const nursing = span(rules.map((r) => r.fromDayNursing))
  const end = limits.length ? `, bis ${span(limits)} Tage geprüft sind${limits.length < rules.length ? ' (teils ohne Grenze)' : ''}` : ''
  const mixed = /–/.test(from + nursing + end) || (limits.length > 0 && limits.length < rules.length) ? ' (je nach Tiergruppe)' : ''
  return `Wägung am ${dateText(date)}: ${l.yes} ja, ${l.no} nein · ab Tag ${from} nach Ablammung, mit saugendem Lamm ab Tag ${nursing}${end}${mixed}`
}

// Laufhof nach Wochentag-Schema (schema/0005) — reine Funktionen (getestet).
//
// Gruppen in Ställen mit Laufhof «zeitweise» gehen an festen Wochentagen in den
// Laufhof (z.B. Kühe Di/Do/Sa). Reicht das im Wintermonat nicht für die
// RAUS-Vorgabe, kommen Ergänzungstage dazu (z.B. Mi), so viele wie nötig;
// reichen auch die nicht, weitere Tage («Zusatztag»).
//
// Vorschlag nur an Tagen, an denen die Gruppe Tiere hat, im Stall mit Laufhof
// «zeitweise» steht, nicht auf der Weide ist und noch keinen Laufhofgang hat
// (laufhofOpenDay). Bestehende Einträge bleiben immer unberührt.

import type { HerdGroup, HerdLaufhof } from '../types'
import { addDaysIso } from './format'
import { daysInMonth, isWinterMonth, RAUS_WINTER_ACCESS_DAYS, type AccessIndex } from './outdoorAccess'

/** ISO-Wochentage 1 = Mo … 7 = So */
export const WEEKDAY_NUMBERS = [1, 2, 3, 4, 5, 6, 7] as const
export const WEEKDAY_LABEL: Record<number, string> = { 1: 'Mo', 2: 'Di', 3: 'Mi', 4: 'Do', 5: 'Fr', 6: 'Sa', 7: 'So' }

/** '2,4,6' → [2, 4, 6]; Unbekanntes fällt weg, null/leer → []. */
export function parseDays(s: string | null | undefined): number[] {
  if (!s) return []
  const set = new Set<number>()
  for (const part of s.split(',')) {
    const n = Number(part.trim())
    if (Number.isInteger(n) && n >= 1 && n <= 7) set.add(n)
  }
  return [...set].sort((a, b) => a - b)
}

/** [6, 2, 4] → '2,4,6'; keine Tage → null (kein Schema). */
export function formatDays(days: Iterable<number>): string | null {
  const list = parseDays([...days].join(','))
  return list.length ? list.join(',') : null
}

/** '2,4,6' → 'Di, Do, Sa' */
export const daysText = (s: string | null | undefined) => parseDays(s).map((d) => WEEKDAY_LABEL[d]).join(', ')

/** ISO-Wochentag eines Tages (YYYY-MM-DD), in UTC gerechnet wie addDaysIso. */
export function isoWeekday(date: string): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay()
  return d === 0 ? 7 : d
}

export const hasSchedule = (g: Pick<HerdGroup, 'laufhof_days'>) => parseDays(g.laufhof_days).length > 0

/** Laufhofgang an diesem Tag möglich und noch nicht erfasst: Tiere da, Stall mit Laufhof
 * «zeitweise», nicht auf der Weide, noch kein Eintrag. */
export function laufhofOpenDay(idx: AccessIndex, groupId: string, date: string): boolean {
  const day = idx.groupDay(groupId, date)
  return day.animals > 0 && day.stallLaufhof === 'zeitweise' && day.kind == null
}

/** schema = Wochentag des Schemas, ergaenzung = Ergänzungstag (bei Bedarf), zusatz = weiterer Tag, weil auch die
 * Ergänzungstage nicht reichen */
export type SuggestKind = 'schema' | 'ergaenzung' | 'zusatz'
export interface SuggestedDay {
  date: string
  kind: SuggestKind
}
export const SUGGEST_LABEL: Record<SuggestKind, string> = { schema: 'nach Schema', ergaenzung: 'Ergänzungstag', zusatz: 'Zusatztag' }

/** Tage nach Wochentag-Schema von `from` bis `to` (inklusive), an denen der Laufhofgang offen ist. */
export function scheduleDays(idx: AccessIndex, group: Pick<HerdGroup, 'id' | 'laufhof_days'>, from: string, to: string): SuggestedDay[] {
  const days = new Set(parseDays(group.laufhof_days))
  const out: SuggestedDay[] = []
  if (!days.size) return out
  for (let d = from; d <= to; d = addDaysIso(d, 1)) {
    if (days.has(isoWeekday(d)) && laufhofOpenDay(idx, group.id, d)) out.push({ date: d, kind: 'schema' })
  }
  return out
}

/** Bis wann die Laufhofgänge als erfasst gelten: laufhof_checked_until, sonst der letzte Laufhofgang der
 * Gruppe bis `today`; null = nichts bekannt. */
export function checkedUntil(group: Pick<HerdGroup, 'id' | 'laufhof_checked_until'>, laufhof: readonly HerdLaufhof[], today: string): string | null {
  if (group.laufhof_checked_until) return group.laufhof_checked_until
  let last: string | null = null
  for (const l of laufhof) {
    if (l.deleted_at || l.group_id !== group.id || l.entry_date > today) continue
    if (!last || l.entry_date > last) last = l.entry_date
  }
  return last
}

export interface MonthPlan {
  month: string
  /** Vorgabe, anteilig auf die Tage mit Tieren im ganzen Monat */
  target: number
  /** Tage mit Tieren im Monat (Zukunft: nach heutigem Stand angenommen) */
  present: number
  /** Auslauftage, die schon stehen (Weide, Laufhofgang, Laufhof ständig) */
  recorded: number
  /** offene Schema-Tage ab `assumeFrom`, als Laufhofgang angenommen */
  assumed: number
  /** recorded + assumed */
  projected: number
  /** nötige Zusatztage in der Reihenfolge des Vorschlags (Ergänzungstage zuerst) */
  supplements: SuggestedDay[]
  /** fehlen auch mit allen möglichen Tagen noch */
  missing: number
}

/**
 * RAUS-Rechnung eines Wintermonats (Sommer: null, dort zählt der Laufhof nicht) über den ganzen Monat:
 * was steht, plus die offenen Schema-Tage ab `assumeFrom` (Standard heute; sonst der erste noch nicht
 * bestätigte Tag) als angenommene Laufhofgänge. Fehlt es gegen die Vorgabe, werden Zusatztage gewählt:
 * zuerst Ergänzungstage, dann weitere Tage; je zuerst ab heute aufsteigend (noch machbar), dann offene
 * vergangene Tage, jüngste zuerst, zuletzt Tage vor `assumeFrom`.
 */
export function monthPlan(
  idx: AccessIndex,
  group: Pick<HerdGroup, 'id' | 'laufhof_days' | 'laufhof_extra_days'>,
  month: string,
  today: string,
  assumeFrom: string = today,
): MonthPlan | null {
  if (!isWinterMonth(month)) return null
  const n = daysInMonth(month)
  const days = new Set(parseDays(group.laufhof_days))
  const extra = new Set(parseDays(group.laufhof_extra_days).filter((d) => !days.has(d)))
  const start = assumeFrom < today ? assumeFrom : today
  let present = 0
  let recorded = 0
  let assumed = 0
  const candidates: SuggestedDay[] = []
  for (let i = 1; i <= n; i++) {
    const d = `${month}-${String(i).padStart(2, '0')}`
    const day = idx.groupDay(group.id, d)
    if (day.animals <= 0) continue
    present++
    if (day.kind != null) {
      recorded++
      continue
    }
    if (day.stallLaufhof !== 'zeitweise') continue
    const wd = isoWeekday(d)
    if (days.has(wd) && d >= start) assumed++
    else candidates.push({ date: d, kind: extra.has(wd) ? 'ergaenzung' : 'zusatz' })
  }
  if (present === 0) return null
  const target = Math.ceil((RAUS_WINTER_ACCESS_DAYS * present) / n)
  const projected = recorded + assumed
  const need = Math.max(0, target - projected)
  // Reihenfolge: Art (Ergänzung vor Zusatz), dann ab heute aufsteigend, offene vergangene jüngste zuerst, ältere zuletzt
  const band = (d: string) => (d >= today ? 0 : d >= start ? 1 : 2)
  const sorted = [...candidates].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'ergaenzung' ? -1 : 1
    const ba = band(a.date)
    const bb = band(b.date)
    if (ba !== bb) return ba - bb
    return ba === 0 ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)
  })
  const supplements = sorted.slice(0, need).sort((a, b) => a.date.localeCompare(b.date))
  return { month, target, present, recorded, assumed, projected, supplements, missing: need - supplements.length }
}

/** Monate (YYYY-MM) von `from` bis `to`. */
function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); ) {
    out.push(m)
    const y = Number(m.slice(0, 4))
    const mo = Number(m.slice(5, 7))
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`
  }
  return out
}

/** Erinnerung erst, wenn die Bestätigung mehr als so viele Tage hinter gestern liegt. */
export const REMINDER_GRACE_DAYS = 2
/** Ohne jeden Anhaltspunkt (kein Datum, kein Laufhofgang): so viele Tage zurück vorschlagen */
export const REMINDER_DEFAULT_DAYS = 14
/** höchstens so weit zurück; Älteres im Auslaufjournal */
export const REMINDER_MAX_DAYS = 62

export interface LaufhofReminder {
  group: HerdGroup
  /** bestätigt bis (oder letzter Laufhofgang), null = unbekannt */
  checked: string | null
  /** offene Tage von … bis heute */
  from: string
  to: string
  /** Vorschlag: Schema-Tage und nötige Ergänzungstage im offenen Zeitraum */
  days: SuggestedDay[]
  /** ältere offene Tage als REMINDER_MAX_DAYS wurden weggelassen */
  truncated: boolean
}

/**
 * Erinnerung für eine Gruppe mit Schema, die heute mit Tieren im Stall mit Laufhof «zeitweise» steht:
 * wenn die Laufhofgänge zuletzt vor mehr als 2 Tagen vor gestern bestätigt sind (bzw. ohne Datum der
 * letzte Laufhofgang so alt ist). Vorschlag für die offenen Tage bis heute: Schema-Tage und die nach
 * monthPlan nötigen Ergänzungstage, soweit sie in den offenen Zeitraum fallen (keine Zusatztage).
 */
export function laufhofReminder(idx: AccessIndex, group: HerdGroup, laufhof: readonly HerdLaufhof[], today: string): LaufhofReminder | null {
  if (!group.active || group.deleted_at || !hasSchedule(group)) return null
  const now = idx.groupDay(group.id, today)
  if (now.animals <= 0 || now.stallLaufhof !== 'zeitweise') return null
  const checked = checkedUntil(group, laufhof, today)
  const yesterday = addDaysIso(today, -1)
  if (checked && checked >= addDaysIso(yesterday, -REMINDER_GRACE_DAYS)) return null
  const earliest = addDaysIso(today, -(REMINDER_MAX_DAYS - 1))
  let from = checked ? addDaysIso(checked, 1) : addDaysIso(today, -(REMINDER_DEFAULT_DAYS - 1))
  const truncated = from < earliest
  if (truncated) from = earliest
  const days = scheduleDays(idx, group, from, today)
  const taken = new Set(days.map((d) => d.date))
  for (const month of monthsBetween(from, today)) {
    const plan = monthPlan(idx, group, month, today, from)
    for (const s of plan?.supplements ?? []) {
      if (s.kind === 'ergaenzung' && s.date >= from && s.date <= today && !taken.has(s.date)) {
        days.push(s)
        taken.add(s.date)
      }
    }
  }
  days.sort((a, b) => a.date.localeCompare(b.date))
  return { group, checked, from, to: today, days, truncated }
}

/** Erinnerungen aller Gruppen, in der Reihenfolge der Gruppen. */
export function laufhofReminders(idx: AccessIndex, groups: readonly HerdGroup[], laufhof: readonly HerdLaufhof[], today: string): LaufhofReminder[] {
  return groups.map((g) => laufhofReminder(idx, g, laufhof, today)).filter((r): r is LaufhofReminder => r != null)
}

export type PlanWarning = 'verfehlt' | 'knapp'

/** Warnung für /tiere/auslauf: mit Schema, wenn das Schema allein die Vorgabe nicht erreicht (knapp = mit
 * Zusatztagen erreichbar, verfehlt = auch so nicht); ohne Schema nach dem Monatszähler (knapp/verfehlt). */
export function planWarning(plan: MonthPlan | null, withSchedule: boolean, counterState: string | null): PlanWarning | null {
  if (!plan) return null
  if (withSchedule) {
    if (plan.projected >= plan.target) return null
    return plan.missing > 0 ? 'verfehlt' : 'knapp'
  }
  if (counterState === 'verfehlt' || counterState === 'knapp') return plan.missing > 0 ? 'verfehlt' : 'knapp'
  return null
}

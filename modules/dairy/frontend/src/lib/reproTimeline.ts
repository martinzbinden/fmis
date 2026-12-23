// Zeitachse der Fortpflanzung (Tier-Info, components/animalInfo/ReproTimeline.tsx): Marken von der letzten Geburt über
// Belegungen und Untersuchungen bis heute und zum erwarteten Termin bzw. zum Solldatum «besamen ab». Rein und testbar:
// reproMarks sammelt die Marken, layoutTimeline legt sie in Pixel und lässt überlappende Beschriftungen weg.

import type { ChartTipData } from '@fmis/core/chartTip'
import { serviceExcluded, serviceOpen, serviceTarget, type BoardCard, type ServiceRules } from './board'
import { dmy, dueInfo, type DueInfo } from './cardInfo'
import { GESTATION_DAYS, type Species } from './fertility'
import { addDays, daysBetween } from './format'
import { shiftShort } from './gestationHint'
import type { BirthRow, MatingRow } from './herdContext'
import { fmtDuration, METHOD_LABEL, monthsBetween, RESULT_LABEL } from './pregnancy'
import type { PregnancyMethod, PregnancyResult } from '../types'

export type ReproKind = 'geburt' | 'belegung' | 'untersuchung' | 'heute' | 'termin' | 'besamen'
export type ReproTone = 'neutral' | 'good' | 'bad' | 'unsure' | 'info'

export interface ReproMark {
  key: string
  kind: ReproKind
  date: string
  /** über der Achse */
  label: string
  /** unter der Achse (Datum) */
  sub: string
  tone: ReproTone
  /** kleiner = wichtiger: behält die Beschriftung, wenn es eng wird */
  priority: number
  tip: ChartTipData
}

export interface ReproCheck {
  id: string
  check_date: string
  result: PregnancyResult
  method: PregnancyMethod | null
  examiner: string | null
  weeks?: number | null
}

export interface ReproInput {
  card: BoardCard
  species: Species
  today: string
  births: Pick<BirthRow, 'birth_date' | 'offspring' | 'sire_name' | 'sire_ear_tag'>[]
  matings: Pick<MatingRow, 'id' | 'service_date' | 'service_to' | 'kind' | 'sire_name' | 'sire_ear_tag' | 'sire_breed'>[]
  checks: ReproCheck[]
  /** «besamen ab» (nur Rindvieh); null = nicht rechnen */
  rules: ServiceRules | null
  /** «Ablammung» / «Abkalbung» */
  calving: string
  /** abgegangenes Tier: weder heute noch Termin */
  inactive?: boolean
}

/** «12.3.», in einem anderen Jahr als heute «12.3.27» (unter der Achse ist es eng) */
export const dayMonth = (iso: string, today: string) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.${iso.slice(0, 4) === today.slice(0, 4) ? '' : iso.slice(2, 4)}`

export const inDays = (n: number) => (n === 0 ? 'heute' : n > 0 ? `in ${n} T.` : `seit ${-n} T.`)

const row = (label: string, value: string | null | undefined) => (value ? [{ label, value }] : [])

export interface ServicePlan {
  /** ab diesem Tag besamen */
  target: string
  /** Rind ohne Geburt: Alter in Monaten bei der frühestmöglichen Abkalbung */
  firstCalvingMonths: number | null
}

/** Offenes Rind oder offene Kuh: ab wann besamen (dieselbe Regel wie im Dashboard und im Kalender), sonst null. */
export function servicePlan(c: BoardCard, species: Species, rules: ServiceRules | null, today: string): ServicePlan | null {
  if (species !== 'cattle' || !rules || c.sex === 'm' || c.sex === 'k' || serviceExcluded(c) || !serviceOpen(c, today)) return null
  const target = serviceTarget(c, rules)
  if (!target) return null
  const from = target > today ? target : today
  return { target, firstCalvingMonths: !c.lastBirth && c.birthDate ? monthsBetween(c.birthDate, addDays(from, GESTATION_DAYS.cattle)) : null }
}

/** Marken nach Datum. Nur mit «heute» allein leer: dann gibt es nichts zu zeigen. */
export function reproMarks(i: ReproInput): ReproMark[] {
  const { card: c, today, species, calving } = i
  if (c.sex === 'm' || c.sex === 'k') return []
  const out: ReproMark[] = []
  const sheep = species === 'sheep'
  const service = sheep ? 'Belegung' : 'Besamung'
  const born = c.lastBirth ?? c.lactationStart ?? null

  if (born) {
    const b = i.births.find((x) => x.birth_date === born)
    const n = b?.offspring.length ?? 0
    const dead = b?.offspring.filter((o) => o.stillborn || o.died_24h).length ?? 0
    out.push({
      key: 'geburt',
      kind: 'geburt',
      date: born,
      label: calving,
      sub: dayMonth(born, today),
      tone: 'neutral',
      priority: 4,
      tip: {
        title: `${calving} ${dmy(born)}`,
        rows: [
          { label: 'Vor', value: `${daysBetween(born, today)} Tagen` },
          ...row(sheep ? 'Wurf' : 'Kälber', !b ? null : n === 0 ? 'ohne Nachkommen' : `${n === 1 && sheep ? 'Einling' : n}${dead > 0 ? `, ${n - dead} lebend` : ''}`),
          ...row('Vater', b?.sire_name ?? b?.sire_ear_tag),
          ...row('Geburten', i.births.length > 1 ? String(i.births.length) : null),
        ],
      },
    })
  }

  // wie auf der Karte: nur was seit der letzten Geburt gemeldet ist
  const since = c.lastBirth
  const matings = i.matings.filter((m) => !since || m.service_date > since).sort((a, b) => a.service_date.localeCompare(b.service_date))
  matings.forEach((m, k) => {
    const last = k === matings.length - 1
    const range = m.service_to && m.service_to !== m.service_date ? `–${dmy(m.service_to)}` : ''
    out.push({
      key: `b:${m.id}`,
      kind: 'belegung',
      date: m.service_date,
      label: matings.length > 1 ? `${k + 1}. ${service}` : service,
      sub: dayMonth(m.service_date, today),
      tone: 'info',
      priority: last ? 2 : 6,
      tip: {
        title: `${service} ${dmy(m.service_date)}${range}`,
        rows: [
          { label: 'Vor', value: `${daysBetween(m.service_date, today)} Tagen` },
          { label: sheep ? 'Widder' : 'Stier', value: m.sire_name || m.sire_ear_tag || 'unbekannt' },
          ...row('Art', m.kind === 'kb' ? 'KB' : m.kind === 'natursprung' ? 'Natursprung' : null),
          ...row('Vaterrasse', m.sire_breed),
        ],
      },
    })
  })

  const checks = i.checks.filter((k) => !since || k.check_date > since).sort((a, b) => a.check_date.localeCompare(b.check_date))
  checks.forEach((k, n) => {
    out.push({
      key: `u:${k.id}`,
      kind: 'untersuchung',
      date: k.check_date,
      label: RESULT_LABEL[k.result],
      sub: dayMonth(k.check_date, today),
      tone: k.result === 'ja' ? 'good' : k.result === 'nein' ? 'bad' : 'unsure',
      priority: n === checks.length - 1 ? 3 : 5,
      tip: {
        title: `Untersuchung ${dmy(k.check_date)}`,
        rows: [
          { label: 'Ergebnis', value: RESULT_LABEL[k.result] },
          ...row('Methode', k.method ? METHOD_LABEL[k.method] : null),
          ...row('Dauer', fmtDuration(k.weeks ?? null, 'wochen')),
          ...row('Untersucht von', k.examiner),
        ],
      },
    })
  })

  if (!i.inactive) {
    const due = dueInfo(c, species, today)
    if (due?.date) out.push(dueMark(due, c, i))
    else {
      const plan = servicePlan(c, species, i.rules, today)
      if (plan) {
        const n = daysBetween(today, plan.target)
        out.push({
          key: 'besamen',
          kind: 'besamen',
          date: plan.target,
          label: 'besamen ab',
          sub: dayMonth(plan.target, today),
          tone: n <= 0 ? 'bad' : 'info',
          priority: 0,
          tip: {
            title: `Besamen ab ${dmy(plan.target)}`,
            rows: [{ label: n <= 0 ? 'Fällig' : 'Noch', value: n < 0 ? `seit ${-n} Tagen` : n === 0 ? 'heute' : `${n} Tage` }, ...row('Kalbt frühestens mit', plan.firstCalvingMonths != null ? `${plan.firstCalvingMonths} Mt.` : null)],
          },
        })
      }
    }
    if (out.length > 0)
      out.push({
        key: 'heute',
        kind: 'heute',
        date: today,
        label: 'heute',
        sub: dayMonth(today, today),
        tone: 'neutral',
        priority: 1,
        tip: {
          title: `Heute ${dmy(today)}`,
          rows: [...row(`Seit der ${calving}`, born ? `${daysBetween(born, today)} Tage` : null), ...row(`Seit der letzten ${service}`, matings.length ? `${daysBetween(matings.at(-1)!.service_date, today)} Tage` : null)],
        },
      })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || b.priority - a.priority)
}

function dueMark(due: DueInfo, c: BoardCard, i: ReproInput): ReproMark {
  const checked = c.pregnancy?.result === 'ja'
  const firstCalving = !c.lastBirth && c.birthDate && i.species === 'cattle' ? monthsBetween(c.birthDate, due.date!) : null
  return {
    key: 'termin',
    kind: 'termin',
    date: due.date!,
    label: 'Termin',
    sub: `${dayMonth(due.date!, i.today)}${due.shift ? ` (${shiftShort(due.shift)})` : ''}`,
    tone: due.overdue ? 'bad' : checked ? 'good' : 'info',
    priority: 0,
    tip: {
      title: `Erwartete ${i.calving} ${dmy(due.date!)}`,
      rows: [
        { label: due.overdue ? 'Überfällig' : 'Noch', value: `${Math.abs(due.days!)} Tage` },
        { label: 'Aus', value: c.expectedBirth && c.lastService ? `${i.species === 'sheep' ? 'Belegung' : 'Besamung'} + ${GESTATION_DAYS[i.species]} T.` : 'Untersuchung' },
        ...(due.likely ? [{ label: 'Eher', value: dmy(due.likely) }] : []),
        ...row('Alter dann', firstCalving != null ? `${firstCalving} Mt.` : null),
      ],
      note: [checked ? null : 'Nur belegt, nicht untersucht', due.shiftNote].filter(Boolean).join('. ') || undefined,
    },
  }
}

// ---------- Lage in Pixeln ----------

export interface TimelineItem {
  date: string
  label: string
  sub: string
  priority: number
}

export interface TimelinePoint<T> {
  item: T
  x: number
  /** Mitte der Beschriftung (am Rand nach innen gerückt); null = kein Platz, nur die Marke */
  textX: number | null
}

export interface TimelineZone<T> {
  /** Tippfläche: nahe beieinander liegende Marken teilen sich eine */
  left: number
  width: number
  items: T[]
}

export interface TimelineLayout<T> {
  points: TimelinePoint<T>[]
  zones: TimelineZone<T>[]
}

/** Breite je Zeichen bei 11 px (Beschriftung halbfett), eher zu breit geschätzt: je nach Gerät andere Schrift */
const LABEL_PX = 7
const SUB_PX = 6.5
export const textWidth = (i: Pick<TimelineItem, 'label' | 'sub'>) => Math.max(i.label.length * LABEL_PX, i.sub.length * SUB_PX)

/** Lineare Lage nach Datum. Beschriftet wird nach Wichtigkeit, solange zwischen zwei Texten `gap` px frei bleiben. Marken,
 * die für eine eigene Tippfläche von `minTap` px zu nahe liegen, teilen sich eine; zusammen decken sie die ganze Breite. */
export function layoutTimeline<T extends TimelineItem>(items: T[], width: number, opts: { pad?: number; gap?: number; minTap?: number } = {}): TimelineLayout<T> {
  const { pad = 10, gap = 4, minTap = 44 } = opts
  if (items.length === 0) return { points: [], zones: [] }
  const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date))
  const from = sorted[0].date
  const span = daysBetween(from, sorted[sorted.length - 1].date)
  const x = (d: string) => (span === 0 ? width / 2 : pad + (daysBetween(from, d) / span) * (width - 2 * pad))
  const points: TimelinePoint<T>[] = sorted.map((item) => ({ item, x: x(item.date), textX: null }))

  const taken: { from: number; to: number }[] = []
  for (const p of [...points].sort((a, b) => a.item.priority - b.item.priority)) {
    const half = textWidth(p.item) / 2
    const cx = Math.min(Math.max(p.x, half), width - half)
    if (taken.some((t) => cx - half < t.to + gap && cx + half > t.from - gap)) continue
    taken.push({ from: cx - half, to: cx + half })
    p.textX = cx
  }

  // je Marke eine Fläche, Grenze in der Mitte zwischen zwei Marken; zu schmale gehen in die nähere Nachbarfläche auf
  const groups = points.map((p) => [p])
  const edges = () => [0, ...groups.slice(1).map((g, k) => (groups[k][groups[k].length - 1].x + g[0].x) / 2), width]
  for (;;) {
    const e = edges()
    const k = groups.findIndex((_, i) => e[i + 1] - e[i] < minTap)
    if (k < 0 || groups.length === 1) break
    const before = k > 0 ? groups[k][0].x - groups[k - 1][groups[k - 1].length - 1].x : Infinity
    const after = k < groups.length - 1 ? groups[k + 1][0].x - groups[k][groups[k].length - 1].x : Infinity
    const at = before <= after ? k - 1 : k
    groups.splice(at, 2, [...groups[at], ...groups[at + 1]])
  }
  const e = edges()
  const zones = groups.map((g, k) => ({ left: e[k], width: e[k + 1] - e[k], items: g.map((p) => p.item) }))
  return { points, zones }
}

/** Info einer Tippfläche: eine Marke = ihre Info, mehrere = alle untereinander. */
export function zoneTip(marks: Pick<ReproMark, 'tip'>[]): ChartTipData {
  if (marks.length === 1) return marks[0].tip
  const notes = marks.map((m) => m.tip.note).filter(Boolean)
  return {
    title: marks.map((m) => m.tip.title).join(' · '),
    rows: marks.flatMap((m) => m.tip.rows),
    note: notes.length ? notes.join('. ') : undefined,
  }
}

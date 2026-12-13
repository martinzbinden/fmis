// Geflügel-Herden (schema/0007) — reine Funktionen, getestet in flock.test.ts.
//
// Der Bestand einer Geflügelgruppe ergibt sich allein aus ihren Ereignissen: Einstallungen zählen dazu,
// Ausstallungen und Todesfälle ab. Für Auslauf, Weide und die Gruppenseite rechnet derivedCounts() daraus
// Tierzahlen je Zeitraum in der Form von herd_counts (derived = true, nie gespeichert).
// Sterblichkeit = Todesfälle / eingestallte Tiere × 100; Alter = Alter beim Einstallen + Tage seither.

import type { Destination, FlockEvent, HerdCount, HerdGroup, HerdLocation } from '../types'
import { addDaysIso } from './format'

export const FLOCK_CATEGORIES = [
  { key: 'legehennen', label: 'Legehennen', icon: '🐔' },
  { key: 'masthuehner', label: 'Masthühner', icon: '🐥' },
  { key: 'truten', label: 'Truten', icon: '🦃' },
  { key: 'andere_gefluegel', label: 'Andere', icon: '🪶' },
] as const
export type FlockCategory = (typeof FLOCK_CATEGORIES)[number]['key']

export const flockCategoryLabel = (key: string | null | undefined) => FLOCK_CATEGORIES.find((c) => c.key === key)?.label ?? 'Geflügel'
export const flockCategoryIcon = (key: string | null | undefined) => FLOCK_CATEGORIES.find((c) => c.key === key)?.icon ?? '🐔'

export const OUT_REASONS = [
  { key: 'schlachtung', label: 'Schlachtung' },
  { key: 'verkauf', label: 'Verkauf' },
  { key: 'abgang', label: 'Abgang' },
] as const
export const DEATH_REASONS = [
  { key: 'verendet', label: 'verendet' },
  { key: 'getoetet', label: 'getötet' },
] as const
export const NOTE_KINDS = [
  { key: 'krankheit', label: 'Krankheit' },
  { key: 'verletzung', label: 'Verletzungen' },
  { key: 'auffaellig', label: 'Auffälligkeit' },
] as const
export const TEST_RESULTS = [
  { key: 'negativ', label: 'negativ' },
  { key: 'positiv', label: 'positiv' },
] as const

const label = (list: readonly { key: string; label: string }[], key: string | null) => list.find((x) => x.key === key)?.label ?? key ?? ''

export const isFlock = (g: Pick<HerdGroup, 'species'>) => g.species === 'gefluegel'

const live = (e: FlockEvent) => !e.deleted_at
const byDate = (a: FlockEvent, b: FlockEvent) => a.event_date.localeCompare(b.event_date) || a.updated_at.localeCompare(b.updated_at)

/** Ereignisse einer Gruppe, nach Datum. */
export const groupEvents = (events: readonly FlockEvent[], groupId: string) => events.filter((e) => live(e) && e.group_id === groupId).sort(byDate)

/** Veränderung des Bestands durch ein Ereignis (Einstallung +, Ausstallung/Tod −, sonst 0). */
export function delta(e: Pick<FlockEvent, 'kind' | 'count'>): number {
  const n = e.count ?? 0
  return e.kind === 'einstallung' ? n : e.kind === 'ausstallung' || e.kind === 'tod' ? -n : 0
}

/** Tierart der Herde: die der ersten Einstallung (sonst Legehennen). */
export function flockCategory(events: readonly FlockEvent[], groupId: string): FlockCategory {
  const first = groupEvents(events, groupId).find((e) => e.kind === 'einstallung' && e.category)
  return (FLOCK_CATEGORIES.find((c) => c.key === first?.category)?.key ?? 'legehennen') as FlockCategory
}

/** Bestand am Ende des Tages `date` (Ereignisse bis und mit diesem Tag). */
export function stockAt(events: readonly FlockEvent[], groupId: string, date: string): number {
  return groupEvents(events, groupId)
    .filter((e) => e.event_date <= date)
    .reduce((s, e) => s + delta(e), 0)
}

/** Tierzahlen je Zeitraum für Geflügelgruppen, in der Form von herd_counts (derived, nie speichern).
 * Ein Zeitraum beginnt an jedem Tag mit Ein-/Ausstallung oder Tod; Zeiträume ohne Tiere fallen weg. */
export function derivedCounts(groups: readonly HerdGroup[], events: readonly FlockEvent[]): HerdCount[] {
  const out: HerdCount[] = []
  for (const g of groups) {
    if (!isFlock(g) || g.deleted_at) continue
    const evs = groupEvents(events, g.id).filter((e) => delta(e) !== 0)
    if (!evs.length) continue
    const category = flockCategory(events, g.id)
    const days = [...new Set(evs.map((e) => e.event_date))].sort()
    let stock = 0
    days.forEach((day, i) => {
      stock += evs.filter((e) => e.event_date === day).reduce((s, e) => s + delta(e), 0)
      if (stock <= 0) return
      out.push({
        id: `flock:${g.id}:${day}`,
        group_id: g.id,
        category,
        count: stock,
        from_date: day,
        to_date: i + 1 < days.length ? addDaysIso(days[i + 1], -1) : null,
        notes: null,
        updated_at: '',
        deleted_at: null,
        derived: true,
      })
    })
  }
  return out
}

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

export interface FlockSummary {
  category: FlockCategory
  /** eingestallt bis `date` */
  placed: number
  /** erste Einstallung */
  firstPlaced: FlockEvent | null
  removed: number
  dead: number
  stock: number
  /** Todesfälle / eingestallt × 100; null ohne Einstallung */
  mortalityPct: number | null
  /** Alter am Tag `date`; null, wenn das Alter beim Einstallen fehlt */
  ageDays: number | null
}

/** Kennzahlen der Herde am Tag `date` (Ereignisse bis und mit diesem Tag). */
export function flockSummary(events: readonly FlockEvent[], groupId: string, date: string): FlockSummary {
  const evs = groupEvents(events, groupId).filter((e) => e.event_date <= date)
  const sum = (kind: FlockEvent['kind']) => evs.filter((e) => e.kind === kind).reduce((s, e) => s + (e.count ?? 0), 0)
  const placed = sum('einstallung')
  const removed = sum('ausstallung')
  const dead = sum('tod')
  const firstPlaced = evs.find((e) => e.kind === 'einstallung') ?? null
  return {
    category: flockCategory(events, groupId),
    placed,
    firstPlaced,
    removed,
    dead,
    stock: placed - removed - dead,
    mortalityPct: placed > 0 ? (dead / placed) * 100 : null,
    ageDays: firstPlaced?.age_days != null ? firstPlaced.age_days + dayDiff(firstPlaced.event_date, date) : null,
  }
}

/** Alter für Anzeige und Formular: Mastgeflügel in Tagen, Legehennen und andere in Wochen (ab einem Jahr mit Jahren). */
export function ageText(category: string, days: number | null): string {
  if (days == null || days < 0) return ''
  if (category === 'masthuehner' || category === 'truten') return `${days} Tage`
  const weeks = Math.floor(days / 7)
  const years = days / 365.25
  return years >= 1 ? `${weeks} Wochen (${years.toFixed(1).replace(/\.0$/, '')} Jahre)` : `${weeks} Wochen`
}

/** Warnung, wenn mehr Tiere im Stall sind, als er fasst (locations.capacity); sonst null. */
export function capacityWarning(stock: number, loc: Pick<HerdLocation, 'name' | 'capacity'> | null | undefined): string | null {
  if (!loc?.capacity || stock <= loc.capacity) return null
  return `${stock} Tiere, «${loc.name}» fasst höchstens ${loc.capacity}.`
}

/** Sterblichkeit mit einer Nachkommastelle, z.B. «3.5». */
export const pctText = (p: number | null) => (p == null ? '' : p.toFixed(1))

/** Kurzer Text eines Ereignisses für Listen und Verlauf. */
export function eventText(e: FlockEvent, destinations: readonly Destination[] = []): string {
  const n = e.count ?? 0
  switch (e.kind) {
    case 'einstallung':
      return `Einstallung ${n} ${flockCategoryLabel(e.category)}${e.age_days != null ? `, ${ageText(e.category ?? '', e.age_days)} alt` : ''}`
    case 'ausstallung': {
      const d = destinations.find((x) => x.id === e.destination_id)
      return `Ausstallung ${n} · ${label(OUT_REASONS, e.reason)}${d ? ` → ${d.name}` : ''}`
    }
    case 'tod':
      return `${n} ${label(DEATH_REASONS, e.reason) || 'tot'}`
    case 'untersuchung':
      return `Salmonellen: ${label(TEST_RESULTS, e.result) || 'ohne Befund'}`
    case 'bemerkung':
      return label(NOTE_KINDS, e.reason) || 'Bemerkung'
  }
}

// --- Gesundheitsmeldung -------------------------------------------------------------------------------------------

/** Angaben zum Herkunftsbetrieb (Betriebsdaten, sonst die zuletzt verwendeten) */
export interface ReportHolder {
  name: string
  phone: string
  address: string
  place: string
  tvd: string
  internal: string
}

/** Inhalt der «Gesundheitsmeldung für Hausgeflügel zur Schlachtung in Schlachtbetrieben mit geringer Kapazität»
 * (AVET Bern, 820x37); gespeichert als JSON in flock_events.report. */
export interface HealthReport {
  holder: ReportHolder
  category: FlockCategory
  destination: string
  slaughterDate: string
  count: string
  age: string
  placedCount: string
  placedDate: string
  /** null = nichts ankreuzen (Vorgabe des Betriebs) */
  partial: boolean | null
  /** frühere Ausstallungen derselben Herde, als Hilfe und fürs Datum bei «Ja» */
  partialDates: string
  mortality: string
  salmonella: boolean
  salmonellaDate: string
  salmonellaResult: string
  diseases: string
  /** nur Legehennen; null = nicht angeben */
  injuries: boolean | null
  injuriesText: string
  remarks: string
  /** 5. keine seuchenpolizeilichen Massnahmen */
  diseaseFree: boolean
  /** 6. gesund, letzte 10 Tage nicht krank */
  healthy: boolean
  /** 6. Absetzfristen abgelaufen */
  withdrawal: boolean
  /** 6. keine Rückstände */
  noResidues: boolean
  reason: string
  departure: string
  arrival: string
  duration: string
  /** 8. Ort, Datum, Zeit */
  signedAt: string
  /** wann FMIS die Meldung zuletzt erstellt hat (ISO) */
  createdAt?: string
}

export const fmtDay = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '')

export const destinationText = (d: Destination | undefined) =>
  d ? [d.name, d.place].filter(Boolean).join(', ') + (d.tvd_number ? ` (TVD ${d.tvd_number})` : '') : ''

const lines = (evs: FlockEvent[]) => evs.map((e) => `${fmtDay(e.event_date)}: ${e.notes ?? ''}`.trim()).join('; ')

/** Vorschlag aus den Ereignissen zu einer Ausstallung; ein gespeicherter Stand (report) geht vor. Die Bestätigungen
 * 5 und 6 sind nie vorangekreuzt — sie muss der Tierhalter bewusst setzen. */
export function reportDefaults(
  events: readonly FlockEvent[],
  out: FlockEvent,
  destinations: readonly Destination[],
  holder: ReportHolder,
): HealthReport {
  const date = out.event_date
  const evs = groupEvents(events, out.group_id)
  const before = evs.filter((e) => e.event_date <= date)
  const s = flockSummary(events, out.group_id, date)
  // Teilausstallung: Vorgabe «nichts ankreuzen»; frühere Ausstallungen dieser Herde stehen als Hilfe bereit
  const earlier = evs.filter((e) => e.kind === 'ausstallung' && e.id !== out.id && e.event_date < date)
  const test = before.filter((e) => e.kind === 'untersuchung').pop()
  const notes = (reason: string) => before.filter((e) => e.kind === 'bemerkung' && e.reason === reason)
  const injuries = notes('verletzung')
  const fresh: HealthReport = {
    holder,
    category: s.category,
    destination: destinationText(destinations.find((d) => d.id === out.destination_id)),
    slaughterDate: fmtDay(date),
    count: String(out.count ?? ''),
    age: ageText(s.category, s.ageDays),
    placedCount: s.placed ? String(s.placed) : '',
    placedDate: fmtDay(s.firstPlaced?.event_date),
    partial: null,
    partialDates: earlier.map((e) => fmtDay(e.event_date)).join(', '),
    mortality: pctText(s.mortalityPct),
    salmonella: !!test,
    salmonellaDate: fmtDay(test?.event_date),
    salmonellaResult: test ? [label(TEST_RESULTS, test.result), test.notes].filter(Boolean).join(', ') : '',
    diseases: lines(notes('krankheit')),
    injuries: s.category === 'legehennen' ? injuries.length > 0 : null,
    injuriesText: lines(injuries),
    remarks: lines(notes('auffaellig')),
    diseaseFree: false,
    healthy: false,
    withdrawal: false,
    noResidues: false,
    reason: '',
    departure: '',
    arrival: '',
    duration: '',
    signedAt: holder.place ? `${holder.place.replace(/^\d{4}\s*/, '')}, ${fmtDay(addDaysIso(date, -1))}` : fmtDay(addDaysIso(date, -1)),
  }
  if (!out.report) return fresh
  try {
    const saved = JSON.parse(out.report) as Partial<HealthReport>
    return { ...fresh, ...saved, holder: { ...fresh.holder, ...(saved.holder ?? {}) } }
  } catch {
    return fresh
  }
}

/** Was vor dem Drucken noch fehlt (leer = vollständig). */
export function reportProblems(r: HealthReport): string[] {
  const out: string[] = []
  if (!r.holder.name.trim()) out.push('Name des Tierhalters fehlt.')
  if (!r.holder.tvd.trim()) out.push('TVD/BUR-Nr. fehlt.')
  if (!r.destination.trim()) out.push('Schlachtbetrieb fehlt.')
  if (!r.count.trim()) out.push('Anzahl Tiere zur Schlachtung fehlt.')
  const confirmed = r.diseaseFree && r.healthy && r.withdrawal && r.noResidues
  if (!confirmed && !r.reason.trim()) out.push('Bestätigungen 5 und 6 ankreuzen oder einen Grund angeben.')
  return out
}

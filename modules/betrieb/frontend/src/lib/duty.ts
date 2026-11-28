// Dienstplan — reine Funktionen (getestet): Wochen, Plätze je Tag,
// Konflikte (abwesend, gleichzeitig, nicht befähigt), fairer Vorschlag.

import type { DutyAbsence, DutyPerson, DutyShift, DutySkill, DutyType } from '../types'
import { compareRank, loadFulltimeHours, targetMinutes, workloadRank } from './workload'
import { localTodayIso } from '@fmis/core/dates'

const DAY = 86_400_000
const parse = (iso: string) => new Date(`${iso}T12:00:00Z`)
const fmt = (d: Date) => d.toISOString().slice(0, 10)
export const addDays = (iso: string, n: number) => fmt(new Date(parse(iso).getTime() + n * DAY))
/** Heute in Ortszeit (nicht UTC: kurz nach Mitternacht sonst der Vortag). */
export function localToday(now = new Date()): string {
  return localTodayIso(now)
}

/** 0 = Montag … 6 = Sonntag */
export const weekdayIndex = (iso: string) => (parse(iso).getUTCDay() + 6) % 7
export const mondayOf = (iso: string) => addDays(iso, -weekdayIndex(iso))
export const weekDates = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i))

/** ISO-Kalenderwoche */
export function isoWeek(iso: string): number {
  const d = parse(iso)
  const thursday = new Date(d.getTime() + (3 - ((d.getUTCDay() + 6) % 7)) * DAY)
  const jan4 = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4))
  return 1 + Math.round(((thursday.getTime() - jan4.getTime()) / DAY - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7)
}

// --- Saison und Zeiten je Wochentag (schema/0005) -----------------------------

/** MM-DD liegt im Zeitraum von..bis (inklusive); «von» nach «bis» geht über den Jahreswechsel. */
export function inMonthDayRange(iso: string, from: string | null | undefined, to: string | null | undefined): boolean {
  if (!from || !to) return true
  const md = iso.slice(5, 10)
  return from <= to ? md >= from && md <= to : md >= from || md <= to
}

export const DEFAULT_SUMMER = { from: '04-01', to: '10-31' }
export const isSummer = (iso: string, type: Pick<DutyType, 'summer_from' | 'summer_to'>) =>
  inMonthDayRange(iso, type.summer_from ?? DEFAULT_SUMMER.from, type.summer_to ?? DEFAULT_SUMMER.to)

/** Gibt es den Dienst an diesem Datum (aktiv und im Saisonfenster)? */
export function runsOn(type: Pick<DutyType, 'active' | 'active_from' | 'active_to'>, iso: string): boolean {
  return !!type.active && inMonthDayRange(iso, type.active_from, type.active_to)
}

/** Ein Zeitblock: Beginn und Dauer in Minuten ab 00:00. */
export type Block = [start: number, minutes: number]
/** Zeitblöcke eines Tages (mehrere = Dienst mit Lücke); null = der Dienst-Standard (start_time/duration_min). */
export type DayTime = Block[] | null
export interface SeasonTimes {
  sommer: DayTime[]
  winter: DayTime[]
}

const STEP = 15
export const QUARTERS = (24 * 60) / STEP

/** Blöcke → 96 Viertelstunden (an/aus). */
export function toQuarters(blocks: Block[] | null | undefined): boolean[] {
  const q = Array<boolean>(QUARTERS).fill(false)
  for (const [s, m] of blocks ?? []) for (let i = Math.floor(s / STEP); i < Math.min(QUARTERS, Math.ceil((s + m) / STEP)); i++) if (i >= 0) q[i] = true
  return q
}

/** 96 Viertelstunden → zusammenhängende Blöcke (leer = []). */
export function fromQuarters(q: boolean[]): Block[] {
  const out: Block[] = []
  for (let i = 0; i < QUARTERS; i++) {
    if (!q[i]) continue
    const last = out[out.length - 1]
    if (last && last[0] + last[1] === i * STEP) last[1] += STEP
    else out.push([i * STEP, STEP])
  }
  return out
}

const clampBlock = (v: unknown): Block | null => {
  if (!Array.isArray(v) || v.length < 2 || Array.isArray(v[0])) return null
  const start = Number(v[0])
  const min = Number(v[1])
  if (!Number.isFinite(start) || !Number.isFinite(min) || min <= 0 || start < 0 || start >= 24 * 60) return null
  return [Math.round(start / STEP) * STEP, Math.round(min / STEP) * STEP || STEP]
}
/** Ein Tag: früher ein einzelnes [Beginn, Dauer], jetzt eine Liste von Blöcken. Überlappende werden vereint. */
const clampDay = (v: unknown): DayTime => {
  if (!Array.isArray(v) || v.length === 0) return null
  const raw = Array.isArray(v[0]) ? v.map(clampBlock) : [clampBlock(v)]
  const blocks = fromQuarters(toQuarters(raw.filter((b): b is Block => !!b)))
  return blocks.length ? blocks : null
}

/** JSON aus der Spalte `times` lesen; Ungültiges gilt als «nicht gesetzt». */
export function parseTimes(json: string | null | undefined): SeasonTimes | null {
  if (!json) return null
  try {
    const v = JSON.parse(json) as { sommer?: unknown; winter?: unknown }
    const week = (x: unknown): DayTime[] => Array.from({ length: 7 }, (_, i) => clampDay(Array.isArray(x) ? x[i] : null))
    const out = { sommer: week(v.sommer), winter: week(v.winter) }
    return out.sommer.some(Boolean) || out.winter.some(Boolean) ? out : null
  } catch {
    return null
  }
}

export const stringifyTimes = (t: SeasonTimes | null): string | null =>
  t && (t.sommer.some((d) => d?.length) || t.winter.some((d) => d?.length))
    ? JSON.stringify({ sommer: t.sommer.map((d) => (d?.length ? d : null)), winter: t.winter.map((d) => (d?.length ? d : null)) })
    : null

export const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
/** «06:00–07:30, 16:00–17:00» */
export const blocksText = (blocks: Block[]) => blocks.map(([s, m]) => `${hhmm(s)}–${s + m >= 24 * 60 ? '24:00' : hhmm(s + m)}`).join(', ')

/** Zeiten des Dienstes an diesem Datum (Jahreszeit und Wochentag berücksichtigt). Bei mehreren
 * Blöcken: start_time = Beginn des ersten, duration_min = bis Ende des letzten, `blocks` = alle. */
export function timeOn(
  type: Pick<DutyType, 'start_time' | 'duration_min' | 'times' | 'summer_from' | 'summer_to'>,
  iso: string,
): { start_time: string; duration_min: number; blocks: Block[] | null } {
  const times = parseTimes(type.times)
  const entry = times?.[isSummer(iso, type) ? 'sommer' : 'winter'][weekdayIndex(iso)] ?? null
  if (!entry?.length) return { start_time: type.start_time, duration_min: type.duration_min, blocks: null }
  const last = entry[entry.length - 1]
  return { start_time: hhmm(entry[0][0]), duration_min: last[0] + last[1] - entry[0][0], blocks: entry.length > 1 ? entry : null }
}

/** Zeit für die Anzeige, mit Lücken: «06:00–07:30» oder «06:00–07:00, 17:00–18:00». */
export function timeText(type: Pick<DutyType, 'start_time' | 'duration_min'> & { blocks?: Block[] | null }): string {
  return type.blocks?.length ? blocksText(type.blocks) : `${type.start_time}–${endTime(type)}`
}

/** Tierart voran: «Kühe · Melken morgens». */
export const typeLabel = (t: Pick<DutyType, 'name' | 'animal'>) => (t.animal?.trim() ? `${t.animal.trim()} · ${t.name}` : t.name)

/** Anzahl Plätze dieses Diensttyps an einem Tag (0 = findet nicht statt). */
export function slotsOn(type: Pick<DutyType, 'weekdays' | 'active'> & Partial<Pick<DutyType, 'active_from' | 'active_to'>>, iso: string): number {
  if (!runsOn({ active: type.active, active_from: type.active_from ?? null, active_to: type.active_to ?? null }, iso)) return 0
  const n = Number(type.weekdays[weekdayIndex(iso)] ?? 0)
  return Number.isFinite(n) ? n : 0
}

/** Reine Unterkarte der Übergabe («Bereich», z.B. «Lämmer»): an keinem Wochentag Plätze, also kein Dienst im
 * Plan, aber eine Karte in der Übergabe des Standorts (lib/handover.ts shiftCards). */
export const isAreaOnly = (t: Pick<DutyType, 'weekdays'>) => ![...(t.weekdays ?? '')].some((c) => Number(c) > 0)

/** Feste id eines Platzes (Typ + Datum + Platz): zwei Geräte belegen denselben Platz nicht doppelt. */
export function shiftId(typeId: string, date: string, slot: number): string {
  const text = `duty|${typeId}|${date}|${slot}`
  let hex = ''
  for (const seed of [0x811c9dc5, 0x01000193, 0x5bd1e995, 0x27d4eb2d]) {
    let h = seed >>> 0
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i)
      h = Math.imul(h, 0x01000193) >>> 0
    }
    hex += h.toString(16).padStart(8, '0')
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}
export function timeRange(type: Pick<DutyType, 'start_time' | 'duration_min'>): [number, number] {
  const s = minutes(type.start_time)
  return [s, s + Math.max(1, type.duration_min)]
}
export const overlaps = (a: [number, number], b: [number, number]) => a[0] < b[1] && b[0] < a[1]
/** Zeitspannen eines Dienstes am Tag (mehrere bei Lücke). */
export const rangesOf = (t: Pick<DutyType, 'start_time' | 'duration_min'> & { blocks?: Block[] | null }): [number, number][] =>
  t.blocks?.length ? t.blocks.map(([s, m]) => [s, s + m] as [number, number]) : [timeRange(t)]
/** Überschneiden sich zwei Dienste zeitlich (Lücken berücksichtigt)? */
export const rangesOverlap = (a: Parameters<typeof rangesOf>[0], b: Parameters<typeof rangesOf>[0]) =>
  rangesOf(a).some((x) => rangesOf(b).some((y) => overlaps(x, y)))
export const endTime = (type: Pick<DutyType, 'start_time' | 'duration_min'>) => {
  const e = timeRange(type)[1]
  return `${String(Math.floor(e / 60) % 24).padStart(2, '0')}:${String(e % 60).padStart(2, '0')}`
}

export function absenceOn(personId: string, iso: string, absences: DutyAbsence[]): DutyAbsence | null {
  return absences.find((a) => !a.deleted_at && a.person_id === personId && a.from_date <= iso && iso <= a.to_date) ?? null
}

export const canDo = (personId: string, typeId: string, skills: DutySkill[]) => skills.some((s) => !s.deleted_at && s.person_id === personId && s.type_id === typeId)

export interface Slot {
  type: DutyType
  date: string
  slot: number
  id: string
  shift: DutyShift | null
  /** nur aus dem gespeicherten Dienst (vergangener Tag, den der heutige Diensttyp so nicht mehr vorsieht) */
  kept?: boolean
}

/** Platzhalter, wenn der Diensttyp eines gespeicherten Dienstes gar nicht mehr vorhanden ist. */
function missingType(id: string): DutyType {
  return {
    id, name: 'Dienst', start_time: '00:00', duration_min: 0, weekdays: '0000000', color: null, description: null, active: false, sort_order: 9999,
    updated_at: '', deleted_at: 'unbekannt', animal: null, active_from: null, active_to: null, summer_from: null, summer_to: null, times: null,
  }
}

/** Alle Plätze der Tage (aktive Typen, sortiert nach Tag und Uhrzeit).
 *
 * Mit `before` (heute): Tage davor zeigen zusätzlich jeden gespeicherten, besetzten Dienst, auch wenn der
 * Diensttyp inzwischen inaktiv oder gelöscht ist oder Wochentage/Anzahl geändert wurden — vergangene Wochen
 * sollen sich nicht rückwirkend ändern. `allTypes` = alle Diensttypen samt inaktiven und gelöschten. */
export function slotsFor(types: DutyType[], shifts: DutyShift[], dates: string[], opts?: { before?: string; allTypes?: DutyType[] }): Slot[] {
  const byId = new Map(shifts.filter((s) => !s.deleted_at && s.person_id).map((s) => [s.id, s]))
  const out: Slot[] = []
  const live = [...types].filter((t) => !t.deleted_at)
  const lookup = new Map([...(opts?.allTypes ?? []), ...types].map((t) => [t.id, t]))
  for (const date of dates) {
    // Uhrzeit und Dauer gelten für DIESEN Tag (Jahreszeit, Wochentag): der Platz trägt einen Typ mit den Zeiten des Tages
    const day: { type: DutyType; slot: number; id: string; kept: boolean; order: number }[] = []
    for (const [order, t] of live.entries()) {
      const n = slotsOn(t, date)
      for (let slot = 0; slot < n; slot++) day.push({ type: { ...t, ...timeOn(t, date) }, slot, id: shiftId(t.id, date, slot), kept: false, order })
    }
    if (opts?.before && date < opts.before) {
      const have = new Set(day.map((x) => x.id))
      for (const s of byId.values()) {
        if (s.date !== date || have.has(s.id)) continue
        const t = lookup.get(s.type_id) ?? missingType(s.type_id)
        day.push({ type: { ...t, ...timeOn(t, date) }, slot: s.slot, id: s.id, kept: true, order: ((i) => (i < 0 ? live.length : i))(live.findIndex((x) => x.id === t.id)) })
      }
    }
    day.sort((a, b) => a.type.start_time.localeCompare(b.type.start_time) || a.type.sort_order - b.type.sort_order || a.order - b.order || a.type.id.localeCompare(b.type.id) || a.slot - b.slot)
    for (const x of day) out.push({ type: x.type, date, slot: x.slot, id: x.id, shift: byId.get(x.id) ?? null, ...(x.kept ? { kept: true } : {}) })
  }
  return out
}

/** Name mit Hinweis, wenn die Person nicht mehr dabei ist: «(gelöscht)» bzw. «(ausgetreten)». */
export function personLabel(p: Pick<DutyPerson, 'name' | 'active' | 'deleted_at'> | null | undefined): string {
  if (!p) return '–'
  if (p.deleted_at) return `${p.name} (gelöscht)`
  return p.active ? p.name : `${p.name} (ausgetreten)`
}

/** Zusatz zum Dienstnamen, wenn es den Dienst so nicht mehr gibt: « (gelöscht)» bzw. « (inaktiv)», sonst leer. */
export function typeSuffix(t: Pick<DutyType, 'active' | 'deleted_at'>): string {
  if (t.deleted_at) return ' (gelöscht)'
  return t.active ? '' : ' (inaktiv)'
}

export interface Conflict {
  absent: DutyAbsence | null
  /** gleichzeitig eingeteilte Dienste dieser Person */
  overlap: string[]
  unskilled: boolean
}

export function conflictsFor(personId: string, slot: Pick<Slot, 'type' | 'date' | 'id'>, all: Slot[], skills: DutySkill[], absences: DutyAbsence[]): Conflict {
  const overlap = all
    .filter((o) => o.id !== slot.id && o.date === slot.date && o.shift?.person_id === personId && rangesOverlap(slot.type, o.type))
    .map((o) => typeLabel(o.type))
  return { absent: absenceOn(personId, slot.date, absences), overlap, unskilled: !canDo(personId, slot.type.id, skills) }
}
export const hasConflict = (c: Conflict) => !!c.absent || c.overlap.length > 0 || c.unskilled

/** Vorschlag für offene Plätze: befähigt, nicht abwesend, nicht gleichzeitig
 * eingeteilt; bei mehreren die Person mit den wenigsten Diensten dieser
 * Woche (gleichmässig verteilt), bei Gleichstand die mit diesem Dienst
 * zuletzt am wenigsten. */
export function suggest(slots: Slot[], people: DutyPerson[], skills: DutySkill[], absences: DutyAbsence[], fulltimeHours = loadFulltimeHours()): { slot: Slot; personId: string }[] {
  const work = slots.map((s) => ({ ...s, shift: s.shift ? { ...s.shift } : null }))
  const load = new Map<string, number>()
  // Pensum: Minuten dieser Slots je Person gegen das Soll (lib/workload.ts)
  const minutes = new Map<string, number>()
  const addMin = (id: string, s: Slot) => minutes.set(id, (minutes.get(id) ?? 0) + Math.max(0, s.type.duration_min))
  const rank = (p: DutyPerson) => workloadRank(minutes.get(p.id) ?? 0, targetMinutes(p, fulltimeHours))
  const sameType = new Map<string, number>()
  for (const s of work)
    if (s.shift?.person_id) {
      addMin(s.shift.person_id, s)
      load.set(s.shift.person_id, (load.get(s.shift.person_id) ?? 0) + 1)
      sameType.set(`${s.shift.person_id}|${s.type.id}`, (sameType.get(`${s.shift.person_id}|${s.type.id}`) ?? 0) + 1)
    }
  const active = people.filter((p) => p.active && !p.deleted_at)
  const out: { slot: Slot; personId: string }[] = []
  for (const [i, s] of work.entries()) {
    if (s.shift?.person_id) continue
    const candidates = active
      .filter((p) => !hasConflict(conflictsFor(p.id, s, work, skills, absences)))
      .sort(
        (a, b) =>
          compareRank(rank(a), rank(b)) ||
          (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0) ||
          (sameType.get(`${a.id}|${s.type.id}`) ?? 0) - (sameType.get(`${b.id}|${s.type.id}`) ?? 0) ||
          a.sort_order - b.sort_order ||
          a.name.localeCompare(b.name, 'de-CH'),
      )
    const p = candidates[0]
    if (!p) continue
    s.shift = { id: s.id, type_id: s.type.id, date: s.date, slot: s.slot, person_id: p.id, notes: null, assigned_by: null, updated_at: '', deleted_at: null }
    load.set(p.id, (load.get(p.id) ?? 0) + 1)
    addMin(p.id, s)
    sameType.set(`${p.id}|${s.type.id}`, (sameType.get(`${p.id}|${s.type.id}`) ?? 0) + 1)
    // der unveränderte (offene) Platz: assignSlots vergleicht mit dem bisherigen Stand
    out.push({ slot: slots[i], personId: p.id })
  }
  return out
}

/** Einteilung der Vorwoche übernehmen, wo der Platz offen ist und die
 * Person kann und da ist. */
export function copyFromPrevious(slots: Slot[], previous: Slot[], skills: DutySkill[], absences: DutyAbsence[]): { slot: Slot; personId: string }[] {
  const prev = new Map(previous.filter((p) => p.shift?.person_id).map((p) => [`${p.type.id}|${weekdayIndex(p.date)}|${p.slot}`, p.shift!.person_id!]))
  const work = slots.map((s) => ({ ...s }))
  const out: { slot: Slot; personId: string }[] = []
  for (const [i, s] of work.entries()) {
    if (s.shift?.person_id) continue
    const pid = prev.get(`${s.type.id}|${weekdayIndex(s.date)}|${s.slot}`)
    if (!pid || hasConflict(conflictsFor(pid, s, work, skills, absences))) continue
    s.shift = { id: s.id, type_id: s.type.id, date: s.date, slot: s.slot, person_id: pid, notes: null, assigned_by: null, updated_at: '', deleted_at: null }
    out.push({ slot: slots[i], personId: pid })
  }
  return out
}

const ANIMAL_ORDER = ['Kühe', 'Schafe', 'Hühner']

/** Dienste nach Tierart gruppiert (Kühe, Schafe, Hühner, übrige alphabetisch, ohne Tierart zuletzt),
 * innerhalb der Gruppe nach sort_order. Die Gruppenfarbe ist die des ersten Dienstes. */
export function groupTypes<T extends Pick<DutyType, 'animal' | 'sort_order' | 'name' | 'color'>>(types: T[]): { animal: string | null; color: string | null; types: T[] }[] {
  const rank = (a: string | null) => {
    if (!a) return 1000
    const i = ANIMAL_ORDER.indexOf(a)
    return i >= 0 ? i : 100
  }
  const map = new Map<string, T[]>()
  for (const t of types) map.set(t.animal?.trim() || '', [...(map.get(t.animal?.trim() || '') ?? []), t])
  return [...map.entries()]
    .map(([a, list]) => {
      const sorted = [...list].sort((x, y) => x.sort_order - y.sort_order || x.name.localeCompare(y.name, 'de-CH'))
      return { animal: a || null, color: sorted[0]?.color ?? null, types: sorted }
    })
    .sort((x, y) => rank(x.animal) - rank(y.animal) || (x.animal ?? '').localeCompare(y.animal ?? '', 'de-CH'))
}

// --- Kalender (Abwesenheiten) --------------------------------------------------

/** Wochen eines Monats (Montag zuerst), Tage ausserhalb des Monats = null. month 1–12. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const first = `${year}-${String(month).padStart(2, '0')}-01`
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const cells: (string | null)[] = Array(weekdayIndex(first)).fill(null)
  for (let d = 1; d <= days; d++) cells.push(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
  while (cells.length % 7) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7))
}

/** Gewählte Tage zu zusammenhängenden Zeiträumen [von, bis] zusammenfassen. */
export function runsOf(dates: Iterable<string>): [string, string][] {
  const sorted = [...new Set(dates)].sort()
  const out: [string, string][] = []
  for (const d of sorted) {
    const last = out[out.length - 1]
    if (last && addDays(last[1], 1) === d) last[1] = d
    else out.push([d, d])
  }
  return out
}

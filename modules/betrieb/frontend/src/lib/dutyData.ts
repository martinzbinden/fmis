// Dienstplan laden und schreiben (schema/0026); Logik in lib/duty.ts.

import type { PGlite } from '@electric-sql/pglite'
import { getCurrentUserEmail, getViewedUserEmail } from '@fmis/core/auth'
import { softDeleteRow, upsertRow, upsertRows } from '../db/write'
import { isoDate } from './format'
import { shiftId, slotsFor, timeOn, type Slot } from './duty'
import type { DutyAbsence, DutyChange, DutyLocation, DutyCompanion, DutyPerson, DutyTask, DutyRequest, DutyRequestKind, DutyShift, DutySkill, DutyTemplate, DutyTemplateSlot, DutyType, DutyWeek, WorkAssignment } from '../types'
import { mondaysBetween, planWeek, templateSlotId, weekRowId, type PlanResult } from './dutyPlan'

export interface DutyData {
  people: DutyPerson[]
  types: DutyType[]
  skills: DutySkill[]
  absences: DutyAbsence[]
  shifts: DutyShift[]
  changes: DutyChange[]
  /** offene Anträge und die entschiedenen der letzten 30 Tage */
  requests: DutyRequest[]
  /** Standard-Wochenpläne (alle Versionen) und ihre Plätze */
  templates: DutyTemplate[]
  templateSlots: DutyTemplateSlot[]
  /** Status je Woche (Entwurf/bestätigt) */
  weeks: DutyWeek[]
  /** wer welche Arbeit aus dem Arbeitsplan macht */
  works: WorkAssignment[]
  /** Begleitung in Diensten und Arbeiten ausserhalb der Dienste (schema/0012) */
  companions: DutyCompanion[]
  tasks: DutyTask[]
  /** alle Personen samt inaktiven und gelöschten: Namen in vergangenen Diensten, Änderungen, Anträgen */
  allPeople?: DutyPerson[]
  /** alle Diensttypen samt gelöschten: vergangene Dienste zeigen (lib/duty.ts slotsFor) */
  allTypes?: DutyType[]
  /** Änderungen und entschiedene Anträge ohne Zeitgrenze geladen («ältere anzeigen») */
  history?: boolean
  /** Standorte der Übergabe (schema/0017), nach Reihenfolge */
  locations?: DutyLocation[]
}

const iso = (v: unknown) => isoDate(v)

/** Alles für den Zeitraum [from, to] (Dienste, Abwesenheiten, Änderungen der letzten 30 Tage).
 * `history`: Änderungen und entschiedene Anträge ohne Zeitgrenze. */
export async function loadDuty(pg: PGlite, from: string, to: string, history = false): Promise<DutyData> {
  const [allPeople, allTypes, skills, absences, shifts, changes, requests, templates, templateSlots, weeks, works, companions, tasks, locations] = await Promise.all([
    pg.query<DutyPerson>('select * from duty_people order by sort_order, name'),
    pg.query<DutyType>('select * from duty_types order by sort_order, start_time, name'),
    pg.query<DutySkill>('select * from duty_skills where deleted_at is null'),
    pg.query<DutyAbsence>('select * from duty_absences where deleted_at is null and to_date >= $1 and from_date <= $2 order by from_date', [from, to]),
    // auch die Dienste, um die es in offenen Anträgen geht (können ausserhalb des Zeitraums liegen)
    pg.query<DutyShift>(
      `select * from duty_shifts where deleted_at is null and (date between $1 and $2
         or date in (select date from duty_requests where deleted_at is null and status = 'offen' and date is not null)
         or date in (select other_date from duty_requests where deleted_at is null and status = 'offen' and other_date is not null))`,
      [from, to],
    ),
    pg.query<DutyChange>(`select * from duty_changes where deleted_at is null${history ? '' : " and changed_at > now() - interval '30 days'"} order by changed_at desc`),
    pg.query<DutyRequest>(`select * from duty_requests where deleted_at is null${history ? '' : " and (status = 'offen' or updated_at > now() - interval '30 days')"} order by updated_at desc`),
    pg.query<DutyTemplate>('select * from duty_templates where deleted_at is null order by valid_from desc'),
    pg.query<DutyTemplateSlot>('select * from duty_template_slots where deleted_at is null'),
    pg.query<DutyWeek>('select * from duty_weeks where deleted_at is null order by week_start'),
    pg.query<WorkAssignment>('select * from work_assignments where deleted_at is null and task_date between $1 and $2', [from, to]),
    pg.query<DutyCompanion>('select * from duty_companions where deleted_at is null and date between $1 and $2', [from, to]),
    pg.query<DutyTask>('select * from duty_tasks where deleted_at is null and date between $1 and $2 order by date, start_time nulls last, title', [from, to]),
    pg.query<DutyLocation>('select id, name, sort_order from duty_locations where deleted_at is null order by sort_order, name'),
  ])
  const types = allTypes.rows.map((t) => ({ ...t, duration_min: Number(t.duration_min) }))
  return {
    locations: locations.rows.map((l) => ({ ...l, sort_order: Number(l.sort_order) || 0 })),
    people: allPeople.rows.filter((p) => !p.deleted_at),
    types: types.filter((t) => !t.deleted_at),
    allPeople: allPeople.rows,
    allTypes: types,
    history,
    skills: skills.rows,
    absences: absences.rows.map((a) => ({ ...a, from_date: iso(a.from_date), to_date: iso(a.to_date), missing_since: a.missing_since ? iso(a.missing_since) : null })),
    shifts: shifts.rows.map((s) => ({ ...s, date: iso(s.date), slot: Number(s.slot) })),
    changes: changes.rows.map((c) => ({ ...c, date: iso(c.date), changed_at: (c.changed_at as unknown) instanceof Date ? (c.changed_at as unknown as Date).toISOString() : String(c.changed_at) })),
    requests: requests.rows.map((r) => ({
      ...r,
      date: r.date ? iso(r.date) : null,
      other_date: r.other_date ? iso(r.other_date) : null,
      from_date: r.from_date ? iso(r.from_date) : null,
      to_date: r.to_date ? iso(r.to_date) : null,
      decided_at: r.decided_at ? ((r.decided_at as unknown) instanceof Date ? (r.decided_at as unknown as Date).toISOString() : String(r.decided_at)) : null,
    })),
    templates: templates.rows.map((t) => ({ ...t, valid_from: iso(t.valid_from), cycle_weeks: Number(t.cycle_weeks) || 1 })),
    templateSlots: templateSlots.rows.map((s) => ({ ...s, week_no: Number(s.week_no), weekday: Number(s.weekday), slot: Number(s.slot) })),
    weeks: weeks.rows.map((w) => ({ ...w, week_start: iso(w.week_start) })),
    works: works.rows.map((w) => ({ ...w, task_date: iso(w.task_date) })),
    companions: companions.rows.map((c) => ({ ...c, date: iso(c.date) })),
    tasks: tasks.rows.map((t) => ({ ...t, date: iso(t.date), duration_min: t.duration_min == null ? null : Number(t.duration_min) })),
  }
}

/** Begleitung in einem Dienst (Tag × Dienst) eintragen oder entfernen. */
export async function setCompanion(d: DutyData, date: string, typeId: string, personId: string, on: boolean): Promise<void> {
  const existing = d.companions.filter((c) => c.date === date && c.type_id === typeId && c.person_id === personId)
  if (on && existing.length === 0)
    await upsertRow('duty_companions', { id: crypto.randomUUID(), date, type_id: typeId, person_id: personId, notes: null, assigned_by: getCurrentUserEmail(), deleted_at: null } as never)
  if (!on) for (const c of existing) await softDeleteRow('duty_companions', c.id)
}

export const saveTask = (t: Omit<DutyTask, 'updated_at' | 'deleted_at' | 'assigned_by'>) =>
  upsertRow('duty_tasks', { ...t, assigned_by: getCurrentUserEmail(), deleted_at: null } as never)
export const deleteTask = (id: string) => softDeleteRow('duty_tasks', id)

export type ChangeKind = DutyChange['kind']

/** Platz neu besetzen (personId null = leeren) und die Änderung protokollieren. */
export async function assignSlots(
  items: { slot: Slot; personId: string | null; kind?: ChangeKind; notes?: string | null; /** Hinweis am Dienst selbst (z.B. «Ersatz für …») */ shiftNote?: string | null }[],
): Promise<void> {
  if (!items.length) return
  const me = getCurrentUserEmail()
  const now = new Date().toISOString()
  const shifts: Record<string, unknown>[] = []
  const changes: Record<string, unknown>[] = []
  for (const { slot, personId, kind, notes, shiftNote } of items) {
    const from = slot.shift?.person_id ?? null
    if (from === personId) continue
    shifts.push({
      id: slot.id,
      type_id: slot.type.id,
      date: slot.date,
      slot: slot.slot,
      person_id: personId,
      notes: shiftNote !== undefined ? shiftNote : (slot.shift?.notes ?? null),
      assigned_by: me,
      deleted_at: personId ? null : now,
    })
    // Protokoll nur für Änderungen an besetzten Diensten (Tausch, Abgabe,
    // Entfernen) — Ersteinteilungen wären nur Rauschen
    if (from) changes.push({
      id: crypto.randomUUID(),
      shift_id: slot.id,
      date: slot.date,
      type_id: slot.type.id,
      from_person: from,
      to_person: personId,
      kind: kind ?? (personId ? (from ? 'tausch' : 'einteilen') : 'entfernt'),
      changed_by: me,
      changed_at: now,
      notes: notes ?? null,
      deleted_at: null,
    })
  }
  await upsertRows('duty_shifts', shifts as never)
  await upsertRows('duty_changes', changes as never)
}

export const savePerson = (p: Omit<DutyPerson, 'updated_at' | 'deleted_at'>) => upsertRow('duty_people', { ...p, deleted_at: null } as never)
export const deletePerson = (id: string) => softDeleteRow('duty_people', id)
export const saveType = (t: Omit<DutyType, 'updated_at' | 'deleted_at'>) => upsertRow('duty_types', { ...t, deleted_at: null } as never)
export const deleteType = (id: string) => softDeleteRow('duty_types', id)

export async function setSkill(skills: DutySkill[], personId: string, typeId: string, on: boolean): Promise<void> {
  const existing = skills.find((s) => s.person_id === personId && s.type_id === typeId)
  if (on && !existing) await upsertRow('duty_skills', { id: crypto.randomUUID(), person_id: personId, type_id: typeId, deleted_at: null } as never)
  if (!on && existing) await softDeleteRow('duty_skills', existing.id)
}

/** Fähigkeiten in einem Zug setzen (Matrix): `wanted` = «personId|typeId» aller, die es künftig können. */
export async function saveSkills(skills: DutySkill[], wanted: Set<string>): Promise<void> {
  const live = skills.filter((s) => !s.deleted_at)
  const have = new Set(live.map((s) => `${s.person_id}|${s.type_id}`))
  const now = new Date().toISOString()
  const removed = live.filter((s) => !wanted.has(`${s.person_id}|${s.type_id}`)).map((s) => ({ id: s.id, person_id: s.person_id, type_id: s.type_id, deleted_at: now }))
  const added = [...wanted]
    .filter((k) => !have.has(k))
    .map((k) => {
      const [person_id, type_id] = k.split('|')
      return { id: crypto.randomUUID(), person_id, type_id, deleted_at: null }
    })
  await upsertRows('duty_skills', [...removed, ...added] as never)
}

export const saveAbsence = (a: Omit<DutyAbsence, 'updated_at' | 'deleted_at' | 'created_by' | 'source' | 'import_key' | 'missing_since'> & { created_by?: string | null }) =>
  upsertRow('duty_absences', { source: null, import_key: null, missing_since: null, ...a, created_by: a.created_by ?? getCurrentUserEmail(), deleted_at: null } as never)
export const deleteAbsence = (id: string) => softDeleteRow('duty_absences', id)

/** Person zum angemeldeten Konto (über die E-Mail). */
export function me(people: DutyPerson[]): DutyPerson | null {
  const email = (getViewedUserEmail() ?? '').toLowerCase()
  return people.find((p) => p.email && p.email.toLowerCase() === email) ?? null
}


// --- Freiwünsche und Vorschläge (schema/0004) -------------------------------
// Mitarbeitende stellen Anträge, das Büro entscheidet. Erst die Bestätigung
// ändert den Plan (assignSlots / saveAbsence) — der Server lässt Mitarbeitende
// nur in duty_requests schreiben (modules/betrieb/backend/app/sync.py).

type RequestInput = Pick<DutyRequest, 'kind' | 'person_id'> &
  Partial<Pick<DutyRequest, 'shift_id' | 'date' | 'type_id' | 'to_person' | 'other_shift_id' | 'other_date' | 'other_type_id' | 'from_date' | 'to_date' | 'notes' | 'absence_kind'>>

const emptyRequest = (): Omit<DutyRequest, 'id' | 'kind' | 'person_id' | 'updated_at'> => ({
  shift_id: null, date: null, type_id: null, to_person: null, other_shift_id: null, other_date: null, other_type_id: null,
  from_date: null, to_date: null, notes: null, status: 'offen', decided_by: null, decided_at: null, decision_note: null,
  created_by: null, deleted_at: null, absence_kind: null, counter_status: null, counter_at: null,
})

/** Antrag stellen. Abgabe/Tausch an eine bestimmte Person braucht deren Zustimmung (counter_status 'offen'). */
export const saveRequest = (r: RequestInput) =>
  upsertRow('duty_requests', {
    ...emptyRequest(),
    ...r,
    counter_status: r.to_person && (r.kind === 'tausch' || r.kind === 'abgabe') ? 'offen' : null,
    id: crypto.randomUUID(),
    created_by: getCurrentUserEmail(),
  } as never)

/** Als Gegenpartei zustimmen oder ablehnen. Bei Zustimmung führt der Server den Tausch aus. */
export const respondRequest = (r: DutyRequest, agree: boolean) =>
  upsertRow('duty_requests', { ...r, counter_status: agree ? 'zugestimmt' : 'abgelehnt', counter_at: new Date().toISOString() } as never)

/** Eigenen offenen Antrag zurückziehen. */
export const withdrawRequest = (r: DutyRequest) =>
  upsertRow('duty_requests', { ...r, status: 'zurueckgezogen' as const } as never)

/** Platz aus Typ, Datum und fester Platz-id wiederfinden (der Platz hat evtl. noch keine Zeile in duty_shifts). */
export function slotById(types: DutyType[], shifts: DutyShift[], typeId: string | null, date: string | null, id: string | null): Slot | null {
  if (!typeId || !date || !id) return null
  const type = types.find((t) => t.id === typeId)
  if (!type) return null
  for (let i = 0; i < 20; i++) {
    if (shiftId(type.id, date, i) === id) return slotsFor([type], shifts, [date]).find((s) => s.slot === i) ?? { type: { ...type, ...timeOn(type, date) }, date, slot: i, id, shift: null }
  }
  return null
}

export interface RequestCheck {
  /** Antrag lässt sich so noch umsetzen */
  ok: boolean
  /** Sätze für die Anzeige: was gilt aktuell / warum nicht mehr */
  notes: string[]
}

/** Ist der Antrag noch umsetzbar? Der Plan kann sich seit dem Antrag geändert haben. */
export function checkRequest(d: DutyData, r: DutyRequest): RequestCheck {
  const notes: string[] = []
  if (r.kind === 'wunsch') return { ok: !!(r.from_date && r.to_date), notes }
  const mine = slotById(d.types, d.shifts, r.type_id, r.date, r.shift_id)
  if (!mine) return { ok: false, notes: ['Der Dienst ist nicht mehr vorhanden.'] }
  if (mine.shift?.person_id !== r.person_id) notes.push('Der Dienst gehört nicht mehr dieser Person.')
  if (r.kind === 'tausch') {
    const other = slotById(d.types, d.shifts, r.other_type_id, r.other_date, r.other_shift_id)
    if (!other || !r.to_person) notes.push('Der Gegen-Dienst fehlt.')
    else if (other.shift?.person_id !== r.to_person) notes.push('Der Gegen-Dienst gehört nicht mehr der Tauschperson.')
  }
  return { ok: notes.length === 0, notes }
}

/** Antrag entscheiden. Bestätigen setzt ihn im Plan um (nur wenn checkRequest ok). */
export async function decideRequest(d: DutyData, r: DutyRequest, decision: 'bestaetigt' | 'abgelehnt', note?: string): Promise<void> {
  if (decision === 'bestaetigt') {
    const check = checkRequest(d, r)
    if (!check.ok) throw new Error(check.notes.join(' ') || 'Antrag nicht mehr umsetzbar')
    if (r.kind === 'wunsch') {
      const kind = r.absence_kind ?? 'frei'
      const label = kind === 'frei' ? 'Freiwunsch' : 'Antrag'
      await saveAbsence({ id: crypto.randomUUID(), person_id: r.person_id, from_date: r.from_date!, to_date: r.to_date!, kind, notes: r.notes ? `${label}: ${r.notes}` : label })
    } else {
      const mine = slotById(d.types, d.shifts, r.type_id, r.date, r.shift_id)!
      if (r.kind === 'abgabe') {
        await assignSlots([{ slot: mine, personId: r.to_person ?? null, kind: 'abgabe', notes: r.notes }])
      } else {
        const other = slotById(d.types, d.shifts, r.other_type_id, r.other_date, r.other_shift_id)!
        await assignSlots([
          { slot: mine, personId: r.to_person, kind: 'tausch', notes: r.notes },
          { slot: other, personId: r.person_id, kind: 'tausch', notes: r.notes },
        ])
      }
    }
  }
  await upsertRow('duty_requests', {
    ...r,
    status: decision,
    decided_by: getCurrentUserEmail(),
    decided_at: new Date().toISOString(),
    decision_note: note?.trim() || null,
  } as never)
}

export type { DutyRequestKind }

// --- Standard-Wochenpläne (schema/0006) ---------------------------------------

export const saveTemplate = (t: Omit<DutyTemplate, 'updated_at' | 'deleted_at'>) => upsertRow('duty_templates', { ...t, deleted_at: null } as never)
export const deleteTemplate = (id: string) => softDeleteRow('duty_templates', id)

/** Person für einen Platz der Vorlage setzen (null = offen). */
export function setTemplateSlot(templateId: string, weekNo: number, weekday: number, typeId: string, slot: number, personId: string | null) {
  return upsertRow('duty_template_slots', {
    id: templateSlotId(templateId, weekNo, weekday, typeId, slot),
    template_id: templateId,
    week_no: weekNo,
    weekday,
    type_id: typeId,
    slot,
    person_id: personId,
    deleted_at: null,
  } as never)
}

/** Neue Version ab Datum: kopiert Plätze einer bestehenden Vorlage (die alte bleibt erhalten). */
export async function copyTemplate(d: DutyData, sourceId: string | null, name: string, validFrom: string, cycleWeeks?: number): Promise<string> {
  const src = sourceId ? d.templates.find((t) => t.id === sourceId) : null
  const id = crypto.randomUUID()
  const cycle = cycleWeeks ?? src?.cycle_weeks ?? 1
  await saveTemplate({ id, name, valid_from: validFrom, cycle_weeks: cycle, notes: null })
  const rows = d.templateSlots
    .filter((s) => src && s.template_id === src.id && s.week_no < cycle && s.person_id)
    .map((s) => ({
      id: templateSlotId(id, s.week_no, s.weekday, s.type_id, s.slot),
      template_id: id,
      week_no: s.week_no,
      weekday: s.weekday,
      type_id: s.type_id,
      slot: s.slot,
      person_id: s.person_id,
      deleted_at: null,
    }))
  await upsertRows('duty_template_slots', rows as never)
  return id
}

/** Vorlage aus einer eingeteilten Woche (eine Zykluswoche). */
export async function templateFromWeek(weekSlots: { weekday: number; type_id: string; slot: number; person_id: string }[], name: string, validFrom: string): Promise<string> {
  const id = crypto.randomUUID()
  await saveTemplate({ id, name, valid_from: validFrom, cycle_weeks: 1, notes: null })
  await upsertRows(
    'duty_template_slots',
    weekSlots.map((s) => ({ id: templateSlotId(id, 0, s.weekday, s.type_id, s.slot), template_id: id, week_no: 0, ...s, deleted_at: null })) as never,
  )
  return id
}

/** Dienste einer Woche aus der Datenbank (die Wochen können ausserhalb des geladenen Zeitraums liegen). */
async function shiftsOfWeek(pg: PGlite, monday: string): Promise<DutyShift[]> {
  const { rows } = await pg.query<DutyShift>(
    "select * from duty_shifts where deleted_at is null and date between $1::date and $1::date + 6",
    [monday],
  )
  return rows.map((s) => ({ ...s, date: iso(s.date), slot: Number(s.slot) }))
}

async function absencesOfWeek(pg: PGlite, monday: string): Promise<DutyAbsence[]> {
  const { rows } = await pg.query<DutyAbsence>(
    'select * from duty_absences where deleted_at is null and to_date >= $1::date and from_date <= $1::date + 6',
    [monday],
  )
  return rows.map((a) => ({ ...a, from_date: iso(a.from_date), to_date: iso(a.to_date) }))
}

async function applyPlan(r: PlanResult): Promise<void> {
  await assignSlots(r.assignments.map((a) => ({ slot: a.slot, personId: a.personId, kind: 'einteilen', shiftNote: a.note, notes: a.note })))
}

/** Fehlende Wochen von..bis als Entwurf aus der Vorlage erzeugen. Bestehende Wochen bleiben, wie sie sind.
 * Gibt je Woche die Plätze zurück, für die niemand frei war. */
export async function generateWeeks(pg: PGlite, d: DutyData, fromMonday: string, toMonday: string): Promise<{ created: number; unfilled: string[] }> {
  const have = new Set(d.weeks.map((w) => w.week_start))
  let created = 0
  const unfilled: string[] = []
  for (const monday of mondaysBetween(fromMonday, toMonday)) {
    if (have.has(monday)) continue
    const r = planWeek({ monday, types: d.types, templates: d.templates, templateSlots: d.templateSlots, shifts: await shiftsOfWeek(pg, monday), people: d.people, skills: d.skills, absences: await absencesOfWeek(pg, monday) })
    await applyPlan(r)
    await upsertRow('duty_weeks', { id: weekRowId(monday), week_start: monday, status: 'entwurf', generated_at: new Date().toISOString(), confirmed_by: null, confirmed_at: null, notes: null, deleted_at: null } as never)
    created++
    unfilled.push(...r.unfilled)
  }
  return { created, unfilled }
}

/** Woche an die Abwesenheiten anpassen: offene Plätze aus der Vorlage füllen, Abwesende ersetzen. */
export async function adjustWeek(pg: PGlite, d: DutyData, monday: string): Promise<{ changed: number; unfilled: string[] }> {
  const r = planWeek({ monday, types: d.types, templates: d.templates, templateSlots: d.templateSlots, shifts: await shiftsOfWeek(pg, monday), people: d.people, skills: d.skills, absences: await absencesOfWeek(pg, monday), adjustExisting: true })
  await applyPlan(r)
  return { changed: r.assignments.length, unfilled: r.unfilled }
}

/** Woche bestätigen (oder zurück auf Entwurf). */
export async function setWeekStatus(d: DutyData, monday: string, status: 'entwurf' | 'bestaetigt'): Promise<void> {
  const w = d.weeks.find((x) => x.week_start === monday)
  await upsertRow('duty_weeks', {
    id: w?.id ?? weekRowId(monday),
    week_start: monday,
    status,
    generated_at: w?.generated_at ?? null,
    confirmed_by: status === 'bestaetigt' ? getCurrentUserEmail() : null,
    confirmed_at: status === 'bestaetigt' ? new Date().toISOString() : null,
    notes: w?.notes ?? null,
    deleted_at: null,
  } as never)
}

// --- Arbeiten aus dem Arbeitsplan (schema/0009) --------------------------------

/** Person für eine geplante Arbeit setzen (null = niemand). Eine Zeile je Arbeit (feste id aus dem Schlüssel). */
export const assignWork = (taskKey: string, date: string, personId: string | null) =>
  upsertRow('work_assignments', { id: shiftId(`work|${taskKey}`, date, 0), task_key: taskKey, task_date: date, person_id: personId, notes: null, deleted_at: null } as never)


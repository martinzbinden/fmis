import { useEffect, useMemo, useRef, useState, type Ref } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { API_URL, getToken } from '@fmis/core/auth'
import { useHasPermission } from '@fmis/core/AuthContext'
import { useQuery } from '../hooks/useQuery'
import { useStored } from '../components/DriveAssist'
import { absenceOn, addDays, localToday as todayIso, conflictsFor, copyFromPrevious, DEFAULT_SUMMER, endTime, groupTypes, hasConflict, isAreaOnly, hhmm, isoWeek, mondayOf, parseTimes, personLabel, slotsFor, stringifyTimes, suggest, typeLabel, typeSuffix, weekDates, type Block, type DayTime, type SeasonTimes, type Slot, timeText } from '../lib/duty'
import TimeStrip, { TimeAxis } from '../components/TimeStrip'
import Planning, { OfficeBar } from '../components/DutyPlanning'
import AbsenceCalendar from '../components/AbsenceCalendar'
import AbsenceGaps from '../components/AbsenceGaps'
import AbsenceDialog, { mayEditAbsence } from '../components/AbsenceDialog'
import HandoverHistory from '../components/HandoverHistory'
import NumberInput from '@fmis/core/NumberInput'
import HandoverList from '../components/HandoverList'
import HandoverForm from '../components/HandoverForm'
import { createAreaType, loadHandover, partOfTime, removeLocation, reorderLocations, saveLocation, setTypeLocations, shiftCards, typeLocation, type Shift } from '../lib/handover'
import { cardChoices, shiftLink, wholeLabel } from '../lib/shiftView'
import { isoDate } from '../lib/format'
import { absencePartner, pairChanges } from '../lib/vacationPlan'
import { GENERATE_AHEAD_WEEKS, weekStates } from '../lib/dutyPlan'
import { getSyncedDb } from '../db/access'
import { syncClient } from '../db/sync'
import PlanCreateDialog from '../components/PlanCreateDialog'
import { loadPlan, type PlanTask } from '../lib/workPlan'
import { adjustWeek, assignWork, respondRequest, saveSkills, setWeekStatus, assignSlots, checkRequest, decideRequest, deletePerson, deleteType, loadDuty, me, saveAbsence, savePerson, saveRequest, saveType, setSkill, withdrawRequest, setCompanion, saveTask, deleteTask, type DutyData } from '../lib/dutyData'
import type { DutyAbsence, DutyAbsenceKind, DutyLocation, DutyPerson, DutyRequest, DutyRequestStatus, DutyTask, DutyType } from '../types'
import Modal from '../components/Modal'
import { errorText } from '@fmis/core/toast'
import { undoAction } from '@fmis/core/undo'
import PageTitle from '@fmis/core/PageTitle'

type Tab = 'woche' | 'meine' | 'antraege' | 'abwesend' | 'planung' | 'einstellungen'
const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
const KIND: Record<DutyAbsenceKind, string> = { ferien: 'Ferien', frei: 'frei', krank: 'krank', kurs: 'Kurs', schule: 'Schule', andere: 'abwesend' }
const SEEN_KEY = 'wiesenjournal_duty_changes_seen'
const dm = (iso: string) => `${DAYS[(new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7]} ${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`
const field = 'min-h-11 rounded-lg border border-gray-300 px-2 py-1.5 text-sm'
const btn = 'min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm active:bg-gray-100 disabled:opacity-40'

/** Dienstname mit der Tierart voran, in der Farbe des Dienstes. */
function TypeName({ t }: { t: Pick<DutyType, 'name' | 'animal' | 'color'> & Partial<Pick<DutyType, 'active' | 'deleted_at'>> }) {
  const suffix = t.active === undefined ? '' : typeSuffix({ active: t.active, deleted_at: t.deleted_at ?? null })
  return (
    <>
      {t.animal?.trim() && (
        <b className="mr-1" style={{ color: t.color ?? undefined }}>
          {t.animal.trim()} ·
        </b>
      )}
      {t.name}
      {suffix && <span className="text-gray-500">{suffix}</span>}
    </>
  )
}

/** Name der Person, auch wenn sie inzwischen ausgetreten oder gelöscht ist (vergangene Dienste, Änderungen). */
function personName(d: DutyData, id: string | null | undefined) {
  if (!id) return '–'
  return personLabel((d.allPeople ?? d.people).find((p) => p.id === id))
}

/** Person zur id samt gelöschten (für die Auswahl eines schon eingeteilten Dienstes). */
const anyPerson = (d: DutyData, id: string) => (d.allPeople ?? d.people).find((p) => p.id === id)

/** Dienstname zur id, auch für inaktive und gelöschte Diensttypen. */
function typeNameOf(d: DutyData, id: string | null) {
  const t = (d.allTypes ?? d.types).find((x) => x.id === id)
  return t ? `${typeLabel(t)}${typeSuffix(t)}` : 'Dienst'
}

/** Ein Platz im Wochenplan: Zeit, Dienst, Person (nur Befähigte), Warnungen. */
function SlotRow({ s, d, all, canWrite }: { s: Slot; d: DutyData; all: Slot[]; canWrite: boolean }) {
  const pid = s.shift?.person_id ?? null
  const c = pid ? conflictsFor(pid, s, all, d.skills, d.absences) : null
  const skilled = d.people.filter((p) => p.active && d.skills.some((k) => k.person_id === p.id && k.type_id === s.type.id))
  const options = pid && !skilled.some((p) => p.id === pid) ? [...skilled, anyPerson(d, pid)!].filter(Boolean) : skilled
  return (
    <li data-dienst={s.id} className={`flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 ${!pid ? 'bg-red-50' : ''}`}>
      <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: s.type.color ?? '#64748b' }} />
      {/* am Handy die Zeit über dem Namen; die Mindestbreite lässt die Auswahl umbrechen, statt den Namen zu überdecken */}
      <span className="min-w-[6.5rem] flex-1 sm:flex sm:items-center sm:gap-2">
        <span className="block text-xs tabular-nums text-gray-500 sm:w-24 sm:shrink-0">{timeText(s.type)}</span>
        <span className="block min-w-0 break-words text-sm text-gray-800 sm:flex-1">
          <TypeName t={s.type} />
        </span>
      </span>
      {canWrite ? (
        <select
          value={pid ?? ''}
          aria-label={`${typeLabel(s.type)} ${dm(s.date)}`}
          onChange={(e) => void assignSlots([{ slot: s, personId: e.target.value || null }])}
          className={`${field} min-h-11 max-w-[10rem] sm:min-h-0 sm:max-w-[11rem] ${!pid ? 'border-red-400 text-red-700' : c && hasConflict(c) ? 'border-amber-500' : ''}`}
        >
          <option value="">— offen —</option>
          {options.map((p) => {
            const cc = conflictsFor(p.id, s, all, d.skills, d.absences)
            const why = cc.absent ? ` (${KIND[cc.absent.kind]})` : cc.overlap.length ? ' (gleichzeitig)' : ''
            return (
              <option key={p.id} value={p.id}>
                {personLabel(p)}
                {why}
              </option>
            )
          })}
        </select>
      ) : (
        <span className={`text-sm font-medium ${pid ? 'text-gray-800' : 'text-red-700'}`}>{pid ? personName(d, pid) : 'offen'}</span>
      )}
      {d.requests.some((r) => r.status === 'offen' && (r.shift_id === s.id || r.other_shift_id === s.id)) && (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Antrag offen</span>
      )}
      {c && hasConflict(c) && (
        <span className="w-full pl-5 text-xs text-amber-800">
          ⚠ {[c.absent && `${personName(d, pid)} ist ${KIND[c.absent.kind]}`, c.overlap.length && `gleichzeitig: ${c.overlap.join(', ')}`, c.unskilled && 'nicht als befähigt eingetragen'].filter(Boolean).join(' · ')}
        </span>
      )}
    </li>
  )
}

/** Ein Platz in der Kalenderansicht: Person (Büro: Auswahl), rot = offen, gelb = Konflikt. */
function SlotCell({ s, d, all, canWrite }: { s: Slot; d: DutyData; all: Slot[]; canWrite: boolean }) {
  const pid = s.shift?.person_id ?? null
  const c = pid ? conflictsFor(pid, s, all, d.skills, d.absences) : null
  const warn = !!c && hasConflict(c)
  const why = c && warn ? [c.absent && `${personName(d, pid)} ist ${KIND[c.absent.kind]}`, c.overlap.length && `gleichzeitig: ${c.overlap.join(', ')}`, c.unskilled && 'nicht befähigt'].filter(Boolean).join(' · ') : ''
  const pending = d.requests.some((r) => r.status === 'offen' && (r.shift_id === s.id || r.other_shift_id === s.id))
  const tone = !pid ? 'border-red-300 bg-red-50 text-red-800' : warn ? 'border-amber-500 bg-amber-50' : 'border-gray-200 bg-white'
  const skilled = d.people.filter((p) => p.active && d.skills.some((k) => k.person_id === p.id && k.type_id === s.type.id))
  const options = pid && !skilled.some((p) => p.id === pid) ? [...skilled, anyPerson(d, pid)!].filter(Boolean) : skilled
  return (
    <div data-dienst={s.id} className={`rounded border px-1 py-0.5 ${tone}`} title={[why, s.shift?.notes].filter(Boolean).join(' · ') || undefined}>
      {canWrite ? (
        <select value={pid ?? ''} onChange={(e) => void assignSlots([{ slot: s, personId: e.target.value || null }])} className="w-full bg-transparent text-xs" aria-label={`${typeLabel(s.type)} ${dm(s.date)}`}>
          <option value="">— offen —</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {personLabel(p)}
            </option>
          ))}
        </select>
      ) : (
        <span className={`block truncate text-xs ${pid ? 'font-medium text-gray-800' : ''}`}>{pid ? personName(d, pid) : 'offen'}</span>
      )}
      {(s.shift?.notes || pending || warn) && (
        <span className="block truncate text-[10px] leading-tight text-amber-800">{[pending && 'Antrag offen', warn && '⚠', s.shift?.notes].filter(Boolean).join(' · ')}</span>
      )}
    </div>
  )
}

/** Eine geplante Arbeit aus dem Arbeitsplan: wer sie macht (Büro: Auswahl). */
function WorkCell({ task, d, canWrite }: { task: PlanTask; d: DutyData; canWrite: boolean }) {
  const a = d.works.find((w) => w.task_key === task.key)
  const pid = a?.person_id ?? null
  const away = pid ? absenceOn(pid, task.date, d.absences) : null
  const area = task.items.reduce((s, i) => s + (i.area_a ?? 0), 0)
  return (
    <div className={`rounded border px-1 py-0.5 ${away ? 'border-amber-500 bg-amber-50' : 'border-violet-200 bg-violet-50'}`} title={away ? `${personName(d, pid)} ist ${KIND[away.kind]}` : undefined}>
      <Link to="/betrieb/arbeitsplan" className="block truncate text-[11px] font-medium text-violet-900 underline-offset-2 hover:underline">
        🚜 {task.title}
      </Link>
      <span className="block truncate text-[10px] text-gray-500">
        {task.items.length} {task.items.length === 1 ? 'Parzelle' : 'Parzellen'}
        {area ? ` · ${(area / 100).toFixed(1)} ha` : ''}
      </span>
      {canWrite ? (
        <select value={pid ?? ''} onChange={(e) => void assignWork(task.key, task.date, e.target.value || null)} className="w-full bg-transparent text-xs" aria-label={`${task.title}: wer`}>
          <option value="">— niemand —</option>
          {d.people
            .filter((p) => p.active)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      ) : (
        <span className="block truncate text-xs">{pid ? personName(d, pid) : 'noch niemand'}</span>
      )}
    </div>
  )
}

/** Begleitung im Dienst (Praktikum, Schnupperlehre): zählt nicht als Besetzung. */
function Companions({ d, date, typeId, mainIds, canWrite, list = false }: { d: DutyData; date: string; typeId: string; mainIds: (string | null | undefined)[]; canWrite: boolean; /** Ansicht «Liste» (Handy): grössere Tippziele */ list?: boolean }) {
  const here = d.companions.filter((c) => c.date === date && c.type_id === typeId)
  // Begleitende zuerst, dann alle anderen Aktiven, die nicht schon im Dienst sind
  const options = d.people
    .filter((p) => p.active && !mainIds.includes(p.id) && !here.some((c) => c.person_id === p.id))
    .sort((a, b) => Number(b.companion) - Number(a.companion))
  return (
    <>
      {here.map((c) => {
        const away = absenceOn(c.person_id, date, d.absences)
        return (
          <div
            key={c.id}
            className={`flex items-center gap-0.5 rounded border border-dashed px-1 ${list ? 'text-sm' : 'text-[11px]'} ${away ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-teal-500 bg-teal-50 text-teal-900'}`}
            title={away ? `${personName(d, c.person_id)} ist ${KIND[away.kind]}` : 'begleitet, zählt nicht als Besetzung'}
          >
            <span className="min-w-0 flex-1 truncate">🤝 {personName(d, c.person_id)}</span>
            {canWrite && (
              <button type="button" onClick={() => void setCompanion(d, date, typeId, c.person_id, false)} className={list ? 'min-h-10 min-w-10 text-gray-500' : 'px-0.5 text-gray-500 touch:min-w-11'} aria-label={`Begleitung ${personName(d, c.person_id)} entfernen`}>
                ✕
              </button>
            )}
          </div>
        )
      })}
      {/* nur, wenn jemand als begleitend geführt ist (Einstellungen → Personen) — sonst wäre jedes Feld voll */}
      {canWrite && options.some((p) => p.companion) && (
        <select
          value=""
          onChange={(e) => e.target.value && void setCompanion(d, date, typeId, e.target.value, true)}
          className={list ? 'min-h-10 rounded-lg border border-dashed border-gray-300 bg-white px-2 text-sm text-gray-600' : 'w-full rounded border border-dashed border-gray-300 bg-transparent text-[10px] text-gray-500'}
          aria-label={`Begleitung ${dm(date)}`}
        >
          <option value="">+ Begleitung</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.companion ? '🤝 ' : ''}
              {p.name}
            </option>
          ))}
        </select>
      )}
    </>
  )
}

/** Arbeit ausserhalb der Dienste: Uhrzeit (falls gesetzt), Titel, Person. */
function TaskChip({ t, d, onOpen, list = false }: { t: DutyTask; d: DutyData; onOpen: (() => void) | null; list?: boolean }) {
  const away = t.person_id ? absenceOn(t.person_id, t.date, d.absences) : null
  const body = (
    <>
      <span className={`block truncate font-medium text-sky-900 ${list ? 'text-sm' : 'text-[11px]'}`}>
        {t.start_time ? `${t.start_time} ` : ''}
        {t.title}
      </span>
      <span className={`block truncate ${list ? 'text-xs' : 'text-[10px]'} ${t.person_id ? 'text-gray-600' : 'text-red-700'}`}>{t.person_id ? personName(d, t.person_id) : 'offen'}</span>
    </>
  )
  const cls = `block w-full rounded border px-1 py-0.5 text-left ${list ? 'min-h-11' : ''} ${away ? 'border-amber-500 bg-amber-50' : 'border-sky-200 bg-sky-50'}`
  const title = [away && `${personName(d, t.person_id)} ist ${KIND[away.kind]}`, t.notes].filter(Boolean).join(' · ') || undefined
  return onOpen ? (
    <button type="button" onClick={onOpen} className={cls} title={title}>
      {body}
    </button>
  ) : (
    <div className={cls} title={title}>
      {body}
    </div>
  )
}

/** Arbeit erfassen oder ändern: Titel, Person, Uhrzeit und Dauer (beides freiwillig), Notiz. */
function TaskDialog({ d, date, task, onClose }: { d: DutyData; date: string; task: DutyTask | null; onClose: () => void }) {
  const [f, setF] = useState({
    title: task?.title ?? '',
    person_id: task?.person_id ?? '',
    date: task?.date ?? date,
    start_time: task?.start_time ?? '',
    duration_min: task?.duration_min != null ? String(task.duration_min) : '',
    notes: task?.notes ?? '',
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const people = d.people.filter((p) => p.active || p.id === task?.person_id)
  async function save() {
    if (!f.title.trim()) return setError('Was ist zu tun?')
    setBusy(true)
    try {
      await saveTask({
        id: task?.id ?? crypto.randomUUID(),
        date: f.date,
        title: f.title.trim(),
        person_id: f.person_id || null,
        start_time: f.start_time || null,
        duration_min: f.duration_min ? Math.max(5, Math.round(Number(f.duration_min))) : null,
        notes: f.notes.trim() || null,
      })
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={task ? 'Arbeit ändern' : 'Arbeit ausserhalb der Dienste'} onClose={onClose}>
      <div className="space-y-2 text-sm">
        <input className={`${field} w-full text-base`} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Was, z.B. Zaun Weide Nord flicken" autoFocus />
        <select className={`${field} w-full`} value={f.person_id} onChange={(e) => setF({ ...f, person_id: e.target.value })} aria-label="Person">
          <option value="">— offen —</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.companion ? '🤝 ' : ''}
              {p.name}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" className={field} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} aria-label="Datum" />
          <input type="time" className={field} value={f.start_time} onChange={(e) => setF({ ...f, start_time: e.target.value })} aria-label="Beginn (freiwillig)" />
          <label className="flex items-center gap-1 text-gray-600">
            <NumberInput step={15} className={`${field} w-20`} value={f.duration_min} onChange={(e) => setF({ ...f, duration_min: e.target.value })} aria-label="Dauer in Minuten" /> Min.
          </label>
        </div>
        <p className="text-xs text-gray-500">Ohne Uhrzeit: irgendwann am Tag (im Kalender-Abo als ganzer Tag). Ohne Dauer: 1 Stunde.</p>
        <textarea className={`${field} w-full`} rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Notiz (freiwillig)" />
        {error && <p className="text-red-700">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void save()} className="min-h-11 flex-1 rounded-lg bg-brand-700 px-3 font-semibold text-white disabled:opacity-50">
            Speichern
          </button>
          {task && (
            <button type="button" disabled={busy} onClick={() => void deleteTask(task.id).then(onClose)} className="min-h-11 rounded-lg border border-red-300 px-3 text-red-700 touch:ml-2">
              Löschen
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}

/** Wochenkalender: Dienste (nach Tierart) × Wochentage. */
function WeekGrid({ d, dates, slots, canWrite, tasks, onAddWork, onEditTask }: { d: DutyData; dates: string[]; slots: Slot[]; canWrite: boolean; tasks: PlanTask[]; onAddWork: ((date: string) => void) | null; onEditTask: ((date: string, task: DutyTask | null) => void) | null }) {
  // auch inaktive/gelöschte Diensttypen, wenn die Woche noch gespeicherte Dienste davon hat
  const rows = groupTypes([...new Map(slots.map((s) => [s.type.id, s.type])).values()]).flatMap((g) => g.types)
  const setTaskEdit = (x: { date: string; task: DutyTask | null }) => onEditTask?.(x.date, x.task)
  return (
    <div className="overflow-x-auto rounded-xl border bg-white">
      <table className="w-full min-w-[42rem] table-fixed text-sm">
        <thead>
          <tr className="bg-gray-50">
            <th className="sticky left-0 z-10 w-32 bg-gray-50 px-2 py-1 text-left text-xs font-semibold text-gray-500">Dienst</th>
            {dates.map((date) => (
              <th key={date} className={`px-1 py-1 text-xs font-semibold ${date === todayIso() ? 'text-brand-700' : 'text-gray-700'}`}>
                {dm(date)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} className="border-t align-top">
              <td className="sticky left-0 z-10 bg-white px-2 py-1 text-xs leading-tight">
                <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: t.color ?? '#64748b' }} />
                <TypeName t={t} />
              </td>
              {dates.map((date) => {
                const here = slots.filter((s) => s.type.id === t.id && s.date === date)
                return (
                  <td key={date} className={`px-0.5 py-0.5 ${date === todayIso() ? 'bg-brand-50' : ''}`}>
                    {here.length ? (
                      <div className="space-y-0.5">
                        <div className="text-[10px] tabular-nums leading-tight text-gray-500">{timeText(here[0].type)}</div>
                        {here.map((s) => (
                          <SlotCell key={s.id} s={s} d={d} all={slots} canWrite={canWrite} />
                        ))}
                        <Companions d={d} date={date} typeId={t.id} mainIds={here.map((s) => s.shift?.person_id)} canWrite={canWrite} />
                      </div>
                    ) : (
                      <span className="block text-center text-xs text-gray-300">–</span>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
          {(tasks.length > 0 || onAddWork) && (
            <tr className="border-t-2 border-violet-200 align-top">
              <td className="sticky left-0 z-10 bg-white px-2 py-1 text-xs leading-tight">
                <b className="text-violet-800">Arbeiten</b>
                <span className="block text-[10px] text-gray-500">aus dem Arbeitsplan</span>
              </td>
              {dates.map((date) => (
                <td key={date} className="space-y-0.5 px-0.5 py-0.5">
                  {tasks
                    .filter((t) => t.date === date)
                    .map((t) => (
                      <WorkCell key={t.key} task={t} d={d} canWrite={canWrite} />
                    ))}
                  {onAddWork && (
                    <button type="button" onClick={() => onAddWork(date)} className="min-h-10 w-full rounded border border-dashed border-violet-300 py-0.5 text-[11px] text-violet-700" aria-label={`Arbeit am ${dm(date)} planen`}>
                      + Arbeit
                    </button>
                  )}
                </td>
              ))}
            </tr>
          )}
          <tr className="border-t-2 border-sky-200 align-top">
            <td className="sticky left-0 z-10 bg-white px-2 py-1 text-xs leading-tight">
              <b className="text-sky-800">Weitere Arbeiten</b>
              <span className="block text-[10px] text-gray-500">ausserhalb der Dienste</span>
            </td>
            {dates.map((date) => (
              <td key={date} className="space-y-0.5 px-0.5 py-0.5">
                {d.tasks
                  .filter((t) => t.date === date)
                  .map((t) => (
                    <TaskChip key={t.id} t={t} d={d} onOpen={onEditTask ? () => setTaskEdit({ date, task: t }) : null} />
                  ))}
                {onEditTask && (
                  <button type="button" onClick={() => setTaskEdit({ date, task: null })} className="min-h-10 w-full rounded border border-dashed border-sky-300 py-0.5 text-[11px] text-sky-700" aria-label={`Arbeit am ${dm(date)} erfassen`}>
                    + Arbeit
                  </button>
                )}
              </td>
            ))}
          </tr>
          <tr className="border-t bg-gray-50 align-top">
            <td className="sticky left-0 z-10 bg-gray-50 px-2 py-1 text-xs font-semibold text-gray-500">Abwesend</td>
            {dates.map((date) => (
              <td key={date} className="px-1 py-1 text-[11px] leading-tight text-gray-600">
                {d.absences
                  .filter((a) => a.from_date <= date && date <= a.to_date)
                  .map((a) => `${personName(d, a.person_id)} (${KIND[a.kind]})`)
                  .join(', ')}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  )
}

/** Unter 640 px (Handy) ist die Liste die Vorgabe; eine gespeicherte Wahl geht vor (useStored). */
const defaultView = (): 'kalender' | 'liste' => {
  try {
    return window.matchMedia('(max-width: 639px)').matches ? 'liste' : 'kalender'
  } catch {
    return 'kalender'
  }
}

function Week({ d, monday, setMonday, canWrite, refresh, showOlder }: { d: DutyData; monday: string; setMonday: (m: string) => void; canWrite: boolean; refresh: () => void; showOlder: () => void }) {
  const dates = weekDates(monday)
  // vergangene Tage: gespeicherte Dienste bleiben sichtbar, auch wenn der Diensttyp inzwischen geändert ist
  const slots = useMemo(() => slotsFor(d.types, d.shifts, dates, { before: todayIso(), allTypes: d.allTypes }), [d, monday])
  const prevSlots = useMemo(() => slotsFor(d.types, d.shifts, weekDates(addDays(monday, -7))), [d, monday])
  const open = slots.filter((s) => !s.shift?.person_id).length
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (items: { slot: Slot; personId: string }[], what: string) => {
    if (!items.length) {
      setMsg(`${what}: nichts einzuteilen (keine passende Person frei).`)
      return
    }
    setBusy(true)
    await assignSlots(items.map((i) => ({ slot: i.slot, personId: i.personId, kind: 'einteilen' })))
    setBusy(false)
    setMsg(`${what}: ${items.length} Dienste eingeteilt.`)
    refresh()
  }
  const lastSeen = (() => {
    try {
      return localStorage.getItem(SEEN_KEY) ?? ''
    } catch {
      return ''
    }
  })()
  const unseen = d.changes.filter((c) => c.changed_at > lastSeen)
  const [showChanges, setShowChanges] = useState(false)
  const weekRow = d.weeks.find((w) => w.week_start === monday) ?? null
  // Arbeiten aus dem Arbeitsplan dieser Woche (geplante Einträge im Wiesenjournal)
  const { data: tasks } = useQuery(() => loadPlan(monday).then((ts) => ts.filter((t) => t.date <= addDays(monday, 6))), [monday])
  const canFert = useHasPermission('wiesenjournal:duengung:write')
  const canUsage = useHasPermission('wiesenjournal:nutzung:write')
  const canPlan = canFert || canUsage
  const [planDate, setPlanDate] = useState<string | null>(null)
  const [view, setView] = useStored<'kalender' | 'liste'>('betrieb_duty_view', defaultView())
  const typeName = (id: string) => typeNameOf(d, id)
  const [taskEdit, setTaskEdit] = useState<{ date: string; task: DutyTask | null } | null>(null)
  const onEditTask = canWrite ? (date: string, task: DutyTask | null) => setTaskEdit({ date, task }) : null

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button type="button" className={`${btn} touch:min-w-12 touch:text-xl`} onClick={() => setMonday(addDays(monday, -7))} aria-label="Vorwoche">
            ‹
          </button>
          <button type="button" className={`${btn} font-semibold`} onClick={() => setMonday(mondayOf(todayIso()))}>
            KW {isoWeek(monday)} · {dm(monday)}–{dm(addDays(monday, 6))}
          </button>
          <button type="button" className={`${btn} touch:min-w-12 touch:text-xl`} onClick={() => setMonday(addDays(monday, 7))} aria-label="Nächste Woche">
            ›
          </button>
        </div>
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${open ? 'bg-red-100 text-red-800' : 'bg-emerald-100 text-emerald-800'}`}>
            {open ? `${open} offen` : 'alles abgedeckt'}
          </span>
          <span className="inline-flex overflow-hidden rounded-lg border border-gray-300 text-xs">
            {(['kalender', 'liste'] as const).map((v) => (
              <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v} className={`min-h-10 px-3 py-1 ${view === v ? 'bg-gray-800 text-white' : 'bg-white text-gray-700'}`}>
                {v === 'kalender' ? 'Kalender' : 'Liste'}
              </button>
            ))}
          </span>
        </div>
      </div>
      {weekRow && (
        <p className={`rounded-lg px-2 py-1 text-sm ${weekRow.status === 'bestaetigt' ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}>
          {weekRow.status === 'bestaetigt' ? '✓ Woche bestätigt' : 'Vorläufig: diese Woche ist noch nicht vom Büro bestätigt.'}
        </p>
      )}
      {canWrite && (
        <OfficeBar>
          <button type="button" className={btn} disabled={busy || open === 0} onClick={() => void run(copyFromPrevious(slots, prevSlots, d.skills, d.absences), 'Wie Vorwoche')}>
            Wie Vorwoche
          </button>
          <button type="button" className={btn} disabled={busy || open === 0} onClick={() => void run(suggest(slots, d.people, d.skills, d.absences), 'Vorschlag')}>
            Offene vorschlagen
          </button>
          {d.templates.length > 0 && (
            <button
              type="button"
              className={btn}
              disabled={busy}
              onClick={() => {
                setBusy(true)
                void getSyncedDb()
                  .then((pg) => adjustWeek(pg, d, monday))
                  .then((r) => setMsg(`An Standardplan und Abwesenheiten angepasst: ${r.changed} Dienste.${r.unfilled.length ? ` Offen: ${r.unfilled.join(' · ')}` : ''}`))
                  .finally(() => {
                    setBusy(false)
                    refresh()
                  })
              }}
            >
              Standardplan/Abwesenheiten anwenden
            </button>
          )}
          {weekRow?.status === 'bestaetigt' ? (
            <button type="button" className={btn} disabled={busy} onClick={() => void setWeekStatus(d, monday, 'entwurf').then(refresh)}>
              Zurück auf Entwurf
            </button>
          ) : (
            <button type="button" className="rounded-lg bg-indigo-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40" disabled={busy} onClick={() => void setWeekStatus(d, monday, 'bestaetigt').then(refresh)}>
              Woche bestätigen
            </button>
          )}
        </OfficeBar>
      )}
      {msg && <p className="rounded bg-sky-50 px-2 py-1 text-sm text-sky-900">{msg}</p>}

      {d.changes.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-sm">
          <button
            type="button"
            className="flex w-full items-center justify-between text-left font-medium text-amber-900"
            onClick={() => {
              setShowChanges(!showChanges)
              try {
                localStorage.setItem(SEEN_KEY, new Date().toISOString())
              } catch {
                // egal
              }
            }}
          >
            Änderungen{d.history ? '' : ' (30 Tage)'}{unseen.length ? ` · ${unseen.length} neu` : ''}
            <span>{showChanges ? '▴' : '▾'}</span>
          </button>
          {showChanges && (
            <ul className="mt-1 space-y-0.5 text-xs text-amber-900">
              {(d.history ? d.changes : d.changes.slice(0, 40)).map((c) => (
                <li key={c.id}>
                  {dm(c.date)} {typeName(c.type_id)}: {c.from_person ? personName(d, c.from_person) : 'offen'} → {c.to_person ? personName(d, c.to_person) : 'offen'}
                  {c.kind === 'tausch' || c.kind === 'abgabe' ? ` (${c.kind})` : ''} · {c.changed_by ?? ''}
                  {c.notes ? ` · «${c.notes}»` : ''}
                </li>
              ))}
              {!d.history && (
                <li>
                  <button type="button" className="min-h-11 font-medium text-amber-900 underline" onClick={showOlder}>
                    ältere anzeigen
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>
      )}

      {taskEdit && <TaskDialog d={d} date={taskEdit.date} task={taskEdit.task} onClose={() => setTaskEdit(null)} />}
      {view === 'kalender' && <WeekGrid d={d} dates={dates} slots={slots} canWrite={canWrite} tasks={tasks ?? []} onAddWork={canWrite && canPlan ? setPlanDate : null} onEditTask={onEditTask} />}
      {planDate && (
        <PlanCreateDialog
          seasonYear={Number(planDate.slice(0, 4))}
          initialDate={planDate}
          onClose={() => setPlanDate(null)}
          onSaved={() => {
            setPlanDate(null)
            setMsg('Arbeit im Arbeitsplan gespeichert. Wer sie macht, wählst du hier in der Zeile «Arbeiten».')
          }}
        />
      )}
      {view === 'liste' && dates.map((date) => {
        const day = slots.filter((s) => s.date === date)
        const away = d.absences.filter((a) => a.from_date <= date && date <= a.to_date)
        const planned = (tasks ?? []).filter((t) => t.date === date)
        const extra = d.tasks.filter((t) => t.date === date)
        // Diensttypen des Tages in Reihenfolge, für die Begleitung je Dienst
        const typeIds = [...new Set(day.map((s) => s.type.id))]
        const withCompanions = typeIds.filter((id) => d.companions.some((c) => c.date === date && c.type_id === id) || (canWrite && d.people.some((p) => p.active && p.companion)))
        return (
          <section key={date} className={`overflow-hidden rounded-xl border bg-white ${date === todayIso() ? 'border-brand-500' : ''}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2 bg-gray-50 px-2 py-1">
              <span className="font-semibold text-gray-800">{dm(date)}</span>
              {away.length > 0 && (
                <span className="text-xs text-gray-600">
                  weg: {away.map((a) => `${personName(d, a.person_id)} (${KIND[a.kind]})`).join(', ')}
                </span>
              )}
            </div>
            {planned.length > 0 && (
              <div className="space-y-1 border-b bg-violet-50/50 px-2 py-1">
                {planned.map((t) => (
                  <WorkCell key={t.key} task={t} d={d} canWrite={canWrite} />
                ))}
              </div>
            )}
            {day.length ? (
              <ul className="divide-y">
                {day.map((s) => (
                  <SlotRow key={s.id} s={s} d={d} all={slots} canWrite={canWrite} />
                ))}
                {withCompanions.map((typeId) => (
                  <li key={`b-${typeId}`} className="flex flex-wrap items-center gap-2 px-2 py-1.5 text-sm">
                    <span className="text-xs text-gray-600">
                      Begleitung <TypeName t={day.find((s) => s.type.id === typeId)!.type} />:
                    </span>
                    <Companions d={d} date={date} typeId={typeId} mainIds={day.filter((s) => s.type.id === typeId).map((s) => s.shift?.person_id)} canWrite={canWrite} list />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-2 py-1.5 text-xs text-gray-500">keine Dienste</p>
            )}
            {extra.length > 0 && (
              <div className="space-y-1 border-t bg-sky-50/50 px-2 py-1">
                <span className="block text-xs font-semibold text-sky-800">Weitere Arbeiten</span>
                {extra.map((t) => (
                  <TaskChip key={t.id} t={t} d={d} onOpen={onEditTask ? () => onEditTask(date, t) : null} list />
                ))}
              </div>
            )}
            {(onEditTask || (canWrite && canPlan)) && (
              <div className="flex flex-wrap gap-2 border-t px-2 py-1.5">
                {onEditTask && (
                  <button type="button" onClick={() => onEditTask(date, null)} className="min-h-11 rounded-lg border border-dashed border-sky-300 px-3 text-sm text-sky-800" aria-label={`Arbeit am ${dm(date)} erfassen`}>
                    + Arbeit
                  </button>
                )}
                {canWrite && canPlan && (
                  <button type="button" onClick={() => setPlanDate(date)} className="min-h-11 rounded-lg border border-dashed border-violet-300 px-3 text-sm text-violet-800" aria-label={`Arbeit am ${dm(date)} im Arbeitsplan planen`}>
                    + Arbeitsplan
                  </button>
                )}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}

/** Eigene Dienste der nächsten 3 Wochen: abgeben oder tauschen. */
function Mine({ d, canWrite, canPropose, refresh }: { d: DutyData; canWrite: boolean; canPropose: boolean; refresh: () => void }) {
  const self = me(d.people)
  const today = todayIso()
  const dates = Array.from({ length: 21 }, (_, i) => addDays(today, i))
  const slots = useMemo(() => slotsFor(d.types, d.shifts, dates), [d, today])
  const [openId, setOpenId] = useState<string | null>(null)
  const [to, setTo] = useState('')
  const [back, setBack] = useState('')
  const [note, setNote] = useState('')
  // Übergabe-Checkliste je Dienst (lib/handover.ts)
  const { data: handover } = useQuery((pg) => loadHandover(pg, addDays(today, -1)), [today])
  const [handoverFor, setHandoverFor] = useState<string | null>(null)
  const canTrack = useHasPermission('betrieb:tracking:write')
  const isAdmin = useHasPermission('betrieb:dienste:write')
  const locations = d.locations ?? []
  // Schicht des Dienstes: Standort des Diensttyps, Tag, Tageszeit nach Beginn
  const shiftOf = (s: Slot): Shift => ({ locationId: typeLocation(s.type, locations), date: s.date, part: partOfTime(s.type.start_time) })
  const peopleByEmail = useMemo(() => new Map(d.people.filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p.name])), [d.people])
  if (!self)
    return (
      <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        {canWrite
          ? 'Dein Konto ist noch keiner Person zugeordnet. Unter «Einstellungen» bei deiner Person die E-Mail deines FMIS-Kontos eintragen.'
          : 'Dein Konto ist noch keiner Person zugeordnet. Das Büro trägt bei deiner Person die E-Mail deines FMIS-Kontos ein.'}
      </p>
    )
  const mine = slots.filter((s) => s.shift?.person_id === self.id)
  // Wer den Plan nicht führt, schlägt nur vor; das Büro bestätigt (Tab «Anträge»)
  const propose = !canWrite && canPropose
  return (
    <div className="space-y-2">
      <p className="text-sm text-gray-600">
        Dienste von <b>{self.name}</b>, nächste 3 Wochen.
      </p>
      {mine.length === 0 && <p className="text-sm text-gray-500">Keine Dienste eingeteilt.</p>}
      {(() => {
        // Begleitung in Diensten und Arbeiten ausserhalb der Dienste (schema/0012)
        const extra = [
          ...d.companions
            .filter((c) => c.person_id === self.id && c.date >= today && c.date <= dates[dates.length - 1])
            .map((c) => {
              const t = d.types.find((x) => x.id === c.type_id)
              const with_ = d.shifts.filter((s) => s.date === c.date && s.type_id === c.type_id && s.person_id).map((s) => personName(d, s.person_id))
              return { key: c.id, date: c.date, time: t?.start_time ?? '', text: `🤝 ${t ? typeLabel(t) : 'Dienst'}${with_.length ? ` mit ${with_.join(', ')}` : ''}` }
            }),
          ...d.tasks
            .filter((t) => t.person_id === self.id && t.date >= today && t.date <= dates[dates.length - 1])
            .map((t) => ({ key: t.id, date: t.date, time: t.start_time ?? '', text: `${t.title}${t.notes ? ` – ${t.notes}` : ''}` })),
        ].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
        return extra.length ? (
          <ul className="divide-y rounded-xl border border-sky-200 bg-white">
            {extra.map((x) => (
              <li key={x.key} className="flex items-center gap-2 p-2 text-sm">
                <span className="w-28 font-medium">{dm(x.date)}</span>
                <span className="w-12 tabular-nums text-gray-600">{x.time}</span>
                <span className="flex-1">{x.text}</span>
              </li>
            ))}
          </ul>
        ) : null
      })()}
      <ul className="divide-y rounded-xl border bg-white">
        {mine.map((s) => {
          const candidates = d.people.filter((p) => p.active && p.id !== self.id && d.skills.some((k) => k.person_id === p.id && k.type_id === s.type.id))
          const pending = d.requests.find((r) => r.status === 'offen' && r.shift_id === s.id)
          const theirs = to ? slots.filter((o) => o.shift?.person_id === to && o.date >= today && d.skills.some((k) => k.person_id === self.id && k.type_id === o.type.id)) : []
          return (
            <li key={s.id} className="space-y-2 p-2">
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-full" style={{ background: s.type.color ?? '#64748b' }} />
                <span className="w-28 text-sm font-medium">{dm(s.date)}</span>
                <span className="flex-1 text-sm">
                  {s.type.start_time} · {typeLabel(s.type)}
                </span>
                {pending && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Antrag offen</span>}
                {(canWrite || propose) && !pending && (
                  <button
                    type="button"
                    className={btn}
                    onClick={() => {
                      setOpenId(openId === s.id ? null : s.id)
                      setTo('')
                      setBack('')
                      setNote('')
                    }}
                  >
                    {propose ? 'Vorschlagen' : 'Tauschen / abgeben'}
                  </button>
                )}
              </div>
              {handover && s.date <= addDays(today, 1) && (() => {
                // aus der Schicht nur «Ganzer Standort» und die eigene Unterkarte; das Ganze über den Link
                const sh = shiftOf(s)
                const cards = shiftCards(d.types, handover.items, handover.checks, sh, { locations }).filter((c) => c.key === 'standort' || c.key === s.type.id)
                return (
                  <div className="space-y-1">
                    {cards.map((c) =>
                      c.rows.length || c.paused.length ? (
                        <div key={c.key} className="space-y-0.5">
                          {c.key === 'standort' && <div className="text-xs font-semibold text-gray-600">{wholeLabel(sh.locationId)}</div>}
                          <HandoverList card={c} shift={sh} people={peopleByEmail} canWrite={canTrack} isAdmin={isAdmin} />
                        </div>
                      ) : null,
                    )}
                    <div className="flex flex-wrap items-center gap-x-3">
                      <Link to={shiftLink(sh)} className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-brand-700 underline">
                        📋 Ganze Schicht öffnen
                      </Link>
                      {canTrack && handoverFor !== s.id && (
                        <button type="button" className="min-h-11 rounded-lg px-2 text-sm font-medium text-amber-800 active:bg-amber-50" onClick={() => setHandoverFor(s.id)}>
                          ＋ Übergabe-Punkt
                        </button>
                      )}
                    </div>
                    {handoverFor === s.id && (
                      <HandoverForm choices={cardChoices(d.types, locations, sh.locationId, s.type.animal)} defaultKey={s.type.id} shift={sh} onSaved={() => setHandoverFor(null)} onCancel={() => setHandoverFor(null)} />
                    )}
                  </div>
                )
              })()}
              {openId === s.id && (
                <div className="space-y-2 rounded-lg bg-gray-50 p-2 text-sm">
                  <label className="flex flex-wrap items-center gap-2">
                    an
                    <select className={field} value={to} onChange={(e) => setTo(e.target.value)}>
                      <option value="">{propose ? '— offen lassen —' : '— Person wählen —'}</option>
                      {candidates.map((p) => {
                        const cc = conflictsFor(p.id, s, slots, d.skills, d.absences)
                        return (
                          <option key={p.id} value={p.id} disabled={!!cc.absent}>
                            {p.name}
                            {cc.absent ? ` (${KIND[cc.absent.kind]})` : cc.overlap.length ? ' (gleichzeitig eingeteilt)' : ''}
                          </option>
                        )
                      })}
                    </select>
                  </label>
                  {to && (
                    <label className="flex flex-wrap items-center gap-2">
                      dafür übernehme ich
                      <select className={field} value={back} onChange={(e) => setBack(e.target.value)}>
                        <option value="">nichts (nur abgeben)</option>
                        {theirs.map((o) => (
                          <option key={o.id} value={o.id}>
                            {dm(o.date)} {o.type.start_time} {typeLabel(o.type)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <input className={`${field} w-full`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Bemerkung (optional)" />
                  <button
                    type="button"
                    disabled={propose ? !!back && !to : !to}
                    className="rounded-lg bg-brand-700 px-3 py-1.5 font-semibold text-white disabled:opacity-40"
                    onClick={() => {
                      const other = theirs.find((o) => o.id === back)
                      if (propose) {
                        void saveRequest({
                          kind: other ? 'tausch' : 'abgabe',
                          person_id: self.id,
                          shift_id: s.id,
                          date: s.date,
                          type_id: s.type.id,
                          to_person: to || null,
                          other_shift_id: other?.id ?? null,
                          other_date: other?.date ?? null,
                          other_type_id: other?.type.id ?? null,
                          notes: note || null,
                        }).then(() => {
                          setOpenId(null)
                          refresh()
                        })
                        return
                      }
                      void assignSlots([
                        { slot: s, personId: to, kind: other ? 'tausch' : 'abgabe', notes: note || null },
                        ...(other ? [{ slot: other, personId: self.id, kind: 'tausch' as const, notes: note || null }] : []),
                      ]).then(() => {
                        setOpenId(null)
                        refresh()
                      })
                    }}
                  >
                    {propose ? (back ? 'Tausch vorschlagen' : 'Abgabe vorschlagen') : back ? 'Tauschen' : 'Abgeben'}
                  </button>
                  <p className="text-xs text-gray-500">
                    {propose
                      ? to
                        ? `${personName(d, to)} muss zustimmen (Benachrichtigung). Mit der Zustimmung gilt es sofort, das Büro wird informiert.`
                        : 'Ohne bestimmte Person entscheidet das Büro.'
                      : 'Wird sofort übernommen und erscheint für alle unter «Änderungen».'}
                  </p>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <HandoverHistory people={peopleByEmail} />
    </div>
  )
}

/** Stand der Zustimmung der Gegenpartei (Abtausch). */
function CounterNote({ d, r }: { d: DutyData; r: DutyRequest }) {
  const who = personName(d, r.to_person)
  const soon = !!r.date && r.date <= addDays(todayIso(), 2)
  if (r.counter_status === 'offen')
    return <p className={`text-xs ${soon ? 'font-semibold text-red-700' : 'text-amber-800'}`}>wartet auf Zustimmung von {who}{soon ? ' — kurzfristig, ggf. Büro entscheidet' : ''}</p>
  if (r.counter_status === 'abgelehnt') return <p className="text-xs font-semibold text-red-700">Konflikt: {who} hat abgelehnt — das Büro entscheidet</p>
  return <p className="text-xs font-semibold text-red-700">{who} hat zugestimmt, aber der Plan hat sich geändert — das Büro entscheidet</p>
}

const STATUS_LABEL: Record<DutyRequestStatus, string> = { offen: 'offen', bestaetigt: 'bestätigt', abgelehnt: 'abgelehnt', zurueckgezogen: 'zurückgezogen' }
const STATUS_CLASS: Record<DutyRequestStatus, string> = {
  offen: 'bg-amber-100 text-amber-900',
  bestaetigt: 'bg-emerald-100 text-emerald-800',
  abgelehnt: 'bg-red-100 text-red-800',
  zurueckgezogen: 'bg-gray-100 text-gray-600',
}

/** Antrag in einem Satz. */
function describeRequest(d: DutyData, r: DutyRequest): string {
  const name = personName(d, r.person_id)
  const dutyName = (typeId: string | null) => typeNameOf(d, typeId)
  const range = r.from_date && r.to_date ? `${dm(r.from_date)}${r.to_date !== r.from_date ? `–${dm(r.to_date)}` : ''}` : ''
  if (r.kind === 'wunsch') return `${name} beantragt ${r.absence_kind && r.absence_kind !== 'frei' ? KIND[r.absence_kind] : 'frei'}: ${range}`
  const mine = `${r.date ? dm(r.date) : ''} ${dutyName(r.type_id)}`
  if (r.kind === 'abgabe') return `${name} gibt ab: ${mine}${r.to_person ? ` → ${personName(d, r.to_person)}` : ' (an wen auch immer)'}`
  return `${name} tauscht: ${mine} ↔ ${personName(d, r.to_person)}: ${r.other_date ? dm(r.other_date) : ''} ${dutyName(r.other_type_id)}`
}

/** Freiwünsche und Vorschläge. Mitarbeitende stellen sie und ziehen sie zurück;
 * das Büro bestätigt oder lehnt ab, erst die Bestätigung ändert den Plan. */
function Requests({ d, canWrite, canPropose, refresh, showOlder }: { d: DutyData; canWrite: boolean; canPropose: boolean; refresh: () => void; showOlder: () => void }) {
  const self = me(d.people)
  const today = todayIso()
  const [f, setF] = useState({ from_date: today, to_date: today, notes: '' })
  const [rejectId, setRejectId] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [err, setErr] = useState<string | null>(null)
  // an mich gerichtete Abtausche (ich bin die Gegenpartei) zuerst, mit Zustimmen/Ablehnen
  const forMe = d.requests.filter((r) => r.status === 'offen' && r.counter_status === 'offen' && !!self && r.to_person === self.id)
  const visible = d.requests.filter((r) => canWrite || r.person_id === self?.id || (!!self && r.to_person === self.id))
  const open = visible.filter((r) => r.status === 'offen' && !forMe.includes(r))
  const done = visible.filter((r) => r.status !== 'offen')
  const run = (job: Promise<unknown>) => {
    setErr(null)
    job.then(refresh).catch((e: unknown) => setErr(errorText(e)))
  }
  // nach dem Bestätigen eines Freiwunschs: Lücken im Dienstplan zeigen und Ersatz einsetzen
  const [gaps, setGaps] = useState<{ personId: string; from: string; to: string } | null>(null)
  return (
    <div className="space-y-3">
      {gaps && <AbsenceGaps d={d} personId={gaps.personId} from={gaps.from} to={gaps.to} onClose={() => setGaps(null)} />}
      {canPropose && !canWrite && (
        <section className="space-y-2 rounded-xl border bg-white p-3 text-sm">
          <h3 className="font-semibold text-gray-700">Freiwunsch eintragen</h3>
          {!self ? (
            <p className="text-amber-900">Dein Konto ist noch keiner Person zugeordnet. Das Büro trägt bei deiner Person die E-Mail deines FMIS-Kontos ein.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                <input type="date" className={field} value={f.from_date} onChange={(e) => setF({ ...f, from_date: e.target.value, to_date: e.target.value > f.to_date ? e.target.value : f.to_date })} />
                <span className="self-center">bis</span>
                <input type="date" className={field} value={f.to_date} onChange={(e) => setF({ ...f, to_date: e.target.value })} />
                <input className={`${field} min-w-0 flex-1`} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Bemerkung (optional)" />
                <button
                  type="button"
                  className="rounded-lg bg-brand-700 px-3 py-1.5 font-semibold text-white disabled:opacity-40"
                  disabled={f.to_date < f.from_date}
                  onClick={() => run(saveRequest({ kind: 'wunsch', person_id: self.id, from_date: f.from_date, to_date: f.to_date, notes: f.notes.trim() || null }).then(() => setF({ ...f, notes: '' })))}
                >
                  Wunsch eintragen
                </button>
              </div>
              <p className="text-xs text-gray-500">Das Büro bestätigt. Bestätigte Wünsche erscheinen als Abwesenheit und werden beim Einteilen berücksichtigt. Tausch oder Abgabe eines Dienstes schlägst du unter «Meine Dienste» vor.</p>
            </>
          )}
        </section>
      )}
      {err && <p className="rounded bg-red-50 px-2 py-1 text-sm text-red-800">{err}</p>}
      {forMe.length > 0 && (
        <section className="space-y-1">
          <h3 className="text-sm font-semibold text-gray-700">An dich: bitte zustimmen oder ablehnen</h3>
          <ul className="divide-y rounded-xl border-2 border-sky-300 bg-white text-sm">
            {forMe.map((r) => (
              <li key={r.id} className="space-y-1.5 px-3 py-2">
                <div>{describeRequest(d, r)}</div>
                {r.notes && <p className="text-xs text-gray-600">«{r.notes}»</p>}
                <div className="flex gap-2">
                  <button type="button" className="rounded-lg bg-brand-700 px-3 py-1.5 font-semibold text-white" onClick={() => run(respondRequest(r, true))}>
                    Zustimmen
                  </button>
                  <button type="button" className={btn} onClick={() => run(respondRequest(r, false))}>
                    Ablehnen
                  </button>
                </div>
                <p className="text-xs text-gray-500">Mit deiner Zustimmung gilt der Tausch sofort (beim nächsten Sync), das Büro wird informiert. Lehnst du ab, entscheidet das Büro.</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="space-y-1">
        <h3 className="text-sm font-semibold text-gray-700">{canWrite ? 'Offene Anträge' : 'Meine offenen Anträge'}</h3>
        <ul className="divide-y rounded-xl border bg-white text-sm">
          {open.map((r) => {
            const check = checkRequest(d, r)
            return (
              <li key={r.id} className="space-y-1.5 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1">{describeRequest(d, r)}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLASS[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                </div>
                {r.notes && <p className="text-xs text-gray-600">«{r.notes}»</p>}
                {r.counter_status && <CounterNote d={d} r={r} />}
                {canWrite && check.notes.length > 0 && <p className="text-xs text-amber-800">⚠ {check.notes.join(' ')}</p>}
                {canWrite ? (
                  rejectId === r.id ? (
                    <div className="flex flex-wrap gap-2">
                      <input className={`${field} min-w-0 flex-1`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Grund (optional)" />
                      <button type="button" className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white" onClick={() => { setRejectId(null); run(decideRequest(d, r, 'abgelehnt', reason)) }}>
                        Ablehnen
                      </button>
                      <button type="button" className={btn} onClick={() => setRejectId(null)}>
                        Abbrechen
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <button type="button" className="rounded-lg bg-brand-700 px-3 py-1.5 font-semibold text-white disabled:opacity-40" disabled={!check.ok} onClick={() => {
                          run(decideRequest(d, r, 'bestaetigt'))
                          if (r.kind === 'wunsch' && r.from_date && r.to_date) setGaps({ personId: r.person_id, from: r.from_date, to: r.to_date })
                        }}>
                        Bestätigen
                      </button>
                      <button type="button" className={btn} onClick={() => { setRejectId(r.id); setReason('') }}>
                        Ablehnen
                      </button>
                    </div>
                  )
                ) : (
                  <button type="button" className={btn} onClick={() => run(withdrawRequest(r))}>
                    Zurückziehen
                  </button>
                )}
              </li>
            )
          })}
          {open.length === 0 && <li className="px-3 py-2 text-gray-500">Keine offenen Anträge.</li>}
        </ul>
      </section>
      {(done.length > 0 || !d.history) && (
        <section className="space-y-1">
          <h3 className="text-sm font-semibold text-gray-700">Entschieden{d.history ? '' : ' (30 Tage)'}</h3>
          <ul className="divide-y rounded-xl border bg-white text-sm">
            {done.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1">
                  {describeRequest(d, r)}
                  {r.decision_note ? ` · «${r.decision_note}»` : ''}
                </span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLASS[r.status]}`}>{STATUS_LABEL[r.status]}</span>
              </li>
            ))}
            {done.length === 0 && <li className="px-3 py-2 text-gray-500">In den letzten 30 Tagen nichts entschieden.</li>}
          </ul>
          {!d.history && (
            <button type="button" className={btn} onClick={showOlder}>
              ältere anzeigen (auch Ferienwünsche)
            </button>
          )}
        </section>
      )}
    </div>
  )
}

function Absences({ d, canWrite, refresh, personFilter }: { d: DutyData; canWrite: boolean; refresh: () => void; /** aus der Suche: nur diese Person */ personFilter?: string | null }) {
  const self = me(d.people)
  const [editing, setEditing] = useState<DutyAbsence | null>(null)
  const [gapsOf, setGapsOf] = useState<string | null>(null)
  const [showPast, setShowPast] = useState(false)
  const [only, setOnly] = useState<string | null>(personFilter ?? null)
  useEffect(() => setOnly(personFilter ?? null), [personFilter])
  // alle Abwesenheiten (Jahresübersicht), nicht nur die des geladenen Zeitraums
  const { data: all } = useQuery(async (pg) =>
    (await pg.query<DutyAbsence>('select * from duty_absences where deleted_at is null order by from_date')).rows.map((a) => ({ ...a, from_date: isoDate(a.from_date)!, to_date: isoDate(a.to_date)!, missing_since: a.missing_since ? isoDate(a.missing_since) : null })),
  )
  const absences = all ?? d.absences
  const today = todayIso()
  const shown = absences.filter((a) => (showPast || a.to_date >= today) && (!only || a.person_id === only))
  // frühere zuerst die jüngsten
  if (showPast) shown.sort((a, b) => b.from_date.localeCompare(a.from_date))
  // Schultage aus dem Stundenplan je Person zusammengefasst; einzeln nur, was nicht mehr im Stundenplan steht
  const school = shown.filter((a) => a.source === 'webuntis' && !a.missing_since)
  const list = shown.filter((a) => a.source !== 'webuntis' || a.missing_since)
  const schoolBy = [...new Set(school.map((a) => a.person_id))].map((pid) => ({ pid, days: school.filter((a) => a.person_id === pid) }))
  // ändern/löschen: das Büro alles, Mitarbeitende die eigene Krankmeldung (wie bisher beim Löschen)
  const mayEdit = (a: DutyAbsence) => mayEditAbsence(a, canWrite, self?.id)
  return (
    <div className="space-y-3">
      {editing && <AbsenceDialog absence={editing} who={personName(d, editing.person_id)} canWrite={canWrite} onClose={() => setEditing(null)} />}
      <AbsenceCalendar key={personFilter ?? ''} d={d} canWrite={canWrite} absences={absences} refresh={refresh} initialFilter={personFilter ?? ''} onPick={(a) => (mayEdit(a) ? () => setEditing(a) : null)} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-700">
          {showPast ? 'Alle Abwesenheiten' : 'Kommende Abwesenheiten'}
          {only ? ` · ${personName(d, only)}` : ''}
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          {only && (
            <button type="button" className={btn} onClick={() => setOnly(null)}>
              alle Personen
            </button>
          )}
          <label className="flex min-h-11 items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" className="h-5 w-5" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} />
            frühere anzeigen
          </label>
        </div>
      </div>
      <ul className="divide-y rounded-xl border bg-white text-sm">
        {schoolBy.map(({ pid, days }) => (
          <li key={`schule-${pid}`} className="px-3 py-2">
            <b>{personName(d, pid)}</b> · Schule ({days.length} {days.length === 1 ? 'Tag' : 'Tage'}, aus dem Stundenplan): {days.slice(0, 6).map((a) => dm(a.from_date)).join(', ')}
            {days.length > 6 ? ' …' : ''}
          </li>
        ))}
        {list.map((a) => (
          <li key={a.id} className={`flex flex-wrap items-center gap-2 px-3 py-2 ${a.missing_since ? 'bg-amber-50' : ''} ${a.to_date < today ? 'text-gray-600' : ''}`}>
            <span className="flex-1">
              <b>{personName(d, a.person_id)}</b> · {KIND[a.kind]} · {dm(a.from_date)}
              {a.to_date !== a.from_date ? `–${dm(a.to_date)}` : ''}
              {a.from_date.slice(0, 4) !== today.slice(0, 4) ? ` ${a.from_date.slice(0, 4)}` : ''}
              {a.notes ? ` · ${a.notes}` : ''}
              {a.missing_since && <span className="block text-xs text-amber-900">⚠ seit {dm(a.missing_since)} nicht mehr im Stundenplan: prüfen und ggf. löschen</span>}
            </span>
            {canWrite && a.kind !== 'schule' && a.to_date >= today && (
              <button type="button" className={`${btn} shrink-0`} aria-expanded={gapsOf === a.id} onClick={() => setGapsOf(gapsOf === a.id ? null : a.id)}>
                Lücken
              </button>
            )}
            {mayEdit(a) && (
              <button type="button" className="min-h-11 min-w-11 shrink-0 rounded-lg border border-gray-300 bg-white text-gray-700 active:bg-gray-100" onClick={() => setEditing(a)} aria-label={`Abwesenheit ${personName(d, a.person_id)} ${dm(a.from_date)} ändern oder löschen`}>
                ✎
              </button>
            )}
            {gapsOf === a.id && (
              <div className="w-full">
                <AbsenceGaps d={d} personId={a.person_id} from={a.from_date < today ? today : a.from_date} to={a.to_date} onClose={() => setGapsOf(null)} />
              </div>
            )}
          </li>
        ))}
        {list.length === 0 && schoolBy.length === 0 && <li className="px-3 py-2 text-gray-500">{showPast ? 'Keine Abwesenheiten.' : 'Keine kommenden Abwesenheiten.'}</li>}
      </ul>
    </div>
  )
}

const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez']

/** Tag und Monat (MM-DD) wählen. */
function MonthDay({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [m, d] = value.split('-').map(Number)
  const set = (mm: number, dd: number) => onChange(`${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`)
  return (
    <span className="inline-flex gap-1">
      <select className={field} value={d} onChange={(e) => set(m, Number(e.target.value))} aria-label={`${label}, Tag`}>
        {Array.from({ length: 31 }, (_, i) => i + 1).map((x) => (
          <option key={x} value={x}>
            {x}.
          </option>
        ))}
      </select>
      <select className={field} value={m} onChange={(e) => set(Number(e.target.value), d)} aria-label={`${label}, Monat`}>
        {MONTHS.map((x, i) => (
          <option key={x} value={i + 1}>
            {x}
          </option>
        ))}
      </select>
    </span>
  )
}

const minutesOf = (hm: string) => {
  const [h, m] = hm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** Bearbeitungs-Kachel eines Dienstes: Kopf mit ✕/✓, darunter das Formular mit Speichern/Abbrechen/Löschen.
 * `boxRef` und `flash` braucht die Liste, um die offene Bearbeitung ins Bild zu holen und kurz hervorzuheben. */
function TypeEditor({
  t,
  animals,
  locations = [],
  onDone,
  boxRef,
  flash = false,
}: {
  t: Partial<DutyType>
  animals: string[]
  locations?: DutyLocation[]
  onDone: () => void
  boxRef?: Ref<HTMLDivElement>
  flash?: boolean
}) {
  const initialTimes = parseTimes(t.times)
  const [f, setF] = useState({
    name: t.name ?? '',
    animal: t.animal ?? '',
    start_time: t.start_time ?? '06:00',
    duration_min: String(t.duration_min ?? 60),
    weekdays: t.weekdays ?? '1111111',
    color: t.color ?? '#2563eb',
    description: t.description ?? '',
    active: t.active ?? true,
    windowOn: !!(t.active_from && t.active_to),
    active_from: t.active_from ?? '03-01',
    active_to: t.active_to ?? '10-31',
    ownTimes: !!initialTimes,
    summer_from: t.summer_from ?? DEFAULT_SUMMER.from,
    summer_to: t.summer_to ?? DEFAULT_SUMMER.to,
    location_id: typeLocation({ location_id: t.location_id ?? null }, locations) ?? '',
  })
  const [times, setTimes] = useState<SeasonTimes>(initialTimes ?? { sommer: Array(7).fill(null), winter: Array(7).fill(null) })
  const [season, setSeason] = useState<'sommer' | 'winter'>('sommer')
  const [confirmDel, setConfirmDel] = useState(false)
  const toggleDay = (i: number) => setF({ ...f, weekdays: f.weekdays.slice(0, i) + (f.weekdays[i] === '0' ? '1' : '0') + f.weekdays.slice(i + 1) })
  const ghost: Block[] = [[minutesOf(f.start_time), Number(f.duration_min) || 60]]
  const setDay = (sn: 'sommer' | 'winter', i: number, v: DayTime) => setTimes((all) => ({ ...all, [sn]: all[sn].map((x, j) => (j === i ? v : x)) }))
  const setAll = (sn: 'sommer' | 'winter', v: DayTime[]) => setTimes((all) => ({ ...all, [sn]: v }))
  const [busy, setBusy] = useState(false)
  const canSave = !!f.name.trim() && !busy
  // Speichern oben (✓) und unten: dieselbe Speicherung, busy verhindert doppeltes Auslösen
  const save = async () => {
    if (!canSave) return
    setBusy(true)
    try {
      await saveType({
        id: t.id ?? crypto.randomUUID(),
        name: f.name.trim(),
        animal: f.animal.trim() || null,
        start_time: f.start_time,
        duration_min: Number(f.duration_min) || 60,
        weekdays: f.weekdays,
        color: f.color,
        description: f.description.trim() || null,
        active: f.active,
        sort_order: t.sort_order ?? 100,
        active_from: f.windowOn ? f.active_from : null,
        active_to: f.windowOn ? f.active_to : null,
        summer_from: f.ownTimes ? f.summer_from : null,
        summer_to: f.ownTimes ? f.summer_to : null,
        times: f.ownTimes ? stringifyTimes(times) : null,
        // ein entfernter Standort bleibt stehen, solange man ihn hier nicht ändert
        location_id: f.location_id || (t.location_id && !locations.some((l) => l.id === t.location_id) ? t.location_id : null),
      })
      onDone()
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (busy || !t.id) return
    setBusy(true)
    try {
      await deleteType(t.id)
      onDone()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div ref={boxRef} className={`space-y-2 rounded-lg border-2 border-brand-700 bg-white p-2 text-sm transition-shadow ${flash ? 'ring-2 ring-amber-400' : ''}`}>
      <div className="flex items-center gap-2">
        <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: f.color }} />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 break-words font-medium">{f.name.trim() || (t.id ? 'Dienst ohne Namen' : 'Neuer Dienst')}</span>
          <span className="rounded bg-brand-50 px-1.5 text-xs text-brand-800">in Bearbeitung</span>
        </span>
        <button type="button" className={`${btn} min-w-11 shrink-0`} onClick={onDone} aria-label="Abbrechen">
          ✕
        </button>
        <button type="button" className="min-h-11 min-w-11 shrink-0 rounded-lg bg-brand-700 px-3 font-semibold text-white disabled:opacity-40" disabled={!canSave} onClick={() => void save()} aria-label="Speichern">
          ✓
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <input className={`${field} w-28`} list="duty-animals" value={f.animal} onChange={(e) => setF({ ...f, animal: e.target.value })} placeholder="Tierart" aria-label="Tierart" />
        <datalist id="duty-animals">
          {animals.map((a) => (
            <option key={a} value={a} />
          ))}
        </datalist>
        <input className={`${field} min-w-0 flex-1`} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Dienst, z.B. Melken abends" />
        <input type="color" className="h-9 w-10 rounded border border-gray-300" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} aria-label="Farbe" />
      </div>
      <p className="text-xs text-gray-500">Im Plan steht die Tierart vor dem Namen: «{typeLabel({ name: f.name || 'Dienst', animal: f.animal })}».</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-gray-600">Standardzeit</span>
        <input type="time" step={900} className={field} value={f.start_time} onChange={(e) => setF({ ...f, start_time: e.target.value })} />
        <label className="flex items-center gap-1">
          <input className={`${field} w-20`} inputMode="numeric" value={f.duration_min} onChange={(e) => setF({ ...f, duration_min: e.target.value.replace(/\D/g, '') })} /> min
        </label>
      </div>
      <div className="flex flex-wrap gap-1">
        {DAYS.map((dd, i) => (
          <button key={dd} type="button" onClick={() => toggleDay(i)} className={`h-9 w-10 rounded-lg text-sm font-semibold ${f.weekdays[i] !== '0' ? 'bg-brand-700 text-white' : 'border border-gray-300 bg-white text-gray-500'}`}>
            {dd}
          </button>
        ))}
        <label className="ml-2 flex items-center gap-1">
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> aktiv
        </label>
      </div>
      <p className={`text-xs ${isAreaOnly(f) ? 'rounded bg-amber-50 p-1 text-amber-900' : 'text-gray-500'}`}>
        0 Plätze an allen Tagen = nur Unterkarte in der Übergabe, kein Dienst im Plan.{isAreaOnly(f) ? ' So ist es jetzt eingestellt.' : ''}
      </p>
      <label className="flex flex-wrap items-center gap-2">
        <span className="text-gray-600">Standort</span>
        <select className={field} value={f.location_id} onChange={(e) => setF({ ...f, location_id: e.target.value })}>
          <option value="">ohne Standort</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <span className="text-xs text-gray-500">gliedert die Übergabe</span>
      </label>

      <div className="space-y-1 rounded-lg border border-gray-200 bg-white p-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={f.windowOn} onChange={(e) => setF({ ...f, windowOn: e.target.checked })} /> nicht ganzjährig: nur in einem Zeitraum
        </label>
        {f.windowOn && (
          <div className="flex flex-wrap items-center gap-2 pl-6">
            von <MonthDay value={f.active_from} onChange={(v) => setF({ ...f, active_from: v })} label="aktiv von" /> bis{' '}
            <MonthDay value={f.active_to} onChange={(v) => setF({ ...f, active_to: v })} label="aktiv bis" />
            <span className="text-xs text-gray-500">{f.active_from > f.active_to ? 'über den Jahreswechsel' : 'jedes Jahr'}</span>
          </div>
        )}
      </div>

      <div className="space-y-2 rounded-lg border border-gray-200 bg-white p-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={f.ownTimes} onChange={(e) => setF({ ...f, ownTimes: e.target.checked })} /> Zeiten je Wochentag und Jahreszeit (Sommer/Winter)
        </label>
        {f.ownTimes && (
          <>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              Sommer von <MonthDay value={f.summer_from} onChange={(v) => setF({ ...f, summer_from: v })} label="Sommer von" /> bis{' '}
              <MonthDay value={f.summer_to} onChange={(v) => setF({ ...f, summer_to: v })} label="Sommer bis" />
              <span className="text-xs text-gray-500">übrige Zeit = Winter</span>
            </div>
            <div className="flex gap-1 touch:gap-2">
              {(['sommer', 'winter'] as const).map((sn) => (
                <button key={sn} type="button" onClick={() => setSeason(sn)} className={`rounded-lg px-3 py-1.5 ${season === sn ? 'bg-brand-700 text-white' : 'border border-gray-300 bg-white text-gray-700'}`}>
                  {sn === 'sommer' ? '☀️ Sommer' : '❄️ Winter'}
                </button>
              ))}
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="w-7 shrink-0" />
                <div className="min-w-0 flex-1">
                  <TimeAxis />
                </div>
                <span className="w-28 shrink-0" />
              </div>
              {DAYS.map((dd, i) => (
                <div key={dd} className="flex items-start gap-2">
                  <span className="w-7 shrink-0 pt-2 text-xs font-semibold text-gray-600">{dd}</span>
                  <TimeStrip
                    value={times[season][i]}
                    ghost={ghost}
                    color={f.color}
                    muted={f.weekdays[i] === '0'}
                    onChange={(x) => setDay(season, i, x)}
                    onReset={() => setDay(season, i, null)}
                    label={`${dd} ${season === 'sommer' ? 'Sommer' : 'Winter'}`}
                  />
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn} onClick={() => setAll(season, Array(7).fill(times[season][0] ?? ghost))}>
                Montag auf alle Tage
              </button>
              <button type="button" className={btn} onClick={() => setAll(season === 'sommer' ? 'winter' : 'sommer', [...times[season]])}>
                {season === 'sommer' ? 'Sommer → Winter kopieren' : 'Winter → Sommer kopieren'}
              </button>
            </div>
            <p className="text-xs text-gray-500">Wie bei einer Zeitschaltuhr: Viertelstunde antippen = ein/aus, Ziehen schaltet alle überstrichenen gleich. Lücken sind erlaubt (z.B. morgens und abends). Blass = Standardzeit. Tage ohne Dienst (grau) stellst du oben ein.</p>
          </>
        )}
      </div>

      <input className={`${field} w-full`} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Hinweis für den Kalender, z.B. Füttern, Eier ausnehmen" />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="min-h-11 rounded-lg bg-brand-700 px-3 py-1.5 font-semibold text-white disabled:opacity-40"
          disabled={!canSave}
          onClick={() => void save()}
        >
          Speichern
        </button>
        <button type="button" className={btn} onClick={onDone}>
          Abbrechen
        </button>
        {t.id &&
          (confirmDel ? (
            <button type="button" className="min-h-11 rounded-lg bg-red-600 px-3 py-1.5 text-white disabled:opacity-40" disabled={busy} onClick={() => void remove()}>
              Wirklich löschen? Eingeteilte Dienste verschwinden aus dem Plan.
            </button>
          ) : (
            <button type="button" className="min-h-11 rounded-lg border border-red-200 px-3 py-1.5 text-red-700 touch:ml-2" onClick={() => setConfirmDel(true)}>
              Löschen
            </button>
          ))}
      </div>
      <p className="text-xs text-gray-500">Änderungen gelten auch für schon eingeteilte Dienste (Uhrzeit im Kalender). Ausserhalb des Zeitraums gibt es den Dienst nicht; eingeteilte Personen bleiben gespeichert.</p>
    </div>
  )
}

function Feeds({ d }: { d: DutyData }) {
  const [links, setLinks] = useState<{ token: string; person_id: string | null; path: string }[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const call = async (path: string, body?: unknown) => {
    const res = await fetch(`${API_URL}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!res.ok) throw new Error(`Server ${res.status}`)
    return res.json()
  }
  const load = () => call('/betrieb/duty/feed-tokens').then(setLinks).catch((e) => setErr(errorText(e)))
  const full = (p: string) => (/^https?:/.test(API_URL) ? `${API_URL}${p}` : `${window.location.origin}${API_URL}${p}`)
  return (
    <section className="space-y-2 rounded-xl border bg-white p-3 text-sm">
      <h3 className="font-semibold text-gray-700">Kalender-Abo (Dienste im Handykalender)</h3>
      <p className="text-xs text-gray-600">
        Je Person ein geheimer Link. Im Handy als <b>Kalenderabo</b> hinzufügen: iPhone: Einstellungen → Kalender → Accounts → Kalenderabo hinzufügen. Android: Google
        Kalender im Browser → «Per URL hinzufügen», oder App ICSx⁵. Nextcloud-Kalender: «Neues Abonnement». Wird stündlich aktualisiert. Ein Link kann jederzeit
        gesperrt werden.
      </p>
      {!links ? (
        <button type="button" className={btn} onClick={() => void load()}>
          Links anzeigen
        </button>
      ) : (
        <ul className="divide-y">
          {[...d.people.filter((p) => p.active).map((p) => ({ id: p.id as string | null, name: p.name })), { id: null, name: 'Alle Dienste (Übersicht)' }].map((p) => {
            const l = links.find((x) => x.person_id === p.id)
            return (
              <li key={p.id ?? 'all'} className="flex flex-wrap items-center gap-2 py-1.5">
                <span className="w-40 font-medium">{p.name}</span>
                {l ? (
                  <>
                    <code className="min-w-0 flex-1 truncate rounded bg-gray-100 px-1 text-xs">{full(l.path)}</code>
                    <button
                      type="button"
                      className={btn}
                      onClick={() =>
                        void navigator.clipboard.writeText(full(l.path)).then(
                          () => setCopied(l.token),
                          () => setCopied(null),
                        )
                      }
                    >
                      {copied === l.token ? '✓ kopiert' : 'Kopieren'}
                    </button>
                    <button type="button" className="link-btn px-1 text-sm text-red-700 underline" onClick={() => void call('/betrieb/duty/feed-token/revoke', { token: l.token }).then(load)}>
                      sperren
                    </button>
                  </>
                ) : (
                  <button type="button" className={btn} onClick={() => void call('/betrieb/duty/feed-token', { person_id: p.id }).then(load)}>
                    Link erzeugen
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {err && <p className="text-xs text-red-700">Geht nur mit Verbindung zum Server: {err}</p>}
    </section>
  )
}

interface SchoolResult {
  person: string
  error?: string
  days?: number
  until?: string
  added?: string[]
  missing?: string[]
  back?: string[]
  hints?: string[]
  conflicts?: string[]
}

/** Schultage aus dem Stundenplan (WebUntis): der Server gleicht jede Nacht ab, hier auf Knopfdruck
 * (modules/betrieb/backend/app/school_timetable.py). */
function SchoolSync() {
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<SchoolResult[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  async function run() {
    setBusy(true)
    setErr(null)
    try {
      await syncClient.push() // eben geänderte Klasse zuerst an den Server
      const r = await fetch(`${API_URL}/betrieb/duty/school-sync`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
        body: '{}',
      })
      if (!r.ok) throw new Error(`Server ${r.status}`)
      setRes(await r.json())
      await syncClient.pull()
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const list = (xs: string[] | undefined) => (xs ?? []).map((x) => (/^\d{4}-/.test(x) ? dm(x) : x)).join(', ')
  return (
    <section className="space-y-2 rounded-xl border bg-white p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-gray-700">Schultage aus dem Stundenplan</h3>
        <button type="button" className={btn} disabled={busy} onClick={() => void run()}>
          {busy ? 'Ruft ab …' : 'Jetzt abrufen'}
        </button>
      </div>
      <p className="text-xs text-gray-600">
        Der Server liest jede Nacht den Stundenplan (Inforama, WebUntis) und trägt Schul- und ÜK-Tage als Abwesenheit «Schule» ein, ganztägig. Neue oder
        weggefallene Tage meldet er dem Büro; gelöscht wird nichts automatisch. Kurse für eine Halbklasse kommen erst, wenn die Halbklasse eingestellt ist.
      </p>
      {res?.map((r) => (
        <div key={r.person} className="rounded bg-gray-50 px-2 py-1 text-xs">
          <b>{r.person}</b>:{' '}
          {r.error ? (
            <span className="text-red-700">{r.error}</span>
          ) : (
            <>
              {r.days} Schultage ab heute{r.until ? ` (Stundenplan bis ${dm(r.until)})` : ''}
              {r.added?.length ? ` · neu: ${list(r.added)}` : ' · nichts Neues'}
              {r.missing?.length ? ` · nicht mehr im Stundenplan: ${list(r.missing)}` : ''}
              {r.back?.length ? ` · wieder da: ${list(r.back)}` : ''}
              {r.hints?.length ? ` · Halbklasse offen: ${list(r.hints)}` : ''}
              {r.conflicts?.length ? <span className="text-red-700"> · schon eingeteilt: {list(r.conflicts)}</span> : ''}
            </>
          )}
        </div>
      ))}
      {err && <p className="text-xs text-red-700">Geht nur mit Verbindung zum Server: {err}</p>}
    </section>
  )
}

/** Standorte und Dienste in einer Liste: je Standort ausklappbar, darin zwei Gruppen von Kacheln: «Dienste im Plan» und
 * «Nur Unterkarte in der Übergabe» (in der Übergabe die Unterkarten des Standorts), am Ende «Ohne Standort». Standort mit ✎
 * umbenennen, verschieben, Dienste ankreuzen oder entfernen; Dienst mit seinem ✎ bearbeiten (auch Standort wechseln).
 * Ändern erst nach dem Stift, abschliessen mit ✕/✓. Solange eine Bearbeitung offen ist, sind alle anderen Stifte und
 * Hinzufügen-Knöpfe gesperrt; ein gesperrter Dienst-Stift (🔒) holt die offene Bearbeitung ins Bild. */
function PlacesAndTypes({ d }: { d: DutyData }) {
  const locations = d.locations ?? []
  const [edit, setEdit] = useState<{ id: string | null; name: string; types: Set<string> } | null>(null)
  const [editType, setEditType] = useState<Partial<DutyType> | null>(null)
  const [areaName, setAreaName] = useState<{ at: string; name: string }>({ at: '', name: '' })
  const [confirmDel, setConfirmDel] = useState(false)
  const [busy, setBusy] = useState(false)
  const [openIds, setOpenIds] = useStored<string[]>('fmis.betrieb.standorte.offen', [])
  // eine offene Bearbeitung (Standort oder Dienst) bleibt fixiert, bis sie mit ✕ oder ✓ abgeschlossen ist
  const locked = !!edit || !!editType
  const activeRef = useRef<HTMLDivElement>(null)
  const [flash, setFlash] = useState(false)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current)
  }, [])
  const reveal = () => {
    activeRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setFlash(true)
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlash(false), 1500)
  }
  const allTypes = groupTypes(d.types).flatMap((g) => g.types)
  const animals = [...new Set(d.types.map((t) => t.animal?.trim()).filter((a): a is string => !!a))]
  const at = (t: DutyType) => typeLocation(t, locations)
  const without = allTypes.filter((t) => !at(t))
  const NONE = '–'
  const isOpen = (key: string) => openIds.includes(key)
  const setOpen = (key: string, on: boolean) => setOpenIds(on ? [...new Set([...openIds, key])] : openIds.filter((k) => k !== key))
  const open = (l: DutyLocation | null) => {
    if (locked) return
    setConfirmDel(false)
    setEdit({ id: l?.id ?? null, name: l?.name ?? '', types: new Set(l ? allTypes.filter((t) => at(t) === l.id).map((t) => t.id) : []) })
  }
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }
  const save = () =>
    run(async () => {
      if (!edit) return
      const l = locations.find((x) => x.id === edit.id)
      // ein Schritt für «Rückgängig», die Zuordnungen in einem Zug
      await undoAction(`Standort «${edit.name.trim()}»`, async () => {
        const id = !l || l.name !== edit.name.trim() ? await saveLocation({ id: edit.id ?? undefined, name: edit.name }) : l.id
        const rows: { id: string; location_id: string | null }[] = []
        for (const t of allTypes) {
          const want = edit.types.has(t.id)
          const here = at(t) === id
          if (want && !here) rows.push({ id: t.id, location_id: id })
          else if (!want && here) rows.push({ id: t.id, location_id: null })
        }
        await setTypeLocations(rows)
        if (!l) setOpen(id, true)
      })
      setEdit(null)
    })
  const toggle = (id: string, on: boolean) =>
    setEdit((e) => {
      if (!e) return e
      const n = new Set(e.types)
      if (on) n.add(id)
      else n.delete(id)
      return { ...e, types: n }
    })

  const editor = (l: DutyLocation | null) =>
    edit && (
      <div ref={activeRef} className={`space-y-2 rounded-lg bg-gray-50 p-2 transition-shadow ${flash ? 'ring-2 ring-amber-400' : ''}`}>
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${field} min-w-0 flex-1 touch:basis-full sm:touch:basis-0`} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Standort, z.B. Hof oder Stall" aria-label="Name des Standorts" autoFocus />
          {l && (
            <>
              <button type="button" className={`${btn} touch:min-w-12`} disabled={busy || locations[0]?.id === l.id} onClick={() => void run(() => reorderLocations(locations, l.id, -1))} aria-label={`${l.name} nach oben`}>
                ↑
              </button>
              <button type="button" className={`${btn} touch:min-w-12`} disabled={busy || locations[locations.length - 1]?.id === l.id} onClick={() => void run(() => reorderLocations(locations, l.id, 1))} aria-label={`${l.name} nach unten`}>
                ↓
              </button>
            </>
          )}
          <button type="button" className={`${btn} min-w-11`} onClick={() => setEdit(null)} aria-label="Abbrechen">
            ✕
          </button>
          <button type="button" className="min-h-11 min-w-11 rounded-lg bg-brand-700 px-3 font-semibold text-white disabled:opacity-40" disabled={busy || !edit.name.trim()} onClick={() => void save()} aria-label="Speichern">
            ✓
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
          Dienste an diesem Standort:
          <button type="button" className={btn} onClick={() => setEdit({ ...edit, types: new Set(allTypes.map((t) => t.id)) })}>
            Alle
          </button>
          <button type="button" className={btn} onClick={() => setEdit({ ...edit, types: new Set() })}>
            Keine
          </button>
        </div>
        <ul className="grid gap-x-3 sm:grid-cols-2">
          {allTypes.map((t) => {
            const other = at(t) && at(t) !== edit.id ? locations.find((x) => x.id === at(t))?.name : null
            return (
              <li key={t.id}>
                <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" className="h-5 w-5" checked={edit.types.has(t.id)} onChange={(e) => toggle(t.id, e.target.checked)} />
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: t.color ?? '#64748b' }} />
                  <span className={t.active ? '' : 'text-gray-500 line-through'}>{typeLabel(t)}</span>
                  {isAreaOnly(t) && <span className="text-xs text-gray-500">(Unterkarte)</span>}
                  {other && <span className="text-xs text-amber-800">(jetzt: {other})</span>}
                </label>
              </li>
            )
          })}
        </ul>
        {l &&
          (confirmDel ? (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="min-h-11 rounded-lg bg-red-600 px-3 text-sm text-white" disabled={busy} onClick={() => void run(() => removeLocation(l)).then(() => setEdit(null))}>
                Wirklich entfernen?
              </button>
              <button type="button" className={btn} onClick={() => setConfirmDel(false)}>
                Abbrechen
              </button>
              <span className="w-full text-xs text-amber-900">Die Dienste bleiben und stehen dann unter «Ohne Standort»; Übergabe-Punkte für den ganzen Standort erscheinen nicht mehr.</span>
            </div>
          ) : (
            <button type="button" className="link-btn min-h-11 px-1 text-sm text-red-700 underline" onClick={() => setConfirmDel(true)}>
              Standort entfernen
            </button>
          ))}
      </div>
    )

  const editTile = (t: Partial<DutyType>) => <TypeEditor t={t} animals={animals} locations={locations} onDone={() => setEditType(null)} boxRef={activeRef} flash={flash} />

  // ein Dienst als Kachel; nur der Stift öffnet die Bearbeitung, gesperrt (🔒) holt er die offene Bearbeitung ins Bild
  const typeTile = (t: DutyType) => {
    if (editType?.id === t.id) return <li key={t.id}>{editTile(t)}</li>
    const areaOnly = isAreaOnly(t)
    return (
      <li key={t.id} className="rounded-lg border bg-white p-2">
        <div className={`flex gap-2 ${areaOnly ? 'items-center' : 'items-start'}`}>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: t.color ?? '#64748b' }} />
                <span className={`min-w-0 break-words font-medium ${t.active ? '' : 'text-gray-500 line-through'}`}>{t.name}</span>
                {t.animal && <span className="rounded bg-gray-100 px-1.5 text-xs text-gray-600">{t.animal}</span>}
                {!t.active && <span className="rounded bg-gray-100 px-1.5 text-xs text-gray-600">inaktiv</span>}
              </span>
              {!areaOnly && (
                <span className="flex basis-full gap-0.5 sm:ml-auto sm:basis-auto" aria-label={`Wochentage: ${DAYS.filter((_, i) => t.weekdays[i] !== '0').join(' ') || 'keine'}`}>
                  {DAYS.map((dd, i) => (
                    <span
                      key={dd}
                      aria-hidden
                      className={`flex h-6 w-7 items-center justify-center rounded text-[11px] font-semibold ${t.weekdays[i] !== '0' ? 'bg-gray-200 text-gray-800' : 'border border-gray-200 text-gray-400'}`}
                    >
                      {dd}
                    </span>
                  ))}
                </span>
              )}
            </div>
            {!areaOnly && (
              <div className="mt-1 text-xs tabular-nums text-gray-500">
                {t.start_time}–{endTime(t)} · {t.duration_min} min
                {t.active_from && t.active_to ? ` · ${t.active_from.slice(3)}.${t.active_from.slice(0, 2)}.–${t.active_to.slice(3)}.${t.active_to.slice(0, 2)}.` : ''}
                {t.times ? ' · Sommer/Winter' : ''}
              </div>
            )}
          </div>
          {locked ? (
            <button type="button" className="min-h-11 min-w-11 shrink-0 rounded-lg border border-gray-200 text-sm active:bg-gray-100" onClick={reveal} aria-label="Gesperrt: zuerst die offene Bearbeitung abschliessen">
              🔒
            </button>
          ) : (
            <button type="button" className="min-h-11 min-w-11 shrink-0 rounded-lg border border-gray-300 text-sm active:bg-gray-100" onClick={() => setEditType(t)} aria-label={`Dienst ${typeLabel(t)} bearbeiten`}>
              ✎
            </button>
          )}
        </div>
      </li>
    )
  }

  // ein Standort (oder «Ohne Standort» mit l = null): Kopf zum Auf- und Zuklappen, darunter zwei Gruppen
  // «Dienste im Plan» und «Nur Unterkarte in der Übergabe»
  const group = (l: DutyLocation | null, types: DutyType[]) => {
    const key = l?.id ?? NONE
    const newHere = !!editType && !editType.id && (editType.location_id ?? NONE) === key
    // während hier ein Dienst bearbeitet wird, bleibt der Standort offen (Zuklappen gesperrt)
    const editingHere = newHere || (!!editType && types.some((t) => t.id === editType.id))
    const shown = isOpen(key) || editingHere
    const plan = types.filter((t) => !isAreaOnly(t))
    const areas = types.filter((t) => isAreaOnly(t))
    return (
      <li key={key} className="rounded-lg border">
        {l && edit?.id === l.id ? (
          <div className="p-1.5">{editor(l)}</div>
        ) : (
          <div className="flex items-stretch">
            <button type="button" className="flex min-h-11 min-w-0 flex-1 items-start gap-2 px-2 py-1.5 text-left disabled:cursor-default" disabled={editingHere} onClick={() => setOpen(key, !shown)} aria-expanded={shown}>
              <span className={`w-4 shrink-0 ${editingHere ? 'text-gray-300' : 'text-gray-500'}`}>{shown ? '▾' : '▸'}</span>
              <span className="min-w-0 flex-1">
                <b>{l ? `📍 ${l.name}` : 'Ohne Standort'}</b>
                <span className="ml-1 text-xs text-gray-500">({types.length})</span>
                {!shown && <span className="block truncate text-xs text-gray-500">{types.length ? types.map((t) => typeLabel(t)).join(', ') : 'noch keine Dienste'}</span>}
              </span>
            </button>
            {l && (
              <button type="button" className="min-h-11 min-w-11 border-l px-3 text-sm active:bg-gray-100 disabled:opacity-40" disabled={locked} onClick={() => open(l)} aria-label={`Standort ${l.name} bearbeiten`}>
                ✎
              </button>
            )}
          </div>
        )}
        {shown && !(l && edit?.id === l.id) && (
          <div className="space-y-3 border-t px-2 py-2">
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-gray-600">Dienste im Plan</h4>
              {plan.length > 0 || newHere ? (
                <ul className="space-y-2">
                  {plan.map(typeTile)}
                  {newHere && <li>{editTile(editType!)}</li>}
                </ul>
              ) : (
                <p className="text-xs text-gray-500">noch keine Dienste</p>
              )}
              <button type="button" className={btn} disabled={locked} onClick={() => setEditType({ location_id: l?.id ?? null })}>
                ＋ Dienst
              </button>
            </div>
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-gray-600">Nur Unterkarte in der Übergabe</h4>
              {areas.length > 0 && <ul className="space-y-2">{areas.map(typeTile)}</ul>}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className={`${field} min-w-0 flex-1`}
                  value={areaName.at === key ? areaName.name : ''}
                  onChange={(e) => setAreaName({ at: key, name: e.target.value })}
                  placeholder="Unterkarte, z.B. Lämmer"
                  aria-label={`Neue Unterkarte ${l ? `bei ${l.name}` : 'ohne Standort'}`}
                />
                <button
                  type="button"
                  className={btn}
                  disabled={busy || locked || areaName.at !== key || !areaName.name.trim()}
                  onClick={() =>
                    void run(async () => {
                      await createAreaType(areaName.name, l?.id ?? null)
                      setAreaName({ at: '', name: '' })
                    })
                  }
                >
                  ＋ Unterkarte
                </button>
              </div>
            </div>
          </div>
        )}
      </li>
    )
  }

  return (
    <section className="space-y-2 rounded-xl border bg-white p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-gray-700">Standorte und Dienste</h3>
        <button type="button" className={btn} disabled={locked} onClick={() => open(null)}>
          + Standort
        </button>
      </div>
      <p className="text-xs text-gray-500">
        Die Übergabe ist nach Standort gegliedert, die Dienste eines Standorts sind darin die Unterkarten. Eine <b>Unterkarte ohne Dienst</b> (z.B. Lämmer, Rinder) dient nur der
        Übergabe: Man hält darauf Punkte fest, die morgens und abends gelesen und abgehakt werden, teilt aber niemanden dafür ein — sie erscheint darum nicht im Dienstplan.
      </p>
      {edit && !edit.id && editor(null)}
      <ul className="space-y-2">
        {locations.map((l) => group(l, allTypes.filter((t) => at(t) === l.id)))}
        {(without.length > 0 || locations.length === 0 || (!!editType && !editType.id && !editType.location_id)) && group(null, without)}
      </ul>
    </section>
  )
}

function Settings({ d, highlight }: { d: DutyData; /** aus der Suche: diese Person markieren und ins Bild holen */ highlight?: string | null }) {
  const [newPerson, setNewPerson] = useState({ name: '', email: '' })
  const [editPerson, setEditPerson] = useState<DutyPerson | null>(null)
  const [confirmP, setConfirmP] = useState<string | null>(null)
  const has = (pid: string, tid: string) => d.skills.some((s) => s.person_id === pid && s.type_id === tid)
  // reine Unterkarten der Übergabe haben keine Plätze: nicht in «Wer kann welchen Dienst?»
  const slotTypes = d.types.filter((t) => !isAreaOnly(t))
  const orderedTypes = groupTypes(slotTypes).flatMap((g) => g.types)
  // Matrix «Wer kann welchen Dienst?»: erst mit dem Stift bearbeiten, dann alles zusammen speichern oder verwerfen
  const [skillDraft, setSkillDraft] = useState<Set<string> | null>(null)
  const skillsDirty = !!skillDraft && (() => {
    const now = new Set(d.skills.filter((k) => !k.deleted_at).map((k) => `${k.person_id}|${k.type_id}`))
    return now.size !== skillDraft.size || [...skillDraft].some((x) => !now.has(x))
  })()
  const people = d.people
  const scrolled = useRef<string | null>(null)
  useEffect(() => {
    if (!highlight || scrolled.current === highlight) return
    const el = document.querySelector<HTMLElement>(`[data-person="${CSS.escape(highlight)}"]`)
    if (!el) return
    scrolled.current = highlight
    el.scrollIntoView({ block: 'center' })
  }, [highlight, people])
  return (
    <div className="space-y-3">
      <section className="space-y-2 rounded-xl border bg-white p-3 text-sm">
        <h3 className="font-semibold text-gray-700">Personen</h3>
        <ul className="divide-y">
          {people.map((p) => (
            <li key={p.id} data-person={p.id} className={`flex flex-wrap items-center gap-2 py-1.5 ${highlight === p.id ? 'rounded-lg bg-brand-50 ring-2 ring-brand-700' : ''}`}>
              {editPerson?.id === p.id ? (
                <>
                  <input className={field} value={editPerson.name} onChange={(e) => setEditPerson({ ...editPerson, name: e.target.value })} />
                  <input className={`${field} min-w-0 flex-1`} value={editPerson.email ?? ''} onChange={(e) => setEditPerson({ ...editPerson, email: e.target.value })} placeholder="E-Mail des FMIS-Kontos" />
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={editPerson.active} onChange={(e) => setEditPerson({ ...editPerson, active: e.target.checked })} /> aktiv
                  </label>
                  <label className="flex items-center gap-1" title="Praktikum, Schnupperlehre: im Dienst dabei, zählt nicht als Besetzung">
                    <input type="checkbox" checked={editPerson.companion} onChange={(e) => setEditPerson({ ...editPerson, companion: e.target.checked })} /> 🤝 begleitet
                  </label>
                  <span className="flex w-full flex-wrap items-center gap-2 text-xs text-gray-600">
                    Schule (Lehrling):
                    <input className={field} value={editPerson.school_class ?? ''} onChange={(e) => setEditPerson({ ...editPerson, school_class: e.target.value })} placeholder="Klasse, z.B. NHB2026/29-Ru" aria-label="Klasse im Stundenplan" />
                    <select className={field} value={editPerson.school_half ?? ''} onChange={(e) => setEditPerson({ ...editPerson, school_half: (e.target.value || null) as DutyPerson['school_half'] })} aria-label="Halbklasse">
                      <option value="">Halbklasse unbekannt</option>
                      <option value="A">Halbklasse A</option>
                      <option value="B">Halbklasse B</option>
                    </select>
                  </span>
                  <span className="flex w-full flex-wrap items-center gap-2 text-xs text-gray-600">
                    Anstellung
                    <NumberInput
                      step={5}
                      className={`${field} w-20`}
                      value={editPerson.employment_pct ?? ''}
                      onChange={(e) => setEditPerson({ ...editPerson, employment_pct: e.target.value === '' || !Number.isFinite(Number(e.target.value)) ? null : Math.min(100, Math.max(0, Number(e.target.value))) })}
                      placeholder="–"
                      aria-label="Anstellung in Prozent"
                    />
                    % · davon Schule/ÜK
                    <NumberInput
                      step={5}
                      className={`${field} w-20`}
                      value={editPerson.school_pct ?? ''}
                      onChange={(e) => setEditPerson({ ...editPerson, school_pct: e.target.value === '' || !Number.isFinite(Number(e.target.value)) ? null : Math.min(100, Math.max(0, Number(e.target.value))) })}
                      placeholder="–"
                      aria-label="davon Schule und überbetriebliche Kurse in Prozent"
                    />
                    % <span className="text-gray-500">(leer = nicht angestellt, z.B. Familie)</span>
                  </span>
                  <label className="flex w-full flex-wrap items-center gap-2 text-xs text-gray-600">
                    Ferien gemeinsam mit
                    <select className={field} value={editPerson.absence_with ?? ''} onChange={(e) => setEditPerson({ ...editPerson, absence_with: e.target.value || null })}>
                      <option value="">—</option>
                      {people
                        .filter((q) => q.id !== p.id)
                        .map((q) => (
                          <option key={q.id} value={q.id}>
                            {q.name}
                          </option>
                        ))}
                    </select>
                    <span className="text-gray-500">(gleichzeitig weg ist keine Überschneidung im Ferienplan)</span>
                  </label>
                  <button type="button" className={btn} onClick={() => {
                      // «Ferien gemeinsam mit» bei beiden Personen eintragen (und alte Paare lösen)
                      const pair = pairChanges(people, editPerson.id, editPerson.absence_with ?? null)
                      const others = pair.filter(([id]) => id !== editPerson.id)
                      void savePerson({ ...editPerson, name: editPerson.name.trim(), email: editPerson.email?.trim() || null, school_class: editPerson.school_class?.trim() || null })
                        .then(() => Promise.all(others.map(([id, v]) => { const q = people.find((x) => x.id === id); return q ? savePerson({ ...q, absence_with: v }) : undefined })))
                        .then(() => setEditPerson(null))
                    }}>
                    Speichern
                  </button>
                  {confirmP === p.id ? (
                    <>
                      <button type="button" className="min-h-11 rounded-lg bg-red-600 px-3 py-1 text-sm text-white" onClick={() => void deletePerson(p.id).then(() => setEditPerson(null))}>
                        Wirklich löschen?
                      </button>
                      <button type="button" className={btn} onClick={() => setConfirmP(null)}>
                        Abbrechen
                      </button>
                      <span className="w-full text-xs text-amber-900">
                        Wer nicht mehr mitarbeitet: besser oben «aktiv» ausschalten und speichern. Dann bleibt die Person in vergangenen Diensten und im Verlauf als «ausgetreten» sichtbar und
                        lässt sich wieder aktivieren.
                      </span>
                    </>
                  ) : (
                    <button type="button" className="link-btn min-h-11 px-1 text-sm text-red-700 underline touch:ml-2 touch:px-3" onClick={() => setConfirmP(p.id)}>
                      löschen
                    </button>
                  )}
                </>
              ) : (
                <button type="button" className="min-h-11 flex-1 py-1 text-left" onClick={() => setEditPerson({ ...p, absence_with: absencePartner(people, p.id) })}>
                  <b className={p.active ? '' : 'text-gray-500 line-through'}>{p.name}</b> <span className="text-xs text-gray-500">{p.email ?? 'ohne FMIS-Konto'}</span>
                  {p.companion && <span className="ml-1 text-xs text-teal-800">🤝 begleitet</span>}
                  {p.employment_pct != null && (
                    <span className="ml-1 text-xs text-indigo-800">
                      💼 {p.employment_pct} %{p.school_pct ? ` (davon ${p.school_pct} % Schule/ÜK)` : ''}
                    </span>
                  )}
                  {absencePartner(people, p.id) && <span className="ml-1 text-xs text-sky-800">🏖 mit {people.find((q) => q.id === absencePartner(people, p.id))?.name ?? '?'}</span>}
                  {p.school_class && (
                    <span className="ml-1 text-xs text-amber-800">
                      🎓 {p.school_class}
                      {p.school_half ? ` · Halbklasse ${p.school_half}` : ' · Halbklasse ?'}
                    </span>
                  )}
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <input className={field} value={newPerson.name} onChange={(e) => setNewPerson({ ...newPerson, name: e.target.value })} placeholder="Name" />
          <input className={`${field} min-w-0 flex-1`} value={newPerson.email} onChange={(e) => setNewPerson({ ...newPerson, email: e.target.value })} placeholder="E-Mail des FMIS-Kontos (optional)" />
          <button
            type="button"
            className={btn}
            disabled={!newPerson.name.trim()}
            onClick={() =>
              void savePerson({ id: crypto.randomUUID(), name: newPerson.name.trim(), email: newPerson.email.trim() || null, color: null, active: true, sort_order: people.length * 10, notes: null, school_class: null, school_half: null, companion: false }).then(() =>
                setNewPerson({ name: '', email: '' }),
              )
            }
          >
            + Person
          </button>
        </div>
      </section>

      {people.some((p) => p.school_class) && <SchoolSync />}

      <PlacesAndTypes d={d} />

      <section className="space-y-2 rounded-xl border bg-white p-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-gray-700">Wer kann welchen Dienst?</h3>
          {skillDraft ? (
            <div className="flex gap-2">
              <button
                type="button"
                className="rounded-lg bg-brand-700 px-3 py-1.5 font-semibold text-white disabled:opacity-40"
                disabled={!skillsDirty}
                onClick={() => void saveSkills(d.skills, skillDraft).then(() => setSkillDraft(null))}
              >
                Speichern
              </button>
              <button type="button" className={btn} onClick={() => setSkillDraft(null)}>
                Verwerfen
              </button>
            </div>
          ) : (
            <button type="button" className={btn} onClick={() => setSkillDraft(new Set(d.skills.filter((k) => !k.deleted_at).map((k) => `${k.person_id}|${k.type_id}`)))} aria-label="Fähigkeiten bearbeiten" title="Bearbeiten">
              ✏️ Bearbeiten
            </button>
          )}
        </div>
        {people.length === 0 ? (
          <p className="text-gray-500">Zuerst Personen erfassen.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="text-xs">
              <thead>
                <tr>
                  <th />
                  {groupTypes(slotTypes).map((g) => (
                    <th key={g.animal ?? '–'} colSpan={g.types.length} className="border-l px-1 pb-0.5 text-left text-[11px] font-bold uppercase tracking-wide" style={{ color: g.color ?? undefined, borderColor: g.color ?? undefined }}>
                      {g.animal ?? 'Übrige'}
                    </th>
                  ))}
                </tr>
                <tr>
                  <th />
                  {orderedTypes.map((t) => (
                    <th key={t.id} className="border-l px-1 pb-1 align-bottom font-medium text-gray-600" style={{ borderColor: t.color ?? undefined }}>
                      <span className="block max-w-[5.5rem] leading-tight">{t.name}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {people.filter((p) => p.active).map((p) => (
                  <tr key={p.id} className="border-t">
                    <td className="py-1 pr-2 font-medium">{p.name}</td>
                    {orderedTypes.map((t) => (
                      <td key={t.id} className="text-center">
                        {skillDraft ? (
                          <input
                            type="checkbox"
                            className="h-5 w-5"
                            checked={skillDraft.has(`${p.id}|${t.id}`)}
                            onChange={(e) =>
                              setSkillDraft((cur) => {
                                const n = new Set(cur)
                                if (e.target.checked) n.add(`${p.id}|${t.id}`)
                                else n.delete(`${p.id}|${t.id}`)
                                return n
                              })
                            }
                            aria-label={`${p.name}: ${typeLabel(t)}`}
                          />
                        ) : has(p.id, t.id) ? (
                          <span className="text-base font-bold" style={{ color: t.color ?? undefined }} aria-label={`${p.name} kann ${typeLabel(t)}`}>
                            ✓
                          </span>
                        ) : (
                          <span className="text-gray-300">·</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Feeds d={d} />
    </div>
  )
}

/** Dienstplan: Wochenplan mit offenen Diensten und Warnungen, eigene Dienste
 * tauschen/abgeben, Abwesenheiten, Einstellungen (Personen, Dienste,
 * Fähigkeiten, Kalender-Abo). */
export default function Duty() {
  const canRead = useHasPermission('betrieb:dienste:read')
  const canWrite = useHasPermission('betrieb:dienste:write')
  const canPropose = useHasPermission('betrieb:wuensche:write')
  const [tab, setTab] = useStored<Tab>('wiesenjournal_duty_tab', 'woche')
  const [monday, setMonday] = useState(() => mondayOf(todayIso()))
  // Link aus einer Benachrichtigung: /betrieb/dienste?tab=antraege
  const { search } = useLocation()
  // Link aus der Suche: ?tab=einstellungen&person=<id> (Büro) bzw. ?tab=abwesend&person=<id>
  const personParam = new URLSearchParams(search).get('person')
  useEffect(() => {
    let t = new URLSearchParams(search).get('tab') as Tab | null
    // ohne Recht für die Einstellungen: die Abwesenheiten der Person
    if (personParam && t === 'einstellungen' && !canWrite) t = 'abwesend'
    if (t && ['woche', 'meine', 'antraege', 'abwesend', 'planung', 'einstellungen'].includes(t)) setTab(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, canWrite])
  // Link aus der Zeit-App: /betrieb/dienste?tab=woche&datum=2026-11-07&dienst=<id> öffnet die Woche und markiert den Dienst
  useEffect(() => {
    const datum = new URLSearchParams(search).get('datum')
    if (datum && /^\d{4}-\d{2}-\d{2}$/.test(datum)) setMonday(mondayOf(datum))
  }, [search])
  const from = addDays(monday < todayIso() ? monday : todayIso(), -7)
  const near = addDays(monday > todayIso() ? monday : todayIso(), 28)
  // Planung zeigt die Wochen bis zur Erzeugungsgrenze
  const far = addDays(mondayOf(todayIso()), GENERATE_AHEAD_WEEKS * 7 + 6)
  const to = tab === 'planung' && far > near ? far : near
  // «ältere anzeigen» bei den Änderungen oder Anträgen: ohne Zeitgrenze nachladen
  const [history, setHistory] = useState(false)
  const showOlder = () => setHistory(true)
  const { data, refresh } = useQuery((pg) => loadDuty(pg, from, to, history), [from, to, history])
  const scrolledTo = useRef<string | null>(null)
  useEffect(() => {
    const id = new URLSearchParams(search).get('dienst')
    if (!id || !data) return
    const el = Array.from(document.querySelectorAll<HTMLElement>('[data-dienst]')).find((x) => x.dataset.dienst === id && x.offsetParent !== null)
    if (!el) return
    el.classList.add('ring-2', 'ring-brand-700')
    // nur einmal hinscrollen: die Daten laden bei jeder Änderung und jedem Sync neu
    if (scrolledTo.current !== id) {
      scrolledTo.current = id
      el.scrollIntoView({ block: 'center', inline: 'center' })
    }
    return () => el.classList.remove('ring-2', 'ring-brand-700')
  }, [search, data, tab, monday])
  // aktiven Reiter ins Bild holen (die Leiste scrollt am Handy waagrecht)
  const tabRefs = useRef(new Map<Tab, HTMLButtonElement>())
  // Reiter ohne Recht (z.B. auf einem geteilten Gerät gespeichert) zeigen die Woche
  const shown: Tab = !canWrite && (tab === 'planung' || tab === 'einstellungen') ? 'woche' : tab
  useEffect(() => {
    tabRefs.current.get(shown)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [shown, !!data])
  const overdue = data && canWrite ? weekStates(data.weeks, todayIso()).filter((w) => w.overdue).length : 0
  if (!canRead) return <p className="p-4 text-sm text-gray-600">Keine Berechtigung für den Dienstplan.</p>
  const tabs: [Tab, string][] = [
    ['woche', 'Woche'],
    ['meine', 'Meine Dienste'],
    ...(canWrite || canPropose ? ([['antraege', `Anträge${canWrite && data?.requests.some((r) => r.status === 'offen') ? ` (${data.requests.filter((r) => r.status === 'offen').length})` : ''}`]] as [Tab, string][]) : []),
    ['abwesend', 'Abwesend'],
    ...(canWrite
      ? ([
          ['planung', `Planung${overdue ? ` (${overdue} fällig)` : ''}`],
          ['einstellungen', 'Einstellungen'],
        ] as [Tab, string][])
      : []),
  ]
  return (
    <div className={`mx-auto space-y-3 p-4 pb-24 ${shown === 'woche' ? 'max-w-6xl' : 'max-w-3xl'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle icon="dienste">Dienstplan</PageTitle>
        <Link to="/betrieb/uebergabe" className="inline-flex min-h-11 items-center rounded-lg border-2 border-amber-400 bg-amber-50 px-3 font-semibold text-amber-900">
          📋 Übergabe
        </Link>
      </div>
      <div className="flex gap-1 overflow-x-auto touch:gap-2">
        {tabs.map(([k, l]) => (
          <button
            key={k}
            ref={(el) => {
              if (el) tabRefs.current.set(k, el)
              else tabRefs.current.delete(k)
            }}
            type="button"
            onClick={() => setTab(k)}
            aria-current={shown === k ? 'page' : undefined}
            className={`min-h-11 shrink-0 rounded-lg px-3 py-1.5 text-sm ${shown === k ? 'bg-brand-700 text-white' : 'border border-gray-300 bg-white text-gray-700'}`}>
            {l}
          </button>
        ))}
      </div>
      {!data ? (
        <p className="text-sm text-gray-500">Lädt…</p>
      ) : shown === 'woche' ? (
        <Week d={data} monday={monday} setMonday={setMonday} canWrite={canWrite} refresh={refresh} showOlder={showOlder} />
      ) : shown === 'meine' ? (
        <Mine d={data} canWrite={canWrite} canPropose={canPropose} refresh={refresh} />
      ) : shown === 'antraege' ? (
        <Requests d={data} canWrite={canWrite} canPropose={canPropose} refresh={refresh} showOlder={showOlder} />
      ) : shown === 'abwesend' ? (
        <Absences d={data} canWrite={canWrite} refresh={refresh} personFilter={personParam} />
      ) : shown === 'planung' ? (
        <Planning
          d={data}
          refresh={refresh}
          openWeek={(m) => {
            setMonday(m)
            setTab('woche')
          }}
        />
      ) : (
        <Settings d={data} highlight={personParam} />
      )}
    </div>
  )
}

import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import { useHasPermission } from '@fmis/core/AuthContext'
import { getCurrentUserEmail } from '@fmis/core/auth'
import { undoAction } from '@fmis/core/undo'
import { errorText, notifyError } from '@fmis/core/toast'
import { useQuery } from '../hooks/useQuery'
import { addDaysIso, fmtArea, fmtDate, num, todayIso } from '../lib/format'
import { calibrate, fieldAxis, planSpreading } from '../lib/slurry'
import { isTractor, loadMachines, loadsFor, machineSummary, suggestTractor } from '../lib/machines'
import { completePlan, getActivePlan, loadPlan, setActivePlan, visitedParcels, type ActivePlan, type PlanTask } from '../lib/workPlan'
import { startSession, useTrackingSession } from '../lib/trackingSession'
import { pointsFromTrack } from '../lib/trackFilter'
import { loadTrackTanks } from '../lib/slurryData'
import { deletePlanTask } from '../lib/workPlanEdit'
import PlanCreateDialog from '../components/PlanCreateDialog'
import CompletePlanDialog from '../components/CompletePlanDialog'
import TaskCreateDialog from '../components/TaskCreateDialog'
import FollowUpDialog from '../components/FollowUpDialog'
import { CancelledTaskList, CompleteTaskDialog, FarmJournalEditDialog, FarmJournalList, WorkTaskCard } from '../components/WorkTaskViews'
import { followUpOf, loadFarmJournal, loadWorkTasks, oldestFarmJournalDate, type FarmJournalEntry, type FollowUpOrigin, type WorkTask } from '../lib/workTasks'
import { hasOlderJournal, JOURNAL_STEP_DAYS, splitOverdue } from '../lib/workPlanView'
import { photoIdsByRef } from '../lib/photoRefs'
import type { Machine, Track } from '../types'
import PageTitle from '@fmis/core/PageTitle'

const UNIT: Record<string, string> = { m3: 'm³', t: 't', kg: 'kg' }

// Geplante Parzellen-Arbeiten ohne Untergrenze: auch lange überfällige bleiben sichtbar (Block «Überfällig»).
const PLAN_FROM = '2000-01-01'

async function load(pg: PGlite, journalSince: string) {
  const active = getActivePlan()
  const [tasks, machines, tanks, planTracks] = await Promise.all([
    loadPlan(PLAN_FROM),
    loadMachines(pg),
    pg.query<Record<string, unknown>>('select * from tank_events where deleted_at is null order by event_at'),
    // Spuren seit Start der laufenden Ausführung (Fortschritt, Fässer)
    active
      ? pg.query<Track>('select * from tracks where deleted_at is null and started_at >= $1 order by started_at', [active.started_at]).then((r) => r.rows)
      : Promise.resolve([] as Track[]),
  ])
  // Ausfluss je Güllefass, geeicht aus "Fass leer" (lib/slurry.ts)
  const flow = new Map<string, number | null>()
  for (const m of machines.filter((x) => x.kind === 'guellefass')) {
    const ev = tanks.rows
      .filter((t) => t.machine_id === m.id)
      .map((t) => ({ source: t.source as 'knopf' | 'auto', volume_m3: num(t.volume_m3) ?? 0, distance_m: num(t.distance_m) ?? 0, spread_s: num(t.spread_s) ?? 0, width_m: num(t.width_m) ?? 0 }))
    flow.set(m.id, calibrate(ev, m.flow_m3_min ?? null).flowM3Min)
  }
  const planTanks = planTracks.length ? await loadTrackTanks(pg, planTracks.map((t) => t.id)) : []
  // Arbeiten an Tieren, Gebäuden, Maschinen, Brennholz (lib/workTasks.ts) und das Betriebsjournal
  const [work, cancelled, journal, journalOldest, people] = await Promise.all([
    loadWorkTasks(pg),
    loadWorkTasks(pg, 'abgesagt', 50),
    loadFarmJournal(pg, journalSince),
    oldestFarmJournalDate(pg),
    pg.query<{ id: string; name: string }>('select id, name from duty_people where deleted_at is null').then((r) => r.rows),
  ])
  const origins = work.flatMap((w) => {
    const o = followUpOf(w)
    if (!o) return []
    // Herkunft Betriebsjournal: auch die Fotos der Arbeit dahinter
    const j = o.kind === 'farm_journal' ? journal.find((x) => x.id === o.id) : undefined
    return [o.id, ...(j?.task_id ? [j.task_id] : [])]
  })
  // Titel der Herkunft (Arbeit oder Journaleintrag), auch wenn schon erledigt
  const originTitles = new Map<string, string>()
  const ids = work.map(followUpOf).filter((o): o is NonNullable<typeof o> => !!o).map((o) => o.id)
  if (ids.length) {
    const { rows } = await pg.query<{ id: string; title: string }>('select id, title from work_tasks where id = any($1::uuid[]) union all select id, title from farm_journal where id = any($1::uuid[])', [ids])
    for (const r of rows) originTitles.set(r.id, r.title)
  }
  const photos = await photoIdsByRef(pg, [...work.map((w) => w.id), ...journal.map((j) => j.id), ...journal.flatMap((j) => (j.task_id ? [j.task_id] : [])), ...origins])
  return { tasks, machines, flow, planTracks, planTanks, work, cancelled, journal, journalOldest, people, photos, originTitles }
}

function weekday(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('de-CH', { weekday: 'short', day: 'numeric', month: 'numeric' })
}

function TaskCard({
  task,
  machines: all,
  flow,
  canTrack,
  canWrite,
  onStart,
  onComplete,
  onDelete,
}: {
  task: PlanTask
  machines: Machine[]
  flow: Map<string, number | null>
  canTrack: boolean
  canWrite: boolean
  onStart: (machine: Machine | null, tractor: Machine | null) => void
  onComplete: () => void
  onDelete: () => void
}) {
  const machines = all.filter((m) => !isTractor(m))
  const tractors = all.filter(isTractor)
  const suitable = machines.filter((m) => task.machine_kinds.includes(m.kind))
  const [machineId, setMachineId] = useState<string>(suitable[0]?.id ?? '')
  const machine = machines.find((m) => m.id === machineId) ?? null
  // Traktor folgt dem Gerät (Standard-Traktor), bis er von Hand gewählt wird.
  const [tractorChoice, setTractorChoice] = useState<string | null>(null)
  const tractorId = tractorChoice ?? suggestTractor(machine, all)?.id ?? ''
  const tractor = tractors.find((t) => t.id === tractorId) ?? null
  const total = task.items.reduce((s, i) => s + (i.amount ?? 0), 0)
  const area = task.items.reduce((s, i) => s + (i.area_a ?? 0), 0)
  const loads = loadsFor(total || null, task.unit, machine)
  const [loadWord, loadShort] = machine?.kind === 'guellefass' ? ['Fässer', 'F.'] : ['Fuhren', 'Fu.']

  return (
    <div className="space-y-3 rounded-lg bg-white p-4 shadow-sm">
      <div>
        <div className="text-base font-semibold text-gray-800">{task.title}</div>
        <div className="text-sm text-gray-600">
          {task.items.length} {task.items.length === 1 ? 'Parzelle' : 'Parzellen'} · {fmtArea(area)}
          {total > 0 && task.unit && (
            <>
              {' '}
              · <span className="font-semibold">{total.toLocaleString('de-CH')} {UNIT[task.unit]}</span>
              {loads != null && <span className="font-semibold"> ≈ {loads} {loadWord}</span>}
            </>
          )}
        </div>
      </div>

      <ul className="divide-y text-sm">
        {task.items.map((it) => {
          const itemLoads = loadsFor(it.amount, it.unit, machine)
          // Güllefass: Bahnen je Fass und Geschwindigkeit, damit das Fass am
          // Bahnende leer ist (lib/slurry.ts)
          const axis = fieldAxis(it.geometry)
          const slurry =
            machine?.kind === 'guellefass' && it.unit === 'm3' && it.amount && it.area_a && machine.capacity && machine.width_m
              ? planSpreading({
                  tankM3: machine.capacity,
                  widthM: machine.width_m,
                  flowM3Min: flow.get(machine.id) ?? null,
                  targetM3Ha: it.amount / (it.area_a / 100),
                  fieldLengthM: axis?.lengthM ?? null,
                  areaHa: it.area_a / 100,
                })
              : null
          const best = slurry?.options[0]
          return (
            <li key={it.parcel_id} className="flex items-baseline justify-between gap-2 py-1.5">
              <span className="min-w-0">
                <span className="font-medium text-gray-800">{it.parcel_name}</span>
                <span className="ml-1 text-xs text-gray-500">{fmtArea(it.area_a)}</span>
                {it.notes && <span className="block text-xs text-gray-500">{it.notes}</span>}
                {slurry && it.amount && it.area_a && (
                  <span className="block text-xs text-amber-800">
                    {Math.round(it.amount / (it.area_a / 100))} m³/ha
                    {slurry.speedKmh ? ` bei ${slurry.speedKmh.toFixed(1)} km/h` : ''} · {Math.round(slurry.distPerTankM)} m je Fass
                    {best && axis
                      ? ` · Feld ${axis.lengthM} m: ${best.lanes} ${best.lanes === 1 ? 'Bahn' : 'Bahnen'}/Fass → ${Math.round(best.rateM3Ha)} m³/ha${best.speedKmh ? ` bei ${best.speedKmh.toFixed(1)} km/h` : ''}`
                      : ''}
                  </span>
                )}
              </span>
              {it.amount != null && it.unit && (
                <span className="shrink-0 tabular-nums text-gray-700">
                  {it.amount.toLocaleString('de-CH')} {UNIT[it.unit]}
                  {itemLoads != null && <span className="ml-1 text-xs text-gray-500">({itemLoads} {loadShort})</span>}
                </span>
              )}
            </li>
          )
        })}
      </ul>

      {canTrack && (
        <div className="space-y-2 border-t pt-3">
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-gray-500">Maschine</span>
            <select
              value={machineId}
              onChange={(e) => {
                setMachineId(e.target.value)
                setTractorChoice(null)
              }}
              className="w-full rounded border border-gray-300 px-2 py-2 text-sm"
            >
              <option value="">— ohne —</option>
              {(suitable.length ? suitable : machines).map((m) => (
                <option key={m.id} value={m.id}>
                  {machineSummary(m)}
                </option>
              ))}
              {suitable.length > 0 &&
                machines
                  .filter((m) => !suitable.includes(m))
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {machineSummary(m)}
                    </option>
                  ))}
            </select>
          </label>
          {tractors.length > 0 && (
            <label className="block text-sm">
              <span className="mb-1 block text-xs text-gray-500">Traktor</span>
              <select value={tractorId} onChange={(e) => setTractorChoice(e.target.value)} className="w-full rounded border border-gray-300 px-2 py-2 text-sm">
                <option value="">— ohne —</option>
                {tractors.map((t) => (
                  <option key={t.id} value={t.id}>
                    {machineSummary(t)}
                    {machine?.tractor_id === t.id ? ' (Standard)' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={() => onStart(machine, tractor)}
            className="w-full rounded-lg bg-green-600 py-3 text-base font-semibold text-white active:bg-green-700"
          >
            ▶ Ausführung starten
          </button>
          <p className="text-xs text-gray-500">Startet sofort die GPS-Aufzeichnung auf diesem Gerät.</p>
        </div>
      )}
      {canWrite && (
        <div className="flex flex-wrap gap-2 border-t pt-3">
          <button type="button" onClick={onComplete} className="min-h-11 flex-1 rounded-lg border border-green-600 px-3 py-2 text-sm font-medium text-green-700">
            ✓ Erledigt erfassen
          </button>
          <button
            type="button"
            onClick={() => {
              if (confirm(`Plan «${task.title}» (${task.items.length} ${task.items.length === 1 ? 'Parzelle' : 'Parzellen'}) löschen? Bereits Erledigtes bleibt.`)) onDelete()
            }}
            className="min-h-11 rounded-lg border border-red-200 px-3 py-2 text-sm text-red-700 touch:ml-2"
          >
            Plan löschen
          </button>
        </div>
      )}
    </div>
  )
}

/** Arbeitsplan aus der Planung im Journal: je Tag, was wo zu tun ist, mit
 * Menge und Anzahl Fässer — und dem Start der GPS-Aufzeichnung. */
export default function WorkPlan() {
  // Betriebsjournal: zuerst 90 Tage, «ältere laden» je weitere 90
  const [journalDays, setJournalDays] = useState(JOURNAL_STEP_DAYS)
  const journalSince = addDaysIso(todayIso(), -journalDays)
  const { data, loading, refresh } = useQuery((pg) => load(pg, journalSince), [journalSince])
  const canTrack = useHasPermission('betrieb:tracking:write')
  // Planen und Abschliessen schreiben Journal-Einträge (Nutzung/Düngung)
  const canFert = useHasPermission('wiesenjournal:duengung:write')
  const canUsage = useHasPermission('wiesenjournal:nutzung:write')
  const canWrite = canFert || canUsage
  const canWork = useHasPermission('betrieb:tracking:write')
  const [creating, setCreating] = useState(false)
  // Parzellen-Arbeit aus dem Dialog «Arbeit planen» (Suche): Vorwahl für den Wiesenjournal-Dialog
  const [parcelPlan, setParcelPlan] = useState<{ workKey: string; parcels: string[]; date: string } | null>(null)
  const [completingWork, setCompletingWork] = useState<WorkTask | null>(null)
  const [editingWork, setEditingWork] = useState<WorkTask | null>(null)
  const [editingJournal, setEditingJournal] = useState<FarmJournalEntry | null>(null)
  // Hinweis nach dem Absagen einer Shop-Arbeit
  const [notice, setNotice] = useState<string | null>(null)
  const [doneNowId, setDoneNowId] = useState<string | null>(null)
  const [doneMsg, setDoneMsg] = useState<string | null>(null)
  const [followUp, setFollowUp] = useState<FollowUpOrigin | null>(null)
  const [completing, setCompleting] = useState<PlanTask | null>(null)
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const today = todayIso()
  const [active, setActive] = useState<ActivePlan | null>(() => getActivePlan())
  const updateActive = (plan: ActivePlan | null) => {
    setActivePlan(plan)
    setActive(plan)
    refresh()
  }
  const session = useTrackingSession()
  const recording = session.track != null
  const [finishing, setFinishing] = useState(false)
  // Nach «Stop» im Tracking (?abschluss=1): Ausführung abschliessen
  useEffect(() => {
    if (params.get('abschluss') !== '1') return
    setParams({}, { replace: true })
    if (active) setFinishing(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])
  // Befahrene Parzellen: alle Spuren seit Planstart plus laufende Aufzeichnung
  const visited = useMemo(() => {
    if (!active) return new Set<string>()
    const earlier = (data?.planTracks ?? []).flatMap((t) => pointsFromTrack(t.geometry, t.point_times))
    return visitedParcels(active.task.items, [...earlier, ...(recording ? session.points : [])])
  }, [active, data, recording, session.points])
  const tanksByParcel = useMemo(() => {
    const m = new Map<string, { m3: number; count: number }>()
    for (const t of data?.planTanks ?? []) {
      if (!t.parcel_id) continue
      const e = m.get(t.parcel_id) ?? { m3: 0, count: 0 }
      e.m3 = Math.round((e.m3 + t.volume_m3) * 10) / 10
      e.count++
      m.set(t.parcel_id, e)
    }
    return m
  }, [data])

  function record(plan: ActivePlan) {
    const track = startSession(Number(todayIso().slice(0, 4)), {
      label: `${plan.task.title} ${fmtDate(plan.task.date)}`,
      widthM: plan.width_m,
      workType: plan.task.work_type,
      machine: [plan.machine_name, plan.tractor_name].filter(Boolean).join(' + ') || null,
      operator: getCurrentUserEmail(),
      machineId: plan.machine_id,
      tractorId: plan.tractor_id ?? null,
    })
    updateActive({ ...plan, track_id: track.id })
    navigate('../tracking')
  }

  const workDate = (w: WorkTask) => w.planned_date ?? today
  // Parzellen-Planungen älter als 14 Tage: eigener Block «Überfällig», nicht in der Tagesauswahl
  const { current: planCurrent, overdue: planOverdue } = useMemo(() => splitOverdue(data?.tasks ?? [], today), [data, today])
  const dates = useMemo(() => [...new Set([...planCurrent.map((t) => t.date), ...(data?.work ?? []).map(workDate)])].sort(), [planCurrent, data, today])
  const [chosen, setChosen] = useState<string | null>(null)
  const date = chosen ?? dates.find((d) => d >= today) ?? dates.at(-1) ?? null
  const tasks = planCurrent.filter((t) => t.date === date)
  const work = (data?.work ?? []).filter((w) => workDate(w) === date)
  const view = params.get('ansicht') === 'journal' ? 'journal' : 'plan'
  const setView = (v: 'plan' | 'journal') =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p)
        if (v === 'journal') n.set('ansicht', 'journal')
        else n.delete('ansicht')
        return n
      },
      { replace: true },
    )
  // «Schon erledigt → eintragen»: die eben gespeicherte Arbeit gleich abschliessen
  useEffect(() => {
    if (!doneNowId || !data) return
    const w = data.work.find((x) => x.id === doneNowId)
    if (w) {
      setCompletingWork(w)
      setDoneNowId(null)
    }
  }, [doneNowId, data])

  function removePlan(t: PlanTask) {
    void undoAction(`Plan gelöscht: ${t.title}`, () => deletePlanTask(t))
      .then(refresh)
      .catch((e: unknown) => notifyError(errorText(e)))
  }

  function start(task: PlanTask, machine: Machine | null, tractor: Machine | null) {
    record({
      task,
      machine_id: machine?.id ?? null,
      machine_name: machine?.name ?? null,
      tractor_id: tractor?.id ?? null,
      tractor_name: tractor?.name ?? null,
      width_m: machine?.width_m ?? null,
      started_at: new Date().toISOString(),
    })
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 pb-24">
      <div className="flex items-baseline justify-between gap-2">
        <PageTitle icon="plan">{view === 'journal' ? 'Betriebsjournal' : 'Arbeitsplan'}</PageTitle>
        <span className="flex items-baseline gap-3">
          <Link to="../maschinen" className="link-btn text-sm text-brand-700">
            Maschinen
          </Link>
          {(canWrite || canWork) && (
            <button type="button" onClick={() => setCreating(true)} className="min-h-11 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white">
              + Arbeit planen
            </button>
          )}
        </span>
      </div>

      <div className="inline-flex overflow-hidden rounded-lg border border-gray-300 text-sm" role="tablist">
        {(['plan', 'journal'] as const).map((v) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`min-h-11 px-4 ${view === v ? 'bg-gray-800 text-white' : 'bg-white text-gray-700'}`}>
            {v === 'plan' ? 'Plan' : 'Betriebsjournal'}
          </button>
        ))}
      </div>
      {doneMsg && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900">✓ {doneMsg}</p>}
      {notice && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="-my-1 grid min-h-11 min-w-11 place-items-center rounded-lg" aria-label="Hinweis schliessen">
            ✕
          </button>
        </div>
      )}
      {view === 'journal' && data && (
        <>
          <FarmJournalList entries={data.journal} photos={data.photos} onFollowUp={canWork ? setFollowUp : undefined} onEdit={canWork ? setEditingJournal : undefined} />
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
            <span>seit {fmtDate(journalSince)}</span>
            {hasOlderJournal(data.journalOldest, journalSince) && (
              <button type="button" onClick={() => setJournalDays((d) => d + JOURNAL_STEP_DAYS)} disabled={loading} className="min-h-11 rounded-lg border border-gray-300 bg-white px-3 text-gray-800 disabled:opacity-40">
                ältere laden ({JOURNAL_STEP_DAYS} Tage)
              </button>
            )}
          </div>
        </>
      )}

      {view === 'plan' && active && (
        <div className={`space-y-2 rounded-lg p-3 text-sm ${recording ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900'}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-semibold">
              {recording ? '● Läuft auf diesem Gerät' : 'Unterbrochen'}: {active.task.title} · {fmtDate(active.task.date)}
              {active.machine_name ? ` · ${active.machine_name}` : ''}
              {active.tractor_name ? ` + ${active.tractor_name}` : ''}
            </span>
            <span className="text-xs">
              {visited.size} / {active.task.items.length} Parzellen befahren
            </span>
          </div>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs sm:grid-cols-3">
            {active.task.items.map((it) => (
              <li key={it.parcel_id} className={visited.has(it.parcel_id) ? 'font-semibold' : 'opacity-70'}>
                {visited.has(it.parcel_id) ? '✓' : '○'} {it.parcel_name}
                {it.amount != null && it.unit ? ` · ${it.amount} ${UNIT[it.unit] ?? it.unit}` : ''}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            {recording ? (
              <button type="button" onClick={() => navigate('../tracking')} className="min-h-11 rounded-lg bg-green-600 px-3 py-1.5 text-sm font-medium text-white">
                🧭 Tracking öffnen
              </button>
            ) : (
              canTrack && (
                <>
                  <button type="button" onClick={() => record(active)} className="min-h-11 rounded-lg bg-green-600 px-3 py-1.5 text-sm font-medium text-white">
                    ▶ Aufzeichnung fortsetzen
                  </button>
                  <button type="button" onClick={() => setFinishing(true)} className="min-h-11 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-sm font-medium">
                    Ausführung abschliessen
                  </button>
                </>
              )
            )}
          </div>
        </div>
      )}

      {loading && !data && <p className="text-center text-gray-500">Lädt…</p>}
      {view === 'plan' && data && dates.length === 0 && planOverdue.length === 0 && (
        <p className="rounded-lg bg-white p-4 text-sm text-gray-600 shadow-sm">
          Nichts geplant. Mit «+ Arbeit planen» hier planen — oder im Raster einen Tag ab heute öffnen und «Arbeit planen» wählen.
        </p>
      )}

      {view === 'plan' && dates.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {dates.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setChosen(d)}
              className={`min-h-11 rounded-full px-3 py-1 text-sm ${
                d === date ? 'bg-brand-700 text-white' : d < today ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-700'
              }`}
            >
              {d === today ? 'Heute' : weekday(d)}
              {d < today && ' · überfällig'}
            </button>
          ))}
        </div>
      )}

      {view === 'plan' &&
        work.map((w) => (
          <WorkTaskCard
            key={w.id}
            task={w}
            personName={data?.people.find((p) => p.id === w.person_id)?.name ?? null}
            photoIds={(() => {
              const o = followUpOf(w)
              const j = o?.kind === 'farm_journal' ? data?.journal.find((x) => x.id === o.id) : undefined
              return [...(data?.photos.get(w.id) ?? []), ...(o ? (data?.photos.get(o.id) ?? []) : []), ...(j?.task_id ? (data?.photos.get(j.task_id) ?? []) : [])]
            })()}
            originTitle={(() => {
              const o = followUpOf(w)
              return o ? (data?.originTitles.get(o.id) ?? null) : null
            })()}
            onFollowUp={setFollowUp}
            canWrite={canWork}
            onComplete={() => setCompletingWork(w)}
            onEdit={() => setEditingWork(w)}
          />
        ))}
      {view === 'plan' && tasks.map((t) => (
        <TaskCard
          flow={data?.flow ?? new Map()}
          key={t.key}
          task={t}
          machines={data?.machines ?? []}
          canTrack={canTrack && !active}
          canWrite={canWrite}
          onStart={(m, tr) => start(t, m, tr)}
          onComplete={() => setCompleting(t)}
          onDelete={() => removePlan(t)}
        />
      ))}
      {view === 'plan' && planOverdue.length > 0 && (
        <details className="rounded-lg border border-amber-300 bg-amber-50">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-semibold text-amber-900">Überfällig ({planOverdue.length}) — geplant vor mehr als 14 Tagen</summary>
          <div className="space-y-2 p-2">
            {planOverdue.map((t) => (
              <div key={t.key} className="space-y-1">
                <div className="px-1 text-xs font-medium text-amber-900">geplant {fmtDate(t.date)}</div>
                <TaskCard
                  flow={data?.flow ?? new Map()}
                  task={t}
                  machines={data?.machines ?? []}
                  canTrack={false}
                  canWrite={canWrite}
                  onStart={() => undefined}
                  onComplete={() => setCompleting(t)}
                  onDelete={() => removePlan(t)}
                />
              </div>
            ))}
          </div>
        </details>
      )}
      {view === 'plan' && data && <CancelledTaskList tasks={data.cancelled} canWrite={canWork} onReopened={(t) => (setChosen(t.planned_date ?? today), setDoneMsg(`Wieder offen: ${t.title}`), refresh())} />}

      {creating && (
        <TaskCreateDialog
          onClose={() => setCreating(false)}
          onSaved={(d) => {
            setCreating(false)
            setChosen(d)
            refresh()
          }}
          onParcelWork={(workKey, parcels, d) => {
            setCreating(false)
            setParcelPlan({ workKey, parcels, date: d })
          }}
          onDoneNow={(id) => {
            setCreating(false)
            setDoneNowId(id)
            refresh()
          }}
        />
      )}
      {editingWork && (
        <TaskCreateDialog
          editing={editingWork}
          onClose={() => setEditingWork(null)}
          onSaved={(d) => {
            setEditingWork(null)
            setChosen(d)
            setDoneMsg(`Geändert: ${editingWork.title}`)
            refresh()
          }}
          onParcelWork={() => setEditingWork(null)}
          onDoneNow={() => setEditingWork(null)}
          onCancelled={(t, fromShop) => {
            setEditingWork(null)
            setDoneMsg(`Abgesagt: ${t.title}`)
            setNotice(fromShop ? `Anfrage im Shop ablehnen: «${t.title}» kam aus dem Shop — der Shop erfährt von der Absage nichts. Kontaktdaten sind hier entfernt.` : null)
            refresh()
          }}
        />
      )}
      {editingJournal && (
        <FarmJournalEditDialog
          entry={editingJournal}
          onClose={() => setEditingJournal(null)}
          onSaved={(msg) => {
            setEditingJournal(null)
            setDoneMsg(msg)
            refresh()
          }}
        />
      )}
      {parcelPlan && (
        <PlanCreateDialog
          seasonYear={Number(today.slice(0, 4))}
          initialDate={parcelPlan.date}
          initialWorkKey={parcelPlan.workKey || undefined}
          initialParcels={parcelPlan.parcels}
          onClose={() => setParcelPlan(null)}
          onSaved={(d) => {
            setParcelPlan(null)
            setChosen(d)
            refresh()
          }}
        />
      )}
      {followUp && (
        <FollowUpDialog
          origin={followUp}
          onClose={() => setFollowUp(null)}
          onSaved={(due) => {
            setDoneMsg(`Pendenz fällig ${fmtDate(due)}`)
            refresh()
          }}
        />
      )}
      {completingWork && (
        <CompleteTaskDialog
          task={completingWork}
          onClose={() => setCompletingWork(null)}
          onDone={(refs, wantFollowUp) => {
            const t = completingWork
            setCompletingWork(null)
            setDoneMsg(`Eingetragen: ${refs.join(', ')}`)
            if (wantFollowUp) setFollowUp({ kind: 'work_task', id: t.id, title: t.title, area: t.area, targets: t.targets })
            refresh()
          }}
        />
      )}
      {finishing && active && (
        <CompletePlanDialog
          task={active.task}
          visited={visited}
          tanks={tanksByParcel}
          onClose={() => setFinishing(false)}
          onCancelPlan={() => {
            updateActive(null)
            setFinishing(false)
          }}
          onDone={async (done, date, amounts) => {
            await undoAction(`Erledigt: ${active.task.title}`, () => completePlan(active, done, date, amounts))
            updateActive(null)
            setFinishing(false)
            refresh()
          }}
        />
      )}
      {completing && (
        <CompletePlanDialog
          task={completing}
          onClose={() => setCompleting(null)}
          onDone={async (done, date, amounts) => {
            await undoAction(`Erledigt: ${completing.title}`, () => completePlan({ task: completing }, done, date, amounts))
            setCompleting(null)
            refresh()
          }}
        />
      )}
    </div>
  )
}

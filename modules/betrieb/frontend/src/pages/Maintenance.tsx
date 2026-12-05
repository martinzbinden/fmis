import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useHasPermission } from '@fmis/core/AuthContext'
import { useQuery } from '../hooks/useQuery'
import MachineMaintenance, { ENTRY_LABEL, machineStatuses, STATE_LABEL, STATE_STYLE, TodoLine } from '../components/MachineMaintenance'
import { fmtDate, todayIso } from '../lib/format'
import { CATEGORY_ICON, CATEGORY_LABEL, categoryOf, counterUnit, openTodos, parseTaskIds, TEMPLATES, todoOverdue, type DueState } from '../lib/maintenance'
import { applyTemplates, loadMaintenanceData } from '../lib/maintenanceData'
import { costsByYear, loadDeletedMachines } from '../lib/machineJournal'
import type { PGlite } from '@electric-sql/pglite'
import type { MachineCategory } from '../types'
import PageTitle from '@fmis/core/PageTitle'

const CATEGORIES: MachineCategory[] = ['zugfahrzeug', 'anbaugeraet', 'anhaenger', 'auto', 'uebrige']
const STORAGE_KEY = 'wiesenjournal_wartung_view'

async function load(pg: PGlite) {
  const [data, deletedMachines] = await Promise.all([loadMaintenanceData(pg), loadDeletedMachines(pg)])
  return { ...data, deletedMachines }
}

const chf = (v: number) => `CHF ${v.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function loadView(): { category: MachineCategory | 'alle'; onlyDue: boolean; tab: 'plan' | 'journal' } {
  try {
    return { category: 'alle', onlyDue: false, tab: 'plan', ...(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as object) }
  } catch {
    return { category: 'alle', onlyDue: false, tab: 'plan' }
  }
}

/** Wartungsjournal aller Maschinen: Kategorien als Knöpfe, je Maschine der
 * Wartungsplan mit Fälligkeit (Stundenzähler/km bzw. GPS-Stunden und
 * Monate) und das Journal; Kosten je Jahr und Eigentümer. */
export default function Maintenance() {
  const { data, loading, refresh } = useQuery(load, [])
  const canWrite = useHasPermission('betrieb:tracking:write')
  const [view, setViewState] = useState(loadView)
  const setView = (patch: Partial<typeof view>) => {
    const next = { ...view, ...patch }
    setViewState(next)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // nur bis zum Neuladen
    }
  }
  const [open, setOpen] = useState<Set<string>>(new Set())
  const today = todayIso()
  const [busy, setBusy] = useState(false)

  const rows = useMemo(() => {
    if (!data) return []
    return data.machines
      .filter((m) => m.active)
      .map((m) => {
        const statuses = machineStatuses(m, data.tasks, data.log, data.tracksByMachine.get(m.id) ?? [])
        const counts: Record<DueState, number> = { faellig: 0, bald: 0, offen: 0, ok: 0 }
        for (const s of statuses) counts[s.state]++
        return { m, category: categoryOf(m), statuses, counts, todos: openTodos(data.todos, today, m.id) }
      })
  }, [data, today])

  const inCategory = rows.filter((r) => view.category === 'alle' || r.category === view.category)
  const shown = inCategory.filter((r) => !view.onlyDue || r.counts.faellig + r.counts.bald + r.todos.length > 0)
  const todosInCategory = inCategory.flatMap((r) => r.todos.map((t) => ({ t, m: r.m })))
  const sortedTodos = openTodos(
    todosInCategory.map((x) => x.t),
    today,
  ).map((t) => todosInCategory.find((x) => x.t === t)!)
  const withoutPlan = rows.filter((r) => r.statuses.length === 0 && (TEMPLATES[r.m.kind] ?? []).length > 0)
  const total = (s: DueState) => inCategory.reduce((sum, r) => sum + r.counts[s], 0)

  // Journal: alle Einträge der Kategorie (auch gelöschter Maschinen), Kosten je Jahr und Eigentümer
  const byId = new Map([...(data?.deletedMachines ?? []), ...(data?.machines ?? [])].map((m) => [m.id, m]))
  const taskName = new Map((data?.tasks ?? []).map((t) => [t.id, t.title]))
  const journal = (data?.log ?? []).filter((l) => {
    const m = byId.get(l.machine_id)
    return m && (view.category === 'alle' || categoryOf(m) === view.category)
  })
  const costs = costsByYear(journal, byId)

  async function applyAll() {
    setBusy(true)
    try {
      await applyTemplates(withoutPlan.map((r) => r.m), data!.tasks)
      refresh()
    } finally {
      setBusy(false)
    }
  }

  const toggle = (id: string) => {
    const next = new Set(open)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setOpen(next)
  }

  return (
    <div className="mx-auto max-w-3xl space-y-3 p-4 pb-24">
      <div>
        <Link to="../maschinen" className="link-btn text-sm text-brand-700">
          ← Maschinen
        </Link>
        <PageTitle icon="wartung">Wartungsjournal</PageTitle>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(['alle', ...CATEGORIES] as const).map((c) => {
          const n = c === 'alle' ? rows.length : rows.filter((r) => r.category === c).length
          if (c !== 'alle' && n === 0) return null
          const due = rows.filter((r) => (c === 'alle' || r.category === c) && (r.counts.faellig > 0 || r.todos.some((t) => todoOverdue(t, today)))).length
          return (
            <button
              key={c}
              type="button"
              onClick={() => setView({ category: c })}
              className={`min-h-11 rounded-lg px-3 py-1.5 text-sm ${view.category === c ? 'bg-brand-700 text-white' : 'border border-gray-300 bg-white text-gray-700'}`}
            >
              {c === 'alle' ? 'Alle' : `${CATEGORY_ICON[c]} ${CATEGORY_LABEL[c]}`} <span className="opacity-70">{n}</span>
              {due > 0 && <span className="ml-1 rounded bg-red-600 px-1 text-xs font-semibold text-white">{due}</span>}
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        {(['plan', 'journal'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setView({ tab: t })}
            className={`min-h-11 rounded-lg px-3 py-1 ${view.tab === t ? 'bg-gray-800 text-white' : 'border border-gray-300 text-gray-600'}`}
          >
            {t === 'plan' ? 'Fälligkeiten' : 'Journal & Kosten'}
          </button>
        ))}
        {view.tab === 'plan' && (
          <>
            <label className="flex min-h-11 items-center gap-1.5 text-sm text-gray-600">
              <input type="checkbox" className="h-5 w-5" checked={view.onlyDue} onChange={(e) => setView({ onlyDue: e.target.checked })} />
              nur fällige, bald fällige und Pendenzen
            </label>
            <span className="flex gap-1 text-xs">
              {todosInCategory.length > 0 && (
                <span className="rounded bg-violet-100 px-1.5 py-0.5 text-violet-800">
                  {todosInCategory.length} {todosInCategory.length === 1 ? 'Pendenz' : 'Pendenzen'}
                </span>
              )}
              {(['faellig', 'bald', 'offen'] as const).map((s) =>
                total(s) ? (
                  <span key={s} className={`rounded px-1.5 py-0.5 ${STATE_STYLE[s]}`}>
                    {total(s)} {STATE_LABEL[s]}
                  </span>
                ) : null,
              )}
            </span>
          </>
        )}
      </div>

      {loading && !data && <p className="text-center text-gray-500">Lädt…</p>}

      {view.tab === 'plan' && canWrite && withoutPlan.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
          <span>
            {withoutPlan.length} {withoutPlan.length === 1 ? 'Maschine hat' : 'Maschinen haben'} noch keinen Wartungsplan. Die Standard-Pläne enthalten übliche
            Intervalle (Ölwechsel, Filter, Abschmieren, Kontrollen) — danach an die Betriebsanleitung anpassen.
          </span>
          <button type="button" disabled={busy} onClick={() => void applyAll()} className="min-h-11 rounded-lg bg-sky-700 px-3 py-1.5 text-white disabled:opacity-50">
            {busy ? 'Übernimmt…' : 'Standard-Pläne übernehmen'}
          </button>
        </div>
      )}

      {view.tab === 'plan' && sortedTodos.length > 0 && (
        <div className="rounded-lg border border-violet-200 bg-white p-3 text-sm shadow-sm">
          <h2 className="mb-1 text-xs font-semibold uppercase text-violet-800">Offene Pendenzen</h2>
          <ul className="divide-y">
            {sortedTodos.map(({ t, m }) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(new Set(open).add(m.id))
                    setTimeout(() => document.getElementById(`wartung-${m.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
                  }}
                  className="min-h-11 w-full py-1.5 text-left"
                >
                  <TodoLine todo={t} machineName={m.name} today={today} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.tab === 'plan' && (
        <ul className="space-y-2">
          {shown.map(({ m, counts, statuses, todos }) => {
            const isOpen = open.has(m.id)
            return (
              <li key={m.id} id={`wartung-${m.id}`} className="scroll-mt-16 rounded-lg bg-white shadow-sm">
                <button type="button" onClick={() => toggle(m.id)} className="flex w-full items-center gap-2 p-3 text-left">
                  <span className="text-lg">{CATEGORY_ICON[categoryOf(m)]}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-gray-800">{m.name}</span>
                    <span className="block text-xs text-gray-500">
                      {m.owner ? `gehört ${m.owner} · ` : ''}
                      {statuses.length ? `${statuses.length} ${statuses.length === 1 ? 'Aufgabe' : 'Aufgaben'}` : 'kein Wartungsplan'}
                      {statuses[0] && statuses[0].state !== 'ok' && statuses[0].state !== 'offen' ? ` · ${statuses[0].task.title}` : ''}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-wrap justify-end gap-1 text-xs">
                    {todos.length > 0 && (
                      <span className={`rounded px-1.5 py-0.5 font-medium ${todos.some((t) => todoOverdue(t, today)) ? 'bg-red-100 text-red-800' : 'bg-violet-100 text-violet-800'}`}>
                        {todos.length} {todos.length === 1 ? 'Pendenz' : 'Pendenzen'}
                      </span>
                    )}
                    {(['faellig', 'bald', 'offen'] as const).map((s) =>
                      counts[s] ? (
                        <span key={s} className={`rounded px-1.5 py-0.5 font-medium ${STATE_STYLE[s]}`}>
                          {counts[s]} {STATE_LABEL[s]}
                        </span>
                      ) : null,
                    )}
                    {statuses.length > 0 && counts.faellig + counts.bald + counts.offen === 0 && (
                      <span className={`rounded px-1.5 py-0.5 font-medium ${STATE_STYLE.ok}`}>alles ok</span>
                    )}
                  </span>
                  <span className="text-gray-300">{isOpen ? '▴' : '▾'}</span>
                </button>
                {isOpen && data && (
                  <div className="border-t p-3">
                    <MachineMaintenance
                      machine={m}
                      tasks={data.tasks}
                      log={data.log}
                      todos={data.todos}
                      tracks={data.tracksByMachine.get(m.id) ?? []}
                      canWrite={canWrite}
                      onChanged={refresh}
                    />
                    <Link to={`../maschinen/${m.id}`} className="link-btn mt-1 text-sm text-brand-700">
                      Maschine →
                    </Link>
                  </div>
                )}
              </li>
            )
          })}
          {data && shown.length === 0 && <p className="text-center text-sm text-gray-500">Nichts fällig.</p>}
        </ul>
      )}

      {view.tab === 'journal' && (
        <div className="space-y-3">
          {costs.length > 0 && (
            <div className="rounded-lg bg-white p-3 text-sm shadow-sm">
              <h2 className="mb-1 text-xs font-semibold uppercase text-gray-500">Kosten je Jahr</h2>
              <table className="w-full text-sm">
                <tbody>
                  {costs.map(({ year, owners, deleted }) => (
                    <tr key={year} className="border-t first:border-0">
                      <td className="py-1 pr-2 align-top font-medium text-gray-700">{year}</td>
                      <td className="py-1 text-gray-600">
                        {[...owners].map(([o, v]) => `${o === 'eigene' ? 'eigene Maschinen' : o}: ${chf(v)}`).join(' · ')}
                        {deleted > 0 && <span className="block text-xs text-gray-500">davon Maschinen (gelöscht): {chf(deleted)}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {journal.length === 0 ? (
            <p className="text-center text-sm text-gray-500">Noch keine Einträge.</p>
          ) : (
            <ul className="divide-y rounded-lg bg-white shadow-sm">
              {journal.map((l) => {
                const m = byId.get(l.machine_id)!
                const gone = m.deleted_at != null
                const body = (
                  <>
                    <div className="flex justify-between gap-2">
                      <span className="text-gray-800">
                        {fmtDate(l.done_date)} · <b>{m.name}</b>
                        {gone ? ' (gelöscht)' : ''} · {ENTRY_LABEL[l.entry_type]}
                        {l.counter != null ? ` · ${l.counter.toLocaleString('de-CH')} ${counterUnit(m)}` : ''}
                      </span>
                      {l.cost_chf != null && <span className="shrink-0">{chf(l.cost_chf)}</span>}
                    </div>
                    <div className="text-xs text-gray-500">
                      {[l.title, ...parseTaskIds(l.task_ids).map((id) => taskName.get(id) ?? 'gelöschte Aufgabe'), l.material, l.done_by, m.owner ? `gehört ${m.owner}` : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </>
                )
                // Korrigieren auf der Seite der Maschine; gelöschte Maschinen haben keine mehr
                return (
                  <li key={l.id} className="text-sm">
                    {gone ? (
                      <div className="px-3 py-2">{body}</div>
                    ) : (
                      <Link to={`../maschinen/${m.id}`} className="block min-h-11 px-3 py-2 active:bg-gray-50">
                        {body}
                      </Link>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

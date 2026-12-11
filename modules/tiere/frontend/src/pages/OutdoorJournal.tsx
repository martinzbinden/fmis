import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useHasPermission } from '@fmis/core/AuthContext'
import { useQuery } from '../hooks/useQuery'
import CounterBadge from '../components/CounterBadge'
import { addDaysIso, fmtDate, todayIso } from '../lib/format'
import { addLaufhofDays, loadHerdData, setLaufhof, type HerdData } from '../lib/herds'
import { checkedUntil, hasSchedule, monthPlan, planWarning, SUGGEST_LABEL, type MonthPlan, type PlanWarning } from '../lib/laufhofPlan'
import LaufhofReminder, { dayChip } from '../components/LaufhofReminder'
import Modal from '../components/Modal'
import type { HerdGroup } from '../types'
import { errorText, notifyError, notifySuccess } from '@fmis/core/toast'
import { compositionAt, compositionText } from '../lib/herdModel'
import { monthGrid, WEEKDAYS_SHORT } from '../lib/monthGrid'
import { accessIndex, ACCESS_LABEL, daysInMonth, isWinterMonth, monthCounter, RAUS_SUMMER_WEIDE_DAYS, RAUS_WINTER_ACCESS_DAYS, type GroupDay } from '../lib/outdoorAccess'
import PageTitle from '@fmis/core/PageTitle'

const CELL: Record<string, { text: string; cls: string }> = {
  weide: { text: 'W', cls: 'bg-emerald-100 text-emerald-800' },
  laufhof: { text: 'L', cls: 'bg-sky-200 text-sky-900' },
  laufhof_staendig: { text: 'L', cls: 'bg-sky-50 font-normal text-sky-400' },
}

/** Zelleninhalt für Tabelle und Handy-Kalender; null = Tag ohne Tiere. */
function cellView(c: GroupDay | null, date: string, canWrite: boolean) {
  if (!c || c.animals <= 0) return null
  const look = c.kind ? CELL[c.kind] : null
  const togglable = canWrite && c.kind !== 'weide' && c.stallLaufhof !== 'staendig'
  return {
    togglable,
    text: look?.text ?? (togglable ? '·' : ''),
    cls: look?.cls ?? (togglable ? 'text-gray-300 hover:bg-sky-50' : ''),
    title: `${date}: ${c.kind ? ACCESS_LABEL[c.kind] : 'kein Auslauf'} (${c.animals} Tiere)`,
  }
}

interface MonthWarning {
  g: HerdGroup
  plan: MonthPlan
  warning: PlanWarning
  schedule: boolean
}

/** Zusatztage eines Monats wählen und in einem Schritt eintragen; Tage nach heute nur zur Planung. */
function SupplementDialog({ data, w, today, onClose }: { data: HerdData; w: MonthWarning; today: string; onClose: () => void }) {
  const [off, setOff] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const writable = w.plan.supplements.filter((s) => s.date <= today)
  const later = w.plan.supplements.filter((s) => s.date > today)
  const chosen = writable.filter((s) => !off.has(s.date)).map((s) => s.date)

  async function save() {
    setBusy(true)
    try {
      const n = await addLaufhofDays(data, w.g, chosen)
      notifySuccess(`Laufhof «${w.g.name}»: ${n} ${n === 1 ? 'Tag' : 'Tage'} eingetragen`)
      onClose()
    } catch (e) {
      notifyError(`Laufhof nicht gespeichert: ${errorText(e)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={`Laufhof ergänzen: ${w.g.name}`} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p className="text-gray-600">
          {w.schedule ? 'Nach Schema' : 'Bisher'} {w.plan.projected} von {w.plan.target} Auslauftagen. Vorschlag für die fehlenden Tage — abwählen, was nicht stimmt.
        </p>
        {writable.length > 0 && (
          <ul className="space-y-1">
            {writable.map((s) => (
              <li key={s.date}>
                <label className="flex min-h-11 items-center gap-3 rounded border border-gray-200 px-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    checked={!off.has(s.date)}
                    onChange={(e) =>
                      setOff((prev) => {
                        const next = new Set(prev)
                        if (e.target.checked) next.delete(s.date)
                        else next.add(s.date)
                        return next
                      })
                    }
                  />
                  <span className="font-medium">{dayChip(s.date)}</span>
                  <span className="text-xs text-gray-500">{SUGGEST_LABEL[s.kind]}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {later.length > 0 && (
          <p className="rounded bg-sky-50 p-2 text-xs text-sky-900">
            Noch einplanen (erst am Tag eintragen): {later.map((s) => `${dayChip(s.date)} (${SUGGEST_LABEL[s.kind]})`).join(', ')}
          </p>
        )}
        {w.plan.missing > 0 && <p className="text-xs text-red-700">Auch mit allen möglichen Tagen fehlen {w.plan.missing}.</p>}
        <button type="button" disabled={busy || chosen.length === 0} onClick={() => void save()} className="min-h-12 w-full rounded-lg bg-brand-600 py-2 font-semibold text-white disabled:opacity-50">
          {chosen.length === 1 ? '1 Laufhofgang eintragen' : `${chosen.length} Laufhofgänge eintragen`}
        </button>
      </div>
    </Modal>
  )
}

const shiftMonth = (month: string, by: number) => {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1))
  return d.toISOString().slice(0, 7)
}

/** Auslaufjournal (RAUS) je Monat: Gruppen × Tage aus Weide, Laufhof und
 * ständigem Laufhof; Laufhofgänge per Tipp in der Zelle. Druckbar. */
export default function OutdoorJournal() {
  const today = todayIso()
  const [month, setMonth] = useState(today.slice(0, 7))
  const { data, loading, refresh } = useQuery(() => loadHerdData(), [])
  const canWrite = useHasPermission('tiere:herden:write')
  const [busy, setBusy] = useState(false)
  const idx = useMemo(() => (data ? accessIndex(data) : null), [data])

  const days = useMemo(() => Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`), [month])
  const rows = useMemo(() => {
    if (!data || !idx) return []
    return data.groups
      .map((g) => ({ g, cells: days.map((d) => (d <= today ? idx.groupDay(g.id, d) : null)) }))
      .filter((r) => r.cells.some((c) => c && c.animals > 0))
  }, [data, idx, days, today])

  async function toggle(groupId: string, date: string, on: boolean) {
    if (!data) return
    setBusy(true)
    try {
      await setLaufhof(data, groupId, date, on)
      refresh()
    } finally {
      setBusy(false)
    }
  }

  // RAUS-Prüfung je Gruppe für den ganzen Monat (Winter): mit Schema nach Schema gerechnet, sonst nach dem Zähler
  const warnings = useMemo<MonthWarning[]>(() => {
    if (!data || !idx || !isWinterMonth(month)) return []
    const out: MonthWarning[] = []
    for (const g of data.groups) {
      const checked = checkedUntil(g, data.laufhof, today)
      const plan = monthPlan(idx, g, month, today, checked ? addDaysIso(checked, 1) : today)
      const schedule = hasSchedule(g)
      const warning = planWarning(plan, schedule, monthCounter(idx, g.id, month, today)?.state ?? null)
      if (plan && warning) out.push({ g, plan, warning, schedule })
    }
    return out
  }, [data, idx, month, today])
  const [supplement, setSupplement] = useState<MonthWarning | null>(null)

  const winter = isWinterMonth(month)
  const monthLabel = new Date(`${month}-15T12:00:00`).toLocaleDateString('de-CH', { month: 'long', year: 'numeric' })
  const lastDay = days[days.length - 1]
  const grid = useMemo(() => monthGrid(month), [month])
  const compDate = today < lastDay ? (today < days[0] ? days[0] : today) : lastDay
  const view = idx
    ? rows.map((r) => ({
        ...r,
        counter: monthCounter(idx, r.g.id, month, today),
        comp: compositionAt(r.g.id, data!.members, data!.counts, compDate),
        views: r.cells.map((c, i) => cellView(c, days[i], canWrite)),
      }))
    : []

  return (
    <div className="space-y-3 p-4 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle icon="auslauf">Auslaufjournal {monthLabel}</PageTitle>
        {/* am Handy umbrechen: bei 375 px ragte der Kopf sonst seitlich hinaus */}
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 print:hidden">
          <div className="flex min-w-0 items-center gap-1">
            <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Vormonat" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-gray-300 bg-white text-lg">
              ‹
            </button>
            <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Monat" className="h-11 min-w-0 max-w-[11rem] rounded-lg border border-gray-300 px-2 text-sm" />
            <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Folgemonat" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-gray-300 bg-white text-lg">
              ›
            </button>
          </div>
          <button type="button" onClick={() => window.print()} className="h-11 rounded-lg border border-gray-300 bg-white px-3 text-sm">
            🖨 Drucken
          </button>
          <Link to={`/tiere/weide?jahr=${month.slice(0, 4)}`} className="inline-flex min-h-11 items-center px-2 text-sm text-brand-700">
            Jahr
          </Link>
          <Link to="/tiere" className="inline-flex min-h-11 items-center px-2 text-sm text-brand-700">
            Herden
          </Link>
        </div>
      </div>
      <p className="text-xs text-gray-500">
        {winter
          ? `Winter: mindestens ${RAUS_WINTER_ACCESS_DAYS} Auslauftage im Monat (Weide oder Laufhof).`
          : `Sommer: mindestens ${RAUS_SUMMER_WEIDE_DAYS} Weidetage im Monat; Laufhof zählt nicht.`}{' '}
        Vorgabe anteilig, wenn eine Gruppe nicht den ganzen Monat Tiere hat. <b>W</b> Weide · <b>L</b> Laufhof · <span className="text-sky-400">L</span> Laufhof ständig zugänglich.
        {canWrite && ' Tipp auf eine Zelle bei Gruppen in Ställen mit zeitweisem Laufhof setzt oder entfernt den Laufhofgang.'}
      </p>

      {data && <LaufhofReminder data={data} />}

      {warnings.length > 0 && (
        <section aria-label="RAUS-Prüfung" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 print:hidden">
          <h2 className="font-semibold">Auslauftage {monthLabel}</h2>
          <ul className="space-y-2">
            {warnings.map((w) => (
              <li key={w.g.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0">
                  <b>{w.g.name}</b>: {w.schedule ? 'nach Schema' : 'bisher'} {w.plan.projected} von {w.plan.target}
                  {w.warning === 'verfehlt' ? ` · Vorgabe nicht erreichbar (fehlen ${w.plan.missing})` : ''}
                  {w.plan.supplements.length > 0 && (
                    <span className="block text-xs">
                      {w.plan.supplements.some((s) => s.kind === 'ergaenzung') ? 'Ergänzung' : 'Zusatz'}: {w.plan.supplements.map((s) => dayChip(s.date)).join(', ')}
                    </span>
                  )}
                </span>
                {/* eintragen lässt sich nur bis heute; spätere Tage stehen oben zur Planung */}
                {canWrite && w.plan.supplements.some((x) => x.date <= today) && (
                  <button type="button" onClick={() => setSupplement(w)} className="min-h-11 rounded-lg bg-amber-700 px-3 font-semibold text-white">
                    Ergänzen
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {supplement && data && <SupplementDialog key={supplement.g.id} data={data} w={supplement} today={today} onClose={() => setSupplement(null)} />}

      {loading && !data && <p className="text-center text-gray-500">Lädt…</p>}
      {data && rows.length === 0 && <p className="rounded-lg bg-white p-4 text-sm text-gray-500 shadow-sm">Keine Gruppen mit Tieren in diesem Monat.</p>}

      {view.length > 0 && (
        <>
          {/* Handy: je Gruppe eine Karte mit Monatskalender (Mo–So) */}
          <div className="space-y-3 sm:hidden print:hidden">
            {view.map(({ g, cells, counter, comp, views }) => (
              <section key={g.id} className="rounded-lg bg-white p-3 shadow-sm">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="truncate font-medium text-gray-800">{g.name}</h2>
                    <p className="truncate text-xs text-gray-500">{comp.total ? `${comp.total}: ${compositionText(comp)}` : '—'}</p>
                  </div>
                  {counter && (
                    <div className="shrink-0">
                      <CounterBadge c={counter} compact />
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-7 gap-1 text-center">
                  {WEEKDAYS_SHORT.map((w, i) => (
                    <div key={w} className={`text-xs ${i >= 5 ? 'text-gray-400' : 'text-gray-500'}`}>
                      {w}
                    </div>
                  ))}
                  {grid.map((d, i) => {
                    if (!d) return <div key={`leer-${i}`} />
                    const di = Number(d.slice(8)) - 1
                    const v = views[di]
                    const isToday = d === today
                    const ring = isToday ? 'ring-2 ring-brand-600' : ''
                    const dayNum = <span className={`block text-[11px] leading-none ${isToday ? 'font-bold text-brand-700' : 'opacity-70'}`}>{di + 1}</span>
                    if (!v) {
                      return (
                        <div key={d} className={`flex min-h-11 flex-col items-center justify-start rounded bg-gray-50 pt-1 text-gray-300 ${ring}`}>
                          {dayNum}
                        </div>
                      )
                    }
                    return (
                      <button
                        key={d}
                        type="button"
                        disabled={!v.togglable || busy}
                        aria-label={v.title}
                        onClick={() => void toggle(g.id, d, !cells[di]!.laufhofEntry)}
                        className={`flex min-h-11 flex-col items-center justify-start rounded border border-gray-100 pt-1 font-semibold ${v.cls || 'text-gray-700'} ${ring}`}
                      >
                        {dayNum}
                        <span className="block text-lg leading-tight">{v.text}</span>
                      </button>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>

          <div className="hidden overflow-x-auto rounded-lg bg-white shadow-sm sm:block print:block">
            <table className="border-collapse text-xs">
              <thead>
                <tr className="text-gray-500">
                  <th className="sticky left-0 z-10 bg-white p-1 text-left font-medium">Gruppe</th>
                  {days.map((d) => {
                    const dow = new Date(`${d}T12:00:00`).getDay()
                    return (
                      <th key={d} className={`w-6 min-w-6 p-0.5 text-center font-normal ${dow === 0 || dow === 6 ? 'text-gray-500' : ''} ${d === today ? 'text-brand-700 underline' : ''}`}>
                        {Number(d.slice(8))}
                      </th>
                    )
                  })}
                  <th className="p-1 text-left font-medium">Tage</th>
                </tr>
              </thead>
              <tbody>
                {view.map(({ g, cells, counter, comp, views }) => (
                  <tr key={g.id} className="border-t">
                    <td className="sticky left-0 z-10 max-w-40 bg-white p-1">
                      <span className="block truncate font-medium text-gray-800">{g.name}</span>
                      <span className="block truncate text-xs text-gray-500">{comp.total ? `${comp.total}: ${compositionText(comp)}` : '—'}</span>
                    </td>
                    {views.map((v, i) => {
                      const d = days[i]
                      if (!v) return <td key={d} className="border-l border-gray-100 bg-gray-50" />
                      return (
                        <td key={d} className="border-l border-gray-100 p-0">
                          <button
                            type="button"
                            disabled={!v.togglable || busy}
                            title={v.title}
                            onClick={() => void toggle(g.id, d, !cells[i]!.laufhofEntry)}
                            className={`block h-7 w-6 text-center font-semibold ${v.cls}`}
                          >
                            {v.text}
                          </button>
                        </td>
                      )
                    })}
                    <td className="whitespace-nowrap p-1">{counter && <CounterBadge c={counter} compact />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="text-xs text-gray-500 print:hidden">Stand {fmtDate(today)}. Laufhof je Ort unter Herden → Orte.</p>
    </div>
  )
}

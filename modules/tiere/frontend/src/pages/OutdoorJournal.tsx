import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useHasPermission } from '@fmis/core/AuthContext'
import { useQuery } from '../hooks/useQuery'
import CounterBadge from '../components/CounterBadge'
import { fmtDate, todayIso } from '../lib/format'
import { loadHerdData, setLaufhof } from '../lib/herds'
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

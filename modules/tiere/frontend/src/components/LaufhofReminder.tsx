import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useHasPermission } from '@fmis/core/AuthContext'
import AppIcon from '@fmis/core/AppIcon'
import { errorText, notifyError, notifySuccess } from '@fmis/core/toast'
import { subscribeDataChanged } from '../db/write'
import { fmtDate, todayIso } from '../lib/format'
import { addLaufhofDays, loadHerdData, type HerdData } from '../lib/herds'
import { daysText, isoWeekday, laufhofReminders, WEEKDAY_LABEL, type LaufhofReminder as Reminder } from '../lib/laufhofPlan'
import { accessIndex } from '../lib/outdoorAccess'

/** «Di 8.12.» */
export const dayChip = (d: string) => `${WEEKDAY_LABEL[isoWeekday(d)]} ${Number(d.slice(8))}.${Number(d.slice(5, 7))}.`

/**
 * Erinnerung «Laufhof nachtragen» (Startseite und Auslaufjournal): je Gruppe mit Wochentag-Schema,
 * deren Laufhofgänge seit mehr als 2 Tagen vor gestern nicht bestätigt sind, der Vorschlag für die
 * offenen Tage bis heute (abwählbar). «Übernehmen» schreibt die Gänge und das Datum «erfasst bis» in
 * einem Schritt (Rückgängig wie üblich). Nur mit Schreibrecht für die Herden. Ohne `data` lädt die
 * Karte selbst (ohne Parzellen) und lädt bei Änderungen neu.
 */
export default function LaufhofReminder({ data: given }: { data?: HerdData }) {
  const canWrite = useHasPermission('tiere:herden:write')
  const [own, setOwn] = useState<HerdData | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => subscribeDataChanged(() => setTick((t) => t + 1)), [])
  useEffect(() => {
    if (!canWrite || given) return
    let alive = true
    loadHerdData(undefined, false)
      .then((d) => alive && setOwn(d))
      .catch(() => alive && setOwn(null))
    return () => {
      alive = false
    }
  }, [canWrite, given, tick])
  const data = given ?? own
  const today = todayIso()
  const reminders = useMemo(() => (data ? laufhofReminders(accessIndex(data), data.groups, data.laufhof, today) : []), [data, today])
  // abgewählte Tage je Gruppe (Vorgabe: alle vorgeschlagenen gewählt)
  const [off, setOff] = useState<Record<string, Set<string>>>({})
  const [busy, setBusy] = useState<string | null>(null)

  if (!canWrite || !data || reminders.length === 0) return null

  async function take(r: Reminder) {
    if (!data) return
    const skip = off[r.group.id] ?? new Set<string>()
    const dates = r.days.map((d) => d.date).filter((d) => !skip.has(d))
    setBusy(r.group.id)
    try {
      const n = await addLaufhofDays(data, r.group, dates, r.to)
      setOff((prev) => ({ ...prev, [r.group.id]: new Set() }))
      notifySuccess(`Laufhof «${r.group.name}»: ${n ? `${n} ${n === 1 ? 'Tag' : 'Tage'} eingetragen` : 'bestätigt'}, erfasst bis ${fmtDate(r.to)}`)
    } catch (e) {
      notifyError(`Laufhof nicht gespeichert: ${errorText(e)}`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section aria-label="Laufhof nachtragen" className="mt-3 rounded-xl bg-white p-4 text-sm shadow-sm first:mt-0">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-semibold text-gray-800">
          <AppIcon icon="auslauf" size={28} /> Laufhof nachtragen
        </span>
        <Link to="/tiere/auslauf" className="inline-flex min-h-11 items-center px-1 text-xs text-brand-700">
          Auslaufjournal →
        </Link>
      </div>
      <ul className="space-y-3">
        {reminders.map((r) => {
          const skip = off[r.group.id] ?? new Set<string>()
          const chosen = r.days.filter((d) => !skip.has(d.date)).length
          return (
            <li key={r.group.id} className="space-y-1.5">
              <div className="min-w-0">
                <span className="font-medium text-gray-800">{r.group.name}</span>{' '}
                <span className="text-xs text-gray-500">
                  {daysText(r.group.laufhof_days)} · {r.checked ? `erfasst bis ${fmtDate(r.checked)}` : 'noch nichts erfasst'}
                </span>
              </div>
              {r.days.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {r.days.map((d) => {
                    const on = !skip.has(d.date)
                    return (
                      <button
                        key={d.date}
                        type="button"
                        aria-pressed={on}
                        title={d.kind === 'ergaenzung' ? 'Ergänzungstag für die RAUS-Vorgabe' : 'nach Wochentag-Schema'}
                        onClick={() =>
                          setOff((prev) => {
                            const next = new Set(prev[r.group.id] ?? [])
                            if (on) next.add(d.date)
                            else next.delete(d.date)
                            return { ...prev, [r.group.id]: next }
                          })
                        }
                        className={`min-h-11 rounded-lg px-2 text-sm ${on ? 'bg-sky-600 font-medium text-white' : 'border border-gray-300 bg-white text-gray-400 line-through'}`}
                      >
                        {dayChip(d.date)}
                        {d.kind === 'ergaenzung' && <span className="ml-1 text-xs opacity-80">+</span>}
                      </button>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-gray-500">Seit {fmtDate(r.from)} keine Laufhoftage nach Schema offen.</p>
              )}
              {r.truncated && <p className="text-xs text-gray-500">Ältere Tage im Auslaufjournal nachtragen.</p>}
              <button
                type="button"
                disabled={busy != null}
                onClick={() => void take(r)}
                className="min-h-11 rounded-lg bg-brand-600 px-3 font-semibold text-white disabled:opacity-50"
              >
                Übernehmen{chosen ? ` (${chosen})` : ''}
              </button>
            </li>
          )
        })}
      </ul>
      {reminders.some((r) => r.days.some((d) => d.kind === 'ergaenzung')) && <p className="mt-2 text-xs text-gray-500">+ = Ergänzungstag für die RAUS-Vorgabe</p>}
    </section>
  )
}

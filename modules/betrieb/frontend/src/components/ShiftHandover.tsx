import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { getViewedUserEmail } from '@fmis/core/auth'
import { useHasPermission } from '@fmis/core/AuthContext'
import { errorText, notifyError } from '@fmis/core/toast'
// mit Sync des Moduls Betrieb: wird auch aus anderen Modulen eingebunden (Stall), darum nicht über den DbContext
import { getSyncedDb } from '../db/access'
import { subscribeDataChanged } from '../db/write'
import { addDays, localToday, timeOn } from '../lib/duty'
import {
  createAreaType,
  currentPart,
  loadHandover,
  loadLocations,
  openInShift,
  shiftCards,
  type DayPart,
  type DutyLocation,
  type HandoverCheck,
  type HandoverItem,
  type HandoverTarget,
  type Shift,
  type ShiftCard,
} from '../lib/handover'
import { cardChoices, dayText, decodeLocation, defaultLocation, encodeLocation, locationOptions, locationTypes, saveOrder, swapWithNeighbor, wholeLabel } from '../lib/shiftView'
import type { DutyType } from '../types'
import HandoverForm from './HandoverForm'
import HandoverHistory from './HandoverHistory'
import HandoverList from './HandoverList'

const STORE_KEY = 'fmis_handover_standort'
const readStored = () => {
  try {
    return decodeLocation(localStorage.getItem(STORE_KEY))
  } catch {
    return undefined
  }
}
const writeStored = (id: string | null) => {
  try {
    localStorage.setItem(STORE_KEY, encodeLocation(id))
  } catch {
    // ohne Speicher halt jedes Mal die Vorgabe
  }
}

const chip = (on: boolean) => `min-h-11 rounded-full border px-3 text-sm ${on ? 'border-brand-700 bg-brand-700 font-semibold text-white' : 'border-gray-300 bg-white text-gray-700'}`
const small = 'min-h-11 min-w-11 rounded-lg border border-gray-300 bg-white px-2 text-sm active:bg-gray-100 disabled:opacity-40'

interface Data {
  types: DutyType[]
  locations: DutyLocation[]
  items: HandoverItem[]
  checks: HandoverCheck[]
  people: { id: string; name: string; email: string | null }[]
  /** besetzte Plätze des Tages */
  shifts: { type_id: string; person_id: string }[]
}

/** Übergabe einer Schicht (Standort + Tag + Tageszeit): Karte «Ganzer Standort» und die Unterkarten des Standorts
 * zum Lesen, Abhaken und Erfassen; der Admin passt die Schicht an (Reihenfolge, verschieben, streichen, löschen).
 * Ohne `onShiftChange` merkt sich die Komponente die Schicht selbst (Stall), sonst kommt sie von aussen (Adresse). */
export default function ShiftHandover({
  preferAnimal = null,
  renderTargets,
  shift: wanted,
  onShiftChange,
  showHistory = false,
}: {
  /** Tierart der Seite (duty_types.animal): bestimmt den Vorgabe-Standort und die Tierart allgemeiner Punkte ohne Standort */
  preferAnimal?: string | null
  renderTargets?: (targets: HandoverTarget[], setTargets: (t: HandoverTarget[]) => void) => ReactNode
  shift?: Partial<Shift>
  onShiftChange?: (s: Shift) => void
  showHistory?: boolean
}) {
  const canWrite = useHasPermission('betrieb:tracking:write')
  const isAdmin = useHasPermission('betrieb:dienste:write')
  const [own, setOwn] = useState<Partial<Shift>>({})
  const req = onShiftChange ? (wanted ?? {}) : own
  const today = localToday()
  const date = req.date ?? today
  const part: DayPart = req.part ?? currentPart()

  const [data, setData] = useState<Data | null>(null)
  const load = useCallback(async () => {
    try {
      const pg = await getSyncedDb()
      const [types, locations, h, people, shifts] = await Promise.all([
        pg.query<DutyType>('select * from duty_types where deleted_at is null').then((r) => r.rows.map((t) => ({ ...t, duration_min: Number(t.duration_min), sort_order: Number(t.sort_order) || 0 }))),
        loadLocations(pg),
        loadHandover(pg, date),
        pg.query<{ id: string; name: string; email: string | null }>('select id, name, email from duty_people').then((r) => r.rows),
        pg.query<{ type_id: string; person_id: string }>('select type_id, person_id from duty_shifts where deleted_at is null and person_id is not null and date = $1 order by slot', [date]).then((r) => r.rows),
      ])
      setData({ types, locations, ...h, people, shifts })
    } catch {
      setData({ types: [], locations: [], items: [], checks: [], people: [], shifts: [] })
    }
  }, [date])
  useEffect(() => {
    void load()
    return subscribeDataChanged(() => void load())
  }, [load])

  const [adjust, setAdjust] = useState(false)
  const [adding, setAdding] = useState<string | null>(null)
  const [areaName, setAreaName] = useState('')
  const [busy, setBusy] = useState(false)

  const options = useMemo(() => (data ? locationOptions(data.locations, data.types) : []), [data])
  const locationId = !data
    ? null
    : req.locationId !== undefined && options.includes(req.locationId)
      ? req.locationId
      : defaultLocation(options, data.types, data.locations, preferAnimal, readStored())
  const shift: Shift = { locationId, date, part }
  const setShift = (s: Shift) => {
    setAdding(null)
    if (onShiftChange) onShiftChange(s)
    else setOwn(s)
  }

  const cards = useMemo(() => (data ? shiftCards(data.types, data.items, data.checks, shift, { locations: data.locations }) : []), [data, locationId, date, part])
  const peopleByEmail = useMemo(() => new Map((data?.people ?? []).filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p.name])), [data])

  if (!data) return <p className="py-4 text-center text-gray-500">Lädt…</p>

  const choices = cardChoices(data.types, data.locations, locationId, preferAnimal)
  const allSub = locationTypes(data.types, data.locations, locationId)
  const subCards = cards.filter((c) => c.type)
  const open = openInShift(cards)
  const myEmail = (getViewedUserEmail() ?? '').toLowerCase()
  const locName = (id: string | null) => (id ? (data.locations.find((l) => l.id === id)?.name ?? '?') : 'Ohne Standort')

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const header = (c: ShiftCard, k: number) => {
    if (!c.type) return <h3 className="font-semibold text-gray-800">{wholeLabel(locationId)}</h3>
    const t = c.type
    const assigned = c.timed ? data.shifts.filter((s) => s.type_id === t.id).map((s) => data.people.find((p) => p.id === s.person_id)) : []
    const mine = assigned.some((p) => !!p?.email && p.email.toLowerCase() === myEmail)
    return (
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 break-words">
          <h3 className="font-semibold text-gray-800">
            <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: t.color ?? '#64748b' }} aria-hidden />
            {c.timed && <span className="tabular-nums">{timeOn(t, date).start_time} </span>}
            {t.name}
            {t.animal?.trim() && <span className="ml-1 text-xs font-normal text-gray-500">{t.animal.trim()}</span>}
            {mine && <span className="ml-2 rounded-full bg-brand-700 px-2 py-0.5 text-xs font-semibold text-white">dein Dienst</span>}
          </h3>
          {c.timed && <div className="text-xs text-gray-600">{assigned.length ? assigned.map((p) => p?.name ?? '?').join(', ') : 'niemand eingeteilt'}</div>}
        </div>
        {adjust && isAdmin && (
          <div className="flex shrink-0 gap-1 touch:gap-2">
            <button type="button" className={small} disabled={busy || k === 0} onClick={() => void run(() => saveOrder('duty_types', swapWithNeighbor(allSub, subCards.map((x) => x.key), t.id, -1)))} aria-label={`Unterkarte ${t.name} nach oben`}>
              ↑
            </button>
            <button type="button" className={small} disabled={busy || k === subCards.length - 1} onClick={() => void run(() => saveOrder('duty_types', swapWithNeighbor(allSub, subCards.map((x) => x.key), t.id, 1)))} aria-label={`Unterkarte ${t.name} nach unten`}>
              ↓
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {/* Schicht wählen: Standort, Tag, Tageszeit */}
      <div className="space-y-2 rounded-xl border bg-white p-3">
        {options.length > 1 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Standort">
            {options.map((o) => (
              <button
                key={o ?? 'ohne'}
                type="button"
                className={chip(o === locationId)}
                aria-pressed={o === locationId}
                onClick={() => {
                  writeStored(o)
                  setShift({ ...shift, locationId: o })
                }}
              >
                {o ? `📍 ${locName(o)}` : 'Ohne Standort'}
              </button>
            ))}
          </div>
        )}
        {options.length === 1 && <div className="text-sm font-semibold text-gray-800">{locationId ? `📍 ${locName(locationId)}` : 'Ohne Standort'}</div>}
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={small} onClick={() => setShift({ ...shift, date: addDays(date, -1) })} aria-label="Tag vorher">
            ‹
          </button>
          <input type="date" className="min-h-11 rounded-lg border border-gray-300 px-2 text-base" value={date} onChange={(e) => e.target.value && setShift({ ...shift, date: e.target.value })} aria-label="Tag" />
          <button type="button" className={small} onClick={() => setShift({ ...shift, date: addDays(date, 1) })} aria-label="Tag nachher">
            ›
          </button>
          {date !== today && (
            <button type="button" className={small} onClick={() => setShift({ ...shift, date: today })}>
              Heute
            </button>
          )}
          <span className="text-sm text-gray-600">
            {dayText(date)}
            {date === today ? ' (heute)' : date === addDays(today, -1) ? ' (gestern)' : ''}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tageszeit">
          <button type="button" className={chip(part === 'morgen')} aria-pressed={part === 'morgen'} onClick={() => setShift({ ...shift, part: 'morgen' })}>
            ☀ Morgen
          </button>
          <button type="button" className={chip(part === 'abend')} aria-pressed={part === 'abend'} onClick={() => setShift({ ...shift, part: 'abend' })}>
            🌙 Abend
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-gray-700">{open > 0 ? `${open} offen` : 'Nichts offen'}</p>
          {isAdmin &&
            (adjust ? (
              <button type="button" className="min-h-11 rounded-lg bg-brand-700 px-4 font-semibold text-white" onClick={() => setAdjust(false)}>
                Fertig
              </button>
            ) : (
              <button type="button" className={small} onClick={() => setAdjust(true)}>
                ✎ Schicht anpassen
              </button>
            ))}
        </div>
      </div>

      {data.locations.length === 0 && (
        <p className="rounded-lg bg-gray-50 p-2 text-sm text-gray-600">
          Noch keine Standorte eingerichtet: alles steht unter «Ohne Standort».{' '}
          {isAdmin && (
            <Link to="/betrieb/dienste?tab=einstellungen" className="inline-flex min-h-11 items-center font-medium text-brand-700 underline">
              Standorte einrichten
            </Link>
          )}
        </p>
      )}
      {adjust && <p className="text-xs text-gray-500">Anpassen: Punkte ordnen, verschieben, streichen oder löschen. Die Reihenfolge der Unterkarten gilt auch im Dienstplan.</p>}

      {cards.map((c) => {
        const k = subCards.indexOf(c)
        return (
          <section key={c.key} className="space-y-1.5 rounded-xl border bg-white p-2" aria-label={c.type ? c.type.name : wholeLabel(locationId)}>
            {header(c, k)}
            <HandoverList
              card={c}
              shift={shift}
              people={peopleByEmail}
              canWrite={canWrite}
              isAdmin={isAdmin}
              adjust={adjust && isAdmin ? { moveTargets: choices, locationId } : null}
              emptyText="Nichts zu übergeben."
            />
            {canWrite &&
              (adding === c.key ? (
                <HandoverForm choices={choices} defaultKey={c.key} shift={shift} renderTargets={renderTargets} onSaved={() => setAdding(null)} onCancel={() => setAdding(null)} />
              ) : (
                <button type="button" className="min-h-11 rounded-lg px-2 text-sm font-medium text-amber-800 active:bg-amber-50" onClick={() => setAdding(c.key)}>
                  ＋ Punkt
                </button>
              ))}
          </section>
        )
      })}

      {adjust && isAdmin && (
        <div className="space-y-2 rounded-xl border border-dashed border-gray-300 bg-white p-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <input className="min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-2 text-base" value={areaName} onChange={(e) => setAreaName(e.target.value)} placeholder="Neue Unterkarte, z.B. Lämmer" aria-label="Name der neuen Unterkarte" />
            <button
              type="button"
              className={small}
              disabled={busy || !areaName.trim()}
              onClick={() =>
                void run(async () => {
                  await createAreaType(areaName, locationId)
                  setAreaName('')
                })
              }
            >
              ＋ Unterkarte
            </button>
          </div>
          <p className="text-xs text-gray-500">Neue Unterkarte in «{locName(locationId)}»: erscheint morgens und abends, nicht im Dienstplan.</p>
          <Link to="/betrieb/dienste?tab=einstellungen" className="inline-flex min-h-11 items-center font-medium text-brand-700 underline">
            Standorte und Dienste einrichten
          </Link>
        </div>
      )}

      {showHistory && <HandoverHistory people={peopleByEmail} />}
    </div>
  )
}

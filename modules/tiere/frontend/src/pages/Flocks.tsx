import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useHasPermission } from '@fmis/core/AuthContext'
import PageTitle from '@fmis/core/PageTitle'
import { errorText, notifyError, notifySuccess } from '@fmis/core/toast'
import Modal from '../components/Modal'
import { useQuery } from '../hooks/useQuery'
import {
  ageText,
  capacityWarning,
  DEATH_REASONS,
  destinationText,
  eventText,
  FLOCK_CATEGORIES,
  flockCategoryIcon,
  flockCategoryLabel,
  flockSummary,
  fmtDay,
  groupEvents,
  isFlock,
  NOTE_KINDS,
  OUT_REASONS,
  pctText,
  stockAt,
  TEST_RESULTS,
} from '../lib/flock'
import { createFlock, deleteDestination, deleteEvent, loadDestinations, newEvent, saveDestination, saveEvent, type EventInput } from '../lib/flocks'
import { todayIso } from '../lib/format'
import { activeAt } from '../lib/herdModel'
import { loadHerdData, type HerdData } from '../lib/herds'
import type { Destination, DestinationKind, FlockEvent, HerdGroup, HerdLocation } from '../types'

const field = 'min-h-11 w-full rounded-lg border border-gray-300 px-2 py-1.5 text-base sm:text-sm'
const btn = 'min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-1 text-sm text-gray-700 active:bg-gray-50'
const primary = 'min-h-12 w-full rounded-lg bg-brand-600 py-2 font-semibold text-white disabled:opacity-50'

const KIND_TITLE: Record<FlockEvent['kind'], string> = {
  einstallung: 'Einstallen',
  ausstallung: 'Ausstallen',
  tod: 'Tod / Abgang im Stall',
  untersuchung: 'Salmonellenuntersuchung',
  bemerkung: 'Bemerkung',
}
const DEST_KIND: { key: DestinationKind; label: string }[] = [
  { key: 'schlachtbetrieb', label: 'Schlachtbetrieb' },
  { key: 'handel', label: 'Handel' },
  { key: 'andere', label: 'Andere' },
]

/** Stall in Auswahlen: Name, Standort, Höchstzahl */
const stallLabel = (l: HerdLocation) => [l.name, l.site, l.capacity ? `bis ${l.capacity} Tiere` : null].filter(Boolean).join(' · ')

/** Stall der Gruppe an einem Tag */
const stallAt = (data: HerdData, groupId: string, date: string) => {
  const st = data.stays.find((x) => x.group_id === groupId && x.slot === 'stall' && activeAt(x, date))
  return st ? data.locations.find((l) => l.id === st.location_id) : undefined
}

const Warn = ({ text }: { text: string | null }) => (text ? <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">⚠ {text}</p> : null)

/** Alter wird in Wochen erfasst, ausser bei Mastgeflügel (Tage). */
const ageInDays = (cat: string) => cat === 'masthuehner' || cat === 'truten'

function Choice<T extends string>({ value, options, onChange }: { value: T | null; options: readonly { key: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          onClick={() => onChange(o.key)}
          className={`min-h-11 flex-1 rounded-lg px-3 text-sm ${value === o.key ? 'bg-brand-700 text-white' : 'border border-gray-300 text-gray-700'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const Label = ({ text, children }: { text: string; children: ReactNode }) => (
  <label className="block">
    <span className="mb-1 block text-sm font-medium text-gray-700">{text}</span>
    {children}
  </label>
)

/** Neue Herde einstallen: Gruppe + erste Einstallung (+ Stall). */
function NewFlockDialog({ data, onClose }: { data: HerdData; onClose: () => void }) {
  const [category, setCategory] = useState<string>('legehennen')
  const [name, setName] = useState('')
  const [date, setDate] = useState(todayIso())
  const [count, setCount] = useState('')
  const [age, setAge] = useState('')
  const stalls = data.locations.filter((l) => l.active && l.kind === 'stall')
  const [stallId, setStallId] = useState(stalls[0]?.id ?? '')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const suggested = `${flockCategoryLabel(category)} ${date.slice(0, 4)}`
  const n = Number(count)
  const full = capacityWarning(n, stalls.find((l) => l.id === stallId))

  async function save() {
    if (!(n > 0)) return notifyError('Anzahl eingestallte Tiere angeben.')
    setBusy(true)
    try {
      const a = age.trim() ? Number(age.replace(',', '.')) : null
      const g = await createFlock(data, {
        name: name.trim() || suggested,
        category,
        date,
        count: n,
        ageDays: a == null || Number.isNaN(a) ? null : Math.round(ageInDays(category) ? a : a * 7),
        stallId: stallId || null,
        notes: notes.trim() || null,
      })
      notifySuccess(`«${g.name}» mit ${n} Tieren eingestallt`)
      onClose()
    } catch (e) {
      notifyError(`Nicht gespeichert: ${errorText(e)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Neue Herde einstallen" icon="huhn" onClose={onClose} onSubmit={() => void save()}>
      <div className="space-y-3">
        <Label text="Tierart">
          <Choice value={category} options={FLOCK_CATEGORIES} onChange={setCategory} />
        </Label>
        <Label text="Name der Herde">
          <input className={field} value={name} placeholder={suggested} onChange={(e) => setName(e.target.value)} />
        </Label>
        <div className="grid grid-cols-2 gap-2">
          <Label text="Eingestallt am">
            <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} />
          </Label>
          <Label text="Anzahl">
            <input className={field} inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))} />
          </Label>
        </div>
        <Label text={`Alter beim Einstallen in ${ageInDays(category) ? 'Tagen' : 'Wochen'} (für das Alter bei der Schlachtung)`}>
          <input className={field} inputMode="decimal" value={age} onChange={(e) => setAge(e.target.value.replace(/[^\d.,]/g, ''))} />
        </Label>
        {stalls.length > 0 && (
          <Label text="Stall">
            <select className={field} value={stallId} onChange={(e) => setStallId(e.target.value)}>
              <option value="">— kein Stall —</option>
              {stalls.map((l) => (
                <option key={l.id} value={l.id}>
                  {stallLabel(l)}
                </option>
              ))}
            </select>
          </Label>
        )}
        <Warn text={full} />
        <Label text="Bemerkung (Herkunft, Lieferant …)">
          <input className={field} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Label>
        <button type="button" disabled={busy} onClick={() => void save()} className={primary}>
          Einstallen
        </button>
      </div>
    </Modal>
  )
}

/** Ereignis erfassen oder korrigieren (Stift je Zeile). */
function EventDialog({
  data,
  group,
  initial,
  destinations,
  onClose,
  onSaved,
}: {
  data: HerdData
  group: HerdGroup
  initial: EventInput
  destinations: Destination[]
  onClose: () => void
  onSaved: (e: EventInput) => void
}) {
  const editing = data.flockEvents.some((e) => e.id === initial.id)
  const [ev, setEv] = useState<EventInput>(initial)
  const [count, setCount] = useState(initial.count == null ? '' : String(initial.count))
  const cat = initial.kind === 'einstallung' ? (ev.category ?? 'legehennen') : flockSummary(data.flockEvents, group.id, ev.event_date).category
  const [age, setAge] = useState(() => (initial.age_days == null ? '' : String(ageInDays(cat) ? initial.age_days : Math.round((initial.age_days / 7) * 10) / 10)))
  const [newDest, setNewDest] = useState<{ name: string; place: string; tvd: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (p: Partial<EventInput>) => setEv((x) => ({ ...x, ...p }))
  const withCount = ev.kind === 'einstallung' || ev.kind === 'ausstallung' || ev.kind === 'tod'
  // Bestand an dem Tag ohne dieses Ereignis: höchstens so viele können gehen
  const available = stockAt(data.flockEvents.filter((e) => e.id !== ev.id), group.id, ev.event_date)
  const n = Number(count)
  const full = ev.kind === 'einstallung' ? capacityWarning(available + n, stallAt(data, group.id, ev.event_date)) : null
  const destOptions = [...destinations.filter((d) => d.active)].sort((a, b) =>
    ev.reason === 'schlachtung' ? Number(b.kind === 'schlachtbetrieb') - Number(a.kind === 'schlachtbetrieb') : 0,
  )

  async function save() {
    if (withCount && !(n > 0)) return notifyError('Anzahl angeben.')
    if ((ev.kind === 'ausstallung' || ev.kind === 'tod') && n > available) return notifyError(`Am ${fmtDay(ev.event_date)} sind nur ${available} Tiere im Bestand.`)
    if (ev.kind === 'ausstallung' && !ev.reason) return notifyError('Grund der Ausstallung wählen.')
    if (ev.kind === 'bemerkung' && !ev.notes?.trim()) return notifyError('Text der Bemerkung fehlt.')
    setBusy(true)
    try {
      let destination_id = ev.destination_id
      if (newDest?.name.trim()) {
        destination_id = crypto.randomUUID()
        await saveDestination({
          id: destination_id,
          name: newDest.name.trim(),
          place: newDest.place.trim() || null,
          tvd_number: newDest.tvd.replace(/\s+/g, '') || null,
          kind: ev.reason === 'schlachtung' ? 'schlachtbetrieb' : 'andere',
          notes: null,
          active: true,
          sort_order: destinations.length + 1,
        })
      }
      const a = age.trim() ? Number(age.replace(',', '.')) : null
      const row: EventInput = {
        ...ev,
        count: withCount ? n : null,
        destination_id: ev.kind === 'ausstallung' ? destination_id : null,
        age_days: ev.kind === 'einstallung' && a != null && !Number.isNaN(a) ? Math.round(ageInDays(cat) ? a : a * 7) : null,
        notes: ev.notes?.trim() || null,
      }
      await saveEvent(data, row)
      notifySuccess(`${KIND_TITLE[ev.kind]} gespeichert`)
      onSaved(row)
    } catch (e) {
      notifyError(`Nicht gespeichert: ${errorText(e)}`)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!confirm('Dieses Ereignis entfernen? Es bleibt im Verlauf und lässt sich zurücknehmen.')) return
    try {
      await deleteEvent(data, ev.id)
      notifySuccess('Ereignis entfernt')
      onClose()
    } catch (e) {
      notifyError(`Nicht entfernt: ${errorText(e)}`)
    }
  }

  return (
    <Modal title={`${KIND_TITLE[ev.kind]} — ${group.name}`} icon="huhn" onClose={onClose} onSubmit={() => void save()}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Label text="Datum">
            <input type="date" className={field} value={ev.event_date} onChange={(e) => set({ event_date: e.target.value })} />
          </Label>
          {withCount && (
            <Label text="Anzahl">
              <input className={field} inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))} />
            </Label>
          )}
        </div>
        <Warn text={full} />
        {(ev.kind === 'ausstallung' || ev.kind === 'tod') && (
          <p className="text-xs text-gray-500">
            Bestand am {fmtDay(ev.event_date)}: {available} Tiere{n > 0 && n <= available ? ` · danach ${available - n}` : ''}
          </p>
        )}
        {ev.kind === 'einstallung' && (
          <>
            <Label text="Tierart">
              <Choice value={ev.category ?? 'legehennen'} options={FLOCK_CATEGORIES} onChange={(c) => set({ category: c })} />
            </Label>
            <Label text={`Alter beim Einstallen in ${ageInDays(cat) ? 'Tagen' : 'Wochen'}`}>
              <input className={field} inputMode="decimal" value={age} onChange={(e) => setAge(e.target.value.replace(/[^\d.,]/g, ''))} />
            </Label>
          </>
        )}
        {ev.kind === 'ausstallung' && (
          <>
            <Label text="Grund">
              <Choice value={ev.reason} options={OUT_REASONS} onChange={(r) => set({ reason: r })} />
            </Label>
            <Label text={ev.reason === 'schlachtung' ? 'Schlachtbetrieb' : 'Bestimmungsort'}>
              <select
                className={field}
                value={newDest ? '__neu' : (ev.destination_id ?? '')}
                onChange={(e) => {
                  if (e.target.value === '__neu') return setNewDest({ name: '', place: '', tvd: '' })
                  setNewDest(null)
                  set({ destination_id: e.target.value || null })
                }}
              >
                <option value="">— keiner —</option>
                {destOptions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {destinationText(d)}
                  </option>
                ))}
                <option value="__neu">+ neuer Bestimmungsort …</option>
              </select>
            </Label>
            {newDest && (
              <div className="grid grid-cols-2 gap-2 rounded-lg bg-gray-50 p-2">
                <Label text="Name">
                  <input className={field} value={newDest.name} onChange={(e) => setNewDest({ ...newDest, name: e.target.value })} />
                </Label>
                <Label text="Ort">
                  <input className={field} value={newDest.place} placeholder="PLZ Ort" onChange={(e) => setNewDest({ ...newDest, place: e.target.value })} />
                </Label>
                <Label text="TVD-Nr.">
                  <input className={field} inputMode="numeric" value={newDest.tvd} onChange={(e) => setNewDest({ ...newDest, tvd: e.target.value })} />
                </Label>
              </div>
            )}
          </>
        )}
        {ev.kind === 'tod' && (
          <Label text="Grund">
            <Choice value={ev.reason} options={DEATH_REASONS} onChange={(r) => set({ reason: r })} />
          </Label>
        )}
        {ev.kind === 'untersuchung' && (
          <Label text="Befund">
            <Choice value={ev.result} options={TEST_RESULTS} onChange={(r) => set({ result: r })} />
          </Label>
        )}
        {ev.kind === 'bemerkung' && (
          <Label text="Art">
            <Choice value={ev.reason} options={NOTE_KINDS} onChange={(r) => set({ reason: r })} />
          </Label>
        )}
        <Label text={ev.kind === 'bemerkung' ? 'Text' : ev.kind === 'untersuchung' ? 'Befund im Wortlaut / Labor (optional)' : 'Bemerkung (optional)'}>
          {ev.kind === 'bemerkung' ? (
            <textarea className={`${field} min-h-20`} value={ev.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} />
          ) : (
            <input className={field} value={ev.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} />
          )}
        </Label>
        <button type="button" disabled={busy} onClick={() => void save()} className={primary}>
          {ev.kind === 'ausstallung' && ev.reason === 'schlachtung' && !editing ? 'Speichern und Gesundheitsmeldung' : 'Speichern'}
        </button>
        {editing && (
          <button type="button" onClick={() => void remove()} className="min-h-11 w-full rounded-lg text-sm text-red-700 active:bg-red-50 touch:!mt-4">
            Ereignis entfernen
          </button>
        )}
      </div>
    </Modal>
  )
}

/** Bestimmungsort: Zeile mit Stift, bearbeiten mit ✕/✓. */
function DestinationRow({ d, canWrite, startEditing = false, onDone }: { d: Destination; canWrite: boolean; startEditing?: boolean; onDone?: () => void }) {
  const [edit, setEdit] = useState(startEditing)
  const [v, setV] = useState(d)
  useEffect(() => setV(d), [d])
  const stop = () => {
    setEdit(false)
    setV(d)
    onDone?.()
  }
  async function save() {
    if (!v.name.trim()) return notifyError('Name fehlt.')
    try {
      const { updated_at: _u, deleted_at: _d, ...row } = v
      await saveDestination({ ...row, name: v.name.trim(), place: v.place?.trim() || null, tvd_number: v.tvd_number?.replace(/\s+/g, '') || null })
      setEdit(false)
      onDone?.()
    } catch (e) {
      notifyError(`Nicht gespeichert: ${errorText(e)}`)
    }
  }
  if (!edit) {
    return (
      <li className="flex items-center justify-between gap-2 py-1.5">
        <span className="min-w-0 text-sm">
          <b className={d.active ? 'text-gray-800' : 'text-gray-400 line-through'}>{d.name}</b>
          {d.place && <span className="text-gray-600">, {d.place}</span>}
          <span className="block text-xs text-gray-500">
            {DEST_KIND.find((k) => k.key === d.kind)?.label}
            {d.tvd_number ? ` · TVD ${d.tvd_number}` : ' · ohne TVD-Nr.'}
            {d.notes ? ` · ${d.notes}` : ''}
          </span>
        </span>
        {canWrite && (
          <button type="button" aria-label={`«${d.name}» bearbeiten`} onClick={() => setEdit(true)} className="-m-1 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-lg text-gray-600 active:bg-gray-100">
            ✎
          </button>
        )}
      </li>
    )
  }
  return (
    <li className="space-y-2 rounded-lg bg-gray-50 p-2">
      <div className="grid grid-cols-2 gap-2">
        <Label text="Name">
          <input className={field} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        </Label>
        <Label text="Ort">
          <input className={field} value={v.place ?? ''} placeholder="PLZ Ort" onChange={(e) => setV({ ...v, place: e.target.value })} />
        </Label>
        <Label text="TVD-Nr.">
          <input className={field} inputMode="numeric" value={v.tvd_number ?? ''} onChange={(e) => setV({ ...v, tvd_number: e.target.value })} />
        </Label>
        <Label text="Bemerkung">
          <input className={field} value={v.notes ?? ''} onChange={(e) => setV({ ...v, notes: e.target.value || null })} />
        </Label>
      </div>
      <Choice value={v.kind} options={DEST_KIND} onChange={(k) => setV({ ...v, kind: k })} />
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="h-5 w-5" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> in der Auswahl anbieten
      </label>
      <div className="flex items-center justify-between gap-2">
        {!startEditing ? (
          <button
            type="button"
            className="min-h-11 rounded-lg px-3 text-sm text-red-700 active:bg-red-50"
            onClick={() => {
              if (confirm(`«${d.name}» entfernen? Frühere Ausstallungen behalten den Eintrag im Verlauf.`)) void deleteDestination(d.id).then(stop)
            }}
          >
            entfernen
          </button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <button type="button" aria-label="abbrechen" onClick={stop} className="grid h-11 w-11 place-items-center rounded-lg border border-gray-300 text-lg">
            ✕
          </button>
          <button type="button" aria-label="speichern" onClick={() => void save()} className="grid h-11 w-11 place-items-center rounded-lg bg-brand-600 text-lg text-white">
            ✓
          </button>
        </div>
      </div>
    </li>
  )
}

function FlockCard({
  data,
  group,
  destinations,
  today,
  canWrite,
  onEvent,
}: {
  data: HerdData
  group: HerdGroup
  destinations: Destination[]
  today: string
  canWrite: boolean
  onEvent: (e: EventInput) => void
}) {
  const s = flockSummary(data.flockEvents, group.id, today)
  const evs = groupEvents(data.flockEvents, group.id).reverse()
  const stallLoc = stallAt(data, group.id, today)
  const stallName = stallLoc && [stallLoc.name, stallLoc.site].filter(Boolean).join(', ')
  const [all, setAll] = useState(false)
  const shown = all ? evs : evs.slice(0, 6)
  const add = (kind: FlockEvent['kind']) => {
    const e = newEvent(group.id, kind, today)
    if (kind === 'einstallung') e.category = s.category
    if (kind === 'untersuchung') e.reason = 'salmonellen'
    if (kind === 'tod') e.reason = 'verendet'
    if (kind === 'bemerkung') e.reason = 'krankheit'
    onEvent(e)
  }
  return (
    <li id={`herde-${group.id}`} className="scroll-mt-20 space-y-2 rounded-lg bg-white p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-semibold text-gray-800">
            {flockCategoryIcon(s.category)} {group.name}
            {!group.active && <span className="ml-2 rounded bg-gray-200 px-1.5 py-0.5 text-xs font-medium text-gray-700">ausgestallt</span>}
          </div>
          <div className="text-sm text-gray-700">
            <b>{s.stock}</b> {flockCategoryLabel(s.category)}
            {stallName ? ` · ${stallName}` : ''}
          </div>
        </div>
        <Link to={`/tiere#gruppe-${group.id}`} className="shrink-0 text-xs text-brand-700 underline touch:inline-flex touch:min-h-12 touch:items-center touch:px-2">
          Stall/Weide
        </Link>
      </div>
      {group.active && <Warn text={capacityWarning(s.stock, stallLoc)} />}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-gray-500">eingestallt</dt>
          <dd>
            {s.placed} {s.firstPlaced ? `am ${fmtDay(s.firstPlaced.event_date)}` : ''}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-gray-500">Alter heute</dt>
          <dd>{ageText(s.category, s.ageDays) || '–'}</dd>
        </div>
        <div>
          <dt className="text-xs text-gray-500">ausgestallt</dt>
          <dd>{s.removed}</dd>
        </div>
        <div>
          <dt className="text-xs text-gray-500">Sterblichkeit</dt>
          <dd>
            {s.dead} = {pctText(s.mortalityPct) || '0'} %
          </dd>
        </div>
      </dl>
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          {group.active && (
            <button type="button" className={btn} onClick={() => add('ausstallung')}>
              Ausstallen
            </button>
          )}
          {group.active && (
            <button type="button" className={btn} onClick={() => add('tod')}>
              Tod
            </button>
          )}
          <button type="button" className={btn} onClick={() => add('untersuchung')}>
            Salmonellen
          </button>
          <button type="button" className={btn} onClick={() => add('bemerkung')}>
            Bemerkung
          </button>
          <button type="button" className={btn} onClick={() => add('einstallung')}>
            Nachstallen
          </button>
        </div>
      )}
      <ul className="divide-y border-t text-sm">
        {shown.map((e) => (
          <li key={e.id} className="flex items-center justify-between gap-2 py-1">
            <span className="min-w-0">
              <span className="text-gray-500">{fmtDay(e.event_date)}</span> {eventText(e, destinations)}
              {e.notes && <span className="block text-xs text-gray-500">{e.notes}</span>}
              {e.kind === 'ausstallung' && e.reason === 'schlachtung' && (
                <Link to={`meldung/${e.id}`} className="mt-0.5 inline-flex min-h-9 items-center text-xs font-medium text-brand-700 underline">
                  📄 Gesundheitsmeldung{e.report ? ' (erstellt)' : ''}
                </Link>
              )}
            </span>
            {canWrite && (
              <button
                type="button"
                aria-label="Ereignis bearbeiten"
                onClick={() => {
                  const { updated_at: _u, deleted_at: _d, ...row } = e
                  onEvent(row)
                }}
                className="-m-1 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-lg text-gray-600 active:bg-gray-100"
              >
                ✎
              </button>
            )}
          </li>
        ))}
      </ul>
      {evs.length > 6 && (
        <button type="button" className="text-xs text-brand-700 underline" onClick={() => setAll(!all)}>
          {all ? 'weniger' : `alle ${evs.length} Ereignisse`}
        </button>
      )}
    </li>
  )
}

/** Geflügel-Herden: Ein- und Ausstallungen, Todesfälle, Untersuchungen; daraus Bestand, Alter und Sterblichkeit,
 * und zur Ausstallung «Schlachtung» die Gesundheitsmeldung (pages/HealthReport.tsx). */
export default function Flocks() {
  const today = todayIso()
  const { data, loading } = useQuery(async () => {
    const [herds, destinations] = await Promise.all([loadHerdData(undefined, false), loadDestinations()])
    return { herds, destinations }
  }, [])
  const canWrite = useHasPermission('tiere:herden:write')
  const navigate = useNavigate()
  const { hash } = useLocation()
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'event'; group: HerdGroup; event: EventInput } | null>(null)
  const [addDest, setAddDest] = useState(false)

  const flocks = useMemo(() => (data?.herds.groups ?? []).filter((g) => isFlock(g) && !g.deleted_at), [data])
  const active = flocks.filter((g) => g.active)
  const past = flocks.filter((g) => !g.active)

  useEffect(() => {
    if (hash && data) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [hash, data])

  if (loading && !data) return <p className="p-4 text-sm text-gray-500">Lade …</p>
  if (!data) return null
  const { herds, destinations } = data

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle icon="huhn">Geflügel</PageTitle>
        {canWrite && (
          <button type="button" onClick={() => setDialog({ kind: 'new' })} className="min-h-11 rounded-lg bg-brand-600 px-4 font-semibold text-white">
            + Herde einstallen
          </button>
        )}
      </div>

      {active.length === 0 && (
        <p className="rounded-lg bg-white p-4 text-sm text-gray-600 shadow-sm">
          Keine Geflügelherde eingestallt. «+ Herde einstallen» legt eine an (Tierart, Datum, Anzahl, Alter); Ausstallungen, Todesfälle und
          Untersuchungen ergeben dann Bestand und Sterblichkeit, und zur Schlachtung lässt sich die Gesundheitsmeldung ausfüllen.
        </p>
      )}

      <ul className="space-y-3">
        {active.map((g) => (
          <FlockCard key={g.id} data={herds} group={g} destinations={destinations} today={today} canWrite={canWrite} onEvent={(event) => setDialog({ kind: 'event', group: g, event })} />
        ))}
      </ul>

      {past.length > 0 && (
        <details className="rounded-lg bg-white p-3 shadow-sm">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-gray-700">Frühere Herden ({past.length})</summary>
          <ul className="mt-2 space-y-3">
            {past.map((g) => (
              <FlockCard key={g.id} data={herds} group={g} destinations={destinations} today={today} canWrite={canWrite} onEvent={(event) => setDialog({ kind: 'event', group: g, event })} />
            ))}
          </ul>
        </details>
      )}

      <details className="rounded-lg bg-white p-3 shadow-sm">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-gray-700">Bestimmungsorte ({destinations.length})</summary>
        <p className="text-xs text-gray-500">Schlachtbetriebe und andere Abnehmer mit TVD-Nr. — Auswahl beim Ausstallen und in der Gesundheitsmeldung.</p>
        <ul className="mt-2 divide-y">
          {destinations.map((d) => (
            <DestinationRow key={d.id} d={d} canWrite={canWrite} />
          ))}
          {addDest && (
            <DestinationRow
              d={{ id: crypto.randomUUID(), name: '', place: null, tvd_number: null, kind: 'schlachtbetrieb', notes: null, active: true, sort_order: destinations.length + 1, updated_at: '', deleted_at: null }}
              canWrite
              startEditing
              onDone={() => setAddDest(false)}
            />
          )}
        </ul>
        {canWrite && !addDest && (
          <button type="button" className={`${btn} mt-2`} onClick={() => setAddDest(true)}>
            + Bestimmungsort
          </button>
        )}
      </details>

      {dialog?.kind === 'new' && <NewFlockDialog data={herds} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'event' && (
        <EventDialog
          key={dialog.event.id}
          data={herds}
          group={dialog.group}
          initial={dialog.event}
          destinations={destinations}
          onClose={() => setDialog(null)}
          onSaved={(e) => {
            const fresh = !herds.flockEvents.some((x) => x.id === e.id)
            setDialog(null)
            if (fresh && e.kind === 'ausstallung' && e.reason === 'schlachtung') navigate(`meldung/${e.id}`)
          }}
        />
      )}
    </div>
  )
}

import { useState } from 'react'
import AppIcon from '@fmis/core/AppIcon'
import AsyncButton from '@fmis/core/AsyncButton'
import { getCurrentUserEmail } from '@fmis/core/auth'
import { useAuthUser, useHasPermission } from '@fmis/core/AuthContext'
import { localDateOf } from '@fmis/core/dates'
import { useDb } from '@fmis/core/DbContext'
import PageTitle from '@fmis/core/PageTitle'
import { undoAction } from '@fmis/core/undo'
import MilkReportLink from '../components/MilkReportLink'
import MilkTankFields, { Field, fieldClass } from '../components/MilkTankFields'
import { softDeleteRow, upsertRow } from '../db/write'
import { useQuery } from '../hooks/useQuery'
import { fmtDateTime, localTodayIso } from '../lib/format'
import {
  checkInput, emptyInput, emptyingText, inputOf, KIND_LABEL, kgText, loadTankEvents, nameFromEmail, purposeLabel, tankDays, tankState,
  type Emptying, type TankEvent, type TankInput, type TankKind, type TankValues,
} from '../lib/milkTank'

const DAYS = 7
const pad = (n: number) => String(n).padStart(2, '0')
/** Wert für <input type="datetime-local"> in Ortszeit */
const localInput = (iso: string) => {
  const d = new Date(iso)
  return `${localDateOf(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const clock = (iso: string) => localInput(iso).slice(11)
const WEEKDAY = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
const dayTitle = (iso: string, today: string) => `${iso === today ? 'Heute, ' : ''}${WEEKDAY[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`

/** Zeitpunkt aus dem Feld; wirft bei leerem, ungültigem oder künftigem Wert (5 Minuten Spielraum für schiefe Uhren). */
function timeOf(text: string): { occurred_at: string; event_date: string } {
  const d = new Date(text)
  if (!text || Number.isNaN(d.getTime())) throw new Error('Datum und Uhrzeit angeben.')
  if (d.getTime() > Date.now() + 5 * 60_000) throw new Error('Datum und Uhrzeit liegen in der Zukunft.')
  return { occurred_at: d.toISOString(), event_date: localDateOf(d) }
}

const amountText = (v: Pick<TankValues, 'kind' | 'total_kg' | 'tank_kg' | 'withdrawn_kg' | 'purpose' | 'delivered_kg'>): string =>
  v.kind === 'gemolken'
    ? `${kgText(v.total_kg ?? 0)}, in Tank ${kgText(v.tank_kg ?? 0)}`
    : v.kind === 'bezug'
      ? `−${kgText(v.withdrawn_kg ?? 0)} ${purposeLabel(v.purpose)}`
      : v.delivered_kg != null
        ? `abgegeben ${kgText(v.delivered_kg)}`
        : 'Käserei nimmt alles'

/** Milch-Cockpit: Tankinhalt, Meldungen erfassen und die letzten 7 Tage. */
export default function MilkTank({ moduleKey, title }: { moduleKey: string; title: string }) {
  const canRead = useHasPermission(`${moduleKey}:milk:read`)
  const canWrite = useHasPermission(`${moduleKey}:milk:write`)
  const isAdmin = useHasPermission('core:modules:manage')
  const loaded = useAuthUser() != null
  const today = localTodayIso()
  const { data, error } = useQuery((pg) => loadTankEvents(pg, today, DAYS), [today])
  const [editing, setEditing] = useState<string | null>(null)

  if (loaded && !canRead)
    return (
      <div className="mx-auto max-w-lg space-y-3 p-3">
        <PageTitle icon="milch">Milch</PageTitle>
        <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">Keine Berechtigung für die Milchdaten.</p>
      </div>
    )

  const state = data ? tankState(data) : null
  const days = data ? tankDays(data, today, DAYS) : []
  return (
    <div className="mx-auto max-w-lg space-y-4 p-3 pb-24">
      <PageTitle icon="milch">Milch</PageTitle>

      <section aria-label="Tankinhalt" className="rounded-xl bg-brand-800 p-4 text-white shadow-sm">
        <p className="text-sm font-semibold">Im Tank jetzt</p>
        <p className="text-5xl font-bold tabular-nums" role="status">
          {state ? kgText(state.kg) : '…'}
        </p>
        {state && (
          <p className="mt-1 text-sm">
            {state.lastEmptying ? `Letzte Leerung ${fmtDateTime(state.lastEmptying.occurred_at)}` : 'Noch keine Leerung gemeldet'}
            {' · '}
            {state.reportsSince} {state.reportsSince === 1 ? 'Meldung' : 'Meldungen'} seither
          </p>
        )}
        {state?.negative && <p className="mt-2 rounded-lg bg-amber-200 px-3 py-2 text-sm font-semibold text-amber-950">Angaben prüfen: Es wurde mehr bezogen als in den Tank gemeldet.</p>}
      </section>

      {canWrite ? <Entry events={data ?? []} /> : loaded && <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">Nur lesen: keine Berechtigung zum Erfassen.</p>}

      <section aria-label="Letzte Meldungen" className="space-y-3">
        <h2 className="text-lg font-bold text-gray-800">Letzte Meldungen</h2>
        {error && <p className="text-sm text-red-700">{error}</p>}
        {data && days.length === 0 && <p className="rounded-xl bg-white p-3 text-sm text-gray-600 shadow-sm">Keine Meldung in den letzten {DAYS} Tagen.</p>}
        {days.map((d) => (
          <div key={d.date} className="rounded-xl bg-white shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b px-3 py-2">
              <h3 className="font-bold text-gray-900">{dayTitle(d.date, today)}</h3>
              <p className="text-sm tabular-nums text-gray-700">
                {[d.total != null && `gesamt ${kgText(d.total)}`, d.tank != null && `Tank ${kgText(d.tank)}`, d.withdrawn != null && `Bezug ${kgText(d.withdrawn)}`].filter(Boolean).join(' · ')}
              </p>
            </div>
            <ul className="divide-y">
              {d.rows.map((e) =>
                editing === e.id && canWrite ? (
                  <EditRow key={e.id} event={e} onDone={() => setEditing(null)} />
                ) : (
                  <Row key={e.id} event={e} emptying={state?.emptyings.get(e.id)} onEdit={canWrite ? () => setEditing(e.id) : undefined} />
                ),
              )}
            </ul>
          </div>
        ))}
      </section>

      {isAdmin && <MilkReportLink moduleKey={moduleKey} title={title} />}
    </div>
  )
}

const TABS: { kind: TankKind; label: string }[] = [
  { kind: 'gemolken', label: 'Gemolken' },
  { kind: 'bezug', label: 'Bezug' },
  { kind: 'leerung', label: 'Tank geleert' },
]

function Entry({ events }: { events: TankEvent[] }) {
  const db = useDb()
  const [input, setInput] = useState<TankInput>(() => emptyInput('gemolken', nameFromEmail(getCurrentUserEmail())))
  /** null = nicht angefasst: es gilt der Zeitpunkt des Speicherns */
  const [when, setWhen] = useState<string | null>(null)

  async function save() {
    const checked = checkInput(input)
    if ('error' in checked) throw new Error(checked.error)
    const v = checked.values
    const now = new Date().toISOString()
    const time = when == null ? { occurred_at: now, event_date: localDateOf(now) } : timeOf(when)
    const ask: string[] = []
    if (v.kind === 'gemolken' && v.tank_kg === 0) ask.push('Milch in Tank ist 0 kg. Stimmt das?')
    if (v.kind === 'gemolken' && events.some((e) => e.kind === 'gemolken' && e.event_date === time.event_date && e.reporter_name?.toLocaleLowerCase('de-CH') === v.reporter_name?.toLocaleLowerCase('de-CH')))
      ask.push(`${v.reporter_name} hat für diesen Tag schon gemolkene Milch gemeldet. Nochmals speichern?`)
    if (ask.length > 0 && !window.confirm(ask.join('\n\n'))) return false
    await undoAction(`${KIND_LABEL[v.kind]}: ${amountText(v)}`, () =>
      upsertRow(db, 'milk_tank_events', { id: crypto.randomUUID(), ...v, ...time, reporter_email: getCurrentUserEmail(), source: 'app', created_at: now }),
    )
    setInput((i) => emptyInput(i.kind, v.reporter_name ?? ''))
    setWhen(null)
    return true
  }

  return (
    <section aria-label="Meldung erfassen" className="space-y-3 rounded-xl bg-white p-3 shadow-sm">
      <div role="radiogroup" aria-label="Art der Meldung" className="grid grid-cols-3 gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.kind}
            type="button"
            role="radio"
            aria-checked={input.kind === t.kind}
            onClick={() => setInput((i) => ({ ...i, kind: t.kind }))}
            className={`min-h-12 rounded-lg border-2 px-1 text-sm font-semibold ${input.kind === t.kind ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-800'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {input.kind === 'leerung' && <p className="text-sm text-gray-700">Die Käserei nimmt alles: Der Tank steht danach auf 0 kg.</p>}
      <MilkTankFields input={input} onChange={(p) => setInput((i) => ({ ...i, ...p }))}>
        <Field label="Datum und Uhrzeit">
          <input type="datetime-local" value={when ?? localInput(new Date().toISOString())} onChange={(e) => setWhen(e.target.value)} className={fieldClass} />
        </Field>
      </MilkTankFields>
      <SaveButton save={save}>{input.kind === 'leerung' ? 'Tank geleert melden' : 'Speichern'}</SaveButton>
    </section>
  )
}

/** Wie AsyncButton, aber ohne «✓ gespeichert», wenn die Rückfrage verneint wurde. */
function SaveButton({ save, children }: { save: () => Promise<boolean>; children: string }) {
  const [saved, setSaved] = useState(true)
  return (
    <AsyncButton
      onClick={async () => setSaved(await save())}
      doneLabel={saved ? '✓ gespeichert' : 'nicht gespeichert'}
      className="min-h-12 w-full rounded-lg bg-brand-700 px-4 text-base font-semibold text-white active:bg-brand-800 disabled:opacity-60"
    >
      {children}
    </AsyncButton>
  )
}

const ROW_ICON: Record<TankKind, string> = { gemolken: 'milch', bezug: '🥛', leerung: '🚚' }

function Row({ event: e, emptying, onEdit }: { event: TankEvent; emptying: Emptying | undefined; onEdit?: () => void }) {
  const emptied = e.kind === 'leerung'
  // ohne Anmeldung für einen früheren Tag gemeldet: die gespeicherte Uhrzeit (Mittag) ist keine Angabe der Person
  const late = e.source === 'public' && localDateOf(e.created_at) !== e.event_date
  return (
    <li className={`px-3 py-2 ${emptied ? 'bg-sky-50' : ''}`}>
      <div className="flex items-start gap-2">
        <AppIcon icon={ROW_ICON[e.kind]} size={28} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold tabular-nums text-gray-900">
            {emptied ? 'Tank geleert' : amountText(e)}
            {e.notes && (
              <span role="img" aria-label="mit Notiz" title="mit Notiz" className="ml-1.5">
                📝
              </span>
            )}
          </p>
          {emptied && <p className="text-sm font-medium tabular-nums text-sky-950">{emptyingText(emptying) || 'Menge nicht angegeben'}</p>}
          <p className="break-words text-sm text-gray-600">
            {late ? 'nachgemeldet' : clock(e.occurred_at)} · {e.reporter_name ?? '–'}
            {e.source === 'public' && <span className="ml-1.5 whitespace-nowrap rounded bg-gray-200 px-1.5 text-xs font-semibold text-gray-800">ohne Anmeldung</span>}
          </p>
          {e.notes && <Note text={e.notes} />}
        </div>
        {onEdit && (
          <button type="button" onClick={onEdit} aria-label={`${KIND_LABEL[e.kind]} ${amountText(e)} bearbeiten`} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-xl active:bg-gray-100">
            ✏️
          </button>
        )}
      </div>
    </li>
  )
}

/** Notiz auf 2 Zeilen gekürzt, antippen zeigt sie ganz. */
function Note({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="block min-h-11 w-full py-1 text-left text-sm italic text-gray-700">
      <span className={`whitespace-pre-line break-words ${open ? 'block' : 'line-clamp-2'}`}>{text}</span>
    </button>
  )
}

function EditRow({ event: e, onDone }: { event: TankEvent; onDone: () => void }) {
  const db = useDb()
  const [input, setInput] = useState<TankInput>(() => inputOf(e))
  const [when, setWhen] = useState(() => localInput(e.occurred_at))
  const button = 'grid h-11 w-11 place-items-center rounded-lg text-xl'

  async function save() {
    const checked = checkInput(input)
    if ('error' in checked) throw new Error(checked.error)
    // unveränderte Zeit bleibt auf die Sekunde genau (Reihenfolge) und behält den gemeldeten Tag
    const time = when === localInput(e.occurred_at) ? {} : timeOf(when)
    await undoAction(`${KIND_LABEL[e.kind]} geändert: ${amountText(checked.values)}`, () => upsertRow(db, 'milk_tank_events', { id: e.id, ...checked.values, ...time }))
    onDone()
  }
  async function remove() {
    await undoAction(`${KIND_LABEL[e.kind]} gelöscht: ${amountText(e)}`, () => softDeleteRow(db, 'milk_tank_events', e.id))
    onDone()
  }

  return (
    <li className="space-y-3 bg-brand-50 p-3">
      <p className="font-semibold text-gray-900">{KIND_LABEL[e.kind]} bearbeiten</p>
      <MilkTankFields input={input} onChange={(p) => setInput((i) => ({ ...i, ...p }))}>
        <Field label="Datum und Uhrzeit">
          <input type="datetime-local" value={when} onChange={(ev) => setWhen(ev.target.value)} className={fieldClass} />
        </Field>
      </MilkTankFields>
      <div className="flex items-center gap-2">
        <AsyncButton onClick={remove} busyLabel="Löscht…" doneLabel="gelöscht" className="mr-auto min-h-11 rounded-lg border-2 border-red-300 bg-white px-3 font-semibold text-red-800">
          Löschen
        </AsyncButton>
        <button type="button" onClick={onDone} aria-label="Verwerfen" title="Verwerfen" className={`${button} border-2 border-gray-300 bg-white text-gray-700`}>
          ✕
        </button>
        <AsyncButton onClick={save} busyLabel="…" doneLabel="✓" aria-label="Speichern" title="Speichern" className={`${button} bg-brand-700 font-bold text-white`}>
          ✓
        </AsyncButton>
      </div>
    </li>
  )
}

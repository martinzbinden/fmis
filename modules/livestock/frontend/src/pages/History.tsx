import { useMemo, useState } from 'react'
import PageTitle from '@fmis/core/PageTitle'
import HistoryUndoButton from '@fmis/core/HistoryUndoButton'
import { TABLE_LABELS } from '@fmis/core/undo'
import { SessionUndoList } from '@fmis/core/UndoBar'
import { restoreRowState } from '../db/write'
import { Link } from 'react-router-dom'
import { useServerHistory } from '@fmis/core/historyApi'
import { fmtDateTime } from '../lib/format'
import type { DataHistory, HistoryAction } from '../types'
import { shortEarTag } from '@fmis/core/earTag'
import { TvdNr } from '@fmis/core/AnimalTag'
import { filterFocus } from '@fmis/core/searchFocus'

const TABLE_LABEL: Record<string, string> = {
  animals: 'Tier',
  animal_groups: 'Gruppe',
  group_memberships: 'Gruppenmitgliedschaft',
  weighings: 'Wägung',
  medications: 'Medikament',
  feed_records: 'Futtereintrag',
  expenses: 'Kosten',
  slaughter_results: 'Schlachtresultat',
  slaughter_records: 'Schlachtung (Abrechnung)',
  market_prices: 'Marktpreis',
  direct_marketing_settings: 'Direktvermarktung',
}

const ACTION_LABEL: Record<HistoryAction, string> = {
  insert: 'Neu',
  update: 'Geändert',
  delete: 'Gelöscht',
}

const ACTION_COLOR: Record<HistoryAction, string> = {
  insert: 'bg-green-100 text-green-800',
  update: 'bg-blue-100 text-blue-800',
  delete: 'bg-red-100 text-red-800',
}

/** Extrahiert eine sprechende Kurzbeschreibung + optionalen Detail-Link aus dem Snapshot. */
function describeEntry(entry: DataHistory): { label: string; link: string | null; tvd?: string } {
  let snap: Record<string, unknown> = {}
  try {
    snap = JSON.parse(entry.snapshot)
  } catch {
    // Snapshot sollte immer valides JSON sein (schreibt nur write.ts) — falls
    // doch nicht, einfach ohne Detaillabel weitermachen.
  }
  const s = (v: unknown) => (v == null ? null : String(v))

  switch (entry.table_name) {
    case 'animals':
      return { label: snap.ear_tag ? shortEarTag(String(snap.ear_tag)) : entry.row_id, link: `/livestock/tiere/${entry.row_id}`, tvd: snap.ear_tag ? String(snap.ear_tag) : undefined }
    case 'animal_groups':
      return { label: s(snap.name) ?? entry.row_id, link: `/livestock/gruppen/${entry.row_id}` }
    case 'weighings':
      return {
        label: `${s(snap.weight_kg) ?? '?'} kg am ${s(snap.date) ?? '?'}`,
        link: snap.animal_id ? `/livestock/tiere/${s(snap.animal_id)}` : null,
      }
    case 'medications':
      return {
        label: s(snap.medication_name) ?? 'Medikament',
        link: snap.animal_id ? `/livestock/tiere/${s(snap.animal_id)}` : null,
      }
    case 'feed_records':
      return {
        label: s(snap.feed_type) ?? 'Futtereintrag',
        link: snap.group_id ? `/livestock/gruppen/${s(snap.group_id)}` : null,
      }
    case 'expenses':
      return {
        label: s(snap.category) ?? 'Kosten',
        link: snap.group_id ? `/livestock/gruppen/${s(snap.group_id)}` : null,
      }
    case 'slaughter_records':
      return { label: `${s(snap.category) ?? 'Schlachtung'} ${s(snap.ear_tag) ?? ''} ${s(snap.slaughter_date) ?? ''}`.replace(/\s+/g, ' ').trim(), link: '/livestock/schlachtungen' }
    case 'slaughter_results':
      return {
        label: `Schlachtung ${s(snap.slaughter_date) ?? ''}`.trim(),
        link: snap.animal_id ? `/livestock/tiere/${s(snap.animal_id)}` : null,
      }
    case 'group_memberships':
      return {
        label: 'Gruppenmitgliedschaft',
        link: snap.animal_id ? `/livestock/tiere/${s(snap.animal_id)}` : null,
      }
    default:
      return { label: entry.row_id, link: null }
  }
}

export default function History() {
  const { entries: data, loading, error, reload } = useServerHistory('livestock')
  const [tableFilter, setTableFilter] = useState('')
  const [search, setSearch] = useState('')

  const entries = data ?? []

  const decorated = useMemo(
    () => entries.map((e) => ({ entry: e, ...describeEntry(e) })),
    [entries],
  )

  const filtered = decorated.filter(({ entry, label }) => {
    if (tableFilter && entry.table_name !== tableFilter) return false
    if (search && !label.toLowerCase().includes(search.toLowerCase())) return false
    return true
  })

  const availableTables = [...new Set(entries.map((e) => e.table_name))]

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 pb-24">
      <PageTitle icon="verlauf">Verlauf</PageTitle>
      <SessionUndoList source={'livestock'} title="In dieser Sitzung" />

      <div className="flex gap-2">
        <select
          value={tableFilter}
          onChange={(e) => setTableFilter(e.target.value)}
          className="rounded border border-gray-300 px-3 py-2 text-sm"
        >
          <option value="">Alle Bereiche</option>
          {availableTables.map((t) => (
            <option key={t} value={t}>
              {TABLE_LABEL[t] ?? TABLE_LABELS[t] ?? t}
            </option>
          ))}
        </select>
        <input
          type="text"
          placeholder="Suche…"
          aria-label="Verlauf durchsuchen"
          onFocus={filterFocus}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-w-0 flex-1 rounded border border-gray-300 px-3 py-2 text-sm"
        />
      </div>

      {error && (
        <div className="rounded-lg bg-amber-50 p-3 text-center text-sm text-amber-800">
          <p>{error}</p>
          <p className="mt-1 text-xs text-amber-700">
            Der Verlauf wird vom Server gelesen und ist deshalb offline nicht verfügbar.
          </p>
          <button type="button" onClick={reload} className="mt-2 rounded bg-amber-700 px-3 py-1 text-xs font-semibold text-white">
            Nochmals versuchen
          </button>
        </div>
      )}
      {loading && !data && <p className="text-center text-gray-500">Lädt…</p>}
      {data && filtered.length === 0 && (
        <p className="text-center text-gray-500">Keine Einträge.</p>
      )}

      <ul className="space-y-2">
        {filtered.map(({ entry, label, link, tvd }) => (
          <li key={entry.id} className="rounded-lg bg-white p-3 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-gray-500">
                {TABLE_LABEL[entry.table_name] ?? TABLE_LABELS[entry.table_name] ?? entry.table_name}
              </span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ACTION_COLOR[entry.action]}`}>
                {ACTION_LABEL[entry.action]}
              </span>
            </div>
            <div className="mt-1 font-semibold text-gray-800">
              {link ? (
                <Link to={link} className="text-brand-700">
                  {tvd ? <TvdNr earTag={tvd} className="underline underline-offset-2" /> : label}
                </Link>
              ) : (
                label
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
              <span>
                {fmtDateTime(entry.changed_at)} · {entry.changed_by ?? 'unbekannt'}
              </span>
              <HistoryUndoButton moduleKey={'livestock'} entry={entry} restore={restoreRowState} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

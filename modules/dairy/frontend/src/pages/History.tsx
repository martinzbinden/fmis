import { useMemo, useState } from 'react'
import PageTitle from '@fmis/core/PageTitle'
import HistoryUndoButton from '@fmis/core/HistoryUndoButton'
import { TABLE_LABELS } from '@fmis/core/undo'
import { SessionUndoList } from '@fmis/core/UndoBar'
import { restoreRowState } from '../db/write'
import { useDb } from '@fmis/core/DbContext'
import { useServerHistory } from '@fmis/core/historyApi'
import { Link } from 'react-router-dom'
import { fmtDateTime } from '../lib/format'
import { speciesTerms } from '../lib/species'
import type { HistoryAction } from '../types'
import { useQuery } from '../hooks/useQuery'
import { fmtDate } from '../lib/format'
import { describeEntry, loadLookup } from '../lib/historyLabels'
import { filterFocus } from '@fmis/core/searchFocus'

const TABLE_LABEL: Record<string, string> = {
  milk_tests: 'Milchtest',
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

export default function History({ moduleKey }: { moduleKey: string }) {
  const { entries: data, loading, error, reload } = useServerHistory(moduleKey)
  const db = useDb()
  const tableLabel: Record<string, string> = { animals: speciesTerms(moduleKey).singular, ...TABLE_LABEL }
  const [tableFilter, setTableFilter] = useState('')
  const [search, setSearch] = useState('')

  const entries = data ?? []

  const lookup = useQuery(loadLookup).data
  const decorated = useMemo(
    () =>
      entries.map((e) => {
        let bankId: string | null = null
        if (e.table_name === 'milking_slots') {
          try {
            bankId = (JSON.parse(e.snapshot) as { bank_id?: string }).bank_id ?? null
          } catch {
            bankId = null
          }
        }
        return { entry: e, bankId, ...describeEntry(e, moduleKey, lookup) }
      }),
    [entries, moduleKey, lookup],
  )

  const filtered = decorated.filter(({ entry, label }) => {
    if (tableFilter && entry.table_name !== tableFilter) return false
    if (search && !label.toLowerCase().includes(search.toLowerCase())) return false
    return true
  })

  const availableTables = [...new Set(entries.map((e) => e.table_name))]

  // Milchwägung: Änderungen an Plätzen derselben Bank, von derselben Person, höchstens 15 Min. auseinander → ein Eintrag
  // (aufklappbar). Gespeichert bleibt jede Änderung einzeln, damit jede rückgängig gemacht werden kann.
  type Item = (typeof filtered)[number]
  const items: (Item | { group: Item[] })[] = []
  for (const it of filtered) {
    const last = items[items.length - 1]
    const prev = last && ('group' in last ? last.group[last.group.length - 1] : last)
    const fits =
      prev &&
      it.bankId &&
      prev.bankId === it.bankId &&
      prev.entry.changed_by === it.entry.changed_by &&
      Math.abs(Date.parse(prev.entry.changed_at) - Date.parse(it.entry.changed_at)) <= 15 * 60_000
    if (fits && last) {
      if ('group' in last) last.group.push(it)
      else items[items.length - 1] = { group: [last, it] }
    } else items.push(it)
  }
  const bankTitle = (bankId: string | null) => {
    const b = bankId ? lookup?.bank.get(bankId) : undefined
    return b ? `Bank ${b.bank_number} vom ${fmtDate(b.session_date)}` : 'Milchwägung'
  }
  const one = ({ entry, label, link }: Item, nested = false) => (
    <li key={entry.id} className={nested ? 'border-t py-2' : 'rounded-lg bg-white p-3 shadow-sm'}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-gray-500">{tableLabel[entry.table_name] ?? TABLE_LABELS[entry.table_name] ?? entry.table_name}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ACTION_COLOR[entry.action]}`}>{ACTION_LABEL[entry.action]}</span>
      </div>
      <div className="mt-1 font-semibold text-gray-800">
        {link ? (
          <Link to={link} className="-my-2 inline-flex min-h-10 items-center text-brand-700 touch:-my-1 touch:min-h-12">
            {label}
          </Link>
        ) : (
          label
        )}
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
        <span>
          {fmtDateTime(entry.changed_at)} · {entry.changed_by ?? 'unbekannt'}
        </span>
        <HistoryUndoButton moduleKey={moduleKey} entry={entry} restore={(t, id, state) => restoreRowState(db, t, id, state)} />
      </div>
    </li>
  )

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 pb-24">
      <PageTitle icon="verlauf">Verlauf</PageTitle>
      <SessionUndoList source={moduleKey} title="In dieser Sitzung" />

      <div className="flex gap-2">
        <select
          value={tableFilter}
          onChange={(e) => setTableFilter(e.target.value)}
          className="rounded border border-gray-300 px-3 py-2 text-sm touch:min-h-12"
        >
          <option value="">Alle Bereiche</option>
          {availableTables.map((t) => (
            <option key={t} value={t}>
              {tableLabel[t] ?? TABLE_LABELS[t] ?? t}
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
          className="min-w-0 flex-1 rounded border border-gray-300 px-3 py-2 text-sm touch:min-h-12"
        />
      </div>

      {error && (
        <div className="rounded-lg bg-amber-50 p-3 text-center text-sm text-amber-800">
          <p>{error}</p>
          <p className="mt-1 text-xs text-amber-700">
            Der Verlauf wird vom Server gelesen und ist deshalb offline nicht verfügbar.
          </p>
          <button type="button" onClick={reload} className="link-btn mt-2 rounded bg-amber-700 px-3 py-1 text-xs font-semibold text-white">
            Nochmals versuchen
          </button>
        </div>
      )}
      {loading && !data && <p className="text-center text-gray-500">Lädt…</p>}
      {data && filtered.length === 0 && (
        <p className="text-center text-gray-500">Keine Einträge.</p>
      )}

      <ul className="space-y-2">
        {items.map((item) => {
          if (!('group' in item)) return one(item)
          const g = item.group
          const places = new Set(g.map((x) => x.entry.row_id)).size
          const first = g[g.length - 1].entry.changed_at
          const lastAt = g[0].entry.changed_at
          return (
            <li key={`g-${g[0].entry.id}`} className="rounded-lg bg-white p-3 shadow-sm">
              <details>
                <summary className="cursor-pointer list-none">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-gray-500">Milchwägung</span>
                    <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800">{g.length} Änderungen</span>
                  </div>
                  <div className="mt-1 font-semibold text-gray-800">
                    {bankTitle(g[0].bankId)}: {places} {places === 1 ? 'Platz' : 'Plätze'}
                  </div>
                  <div className="mt-1 text-xs text-gray-500">
                    {fmtDateTime(first)}
                    {fmtDateTime(first) !== fmtDateTime(lastAt) ? ` – ${fmtDateTime(lastAt).slice(-5)}` : ''} · {g[0].entry.changed_by ?? 'unbekannt'} · <span className="text-brand-700">▸ einzeln anzeigen</span>
                  </div>
                </summary>
                <ul className="mt-2">{g.map((x) => one(x, true))}</ul>
              </details>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

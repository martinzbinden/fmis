import { useEffect, useState } from 'react'
import Modal from '@fmis/core/Modal'
import { errorText } from '@fmis/core/toast'
import { fmtDate } from '../lib/format'
import {
  defaultSelection,
  fetchDeviceGroups,
  FETCH_GROUPS_MAX,
  groupName,
  groupResultLine,
  loadDeviceGroups,
  newestFirst,
  readsLabel,
  resultSummary,
  selectAll,
  selectable,
  selectedIds,
  selectedReadCount,
  type DeviceGroup,
  type FetchGroupsResult,
} from '../lib/readerGroups'

/** Symbol «Liste mit Pfeil» für den Knopf in der Leserzeile (gleicher Strich wie der Pfeil «Letzte Lesungen holen»). */
export function ListDownIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h9M3 11h9M3 16h6M18 5v13m0 0-3.5-3.5m3.5 3.5 3.5-3.5" />
    </svg>
  )
}

type Phase = 'loading' | 'error' | 'list' | 'fetching' | 'done'

/** Dialog «Lesungen auf dem Gerät»: Gruppen des APR600 abfragen, auswählen und in die Wägung von `targetDate` holen.
 * `onImported` frischt die Seite auf (wie nach «Letzte Lesungen holen»); der Dialog zeigt danach das Ergebnis. */
export default function DeviceGroupsDialog({
  moduleKey,
  sessionDate,
  targetDate,
  capacity,
  source,
  onImported,
  onClose,
}: {
  moduleKey: string
  /** Tag der Seite (geht an den Server) */
  sessionDate: string
  /** Tag, in dessen Wägung die Lesungen kommen (bei laufender Sitzung deren Tag) */
  targetDate: string
  capacity: number
  /** direkter Weg zum Gerät (Bluetooth, WLAN direkt); ohne Angabe über den Server */
  source?: { load: () => Promise<DeviceGroup[]>; fetch: (groupIds: string[]) => Promise<FetchGroupsResult> }
  onImported: (r: FetchGroupsResult) => Promise<void> | void
  onClose: () => void
}) {
  const [phase, setPhase] = useState<Phase>('loading')
  const [groups, setGroups] = useState<DeviceGroup[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<FetchGroupsResult | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    setPhase('loading')
    setError(null)
    ;(source ? source.load() : loadDeviceGroups(moduleKey))
      .then((g) => {
        if (!alive) return
        setGroups(g)
        setSelected(defaultSelection(g))
        setPhase('list')
      })
      .catch((err: unknown) => {
        if (!alive) return
        setError(errorText(err))
        setPhase('error')
      })
    return () => {
      alive = false
    }
    // `source` ist bei jedem Rendern neu; der Weg wechselt nicht, solange der Dialog offen ist
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleKey, attempt])

  const count = selectedReadCount(groups, selected)
  const atMax = selected.size >= FETCH_GROUPS_MAX

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else if (next.size < FETCH_GROUPS_MAX) next.add(id)
      return next
    })
  }

  async function fetchSelected() {
    setPhase('fetching')
    setError(null)
    try {
      const ids = selectedIds(groups, selected)
      const r = await (source ? source.fetch(ids) : fetchDeviceGroups(moduleKey, { session_date: sessionDate, capacity, group_ids: ids }))
      setResult(r)
      setPhase('done')
      // geholt ist geholt: scheitert nur das Auffrischen der Seite, bleibt das Ergebnis stehen
      try {
        await onImported(r)
      } catch {
        /* die Seite frischt beim nächsten Sync auf */
      }
    } catch (err) {
      setError(errorText(err))
      setPhase('list')
    }
  }

  // während des Holens nicht schliessen: die Aufnahme läuft sonst weiter, ohne dass jemand das Ergebnis sieht
  const close = () => {
    if (phase !== 'fetching') onClose()
  }

  return (
    <Modal title="Lesungen auf dem Gerät" onClose={close} dirty={false}>
      {phase === 'loading' && <p className="py-6 text-center text-sm text-gray-600" aria-live="polite">Gerät wird abgefragt …</p>}

      {phase === 'error' && (
        <div className="space-y-3">
          <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-11 flex-1 rounded-lg bg-brand-700 px-4 font-semibold text-white">
              Nochmals
            </button>
            <button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-gray-300 px-4 text-gray-700">
              Abbrechen
            </button>
          </div>
        </div>
      )}

      {(phase === 'list' || phase === 'fetching') && (
        <div className="space-y-2">
          {groups.length === 0 ? (
            <p className="py-4 text-center text-sm text-gray-600">Auf dem Gerät ist keine Lesung gespeichert.</p>
          ) : (
            <>
              <div className="flex items-center gap-3 text-sm">
                <button type="button" onClick={() => setSelected(selectAll(groups))} disabled={phase === 'fetching'} className="min-h-9 text-brand-700 underline disabled:opacity-50">
                  Alle
                </button>
                <button type="button" onClick={() => setSelected(new Set())} disabled={phase === 'fetching'} className="min-h-9 text-brand-700 underline disabled:opacity-50">
                  Keine
                </button>
                {atMax && <span className="text-xs text-gray-600">höchstens {FETCH_GROUPS_MAX} auf einmal</span>}
              </div>
              <ul className="max-h-[45vh] divide-y overflow-y-auto rounded border border-gray-200">
                {newestFirst(groups).map((g) => {
                  const can = selectable(g)
                  const checked = selected.has(g.group_id)
                  return (
                    <li key={g.group_id}>
                      <label className={`flex min-h-11 items-center gap-3 px-3 py-2 ${can ? 'cursor-pointer active:bg-gray-50' : 'text-gray-400'}`}>
                        <input
                          type="checkbox"
                          className="h-5 w-5 shrink-0"
                          checked={checked}
                          disabled={!can || phase === 'fetching' || (!checked && atMax)}
                          onChange={() => toggle(g.group_id)}
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">{groupName(g)}</span>
                        <span className="shrink-0 text-sm tabular-nums">{readsLabel(g.count)}</span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          <p className="text-xs text-gray-600">
            Kommt in die Wägung vom {fmtDate(targetDate)}. Jede Lesung beginnt eine neue Bank; was schon da ist, wird übersprungen.
          </p>
          {error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => void fetchSelected()}
              disabled={selected.size === 0 || phase === 'fetching'}
              className="min-h-11 flex-1 rounded-lg bg-brand-700 px-4 font-semibold text-white disabled:opacity-50"
            >
              {phase === 'fetching' ? 'hole …' : count > 0 ? `${readsLabel(count)} holen` : 'Auswahl holen'}
            </button>
            <button type="button" onClick={close} disabled={phase === 'fetching'} className="min-h-11 rounded-lg border border-gray-300 px-4 text-gray-700 disabled:opacity-50">
              Abbrechen
            </button>
          </div>
        </div>
      )}

      {phase === 'done' && result && (
        <div className="space-y-3" aria-live="polite">
          <ul className="max-h-[45vh] space-y-1 overflow-y-auto text-sm text-gray-800">
            {result.groups.map((r) => (
              <li key={r.group_id}>{groupResultLine(r)}</li>
            ))}
          </ul>
          <p className="text-sm font-semibold text-gray-900">{resultSummary(result)}</p>
          <button type="button" onClick={onClose} className="min-h-11 w-full rounded-lg bg-brand-700 px-4 font-semibold text-white">
            Fertig
          </button>
        </div>
      )}
    </Modal>
  )
}

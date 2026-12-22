import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import Modal from './Modal'
import { defaultSelection, FETCH_GROUPS_MAX, groupName, newestFirst, readsLabel, selectable, selectAll, selectedIds, selectedReadCount, type DeviceGroup } from './readerGroups'
import type { GroupsResult, TagReader } from './tagReader'
import { errorText } from './toast'

type Phase = 'loading' | 'error' | 'list' | 'fetching' | 'done'

/** Dialog «Gruppe lesen» der Erfassungsformulare: Gruppen des Lesegeräts abfragen, auswählen und ganz holen; jede Lesung
 * geht wie eine Live-Lesung ans Formular (tagReader.ts). Gegenstück der Milchwägung: DeviceGroupsDialog.tsx. */
export default function TagReaderGroupsDialog({ reader, onClose }: { reader: TagReader; onClose: () => void }) {
  const { loadGroups, fetchGroups } = reader
  const [phase, setPhase] = useState<Phase>('loading')
  const [groups, setGroups] = useState<DeviceGroup[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<GroupsResult | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    setPhase('loading')
    setError(null)
    loadGroups()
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
  }, [loadGroups, attempt])

  const fetching = phase === 'fetching'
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

  async function read() {
    setPhase('fetching')
    setError(null)
    try {
      setResult(await fetchGroups(selectedIds(groups, selected)))
      setPhase('done')
    } catch (err) {
      setError(errorText(err))
      setPhase('list')
    }
  }

  // während des Holens nicht schliessen: die Tiere kämen sonst dazu, ohne dass jemand das Ergebnis sieht
  const close = () => {
    if (!fetching) onClose()
  }

  // Portal: der Knopf steht oft in einem Formular oder Dialog. Klicks und Eingaben hier gehören nicht dorthin.
  return createPortal(
    <div onClick={(e) => e.stopPropagation()} onInput={(e) => e.stopPropagation()}>
      <Modal title="Gruppe vom Gerät lesen" onClose={close} dirty={false}>
        {phase === 'loading' && (
          <p className="py-6 text-center text-sm text-gray-600" aria-live="polite">
            Gerät wird abgefragt …
          </p>
        )}

        {phase === 'error' && (
          <div className="space-y-3">
            <p role="alert" className="break-words rounded bg-red-50 p-2 text-sm text-red-700">
              {error}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-11 flex-1 rounded-lg bg-brand-700 px-4 font-semibold text-white">
                Nochmal
              </button>
              <button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-gray-300 px-4 text-gray-700">
                Abbrechen
              </button>
            </div>
          </div>
        )}

        {(phase === 'list' || fetching) && (
          <div className="space-y-2">
            {groups.length === 0 ? (
              <p className="py-4 text-center text-sm text-gray-600">Auf dem Gerät ist keine Gruppe gespeichert.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <button type="button" onClick={() => setSelected(selectAll(groups))} disabled={fetching} className="min-h-11 rounded-lg border border-gray-300 px-3 disabled:opacity-50">
                    Alle
                  </button>
                  <button type="button" onClick={() => setSelected(new Set())} disabled={fetching} className="min-h-11 rounded-lg border border-gray-300 px-3 disabled:opacity-50">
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
                        <label className={`flex min-h-11 items-center gap-3 px-3 py-2 ${can ? 'cursor-pointer active:bg-gray-50' : 'text-gray-500'}`}>
                          <input type="checkbox" className="h-5 w-5 shrink-0" checked={checked} disabled={!can || fetching || (!checked && atMax)} onChange={() => toggle(g.group_id)} />
                          <span className="min-w-0 flex-1 truncate font-medium">{groupName(g)}</span>
                          <span className="shrink-0 text-sm tabular-nums">{readsLabel(g.count)}</span>
                        </label>
                      </li>
                    )
                  })}
                </ul>
                <p className="text-xs text-gray-600">Neueste zuoberst. Was schon da ist, wird übersprungen.</p>
              </>
            )}
            {error && (
              <p role="alert" className="break-words rounded bg-red-50 p-2 text-sm text-red-700">
                {error}
              </p>
            )}
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={() => void read()} disabled={selected.size === 0 || fetching} className="min-h-11 flex-1 rounded-lg bg-brand-700 px-4 font-semibold text-white disabled:opacity-50">
                {fetching ? 'liest …' : error ? 'Nochmal' : count > 0 ? `${readsLabel(count)} lesen` : 'Lesen'}
              </button>
              <button type="button" onClick={close} disabled={fetching} className="min-h-11 rounded-lg border border-gray-300 px-4 text-gray-700 disabled:opacity-50">
                Abbrechen
              </button>
            </div>
          </div>
        )}

        {phase === 'done' && result && (
          <div className="space-y-3" aria-live="polite">
            <p className="break-words text-sm font-semibold text-gray-900">{result.summary.text}.</p>
            {result.rejected.length > 3 && (
              <ul className="max-h-[45vh] list-disc space-y-0.5 overflow-y-auto pl-5 text-sm text-amber-900">
                {result.rejected.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            )}
            <button type="button" onClick={onClose} className="min-h-11 w-full rounded-lg bg-brand-700 px-4 font-semibold text-white">
              Fertig
            </button>
          </div>
        )}
      </Modal>
    </div>,
    document.body,
  )
}

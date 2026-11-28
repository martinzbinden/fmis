import { useEffect, useMemo, useState } from 'react'
import { herdLocator, listAllAnimals, type AnimalRef } from '@fmis/core/animals'
import { animalRank, textRank } from '@fmis/core/search'
import { localToday } from '../lib/duty'
import type { HandoverTarget } from '../lib/handover'
import { targetsText } from './HandoverList'

const keyOf = (t: HandoverTarget) => (t.kind === 'tier' ? `t:${t.module}:${t.id}` : t.kind === 'gruppe' ? `g:${t.id}` : t.kind === 'jungtier' ? `j:${t.id}` : t.kind === 'maschine' ? `m:${t.id}` : `o:${t.label}`)

/** Ziele eines Übergabe-Punkts: Tiere aller Tiermodule und Tiergruppen über ein Suchfeld (wie «Arbeit planen»). */
export default function HandoverTargetSearch({ targets, onChange }: { targets: HandoverTarget[]; onChange: (t: HandoverTarget[]) => void }) {
  const [q, setQ] = useState('')
  const [data, setData] = useState<{ animals: AnimalRef[]; groups: { id: string; name: string; animalIds: string[] }[] } | null>(null)
  useEffect(() => {
    let live = true
    void Promise.all([listAllAnimals().catch(() => [] as AnimalRef[]), herdLocator()?.groups?.(localToday()).catch(() => []) ?? Promise.resolve([])]).then(([animals, groups]) => {
      if (live) setData({ animals, groups })
    })
    return () => {
      live = false
    }
  }, [])
  const chosen = new Set(targets.map(keyOf))
  const hits = useMemo(() => {
    const term = q.trim()
    if (!term || !data) return []
    const rank = <T,>(xs: { r: number | null; x: T }[], n: number) =>
      xs
        .filter((y) => y.r != null)
        .sort((a, b) => a.r! - b.r!)
        .slice(0, n)
        .map((y) => y.x)
    const animals = rank(
      data.animals.map((a) => ({ r: animalRank(term, a), x: { target: { kind: 'tier' as const, module: a.moduleKey, id: a.id, label: [a.lauf_nr, a.name].filter(Boolean).join(' ') || a.label }, sub: a.label } })),
      8,
    )
    const groups = rank(data.groups.map((g) => ({ r: textRank(term, g.name, 'gruppe herde'), x: { target: { kind: 'gruppe' as const, id: g.id, label: g.name }, sub: `Gruppe · ${g.animalIds.length} Tiere` } })), 5)
    return [...groups, ...animals].filter((h) => !chosen.has(keyOf(h.target)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, data, targets])
  return (
    <div className="space-y-1">
      <div className="text-gray-600">Tiere oder Tiergruppen (optional)</div>
      {targets.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {targets.map((t) => (
            <button key={keyOf(t)} type="button" className="min-h-11 max-w-full break-words rounded-full border border-amber-400 bg-amber-50 px-3 text-left text-sm" onClick={() => onChange(targets.filter((x) => keyOf(x) !== keyOf(t)))} aria-label={`${targetsText([t])} entfernen`}>
              {targetsText([t])} ✕
            </button>
          ))}
        </div>
      )}
      <input className="min-h-11 w-full rounded-lg border border-gray-300 px-2 text-base" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nummer, Name oder Gruppe suchen" aria-label="Tier oder Gruppe suchen" />
      {hits.length > 0 && (
        <ul className="divide-y rounded-lg border bg-white">
          {hits.map((h) => (
            <li key={keyOf(h.target)}>
              <button
                type="button"
                className="flex min-h-11 w-full flex-wrap items-center gap-x-2 px-2 text-left active:bg-gray-100"
                onClick={() => {
                  onChange([...targets, h.target])
                  setQ('')
                }}
              >
                <span className="font-medium">{h.target.label}</span>
                <span className="text-xs text-gray-500">{h.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.trim() && data && hits.length === 0 && <p className="text-xs text-gray-500">Nichts gefunden.</p>}
    </div>
  )
}

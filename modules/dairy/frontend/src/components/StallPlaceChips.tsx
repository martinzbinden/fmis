import type { StallPlace } from '../lib/stallPlaces'

/** Kalender: in welchem Stall stehe ich? Ein Chip je Standort mit Tieren dieser Herde (lib/stallPlaces.ts), «Alle» zuerst. */
export default function StallPlaceChips({ places, selected, onSelect }: { places: StallPlace[]; selected: string | null; onSelect: (key: string | null) => void }) {
  if (places.length < 2) return null
  const all: StallPlace & { value: string | null } = { key: 'alle', value: null, label: 'Alle', groups: [], count: places.reduce((s, p) => s + p.count, 0) }
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Stall wählen">
      {[all, ...places.map((p) => ({ ...p, value: p.key as string | null }))].map((p) => {
        const on = selected === p.value
        return (
          <button
            key={p.key}
            type="button"
            aria-pressed={on}
            onClick={() => onSelect(p.value)}
            title={p.groups.join(', ') || undefined}
            className={`flex min-h-11 max-w-full items-center gap-1.5 rounded-xl border-2 px-3 text-left text-sm font-semibold ${on ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-800'}`}
          >
            <span className="min-w-0 truncate">{p.label}</span>
            <span className={`shrink-0 text-xs font-normal ${on ? 'text-white' : 'text-gray-600'}`}>
              {p.count}
              <span className="sr-only"> {p.count === 1 ? 'Tier' : 'Tiere'}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

// Freie Ohrmarken aus dem Vorrat (lib/earTagStock.ts suggestTags) als Knöpfe, immer in der Reihenfolge des Vorrats:
// die Empfehlung ist mit «nächste» bezeichnet, die anderen sind für eine andere Reihenfolge im Stall. Antippen füllt das Feld; Tippen und Lesegerät
// gehen daneben weiter. Ohne Vorrat zeigt die Komponente nichts.

import { animalKey, shortEarTag } from '@fmis/core/earTag'
import { suggestTags } from '../lib/earTagStock'

export default function EarTagSuggestions({
  free,
  slots,
  index,
  value,
  onPick,
  label,
}: {
  /** freie Marken in Vorschlagsreihenfolge (TagStock.free) */
  free: string[]
  /** Eingaben aller Nachkommen im Formular (null = braucht keine Marke) */
  slots: (string | null)[]
  /** dieser Nachkomme in `slots` */
  index: number
  /** aktuelle Eingabe dieses Nachkommen (hebt den gewählten Knopf hervor) */
  value: string
  onPick: (earTag: string) => void
  /** für Bildschirmleser, z.B. «Lamm 2» */
  label: string
}) {
  const { tags, recommended, more } = suggestTags(free, slots, index)
  if (tags.length === 0) return null
  const current = animalKey(value)
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-1 touch:gap-2" role="group" aria-label={`Freie Ohrmarken für ${label}`}>
        {tags.map((t) => {
          const on = current != null && animalKey(t) === current
          const next = t === recommended
          return (
            <button
              key={t}
              type="button"
              aria-pressed={on}
              onClick={() => onPick(t)}
              className={`flex min-h-11 touch:min-h-12 touch:min-w-12 shrink-0 flex-col items-center justify-center rounded-lg border px-2.5 text-sm leading-tight tabular-nums ${
                on ? 'border-brand-700 bg-brand-700 text-white' : next ? 'border-2 border-brand-700 bg-brand-50 font-semibold text-brand-900' : 'border-gray-300 bg-white text-gray-800'
              }`}
            >
              {next && <span className={`text-[10px] font-normal uppercase tracking-wide ${on ? 'text-white' : 'text-brand-800'}`}>nächste</span>}
              {shortEarTag(t)}
            </button>
          )
        })}
      </div>
      {more.length > 0 && (
        <select
          value=""
          onChange={(e) => e.target.value && onPick(e.target.value)}
          className="min-h-11 touch:min-h-12 w-20 shrink-0 rounded-lg border border-gray-300 bg-white px-1 text-sm text-gray-700"
          aria-label={`andere Ohrmarke aus dem Vorrat für ${label}`}
        >
          <option value="">mehr …</option>
          {more.map((t) => (
            <option key={t} value={t}>
              {shortEarTag(t)}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

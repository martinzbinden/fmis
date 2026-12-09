import NumberInput from '@fmis/core/NumberInput'
import { DEFAULT_SHEEP_COLOR, SHEEP_COLORS, TAIL_HINT, type SheepColor } from '../lib/recordBirth'

/** Farbe (TVD-Liste der Schafe) und Schwanzlänge je Lamm, für Geburt erfassen und bearbeiten (nur Schafe).
 * Ohne erfasste Farbe zeigt die Auswahl «weiss», wie die TVD-Seite (lib/tvdBirths.ts). */
export default function OffspringSheepFields({
  color,
  tailCm,
  onChange,
  label,
  inputClass,
}: {
  color: SheepColor | null
  tailCm: number | null
  onChange: (p: { color?: SheepColor; tail_length_cm?: number | null }) => void
  label: string
  inputClass: string
}) {
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-2 gap-2">
        <select
          value={color ?? DEFAULT_SHEEP_COLOR}
          onChange={(e) => onChange({ color: e.target.value as SheepColor })}
          aria-label={`Farbe ${label}`}
          className={`min-h-11 bg-white ${inputClass}`}
        >
          {SHEEP_COLORS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <NumberInput
          value={tailCm ?? ''}
          onChange={(e) => {
            const v = e.target.value === '' ? null : Number(e.target.value)
            onChange({ tail_length_cm: v != null && Number.isFinite(v) ? v : null })
          }}
          placeholder="Schwanz cm"
          aria-label={`Schwanzlänge cm ${label}`}
          className={`min-h-11 ${inputClass}`}
        />
      </div>
      <p className="text-xs text-gray-500">Schwanzlänge freiwillig: {TAIL_HINT}.</p>
    </div>
  )
}

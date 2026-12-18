import type { HerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { DEFAULT_GAIN_LIMITS, GAIN_LIMITS_SPEC, LEVEL_CLASS, type GainSpecies } from '../lib/lambGainLimits'
import CalcPanel, { CalcLabel, CalcNumberRow } from './CalcPanel'

/** Legende der Ampel mit den zwei Grenzen: Grundwert der Tierart oder einer Tiergruppe («Gilt für»), auf allen Geräten
 * gleich (lib/lambGainLimits.ts GAIN_LIMITS_SPEC). Ändern erst nach dem Stift, mit ✕/✓ abschliessen. */
export default function GainLimitsEditor({ species, calc, className = '' }: { species: GainSpecies; calc: HerdCalc; className?: string }) {
  const d = DEFAULT_GAIN_LIMITS[species]
  return (
    <CalcPanel
      spec={GAIN_LIMITS_SPEC}
      species={species}
      calc={calc}
      label="Grenzen der Ampel"
      className={`w-full rounded-lg bg-gray-50 p-2 ${className}`}
      title={
        <>
          Ampel Tageszunahme (g/Tag), je Jungtier nach seiner Gruppe.
          <span className="block text-xs">
            Vorgabe: {d.good} / {d.low} g/Tag (unbestätigt).
          </span>
        </>
      }
    >
      {({ value, set, editing, marked }) =>
        editing ? (
          <div className="mt-1 grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            <CalcNumberRow
              label={<span className={`rounded px-1.5 py-0.5 font-semibold ${LEVEL_CLASS.gut}`}>grün ab</span>}
              value={value.good}
              editing
              marked={marked('good')}
              step={10}
              onChange={(v) => set({ ...value, good: v })}
            />
            <CalcNumberRow
              label={<span className={`rounded px-1.5 py-0.5 font-semibold ${LEVEL_CLASS.tief}`}>rot unter</span>}
              value={value.low}
              editing
              marked={marked('low')}
              step={10}
              onChange={(v) => set({ ...value, low: v })}
            />
          </div>
        ) : (
          <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-gray-700">
            <span className="sr-only">Zunahme g/Tag:</span>
            <span className={`rounded px-1.5 py-0.5 font-semibold ${LEVEL_CLASS.gut}`}>
              <CalcLabel marked={marked('good')}>≥ {value.good}</CalcLabel>
            </span>
            <span className={`rounded px-1.5 py-0.5 font-semibold ${LEVEL_CLASS.mittel}`}>
              {value.low}–{value.good - 1}
            </span>
            <span className={`rounded px-1.5 py-0.5 font-semibold ${LEVEL_CLASS.tief}`}>
              <CalcLabel marked={marked('low')}>&lt; {value.low}</CalcLabel>
            </span>
          </div>
        )
      }
    </CalcPanel>
  )
}

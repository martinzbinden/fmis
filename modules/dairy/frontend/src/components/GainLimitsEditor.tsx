import { useState } from 'react'
import NumberInput from '@fmis/core/NumberInput'
import { DEFAULT_GAIN_LIMITS, isDefaultLimits, LEVEL_CLASS, normalizeLimits, type GainLimits, type GainSpecies } from '../lib/lambGainLimits'

/** Legende der Ampel mit den zwei Grenzen. Ändern erst nach dem Stift, mit ✕/✓ abschliessen. */
export default function GainLimitsEditor({ species, limits, onSave }: { species: GainSpecies; limits: GainLimits; onSave: (l: GainLimits) => void }) {
  const [edit, setEdit] = useState(false)
  const [good, setGood] = useState('')
  const [low, setLow] = useState('')
  const parsed = normalizeLimits({ good, low }, species)
  const valid = Number(low) <= Number(good) && good.trim() !== '' && low.trim() !== ''

  if (!edit) {
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-700">
        <span>Zunahme g/Tag:</span>
        <span className={`rounded px-1.5 py-0.5 font-semibold ${LEVEL_CLASS.gut}`}>≥ {limits.good}</span>
        <span className={`rounded px-1.5 py-0.5 font-semibold ${LEVEL_CLASS.mittel}`}>{limits.low}–{limits.good - 1}</span>
        <span className={`rounded px-1.5 py-0.5 font-semibold ${LEVEL_CLASS.tief}`}>&lt; {limits.low}</span>
        {isDefaultLimits(limits, species) && <span className="text-gray-600">(Vorgabe, unbestätigt)</span>}
        <button
          type="button"
          onClick={() => {
            setGood(String(limits.good))
            setLow(String(limits.low))
            setEdit(true)
          }}
          className="flex min-h-11 min-w-11 items-center justify-center text-base text-brand-700"
          aria-label="Grenzen der Ampel ändern"
        >
          ✎
        </button>
      </div>
    )
  }
  return (
    <div className="space-y-1 rounded-lg bg-gray-50 p-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">
          <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${LEVEL_CLASS.gut}`}>grün ab</span>
          <NumberInput step={10} value={good} onChange={(e) => setGood(e.target.value)} className="min-h-11 w-20 rounded-lg border border-gray-300 px-2 text-right" aria-label="grün ab g pro Tag" />
        </label>
        <label className="flex items-center gap-1.5">
          <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${LEVEL_CLASS.tief}`}>rot unter</span>
          <NumberInput step={10} value={low} onChange={(e) => setLow(e.target.value)} className="min-h-11 w-20 rounded-lg border border-gray-300 px-2 text-right" aria-label="rot unter g pro Tag" />
        </label>
        <span className="text-xs text-gray-600">g/Tag</span>
        <button type="button" onClick={() => setEdit(false)} className="ml-auto min-h-11 min-w-11 rounded-lg border border-gray-300 bg-white text-lg" aria-label="Abbrechen">
          ✕
        </button>
        <button
          type="button"
          disabled={!valid}
          onClick={() => {
            onSave(parsed)
            setEdit(false)
          }}
          className="min-h-11 min-w-11 rounded-lg bg-brand-700 text-lg text-white disabled:opacity-40"
          aria-label="Grenzen speichern"
        >
          ✓
        </button>
      </div>
      <p className="text-xs text-gray-600">
        Vorgabe: {DEFAULT_GAIN_LIMITS[species].good} / {DEFAULT_GAIN_LIMITS[species].low} g/Tag (unbestätigt). Gilt nur auf diesem Gerät.
      </p>
      {!valid && <p className="text-xs text-amber-800">«rot unter» darf nicht höher sein als «grün ab».</p>}
    </div>
  )
}

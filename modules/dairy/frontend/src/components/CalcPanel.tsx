import type { ReactNode } from 'react'
import NumberInput from '@fmis/core/NumberInput'
import { ReadValue } from '@fmis/core/SettingsEditor'
import CalcSettingsEditor from '@fmis/tiere/components/CalcSettingsEditor'
import type { CalcFieldsOf } from '@fmis/tiere/lib/calcSettings'
import type { HerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { herdSpeciesOf } from '../hooks/useCalcSet'
import type { CalcSpec } from '../lib/calcSpec'
import type { Species } from '../lib/fertility'

/** Editor eines Satzes Rechenwerte (lib/calcSpec.ts) mit «Gilt für» (bzw. nur Grundwert), Stift und ✕/✓; gilt auf
 * allen Geräten (Modul tiere, components/CalcSettingsEditor.tsx). */
export default function CalcPanel<T extends CalcFieldsOf<T>>({
  spec,
  species,
  calc,
  label,
  title,
  className = 'rounded-lg bg-white p-3 shadow-sm',
  children,
}: {
  spec: CalcSpec<T>
  species: Species
  calc: HerdCalc
  label?: string
  title?: ReactNode
  className?: string
  children: (s: { value: T; set: (next: T) => void; editing: boolean; marked: (key: keyof T & string) => boolean }) => ReactNode
}) {
  return (
    <CalcSettingsEditor
      kind={spec.kind}
      species={herdSpeciesOf(species)}
      defaults={spec.defaults[species]}
      calc={calc}
      accept={spec.accept}
      normalize={spec.normalize}
      invalid={spec.invalid}
      baseOnly={spec.baseOnly}
      label={label ?? spec.label}
      title={title}
      className={className}
    >
      {children}
    </CalcSettingsEditor>
  )
}

/** Beschriftung eines Felds; fett mit Punkt, wenn es abweicht. */
export function CalcLabel({ marked, children }: { marked: boolean; children: ReactNode }) {
  return (
    <span className={marked ? 'font-bold text-gray-900' : ''}>
      {marked && (
        <span aria-hidden className="mr-1 text-brand-700">
          ●
        </span>
      )}
      {children}
      {marked && <span className="sr-only"> (abweichend)</span>}
    </span>
  )
}

/** Zahlenfeld einer Einstellung: lesen als Wert, bearbeiten als Feld (44 px). `value` null = leer. */
export function CalcNumberRow({
  label,
  value,
  editing,
  marked,
  step = 1,
  negative = false,
  onChange,
  empty = '–',
}: {
  label: ReactNode
  value: number | null
  editing: boolean
  marked: boolean
  step?: number
  /** auch Werte unter 0 */
  negative?: boolean
  onChange: (v: number) => void
  /** Anzeige ohne Wert */
  empty?: string
}) {
  return (
    <label className="flex min-h-11 items-center justify-between gap-2 text-xs text-gray-600">
      <CalcLabel marked={marked}>{label}</CalcLabel>
      {editing ? (
        <NumberInput
          step={step}
          min={negative ? undefined : 0}
          value={value == null || Number.isNaN(value) ? '' : value}
          onChange={(e) => onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))}
          className="min-h-11 w-24 shrink-0 rounded-lg border-2 border-gray-300 px-2 text-right text-base"
        />
      ) : (
        <ReadValue>{value ?? empty}</ReadValue>
      )}
    </label>
  )
}

/** Datumsfeld «leer = heute» (Schlachttermin). */
export function CalcDateRow({ label, value, editing, marked, onChange }: { label: ReactNode; value: string; editing: boolean; marked: boolean; onChange: (v: string) => void }) {
  return (
    <label className="flex min-h-11 items-center justify-between gap-2 text-xs text-gray-600">
      <CalcLabel marked={marked}>{label}</CalcLabel>
      {editing ? (
        <input type="date" value={value} onChange={(e) => onChange(e.target.value)} className="min-h-11 shrink-0 rounded-lg border-2 border-gray-300 px-2 text-base" />
      ) : (
        <ReadValue>{value ? value.split('-').reverse().join('.') : 'heute'}</ReadValue>
      )}
    </label>
  )
}

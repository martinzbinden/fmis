import type { ReactNode } from 'react'
import NumberInput from '@fmis/core/NumberInput'
import { NAME_MAX, NOTES_MAX, PURPOSES, type TankInput } from '../lib/milkTank'

const box = 'mt-1 w-full rounded-lg border-2 border-gray-400 bg-white px-3 text-gray-900 focus:border-brand-700 focus:outline-none focus:ring-4 focus:ring-brand-200'
export const fieldClass = `${box} min-h-12 text-base`

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0 text-sm font-medium text-gray-800">
      {label}
      {children}
    </label>
  )
}

function Kg({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      <NumberInput value={value} onChange={(e) => onChange(e.target.value)} maxLength={8} className={`${box} min-h-14 text-right text-2xl font-semibold tabular-nums`} />
    </Field>
  )
}

/** Felder einer Milchmeldung je Art, gleich auf der Seite «Milch» und auf der Meldeseite ohne Anmeldung.
 * `children` (Datum) steht zuoberst. */
export default function MilkTankFields({
  input,
  onChange,
  maxWithdrawal,
  children,
}: {
  input: TankInput
  onChange: (patch: Partial<TankInput>) => void
  /** Hinweis auf die Obergrenze beim Bezug */
  maxWithdrawal?: number
  children?: ReactNode
}) {
  return (
    <div className="space-y-3">
      {children}
      {input.kind === 'gemolken' && (
        <div className="grid grid-cols-2 gap-3">
          <Kg label="Milch gesamt (kg)" value={input.total} onChange={(total) => onChange({ total })} />
          <Kg label="Milch in Tank (kg)" value={input.tank} onChange={(tank) => onChange({ tank })} />
        </div>
      )}
      {input.kind === 'bezug' && (
        <>
          <Kg label={`Bezogene Menge (kg${maxWithdrawal ? `, höchstens ${maxWithdrawal}` : ''})`} value={input.withdrawn} onChange={(withdrawn) => onChange({ withdrawn })} />
          <div role="radiogroup" aria-label="Zweck" className="grid grid-cols-3 gap-2">
            {PURPOSES.map((p) => (
              <button
                key={p.key}
                type="button"
                role="radio"
                aria-checked={input.purpose === p.key}
                onClick={() => onChange({ purpose: p.key })}
                className={`min-h-14 rounded-lg border-2 px-1 text-base font-semibold ${input.purpose === p.key ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-400 bg-white text-gray-800'}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </>
      )}
      {input.kind === 'leerung' && <Kg label="Abgegebene Menge (kg, optional)" value={input.delivered} onChange={(delivered) => onChange({ delivered })} />}
      <Field label="Name">
        <input value={input.name} onChange={(e) => onChange({ name: e.target.value })} maxLength={NAME_MAX} autoComplete="name" className={fieldClass} />
      </Field>
      <Field label="Notiz / Bemerkung (optional)">
        <textarea
          value={input.notes}
          onChange={(e) => onChange({ notes: e.target.value })}
          rows={2}
          maxLength={NOTES_MAX}
          placeholder="z.B. Mastitis-Milch separat, Tank gerührt, Waage defekt"
          className={`${box} py-2 text-base`}
        />
      </Field>
    </div>
  )
}

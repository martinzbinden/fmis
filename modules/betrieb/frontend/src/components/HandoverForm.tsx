import { useState, type ReactNode } from 'react'
import { errorText, notifyError } from '@fmis/core/toast'
import { addDaysIso } from '../lib/format'
import { HANDOVER_TEMPLATES, HANDOVER_TEMPLATES_FROST, saveHandoverItem, type DayPart, type HandoverTarget, type Shift } from '../lib/handover'
import type { CardChoice } from '../lib/shiftView'

const field = 'min-h-11 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-base'
type Kind = 'einmal' | 'bis' | 'dauerhaft'

/** Neuer Übergabe-Punkt in einer Schicht: was (Vorlagen oder frei), für welche Tiere (Wähler kommt von der Seite,
 * z.B. Stall mit Jungtieren ohne Ohrmarke), für welche Karte (ganzer Standort oder Unterkarte), einmal / jede
 * Schicht bis … / dauerhaft, in Karten ohne Dienstzeit auch nur morgens oder abends. Gilt ab dem Tag der Schicht. */
export default function HandoverForm({
  choices,
  defaultKey = 'standort',
  shift,
  renderTargets,
  onSaved,
  onCancel,
}: {
  /** «Ganzer Standort» und die Unterkarten des Standorts (lib/shiftView.ts cardChoices) */
  choices: CardChoice[]
  defaultKey?: string
  shift: Pick<Shift, 'locationId' | 'date'>
  renderTargets?: (targets: HandoverTarget[], setTargets: (t: HandoverTarget[]) => void) => ReactNode
  onSaved: () => void
  onCancel: () => void
}) {
  const [text, setText] = useState('')
  const [targets, setTargets] = useState<HandoverTarget[]>([])
  const [key, setKey] = useState(choices.some((c) => c.key === defaultKey) ? defaultKey : (choices[0]?.key ?? 'standort'))
  const [kind, setKind] = useState<Kind>('einmal')
  const [until, setUntil] = useState(addDaysIso(shift.date, 7))
  const [part, setPart] = useState<DayPart | ''>('')
  const [busy, setBusy] = useState(false)
  const choice = choices.find((c) => c.key === key)
  const chip = (on: boolean) => `min-h-11 rounded-full border px-3 text-sm ${on ? 'border-brand-700 bg-brand-50 font-semibold text-brand-900' : 'border-gray-300 bg-white text-gray-700'}`
  async function save() {
    if (!text.trim() || !choice) return
    setBusy(true)
    try {
      await saveHandoverItem({
        text,
        targets,
        type_id: choice.type_id,
        location_id: choice.type_id ? null : shift.locationId,
        animal: choice.animal,
        from_date: shift.date,
        until_date: kind === 'bis' ? until || null : null,
        recurring: kind !== 'einmal',
        part: choice.timed ? null : part || null,
      })
      onSaved()
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 rounded-xl border-2 border-amber-300 bg-white p-3 text-sm">
      <div className="flex flex-wrap gap-1.5">
        {HANDOVER_TEMPLATES.map((t) => (
          <button key={t} type="button" className={chip(text === t)} onClick={() => setText(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-gray-600">❄ Bei Frost</span>
        {HANDOVER_TEMPLATES_FROST.map((t) => (
          <button key={t} type="button" className={chip(text === t)} onClick={() => setText(t)}>
            {t}
          </button>
        ))}
      </div>
      <input className={`${field} w-full`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Was ist zu tun / zu beachten?" aria-label="Übergabe-Punkt" />
      {renderTargets?.(targets, setTargets)}
      <label className="block">
        <span className="text-gray-600">Für</span>
        <select className={`${field} w-full`} value={key} onChange={(e) => setKey(e.target.value)}>
          {choices.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={chip(kind === 'einmal')} onClick={() => setKind('einmal')}>
          einmal (nächste Schicht)
        </button>
        <button type="button" className={chip(kind === 'bis')} onClick={() => setKind('bis')}>
          jede Schicht bis …
        </button>
        <button type="button" className={chip(kind === 'dauerhaft')} onClick={() => setKind('dauerhaft')}>
          dauerhaft
        </button>
        {kind === 'bis' && <input type="date" className={field} value={until} min={shift.date} onChange={(e) => setUntil(e.target.value)} aria-label="bis" />}
      </div>
      {choice && !choice.timed && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-gray-600">Tageszeit</span>
          <button type="button" className={chip(part === '')} onClick={() => setPart('')}>
            beide
          </button>
          <button type="button" className={chip(part === 'morgen')} onClick={() => setPart('morgen')}>
            nur morgens
          </button>
          <button type="button" className={chip(part === 'abend')} onClick={() => setPart('abend')}>
            nur abends
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !text.trim() || (kind === 'bis' && !until)} onClick={() => void save()} className="min-h-12 flex-1 rounded-lg bg-amber-600 px-3 font-semibold text-white disabled:opacity-40">
          Übergabe speichern
        </button>
        <button type="button" onClick={onCancel} className="min-h-12 rounded-lg border border-gray-300 px-3">
          Abbrechen
        </button>
      </div>
    </div>
  )
}

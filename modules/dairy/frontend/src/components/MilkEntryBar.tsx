import { useEffect, useRef, useState } from 'react'
import { fmtKg, parseKg, type MilkEntry } from '../lib/milkEntry'

/** Bedienzeile unter der gewählten Zeile der Milchwägung: [✕] [−] Wert [+] [✓], gross für Handschuhe
 * (Knöpfe ≥ 56 px hoch, − / + ≥ 60 px breit, passt in 351 px). − / +: antippen = `step`, gedrückt halten = wiederholt
 * `holdStep`. Der Wert lässt sich antippen und tippen; Enter = ✓, Escape = ✕. Hat die Zeile schon Milch, steht zuerst
 * nur die Nachfrage «… kg ändern?». */
export default function MilkEntryBar({ entry, label, step, holdStep, onBump, onSet, onStartEdit, onConfirm, onCancel }: {
  entry: MilkEntry
  label: string
  step: number
  holdStep: number
  onBump: (delta: number) => void
  onSet: (kg: number | null) => void
  onStartEdit: () => void
  onConfirm: () => void
  onCancel: () => void
}) {
  const [text, setText] = useState<string | null>(null)
  const hold = useRef<{ start: ReturnType<typeof setTimeout> | null; repeat: ReturnType<typeof setInterval> | null; held: boolean }>({ start: null, repeat: null, held: false })
  const bump = useRef(onBump)
  bump.current = onBump

  function stopHold() {
    if (hold.current.start) clearTimeout(hold.current.start)
    if (hold.current.repeat) clearInterval(hold.current.repeat)
    hold.current.start = hold.current.repeat = null
  }
  useEffect(() => stopHold, [])

  function press(dir: 1 | -1) {
    stopHold()
    hold.current.held = false
    hold.current.start = setTimeout(() => {
      hold.current.held = true
      bump.current(dir * holdStep)
      hold.current.repeat = setInterval(() => bump.current(dir * holdStep), 220)
    }, 400)
  }
  function release(dir: 1 | -1, cancelled = false) {
    stopHold()
    if (!hold.current.held && !cancelled) bump.current(dir * step)
    hold.current.held = false
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    } else if (e.key === 'Enter' && entry.phase === 'edit') {
      e.preventDefault()
      onConfirm()
    }
  }

  const big = 'grid h-14 shrink-0 select-none place-items-center rounded-xl border-2 font-bold'
  const cancelBtn = (
    <button type="button" onClick={onCancel} aria-label={`${label}: abbrechen`} title="Abbrechen, nichts ändern" className={`${big} w-14 border-gray-400 bg-white text-2xl text-gray-700 active:bg-gray-100`}>
      ✕
    </button>
  )

  if (entry.phase === 'ask') {
    return (
      <div className="flex items-center gap-2" onKeyDown={onKey}>
        <span className="min-w-0 flex-1 text-lg font-semibold leading-tight text-gray-900">
          <span className="tabular-nums">{fmtKg(entry.draft)}</span> kg ändern?
        </span>
        <button type="button" onClick={onStartEdit} className={`${big} border-brand-700 bg-brand-700 px-5 text-lg text-white active:bg-brand-800`}>
          Ändern
        </button>
        {cancelBtn}
      </div>
    )
  }

  const stepBtn = 'w-[60px] touch-none text-3xl'
  return (
    <div className="flex items-center gap-2" onKeyDown={onKey}>
      {cancelBtn}
      <button type="button" aria-label={`${label}: weniger`} onPointerDown={() => press(-1)} onPointerUp={() => release(-1)} onPointerLeave={() => release(-1, true)} onPointerCancel={() => release(-1, true)} onContextMenu={(e) => e.preventDefault()} className={`${big} ${stepBtn} border-gray-400 bg-white text-gray-800 active:bg-gray-100`}>
        −
      </button>
      <input
        type="text"
        inputMode="decimal"
        enterKeyHint="done"
        value={text ?? fmtKg(entry.draft)}
        placeholder="kg"
        aria-label={`Milch kg ${label}`}
        onFocus={(e) => {
          setText(fmtKg(entry.draft))
          e.currentTarget.select()
        }}
        onChange={(e) => {
          setText(e.target.value)
          const v = parseKg(e.target.value)
          if (v !== undefined) onSet(v)
        }}
        onBlur={() => setText(null)}
        className={`input-xl h-14 w-0 min-w-0 flex-1 rounded-xl border-2 px-0.5 text-center text-[1.75rem] font-bold tabular-nums ${entry.dirty ? 'border-brand-600 bg-white text-gray-900' : 'border-gray-300 bg-white text-gray-900'}`}
      />
      <button type="button" aria-label={`${label}: mehr`} onPointerDown={() => press(1)} onPointerUp={() => release(1)} onPointerLeave={() => release(1, true)} onPointerCancel={() => release(1, true)} onContextMenu={(e) => e.preventDefault()} className={`${big} ${stepBtn} border-brand-700 bg-brand-700 text-white active:bg-brand-800`}>
        +
      </button>
      <button type="button" onClick={onConfirm} aria-label={`${label}: speichern`} title="Speichern" className={`${big} w-14 border-green-700 bg-green-600 text-3xl text-white active:bg-green-700`}>
        ✓
      </button>
    </div>
  )
}

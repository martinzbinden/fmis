import { useState, type ReactNode } from 'react'
import { useDb } from '@fmis/core/DbContext'
import { errorText, notifyError } from '@fmis/core/toast'
import { undoAction } from '@fmis/core/undo'
import { ChTaxDialog, useCarcassValue, WeightDialog } from './CarcassSection'
import { useQuery } from '../hooks/useQuery'
import { loadCullingMarks, setCullingMark } from '../lib/cullingMarks'
import { chtaxLabel } from '../lib/carcassValue'
import { localTodayIso } from '../lib/format'

const button = 'flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-lg border-2 px-1 text-sm font-semibold'
const plain = 'border-gray-300 bg-white text-gray-800 active:bg-gray-50'

/** Tier-Info: geschätzter Schlachtwert (Rindvieh), messen, klassieren und zum Schlachten vormerken, ohne die Seite zu
 * verlassen. Die Vormerkung ist der Daumen runter der Ausmerzliste (lib/cullingMarks.ts). */
export default function SlaughterBox({ moduleKey, animalId, label, cattle, markable }: { moduleKey: string; animalId: string; label: string; cattle: boolean; markable: boolean }) {
  return (
    <section className="flex flex-col gap-1.5 rounded-lg bg-white p-2 shadow-sm">
      <h2 className="sr-only">{cattle ? 'Schlachtwert (Schätzung)' : 'Schlachten'}</h2>
      {cattle ? (
        <CattleValueRow moduleKey={moduleKey} animalId={animalId}>
          {markable && <MarkButton animalId={animalId} label={label} />}
        </CattleValueRow>
      ) : (
        <div className="flex">{markable && <MarkButton animalId={animalId} label={label} text="Zum Schlachten vormerken" />}</div>
      )}
    </section>
  )
}

function CattleValueRow({ moduleKey, animalId, children }: { moduleKey: string; animalId: string; children: ReactNode }) {
  const c = useCarcassValue(moduleKey, animalId)
  const [dialog, setDialog] = useState<'gewicht' | 'chtax' | null>(null)
  const v = c?.v ?? null
  return (
    <>
      {!c ? (
        <p className="text-sm text-gray-500">Lädt…</p>
      ) : !v ? (
        <p className="text-sm text-gray-600">Ohne Geburtsdatum keine Schätzung.</p>
      ) : (
        <div className="text-sm text-gray-700">
          <span className="text-xs text-gray-600">Schlachtwert</span> <span className="mr-2 text-lg font-bold tabular-nums text-gray-900">≈ {Math.round(v.net).toLocaleString('de-CH')} Fr.</span>
          {v.category} {chtaxLabel(v.fleshiness, v.fat)} · {v.kg} kg SG{v.liveKg ? ` (≈ ${v.liveKg} kg lebend)` : ''}
          <span className="block text-xs text-gray-600">Gewicht: {v.weightBasis}</span>
          {c.limit && <span className="mt-1 block rounded bg-amber-100 px-2 py-1 text-xs font-medium text-amber-950">⏳ Preisgrenze: {c.limit.text}</span>}
        </div>
      )}
      <div className="flex gap-1.5">
        <button type="button" className={`${button} ${plain}`} onClick={() => setDialog('gewicht')}>
          <span aria-hidden>📏</span> Messen
        </button>
        <button type="button" className={`${button} ${plain}`} onClick={() => setDialog('chtax')}>
          <span aria-hidden>🏷️</span> CH-TAX
        </button>
        {children}
      </div>
      {dialog === 'gewicht' && <WeightDialog animalId={animalId} onClose={() => setDialog(null)} />}
      {dialog === 'chtax' && <ChTaxDialog animalId={animalId} current={v ? { f: v.fleshiness, fat: v.fat } : null} onClose={() => setDialog(null)} />}
    </>
  )
}

function MarkButton({ animalId, label, text = 'Schlachten' }: { animalId: string; label: string; text?: string }) {
  const db = useDb()
  const marks = useQuery(loadCullingMarks).data
  const [busy, setBusy] = useState(false)
  const on = marks?.get(animalId) === 'schlachten'
  const toggle = async () => {
    setBusy(true)
    try {
      await undoAction(`${label}: ${on ? 'nicht mehr zum Schlachten vorgemerkt' : 'zum Schlachten vorgemerkt'}`, () => setCullingMark(db, animalId, on ? null : 'schlachten', localTodayIso()))
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <button type="button" aria-pressed={on} disabled={!marks || busy} onClick={() => void toggle()} className={`${button} ${on ? 'border-red-800 bg-red-800 text-white' : plain}`}>
      <span aria-hidden>👎</span> {on ? 'Vorgemerkt' : text}
    </button>
  )
}

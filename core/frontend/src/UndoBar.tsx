import { useEffect, useReducer, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import AppIcon from './AppIcon'
import Modal from './Modal'
import { describeRejected } from './outbox'
import { syncModuleNow } from './sync'
import { notifyError, notifySuccess, errorText } from './toast'
import { describeStep, markNotUndone, redoStep, undoStep, useUndoSteps, type UndoStep } from './undo'
import { BAR_HIDDEN, barVisible, nextBarState, stepKey } from './undoBarState'
import { stepDetails, type UndoRowView } from './undoDetails'

/** Sicherheitsgrenze: eine vergessene Leiste verschwindet nach so langer Zeit doch (Regel steht in undoBarState.ts). */
const SAFETY_MS = 15 * 60_000

const OPEN_EVENT = 'fmis-open-undo-list'

/** Öffnet die Liste der Schritte dieser Sitzung (Profilmenü → Verlauf, wenn das Modul keinen Verlauf-Dialog hat). */
export function openSessionUndoList(): void {
  window.dispatchEvent(new Event(OPEN_EVENT))
}

function timeOf(ms: number): string {
  return new Date(ms).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })
}

async function runUndo(step: UndoStep): Promise<void> {
  try {
    await undoStep(step.id)
    // gleich senden: lehnt der Server ab (Korrekturfrist), kommt der Eintrag zurück
    const keys = new Set(step.changes.map((c) => `${c.table}|${c.id}`))
    const rejected = (await Promise.all(step.parts.map((p) => syncModuleNow(p.source)))).flat().filter((r) => keys.has(`${r.table}|${r.id}`))
    if (rejected.length > 0) {
      markNotUndone(step.id)
      notifyError(`Nicht zurückgenommen: ${describeRejected(rejected)}`)
      return
    }
    notifySuccess(`Zurückgenommen – ${describeStep(step)}`)
  } catch (e) {
    notifyError(`Rückgängig fehlgeschlagen: ${errorText(e)}`)
  }
}

/** Macht das Zurücknehmen rückgängig («Wiederholen»): der Schritt gilt wieder. */
async function runRedo(step: UndoStep): Promise<void> {
  try {
    await redoStep(step.id)
    await Promise.all(step.parts.map((p) => syncModuleNow(p.source)))
    notifySuccess(`Wieder angewendet – ${describeStep(step)}`)
  } catch (e) {
    notifyError(`Wiederholen fehlgeschlagen: ${errorText(e)}`)
  }
}

/** Schmale schwarze Leiste über dem Menü: nach einer Änderung «Gespeichert – … ↶ Rückgängig · Verlauf». Bleibt, bis man
 * die Seite wechselt oder ✕ tippt (undoBarState.ts). Die Schritte dieser Sitzung stehen danach im Verlauf (Profilmenü). */
export default function UndoBar({ moduleKey, onHistory }: { moduleKey?: string; /** Verlauf des Moduls öffnen (Seitenfenster); fehlt es, öffnet «Verlauf» die Liste der Sitzung in einem Dialog */ onHistory?: () => void }) {
  const steps = useUndoSteps()
  const last = steps[steps.length - 1]
  const lastKey = last ? stepKey(last) : null
  const { pathname } = useLocation()
  const [bar, dispatch] = useReducer(nextBarState, BAR_HIDDEN)
  const [listOpen, setListOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  // schon vorhandene Schritte (Wechsel des Moduls baut das Layout neu auf) zeigen die Leiste nicht
  const seen = useRef(lastKey)
  useEffect(() => {
    if (lastKey === seen.current) return
    seen.current = lastKey
    if (lastKey && last && !last.undone) dispatch({ type: 'change', key: lastKey, path: pathname, now: Date.now() })
    // nur wenn ein Schritt dazukommt oder wächst
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastKey])
  useEffect(() => {
    dispatch({ type: 'navigate', path: pathname, now: Date.now() })
  }, [pathname])
  useEffect(() => {
    if (!bar.key) return
    const t = setTimeout(() => dispatch({ type: 'close' }), SAFETY_MS)
    return () => clearTimeout(t)
  }, [bar.key, bar.at])
  useEffect(() => {
    const open = () => setListOpen(true)
    window.addEventListener(OPEN_EVENT, open)
    return () => window.removeEventListener(OPEN_EVENT, open)
  }, [])

  const show = barVisible(bar, last)
  const toHistory = () => {
    if (onHistory && last && (!moduleKey || last.source === moduleKey)) onHistory()
    else setListOpen(true)
  }
  // am Touch-Gerät 48 px hoch; im Milchvieh-Modul 40 px (Seitenhöhen dort knapp abgestimmt)
  const height = moduleKey?.startsWith('dairy') ? 'h-10' : 'h-10 touch:h-12'
  const btn = `flex ${height} shrink-0 items-center gap-1 rounded px-2 text-sm active:bg-white/20 touch:min-w-11`

  return (
    <>
      {show && last && (
        <div className={`flex ${height} items-center gap-0.5 border-t border-gray-700 bg-black pl-3 pr-0.5 text-sm text-white`} role="status">
          <span className="min-w-0 flex-1 truncate">✓ {describeStep(last)}</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void runUndo(last).finally(() => setBusy(false))
            }}
            className={`${btn} font-semibold underline disabled:opacity-50`}
          >
            ↶ Rückgängig
          </button>
          {/* am Handy nur das Icon: der Text der Änderung braucht den Platz */}
          <button type="button" onClick={toHistory} className={`${btn} justify-center`} aria-label="Verlauf" title="Verlauf: alle Schritte dieser Sitzung">
            <AppIcon icon="verlauf" size={20} />
            <span className="hidden sm:inline">Verlauf</span>
          </button>
          <button type="button" onClick={() => dispatch({ type: 'close' })} className={`${btn} w-10 justify-center px-0 text-lg text-gray-300`} aria-label="Leiste schliessen">
            ✕
          </button>
        </div>
      )}
      {listOpen && (
        <Modal title="Verlauf (diese Sitzung)" icon="verlauf" onClose={() => setListOpen(false)}>
          <SessionUndoList expandId={last?.id} onNavigate={() => setListOpen(false)} />
        </Modal>
      )}
    </>
  )
}

const KIND_COLOR: Record<string, string> = {
  neu: 'bg-green-100 text-green-800',
  geändert: 'bg-blue-100 text-blue-800',
  gelöscht: 'bg-red-100 text-red-800',
  wiederhergestellt: 'bg-green-100 text-green-800',
}

/** So viele Zeilen je Schritt zeigen (Importe können Hunderte haben). */
const MAX_ROWS = 30

/** Was der Schritt bei wem geändert hat (core/undoDetails.ts). */
function StepDetails({ step, onNavigate }: { step: UndoStep; onNavigate?: () => void }) {
  const [rows, setRows] = useState<UndoRowView[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    stepDetails(step).then(
      (r) => alive && setRows(r),
      () => alive && setFailed(true),
    )
    return () => {
      alive = false
    }
  }, [step])
  if (failed) return <p className="text-xs text-gray-600">Details lassen sich nicht anzeigen.</p>
  if (!rows) return <p className="text-xs text-gray-600">Lädt…</p>
  return (
    <div className="space-y-1.5">
      <ul className="space-y-1.5">
        {rows.slice(0, MAX_ROWS).map((r) => (
          <li key={r.key} className="break-words rounded-lg border border-gray-200 bg-gray-50 px-2 py-1.5 text-sm text-gray-900">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-xs font-medium text-gray-700">{r.area}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${KIND_COLOR[r.kindWord] ?? 'bg-gray-100 text-gray-800'}`}>{r.kindWord}</span>
            </div>
            {r.who &&
              (r.link ? (
                <Link to={r.link} onClick={onNavigate} className="inline-flex min-h-10 items-center font-medium text-brand-700 underline">
                  {r.who}
                </Link>
              ) : (
                <div className="font-medium">{r.who}</div>
              ))}
            {r.changes.length > 0 && (
              <ul className="mt-0.5 space-y-0.5 text-xs">
                {r.changes.map((c) => (
                  <li key={c.key}>
                    <span className="text-gray-700">{c.label}:</span> <span className="text-gray-600">{c.from}</span> → <strong>{c.to}</strong>
                  </li>
                ))}
              </ul>
            )}
            {r.fields.length > 0 && (
              <ul className="mt-0.5 space-y-0.5 text-xs">
                {r.fields.map((f) => (
                  <li key={f.key}>
                    <span className="text-gray-700">{f.label}:</span> {f.value}
                  </li>
                ))}
              </ul>
            )}
            {r.moreFields > 0 && <p className="text-xs text-gray-600">und {r.moreFields} weitere Angaben</p>}
            {r.kind === 'update' && r.known && r.changes.length === 0 && <p className="text-xs text-gray-600">keine sichtbare Änderung</p>}
            {!r.known && <p className="text-xs text-gray-600">Einzelne Felder unbekannt.</p>}
          </li>
        ))}
      </ul>
      {rows.length > MAX_ROWS && <p className="text-xs text-gray-600">und {rows.length - MAX_ROWS} weitere Zeilen</p>}
    </div>
  )
}

/** Alle Schritte dieser Sitzung, neueste zuerst — auch auf den Verlaufsseiten. */
export function SessionUndoList({ source, title, expandId, onNavigate }: { source?: string; title?: string; /** gleich aufgeklappt */ expandId?: number; /** Link in den Details angetippt (z.B. Dialog schliessen) */ onNavigate?: () => void }) {
  const steps = useUndoSteps().filter((s) => !source || s.source === source)
  const [busyId, setBusyId] = useState<number | null>(null)
  // Sicherheitsabfrage: erst «Rückgängig», dann «Ja, zurücknehmen»
  const [confirmId, setConfirmId] = useState<number | null>(null)
  // aufgeklappte Schritte (Details: was bei wem)
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set(expandId != null ? [expandId] : []))
  const toggle = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  // mit Titel (Verlaufsseiten) ganz weglassen, solange es nichts gibt
  if (steps.length === 0) return title ? null : <p className="text-sm text-gray-600">In dieser Sitzung noch nichts gespeichert.</p>
  const run = (s: UndoStep, fn: (s: UndoStep) => Promise<void>) => {
    setBusyId(s.id)
    setConfirmId(null)
    void fn(s).finally(() => setBusyId(null))
  }
  return (
    <div className="space-y-2">
      {title && <h2 className="text-sm font-semibold text-gray-700">{title}</h2>}
      <ul className="divide-y rounded-lg border border-gray-200 bg-white">
        {[...steps].reverse().map((s) => (
          <li key={s.id} className={`px-3 py-2 text-sm ${s.undone ? 'text-gray-500' : 'text-gray-900'}`}>
            {/* schmal (Handy): der Rückgängig-Knopf rutscht unter den Text, statt ihn zu quetschen */}
            <div className="flex flex-wrap items-center justify-end gap-x-2">
              <span className="w-11 shrink-0 tabular-nums text-gray-600">{timeOf(s.at)}</span>
              <button
                type="button"
                onClick={() => toggle(s.id)}
                aria-expanded={expanded.has(s.id) || confirmId === s.id}
                className="flex min-h-11 min-w-[12rem] flex-1 items-center gap-1 text-left"
              >
                <span className={`min-w-0 flex-1 break-words ${s.undone ? 'line-through' : ''}`}>{describeStep(s)}</span>
                <span className="shrink-0 text-xs text-brand-700">{expanded.has(s.id) || confirmId === s.id ? '▾ weniger' : '▸ Details'}</span>
              </button>
              {s.undone ? (
                s.redo ? (
                  <button type="button" disabled={busyId != null} onClick={() => run(s, runRedo)} title="Das Zurücknehmen rückgängig machen" className="min-h-11 shrink-0 rounded-lg border border-gray-300 px-3 text-sm disabled:opacity-50">
                    {busyId === s.id ? '…' : '↷ Wiederholen'}
                  </button>
                ) : (
                  <span className="shrink-0 text-xs">zurückgenommen</span>
                )
              ) : (
                confirmId !== s.id && (
                  <button type="button" disabled={busyId != null} onClick={() => setConfirmId(s.id)} className="min-h-11 shrink-0 rounded-lg border border-gray-300 px-3 text-sm disabled:opacity-50">
                    {busyId === s.id ? '…' : '↶ Rückgängig'}
                  </button>
                )
              )}
            </div>
            {confirmId === s.id ? (
              <div className="mt-1.5 space-y-2 rounded-lg bg-amber-50 p-2 text-amber-900" role="alert">
                <p className="text-sm font-medium">Wirklich zurücknehmen? Das wird rückgängig gemacht:</p>
                <StepDetails step={s} onNavigate={onNavigate} />
                <p className="text-xs">Neu Erfasstes wird gelöscht, Geändertes und Gelöschtes kommt im alten Stand zurück.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => run(s, runUndo)} className="min-h-11 rounded-lg bg-amber-700 px-3 text-sm font-semibold text-white">
                    Ja, zurücknehmen
                  </button>
                  <button type="button" onClick={() => setConfirmId(null)} className="min-h-11 rounded-lg border border-amber-700 px-3 text-sm">
                    Abbrechen
                  </button>
                </div>
              </div>
            ) : (
              expanded.has(s.id) && (
                <div className="mt-1.5">
                  <StepDetails step={s} onNavigate={onNavigate} />
                </div>
              )
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-gray-600">Nach dem Neuladen der App ist diese Liste leer. Ein zurückgenommener Schritt lässt sich bis dahin mit «Wiederholen» wieder anwenden. Ältere Änderungen kann ein Admin im Verlauf zurücknehmen.</p>
    </div>
  )
}

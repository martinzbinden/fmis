import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Modal from './Modal'
import { describeRejected } from './outbox'
import { syncModuleNow } from './sync'
import { notifyError, notifySuccess, errorText } from './toast'
import { describeStep, markNotUndone, redoStep, undoStep, useUndoSteps, type UndoStep } from './undo'
import { stepDetails, type UndoRowView } from './undoDetails'

/** Wie lange die Leiste nach dem Speichern sichtbar bleibt (mit Handschuhen
 * im Stall braucht man mehr als ein paar Sekunden). */
const SHOW_MS = 30_000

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

/** Leiste über dem Menü: nach jedem Speichern kurz «Rückgängig», dazu die Liste
 * aller Schritte dieser Sitzung (core/undo.ts). */
export default function UndoBar() {
  const steps = useUndoSteps()
  const latest = [...steps].reverse().find((s) => !s.undone)
  const [visibleFor, setVisibleFor] = useState<string | null>(null)
  // offen: Liste; expand = dieser Schritt gleich aufgeklappt («Details» in der Leiste)
  const [listOpen, setListOpen] = useState<{ expand?: number } | null>(null)
  const [busy, setBusy] = useState(false)
  // neu anzeigen, wenn ein Schritt dazukommt oder wächst
  const latestKey = latest ? `${latest.id}:${latest.changes.length}` : null

  useEffect(() => {
    if (!latestKey) return
    setVisibleFor(latestKey)
    const t = setTimeout(() => setVisibleFor((v) => (v === latestKey ? null : v)), SHOW_MS)
    return () => clearTimeout(t)
  }, [latestKey])

  const open = steps.filter((s) => !s.undone)
  const show = latest && visibleFor === latestKey

  return (
    <>
      {!show && open.length > 0 && (
        // dezent, solange es in dieser Sitzung etwas zurückzunehmen gibt
        <div className="pointer-events-none flex justify-end px-2 pb-1">
          <button
            type="button"
            onClick={() => setListOpen({})}
            className="pointer-events-auto min-h-11 rounded-full border border-gray-400 bg-white/95 px-4 text-sm font-medium text-gray-900 shadow"
            aria-label={`Rückgängig: ${open.length} Schritte in dieser Sitzung`}
          >
            ↶ Rückgängig ({open.length})
          </button>
        </div>
      )}
      {show && (
        <div className="border-t border-gray-700 bg-gray-900 px-3 py-1.5 text-sm text-white" role="status">
          <div className="mx-auto flex max-w-lg items-center gap-2">
            <span className="min-w-0 flex-1 truncate">✓ {describeStep(latest)}</span>
            <button type="button" onClick={() => setListOpen({ expand: latest.id })} className="min-h-11 shrink-0 px-2 text-xs text-gray-200 underline">
              {open.length > 1 ? `alle ${open.length}` : 'Details'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setBusy(true)
                void runUndo(latest).finally(() => setBusy(false))
              }}
              className="min-h-11 shrink-0 rounded-lg bg-white px-3 font-semibold text-gray-900 disabled:opacity-50"
            >
              ↶ Rückgängig
            </button>
          </div>
        </div>
      )}
      {listOpen && (
        <Modal title="Rückgängig (diese Sitzung)" onClose={() => setListOpen(null)}>
          <SessionUndoList expandId={listOpen.expand} onNavigate={() => setListOpen(null)} />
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
      <p className="text-xs text-gray-600">Nach dem Neuladen der App ist diese Liste leer. Ein zurückgenommener Schritt lässt sich bis dahin mit «Wiederholen» wieder anwenden. Ältere Änderungen kann ein Admin im Verlauf (📜) zurücknehmen.</p>
    </div>
  )
}

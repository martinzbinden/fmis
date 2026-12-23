import { useState } from 'react'
import { getCurrentUserEmail } from '@fmis/core/auth'
import { errorText, notifyError } from '@fmis/core/toast'
import {
  checkInShift,
  closeHandover,
  moveHandoverItem,
  pauseHandover,
  resumeHandover,
  setHandoverPart,
  uncheckHandover,
  updateHandoverItem,
  type DayPart,
  type HandoverItem,
  type HandoverTarget,
  type Shift,
  type ShiftCard,
} from '../lib/handover'
import { dmy, kindLabel, partLabel, pauseLabel, saveOrder, swapWithNeighbor, type CardChoice } from '../lib/shiftView'

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })
const field = 'min-h-11 rounded-lg border border-gray-300 bg-white px-2 text-base'
const small = 'min-h-11 min-w-11 rounded-lg border border-gray-300 bg-white px-2 text-sm active:bg-gray-100 disabled:opacity-40'
export const targetsText = (ts: HandoverTarget[]) => ts.map((t) => (t.kind === 'jungtier' ? `prov. ${t.label}` : t.label)).join(', ')

/** Anpassen-Modus (Admin): Ziele für «verschieben nach …» (alle Karten des Standorts) und der Standort der Schicht. */
export interface AdjustCtx {
  moveTargets: CardChoice[]
  locationId: string | null
}

/** Punkte einer Karte der Schicht: abhaken (mit kurzer Bemerkung), zurücknehmen, mit dem Stift Text und Enddatum
 * ändern. Gestrichene Punkte eingeklappt darunter. Mit `adjust`: Reihenfolge, verschieben, Tageszeit, streichen,
 * löschen. */
export default function HandoverList({
  card,
  shift,
  people,
  canWrite,
  isAdmin = false,
  adjust = null,
  emptyText,
}: {
  card: ShiftCard
  shift: Pick<Shift, 'date' | 'part'>
  people?: Map<string, string>
  /** abhaken, erfassen, Text ändern (betrieb:tracking:write) */
  canWrite: boolean
  /** betrieb:dienste:write: darf jeden Punkt beenden */
  isAdmin?: boolean
  adjust?: AdjustCtx | null
  emptyText?: string
}) {
  const [noteFor, setNoteFor] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState<{ id: string; text: string; until: string } | null>(null)
  const [pauseFor, setPauseFor] = useState<{ id: string; withDate: boolean; until: string } | null>(null)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const [showPaused, setShowPaused] = useState(false)
  const who = (email: string | null) => (email ? (people?.get(email.toLowerCase()) ?? email.split('@')[0]) : '')
  const me = (getCurrentUserEmail() ?? '').toLowerCase()
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  if (card.rows.length === 0 && card.paused.length === 0) return emptyText ? <p className="px-1 text-sm text-gray-500">{emptyText}</p> : null

  const visibleIds = card.rows.map((r) => r.item.id)
  // alle Punkte der Karte in ihrer Reihenfolge (auch gestrichene), damit diese ihren Platz behalten
  const full = [...card.rows.map((r) => r.item), ...card.paused].sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at))
  const canItems = !!adjust && canWrite

  const confirmBox = (item: HandoverItem) =>
    confirmDel === item.id && (
      <div className="mt-1 space-y-1 rounded-lg bg-red-50 p-2 text-sm text-red-900">
        <p>Dauerhaft löschen? Der Punkt verschwindet aus allen Schichten, im Verlauf bleibt er sichtbar.</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            className="min-h-11 rounded-lg bg-red-600 px-3 font-semibold text-white"
            onClick={() =>
              void run(async () => {
                await closeHandover(item)
                setConfirmDel(null)
                setEdit(null)
              })
            }
          >
            Löschen
          </button>
          <button type="button" className={small} onClick={() => setConfirmDel(null)}>
            Abbrechen
          </button>
        </div>
      </div>
    )

  const adjustRow = (item: HandoverItem, k: number) => (
    <div className="mt-1 space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={`${small} touch:min-w-12`} disabled={busy || k === 0} onClick={() => void run(() => saveOrder('handover_items', swapWithNeighbor(full, visibleIds, item.id, -1)))} aria-label={`${item.text} nach oben`}>
          ↑
        </button>
        <button type="button" className={`${small} touch:min-w-12`} disabled={busy || k === visibleIds.length - 1} onClick={() => void run(() => saveOrder('handover_items', swapWithNeighbor(full, visibleIds, item.id, 1)))} aria-label={`${item.text} nach unten`}>
          ↓
        </button>
        <select
          className={`${field} max-w-full text-sm`}
          value=""
          disabled={busy}
          aria-label={`${item.text}: verschieben nach`}
          onChange={(e) => {
            const to = adjust!.moveTargets.find((c) => c.key === e.target.value)
            if (to) void run(() => moveHandoverItem(item, { type_id: to.type_id, location_id: to.type_id ? null : adjust!.locationId }))
          }}
        >
          <option value="">verschieben nach …</option>
          {adjust!.moveTargets
            .filter((c) => c.key !== card.key)
            .map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
        </select>
        {!card.timed && (
          <select
            className={`${field} text-sm`}
            value={item.part ?? ''}
            disabled={busy}
            aria-label={`${item.text}: Tageszeit`}
            onChange={(e) => void run(() => setHandoverPart(item, (e.target.value || null) as DayPart | null))}
          >
            <option value="">morgens und abends</option>
            <option value="morgen">nur morgens</option>
            <option value="abend">nur abends</option>
          </select>
        )}
        <button type="button" className={small} disabled={busy} onClick={() => setPauseFor(pauseFor?.id === item.id ? null : { id: item.id, withDate: false, until: shift.date })}>
          streichen
        </button>
        <button type="button" className={`${small} text-red-700 touch:ml-2`} disabled={busy} onClick={() => setConfirmDel(confirmDel === item.id ? null : item.id)}>
          löschen
        </button>
      </div>
      {pauseFor?.id === item.id && (
        <div className="space-y-1 rounded-lg bg-gray-100 p-2 text-sm">
          <div className="text-gray-700">Streichen ab {dmy(shift.date)}:</div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-h-11 items-center gap-1.5">
              <input type="radio" className="h-5 w-5" checked={!pauseFor.withDate} onChange={() => setPauseFor({ ...pauseFor, withDate: false })} />
              bis auf Weiteres
            </label>
            <label className="flex min-h-11 items-center gap-1.5">
              <input type="radio" className="h-5 w-5" checked={pauseFor.withDate} onChange={() => setPauseFor({ ...pauseFor, withDate: true })} />
              bis
            </label>
            {pauseFor.withDate && <input type="date" className={field} value={pauseFor.until} min={shift.date} onChange={(e) => setPauseFor({ ...pauseFor, until: e.target.value })} aria-label="gestrichen bis" />}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || (pauseFor.withDate && !pauseFor.until)}
              className="min-h-11 rounded-lg bg-gray-700 px-3 font-semibold text-white disabled:opacity-40"
              onClick={() =>
                void run(async () => {
                  await pauseHandover(item, shift.date, pauseFor.withDate ? pauseFor.until : null)
                  setPauseFor(null)
                })
              }
            >
              Streichen
            </button>
            <button type="button" className={small} onClick={() => setPauseFor(null)}>
              Abbrechen
            </button>
          </div>
        </div>
      )}
      {confirmBox(item)}
    </div>
  )

  return (
    <div className="space-y-1">
      {card.rows.length > 0 && (
        <ul className="divide-y rounded-lg border border-amber-300 bg-amber-50 text-sm" aria-label="Übergabe">
          {card.rows.map(({ item, check }, k) => (
            <li key={item.id} className="px-2 py-1.5">
              <div className="flex items-start gap-2">
                <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                  <input
                    type="checkbox"
                    className="h-6 w-6"
                    checked={!!check}
                    disabled={!canWrite || busy}
                    onChange={() => {
                      if (check) void run(() => uncheckHandover(check))
                      else {
                        setNoteFor(item.id)
                        setNote('')
                      }
                    }}
                    aria-label={`${item.text} erledigt`}
                  />
                </label>
                <div className="min-w-0 flex-1 break-words py-1">
                  {edit?.id === item.id ? (
                    <div className="space-y-1">
                      <input className={`${field} w-full`} value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} aria-label="Übergabe-Punkt" autoFocus />
                      {item.recurring && (
                        <label className="flex flex-wrap items-center gap-2 text-xs text-gray-700">
                          jede Schicht bis
                          <input type="date" className={field} value={edit.until} min={item.from_date} onChange={(e) => setEdit({ ...edit, until: e.target.value })} aria-label="bis" />
                          <span className="text-gray-500">(leer = dauerhaft)</span>
                        </label>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy || !edit.text.trim()}
                          className="min-h-11 min-w-11 rounded-lg bg-green-700 px-3 font-semibold text-white disabled:opacity-40"
                          aria-label="Änderung speichern"
                          onClick={() =>
                            void run(async () => {
                              await updateHandoverItem(item, { text: edit.text, until_date: item.recurring ? edit.until || null : item.until_date })
                              setEdit(null)
                            })
                          }
                        >
                          ✓
                        </button>
                        <button type="button" className={small} aria-label="Änderung verwerfen" onClick={() => setEdit(null)}>
                          ✕
                        </button>
                        {/* eigene Punkte darf man beenden (z.B. Flasche nicht mehr nötig), der Admin jeden */}
                        {!adjust && (isAdmin || (!!item.created_by && item.created_by.toLowerCase() === me)) && (
                          <button type="button" className={`${small} text-red-700 touch:ml-2`} onClick={() => setConfirmDel(item.id)}>
                            {item.recurring ? 'beenden' : 'verwerfen'}
                          </button>
                        )}
                      </div>
                      {!adjust && confirmBox(item)}
                    </div>
                  ) : (
                    <>
                      <div className={`font-medium ${check ? 'text-gray-500 line-through' : 'text-gray-900'}`}>
                        {item.text}
                        {item.targets.length > 0 && <span className="font-normal text-gray-700"> · {targetsText(item.targets)}</span>}
                      </div>
                      <div className="text-xs text-gray-600">
                        {kindLabel(item)}
                        {item.part && !card.timed ? ` · ${partLabel(item.part)}` : ''}
                        {item.created_by ? ` · von ${who(item.created_by)}` : ''}
                        {check ? ` · ✓ ${who(check.done_by)} ${time(check.done_at)}${check.note ? ` – ${check.note}` : ''}` : ''}
                      </div>
                    </>
                  )}
                  {noteFor === item.id && (
                    <div className="mt-1 flex flex-wrap gap-2">
                      <input className={`${field} min-w-0 flex-1`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Bemerkung (optional), z.B. 150 ml getrunken" aria-label="Bemerkung" autoFocus />
                      <button
                        type="button"
                        disabled={busy}
                        className="min-h-11 rounded-lg bg-green-700 px-3 font-semibold text-white"
                        onClick={() =>
                          void run(async () => {
                            await checkInShift(item, card, shift, note)
                            setNoteFor(null)
                          })
                        }
                      >
                        ✓ Erledigt
                      </button>
                      <button type="button" className={small} onClick={() => setNoteFor(null)}>
                        Abbrechen
                      </button>
                    </div>
                  )}
                  {canItems && edit?.id !== item.id && adjustRow(item, k)}
                </div>
                {canWrite && edit?.id !== item.id && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setConfirmDel(null)
                      setEdit({ id: item.id, text: item.text, until: item.until_date ?? '' })
                    }}
                    className="min-h-11 min-w-11 shrink-0 rounded-lg text-gray-600 active:bg-amber-100"
                    aria-label={`${item.text}: ändern`}
                  >
                    ✎
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {card.paused.length > 0 && (
        <div className="text-sm">
          <button type="button" className="flex min-h-11 items-center gap-1 px-1 text-gray-600" aria-expanded={showPaused} onClick={() => setShowPaused(!showPaused)}>
            {card.paused.length} gestrichen <span aria-hidden>{showPaused ? '▴' : '▾'}</span>
          </button>
          {showPaused && (
            <ul className="divide-y rounded-lg border border-gray-200 bg-gray-50 text-gray-500">
              {card.paused.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-2 px-2 py-1.5">
                  <div className="min-w-0 flex-1 break-words">
                    <div className="line-through">
                      {item.text}
                      {item.targets.length > 0 && <span> · {targetsText(item.targets)}</span>}
                    </div>
                    <div className="text-xs">
                      {pauseLabel(item)} · {kindLabel(item)}
                      {item.part && !card.timed ? ` · ${partLabel(item.part)}` : ''}
                    </div>
                  </div>
                  {canItems && (
                    <button type="button" className={small} disabled={busy} onClick={() => void run(() => resumeHandover(item))}>
                      wieder aufnehmen
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

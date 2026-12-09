import { useState, type ReactNode } from 'react'
import Modal from '@fmis/core/Modal'

/** Gruppe oder Merkliste im Dashboard exportieren, umbenennen oder löschen (Menü ⋮ im Spaltenkopf). Ohne `onRename`/`onDelete`
 * (z.B. «Ohne Gruppe» oder ohne Berechtigung) zeigt der Dialog nur den Export. Löschen fragt immer nach: Die Tiere bleiben
 * erhalten und stehen danach «ohne Gruppe», Stall und Weide der Gruppe enden, der Verlauf bleibt (wie «Gruppe auflösen» im Modul Tiere). */
export default function GroupEditModal({
  name,
  memberCount,
  blockedReason,
  onRename,
  onDelete,
  onClose,
  noun = 'Gruppe',
  deleteInfo,
  extra,
  exportBox,
  title,
}: {
  name: string
  /** «Gruppe» oder «Merkliste» */
  noun?: 'Gruppe' | 'Merkliste'
  /** Text vor dem Löschen (Vorgabe: was mit den Tieren einer Gruppe geschieht) */
  deleteInfo?: ReactNode
  /** weitere Knöpfe zwischen Umbenennen und Löschen (z.B. Archivieren, Merkliste öffnen) */
  extra?: ReactNode
  /** Export der Tiere der Spalte, ganz oben (components/ExportSplitButton.tsx) */
  exportBox?: ReactNode
  /** Titel statt «Gruppe «Name»» (z.B. «Ohne Gruppe») */
  title?: string
  memberCount?: number
  /** z.B. offener Entwurf: dann ist Löschen gesperrt */
  blockedReason?: string | null
  /** fehlt: kein Umbenennen */
  onRename?: (next: string) => Promise<void>
  /** fehlt: kein Löschen */
  onDelete?: () => Promise<void>
  onClose: () => void
}) {
  const [draft, setDraft] = useState(name)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const trimmed = draft.trim()
  const changed = !!onRename && trimmed !== name && trimmed.length > 0

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    try {
      await fn()
      onClose()
    } catch {
      // die Meldung zeigt der Aufrufer; der Dialog bleibt offen
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={confirming ? `${noun} «${name}» löschen?` : (title ?? `${noun} «${name}»`)} onClose={onClose} dirty={changed}>
      {confirming ? (
        <div className="space-y-3 text-sm text-gray-800">
          {deleteInfo ?? <p>
            {(memberCount ?? 0) === 0 ? 'Die Gruppe hat keine Tiere.' : `${memberCount} ${memberCount === 1 ? 'Tier steht' : 'Tiere stehen'} danach «ohne Gruppe».`} Die Tiere selbst bleiben erhalten. Stall und Weide der Gruppe enden heute, die Gruppe verschwindet aus dem Dashboard. Der Verlauf (wer wann wo stand) bleibt.
          </p>}
          <p className="text-gray-600">Mit «Rückgängig» nimmst du es danach wieder zurück.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="min-h-12 flex-1 rounded-lg border-2 border-gray-400 px-3 font-semibold text-gray-800">
              Abbrechen
            </button>
            <button type="button" onClick={() => onDelete && void run(onDelete)} disabled={busy} className="min-h-12 flex-1 rounded-lg bg-red-700 px-3 font-semibold text-white disabled:opacity-50">
              {busy ? 'löscht …' : `${noun} löschen`}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {exportBox && <div className={onRename || onDelete || extra ? 'border-b pb-3' : ''}>{exportBox}</div>}
          {onRename && <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (changed) void run(() => onRename(trimmed))
            }}
          >
            <label className="block text-sm text-gray-700">
              Name
              <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={60} className="mt-1 min-h-11 w-full rounded-lg border-2 border-gray-300 px-3 text-base" />
            </label>
            <button type="submit" disabled={!changed || busy} className="min-h-12 w-full rounded-lg bg-brand-700 px-3 font-semibold text-white disabled:opacity-50">
              Umbenennen
            </button>
          </form>}
          {extra && <div className={`space-y-2 ${onRename ? 'border-t pt-3' : ''}`}>{extra}</div>}
          {onDelete && <div className="border-t pt-3">
            {blockedReason && <p className="mb-2 text-sm text-amber-800">{blockedReason}</p>}
            <button type="button" disabled={!!blockedReason} onClick={() => setConfirming(true)} className="min-h-12 w-full rounded-lg border-2 border-red-700 px-3 font-semibold text-red-700 disabled:opacity-40">
              {noun} löschen …
            </button>
          </div>}
        </div>
      )}
    </Modal>
  )
}

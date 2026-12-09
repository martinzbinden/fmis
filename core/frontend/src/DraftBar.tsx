// Unaufdringliche Leiste über einer Maske mit Entwurf (useDraft.ts): «Entwurf von 14:32 wiederhergestellt · Verwerfen».
// Passt ein gespeicherter Entwurf nicht zur Vorbelegung (anderes Tier), bietet sie ihn zum Öffnen oder Verwerfen an.

import { draftTimeText } from './drafts'
import type { Draft } from './useDraft'

const btn = 'min-h-11 shrink-0 rounded-lg px-2.5 font-semibold underline active:bg-amber-100'

export default function DraftBar<T>({
  draft,
  parkedText,
  className = '',
}: {
  draft: Draft<T>
  /** Beschreibung eines liegengelassenen Entwurfs, z.B. «Entwurf für Aue 12» */
  parkedText?: (data: T) => string
  className?: string
}) {
  const now = Date.now()
  if (draft.parked) {
    const what = parkedText?.(draft.parked.data) ?? 'Anderer Entwurf'
    return (
      <div role="status" className={`flex flex-wrap items-center gap-x-1 rounded-lg border border-amber-300 bg-amber-50 py-0.5 pl-3 pr-1 text-sm text-amber-900 ${className}`}>
        <span className="min-w-0 flex-1 leading-tight">
          {what} von {draftTimeText(draft.parked.at, now)} ist noch offen.
        </span>
        <button type="button" onClick={draft.openParked} className={btn}>
          Öffnen
        </button>
        <button type="button" onClick={draft.discardParked} className={btn}>
          Verwerfen
        </button>
      </div>
    )
  }
  if (draft.restoredAt == null) return null
  return (
    <div role="status" className={`flex items-center gap-x-1 rounded-lg border border-amber-300 bg-amber-50 py-0.5 pl-3 pr-1 text-sm text-amber-900 ${className}`}>
      <span className="min-w-0 flex-1 leading-tight">Entwurf von {draftTimeText(draft.restoredAt, now)} wiederhergestellt</span>
      <button type="button" onClick={draft.discard} className={btn}>
        Verwerfen
      </button>
      <button type="button" onClick={draft.hideBar} title="Hinweis ausblenden (Entwurf bleibt)" aria-label="Hinweis ausblenden" className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-lg leading-none active:bg-amber-100">
        <span aria-hidden>×</span>
      </button>
    </div>
  )
}

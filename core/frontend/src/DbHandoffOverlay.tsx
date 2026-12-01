import { useSyncExternalStore } from 'react'
import { isDbHandedOff, onDbHandedOff } from './dbLock'

/** Einmal in der App einhängen (frontend/src/main.tsx). Hat ein anderer Tab die lokale Datenbank
 * übernommen (dbLock.ts), deckt dies die ganze App ab: hier ist nichts mehr bedienbar, bis neu
 * geladen wird — der Tab arbeitet nie mit seinem alten Speicherstand weiter. */
export default function DbHandoffOverlay() {
  const handedOff = useSyncExternalStore(onDbHandedOff, isDbHandedOff)
  if (!handedOff) return null
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="fmis-handoff-title"
      className="fixed inset-0 z-[3000] flex items-center justify-center bg-gray-900/70 p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-[calc(1rem+env(safe-area-inset-top,0px))]"
    >
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-xl">
        <div className="text-4xl" aria-hidden>
          ⏸️
        </div>
        <h2 id="fmis-handoff-title" className="mt-2 text-lg font-bold text-gray-900">
          fmis ist jetzt in einem anderen Tab offen
        </h2>
        <p className="mt-2 text-sm text-gray-600">Damit nichts überschrieben wird, ist dieser Tab angehalten.</p>
        <button
          type="button"
          autoFocus
          onClick={() => window.location.reload()}
          className="mt-5 min-h-12 w-full rounded-xl bg-brand-600 px-4 py-3 text-base font-semibold text-white shadow active:bg-brand-700"
        >
          Hier weiterarbeiten
        </button>
      </div>
    </div>
  )
}

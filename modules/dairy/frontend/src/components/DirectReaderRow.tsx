import type { ReactNode } from 'react'
import type { ReaderStatus } from '../lib/milkReader'

/** Leser-Zeile der Milchwägung auf dem direkten Weg (Bluetooth, WLAN direkt). Am Handy steht der Stand auf einer eigenen
 * Zeile über den Knöpfen: «Verbindung unterbrochen, …» hat daneben keinen Platz. */
export default function DirectReaderRow({
  status,
  listening,
  serverActive,
  stopFailed,
  busy,
  showDetails,
  onToggleDetails,
  onConnect,
  onDisconnect,
  onStopServer,
  onIgnoreServer,
  fetchButtons,
  details,
}: {
  status: ReaderStatus
  listening: boolean
  /** die Sitzung über das Hofnetz läuft noch */
  serverActive: boolean
  /** sie liess sich nicht trennen (Server nicht erreichbar) */
  stopFailed: boolean
  busy: boolean
  showDetails: boolean
  onToggleDetails: () => void
  onConnect: () => void
  onDisconnect: () => void
  onStopServer: () => void
  onIgnoreServer: () => void
  fetchButtons: ReactNode
  details: ReactNode
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={onToggleDetails} aria-expanded={showDetails} title="Verbindungsdetails ein-/ausblenden" className="flex min-h-11 min-w-0 basis-full items-center gap-1.5 text-left sm:flex-1 sm:basis-0">
          <span aria-hidden className={`h-3 w-3 shrink-0 rounded-full ${status.dot}`} />
          <span className="min-w-0 flex-1 leading-tight">
            <span className={`block text-sm font-semibold ${status.text}`} role="status">
              {status.label}
            </span>
            <span className="flex gap-2 text-xs text-gray-700">
              <span className="min-w-0 truncate">{status.detail}</span>
              <span className="shrink-0 text-brand-700 underline">Details{showDetails ? ' ▴' : ' ▾'}</span>
            </span>
          </span>
        </button>
        {serverActive ? (
          <>
            <button type="button" onClick={onStopServer} disabled={busy} className="min-h-11 flex-1 rounded-lg bg-brand-700 px-3 text-sm font-medium text-white disabled:opacity-50">
              Hofnetz trennen
            </button>
            {stopFailed && (
              <button type="button" onClick={onIgnoreServer} disabled={busy} className="min-h-11 flex-1 rounded-lg border-2 border-amber-600 bg-white px-3 text-sm font-medium text-amber-900 disabled:opacity-50">
                Ohne Hofnetz weiter
              </button>
            )}
          </>
        ) : (
          <>
            {listening ? (
              <button type="button" onClick={onDisconnect} aria-label="Leser trennen" className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg bg-gray-200 px-3 text-sm font-medium text-gray-700 sm:flex-none">
                <span aria-hidden>⏏</span>Trennen
              </button>
            ) : (
              // ohne zweiten Tipp: der Browser zeigt die Geräteauswahl nur direkt im Antippen
              <button type="button" onClick={onConnect} disabled={busy} aria-label="Leser verbinden" className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg bg-brand-700 px-3 text-sm font-medium text-white disabled:opacity-50 sm:flex-none">
                <span aria-hidden>📡</span>Verbinden
              </button>
            )}
            {fetchButtons}
          </>
        )}
      </div>
      {showDetails && <div className="space-y-1 border-t pb-1 pt-2 text-xs">{details}</div>}
    </>
  )
}

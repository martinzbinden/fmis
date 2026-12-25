import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import Modal from './Modal'
import { bluetoothSupported, setReaderWay, WAY_LABEL, type ReaderWay } from './directReader/choice'
import { directReader, useDirectState } from './directReader/connection'
import type { TagReader } from './tagReader'

const DOT = { off: 'bg-gray-400', connecting: 'bg-amber-400 animate-pulse', ready: 'bg-green-500', error: 'bg-red-500' } as const

/** Dialog «Verbindung zum Lesegerät»: Weg wählen (gilt für dieses Handy bzw. diesen PC) und beim direkten Weg gleich
 * verbinden. */
export default function TagReaderWayDialog({ reader, onClose }: { reader: Pick<TagReader, 'way' | 'available'>; onClose: () => void }) {
  const { way } = reader
  const canBluetooth = bluetoothSupported()

  // was der Browser schon kennt, vor dem Antippen von «Verbinden» nachsehen
  useEffect(() => directReader.prepare(), [way])

  const rows: { way: ReaderWay; text: string; blocked?: string }[] = [
    {
      way: 'server',
      text:
        way === 'server' && !reader.available
          ? 'Über den Server. Zurzeit nicht verfügbar: keine Verbindung zum Server oder kein Lesegerät aktiviert.'
          : 'Über den Server, wie bisher. Das Lesegerät ist dabei im WLAN des Hofs.',
    },
    {
      way: 'bluetooth',
      text: 'Direkt zum Lesegerät, auch ohne Netz.',
      blocked: canBluetooth ? undefined : 'Dieser Browser kann kein Bluetooth: Chrome auf Android oder am PC nötig, auf dem iPhone nicht möglich.',
    },
    { way: 'wlan', text: 'Versuch: direkt über WLAN, auch ohne Server. Braucht ein Hilfsprogramm auf diesem Gerät.' },
  ]

  // Portal: der Knopf steht oft in einem Formular oder Dialog. Klicks und Eingaben hier gehören nicht dorthin.
  return createPortal(
    <div onClick={(e) => e.stopPropagation()} onInput={(e) => e.stopPropagation()}>
      <Modal title="Verbindung zum Lesegerät" onClose={onClose} dirty={false}>
        <div className="space-y-3">
          <div role="group" aria-label="Weg zum Lesegerät" className="space-y-2">
            {rows.map((r) => {
              const chosen = way === r.way
              return (
                <button
                  key={r.way}
                  type="button"
                  aria-pressed={chosen}
                  disabled={!!r.blocked && !chosen}
                  onClick={() => !chosen && setReaderWay(r.way)}
                  className={`flex min-h-14 w-full items-center gap-3 rounded-lg border-2 px-3 py-2 text-left ${
                    chosen ? 'border-brand-700 bg-brand-50' : r.blocked ? 'border-gray-200 bg-gray-50' : 'border-gray-300 bg-white active:bg-gray-100'
                  }`}
                >
                  <span aria-hidden className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 ${chosen ? 'border-brand-700' : 'border-gray-400'}`}>
                    {chosen && <span className="h-3 w-3 rounded-full bg-brand-700" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block font-semibold ${r.blocked ? 'text-gray-600' : 'text-gray-900'}`}>{WAY_LABEL[r.way]}</span>
                    <span className={`block text-sm ${r.blocked ? 'text-amber-900' : 'text-gray-700'}`}>{r.blocked ?? r.text}</span>
                  </span>
                </button>
              )
            })}
          </div>

          {way === 'bluetooth' && canBluetooth && (
            <>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-800">
                <li>Am Lesegerät Bluetooth einschalten: Modus «Slave», Profil «SPP».</li>
                <li>Einmal in den Bluetooth-Einstellungen des Handys mit dem Lesegerät koppeln.</li>
                <li>Hier «Verbinden» antippen und das Lesegerät wählen.</li>
              </ol>
              <p className="text-sm text-gray-700">Die WLAN-Verbindung des Handys bleibt dabei bestehen.</p>
            </>
          )}
          {way === 'wlan' && (
            <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-800">
              <li>Handy und Lesegerät ins gleiche WLAN bringen (auch der Hotspot des Handys geht).</li>
              <li>Das Hilfsprogramm auf diesem Gerät starten.</li>
              <li>Hier «Verbinden» antippen.</li>
            </ol>
          )}
          {way !== 'server' && <DirectStatus canChooseDevice={way === 'bluetooth' && canBluetooth} />}

          <button type="button" onClick={onClose} className="min-h-12 w-full rounded-lg border border-gray-300 px-4 font-semibold text-gray-800">
            Schliessen
          </button>
        </div>
      </Modal>
    </div>,
    document.body,
  )
}

/** Stand der direkten Verbindung mit «Verbinden» bzw. «Trennen». */
function DirectStatus({ canChooseDevice }: { canChooseDevice: boolean }) {
  const { phase, message } = useDirectState()
  // Fehler stehen im Zustand
  const connect = (choose: boolean) => void directReader.connect({ choose }).catch(() => undefined)
  const active = phase === 'connecting' || phase === 'ready'
  return (
    <div className="space-y-2 rounded-lg border border-gray-300 p-3">
      <div className="flex items-start gap-2 text-sm" role="status" aria-live="polite">
        <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[phase]}`} aria-hidden />
        <span className={`min-w-0 flex-1 break-words font-medium ${phase === 'error' ? 'text-red-700' : 'text-gray-900'}`}>
          {phase === 'ready' ? 'Verbunden. Zum Lesen in der Maske «Leser» einschalten.' : (message ?? 'Nicht verbunden')}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {active ? (
          <button type="button" onClick={() => void directReader.disconnect()} className="min-h-12 flex-1 rounded-lg border-2 border-gray-400 bg-white px-4 font-semibold text-gray-800">
            {phase === 'ready' ? 'Trennen' : 'Abbrechen'}
          </button>
        ) : (
          <button type="button" onClick={() => connect(false)} className="min-h-12 flex-1 rounded-lg bg-brand-700 px-4 font-semibold text-white">
            {phase === 'error' ? 'Nochmal verbinden' : 'Verbinden'}
          </button>
        )}
        {canChooseDevice && phase !== 'connecting' && (
          <button type="button" onClick={() => connect(true)} className="min-h-12 flex-1 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-4 text-gray-800">
            Anderes Gerät
          </button>
        )}
      </div>
      {phase === 'ready' && <p className="text-xs text-gray-600">Das Lesegerät lässt nur eine Verbindung zu. 5 Minuten nach der letzten Maske mit Leser wird sie von selbst getrennt.</p>}
    </div>
  )
}

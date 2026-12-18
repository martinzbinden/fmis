import { useState } from 'react'
import DeviceCode from './DeviceCode'
import SettingsEditor from './SettingsEditor'
import { clearSharedDevice, countPendingSoon, getPendingAtLock, setSharedDevice, useSharedDevice } from './deviceSession'

/** Ungesendetes: das beim Sperren Gemerkte (das Zählen dort läuft vielleicht noch) oder jetzt gezählt */
const countPending = async () => Math.max(await countPendingSoon(), getPendingAtLock())

/**
 * Bildschirm eines gemeinsamen Geräts, solange es nicht freigegeben ist: QR-Code, Code zum Eintippen, Anleitung.
 * Liegt undurchsichtig über allem (ausser DbHandoffOverlay). `onApproved(samePerson)`: das Token ist gespeichert.
 * `onCancel`: Variante «Neu freigeben» ohne Sperre (✕). `onPersonal`: «mein persönliches Gerät».
 * Code, Abfrage und QR-Bild: DeviceCode.
 */
export default function DeviceGate({ onApproved, onCancel, onPersonal }: { onApproved: (samePerson: boolean) => void; onCancel?: () => void; onPersonal: () => void }) {
  const shared = useSharedDevice()
  const [pending, setPending] = useState(getPendingAtLock)

  return (
    <div className="fixed inset-0 z-[2900] overflow-y-auto bg-white pb-[env(safe-area-inset-bottom,0px)] pt-[env(safe-area-inset-top,0px)]">
      {onCancel && (
        <button type="button" onClick={onCancel} aria-label="Abbrechen" title="Abbrechen" className="absolute right-2 top-2 z-10 grid h-12 w-12 place-items-center rounded-full text-2xl text-gray-700 active:bg-gray-100">
          ✕
        </button>
      )}
      <div className="mx-auto flex min-h-full w-full max-w-xl flex-col items-center justify-center gap-4 p-5 text-center">
        <h1 className="text-2xl font-bold text-brand-800">{onCancel ? 'Neu freigeben' : 'Gerät freigeben'}</h1>

        {shared ? (
          <DeviceCode device={shared} onApproved={(same) => onApproved(same)} countPending={countPending} onPending={setPending} />
        ) : (
          <p className="py-16 text-gray-600">Code wird geholt…</p>
        )}

        <p className="text-gray-700">
          Auf dem Handy in FMIS: <strong>Profil → Gerät freigeben</strong> → scannen.
        </p>
        {pending > 0 && (
          <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
            {pending} {pending === 1 ? 'Eingabe ist' : 'Eingaben sind'} auf diesem Gerät noch nicht gesendet. {pending === 1 ? 'Sie bleibt' : 'Sie bleiben'} erhalten und {pending === 1 ? 'geht' : 'gehen'} nach der Freigabe raus.
          </p>
        )}

        {shared && (
          <SettingsEditor value={shared.name} onSave={(n) => setSharedDevice(n)} label="Gerätename" className="w-full max-w-sm text-left" title={<span>Gerät: <strong className="text-gray-900">{shared.name}</strong></span>}>
            {({ value, set, editing }) =>
              editing ? (
                <input
                  value={value}
                  onChange={(e) => set(e.target.value)}
                  maxLength={40}
                  aria-label="Gerätename"
                  className="mt-2 min-h-11 w-full rounded-lg border border-gray-300 px-3 text-base"
                />
              ) : null
            }
          </SettingsEditor>
        )}

        {!onCancel && (
          <button
            type="button"
            onClick={() => {
              clearSharedDevice()
              onPersonal()
            }}
            className="min-h-11 px-3 text-xs text-gray-600 underline"
          >
            Dies ist mein persönliches Gerät – anders anmelden
          </button>
        )}
      </div>
    </div>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import SettingsEditor from './SettingsEditor'
import {
  acceptDeviceToken,
  approvalUrl,
  clearSharedDevice,
  countPendingSoon,
  deviceErrorText,
  formatCode,
  getPendingAtLock,
  pollDevice,
  setSharedDevice,
  startDevice,
  useSharedDevice,
  type StartedCode,
} from './deviceSession'

// Vor Ablauf des Codes (Server: 180 s) einen neuen holen; den alten weiter abfragen, bis er abläuft
const RENEW_BEFORE_MS = 20_000
const POLL_MS = 2000
/** Ohne Berührung so lange, dann hört das Gerät auf zu fragen */
const IDLE_STOP_MS = 10 * 60_000

type Session = StartedCode & { until: number }

/**
 * Bildschirm eines gemeinsamen Geräts, solange es nicht freigegeben ist: QR-Code, Code zum Eintippen, Anleitung.
 * Liegt undurchsichtig über allem (ausser DbHandoffOverlay). `onApproved(samePerson)`: das Token ist gespeichert.
 * `onCancel`: Variante «Neu freigeben» ohne Sperre (✕). `onPersonal`: «mein persönliches Gerät».
 */
export default function DeviceGate({ onApproved, onCancel, onPersonal }: { onApproved: (samePerson: boolean) => void; onCancel?: () => void; onPersonal: () => void }) {
  const shared = useSharedDevice()
  const [sessions, setSessions] = useState<Session[]>([])
  const [qr, setQr] = useState<string | null>(null)
  const [phase, setPhase] = useState<'loading' | 'show' | 'idle' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(getPendingAtLock)
  // Das Geheimnis steht nur hier im Speicher: nie in Anzeige, Adresse, Protokoll oder localStorage
  const live = useRef<Session[]>([])
  const alive = useRef(true)
  const lastTouch = useRef(Date.now())
  const starting = useRef(false)
  const approved = useRef(false)
  const onApprovedRef = useRef(onApproved)
  onApprovedRef.current = onApproved

  const setLive = (next: Session[]) => {
    live.current = next
    setSessions(next)
  }

  const fetchCode = useCallback(async () => {
    if (starting.current || !shared) return
    starting.current = true
    try {
      // Ungesendetes: das beim Sperren Gemerkte (das Zählen dort läuft vielleicht noch) oder jetzt gezählt
      const rows = Math.max(await countPendingSoon(), getPendingAtLock())
      if (!alive.current) return
      setPending(rows)
      const s = await startDevice(shared.id, shared.name, rows)
      if (!alive.current) return
      const session: Session = { ...s, until: Date.now() + s.expires_in * 1000 }
      setLive([...live.current.filter((x) => x.until > Date.now()), session])
      setPhase('show')
      setError(null)
    } catch (e) {
      if (!alive.current) return
      setLive([])
      setError(deviceErrorText(e))
      setPhase('error')
    } finally {
      starting.current = false
    }
  }, [shared])

  // Beim Öffnen und nach Umbenennen: frischer Code
  const sharedKey = shared ? `${shared.id}|${shared.name}` : ''
  useEffect(() => {
    alive.current = true
    lastTouch.current = Date.now()
    setLive([])
    setPhase('loading')
    void fetchCode()
    return () => {
      alive.current = false
    }
    // fetchCode hängt nur an shared
  }, [sharedKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // Berührung = Anwesenheit; nach 10 Minuten ohne aufhören
  useEffect(() => {
    const seen = () => (lastTouch.current = Date.now())
    window.addEventListener('pointerdown', seen, true)
    window.addEventListener('keydown', seen, true)
    return () => {
      window.removeEventListener('pointerdown', seen, true)
      window.removeEventListener('keydown', seen, true)
    }
  }, [])

  // Abfragen alle 2 s, nur bei sichtbarer Seite; neuen Code vor Ablauf
  useEffect(() => {
    if (phase !== 'show') return
    let busy = false
    const tick = async () => {
      if (busy || document.visibilityState !== 'visible' || approved.current) return
      const now = Date.now()
      if (now - lastTouch.current > IDLE_STOP_MS) {
        setLive([])
        setPhase('idle')
        return
      }
      const open = live.current.filter((s) => s.until > now)
      if (open.length !== live.current.length) setLive(open)
      const newest = open[open.length - 1]
      if (!newest || newest.until - now < RENEW_BEFORE_MS) void fetchCode()
      busy = true
      try {
        for (const s of open) {
          const r = await pollDevice(s.id, s.secret).catch(() => null)
          if (r?.status === 'approved' && r.access_token && !approved.current) {
            approved.current = true
            try {
              const { samePerson } = await acceptDeviceToken(r.access_token)
              onApprovedRef.current(samePerson)
            } catch (e) {
              approved.current = false
              setLive([])
              setError(deviceErrorText(e))
              setPhase('error')
            }
            return
          }
        }
      } finally {
        busy = false
      }
    }
    const timer = setInterval(() => void tick(), POLL_MS)
    const onVisible = () => document.visibilityState === 'visible' && void tick()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [phase, fetchCode])

  // QR-Bild zum neuesten Code (Bibliothek erst bei Bedarf laden)
  const newest = sessions[sessions.length - 1]
  const newestCode = newest?.code
  useEffect(() => {
    if (!newestCode) {
      setQr(null)
      return
    }
    let active = true
    void import('qr').then(({ default: encodeQR }) => {
      if (active) setQr(encodeQR(approvalUrl(window.location.origin, newestCode), 'svg', { ecc: 'medium', border: 2 }))
    })
    return () => {
      active = false
    }
  }, [newestCode])

  const again = () => {
    lastTouch.current = Date.now()
    setLive([])
    setPhase('loading')
    void fetchCode()
  }

  return (
    <div className="fixed inset-0 z-[2900] overflow-y-auto bg-white pb-[env(safe-area-inset-bottom,0px)] pt-[env(safe-area-inset-top,0px)]">
      {onCancel && (
        <button type="button" onClick={onCancel} aria-label="Abbrechen" title="Abbrechen" className="absolute right-2 top-2 z-10 grid h-12 w-12 place-items-center rounded-full text-2xl text-gray-700 active:bg-gray-100">
          ✕
        </button>
      )}
      <div className="mx-auto flex min-h-full w-full max-w-xl flex-col items-center justify-center gap-4 p-5 text-center">
        <h1 className="text-2xl font-bold text-brand-800">{onCancel ? 'Neu freigeben' : 'Gerät freigeben'}</h1>

        {phase === 'show' && newest && (
          <>
            {/* schwarz auf weiss mit Rand: Kameras lesen es auch von weitem und bei schrägem Licht */}
            <div
              role="img"
              aria-label={`QR-Code, Code ${formatCode(newest.code)}`}
              className="aspect-square w-full max-w-[min(26rem,70vh)] rounded-2xl border-4 border-gray-900 bg-white p-1 [&>svg]:h-full [&>svg]:w-full"
              style={{ imageRendering: 'pixelated' }}
              // von der eigenen QR-Bibliothek erzeugt, enthält nur Pfade
              dangerouslySetInnerHTML={qr ? { __html: qr } : undefined}
            />
            <p className="font-mono text-4xl font-bold tracking-widest text-gray-900">{formatCode(newest.code)}</p>
          </>
        )}
        {phase === 'loading' && <p className="py-16 text-gray-600">Code wird geholt…</p>}
        {phase === 'idle' && (
          <div className="space-y-3 py-8">
            <p className="text-gray-700">Der Code wird nicht mehr erneuert, weil das Gerät länger nicht berührt wurde.</p>
            <button type="button" onClick={again} className="min-h-12 rounded-lg bg-brand-700 px-6 font-semibold text-white active:bg-brand-800">
              Code anzeigen
            </button>
          </div>
        )}
        {phase === 'error' && (
          <div className="space-y-3 py-8">
            <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
              {error}
            </p>
            <button type="button" onClick={again} className="min-h-12 rounded-lg bg-brand-700 px-6 font-semibold text-white active:bg-brand-800">
              Nochmals
            </button>
          </div>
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

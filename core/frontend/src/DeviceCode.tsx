import { useCallback, useEffect, useRef, useState } from 'react'
import { acceptDeviceToken, approvalUrl, deviceErrorText, formatCode, pollDevice, startDevice, type SharedDevice, type StartedCode } from './deviceSession'

// Vor Ablauf des Codes (Server: 180 s) einen neuen holen; den alten weiter abfragen, bis er abläuft
const RENEW_BEFORE_MS = 20_000
const POLL_MS = 2000
/** Ohne Berührung so lange, dann hört das Gerät auf zu fragen */
const IDLE_STOP_MS = 10 * 60_000

type Session = StartedCode & { until: number }

/**
 * QR-Code und Code zum Freigeben eines Geräts, mit Abfrage beim Server. Holt beim Öffnen und nach Umbenennen einen
 * frischen Code, fragt alle 2 s nach (nur bei sichtbarer Seite), erneuert vor Ablauf und hört nach 10 Minuten ohne
 * Berührung auf. `onApproved(samePerson, device)`: das Token ist gespeichert; `device` ist das Gerät, dessen Kennung an
 * den Server ging. `countPending`: ungesendete Eingaben zählen und mitschicken (gemeinsames Gerät), `onPending` meldet
 * die Zahl. Liegt im Fluss der Seite (kein Vollbild); DeviceGate und die Anmeldeseite betten sie ein.
 */
export default function DeviceCode({
  device,
  onApproved,
  countPending,
  onPending,
  size = 'gross',
}: {
  device: SharedDevice
  onApproved: (samePerson: boolean, device: SharedDevice) => void
  countPending?: () => Promise<number>
  onPending?: (rows: number) => void
  size?: 'gross' | 'klein'
}) {
  const [sessions, setSessions] = useState<Session[]>([])
  const [qr, setQr] = useState<string | null>(null)
  const [phase, setPhase] = useState<'loading' | 'show' | 'idle' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  // Das Geheimnis steht nur hier im Speicher: nie in Anzeige, Adresse, Protokoll oder localStorage
  const live = useRef<Session[]>([])
  const alive = useRef(true)
  const lastTouch = useRef(Date.now())
  const starting = useRef(false)
  const approved = useRef(false)
  const onApprovedRef = useRef(onApproved)
  onApprovedRef.current = onApproved
  const countRef = useRef(countPending)
  countRef.current = countPending
  const onPendingRef = useRef(onPending)
  onPendingRef.current = onPending
  // das Gerät, mit dem der neueste Code geholt wurde
  const deviceRef = useRef(device)

  const setLive = (next: Session[]) => {
    live.current = next
    setSessions(next)
  }

  const fetchCode = useCallback(async () => {
    if (starting.current) return
    starting.current = true
    try {
      const rows = countRef.current ? await countRef.current() : 0
      if (!alive.current) return
      onPendingRef.current?.(rows)
      deviceRef.current = device
      const s = await startDevice(device.id, device.name, rows)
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
  }, [device])

  // Beim Öffnen und nach Umbenennen: frischer Code
  const deviceKey = `${device.id}|${device.name}`
  useEffect(() => {
    alive.current = true
    lastTouch.current = Date.now()
    setLive([])
    setPhase('loading')
    void fetchCode()
    return () => {
      alive.current = false
    }
    // fetchCode hängt nur am Gerät
  }, [deviceKey]) // eslint-disable-line react-hooks/exhaustive-deps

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
              onApprovedRef.current(samePerson, deviceRef.current)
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

  const gross = size === 'gross'
  return (
    <div className="flex w-full flex-col items-center gap-4">
      {phase === 'show' && newest && (
        <>
          {/* schwarz auf weiss mit Rand: Kameras lesen es auch von weitem und bei schrägem Licht */}
          <div
            role="img"
            aria-label={`QR-Code, Code ${formatCode(newest.code)}`}
            className={`aspect-square w-full rounded-2xl border-4 border-gray-900 bg-white p-1 [&>svg]:h-full [&>svg]:w-full ${gross ? 'max-w-[min(26rem,70vh)]' : 'max-w-[17rem]'}`}
            style={{ imageRendering: 'pixelated' }}
            // von der eigenen QR-Bibliothek erzeugt, enthält nur Pfade
            dangerouslySetInnerHTML={qr ? { __html: qr } : undefined}
          />
          <p className={`font-mono font-bold tracking-widest text-gray-900 ${gross ? 'text-4xl' : 'text-3xl'}`}>{formatCode(newest.code)}</p>
        </>
      )}
      {phase === 'loading' && <p className={`${gross ? 'py-16' : 'py-12'} text-gray-600`}>Code wird geholt…</p>}
      {phase === 'idle' && (
        <div className={`space-y-3 ${gross ? 'py-8' : 'py-4'}`}>
          <p className="text-gray-700">Der Code wird nicht mehr erneuert, weil das Gerät länger nicht berührt wurde.</p>
          <button type="button" onClick={again} className="min-h-12 rounded-lg bg-brand-700 px-6 font-semibold text-white active:bg-brand-800">
            Code anzeigen
          </button>
        </div>
      )}
      {phase === 'error' && (
        <div className={`space-y-3 ${gross ? 'py-8' : 'py-4'}`}>
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
            {error}
          </p>
          <button type="button" onClick={again} className="min-h-12 rounded-lg bg-brand-700 px-6 font-semibold text-white active:bg-brand-800">
            Nochmals
          </button>
        </div>
      )}
    </div>
  )
}

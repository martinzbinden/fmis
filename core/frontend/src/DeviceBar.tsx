import { useEffect, useState } from 'react'
import { getToken } from './auth'
import { clockText, hardLimit, isDeviceToken, isReadonlyLevel, openReapproval, startDeviceWatch, useDeviceState } from './deviceSession'

// Schmale Leiste unter der Kopfzeile eines freigegebenen Geräts (wie SessionRenewalBar): nur lesend «Nur lesen bis …»,
// sonst ab 30 Minuten vor der festen Grenze (16 h nach dem Scan) «Freigabe endet um …». Beides mit «Neu freigeben».
const WARN_MS = 30 * 60_000

/** `sidebar`: ab PC-Breite liegt links das fixierte Seitenmenü der Modulseiten (Layout.tsx). */
export default function DeviceBar({ sidebar = false }: { sidebar?: boolean }) {
  const s = useDeviceState()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  if (!s || !isDeviceToken(getToken())) return null

  const readonly = isReadonlyLevel(s.level, s.readonly)
  const limit = hardLimit(Date.parse(s.approved_at), s.level, s.readonly)
  let text: string | null = null
  if (readonly) text = `Nur lesen bis ${clockText(Math.min(s.local_until, limit), now)}.`
  else if (limit - now <= WARN_MS) text = `Freigabe endet um ${clockText(limit, now)}.`
  if (!text) return null

  return (
    <div data-device-bar role="status" className={`flex items-center gap-1 border-b border-amber-300 bg-amber-50 py-0.5 pl-3 pr-1 text-sm text-amber-900 ${sidebar ? 'lg:pl-56' : ''}`}>
      <span className="min-w-0 flex-1 leading-tight">{text}</span>
      <button type="button" onClick={openReapproval} className="min-h-11 shrink-0 rounded-lg px-3 font-semibold text-amber-900 underline active:bg-amber-100">
        Neu freigeben
      </button>
    </div>
  )
}

/** Einmal in der App (frontend App.tsx AppShell): meldet Bedienung und prüft den Ablauf der Freigabe. */
export function DeviceWatcher() {
  useEffect(() => startDeviceWatch(), [])
  return null
}

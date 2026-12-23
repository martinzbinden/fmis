import { useCallback, useEffect, useState } from 'react'
import { PORTAL_ENTRY_PATH, getCurrentUserEmail, getToken, renewSession, sessionRenewal } from './auth'

// Schmale Leiste unter der Kopfzeile: «Anmeldung läuft in N Tagen ab» ab renew_at
// des Tokens (auth.ts sessionRenewal). ✕ blendet sie für den Rest des Tages aus.
const DISMISS_KEY = 'fmis_renew_dismissed'

function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function dismissedToday(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === today()
  } catch {
    return false
  }
}

function dueText(daysLeft: number | null): string {
  if (daysLeft === 0) return 'Anmeldung läuft heute ab.'
  if (daysLeft === 1) return 'Anmeldung läuft morgen ab.'
  return `Anmeldung läuft in ${daysLeft ?? '?'} Tagen ab.`
}

/** `sidebar`: ab PC-Breite liegt links das fixierte Seitenmenü der Modulseiten (Layout.tsx), der Text rückt daneben. */
export default function SessionRenewalBar({ sidebar = false }: { sidebar?: boolean }) {
  const read = useCallback(() => sessionRenewal(getToken()), [])
  const [state, setState] = useState(read)
  const [hidden, setHidden] = useState(dismissedToday)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [mailSent, setMailSent] = useState(false)

  // Die Hintergrundprüfung (App.tsx recheckSso) erneuert Portal-Tokens ohnehin
  useEffect(() => {
    const update = () => setState(read())
    window.addEventListener('fmis:auth-refreshed', update)
    return () => window.removeEventListener('fmis:auth-refreshed', update)
  }, [read])

  if (!state.due || hidden) return null

  const renew = async () => {
    setBusy(true)
    const result = await renewSession()
    setBusy(false)
    if (result === 'renewed') {
      setMessage(null)
      setState(read())
    } else if (result === 'portal') {
      window.location.assign(PORTAL_ENTRY_PATH)
    } else if (result === 'mail') {
      setMailSent(true)
      setMessage(`Link an ${getCurrentUserEmail() ?? 'deine Adresse'} geschickt. Auf diesem Gerät öffnen.`)
    } else {
      setMessage('Erneuern hat nicht geklappt (Netz?). Später nochmals versuchen.')
    }
  }

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, today())
    } catch {
      // dann eben nur bis zum nächsten Laden
    }
    setHidden(true)
  }

  return (
    <div data-renewal-bar role="status" className={`flex items-center gap-1 border-b border-amber-300 bg-amber-50 py-0.5 pl-3 pr-1 text-sm text-amber-900 ${sidebar ? 'lg:pl-56' : ''}`}>
      <span className="min-w-0 flex-1 leading-tight">{message ?? dueText(state.daysLeft)}</span>
      {!mailSent && (
        <button
          type="button"
          onClick={() => void renew()}
          disabled={busy}
          className="min-h-10 shrink-0 rounded-lg px-3 font-semibold text-amber-900 touch:min-h-12 underline active:bg-amber-100 disabled:opacity-50"
        >
          {busy ? 'Erneuern…' : 'Erneuern'}
        </button>
      )}
      <button
        type="button"
        onClick={dismiss}
        aria-label="Heute nicht mehr zeigen"
        title="Heute nicht mehr zeigen"
        className="grid min-h-10 min-w-10 touch:min-h-12 touch:min-w-12 shrink-0 place-items-center rounded-full text-amber-900 active:bg-amber-100"
      >
        ✕
      </button>
    </div>
  )
}

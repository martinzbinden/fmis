import { useEffect, useRef, useState, type ReactNode } from 'react'
import { PORTAL_ENTRY_PATH, fetchAuthConfig, getToken, portalFresh, renewSession, type AuthConfig } from './auth'

/** Pfad (mit Suchteil), zu dem die App nach der Rückkehr vom Portal springt (frontend/src/App.tsx). */
export const AFTER_PORTAL_KEY = 'fmis_after_portal'

type Gate = 'checking' | 'open' | 'portal'

/**
 * Zeigt die Kinder nur mit frischer Portal-Prüfung (auth.ts portalFresh). Die
 * Verwaltung verlangt sie; der Server antwortet dort sonst mit 403. Zuerst
 * wird still erneuert (renewSession, Portal-Sitzung im Hintergrund), erst
 * wenn das nicht trägt, kommt die Karte mit dem Weg ins Portal.
 */
export default function PortalGate({ children }: { children: ReactNode }) {
  const [gate, setGate] = useState<Gate>('checking')
  const config = useRef<AuthConfig | null>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      let cfg: AuthConfig
      try {
        cfg = await fetchAuthConfig()
      } catch {
        // kein Netz: die Verwaltung braucht ohnehin Netz und meldet ihre Fehler selbst
        if (alive) setGate('open')
        return
      }
      config.current = cfg
      if (portalFresh(getToken(), cfg)) {
        if (alive) setGate('open')
        return
      }
      // still erneuern; ohne Portal-Sitzung kommt 'portal' zurück — hier NICHT navigieren, erst auf Knopfdruck
      await renewSession()
      if (alive) setGate(portalFresh(getToken(), cfg) ? 'open' : 'portal')
    })()
    return () => {
      alive = false
    }
  }, [])

  // erneuertes Token (Hintergrundprüfung App.tsx, Leiste «Anmeldung erneuern»): nur neu rechnen, nicht erneut tauschen
  useEffect(() => {
    const update = () => {
      if (config.current) setGate(portalFresh(getToken(), config.current) ? 'open' : 'portal')
    }
    window.addEventListener('fmis:auth-refreshed', update)
    return () => window.removeEventListener('fmis:auth-refreshed', update)
  }, [])

  if (gate === 'open') return <>{children}</>
  if (gate === 'checking') {
    return <p className="p-6 text-center text-sm text-gray-500">Portal-Anmeldung wird geprüft …</p>
  }

  const goToPortal = () => {
    try {
      sessionStorage.setItem(AFTER_PORTAL_KEY, window.location.pathname + window.location.search)
    } catch {
      // dann landet man nach dem Portal eben auf der Übersicht
    }
    window.location.assign(PORTAL_ENTRY_PATH)
  }

  return (
    <div className="p-4">
      <div role="alert" className="mx-auto max-w-lg rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">Bestätigung im Portal nötig</p>
        <p className="mt-1">
          Die Verwaltung verlangt eine Anmeldung im Portal innerhalb der letzten {config.current?.ssoMaxAgeHours ?? 24} Stunden. Alles
          andere läuft ohne weiter.
        </p>
        <button
          type="button"
          onClick={goToPortal}
          className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 font-semibold text-white active:bg-brand-800"
        >
          Im Portal bestätigen
        </button>
      </div>
    </div>
  )
}

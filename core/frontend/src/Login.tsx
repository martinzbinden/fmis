import { useEffect, useRef, useState } from 'react'
import {
  PORTAL_ENTRY_PATH,
  fetchAuthConfig,
  passwordLogin,
  requestMagicLink,
  ssoLogin,
} from './auth'
import { errorText } from './toast'
import { Link } from 'react-router-dom'
import { AFTER_PORTAL_KEY } from './PortalGate'

// Der Sprung ins Portal darf sich nicht wiederholen: käme man von dort ohne
// brauchbare Anmeldung zurück, liefe die Seite sonst im Kreis. Einmal pro
// Browser-Sitzung genügt, danach steht das E-Mail-Formular bereit.
const PORTAL_TRIED_KEY = 'fmis_portal_tried'

function portalAlreadyTried(): boolean {
  try {
    return sessionStorage.getItem(PORTAL_TRIED_KEY) === '1'
  } catch {
    // Ohne sessionStorage (privates Fenster, gesperrte Website-Daten) lieber
    // gar nicht springen als in einer Schleife landen.
    return true
  }
}

function rememberPortalAttempt(): void {
  try {
    sessionStorage.setItem(PORTAL_TRIED_KEY, '1')
  } catch {
    /* siehe oben */
  }
}

function forgetPortalAttempt(): void {
  try {
    sessionStorage.removeItem(PORTAL_TRIED_KEY)
  } catch {
    /* siehe oben */
  }
}

export default function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [mode, setMode] = useState<'email' | 'password'>('email')
  // Der Testpasswort-Weg existiert nur, wo TEST_LOGIN_PASSWORD gesetzt ist.
  // Bis das Backend geantwortet hat (und wenn es nicht erreichbar ist) bleibt
  // der Umschalter aus: in Produktion soll er nie aufblitzen.
  const [passwordLoginEnabled, setPasswordLoginEnabled] = useState(false)
  // Solange offen ist, ob eine Portal-Anmeldung übernommen werden kann, zeigen
  // wir das Formular noch nicht — sonst blitzt es auf und verschwindet wieder.
  const [ssoPending, setSsoPending] = useState(true)
  const [ssoError, setSsoError] = useState<string | null>(null)
  // Gerätefreigabe per QR-Code gibt es nur, wo der Server sie anbietet
  const [deviceLogin, setDeviceLogin] = useState(false)

  // Über eine Ref, damit der Effekt einmal läuft: App reicht onLoggedIn als
  // frische Arrow-Funktion herein, als Abhängigkeit gäbe das bei jedem
  // Rendern einen neuen Anmeldeversuch.
  const onLoggedInRef = useRef(onLoggedIn)
  onLoggedInRef.current = onLoggedIn

  useEffect(() => {
    let active = true
    void (async () => {
      let config
      try {
        config = await fetchAuthConfig()
      } catch {
        // Backend nicht erreichbar: normales Formular zeigen, keine Meldung.
        if (active) setSsoPending(false)
        return
      }
      if (!active) return
      setPasswordLoginEnabled(config.passwordLogin)
      setDeviceLogin(config.deviceLogin)

      if (config.sso) {
        try {
          if (await ssoLogin()) {
            forgetPortalAttempt()
            onLoggedInRef.current()
            return
          }
          // Keine Portal-Sitzung. Die installierte PWA kommt gar nicht erst
          // dorthin — ihre Hülle liegt im Service-Worker-Cache, die Navigation
          // geht nie ins Netz. Also einmal aktiv hinschicken.
          if (!portalAlreadyTried()) {
            rememberPortalAttempt()
            // vom Scan einer Gerätefreigabe: nach dem Portal wieder dorthin (App.tsx AppShell)
            if (window.location.pathname === '/freigabe') {
              try {
                sessionStorage.setItem(AFTER_PORTAL_KEY, `/freigabe${window.location.hash}`)
              } catch {
                // dann landet man auf der Übersicht
              }
            }
            window.location.assign(PORTAL_ENTRY_PATH)
            return // Seite navigiert weg, Formular bleibt verborgen
          }
        } catch (err) {
          // Portal-Anmeldung vorhanden, aber abgelehnt — etwa weil das Konto
          // noch auf die Freischaltung wartet. Das gehört auf den Schirm.
          if (active) setSsoError(errorText(err, 'Anmeldung abgelehnt'))
        }
      }
      if (active) setSsoPending(false)
    })()
    return () => {
      active = false
    }
  }, [])

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="mb-2 text-4xl">🌾</div>
          <h1 className="text-2xl font-bold text-brand-800">FMIS</h1>
          <p className="mt-1 text-sm text-gray-500">Farm-Management-Informationssystem</p>
        </div>
        {ssoError && (
          <p className="mb-4 rounded-lg bg-amber-50 p-3 text-center text-sm text-amber-800">
            {ssoError}
          </p>
        )}
        {ssoPending ? (
          <p className="rounded-xl bg-white p-6 text-center text-sm text-gray-500 shadow-sm">
            Anmeldung wird geprüft…
          </p>
        ) : mode === 'email' ? (
          <EmailLogin />
        ) : (
          <PasswordLogin onLoggedIn={onLoggedIn} />
        )}
        {!ssoPending && deviceLogin && window.location.pathname !== '/freigabe' && (
          <Link to="/geraet" className="mt-4 flex min-h-11 w-full items-center justify-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-semibold text-gray-800 active:bg-gray-100">
            Mit dem Handy freigeben (QR-Code)
          </Link>
        )}
        {!ssoPending && passwordLoginEnabled && (
          <button
            type="button"
            onClick={() => setMode((m) => (m === 'email' ? 'password' : 'email'))}
            className="mt-4 w-full text-center text-xs text-gray-500 underline"
          >
            {mode === 'email' ? 'Testpasswort verwenden' : 'Mit E-Mail-Link anmelden'}
          </button>
        )}
      </div>
    </div>
  )
}

function EmailLogin() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await requestMagicLink(email)
      setSent(true)
    } catch (err) {
      setError(errorText(err, 'Anfrage fehlgeschlagen'))
    } finally {
      setBusy(false)
    }
  }

  if (sent) {
    return (
      <div className="space-y-3 rounded-xl bg-white p-6 text-center shadow-sm">
        <p className="text-lg">📬</p>
        <p className="font-medium text-gray-800">Prüfe dein E-Mail-Postfach</p>
        <p className="text-sm text-gray-500">
          Falls die Adresse bekannt ist, haben wir dir einen Login-Link geschickt. Der Link bleibt
          bis zu 1 Jahr gültig — du kannst ihn z.B. als Lesezeichen speichern.
        </p>
        <button type="button" onClick={() => setSent(false)} className="link-btn text-sm text-brand-700 underline">
          Andere Adresse verwenden
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 rounded-xl bg-white p-6 shadow-sm">
      <div>
        <label htmlFor="email" className="mb-1 block text-sm font-medium text-gray-700">
          E-Mail-Adresse
        </label>
        <input
          id="email"
          type="email"
          autoFocus
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-lg border border-gray-300 px-4 py-3 text-base focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          placeholder="du@beispiel.ch"
        />
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button
        type="submit"
        disabled={busy || !email}
        className="w-full rounded-lg bg-brand-700 py-3 text-base font-semibold text-white active:bg-brand-800 disabled:opacity-50"
      >
        {busy ? 'Sende Link…' : 'Login-Link anfordern'}
      </button>
      <p className="text-center text-xs text-gray-500">
        Neue Adressen müssen erst von einem Admin freigeschaltet werden. Nach der Anmeldung
        funktioniert die App vollständig offline.
      </p>
    </form>
  )
}

function PasswordLogin({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await passwordLogin(password)
      onLoggedIn()
    } catch (err) {
      setError(errorText(err, 'Anmeldung fehlgeschlagen'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 rounded-xl bg-white p-6 shadow-sm">
      <p className="rounded bg-amber-50 p-2 text-xs text-amber-800">
        Nur in Test-/Entwicklungsumgebungen aktiv — loggt als Admin ein.
      </p>
      <div>
        <label htmlFor="test-password" className="mb-1 block text-sm font-medium text-gray-700">
          Testpasswort
        </label>
        <input
          id="test-password"
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-lg border border-gray-300 px-4 py-3 text-base focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          placeholder="••••••••"
        />
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button
        type="submit"
        disabled={busy || !password}
        className="w-full rounded-lg bg-brand-700 py-3 text-base font-semibold text-white active:bg-brand-800 disabled:opacity-50"
      >
        {busy ? 'Melde an…' : 'Anmelden'}
      </button>
    </form>
  )
}

import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AuthUserProvider, useHasPermission } from '@fmis/core/AuthContext'
import { getToken, isLoggedIn, logout, recheckSso } from '@fmis/core/auth'
import Login from '@fmis/core/Login'
import VerifyToken from '@fmis/core/VerifyToken'
import CoreAdmin, { KeinZugriff } from '@fmis/core/Admin'
import PortalGate, { AFTER_PORTAL_KEY } from '@fmis/core/PortalGate'
import SessionRenewalBar from '@fmis/core/SessionRenewalBar'
import DeviceBar, { DeviceWatcher } from '@fmis/core/DeviceBar'
import DeviceGate from '@fmis/core/DeviceGate'
import DeviceApproval, { DevicesPanel } from '@fmis/core/DeviceApproval'
import {
  closeReapproval,
  countPendingRows,
  handleDeviceUnauthorized,
  isDeviceToken,
  normalizeCode,
  getSharedDevice,
  setSharedDevice,
  useDeviceLocked,
  useReapproval,
  useSharedDevice,
} from '@fmis/core/deviceSession'
import Layout from '@fmis/core/Layout'
import Toaster from '@fmis/core/Toaster'
import ViewAsBar from '@fmis/core/ViewAsBar'
import { ModuleListError, cachedModules, fetchModules, type ModuleInfo } from '@fmis/core/modulesApi'
import type { ModuleDescriptor } from '@fmis/core/ModuleDescriptor'
import livestockModule from '@fmis/livestock/module'
import { createDairyModule } from '@fmis/dairy/module'
import MilkReport from '@fmis/dairy/pages/MilkReport'
import { parseReportPath } from '@fmis/dairy/lib/milkReport'
import fieldsModule from '@fmis/fields/module'
import wiesenjournalModule from '@fmis/wiesenjournal/module'
import betriebModule from '@fmis/betrieb/module'
import tiereModule from '@fmis/tiere/module'
import bauModule from '@fmis/bau/module'
import Dashboard from './pages/Dashboard'
import ImportModal, { ImportRoute } from './ImportModal'
import GlobalSearch from '@fmis/core/GlobalSearch'
import StallLock from '@fmis/core/StallLock'
import { PanelRouteWatcher } from '@fmis/core/SidePanel'
import SyncStatusPanel from '@fmis/core/SyncStatusPanel'
import NotificationBell, { NotificationsPanel } from '@fmis/core/NotificationBell'
import ProfileMenu, { ProfilePanel } from '@fmis/core/ProfileMenu'
import { PageSettingsPanel } from '@fmis/core/AdminMenu'
import YearOverview from './pages/YearOverview'
import { registerAnimalProviders, registerHerdLocator } from '@fmis/core/animals'
import { syncPendingModules } from '@fmis/core/sync'
import { getSharedDbRaw } from '@fmis/core/db'
import { registerModuleTabs } from '@fmis/core/ModuleTabs'

// Statische Registry der im Frontend-Build vorhandenen Module (Pendant zu
// MODULE_SPECS in core/backend/fmis_core/module_registry.py) — welche davon
// tatsächlich aktiv sind, entscheidet zur Laufzeit GET /core/modules
// (AppShell unten), nicht diese Liste. `dairy` kann mehrfach instanziert
// werden (siehe module.tsx) — hier zwei unabhängige Instanzen für Kühe und
// Schafe, mit demselben Code aber eigenem Key/Schema/Sync-Prefix/Rechten.
const AVAILABLE_MODULES: ModuleDescriptor[] = [
  livestockModule,
  createDairyModule('dairy', 'Milchkühe'),
  createDairyModule('dairy_schafe', 'Milchschafe'),
  fieldsModule,
  wiesenjournalModule,
  tiereModule,
  betriebModule,
  bauModule,
]

export default function App() {
  const [loggedIn, setLoggedIn] = useState(isLoggedIn())
  const location = useLocation()
  const shared = useSharedDevice()
  const locked = useDeviceLocked()
  const reapproving = useReapproval()
  const onLoggedOut = useCallback(() => setLoggedIn(false), [])

  // /verify muss auch OHNE bestehende Session erreichbar sein (der
  // Magic-Link-Klick tauscht den Token erst noch gegen ein Session-JWT).
  if (location.pathname === '/verify') {
    return <VerifyToken onVerified={() => setLoggedIn(true)} />
  }

  // Milch melden ohne Anmeldung (QR-Code beim Melkstand): nur Formular, ohne AppShell und lokale Datenbank
  const report = parseReportPath(location.pathname)
  if (report) return <MilkReport link={report} />

  // Gerät zum gemeinsamen Gerät machen (QR-Freigabe): ohne Sprung ins Portal
  if (location.pathname === '/geraet') {
    return <DeviceSetup loggedIn={loggedIn} onLoggedOut={onLoggedOut} />
  }

  // Gerät per QR-Code freigeben (Handy): vor der AppShell, damit die lokale Datenbank nicht geöffnet wird
  if (location.pathname === '/freigabe') {
    return loggedIn ? (
      <AuthUserProvider>
        <ApprovalPage />
      </AuthUserProvider>
    ) : (
      <Login onLoggedIn={() => setLoggedIn(true)} />
    )
  }

  if (!loggedIn) {
    // gemeinsames Gerät ohne Freigabe: QR-Code statt Anmeldung
    return shared ? <DeviceGate onApproved={() => setLoggedIn(true)} onPersonal={onLoggedOut} /> : <Login onLoggedIn={() => setLoggedIn(true)} />
  }

  return (
    <>
      {/* Gesperrt: die App darunter bleibt stehen (Eingaben, Entwürfe), ist aber nicht bedienbar */}
      <div style={{ display: 'contents' }} {...(locked ? { inert: '' } : {})}>
        <AuthUserProvider>
          <AppShell onLoggedOut={onLoggedOut} />
        </AuthUserProvider>
      </div>
      {locked && (
        <DeviceGate
          onApproved={(same) => {
            // andere Person: die Seite darunter gehörte der vorherigen
            if (!same) window.location.reload()
          }}
          onPersonal={onLoggedOut}
        />
      )}
      {!locked && reapproving && (
        <DeviceGate
          onCancel={closeReapproval}
          onApproved={(same) => {
            if (!same) window.location.reload()
          }}
          onPersonal={onLoggedOut}
        />
      )}
    </>
  )
}

/** /geraet: dieses Gerät zum gemeinsamen Gerät machen. Wer hier persönlich angemeldet ist, wird vorher gefragt. */
function DeviceSetup({ loggedIn, onLoggedOut }: { loggedIn: boolean; onLoggedOut: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState(() => getSharedDevice()?.name ?? 'Tablet')
  const personal = loggedIn && !isDeviceToken(getToken())
  const [pending, setPending] = useState(0)
  useEffect(() => {
    if (loggedIn && isDeviceToken(getToken())) navigate('/', { replace: true })
  }, [loggedIn, navigate])
  useEffect(() => {
    if (personal) void countPendingRows().then(setPending)
  }, [personal])
  if (loggedIn && !personal) return null
  const start = () => {
    if (personal) {
      logout({ forgetDrafts: true })
      onLoggedOut()
    }
    setSharedDevice(name)
    navigate('/', { replace: true })
  }
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-6">
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-sm">
        <h1 className="text-xl font-bold text-brand-800">Gemeinsames Gerät</h1>
        <p className="text-sm text-gray-700">Dieses Gerät braucht keine eigene Anmeldung. Es zeigt einen QR-Code, den du mit deinem Handy freigibst.</p>
        {personal && (
          <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Du bist hier persönlich angemeldet. Beim Umstellen wird deine Anmeldung auf diesem Gerät beendet.
            {pending > 0 && ` ${pending} ${pending === 1 ? 'Eingabe ist' : 'Eingaben sind'} noch nicht gesendet und ${pending === 1 ? 'geht' : 'gehen'} nach der nächsten Freigabe raus.`}
          </p>
        )}
        <label className="block text-sm font-medium text-gray-700">
          Name des Geräts
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 px-3 text-base" />
        </label>
        <button type="button" onClick={start} disabled={!name.trim()} className="min-h-12 w-full rounded-lg bg-brand-700 px-4 font-semibold text-white active:bg-brand-800 disabled:opacity-50">
          {personal ? 'Anmeldung beenden und umstellen' : 'Als gemeinsames Gerät einrichten'}
        </button>
        <button type="button" onClick={() => navigate('/', { replace: true })} className="min-h-11 w-full rounded-lg px-4 font-semibold text-gray-700 underline active:bg-gray-100">
          Abbrechen
        </button>
      </div>
    </div>
  )
}

/** /freigabe#CODE: Gerät freigeben (nur mit persönlicher Anmeldung). Der Code kommt aus der Adresse und wird dort entfernt. */
function ApprovalPage() {
  const navigate = useNavigate()
  const [code] = useState(() => {
    try {
      return normalizeCode(decodeURIComponent(window.location.hash.slice(1)))
    } catch {
      return ''
    }
  })
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname)
    document.title = 'Gerät freigeben · FMIS'
  }, [])
  const onDevice = isDeviceToken(getToken())
  return (
    <div className="flex min-h-screen flex-col bg-gray-50">
      <header className="flex items-center gap-1 border-b bg-white px-2 py-1 pt-[calc(0.25rem+env(safe-area-inset-top,0px))]">
        <Link to="/dashboard" className="grid min-h-12 min-w-12 place-items-center rounded-full text-xl active:bg-gray-100" title="Zur Übersicht" aria-label="Zur Übersicht">
          🏠
        </Link>
        <h1 className="text-lg font-bold text-brand-800">Gerät freigeben</h1>
      </header>
      <main className="mx-auto w-full max-w-md flex-1 p-4 pb-[calc(2rem+env(safe-area-inset-bottom,0px))]">
        {onDevice ? (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Das geht nur auf deinem persönlichen Gerät, nicht auf einem freigegebenen.</p>
        ) : (
          <DeviceApproval initialCode={code || undefined} onFinished={() => navigate('/dashboard')} />
        )}
      </main>
    </div>
  )
}

function AppShell({ onLoggedOut }: { onLoggedOut: () => void }) {
  const [moduleInfo, setModuleInfo] = useState<ModuleInfo[] | null>(null)
  const [moduleError, setModuleError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const navigate = useNavigate()

  // Rückweg vom Portal (PortalGate «Im Portal bestätigen»): die Rückkehr landet auf /, hier zur gemerkten Seite.
  // Nur Pfade dieser App (beginnt mit /, nicht mit //), kein fremdes Ziel.
  useEffect(() => {
    let target: string | null = null
    try {
      target = sessionStorage.getItem(AFTER_PORTAL_KEY)
      sessionStorage.removeItem(AFTER_PORTAL_KEY)
    } catch {
      return
    }
    if (target && target.startsWith('/') && !target.startsWith('//') && !target.startsWith('/\\')) navigate(target, { replace: true })
    // nur einmal beim Start
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    let active = true
    // das Token DIESER Anfrage: eine späte 401 zu einem alten Token darf eine neue Freigabe nicht sperren
    const sentToken = getToken()
    fetchModules()
      .then((modules) => {
        if (!active) return
        setModuleInfo(modules)
        setModuleError(null)
      })
      .catch((err: unknown) => {
        if (!active) return
        console.error('Modulliste konnte nicht geladen werden', err)
        // Abgelaufene oder ungültige Anmeldung: zurück zum Login, statt mit
        // einem Token weiterzulaufen, das der Server nicht mehr akzeptiert.
        if (err instanceof ModuleListError && err.status === 401) {
          // freigegebenes Gerät: sperren statt abmelden (deviceSession.ts)
          if (handleDeviceUnauthorized(sentToken)) return
          logout()
          onLoggedOut()
          return
        }
        // Sonst (kein Netz, Server weg): mit der zuletzt bekannten Liste
        // weiterarbeiten — die Module selbst liegen ohnehin lokal vor.
        const cached = cachedModules()
        if (cached) {
          setModuleInfo(cached)
          setModuleError(null)
          return
        }
        setModuleError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      active = false
    }
  }, [attempt, onLoggedOut])

  // Portal-Prüfung im Hintergrund (alle 6 Stunden fällig, siehe auth.ts): gesperrte
  // oder aus der Gruppe entfernte Nutzer verlieren FMIS bald, Rollen werden nachgeführt
  useEffect(() => {
    const run = () =>
      void recheckSso().then((r) => {
        if (r === 'denied') onLoggedOut()
        else if (r === 'refreshed') window.dispatchEvent(new Event('fmis:auth-refreshed'))
      })
    const onVisible = () => document.visibilityState === 'visible' && run()
    run()
    const timer = setInterval(run, 10 * 60_000)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [onLoggedOut])

  // Nach «Speichern» in Verwaltung → Module: Liste neu holen, Navigation und Routen passen sich an
  useEffect(() => {
    const reload = () => setAttempt((n) => n + 1)
    window.addEventListener('fmis:modules-changed', reload)
    return () => window.removeEventListener('fmis:modules-changed', reload)
  }, [])

  // Ohne diesen Zweig blieb der Ladekringel bei jedem Fehler für immer stehen —
  // von aussen ein weisser Schirm ohne jeden Hinweis.
  if (moduleError) {
    return (
      <div className="flex h-screen items-center justify-center p-6 text-center">
        <div>
          <p className="text-lg font-semibold text-red-700">App konnte nicht starten</p>
          <p className="mt-2 text-sm text-gray-600">{moduleError}</p>
          <p className="mt-1 text-xs text-gray-500">
            Beim ersten Start braucht die App einmal Verbindung; danach läuft sie offline weiter.
          </p>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className="mt-4 rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white"
          >
            Nochmals versuchen
          </button>
        </div>
      </div>
    )
  }

  if (!moduleInfo) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-brand-200 border-t-brand-600" />
      </div>
    )
  }

  const enabledKeys = new Set(moduleInfo.filter((m) => m.enabled).map((m) => m.key))
  const enabledModules = AVAILABLE_MODULES.filter((m) => enabledKeys.has(m.key))
  registerAnimalProviders(enabledModules)
  registerHerdLocator(enabledModules)
  registerModuleTabs(enabledModules)

  return (
    <>
    <Toaster />
    <ViewAsBar />
    <DeviceWatcher />
    <PendingSync keys={enabledModules.map((m) => m.key)} />
    {enabledModules.map((m) => (m.globalOverlay ? <m.globalOverlay key={`overlay-${m.key}`} /> : null))}
    <ImportModal modules={enabledModules} />
    <GlobalSearch modules={enabledModules} />
    <StallLock />
    {/* Seitenfenster der Kopfzeile, die überall gleich sind (core/SidePanel.tsx) */}
    <PanelRouteWatcher />
    <SyncStatusPanel />
    <NotificationsPanel />
    <ProfilePanel />
    <DevicesPanel />
    <PageSettingsPanel />
    <Routes>
      <Route path="/dashboard" element={<Dashboard modules={enabledModules} onLoggedOut={onLoggedOut} />} />
      <Route
        path="/jahr"
        element={
          <PageShell title="Jahresübersicht" onLoggedOut={onLoggedOut}>
            <YearOverview modules={enabledModules} />
          </PageShell>
        }
      />
      <Route path="/import" element={<ImportRoute />} />
      <Route
        path="/verwaltung/*"
        element={
          <CoreShell onLoggedOut={onLoggedOut}>
            {/* Verwaltung nur mit frischer Portal-Prüfung (SSO_MAX_AGE_HOURS), sonst 403 vom Server */}
            <PortalGate>
              <CoreAdmin />
            </PortalGate>
          </CoreShell>
        }
      />
      {enabledModules.map((mod) => (
        <Route key={mod.key} path={`/${mod.key}/*`} element={<ModuleRoute mod={mod} onLoggedOut={onLoggedOut} />} />
      ))}
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
    </>
  )
}

/** Einmal je App-Start: Module mit noch nicht gesendeten Änderungen
 * synchronisieren, auch wenn sie nicht geöffnet werden (core sync.ts). */
function PendingSync({ keys }: { keys: string[] }) {
  const joined = keys.join(',')
  useEffect(() => {
    // etwas später: der Start der sichtbaren Seite geht vor
    const t = setTimeout(() => void syncPendingModules(joined.split(','), getSharedDbRaw), 3000)
    return () => clearTimeout(t)
  }, [joined])
  return null
}

/** Mountet die Routen EINES Moduls unter dessen eigenem, per module.tsx
 * bereitgestellten DbProvider (eigene pglite-Instanz) und startet dessen
 * Sync-Loop — genau wie vormals AppShell pro eigenständiger App, jetzt aber
 * scoped auf /<key>/* statt die ganze App. */
function ModuleRoute({ mod, onLoggedOut }: { mod: ModuleDescriptor; onLoggedOut: () => void }) {
  useEffect(() => {
    mod.sync.startSyncLoop()
  }, [mod])

  return (
    <mod.DbProvider>
      <Layout
        moduleKey={mod.key}
        title={mod.title}
        icon={mod.icon}
        functions={mod.functions}
        navItems={mod.navItems}
        pageTitles={mod.pageTitles}
        historyPermission={mod.historyPermission}
        sync={mod.sync}
        onLoggedOut={onLoggedOut}
        history={mod.routes.find((r) => r.path === 'verlauf')?.element}
      >
        <Routes>
          {mod.routes.map((r) => (
            <Route key={String(r.path)} path={r.path} element={r.element} />
          ))}
        </Routes>
      </Layout>
    </mod.DbProvider>
  )
}

/** /verwaltung nur mit Verwaltungsrechten; sonst Meldung mit Weg zur Übersicht. */
function CoreShell({ children, onLoggedOut }: { children: ReactNode; onLoggedOut: () => void }) {
  const canManageUsers = useHasPermission('core:users:manage')
  const canManageModules = useHasPermission('core:modules:manage')
  return (
    <PageShell title="Verwaltung" onLoggedOut={onLoggedOut}>
      {canManageUsers || canManageModules ? children : <KeinZugriff />}
    </PageShell>
  )
}

/** Kopfzeile ohne Modul-Navigation: Zurück zur Übersicht + Abmelden. */
function PageShell({ title, children, onLoggedOut }: { title: string; children: ReactNode; onLoggedOut: () => void }) {
  useEffect(() => {
    document.title = `${title} · FMIS`
  }, [title])
  return (
    <div className="flex min-h-screen flex-col bg-gray-50">
      <header data-app-header className="sticky top-0 z-20 flex items-center justify-between border-b bg-white px-2 py-1 sm:px-3">
        <div className="flex items-center gap-1">
          <Link to="/dashboard" className="grid min-h-12 min-w-12 place-items-center rounded-full text-xl active:bg-gray-100" title="Zur Übersicht" aria-label="Zur Übersicht">
            🏠
          </Link>
          <span className="text-lg font-bold text-brand-800">{title}</span>
        </div>
        <div className="flex items-center">
          <NotificationBell />
          <ProfileMenu onLoggedOut={onLoggedOut} />
        </div>
      </header>
      <SessionRenewalBar />
      <DeviceBar />
      <main data-tippflaechen="" className="flex-1">{children}</main>
    </div>
  )
}

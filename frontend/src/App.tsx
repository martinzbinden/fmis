import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AuthUserProvider, useHasPermission } from '@fmis/core/AuthContext'
import { isLoggedIn, logout, recheckSso } from '@fmis/core/auth'
import Login from '@fmis/core/Login'
import VerifyToken from '@fmis/core/VerifyToken'
import CoreAdmin, { KeinZugriff } from '@fmis/core/Admin'
import PortalGate, { AFTER_PORTAL_KEY } from '@fmis/core/PortalGate'
import SessionRenewalBar from '@fmis/core/SessionRenewalBar'
import Layout from '@fmis/core/Layout'
import Toaster from '@fmis/core/Toaster'
import ViewAsBar from '@fmis/core/ViewAsBar'
import { ModuleListError, cachedModules, fetchModules, type ModuleInfo } from '@fmis/core/modulesApi'
import type { ModuleDescriptor } from '@fmis/core/ModuleDescriptor'
import livestockModule from '@fmis/livestock/module'
import { createDairyModule } from '@fmis/dairy/module'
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

  // /verify muss auch OHNE bestehende Session erreichbar sein (der
  // Magic-Link-Klick tauscht den Token erst noch gegen ein Session-JWT).
  if (location.pathname === '/verify') {
    return <VerifyToken onVerified={() => setLoggedIn(true)} />
  }

  if (!loggedIn) {
    return <Login onLoggedIn={() => setLoggedIn(true)} />
  }

  return (
    <AuthUserProvider>
      <AppShell onLoggedOut={() => setLoggedIn(false)} />
    </AuthUserProvider>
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
      <main className="flex-1">{children}</main>
    </div>
  )
}

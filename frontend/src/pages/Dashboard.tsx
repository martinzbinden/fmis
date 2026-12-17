import { useEffect } from 'react'
import ImportButton from '@fmis/core/ImportButton'
import { openImport } from '@fmis/core/importModal'
import { Link } from 'react-router-dom'
import { useHasPermission } from '@fmis/core/AuthContext'
import NotificationBell from '@fmis/core/NotificationBell'
import { SearchButton, SearchField } from '@fmis/core/GlobalSearch'
import { useStallMode } from '@fmis/core/stallMode'
import ProfileMenu from '@fmis/core/ProfileMenu'
import { refreshMyLinks, useMyLinks } from '@fmis/core/myLinks'
import type { ModuleDescriptor, ModuleGroup, QuickLink } from '@fmis/core/ModuleDescriptor'
import AppIcon from '@fmis/core/AppIcon'
import SessionRenewalBar from '@fmis/core/SessionRenewalBar'
import DeviceBar from '@fmis/core/DeviceBar'
import { PanelButton } from '@fmis/core/SidePanel'
import { usePanelBesideContent } from '@fmis/core/panelMode'
import ModuleTabs from '@fmis/core/ModuleTabs'

// Reihenfolge der Übersicht: Dienste (Kachel) → Tiere → Maschinen & Betrieb → Weitere → Flächen
const GROUPS: { key: ModuleGroup | undefined; title: string }[] = [
  { key: 'tiere', title: 'Tiere' },
  { key: 'betrieb', title: 'Maschinen & Betrieb' },
  { key: undefined, title: 'Weitere' },
  { key: 'flaechen', title: 'Flächen' },
]

function QuickLinkIcon({ link }: { link: QuickLink }) {
  const allowed = useHasPermission(link.permission)
  const panelAllowed = useHasPermission(link.panelPermission ?? link.permission)
  // am PC Seitenfenster (z.B. Tracking), am Handy die Seite
  const beside = usePanelBesideContent()
  if (link.panel && beside && (allowed || panelAllowed)) {
    return (
      <PanelButton panel={link.panel} label={link.title}>
        <AppIcon icon={link.icon} size={30} />
      </PanelButton>
    )
  }
  if (!allowed) return null
  return (
    <Link to={link.to} className="grid min-h-12 min-w-12 place-items-center rounded-full text-xl active:bg-gray-100" title={link.title} aria-label={link.title}>
      <AppIcon icon={link.icon} size={30} />
    </Link>
  )
}

export default function Dashboard({
  modules,
  onLoggedOut,
}: {
  modules: ModuleDescriptor[]
  onLoggedOut: () => void
}) {
  const canImport = useHasPermission('core:import:write')
  useEffect(() => {
    document.title = 'FMIS'
    void refreshMyLinks()
  }, [])
  const myLinks = useMyLinks()
  const stall = useStallMode()
  const tiles = (section: 'top' | 'maschinen') =>
    modules.flatMap((m) => (m.dashboardTiles ?? []).filter((t) => t.section === section).map(({ Tile }, i) => <Tile key={`${m.key}-${section}-${i}`} />))

  return (
    <div className="flex min-h-screen flex-col bg-gray-50">
      <header data-app-header className="sticky top-0 z-20 flex items-center justify-between border-b bg-white py-1 pl-4 pr-2">
        <h1 className="text-lg font-bold text-brand-800">FMIS</h1>
        {/* zuletzt geöffnete Programmteile (nur am PC): zurück, wo man war; hier ist keines aktiv */}
        <ModuleTabs className="mx-4" />
        <div className="flex shrink-0 items-center gap-1">
          <SearchButton />
          {!stall && modules.flatMap((m) => (m.quickLinks ?? []).map((l) => <QuickLinkIcon key={`${m.key}-${l.to}`} link={l} />))}
          {canImport && !stall && (
            <ImportButton className="grid min-h-12 min-w-12 place-items-center rounded-full text-xl active:bg-gray-100" />
          )}
          <NotificationBell />
          <ProfileMenu onLoggedOut={onLoggedOut} />
        </div>
      </header>
      <SessionRenewalBar />
      <DeviceBar />

      <main className="mx-auto w-full max-w-md flex-1 p-4">
        <div className="mb-4">
          <SearchField />
        </div>
        {/* Meine Links: nur für die angemeldete Person (Profil → Meine Links) */}
        {myLinks && myLinks.length > 0 && (
          <section aria-label="Meine Links" className="mb-4 flex flex-wrap gap-2">
            {myLinks.map((l) => (
              <a key={l.id} href={l.url} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-brand-800 shadow-sm active:bg-gray-100">
                <span aria-hidden className="text-lg">
                  {l.icon || '🔗'}
                </span>
                {l.title}
                <span className="sr-only"> (öffnet in neuem Fenster)</span>
              </a>
            ))}
          </section>
        )}
        {modules.length === 0 ? (
          <p className="mt-8 text-center text-sm text-gray-500">
            Keine Module aktiviert — bitte einen Admin kontaktieren.
          </p>
        ) : (
          <>
            {/* Heute: Dienste ganz oben (prüft Rechte selbst) */}
            {tiles('top')}
            {GROUPS.map((g) => {
              const list = modules.filter((m) => m.group === g.key)
              const extra = g.key === 'betrieb' ? tiles('maschinen') : null
              if (!list.length && !extra) return null
              return (
                <section key={g.title} className="mt-5">
                  <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-gray-500">{g.title}</h2>
                  {extra}
                  <div className={`grid grid-cols-2 gap-3 ${extra ? 'mt-3' : ''}`}>
                    {list.map((mod) => (
                      <Link
                        key={mod.key}
                        to={`/${mod.key}`}
                        className="flex flex-col items-center justify-center gap-1.5 rounded-xl bg-white p-4 text-center shadow-sm active:bg-gray-100"
                      >
                        <AppIcon icon={mod.icon} size={44} />
                        <span className="font-semibold text-gray-800">{mod.title}</span>
                      </Link>
                    ))}
                  </div>
                </section>
              )
            })}
          </>
        )}
        {modules.some((m) => m.yearSummary) && (
          <Link to="/jahr" className="mt-5 flex items-center gap-3 rounded-xl bg-white p-4 shadow-sm active:bg-gray-100">
            <AppIcon icon="vergleich" size={40} />
            <span>
              <span className="block font-semibold text-gray-800">Jahresübersicht</span>
              <span className="block text-xs text-gray-500">Flächen, Tiere, Düngung, Schnitte, Maschinen – Jahr für Jahr</span>
            </span>
          </Link>
        )}
        {canImport && modules.some((m) => m.importer) && (
          <button type="button" onClick={openImport} className="mt-4 block w-full rounded-xl bg-white p-4 text-center text-sm shadow-sm active:bg-gray-100">
            <span className="font-semibold text-brand-700">📥 Daten importieren</span>
            <span className="block text-xs text-gray-500">Herdebuch, TVD, Leistungsausweise, GELAN-Raumdaten … — Zuordnung automatisch</span>
          </button>
        )}
      </main>
    </div>
  )
}

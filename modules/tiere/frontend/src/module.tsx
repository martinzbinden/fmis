import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import type { ModuleDescriptor } from '@fmis/core/ModuleDescriptor'
import { DbProvider } from '@fmis/core/DbContext'
import { getDb } from './db/pglite'
import { syncClient } from './db/sync'
import Herds from './pages/Herds'
import OutdoorJournal from './pages/OutdoorJournal'
import GrazingYear from './pages/GrazingYear'
import History from './pages/History'
import Documents from './pages/Documents'
import Flocks from './pages/Flocks'
import HealthReport from './pages/HealthReport'
import { herdLocator } from './lib/herds'
import LaufhofReminder from './components/LaufhofReminder'
import { tiereYearSummary } from './lib/yearSummary'
import './theme.css'
import { searchHerds } from './lib/search'
import { flockPasteImporter } from './lib/pasteFlocks'

function TiereDbProvider({ children }: { children: ReactNode }) {
  return <DbProvider getDb={getDb}>{children}</DbProvider>
}

// Tiere: Herdengruppen, Standorte/Aufenthalte und Auslauf-Journal. Die
// Weidebelegung im Wiesenjournal-Raster wird aus diesen Daten abgeleitet.
const tiereModule: ModuleDescriptor = {
  key: 'tiere',
  // «Tiergruppen»: der Reiter «Tiere» in Milchkühe/Milchschafe ist etwas anderes
  title: 'Tiergruppen',
  icon: 'gruppen',
  group: 'tiere',
  navItems: [
    { to: '', label: 'Gruppen', icon: 'gruppen' },
    { to: 'auslauf', label: 'Auslauf', icon: 'auslauf' },
    { to: 'weide', label: 'Weide', icon: 'weide' },
    { to: 'gefluegel', label: 'Geflügel', icon: 'huhn' },
    { to: 'merkblaetter', label: 'Merkblätter', icon: 'beleg' },
  ],
  pageTitles: { auslauf: 'Auslaufjournal', weide: 'Weidenutzung', gefluegel: 'Geflügel', merkblaetter: 'Merkblätter' },
  historyPermission: 'tiere:history:read',
  search: searchHerds,
  // Suche über alles: Auslauf ist eine Erfassung (Gruppe «Erfassen»), der Rest kommt aus der Fussleiste
  functions: [
    { to: 'auslauf', label: 'Auslaufjournal', icon: 'auslauf', kind: 'erfassen', keywords: 'auslauf laufhof raus' },
    { to: 'gefluegel', label: 'Geflügel ein-/ausstallen', icon: 'huhn', kind: 'erfassen', keywords: 'geflügel hühner legehennen masthühner truten einstallen ausstallen schlachtung gesundheitsmeldung' },
  ],
  pasteImporters: [flockPasteImporter],
  importActions: [{ to: '/tiere?lesegeraet=gruppen', label: '📡 Gruppen vom Lesegerät', hint: 'Gruppen im APR600 ansehen, wählen und als Tiergruppen anlegen', permission: 'tiere:herden:write' }],
  routes: [
    { path: '', element: <Herds /> },
    { path: 'auslauf', element: <OutdoorJournal /> },
    { path: 'weide', element: <GrazingYear /> },
    { path: 'verlauf', element: <History /> },
    { path: 'gefluegel', element: <Flocks /> },
    { path: 'gefluegel/meldung/:eventId', element: <HealthReport /> },
    { path: 'merkblaetter', element: <Documents /> },
    { path: '*', element: <Navigate to="." replace /> },
  ],
  DbProvider: TiereDbProvider,
  sync: syncClient,
  herdLocator,
  yearSummary: tiereYearSummary,
  // Erinnerung «Laufhof nachtragen» (Gruppen mit Wochentag-Schema; nur mit Schreibrecht, sonst leer)
  dashboardTiles: [{ Tile: LaufhofReminder, section: 'top' }],
}

export default tiereModule

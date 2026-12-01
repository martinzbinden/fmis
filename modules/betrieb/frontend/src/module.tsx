import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import type { ModuleDescriptor } from '@fmis/core/ModuleDescriptor'
import { DbProvider } from '@fmis/core/DbContext'
import { getDb } from './db/pglite'
import { syncClient } from './db/sync'
import Duty from './pages/Duty'
import Handover from './pages/Handover'
import Tracking from './pages/Tracking'
import Machines from './pages/Machines'
import MachineDetail from './pages/MachineDetail'
import Maintenance from './pages/Maintenance'
import WorkPlan from './pages/WorkPlan'
import FarmData from './pages/FarmData'
import History from './pages/History'
import DutyTile from './components/DutyTile'
import MaintenanceTile from './components/MaintenanceTile'
import FarmDataTile from './components/FarmDataTile'
import TrackingOverlay from './components/TrackingBadge'
import { maintenancePasteImporter } from './lib/pasteMaintenance'
import { dutyPasteImporter } from './lib/pasteDuty'
import { absencePasteImporter } from './lib/pasteAbsences'
import { templatePasteImporter } from './lib/pasteTemplate'
import { locationPasteImporter } from './lib/pasteLocations'
import './theme.css'
import { betriebYearSummary } from './lib/yearSummary'
import { searchBetrieb } from './lib/search'

function BetriebDbProvider({ children }: { children: ReactNode }) {
  return <DbProvider getDb={getDb}>{children}</DbProvider>
}

// Betrieb: Personal (Dienstplan), Maschinen/Wartung, GPS-Tracking und
// Arbeitsplan. Flächen-Bezüge (Parzellen, Düngerarten, Journal-Einträge)
// liegen im Wiesenjournal und werden über dessen db/access gelesen/geschrieben.
const betriebModule: ModuleDescriptor = {
  key: 'betrieb',
  title: 'Betrieb',
  icon: 'hof',
  group: 'betrieb',
  navItems: [
    { to: 'dienste', label: 'Dienste', icon: 'dienste' },
    { to: 'arbeitsplan', label: 'Plan', icon: 'plan' },
    // am PC zuerst das Seitenfenster (components/TrackingPanel.tsx), «Vollbild» führt hierher
    { to: 'tracking', label: 'Tracking', icon: 'tracking', panel: 'tracking' },
    { to: 'maschinen', label: 'Maschinen', icon: 'traktor' },
    { to: 'wartung', label: 'Wartung', icon: 'wartung' },
  ],
  historyPermission: 'betrieb:history:read',
  search: searchBetrieb,
  // Suche über alles: Erfassungsseiten (Gruppe «Erfassen»); die übrigen Seiten kommen aus Fussleiste und Seitentiteln
  functions: [
    { to: 'uebergabe', label: 'Übergabe', icon: 'dienste', kind: 'erfassen', keywords: 'schicht dienst übergeben notiz morgen abend' },
    { to: 'arbeitsplan', label: 'Arbeitsplan', icon: 'plan', kind: 'erfassen', keywords: 'arbeit planen erledigen auftrag plan' },
    { to: 'tracking', label: 'Tracking', icon: 'tracking', kind: 'erfassen', keywords: 'gps spur aufzeichnen fahren' },
  ],
  pageTitles: { betriebsdaten: 'Betriebsdaten', 'maschinen/:id': 'Maschine', uebergabe: 'Übergabe' },
  routes: [
    { path: '', element: <Navigate to="dienste" replace /> },
    { path: 'dienste', element: <Duty /> },
    // Übergabe nach Schicht (Link oben im Dienstplan, Stall bindet components/ShiftHandover direkt ein)
    { path: 'uebergabe', element: <Handover /> },
    { path: 'arbeitsplan', element: <WorkPlan /> },
    { path: 'tracking', element: <Tracking /> },
    { path: 'maschinen', element: <Machines /> },
    { path: 'maschinen/:id', element: <MachineDetail /> },
    { path: 'wartung', element: <Maintenance /> },
    { path: 'betriebsdaten', element: <FarmData /> },
    { path: 'verlauf', element: <History /> },
    { path: '*', element: <Navigate to="dienste" replace /> },
  ],
  DbProvider: BetriebDbProvider,
  sync: syncClient,
  yearSummary: betriebYearSummary,
  dashboardTiles: [
    { Tile: DutyTile, section: 'top' },
    { Tile: MaintenanceTile, section: 'maschinen' },
    { Tile: FarmDataTile, section: 'maschinen' },
  ],
  // Tracking & Fahrhilfe: Symbol oben neben dem Import statt grosser Kachel
  // am PC Seitenfenster (auch nur lesen: wer ist unterwegs), am Handy die ganze Ansicht
  quickLinks: [{ to: '/betrieb/tracking', icon: 'tracking', title: 'Tracking & Fahrhilfe', permission: 'betrieb:tracking:write', panel: 'tracking', panelPermission: 'betrieb:tracking:read' }],
  // Seitenfenster Tracking (PC), Badge der laufenden Aufzeichnung, Teilen der Position
  globalOverlay: TrackingOverlay,
  pasteImporters: [maintenancePasteImporter, dutyPasteImporter, templatePasteImporter, locationPasteImporter, absencePasteImporter],
}

export default betriebModule

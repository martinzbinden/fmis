import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import type { ModuleDescriptor } from '@fmis/core/ModuleDescriptor'
import { DbProvider } from '@fmis/core/DbContext'
import { getDb } from './db/pglite'
import { syncClient } from './db/sync'
import Dashboard from './pages/Dashboard'
import Animals from './pages/Animals'
import AnimalDetail from './pages/AnimalDetail'
import Groups from './pages/Groups'
import GroupDetail from './pages/GroupDetail'
import Erfassen from './pages/Erfassen'
import WeighIn from './pages/WeighIn'
import MedicationEntry from './pages/MedicationEntry'
import MedicationReference from './pages/MedicationReference'
import FeedEntry from './pages/FeedEntry'
import FeedReference from './pages/FeedReference'
import SlaughterEntry from './pages/SlaughterEntry'
import Slaughterings from './pages/Slaughterings'
import Fattening from './pages/Fattening'
import { slaughterPasteImporter } from './lib/pasteSlaughter'
import { feedPasteImporter } from './lib/pasteFeed'
import Economics from './pages/Economics'
import Vermarktung from './pages/Vermarktung'
import History from './pages/History'
import IntakePanel from './components/IntakePanel'
import { createLivestockImporter, intakeOf } from './lib/importDetect'
import { livestockAnimalProvider } from './lib/animalProvider'
import { livestockFunctions } from './lib/erfassenItems'
import './theme.css'

function LivestockDbProvider({ children }: { children: ReactNode }) {
  return <DbProvider getDb={getDb}>{children}</DbProvider>
}

const livestockModule: ModuleDescriptor = {
  key: 'livestock',
  title: 'Mastplaner',
  // 🐑 = Milchschafe auf der Übersicht
  icon: 'mast',
  group: 'tiere',
  navItems: [
    { to: '', label: 'Dashboard', icon: 'home' },
    { to: 'tiere', label: 'Tiere', icon: 'schaf' },
    { to: 'gruppen', label: 'Gruppen', icon: 'gruppen' },
    { to: 'erfassen', label: 'Erfassen', icon: 'erfassen' },
    { to: 'wirtschaftlichkeit', label: 'Erlös', icon: 'geld' },
  ],
  historyPermission: 'livestock:history:read',
  // Suche über alles: Erfassungen (Gruppe «Erfassen») und Auswertungen der Seite «Erfassen»
  functions: livestockFunctions(),
  pageTitles: {
    'tiere/:id': 'Tier',
    'gruppen/:id': 'Gruppe',
    gewichte: 'Gewichte',
    medikamente: 'Medikamente',
    'medikamente/referenz': 'Medikamenten-Referenz',
    futter: 'Futter',
    'futter/referenz': 'Futtermittel-Referenz',
    schlachtung: 'Schlachtung',
    schlachtungen: 'Schlachtungen',
    mastauswertung: 'Mastauswertung',
    vermarktung: 'Vermarktung',
  },
  routes: [
    { path: '', element: <Dashboard /> },
    { path: 'tiere', element: <Animals /> },
    { path: 'tiere/:id', element: <AnimalDetail /> },
    { path: 'gruppen', element: <Groups /> },
    { path: 'gruppen/:id', element: <GroupDetail /> },
    { path: 'erfassen', element: <Erfassen /> },
    { path: 'gewichte', element: <WeighIn /> },
    { path: 'medikamente', element: <MedicationEntry /> },
    { path: 'medikamente/referenz', element: <MedicationReference /> },
    { path: 'futter', element: <FeedEntry /> },
    { path: 'futter/referenz', element: <FeedReference /> },
    { path: 'schlachtung', element: <SlaughterEntry /> },
    { path: 'schlachtungen', element: <Slaughterings /> },
    { path: 'mastauswertung', element: <Fattening /> },
    { path: 'wirtschaftlichkeit', element: <Economics /> },
    { path: 'vermarktung', element: <Vermarktung /> },
    { path: 'verlauf', element: <History /> },
    { path: '*', element: <Navigate to="." replace /> },
  ],
  DbProvider: LivestockDbProvider,
  sync: syncClient,
  animals: livestockAnimalProvider,
  pasteImporters: [slaughterPasteImporter, feedPasteImporter],
  importer: createLivestockImporter(({ claim, ...run }) => (
    <IntakePanel rows={intakeOf(claim).rows} warnings={intakeOf(claim).warnings} {...run} />
  )),
}

export default livestockModule

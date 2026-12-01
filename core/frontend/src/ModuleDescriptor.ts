import type { ComponentType, ReactNode } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SyncClient } from './sync'
import type { ModuleImporter } from './upload'
import type { AnimalProvider, HerdLocator } from './animals'
import type { PasteImporter } from './pasteImport'
import type { YearSection } from './yearSummary'
import type { FunctionEntry, SearchHit } from './search'
import type { PanelKey } from './headerPanel'

export interface NavItem {
  to: string
  label: string
  icon: string
  /** Weitere Pfade (relativ zum Modul), bei denen dieser Punkt als aktiv gilt, z.B. die zweite Ansicht eines Umschalters. */
  also?: string[]
  /** Liefert den Punkt zur Laufzeit (z.B. die zuletzt benutzte Erfassungsfunktion). Die Fussleiste liest ihn bei jedem
   * Rendern und nach `notifyNavChanged()`. */
  resolve?: () => NavItem
  /** Am PC öffnet der Punkt dieses Seitenfenster der Kopfzeile statt der Seite (core/panelMode.ts), am Handy die Seite. */
  panel?: PanelKey
}

/**
 * Was jedes Modul dem Shell (frontend/src/App.tsx) über sich mitteilt, um
 * sich selbst zu rendern/routen — gebaut aus den bereits bestehenden,
 * unveränderten Seiten/Komponenten des Moduls (siehe
 * modules/<name>/frontend/src/module.tsx). Der Shell kennt keine
 * modulspezifischen Details, nur diese Schnittstelle.
 */
export type ModuleGroup = 'tiere' | 'flaechen' | 'betrieb'

/** Kachel auf der Übersicht: 'top' ganz oben (z.B. Dienste), 'maschinen'
 * im Abschnitt «Maschinen & Betrieb». */
export interface DashboardTile {
  Tile: ComponentType
  section: 'top' | 'maschinen'
}

/** Schnellzugriff als Symbol in der Kopfzeile der Übersicht (neben Import). */
export interface QuickLink {
  to: string
  icon: string
  title: string
  /** nur mit diesem Recht sichtbar */
  permission: string
  /** Am PC öffnet das Symbol dieses Seitenfenster statt der Seite (core/panelMode.ts); am Handy bleibt es der Link. */
  panel?: PanelKey
  /** Recht für das Seitenfenster am PC, falls schwächer als `permission` (z.B. nur lesen: wer ist unterwegs) */
  panelPermission?: string
}

/** Eintrag im Import-Fenster (📥) für Daten, die nicht als Datei kommen, z.B. Gruppen vom Lesegerät. */
export interface ImportAction {
  /** Ziel in der App; die Seite öffnet dort den passenden Dialog */
  to: string
  label: string
  hint?: string
  /** nur mit diesem Recht sichtbar */
  permission: string
}

export interface ModuleDescriptor {
  key: string
  title: string
  icon: string
  /** Abschnitt auf der Übersicht (frontend/src/pages/Dashboard.tsx). */
  group?: ModuleGroup
  navItems: NavItem[]
  /** Permission-String fürs 📜-Icon in der Nav, z.B. "livestock:history:read". */
  historyPermission: string
  /** Relativ zu /<key>/* gemountet, siehe frontend/src/App.tsx. */
  routes: RouteObject[]
  /** Seitentitel in der Kopfzeile für Seiten ausserhalb der Fussleiste,
   * Schlüssel = Pfad wie in routes (z.B. 'tiere/:id'). Sonst gilt die
   * Beschriftung des Menüpunkts (core/frontend/src/Layout.tsx). */
  pageTitles?: Record<string, string>
  /** Umschliesst die Routen dieses Moduls mit dessen eigener pglite-Instanz. */
  DbProvider: ComponentType<{ children: ReactNode }>
  sync: SyncClient
  /** Formate, die das Modul über die zentrale Upload-Seite übernimmt (core/frontend/src/upload.ts). */
  importer?: ModuleImporter
  /** Tiere für Herdengruppen und Standorte (core/frontend/src/animals.ts). */
  animals?: AnimalProvider
  /** Standort von Tieren in Herdengruppen (Modul Tiere). */
  herdLocator?: HerdLocator
  /** Zusätzliche Kacheln auf der Übersicht (frontend/src/pages/Dashboard.tsx),
   * z.B. Maschinen & Wartung — prüfen ihre Rechte selbst. */
  dashboardTiles?: DashboardTile[]
  /** Symbole in der Kopfzeile der Übersicht, z.B. Tracking & Fahrhilfe. */
  quickLinks?: QuickLink[]
  /** Bereiche für «Strukturierte Daten einfügen» auf der Import-Seite
   * (core/frontend/src/pasteImport.ts). */
  pasteImporters?: PasteImporter[]
  /** Import ohne Datei, im Import-Fenster oben als Knopf (z.B. vom Lesegerät). */
  importActions?: ImportAction[]
  /** Liegt über allen Seiten der App (auch anderer Module), z.B. das
   * Badge einer laufenden GPS-Aufzeichnung. Prüft selbst, ob es etwas zeigt. */
  globalOverlay?: ComponentType
  /** Kennzahlen und Diagramme eines Jahres für die Jahresübersicht
   * (frontend/src/pages/YearOverview.tsx, core/frontend/src/yearSummary.ts). */
  yearSummary?: (year: number) => Promise<YearSection | null>
  /** Seiten für die Suche über alles (Gruppe «Funktionen»), mit Symbol und Suchwörtern. Ohne Angabe gelten
   * Fussleiste und Seitentitel (core/frontend/src/search.ts moduleFunctions). */
  functions?: FunctionEntry[]
  /** Weitere Treffer für die Suche über alles, z.B. Tiergruppen, Parzellen, Maschinen (lokale Datenbank). */
  search?: (q: string) => Promise<SearchHit[]>
}

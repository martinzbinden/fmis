// Welches Seitenfenster oder Aufklappmenü der Kopfzeile offen ist (SidePanel.tsx, HeaderMenu.tsx). Immer höchstens
// eines: ein anderes Symbol wechselt direkt, dasselbe nochmals schliesst, Esc schliesst. Gemeinsam für alle Kopfzeilen
// (Module, Übersicht, Verwaltung). Was im Fenster angefangen ist, lebt ausserhalb weiter (searchState.ts,
// importModal.ts) und steht beim Zurückwechseln wieder da.

import { useSyncExternalStore } from 'react'

export type PanelKey =
  | 'status'
  | 'import'
  | 'verlauf'
  | 'benachrichtigungen'
  | 'profil'
  | 'suche'
  /** Einstellungen der offenen Seite (pageSettings.ts), aus dem Profil-Menü */
  | 'einstellungen'
  /** Aufklappmenü 👤 (ProfileMenu.tsx) */
  | 'profilmenue'
  /** Tracking & Fahrhilfe am PC (Modul Betrieb, components/TrackingPanel.tsx); am Handy die ganze Ansicht */
  | 'tracking'
  /** Gerät freigeben + freigegebene Geräte (DeviceApproval.tsx), aus dem Profil-Menü */
  | 'geraete'

let open: PanelKey | null = null
/** nächster Seitenwechsel schliesst nicht (z.B. /import öffnet und springt zurück) */
let keepOnNextNavigation = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function openPanel(key: PanelKey, opts: { survivesNavigation?: boolean } = {}): void {
  keepOnNextNavigation = !!opts.survivesNavigation
  if (open === key) return
  open = key
  emit()
}

export function closePanel(key?: PanelKey): void {
  if (open == null || (key && open !== key)) return
  open = null
  emit()
}

/** Was gerade offen ist (ausserhalb von React, z.B. beim Aufräumen eines Fensters). */
export const currentPanel = (): PanelKey | null => open

/** Esc: schliesst das offene Fenster oder Menü. Gibt zurück, ob etwas geschlossen wurde. */
export function escapePanel(): boolean {
  if (open == null) return false
  closePanel()
  return true
}

export function togglePanel(key: PanelKey): void {
  if (open === key) closePanel()
  else openPanel(key)
}

/** Seitenwechsel: offenes Fenster schliessen (ein Link im Fenster führt woandershin). */
export function panelNavigated(): void {
  if (keepOnNextNavigation) {
    keepOnNextNavigation = false
    return
  }
  closePanel()
}

export function useOpenPanel(): PanelKey | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => open,
  )
}

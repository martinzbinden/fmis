// Die Fussleiste hat einen dynamischen Punkt: die zuletzt benutzte Erfassungsfunktion (statt eines Menüs «Erfassen»).
// Jede Erfassungsseite merkt sich beim Öffnen (components/LastCapture.tsx), der Punkt zeigt sie beim nächsten Rendern.

import type { NavItem } from '@fmis/core/ModuleDescriptor'
import { notifyNavChanged } from '@fmis/core/navItems'

/** Erfassungsfunktionen (Pfad im Modul) mit Fussleisten-Beschriftung. */
export function captureInfo(path: string, _sheep: boolean): { label: string; icon: string } | null {
  switch (path) {
    case 'geburt':
      return { label: 'Geburt', icon: 'geburt' }
    case 'belegung':
      return { label: 'Belegung', icon: 'belegung' }
    case 'traechtigkeit':
      return { label: 'Trächtigkeit', icon: 'traechtig' }
    case 'klauen':
      return { label: 'Klauen', icon: 'klauen' }
    case 'journal':
      return { label: 'Behandlung', icon: 'behandlung' }
    case 'ohrmarken':
      return { label: 'Ohrmarken', icon: 'ohrmarke' }
    case 'milchwaegung':
      return { label: 'Milchwägung', icon: 'waage' }
    case 'milch':
      return { label: 'Milch', icon: 'milch' }
    case 'tvd':
      return { label: 'TVD', icon: 'tvd' }
    case 'messen':
      return { label: 'Messen', icon: 'waage' }
    default:
      return null
  }
}

export const CAPTURE_PATHS = ['geburt', 'belegung', 'traechtigkeit', 'klauen', 'journal', 'ohrmarken', 'milchwaegung', 'milch', 'tvd', 'messen']
const DEFAULT_CAPTURE = 'geburt'
const storageKey = (moduleKey: string) => `fmis_${moduleKey}_last_capture`

export function readLastCapture(moduleKey: string): string {
  try {
    const v = localStorage.getItem(storageKey(moduleKey))
    return v && CAPTURE_PATHS.includes(v) ? v : DEFAULT_CAPTURE
  } catch {
    return DEFAULT_CAPTURE
  }
}

export function writeLastCapture(moduleKey: string, path: string): void {
  if (!CAPTURE_PATHS.includes(path)) return
  try {
    if (localStorage.getItem(storageKey(moduleKey)) === path) return
    localStorage.setItem(storageKey(moduleKey), path)
  } catch {
    // ohne Speicher: gilt nur bis zum Neuladen nicht
  }
  notifyNavChanged()
}

/** Der Fussleisten-Punkt «zuletzt benutzte Erfassung». */
export function captureNavItem(moduleKey: string, sheep: boolean): NavItem {
  const path = readLastCapture(moduleKey)
  const info = captureInfo(path, sheep) ?? { label: 'Erfassen', icon: 'erfassen' }
  return { to: path, label: info.label, icon: info.icon, also: CAPTURE_PATHS }
}

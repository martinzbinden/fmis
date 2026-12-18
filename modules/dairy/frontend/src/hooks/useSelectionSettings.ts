// Gewichtung des Index der Zuchtauswahl (lib/lambSelection.ts SELECTION_SPEC): nur Grundwert der Tierart (Zuchtziel),
// auf allen Geräten gleich. Gelesen von Zuchtauswahl, Schlachtlämmern, Gruppen, Tier-Info, Auswahl-Dialog und Nachfrage
// nach der Geburt.

import { useHerdCalc, type HerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import type { Species } from '../lib/fertility'
import { SELECTION_SPEC, type SelectionSettings } from '../lib/lambSelection'
import { useCalcSet } from './useCalcSet'

export interface SelectionSource {
  settings: SelectionSettings
  /** Rechenwerte gelesen (oder nicht lesbar); vorher gelten die Vorgaben, Rechnungen besser noch nicht starten */
  ready: boolean
  calc: HerdCalc
}

export function useSelectionSettings(moduleKey: string, species: Species): SelectionSource {
  const c = useHerdCalc()
  const settings = useCalcSet(SELECTION_SPEC, moduleKey, species, c).base
  return { settings, ready: c.status !== 'loading', calc: c }
}

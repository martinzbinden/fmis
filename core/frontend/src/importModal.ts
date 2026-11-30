// Import als Seitenfenster der Kopfzeile (frontend/src/ImportModal.tsx, core/SidePanel.tsx). Einmal geöffnet bleibt
// der Import aufgebaut, damit laufende Importe beim Schliessen weitergehen; `busy` zeigt das am 📥-Knopf an.

import { useSyncExternalStore } from 'react'
import { closePanel, openPanel, useOpenPanel } from './headerPanel'

export interface ImportModalState {
  open: boolean
  /** schon einmal geöffnet: der Import bleibt aufgebaut (läuft weiter, auch wenn geschlossen) */
  mounted: boolean
  /** etwas wird erkannt oder importiert */
  busy: boolean
  /** Angefangenes, das noch nicht übernommen ist (eingefügter Text, erkannte Dateien vor «Importieren») */
  draft: boolean
}

/** Teile des Imports, die Angefangenes melden (Upload.tsx: Dateien, PasteImport.tsx: eingefügter Text) */
export type ImportDraftSource = 'dateien' | 'einfuegen'

let state = { mounted: false, busy: false, drafts: [] as ImportDraftSource[] }
const listeners = new Set<() => void>()
const set = (patch: Partial<typeof state>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

export const openImport = () => openImportWith()
/** `survivesNavigation`: der folgende Seitenwechsel schliesst nicht (alte Adresse /import springt zurück) */
export const openImportWith = (opts: { survivesNavigation?: boolean } = {}) => {
  if (!state.mounted) set({ mounted: true })
  openPanel('import', opts)
}
export const closeImport = () => closePanel('import')
export const setImportBusy = (busy: boolean) => {
  if (state.busy !== busy) set({ busy })
}

/** Ein Teil meldet, ob er Angefangenes hat (Punkt am 📥-Knopf, solange das Fenster zu ist). Zurück auf false nur
 * durch die ausdrücklichen Knöpfe (Leeren, ✕, Import gestartet) – nicht durch Schliessen oder Wechseln. */
export function setImportDraft(source: ImportDraftSource, has: boolean): void {
  if (state.drafts.includes(source) === has) return
  set({ drafts: has ? [...state.drafts, source] : state.drafts.filter((d) => d !== source) })
}

export const importHasDraft = (): boolean => state.drafts.length > 0

export function useImportModal(): ImportModalState {
  const open = useOpenPanel() === 'import'
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
  return { open, mounted: s.mounted, busy: s.busy, draft: s.drafts.length > 0 }
}

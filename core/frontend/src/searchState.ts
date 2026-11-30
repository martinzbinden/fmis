// Zustand der Suche über alles (GlobalSearch.tsx) ausserhalb des Fensters: Suchbegriff, Bereich, Treffer, aufgeklappte
// Gruppen und Erfassungen bleiben erhalten, wenn man das Fenster schliesst, zu einem anderen Symbol der Kopfzeile
// wechselt oder die Seite wechselt. Das Fenster selbst wird beim Schliessen abgebaut (kein Lesegerät, keine Abfrage,
// kein Fokus im Hintergrund) und baut sich beim Öffnen aus diesem Zustand wieder auf. Zurückgesetzt wird nur, wenn ein
// Treffer gewählt wurde (Suche abgeschlossen) oder der Begriff gelöscht wird; über einen Neustart der App hinaus
// bleibt nichts.

import { useSyncExternalStore } from 'react'
import type { SearchAction, SearchGroup, SearchHit, SearchScope } from './search'

export interface SearchResults {
  group: SearchGroup
  hits: SearchHit[]
}

export interface SearchState {
  q: string
  scope: SearchScope
  /** Treffer und der Begriff, für den sie gelten (null = noch nicht gesucht) */
  groups: SearchResults[]
  groupsFor: string | null
  /** Gruppen mit «alle zeigen» */
  expanded: ReadonlySet<SearchGroup>
  /** aufgeklappte Erfassungen je Tier-Treffer (key → Liste, null = lädt) */
  captures: ReadonlyMap<string, SearchAction[] | null>
}

const EMPTY: SearchState = { q: '', scope: 'alles', groups: [], groupsFor: null, expanded: new Set(), captures: new Map() }

let state: SearchState = EMPTY
const listeners = new Set<() => void>()
const set = (patch: Partial<SearchState>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

export const getSearchState = (): SearchState => state

/** Neuer Begriff: aufgeklappte Gruppen gelten nicht mehr. */
export function setSearchQuery(q: string): void {
  if (q === state.q) return
  set({ q, expanded: new Set() })
}

/** Anderer Bereich: aufgeklappte Gruppen gelten nicht mehr. */
export function setSearchScope(scope: SearchScope): void {
  if (scope === state.scope) return
  set({ scope, expanded: new Set() })
}

/** Treffer für einen Begriff ablegen (ältere Antworten nach einem neueren Begriff werden vom Aufrufer verworfen). */
export function setSearchResults(q: string, groups: SearchResults[]): void {
  set({ groups, groupsFor: q })
}

/** Liegen für diesen Begriff schon Treffer vor? Dann beim Wiederöffnen nicht neu suchen. */
export function hasResultsFor(q: string): boolean {
  return state.groupsFor === q
}

export function expandSearchGroup(group: SearchGroup): void {
  set({ expanded: new Set(state.expanded).add(group) })
}

export function updateSearchCaptures(fn: (m: ReadonlyMap<string, SearchAction[] | null>) => ReadonlyMap<string, SearchAction[] | null>): void {
  const next = fn(state.captures)
  if (next !== state.captures) set({ captures: next })
}

/** Suche abgeschlossen (Treffer gewählt): beim nächsten Öffnen leer. */
export function resetSearch(): void {
  if (state === EMPTY) return
  state = EMPTY
  listeners.forEach((l) => l())
}

/** Ungesicherter Inhalt, den man wiederfinden soll (Punkt an der Lupe). */
export function searchHasDraft(s: SearchState = state): boolean {
  return s.q.trim() !== ''
}

export function useSearchState(): SearchState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

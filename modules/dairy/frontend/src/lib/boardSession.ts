// Flüchtiger Zustand des Dashboards (pages/Board.tsx) je Tab: Suchtext, aufgeklappte Karten, Auswahl, Scroll-Positionen.
// Wer eine Tier-Info öffnet und zurückkommt, findet die Seite wie verlassen. Im sessionStorage (gilt für diesen Tab, bis er
// geschlossen wird), damit ein neuer Tab oder ein neuer Tag nicht mit altem Suchtext beginnt. Dauerhafte Einstellungen
// (Sortierung, Spalten, Filtervorschläge, Kartenfelder) stehen weiter im localStorage, siehe lib/boardViews.ts.

export interface BoardSession {
  /** Text im Suchfeld (auch die Formeln der Filter «nur zeigen») */
  text: string
  /** Formel, für die die eigene Sortierung den Vorschlag übersteuert (core/query/useListQuery) */
  sortOverridden: string | null
  /** Werkzeuge am Handy aufgeklappt */
  toolsOpen: boolean
  /** aufgeklappte Karten, Schlüssel «<Spalte>:<Tier>» */
  open: string[]
  /** gewählte Karten (Tier-IDs) */
  selected: string[]
  /** Scrollhöhe der Seite */
  scrollY: number
  /** waagrechte Position der Spaltenleiste (am Handy: die gewählte Spalte) */
  scrollX: number
  /** Ziel beim Verlassen war eine Tier-Seite (Tier-Info, Tierdetail) */
  leftToAnimal: boolean
}

export const EMPTY_SESSION: BoardSession = { text: '', sortOverridden: null, toolsOpen: false, open: [], selected: [], scrollY: 0, scrollX: 0, leftToAnimal: false }

const sessionKey = (moduleKey: string) => `${moduleKey}_board_session`

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const position = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0)

/** Gespeicherten Inhalt lesen; Fehlendes oder Kaputtes fällt auf die Vorgabe. */
export function parseBoardSession(raw: string | null): BoardSession {
  if (!raw) return EMPTY_SESSION
  try {
    const d = JSON.parse(raw) as Record<string, unknown> | null
    if (!d || typeof d !== 'object' || Array.isArray(d)) return EMPTY_SESSION
    return {
      text: typeof d.text === 'string' ? d.text : '',
      sortOverridden: typeof d.sortOverridden === 'string' ? d.sortOverridden : null,
      toolsOpen: d.toolsOpen === true,
      open: strings(d.open),
      selected: strings(d.selected),
      scrollY: position(d.scrollY),
      scrollX: position(d.scrollX),
      leftToAnimal: d.leftToAnimal === true,
    }
  } catch {
    return EMPTY_SESSION
  }
}

type Store = Pick<Storage, 'getItem' | 'setItem'>
const browser = (): Store | null => {
  try {
    return sessionStorage
  } catch {
    return null
  }
}

export function readBoardSession(moduleKey: string, store: Store | null = browser()): BoardSession {
  try {
    return parseBoardSession(store?.getItem(sessionKey(moduleKey)) ?? null)
  } catch {
    return EMPTY_SESSION
  }
}

/** Teile ändern, den Rest behalten. */
export function writeBoardSession(moduleKey: string, patch: Partial<BoardSession>, store: Store | null = browser()): void {
  if (!store) return
  try {
    store.setItem(sessionKey(moduleKey), JSON.stringify({ ...readBoardSession(moduleKey, store), ...patch }))
  } catch {
    // voll oder gesperrt: dann eben ohne
  }
}

/** Führt die Adresse zu einer Tier-Seite der Milchmodule (lib/animalLinks.ts)? */
export function isAnimalPath(pathname: string, moduleKey: string): boolean {
  return pathname === `/${moduleKey}/tierinfo` || pathname.startsWith(`/${moduleKey}/tiere/`)
}

/** Was beim Öffnen des Dashboards gilt.
 * - Sprung mit Parametern in der Adresse (?gruppe=…&tier=…): die Adresse hat Vorrang, die Seite beginnt frisch.
 * - Suchtext, Werkzeuge, aufgeklappte Karten: sonst immer wie verlassen (sichtbar, mit einem Tipp gelöst).
 * - Scroll-Positionen und Auswahl: nur beim Zurückkommen (Browser-Zurück oder zuletzt zu einer Tier-Seite gegangen),
 *   sonst oben und ohne Auswahl. */
export function sessionToRestore(saved: BoardSession, opts: { addressJump: boolean; navigationPop: boolean }): BoardSession {
  if (opts.addressJump) return EMPTY_SESSION
  const back = opts.navigationPop || saved.leftToAnimal
  return {
    ...saved,
    selected: back ? saved.selected : [],
    scrollY: back ? saved.scrollY : 0,
    scrollX: back ? saved.scrollX : 0,
    leftToAnimal: false,
  }
}

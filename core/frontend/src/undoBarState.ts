// Wann die schwarze Rückgängig-Leiste (UndoBar.tsx) zu sehen ist. Rein, damit es sich testen lässt.
//
// Regel: Die Leiste erscheint nach einer Änderung und bleibt, solange man auf demselben Bildschirm bleibt. Weg ist sie
// beim nächsten Schritt, der keine Änderung ist: Seitenwechsel oder ✕. Eine neue Änderung ersetzt den Inhalt.
// Wechselt die Seite unmittelbar nach dem Speichern von selbst (Formular speichert und springt zur Liste), gehört das
// noch zur Änderung (Gnadenfrist), sonst wäre die Leiste weg, bevor man sie sieht.

/** So kurz nach einer Änderung zählt ein Seitenwechsel noch zur Änderung. */
export const NAVIGATE_GRACE_MS = 2500

export interface BarState {
  /** Schlüssel der Änderung, die die Leiste zeigt (Schritt + Anzahl Änderungen); null = nichts */
  key: string | null
  /** Seite, auf der die Leiste gilt */
  path: string | null
  /** Zeitpunkt der letzten Änderung */
  at: number
}

export const BAR_HIDDEN: BarState = { key: null, path: null, at: 0 }

export type BarEvent = { type: 'change'; key: string; path: string; now: number } | { type: 'navigate'; path: string; now: number } | { type: 'close' }

export function nextBarState(s: BarState, e: BarEvent): BarState {
  switch (e.type) {
    case 'change':
      return { key: e.key, path: e.path, at: e.now }
    case 'navigate':
      if (s.key == null || e.path === s.path) return s
      // Weiterleitung unmittelbar nach dem Speichern: Leiste folgt auf die neue Seite
      if (e.now - s.at <= NAVIGATE_GRACE_MS) return { ...s, path: e.path }
      return BAR_HIDDEN
    case 'close':
      return BAR_HIDDEN
  }
}

/** Schlüssel des Schritts, der gerade gezeigt würde, und ob er noch gilt. */
export function stepKey(step: { id: number; changes: { length: number } }): string {
  return `${step.id}:${step.changes.length}`
}

/** Sichtbar, wenn der Zustand den aktuell letzten Schritt meint und dieser nicht zurückgenommen ist. */
export function barVisible(s: BarState, last: { id: number; changes: { length: number }; undone: boolean } | undefined): boolean {
  return !!last && !last.undone && s.key != null && s.key === stepKey(last)
}

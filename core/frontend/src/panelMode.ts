// Steht ein Seitenfenster der Kopfzeile neben dem Inhalt (PC) oder deckt es ihn ganz (Handy)? SidePanel.tsx ist ab
// sm (640 px) schmaler als die Seite. Für Ansichten, die am PC zuerst als Seitenfenster und am Handy direkt gross
// aufgehen (Tracking), zählt zusätzlich die Bedienung: ein Handy quer im Traktor ist breiter als 640 px, wird aber mit
// dem Finger bedient und soll wie bisher die grosse Ansicht bekommen.

import { useSyncExternalStore } from 'react'

/** Breite, ab der SidePanel neben dem Inhalt steht (Tailwind sm). */
export const PANEL_BESIDE_MIN_PX = 640
const QUERY = `(min-width: ${PANEL_BESIDE_MIN_PX}px) and (hover: hover) and (pointer: fine)`

/** Reine Regel (für Tests): Seitenfenster nur bei genug Breite und Maus/Touchpad. */
export function panelBesideContent(widthPx: number, finePointer: boolean): boolean {
  return widthPx >= PANEL_BESIDE_MIN_PX && finePointer
}

/** Jetzt, im Browser. Ohne matchMedia (Tests, alte Browser): Handy-Verhalten. */
export function isPanelBesideContent(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(QUERY).matches
}

function subscribe(l: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => undefined
  const mq = window.matchMedia(QUERY)
  mq.addEventListener('change', l)
  return () => mq.removeEventListener('change', l)
}

/** Hook: true am PC (Seitenfenster neben dem Inhalt), false am Handy/Tablet. */
export function usePanelBesideContent(): boolean {
  return useSyncExternalStore(subscribe, isPanelBesideContent, () => false)
}

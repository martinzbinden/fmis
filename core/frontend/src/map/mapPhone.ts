// Reine Hilfen der Kartenseiten am Handy (MapShell.tsx): wann die bildschirmfüllende Ansicht gilt, Zahl am Knopf
// «Ebenen», Texte zum Standort, Rand beim Einpassen. Geprüft in mapPhone.test.ts.

import { useSyncExternalStore } from 'react'

/** Karte füllt den Bildschirm: unter sm (640 px), dazu Handys im Querformat (niedrig, Finger, höchstens 960 px breit).
 * Tablets bleiben bei der Ansicht wie am PC, auch wenn die Tastatur die Höhe verkleinert. */
export const PHONE_MAP_QUERY = '(max-width: 639.98px), (pointer: coarse) and (max-height: 500px) and (max-width: 960px)'

export function isPhoneMap(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(PHONE_MAP_QUERY).matches
}

function subscribe(l: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => undefined
  const mq = window.matchMedia(PHONE_MAP_QUERY)
  mq.addEventListener('change', l)
  return () => mq.removeEventListener('change', l)
}

/** Hook: true, wenn die Karte den Bildschirm füllen soll. */
export function usePhoneMap(): boolean {
  return useSyncExternalStore(subscribe, isPhoneMap, () => false)
}

/** Wie viele Einstellungen weichen vom Standard ab? (Zahl am Knopf «Ebenen»). Nur Schlüssel des Standards zählen. */
export function countChanges<T extends Record<string, unknown>>(current: T, standard: { [K in keyof T]: T[K] }): number {
  return (Object.keys(standard) as (keyof T)[]).filter((k) => current[k] !== standard[k]).length
}

/** Meldung, wenn der Standort nicht bestimmt werden kann (GeolocationPositionError.code; 0 = Gerät kann es nicht). */
export function locateErrorText(code: number | undefined): string {
  if (code === 1) return 'Standort nicht freigegeben: in den Einstellungen des Browsers für diese Seite erlauben.'
  if (code === 2) return 'Kein Standort: kein GPS-Empfang.'
  if (code === 3) return 'Standort nicht rechtzeitig gefunden. Draussen nochmals versuchen.'
  return 'Dieses Gerät liefert keinen Standort.'
}

/** Rand beim Einpassen (fitBounds): am Handy bleibt unten Platz für die Aufgaben-Knöpfe. */
export function fitPadding(phone: boolean, pad = 24): { paddingTopLeft: [number, number]; paddingBottomRight: [number, number] } {
  return phone ? { paddingTopLeft: [16, 16], paddingBottomRight: [16, 80] } : { paddingTopLeft: [pad, pad], paddingBottomRight: [pad, pad] }
}

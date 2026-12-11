// Karte als Schicht über der laufenden Ansicht (Kopf und Masken): die Ansicht darunter bleibt eingehängt, Eingaben, Scroll-
// positionen und offene Dialoge bleiben erhalten. Beim Öffnen kommt ein History-Eintrag dazu, damit «Zurück» nur die Karte
// schliesst. Eine Maske mit Parzellenwahl meldet sich hier an (`wahlSetzen`), dann wählt ein Tipp in der Karte Parzellen
// an/ab, statt zur Übersicht zu springen.
import type { Parcel } from '../types'

export interface KartenWahl {
  parcels: Parcel[]
  gewaehlt: string[]
  umschalten: (p: Parcel, an: boolean) => void
}

let offen = false
let danach: (() => void) | null = null
let wahl: KartenWahl | null = null
const abos = new Set<() => void>()
const melden = () => abos.forEach((l) => l())

export const kartenOffen = () => offen
export const kartenWahlStand = () => wahl
export function kartenAbonnieren(l: () => void): () => void {
  abos.add(l)
  return () => abos.delete(l)
}

export function wahlSetzen(w: KartenWahl | null): void {
  wahl = w
  melden()
}

export function kartenOeffnen(): void {
  if (offen) return
  try {
    history.pushState({ ...(history.state ?? {}), kartenSchicht: true }, '')
  } catch {
    // ohne History-Eintrag: Zurück verlässt dann die Seite, die Karte lässt sich trotzdem schliessen
  }
  offen = true
  melden()
}

/** Schliesst die Karte (wie «Zurück»); `nachher` läuft, sobald sie zu ist (z. B. zur Übersicht wechseln). */
export function kartenSchliessen(nachher?: () => void): void {
  if (!offen) return
  danach = nachher ?? null
  if (history.state?.kartenSchicht) history.back()
  else beenden()
}

function beenden() {
  if (!offen) return
  offen = false
  melden()
  const d = danach
  danach = null
  d?.()
}

if (typeof window !== 'undefined') window.addEventListener('popstate', beenden)

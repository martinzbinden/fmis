// Anfrage «zeige diese Parzelle in der Übersicht und öffne die Kürzelleiste für heute» (GPS-Knopf, Karte). Die Seite
// «Übersicht» nimmt die Anfrage entgegen, sobald sie geladen ist. Nur im Speicher, nichts wird gespeichert.

export interface ParzellenAnfrage {
  id: string
  nr: number
}

let anfrage: ParzellenAnfrage | null = null
let zaehler = 0
const abos = new Set<() => void>()

export const anfrageStand = () => anfrage
export function anfrageAbonnieren(l: () => void): () => void {
  abos.add(l)
  return () => abos.delete(l)
}
export function parzelleAnfragen(id: string): void {
  anfrage = { id, nr: ++zaehler }
  abos.forEach((l) => l())
}
export function anfrageErledigt(nr: number): void {
  if (anfrage?.nr !== nr) return
  anfrage = null
  abos.forEach((l) => l())
}

// Ziele für Tier-Links (Milchmodule). Überall gleich: die TVD-Nummer eines Tiers führt zur Tier-Info
// (Komponente AnimalTag/TvdNr im Kern), die Tier-Info weiter zum Tierdetail.

/** Tier-Info eines Tiers (Kurzansicht, auch fürs Handy). Absolut, damit es von jeder Seite aus stimmt. */
export function tierInfoPath(moduleKey: string, id: string): string {
  return `/${moduleKey}/tierinfo?tier=${encodeURIComponent(id)}`
}

/** Tierdetail (alle Abschnitte), optional mit Anker («journal», «abstammung» …). */
export function tierDetailPath(moduleKey: string, id: string, anchor?: string): string {
  return `/${moduleKey}/tiere/${encodeURIComponent(id)}${anchor ? `#${anchor}` : ''}`
}

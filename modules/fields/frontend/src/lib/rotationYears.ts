// Jahre der Fruchtfolge-Seite: Auswahl des Jahres (?jahr= in der URL) und
// «deklarierte» Jahre. Ein Jahr ist für einen Betrieb deklariert (gesperrt),
// sobald es dort mindestens eine Zeile aus dem GELAN-Import gibt. Geplante
// Zeilen in einem solchen Jahr sind überholt: der Import gilt, die Planung
// zählt nirgends mehr mit (ÖLN-Check, Anbaupausen, Vorfruchtwerte, Zeitstrahl,
// Rapport) und lässt sich nur noch löschen.

export interface YearDecl {
  farm_id: string
  jahr: number
  source: 'import' | 'plan'
}

export const lockKey = (farmId: string, jahr: number) => `${farmId}|${jahr}`

/** Deklarierte Jahre je Betrieb als Set `${farm_id}|${jahr}`. */
export function lockedYears(declarations: YearDecl[]): Set<string> {
  const out = new Set<string>()
  for (const d of declarations) if (d.source === 'import') out.add(lockKey(d.farm_id, d.jahr))
  return out
}

/** Geplante Zeile in einem deklarierten Jahr: überholt, der Import gilt. */
export function isSupersededPlan(d: YearDecl, locked: Set<string>): boolean {
  return d.source === 'plan' && locked.has(lockKey(d.farm_id, d.jahr))
}

/** Deklarationen ohne überholte Planungen — Grundlage aller Auswertungen. */
export function effectiveDeclarations<T extends YearDecl>(declarations: T[], locked: Set<string> = lockedYears(declarations)): T[] {
  return declarations.filter((d) => !isSupersededPlan(d, locked))
}

/** Alle Jahre mit Deklarationen, aufsteigend. */
export function declarationYears(declarations: { jahr: number }[]): number[] {
  return [...new Set(declarations.map((d) => d.jahr))].sort((a, b) => a - b)
}

/** Gewähltes Jahr: aus der URL, falls es Daten dafür gibt; sonst das laufende
 * Kalenderjahr, falls Daten; sonst das jüngste Jahr mit Daten. */
export function pickYear(years: number[], param: string | null, current: number = new Date().getFullYear()): number | null {
  if (years.length === 0) return null
  const p = param != null && /^\d{4}$/.test(param.trim()) ? Number(param) : null
  if (p != null && years.includes(p)) return p
  if (years.includes(current)) return current
  return years[years.length - 1]
}

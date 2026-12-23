// Blättern in der Tier-Info über dem Dashboard (components/BoardAnimalOverlay.tsx): Nachbarn eines Tiers in seiner
// Spalte, in der sichtbaren Reihenfolge (nach Filter und Sortierung).

export interface Neighbors {
  /** Stelle in der Spalte ab 1; null = Tier steht nicht (mehr) darin */
  position: number | null
  total: number
  prev: string | null
  next: string | null
}

/** `before`: Reihenfolge, als das Tier zuletzt in der Spalte stand. Verlässt es sie, während sein Blatt offen ist
 * (Gruppenwechsel, Vormerken bei aktivem Filter), geht es von dort aus weiter; sonst gibt es keine Nachbarn. */
export function columnNeighbors(ids: readonly string[], id: string, before: readonly string[] = []): Neighbors {
  const i = ids.indexOf(id)
  if (i >= 0) return { position: i + 1, total: ids.length, prev: ids[i - 1] ?? null, next: ids[i + 1] ?? null }
  const k = before.indexOf(id)
  if (k < 0) return { position: null, total: ids.length, prev: null, next: null }
  const still = new Set(ids)
  return {
    position: null,
    total: ids.length,
    prev: before.slice(0, k).reverse().find((x) => still.has(x)) ?? null,
    next: before.slice(k + 1).find((x) => still.has(x)) ?? null,
  }
}

/** Adresse des offenen Blatts: ?info=<Tier>&spalte=<Spaltenschlüssel>. Nicht ?tier=, das hebt ein Tier hervor (Sprung). */
export const INFO_PARAM = 'info'
export const COLUMN_PARAM = 'spalte'

/** Adresse mit offenem Blatt; ohne `column` bleibt die Spalte (Blättern, Links zu Verwandten). */
export function withInfo(params: URLSearchParams, animalId: string, column?: string): URLSearchParams {
  const next = new URLSearchParams(params)
  next.set(INFO_PARAM, animalId)
  if (column) next.set(COLUMN_PARAM, column)
  return next
}

export function withoutInfo(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params)
  next.delete(INFO_PARAM)
  next.delete(COLUMN_PARAM)
  return next
}

/** Führt ein Link auf dasselbe Dashboard mit offenem Blatt? Dann das Tier, sonst null (Link geht seinen Weg). */
export function infoLinkTarget(href: string, base: string): string | null {
  try {
    const to = new URL(href, base)
    const here = new URL(base)
    return to.origin === here.origin && to.pathname === here.pathname ? to.searchParams.get(INFO_PARAM) : null
  } catch {
    return null
  }
}

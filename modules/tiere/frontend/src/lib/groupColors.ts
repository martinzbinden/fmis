// Farbe und Kürzel der Tiergruppen wie im Raster des Wiesenjournals (AGFF 0.66, Herdenfarben). Palette, Zuteilung und
// Kürzel kommen unverändert aus dem gespiegelten AGFF-Journal (agff/lib/herdenFarben.ts); hier nur die Abbildung der
// Gruppen auf dessen Herden, gleich wie die Brücke (wiesenjournal agff/fmis/abbildung.ts: herdenVonTiere), damit die
// automatische Farbe und das Kürzel hier dieselben sind wie im Journal.

import { herdenMarken, type HerdeMarke } from '@fmis/wiesenjournal/agff/lib/herdenFarben'
import type { Herde } from '@fmis/wiesenjournal/agff/types'
import type { HerdGroup } from '../types'

export { FARB_SCHLUESSEL, HERDEN_FARBEN, istFarbe, type HerdeMarke, type HerdenFarbe } from '@fmis/wiesenjournal/agff/lib/herdenFarben'

/** Marke (Farbe, Kürzel) je Gruppe; alle nicht gelöschten Gruppen zählen mit (wie im Journal). */
export function groupMarks(groups: readonly Pick<HerdGroup, 'id' | 'name' | 'sort_order' | 'active' | 'color' | 'deleted_at'>[]): Map<string, HerdeMarke> {
  const herden = groups
    .filter((g) => !g.deleted_at)
    .map((g) => ({ id: g.id, name: g.name, sort_order: g.sort_order, aktiv: g.active, farbe: g.color ?? null }) as Herde)
  return herdenMarken(herden)
}

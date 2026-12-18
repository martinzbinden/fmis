// «Milch gegen Futter» je Tier (lib/milkFeed.ts MILK_FEED_SPEC, hooks/useCalcSet.ts): eingebaute Vorgaben ← Grundwert
// der Tierart ← Abweichung der Tiergruppe. Gilt auf allen Geräten; Werte, die bis 12.2026 nur auf diesem Gerät galten,
// werden einmal übernommen.

import type { HerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import type { Species } from '../lib/fertility'
import { MILK_FEED_SPEC, type MilkFeedSettings } from '../lib/milkFeed'
import { useCalcSet, type CalcSet } from './useCalcSet'

export { herdSpeciesOf } from './useCalcSet'

export type MilkFeedSource = CalcSet<MilkFeedSettings>

/** `calc` aus useHerdCalc der Seite (mit `members`, wo je Tier gerechnet wird). */
export function useMilkFeed(moduleKey: string, species: Species, calc: HerdCalc): MilkFeedSource {
  return useCalcSet(MILK_FEED_SPEC, moduleKey, species, calc)
}

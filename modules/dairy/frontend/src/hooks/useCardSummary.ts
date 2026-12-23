import { useMemo } from 'react'
import { animalSummary, type SummaryInput } from '../lib/animalSummary'
import type { BoardCard } from '../lib/board'
import { cardSummary, type CardSummaryModel } from '../lib/cardSummary'

export interface CardSummarySource extends Pick<SummaryInput, 'species' | 'today' | 'calving' | 'series' | 'milkingsPerDay' | 'thresholds' | 'gainLimits' | 'rules' | 'lamb' | 'pedigreeIndex'> {
  card: BoardCard
  ctx: SummaryInput['ctx'] | undefined
  /** trocken (auch aus dem Trockenstellen) */
  dry: boolean
  slaughterValue: number | null
  offspring: number
}

const NO_CHECKS: SummaryInput['checks'] = []

/** Kurzfassung einer Karte; rechnet nur neu, wenn sich Daten dieses Tiers ändern. null: Karte zeigt Felder.
 * Behandlungen, Klauen und einzelne Untersuchungen lädt das Dashboard nicht: sie stehen in der Tier-Info. */
export function useCardSummary(src: CardSummarySource | null): CardSummaryModel | null {
  const s = src
  return useMemo(() => {
    if (!s || !s.ctx) return null
    const card = s.dry && !s.card.dry ? { ...s.card, dry: true } : s.card
    const summary = animalSummary({
      species: s.species,
      today: s.today,
      card,
      ctx: s.ctx,
      inactive: false,
      calving: s.calving,
      series: s.series,
      milkingsPerDay: s.milkingsPerDay,
      thresholds: s.thresholds,
      gainLimits: s.gainLimits,
      rules: s.rules,
      checks: NO_CHECKS,
      lamb: s.lamb,
      weight: card.weight ?? null,
      pedigreeIndex: s.pedigreeIndex,
      lastTreatment: null,
      withdrawal: false,
      claw: undefined,
      hasPedigree: false,
    })
    return cardSummary(summary, { card, slaughterValue: s.slaughterValue, offspring: s.offspring })
    // `src` selbst ist bei jedem Rendern neu
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s == null, s?.card, s?.ctx, s?.dry, s?.species, s?.today, s?.calving, s?.series, s?.milkingsPerDay, s?.thresholds, s?.gainLimits, s?.rules, s?.lamb, s?.pedigreeIndex, s?.slaughterValue, s?.offspring])
}

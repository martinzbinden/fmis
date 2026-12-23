// Kurzfassung der Dashboard-Karte (components/animalInfo/CardSummary.tsx): aus der Zusammenfassung eines Tiers
// (lib/animalSummary.ts, dieselbe wie in der Tier-Info) das Wichtigste seiner Lebensphase für wenige Zeilen.

import type { ChartTipData } from '@fmis/core/chartTip'
import type { AnimalPhase, AnimalSummary, Headline, IndexInfo, LabValue, MilkModel, Tone, WeightModel } from './animalSummary'
import { choiceValue, type BoardCard } from './board'
import { preselectionLabel, type Preselection } from './lambRecommendation'
import type { LitterInfo } from './milkRowInfo'

/** Grosse Zahl mit zwei kleinen Zeilen daneben */
export interface CardFigure {
  text: string
  lines: string[]
  tone: Tone
  tip: ChartTipData | null
}

export interface CardSummaryModel {
  phase: AnimalPhase
  figure: CardFigure | null
  /** statt der Zahl, z.B. «noch nicht gewogen» */
  missing: string | null
  index: IndexInfo | null
  curve: MilkModel['curve']
  /** Zellzahl, Fett, Eiweiss der letzten Prüfung mit Labor */
  lab: { values: LabValue[]; when: string; tip: ChartTipData } | null
  /** Gewichtsverlauf (nur Jungtiere) */
  growth: { curve: NonNullable<WeightModel['curve']>; tip: ChartTipData } | null
  gain: WeightModel['gain']
  young: { litter: LitterInfo | null; text: string } | null
  /** Status und Termin, bei galten Tieren steht er gross oben */
  repro: Headline | null
  facts: string[]
  choice: { key: string; label: string } | null
  /** das Gewicht steht auf der Karte (beim Sortieren nach Gewicht keine zweite Zeile) */
  showsWeight: boolean
}

export interface CardSummaryExtras {
  card: Pick<BoardCard, 'choice' | 'lastBirth' | 'ageMonths' | 'breedingValue' | 'breedingEstimate'>
  /** geschätzter Schlachtwert nach Abzügen (Fr.), wenn das Dashboard ihn schon rechnet */
  slaughterValue: number | null
  /** Junge mit diesem Vater aus Geburten im Betrieb */
  offspring: number
}

const LAB_KEYS: LabValue['key'][] = ['scc', 'fat', 'protein']
const kg = (v: number) => `${Math.round(v * 10) / 10} kg`
const whole = (v: number) => Math.round(v).toLocaleString('de-CH')

const headlineFigure = (h: Headline): CardFigure => ({ text: h.text, lines: h.sub?.split(' · ') ?? [], tone: h.tone, tip: null })
const weightFigure = (w: WeightModel): CardFigure => ({ text: w.kg, lines: w.when.split(' · '), tone: 'neutral', tip: w.tip })

/** Junge: die Symbole zeigen alle, der Text nur, wer noch Milch bekommt (sonst alles, z.B. «2 abgesetzt»). */
function youngLine(y: AnimalSummary['young']): CardSummaryModel['young'] {
  if (!y || (!y.litter && !y.text)) return null
  const parts = y.text.split(' · ')
  const onMilk = parts.filter((p) => /saug|Eimer/.test(p))
  return { litter: y.litter, text: (onMilk.length ? onMilk : parts).join(' · ') }
}

export function cardSummary(s: AnimalSummary, x: CardSummaryExtras): CardSummaryModel {
  const out: CardSummaryModel = { phase: s.phase, figure: null, missing: null, index: s.index, curve: null, lab: null, growth: null, gain: null, young: null, repro: s.repro.headline, facts: [], choice: null, showsWeight: false }
  const weight = () => {
    if (!s.weight) return
    out.figure = weightFigure(s.weight)
    out.gain = s.weight.gain
    out.showsWeight = true
  }
  switch (s.phase) {
    case 'laktierend': {
      const last = s.milk?.last
      if (last) out.figure = { text: kg(last.kg), lines: [last.perMilking ? 'je Melkung' : 'je Tag', last.when], tone: 'neutral', tip: null }
      else out.missing = 'noch nicht gewogen'
      out.curve = s.milk?.curve ?? null
      const lab = s.milk?.lab
      const values = lab?.values.filter((v) => LAB_KEYS.includes(v.key)) ?? []
      if (lab && values.length) out.lab = { ...lab, values }
      out.young = youngLine(s.young)
      break
    }
    case 'galt': {
      if (out.repro) out.figure = headlineFigure(out.repro)
      out.repro = null
      const l = s.lactations
      if (l?.last) out.facts.push(`${l.last.number}. Lakt. ${whole(l.last.milkKg)} kg${l.last.days ? ` in ${l.last.days} T.` : ''}`)
      if (l?.scc12m) out.facts.push(`Zellzahl Ø ${l.scc12m}`)
      out.young = youngLine(s.young)
      break
    }
    case 'aufzucht':
      weight()
      if (!out.figure && out.repro) {
        out.figure = headlineFigure(out.repro)
        out.repro = null
      }
      if (x.slaughterValue != null) out.facts.push(`Schlachtwert ≈ ${whole(x.slaughterValue)} Fr.`)
      break
    case 'jungtier': {
      weight()
      if (!out.figure) out.missing = 'noch nicht gewogen'
      if (s.weight?.curve) out.growth = { curve: s.weight.curve, tip: s.weight.tip }
      if (s.rearing) out.facts.push(s.rearing.state === 'eimer' ? 'am Eimer' : s.rearing.text)
      const c = choiceValue(x.card)
      if (c) out.choice = { key: c, label: c === 'offen' ? 'Zucht offen' : (preselectionLabel(c as Preselection) ?? c) }
      break
    }
    case 'maennlich': {
      weight()
      const { breedingValue: bv, breedingEstimate: e } = x.card
      const zw = bv != null ? String(Math.round(bv)) : e ? `≈ ${Math.round(e.value)}` : null
      if (zw && out.figure) out.facts.push(`Zuchtwert ${zw}`)
      else if (zw) out.figure = { text: zw, lines: bv != null ? ['Zuchtwert'] : ['Zuchtwert', 'Schätzung'], tone: 'neutral', tip: null }
      if (x.offspring > 0) out.facts.push(`${x.offspring} ${x.offspring === 1 ? 'Junges' : 'Junge'} im Betrieb`)
    }
  }
  return out
}

/** Junge je Vater aus den Geburten im Betrieb (Schlüssel animalKey) */
export function offspringBySire(contexts: Iterable<{ births: { sire_key: string | null; offspring: unknown[] }[] }>): Map<string, number> {
  const m = new Map<string, number>()
  for (const c of contexts) for (const b of c.births) if (b.sire_key) m.set(b.sire_key, (m.get(b.sire_key) ?? 0) + b.offspring.length)
  return m
}

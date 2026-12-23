// Zusammenfassung eines Tiers nach Lebensphase (Tier-Info, pages/AnimalInfo.tsx; Bausteine components/animalInfo/).
// Reines Modell aus geladenen Daten: Grundlage ist die Karte des Dashboards (lib/board.ts buildCards), damit Tier-Info
// und Gruppenkarten dieselben Zahlen zeigen. Lädt nichts, kennt kein React.

import type { ChartTipData } from '@fmis/core/chartTip'
import { breedingBadge, litterOfCard, type BoardCard, type ServiceRules } from './board'
import { agoShort, currentSample, dmy, dmShort, dueInfo, gainSinceText, growthInfo, kgText, lambCurveTip, milkCurvePoints, milkCurveTip, sparkTip, weightTip, type MilkCurvePoint } from './cardInfo'
import { cardProfile } from './cardProfiles'
import { METHOD_LABEL as WEIGHT_METHOD } from './carcassValue'
import type { ClawStatus } from './clawHealth'
import { fmtCells, sccTestLimit, type CullingReason, type CullingThresholds } from './culling'
import type { Species } from './fertility'
import { daysBetween, fmtAge } from './format'
import type { AnimalContext, LastLactation } from './herdContext'
import { gainLevel, type GainLevel, type GainLimits } from './lambGainLimits'
import type { Lamb } from './lambs'
import type { TrendDirection } from './lactationTrend'
import type { MilkSample } from './milkFeed'
import type { LitterInfo } from './milkRowInfo'
import { dayMonth, inDays, reproMarks, servicePlan, type ReproCheck, type ReproMark } from './reproTimeline'
import type { CardWeight } from './weights'

/** Lebensphase. Einteilung der Karten (lib/cardProfiles.ts), mit einer Ausnahme: ein weibliches Schaf ab 12 Monaten ohne
 * Geburt steht dort unter «galt», hier wie das Rind unter «aufzucht» (Gewicht statt Laktationen). */
export type AnimalPhase = 'laktierend' | 'galt' | 'aufzucht' | 'jungtier' | 'maennlich'

type PhaseCard = Parameters<typeof cardProfile>[0]

export function animalPhase(c: PhaseCard, species: Species): AnimalPhase {
  const p = cardProfile(c, species)
  if (p === 'lamm') return 'jungtier'
  if (p === 'bock') return 'maennlich'
  if (p === 'rind') return 'aufzucht'
  if (p === 'galt' && !c.lastBirth && !c.lactationStart && !c.parity && !c.lactationNumber) return 'aufzucht'
  return p
}

export type SummaryBlock = 'milch' | 'laktationen' | 'fortpflanzung' | 'junge' | 'gewicht' | 'aufzucht' | 'schlachtwert' | 'zucht'

/** Reihenfolge der Blöcke je Phase; ein Block ohne Angaben fällt weg. */
const PHASE_BLOCKS: Record<AnimalPhase, SummaryBlock[]> = {
  laktierend: ['milch', 'junge', 'fortpflanzung'],
  galt: ['fortpflanzung', 'laktationen', 'junge'],
  aufzucht: ['gewicht', 'fortpflanzung', 'schlachtwert'],
  jungtier: ['gewicht', 'aufzucht'],
  maennlich: ['gewicht', 'zucht'],
}

export function summaryBlocks(phase: AnimalPhase, species: Species): SummaryBlock[] {
  return PHASE_BLOCKS[phase].filter((b) => b !== 'schlachtwert' || species === 'cattle')
}

export type Tone = 'good' | 'bad' | 'info' | 'unsure' | 'neutral'

export interface StatusMark {
  key: string
  label: string
  tone: Tone
  title: string
}

export interface LabValue {
  key: 'scc' | 'fat' | 'protein' | 'urea'
  label: string
  value: string
  /** über der Schwelle (Zellzahl) */
  high: boolean
}

export interface IndexInfo {
  value: number | null
  tone: Tone
  trend: TrendDirection | null
  tip: ChartTipData
}

export interface MilkModel {
  /** letzte Wägung dieser Laktation */
  last: { kg: number; perMilking: boolean; when: string } | null
  curve: { points: MilkCurvePoint[]; untilDay: number | null; tip: ChartTipData } | null
  /** letzte Prüfung mit Labor dieser Laktation; null = keine */
  lab: { values: LabValue[]; when: string; tip: ChartTipData } | null
}

export interface LactationsModel {
  levels: BoardCard['levels']
  scc: BoardCard['sccLevels']
  tip: ChartTipData
  last: LastLactation | null
  scc12m: string | null
}

export interface YoungModel {
  litter: LitterInfo | null
  /** «2 saugen · 1 Eimer · 1 abgesetzt» */
  text: string
  /** «total 7 in 4 Würfen» */
  total: string | null
}

export interface RearingModel {
  state: 'saugt' | 'eimer' | 'abgesetzt' | null
  text: string
}

export interface WeightModel {
  kg: string
  /** «Messband · vor 3 T.» */
  when: string
  gain: { text: string; since: string; level: GainLevel | null } | null
  curve: Pick<Lamb, 'birthDate' | 'birthWeight' | 'weights' | 'birthEstimate'> | null
  tip: ChartTipData
}

export interface Headline {
  text: string
  sub: string | null
  tone: Tone
}

export type IconKey = 'behandlung' | 'klauen' | 'abstammung' | 'gruende' | 'verlauf'
export interface IconState {
  key: IconKey
  /** 'leer' grau, 'normal' neutral, 'achtung' rot mit Zeichen */
  state: 'leer' | 'normal' | 'achtung'
  /** kurz unter dem Namen, z.B. «vor 12 T.», «MH 3», «2» */
  value: string | null
}

export interface AnimalSummary {
  phase: AnimalPhase
  blocks: SummaryBlock[]
  /** «4 J. 2 Mt.» */
  age: string
  /** «3. Lakt. · Tag 123» */
  lactation: string | null
  status: StatusMark[]
  index: IndexInfo | null
  milk: MilkModel | null
  lactations: LactationsModel | null
  young: YoungModel | null
  rearing: RearingModel | null
  weight: WeightModel | null
  repro: { headline: Headline | null; marks: ReproMark[] }
  reasons: CullingReason[]
  icons: IconState[]
}

export interface SummaryInput {
  species: Species
  today: string
  card: BoardCard
  ctx: Pick<AnimalContext, 'births' | 'matings' | 'performance' | 'lactationTests' | 'lastLactation'>
  inactive: boolean
  calving: string
  series: readonly MilkSample[] | undefined
  milkingsPerDay: number
  thresholds: CullingThresholds
  gainLimits: GainLimits
  /** «besamen ab» (nur Rindvieh); null = nicht rechnen */
  rules: ServiceRules | null
  /** Untersuchungen des Tiers */
  checks: ReproCheck[]
  /** Eintrag der Jungtierliste (bis 1 Jahr) */
  lamb: Lamb | null
  weight: CardWeight | null
  /** Index aus der Abstammung (Zuchtauswahl, Jungtiere) */
  pedigreeIndex: number | null
  /** letzter Eintrag Krankheit/Behandlung */
  lastTreatment: string | null
  /** laufende Absetzfrist (Milch oder Fleisch) */
  withdrawal: boolean
  claw: ClawStatus | undefined
  hasPedigree: boolean
}

const d1 = (v: number) => v.toFixed(1)
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export const indexTone = (v: number | null): Tone => (v == null ? 'neutral' : v < 95 ? 'bad' : v > 105 ? 'good' : 'neutral')

/** Marken im Kopf: Trächtigkeit bzw. Belegung und trocken. */
export function statusMarks(c: BoardCard, today: string): StatusMark[] {
  const out: StatusMark[] = []
  if (c.sex !== 'm' && c.sex !== 'k') {
    const b = breedingBadge(c, today)
    if (b)
      out.push({
        key: b.kind,
        title: b.title,
        ...{
          traechtig: { label: '✓ trächtig', tone: 'good' as Tone },
          leer: { label: '✕ leer', tone: 'bad' as Tone },
          unsicher: { label: '? unsicher', tone: 'unsure' as Tone },
          belegt: { label: `♥ belegt ${b.days ?? ''} T.`, tone: 'info' as Tone },
        }[b.kind],
      })
    if (c.dry) out.push({ key: 'trocken', label: 'trocken', tone: 'neutral', title: 'trockengestellt' })
  }
  return out
}

/** Zeile über der Zeitachse: Termin, sonst «besamen ab», sonst der Befund. */
export function reproHeadline(c: BoardCard, species: Species, rules: ServiceRules | null, today: string): Headline | null {
  const due = dueInfo(c, species, today)
  if (due?.date) {
    const basis = c.pregnancy?.result === 'ja' ? 'trächtig' : 'belegt'
    return { text: due.overdue ? `überfällig ${-due.days!} T.` : inDays(due.days!), sub: `${dayMonth(due.date, today)} · ${basis}`, tone: due.overdue ? 'bad' : basis === 'trächtig' ? 'good' : 'info' }
  }
  const plan = servicePlan(c, species, rules, today)
  if (plan) {
    const n = daysBetween(today, plan.target)
    return {
      text: n <= 0 ? 'jetzt besamen' : `besamen ab ${dayMonth(plan.target, today)}`,
      sub: plan.firstCalvingMonths != null ? `kalbt frühestens mit ${plan.firstCalvingMonths} Mt.` : inDays(n),
      tone: n <= 0 ? 'bad' : 'info',
    }
  }
  const badge = breedingBadge(c, today)
  if (badge?.kind === 'traechtig') return { text: 'trächtig', sub: 'ohne Termin', tone: 'good' }
  if (badge?.kind === 'leer') return { text: 'leer', sub: c.pregnancy ? `untersucht ${dayMonth(c.pregnancy.date, today)}` : null, tone: 'bad' }
  if (badge) return null
  return { text: 'nicht belegt', sub: null, tone: 'neutral' }
}

function labOf(i: SummaryInput): MilkModel['lab'] {
  const { card: c, today, thresholds } = i
  // Zellzahl notfalls aus einer Probe ohne Gehalte
  const t = c.lastLabTest ?? (c.lastScc ? { date: c.lastScc.date, scc: c.lastScc.value, fat: null, protein: null, urea: null, lactose: null, milk: null } : null)
  if (!t) return null
  const dim = c.lactationStart ? daysBetween(c.lactationStart, t.date) : null
  const limit = sccTestLimit(dim, thresholds)
  const high = t.scc != null && limit != null && t.scc > limit
  const values: LabValue[] = [
    ...(t.scc != null ? [{ key: 'scc' as const, label: 'Zellzahl', value: `${Math.round(t.scc)}'`, high }] : []),
    ...(t.fat != null ? [{ key: 'fat' as const, label: 'Fett', value: `${d1(t.fat)} %`, high: false }] : []),
    ...(t.protein != null ? [{ key: 'protein' as const, label: 'Eiweiss', value: `${d1(t.protein)} %`, high: false }] : []),
    ...(t.urea != null ? [{ key: 'urea' as const, label: 'Harnstoff', value: String(Math.round(t.urea)), high: false }] : []),
  ]
  if (values.length === 0) return null
  const row = (label: string, value: string | null) => (value ? [{ label, value }] : [])
  return {
    values,
    when: agoShort(daysBetween(t.date, today)),
    tip: {
      title: `Prüfung vom ${dmy(t.date)}${dim != null ? ` (Tag ${dim})` : ''}`,
      rows: [
        ...row('Zellzahl', t.scc != null ? `${fmtCells(t.scc)}/ml` : null),
        ...row('Zellzahl Ø 12 Mt.', c.scc12m != null ? `${fmtCells(c.scc12m)}/ml` : null),
        ...row('Tagesmilch', t.milk != null ? `${d1(t.milk)} kg` : null),
        ...row('Fett', t.fat != null ? `${t.fat.toFixed(2)} %` : null),
        ...row('Eiweiss', t.protein != null ? `${t.protein.toFixed(2)} %` : null),
        ...row('Laktose', t.lactose != null ? `${t.lactose.toFixed(2)} %` : null),
        ...row('Harnstoff', t.urea != null ? `${Math.round(t.urea)} mg/dl` : null),
      ],
      note: high ? `Zellzahl über der Grenze der Ausmerzliste (${fmtCells(limit!)})` : undefined,
    },
  }
}

function milkOf(i: SummaryInput): MilkModel {
  const { card: c, today } = i
  const sample = currentSample(c, i.series?.at(-1) ?? null)
  const points = milkCurvePoints(i.series, c.lactationStart, i.milkingsPerDay)
  return {
    last: sample ? { kg: sample.kg, perMilking: sample.perMilking, when: agoShort(daysBetween(sample.date, today)) } : null,
    curve: points.length ? { points, untilDay: i.inactive || !c.lactationStart ? null : daysBetween(c.lactationStart, today), tip: curveTip(points, today) } : null,
    lab: labOf(i),
  }
}

/** Zahlen der Karte und dazu die letzten Wägungen einzeln (neueste zuerst). */
function curveTip(points: MilkCurvePoint[], today: string): ChartTipData {
  const tip = milkCurveTip(points, today)
  const recent = points.slice(-6).reverse()
  return { ...tip, rows: [...tip.rows, ...recent.map((p) => ({ label: `${dmShort(p.date, today)} ${p.official ? '●' : '○'}`, value: `${d1(p.kg)} kg` }))] }
}

const TREND_TEXT: Record<TrendDirection, string> = { steigend: 'steigend', stabil: 'stabil', fallend: 'fallend' }

function indexOf(i: SummaryInput, phase: AnimalPhase): IndexInfo | null {
  const { card: c } = i
  const p = i.ctx.performance
  // wie bisher: Jungtiere ohne eigene Leistung zeigen den Index aus der Abstammung
  if (p?.idx_performance == null && i.pedigreeIndex != null && (phase === 'jungtier' || phase === 'aufzucht'))
    return { value: Math.round(i.pedigreeIndex), tone: indexTone(i.pedigreeIndex), trend: null, tip: { title: 'Index aus der Abstammung', rows: [{ label: 'Index', value: String(Math.round(i.pedigreeIndex)) }], note: 'Mittel der Herde = 100' } }
  if (!p || (p.idx_performance == null && p.idx_scc == null)) return null
  const row = (label: string, value: string | null) => (value ? [{ label, value }] : [])
  return {
    value: p.idx_performance == null ? null : Math.round(p.idx_performance),
    tone: indexTone(p.idx_performance),
    trend: c.trend,
    tip: {
      title: 'Leistung im Herdenvergleich',
      rows: [
        ...row('Index Leistung', p.idx_performance != null ? String(Math.round(p.idx_performance)) : null),
        ...row('Index Zellzahl', p.idx_scc != null ? String(Math.round(p.idx_scc)) : null),
        ...row('ggü. Gleichaltrigen', p.performance_rel != null ? `${Math.round(p.performance_rel * 100)} %` : null),
        ...row('Zellzahl Ø 12 Mt.', p.scc_geo_12m != null ? `${fmtCells(p.scc_geo_12m)}/ml` : null),
        ...row('Tendenz', c.trend ? TREND_TEXT[c.trend] : null),
      ],
      note: 'Mittel der Herde = 100',
    },
  }
}

export function youngOf(c: BoardCard, births: SummaryInput['ctx']['births'], species: Species): YoungModel | null {
  const litter = litterOfCard(c)
  const n = births.reduce((s, b) => s + b.offspring.length, 0)
  if (!litter && n === 0) return null
  const by = (y: string) => litter?.young.filter((x) => x === y).length ?? 0
  const parts = [
    by('saugt') ? `${by('saugt')} ${by('saugt') === 1 ? 'saugt' : 'saugen'}` : null,
    by('eimer') ? `${by('eimer')} Eimer` : null,
    by('weg') ? `${by('weg')} abgesetzt` : null,
    by('tot') ? `${by('tot')} tot` : null,
  ].filter(Boolean)
  const sheep = species === 'sheep'
  return {
    litter,
    text: parts.join(' · '),
    total: n > 0 ? `total ${n} in ${sheep ? count(births.length, 'Wurf', 'Würfen') : count(births.length, 'Geburt', 'Geburten')}` : null,
  }
}

/** Zahlen der Säulen wie auf der Karte, dazu die letzte Laktation mit Melktagen */
function lactationsTip(c: BoardCard, last: LastLactation | null): ChartTipData {
  const tip = sparkTip(c.levels, c.sccLevels)
  return last ? { ...tip, rows: [...tip.rows, { label: `${last.number}. Milch`, value: `${Math.round(last.milkKg)} kg${last.days ? ` in ${last.days} T.` : ''}` }] } : tip
}

function rearingOf(l: Lamb | null, today: string): RearingModel | null {
  if (!l) return null
  if (l.weanDate) return { state: 'abgesetzt', text: `abgesetzt ${dmShort(l.weanDate, today)}` }
  if (l.suckling) return { state: 'saugt', text: 'saugt' }
  if (l.nursing) return { state: 'eimer', text: `am Eimer${l.bucketFrom ? ` seit ${dmShort(l.bucketFrom, today)}` : ''}` }
  return null
}

/** Gewicht: Lämmer aus der Jungtierliste, sonst alle Messungen (Waage, Messband, Auge). */
export function weightOf(i: Pick<SummaryInput, 'species' | 'today' | 'lamb' | 'weight' | 'gainLimits'>, phase: AnimalPhase): WeightModel | null {
  const { lamb, weight: w, today } = i
  if (phase === 'jungtier' && lamb && (i.species === 'sheep' || !w)) {
    const last = lamb.weights.at(-1)
    if (!last) return null
    const g = growthInfo(lamb, today, i.gainLimits)
    return {
      kg: `${d1(last.kg)} kg`,
      when: agoShort(daysBetween(last.date, today)),
      gain: g.gain == null ? null : { text: `${g.gainEstimated ? '≈ ' : ''}${g.gain} g/Tag`, since: g.gainSince === 'geburt' ? 'seit Geburt' : 'seit 1. Wägung', level: g.level },
      curve: lamb,
      tip: lambCurveTip(lamb, today),
    }
  }
  if (!w) return null
  // ein Punkt je Tag: am selben Tag steht die genaueste Methode zuletzt
  const days = w.measurements.filter((m, k) => w.measurements[k + 1]?.date !== m.date)
  const points = days.length + (w.birthWeight != null || w.birthEstimate ? 1 : 0)
  return {
    kg: kgText(w.latest.kg),
    when: `${WEIGHT_METHOD[w.latest.method]} · ${agoShort(daysBetween(w.latest.date, today))}`,
    gain: w.gain && { text: `${w.gain.basis === 'geschaetzt' ? '≈ ' : ''}${w.gain.gain} g/Tag`, since: gainSinceText(w.gain, today), level: phase === 'jungtier' ? gainLevel(w.gain.gain, i.gainLimits) : null },
    curve: w.birthDate && points > 1 ? { birthDate: w.birthDate, birthWeight: w.birthWeight, birthEstimate: w.birthEstimate, weights: days.map((m) => ({ date: m.date, kg: m.kg })) } : null,
    tip: weightTip(w, today),
  }
}

export function iconStates(i: Pick<SummaryInput, 'today' | 'lastTreatment' | 'withdrawal' | 'claw' | 'hasPedigree'>, reasons: number): IconState[] {
  const { claw } = i
  const mh = claw?.mh ?? 0
  return [
    { key: 'behandlung', state: i.withdrawal ? 'achtung' : i.lastTreatment ? 'normal' : 'leer', value: i.withdrawal ? 'Frist' : i.lastTreatment ? agoShort(daysBetween(i.lastTreatment, i.today)) : null },
    { key: 'klauen', state: !claw ? 'leer' : claw.lame || mh >= 3 ? 'achtung' : 'normal', value: !claw ? null : claw.lame ? 'lahm' : mh >= 3 ? `MH ${mh}` : agoShort(daysBetween(claw.last.exam_date, i.today)) },
    { key: 'abstammung', state: i.hasPedigree ? 'normal' : 'leer', value: null },
    { key: 'gruende', state: reasons > 0 ? 'achtung' : 'leer', value: reasons > 0 ? String(reasons) : null },
    { key: 'verlauf', state: 'normal', value: null },
  ]
}

export function animalSummary(i: SummaryInput): AnimalSummary {
  const { card: c, ctx, species, today } = i
  const phase = animalPhase(c, species)
  const female = c.sex !== 'm' && c.sex !== 'k'
  const marks = reproMarks({ card: c, species, today, births: ctx.births, matings: ctx.matings, checks: i.checks, rules: i.rules, calving: i.calving, inactive: i.inactive })
  // Ausmerzgründe nur für Tiere mit Geburt oder Laktation, wie auf der Ausmerzliste
  const reasons = female && (ctx.births.length > 0 || c.lactationNumber) ? c.reasons : []
  const lactating = phase === 'laktierend'
  const day = lactating && !i.inactive && c.lactationStart ? daysBetween(c.lactationStart, today) : null
  const last = ctx.lastLactation ?? null
  return {
    phase,
    blocks: summaryBlocks(phase, species),
    age: fmtAge(c.birthDate, today),
    lactation: [c.lactationNumber ? `${c.lactationNumber}. Lakt.` : null, day != null ? `Tag ${day}` : null].filter(Boolean).join(' · ') || null,
    status: i.inactive ? [] : statusMarks(c, today),
    index: indexOf(i, phase),
    milk: lactating ? milkOf(i) : null,
    lactations: c.levels.length || c.sccLevels.length || last ? { levels: c.levels, scc: c.sccLevels, tip: lactationsTip(c, last), last, scc12m: c.scc12m != null ? fmtCells(c.scc12m) : null } : null,
    young: female ? youngOf(c, ctx.births, species) : null,
    rearing: phase === 'jungtier' ? rearingOf(i.lamb, today) : null,
    weight: weightOf(i, phase),
    repro: { headline: female && !i.inactive && phase !== 'jungtier' ? reproHeadline(c, species, i.rules, today) : null, marks: phase === 'jungtier' ? [] : marks },
    reasons,
    icons: iconStates(i, reasons.length),
  }
}

export interface SireUse {
  /** Belegungen in den letzten 12 Monaten */
  matings12m: number
  lastMating: string | null
}

/** Einsatz als Vater: Belegungen im eigenen Bestand mit diesem Vater. */
export function sireUse(contexts: Iterable<Pick<AnimalContext, 'matings'>>, key: string, today: string): SireUse {
  let matings12m = 0
  let lastMating: string | null = null
  for (const c of contexts)
    for (const m of c.matings) {
      if (m.sire_key !== key) continue
      if (daysBetween(m.service_date, today) <= 365) matings12m++
      if (!lastMating || m.service_date > lastMating) lastMating = m.service_date
    }
  return { matings12m, lastMating }
}

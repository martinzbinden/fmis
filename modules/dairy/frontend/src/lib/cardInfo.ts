// Texte der Kartenfelder im Dashboard (components/BoardCardView.tsx CardProps) und die Zahlen der Info-Tafeln zu den
// Minigrafiken (core ChartTip). Rein, damit sich alles testen lässt. null = Feld passt nicht zu diesem Tier (weglassen).

import type { ChartTipData } from '@fmis/core/chartTip'
import { breedingBadge, type BoardCard } from './board'
import { GESTATION_DAYS, type Species } from './fertility'
import { addDays, daysBetween } from './format'
import { likelyBirth, shiftShort, shiftText, type GestationShift } from './gestationHint'
import { METHOD_LABEL } from './carcassValue'
import { buildCurve, lastSegment } from './lambCurve'
import { gainLevel, type GainLevel, type GainLimits } from './lambGainLimits'
import type { GainResult, Lamb } from './lambs'
import { gainTo, type CardWeight, type Measurement } from './weights'
import type { LactationLevel } from './lactationTrend'
import type { SccLevel } from './herdContext'
import type { MilkSample } from './milkFeed'
import { CATTLE_BANDS, MEAT_BAND_LABEL, type MeatLimit, type MeatValue } from './meatValue'

const d1 = (v: number) => v.toFixed(1)
const d2 = (v: number) => v.toFixed(2)
const thousands = (v: number) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, "'")
/** TT.MM.JJJJ */
export const dmy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
/** im Jahr von `today` ohne Jahr («12.02.»), sonst ganz (wie die Belegung auf der Karte) */
export const dmShort = (iso: string, today: string) => (iso.slice(0, 4) === today.slice(0, 4) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.` : dmy(iso))
/** «vor 12 T.», «gestern», «heute» */
export const agoShort = (days: number) => (days <= 0 ? 'heute' : days === 1 ? 'gestern' : `vor ${days} T.`)
const agoLong = (days: number) => (days <= 0 ? 'heute' : days === 1 ? 'gestern' : `vor ${days} Tagen`)

// ---------- Gehalte ----------

export interface FieldText {
  text: string
  /** Zeilen der Info (title am PC, aufgeklappt als Text) */
  tip: string[]
  /** fehlt, obwohl erwartet (grau schreiben) */
  missing?: boolean
}

/** «F 6.2 · E 5.1 · ZZ 105' · vor 20 T.»: letzte Prüfung mit Labor dieser Laktation; ohne Laktation null. */
export function contentsText(c: Pick<BoardCard, 'lactationStart' | 'lastLabTest'>, today: string): FieldText | null {
  if (!c.lactationStart) return null
  const t = c.lastLabTest
  if (!t) return { text: 'noch keine Prüfung', tip: ['Keine Prüfung mit Gehalten (Labor) in dieser Laktation'], missing: true }
  const days = daysBetween(t.date, today)
  const parts = [t.fat != null ? `F ${d1(t.fat)}` : null, t.protein != null ? `E ${d1(t.protein)}` : null, t.scc != null ? `ZZ ${Math.round(t.scc)}'` : null, agoShort(days)].filter(Boolean)
  const tip = [
    `Prüfung vom ${dmy(t.date)} (${agoLong(days)})`,
    t.milk != null ? `Tagesmilch ${d1(t.milk)} kg` : null,
    t.fat != null ? `Fett ${d2(t.fat)} %` : null,
    t.protein != null ? `Eiweiss ${d2(t.protein)} %` : null,
    t.lactose != null ? `Laktose ${d2(t.lactose)} %` : null,
    t.urea != null ? `Harnstoff ${Math.round(t.urea)} mg/dl` : null,
    t.scc != null ? `Zellzahl ${thousands(t.scc * 1000)}/ml` : null,
  ].filter((x): x is string => !!x)
  return { text: parts.join(' · '), tip }
}

// ---------- Letzte Wägung ----------

/** Wägung der laufenden Laktation (ältere gehören zur vorherigen) */
export function currentSample(c: Pick<BoardCard, 'lactationStart' | 'lastBirth'>, lastMilk: MilkSample | null): MilkSample | null {
  const start = c.lactationStart ?? c.lastBirth
  return lastMilk && (!start || lastMilk.date >= start) ? lastMilk : null
}

/** «1.4 kg · vor 12 T. (5 W.)»; Zellzahl und Anzahl offizieller Prüfungen nur mit `withScc`, also ohne Feld «Gehalte»
 * daneben: «gestern gewogen (0 W.)» und darunter «noch keine Prüfung» wäre doppelt und missverständlich. */
export function weighingsText(c: Pick<BoardCard, 'lactationStart' | 'lastBirth' | 'lastScc' | 'weighings'>, lastMilk: MilkSample | null, today: string, withScc: boolean): FieldText & { count: string | null } {
  const milk = currentSample(c, lastMilk)
  const scc = withScc ? (c.lastScc ?? null) : null
  const days = milk ? daysBetween(milk.date, today) : null
  const parts = [milk ? `${d1(milk.kg)} kg` : null, days != null ? agoShort(days) : null, scc ? `ZZ ${Math.round(scc.value)}'` : null].filter(Boolean)
  const lactating = !!(c.lactationStart ?? c.lastBirth)
  const tip = [
    milk ? `Letzte Wägung ${dmy(milk.date)} (${agoLong(days!)}): ${milk.kg} kg ${milk.perMilking ? 'je Melkung (Milchwägung, privat)' : 'Tagesmilch (Milchprüfung)'}` : 'Keine Wägung in dieser Laktation',
    c.lastScc ? `Zellzahl ${thousands(c.lastScc.value * 1000)}/ml aus der Prüfung vom ${dmy(c.lastScc.date)}` : null,
    `${c.weighings} offizielle Prüfungen mit Gehalten (SMG) in dieser Laktation; private Wägungen zählen nicht`,
  ].filter((x): x is string => !!x)
  return {
    text: parts.length ? parts.join(' · ') : lactating ? 'keine in dieser Laktation' : '–',
    tip,
    missing: parts.length === 0,
    count: withScc && (lactating || c.weighings > 0) ? `${c.weighings} W.` : null,
  }
}

// ---------- Erwartete Geburt ----------

export interface DueInfo extends FieldText {
  date: string | null
  /** Tage bis zur Geburt (negativ = überfällig) */
  days: number | null
  overdue: boolean
  /** Rindvieh, Termin aus der Belegung: die Vaterrasse trug bisher kürzer oder länger (lib/gestationHint.ts) */
  shift?: GestationShift | null
  /** Termin nach der Tragzeit der Vaterrasse (nur mit `shift`) */
  likely?: string | null
  /** Erklärzeile zu `shift` (aufgeklappte Karte; steht auch in `tip`) */
  shiftNote?: string | null
}

/** Erwartete Geburt für weibliche Tiere: aus der Belegung (+ Tragzeit), sonst aus einer Untersuchung mit Wochen.
 * Männliche: null. Ohne Grundlage «–». Datum, Tage und «überfällig» rechnen immer mit der festen Tragzeit; trug die
 * Vaterrasse auf dem Betrieb bisher anders (Rindvieh), steht das in Klammern nach dem Datum: «07.01. (+7 T.) · …». */
export function dueInfo(c: Pick<BoardCard, 'sex' | 'expectedBirth' | 'pregnancy' | 'lastService' | 'lastBirth' | 'gestationShift'>, species: Species, today: string): DueInfo | null {
  if (c.sex === 'm' || c.sex === 'k') return null
  const badge = breedingBadge(c, today)
  const p = c.pregnancy
  if (badge?.kind === 'leer') return { text: '– (leer)', tip: [`Leer untersucht am ${dmy(p!.date)}`], date: null, days: null, overdue: false, missing: true }
  let date = c.expectedBirth
  let basis: string
  if (date) basis = p?.result === 'ja' ? 'trächtig' : 'belegt'
  else if (p?.result === 'ja' && p.weeks != null) {
    date = addDays(p.date, Math.max(0, GESTATION_DAYS[species] - Math.round(p.weeks * 7)))
    basis = 'trächtig'
  } else return { text: '–', tip: ['Keine Belegung seit der letzten Geburt und keine Trächtigkeit mit Wochen'], date: null, days: null, overdue: false, missing: true }
  const days = daysBetween(today, date)
  const overdue = days < 0
  const when = overdue ? `überfällig ${-days} T.` : days === 0 ? 'heute' : `in ${days} T.`
  // nur, wenn der Termin aus der Belegung stammt (nicht aus den Wochen der Untersuchung)
  const shift = species === 'cattle' && c.expectedBirth && c.lastService ? (c.gestationShift ?? null) : null
  const shiftNote = shift ? shiftText(shift, date, dmy) : null
  const tip = [
    `Erwartet am ${dmy(date)} (${overdue ? `seit ${-days} Tagen überfällig` : days === 0 ? 'heute' : `in ${days} Tagen`})`,
    c.expectedBirth && c.lastService ? `Aus der Belegung vom ${dmy(c.lastService.date)} + ${GESTATION_DAYS[species]} Tage Tragzeit` : `Aus der Untersuchung vom ${dmy(p!.date)} (${p!.weeks} Wochen trächtig)`,
    shiftNote,
    p?.result === 'ja' ? `Trächtig untersucht am ${dmy(p.date)}` : 'Nur belegt, nicht untersucht',
  ].filter((x): x is string => !!x)
  // kurz «(+7 T.)» statt «(eher 14.01.)»: mit Jahreszahl im Datum passt nur das bei 375 px auf eine Zeile
  return { text: `${dmShort(date, today)}${shift ? ` (${shiftShort(shift)})` : ''} · ${when} · ${basis}`, tip, date, days, overdue, shift, likely: shift ? likelyBirth(date, shift) : null, shiftNote }
}

// ---------- Gewicht und Tageszunahme ----------

export interface GrowthInfo {
  /** «noch nicht gewogen» oder «24.5 kg · vor 3 T.» */
  text: string
  weighed: boolean
  /** Tageszunahme bis zur letzten Wägung (g/Tag) */
  gain: number | null
  gainEstimated: boolean
  /** seit Geburt oder seit der ersten Wägung */
  gainSince: 'geburt' | 'waegung' | null
  level: GainLevel | null
  /** letzter Abschnitt der Kurve (nur ab zwei Abschnitten, sonst gleich wie `gain`) */
  last: { gain: number; days: number; estimated: boolean; level: GainLevel } | null
}

export function growthInfo(l: Lamb, today: string, limits: GainLimits): GrowthInfo {
  const w = l.weights.at(-1)
  if (!w) return { text: 'noch nicht gewogen', weighed: false, gain: null, gainEstimated: false, gainSince: null, level: null, last: null }
  const est = l.gainPerDay == null ? (l.gainEstimated ?? null) : null
  const gain = l.gainPerDay ?? est?.gain ?? null
  const curve = buildCurve(l)
  const lastSeg = curve.segments.length >= 2 ? lastSegment(curve) : null
  // gleich wie die Zunahme insgesamt (ohne Geburtsgewicht, zwei Wägungen): nicht doppelt zeigen
  const seg = lastSeg && lastSeg.gain !== gain ? lastSeg : null
  return {
    text: `${d1(w.kg)} kg · ${agoShort(daysBetween(w.date, today))}`,
    weighed: true,
    gain,
    gainEstimated: est != null,
    gainSince: gain == null ? null : est != null || l.birthWeight != null ? 'geburt' : 'waegung',
    level: gain == null ? null : gainLevel(gain, limits),
    last: seg ? { gain: seg.gain, days: seg.days, estimated: seg.estimated, level: gainLevel(seg.gain, limits) } : null,
  }
}

/** Info zur Gewichtskurve eines Jungtiers */
export function lambCurveTip(l: Lamb, today: string): ChartTipData {
  const w = l.weights.at(-1)
  const curve = buildCurve(l)
  const seg = lastSegment(curve)
  const est = l.gainPerDay == null ? (l.gainEstimated ?? null) : null
  const gain = l.gainPerDay ?? est?.gain ?? null
  const rows = [
    { label: 'Letztes Gewicht', value: w ? `${d1(w.kg)} kg (${dmShort(w.date, today)})` : 'nicht gewogen' },
    ...(seg ? [{ label: 'Letzter Abschnitt', value: `${seg.estimated ? '≈ ' : ''}${seg.gain} g/Tag (${seg.days} T.)` }] : []),
    ...(gain != null ? [{ label: est || l.birthWeight != null ? 'Seit Geburt' : 'Seit erster Wägung', value: `${est ? '≈ ' : ''}${gain} g/Tag` }] : []),
    {
      label: 'Geburtsgewicht',
      value: l.birthWeight != null ? `${d1(l.birthWeight)} kg` : l.birthEstimate ? `≈ ${d1(l.birthEstimate.kg)} kg` : 'unbekannt',
    },
  ]
  const estimated = l.birthWeight == null && !!l.birthEstimate
  return { title: 'Gewichtsverlauf', rows, note: estimated ? '≈ geschätzt: Geburtsgewicht nicht erfasst (Mittel ähnlicher Lämmer)' : undefined }
}

// ---------- Gewicht (Rindvieh) ----------

/** «412 kg», «412.5 kg» */
export const kgText = (kg: number) => `${Number.isInteger(kg) ? kg : d1(kg)} kg`

/** «seit Geburt» bzw. «seit 12.03.» (erste Messung, ohne Geburtsgewicht) */
export const gainSinceText = (g: GainResult, today: string) => (g.basis === 'waegung' ? `seit ${dmShort(g.fromDate, today)}` : 'seit Geburt')

/** «≈ 780 g/Tag seit Geburt»; «≈» = mit geschätztem Geburtsgewicht */
export const gainText = (g: GainResult, today: string) => `${g.basis === 'geschaetzt' ? '≈ ' : ''}${g.gain} g/Tag ${gainSinceText(g, today)}`

/** «412 kg · Messband · vor 3 T.» */
export const weightText = (m: Measurement, today: string) => `${kgText(m.kg)} · ${METHOD_LABEL[m.method]} · ${agoShort(daysBetween(m.date, today))}`

const TIP_MEASUREMENTS = 6

/** Info zum Kartenfeld «Gewicht»: die letzten Messungen (neueste zuerst) und die Tageszunahme. */
export function weightTip(w: CardWeight, today: string): ChartTipData {
  const recent = w.measurements.slice(-TIP_MEASUREMENTS).reverse()
  const g = w.gain ?? gainTo(w, w.latest.date)
  const notes = [
    g?.basis === 'geschaetzt' ? `≈ Geburtsgewicht nicht erfasst, gerechnet mit ${kgText(g.fromKg)} (Mittel erfasster Geburtsgewichte)` : null,
    w.measurements.length > recent.length ? `${w.measurements.length - recent.length} ältere Messungen auf der Tierseite` : null,
  ].filter(Boolean)
  return {
    title: 'Gewicht (lebend)',
    rows: [
      ...recent.map((m) => ({ label: dmy(m.date), value: `${kgText(m.kg)} · ${METHOD_LABEL[m.method]}${m.girthCm != null ? ` ${m.girthCm} cm` : ''}` })),
      ...(g ? [{ label: g.basis === 'waegung' ? `Zunahme seit ${dmy(g.fromDate)}` : 'Zunahme seit Geburt', value: `${g.basis === 'geschaetzt' ? '≈ ' : ''}${g.gain} g/Tag` }] : []),
    ],
    note: notes.length ? notes.join(' · ') : undefined,
  }
}

// ---------- Milch dieser Laktation ----------

export interface MilkCurvePoint {
  date: string
  /** Laktationstag */
  dim: number
  /** kg je Tag */
  kg: number
  /** Milchprüfung (Tagesmilch); sonst private Milchwägung × Melkungen pro Tag */
  official: boolean
}

/** Punkte der laufenden Laktation; am selben Tag gilt die Milchprüfung. */
export function milkCurvePoints(series: readonly MilkSample[] | undefined, lactationStart: string | null | undefined, milkingsPerDay: number): MilkCurvePoint[] {
  if (!series || !lactationStart) return []
  const byDate = new Map<string, MilkCurvePoint>()
  for (const s of series) {
    if (s.date < lactationStart) continue
    const prev = byDate.get(s.date)
    if (prev?.official) continue
    byDate.set(s.date, { date: s.date, dim: daysBetween(lactationStart, s.date), kg: s.perMilking ? s.kg * milkingsPerDay : s.kg, official: !s.perMilking })
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

export function milkCurveTip(points: MilkCurvePoint[], today: string): ChartTipData {
  const last = points.at(-1)
  const top = points.reduce<MilkCurvePoint | null>((m, p) => (!m || p.kg > m.kg ? p : m), null)
  const official = points.filter((p) => p.official).length
  const rows = last
    ? [
        { label: 'Letzte', value: `${d1(last.kg)} kg (Tag ${last.dim}, ${dmShort(last.date, today)})` },
        { label: 'Höchste', value: `${d1(top!.kg)} kg (Tag ${top!.dim})` },
        { label: 'Schnitt', value: `${d1(points.reduce((s, p) => s + p.kg, 0) / points.length)} kg` },
        { label: 'Anzahl', value: `${official} Prüf. · ${points.length - official} Wäg.` },
      ]
    : []
  return { title: 'Milch dieser Laktation (kg/Tag)', rows, note: points.length > official ? 'hohl = Milchwägung × Melkungen pro Tag' : undefined }
}

// ---------- Laktationen (Säulen) ----------

export function sparkTip(levels: LactationLevel[], scc: SccLevel[]): ChartTipData {
  const numbers = [...new Set([...levels.map((l) => l.lactation_number), ...scc.map((s) => s.lactation_number)])].sort((a, b) => a - b).slice(-6)
  const levelOf = new Map(levels.map((l) => [l.lactation_number, l]))
  const sccOf = new Map(scc.map((s) => [s.lactation_number, s]))
  return {
    title: 'Laktationen: % der Herde · Zellzahl',
    rows: numbers.map((nr) => {
      const l = levelOf.get(nr)
      const s = sccOf.get(nr)
      return { label: `${nr}.${l?.running ? ' (läuft)' : ''}`, value: `${l ? `${Math.round(l.level * 100)} %` : '–'} · ${s ? `ZZ ${Math.round(s.scc)}'` : 'ZZ –'}` }
    }),
    note: numbers.length > 0 ? 'ZZ = Mittel der Laktation in Tausend/ml' : undefined,
  }
}

// ---------- Fleischwert-Balken ----------

export function meatTip(m: MeatValue, limits: MeatLimit[], max: number): ChartTipData {
  return {
    title: 'Fleischwert (Schätzung)',
    rows: [
      { label: 'Wert', value: `≈ ${Math.round(m.net)} Fr.` },
      { label: 'Klasse', value: m.basis && CATTLE_BANDS.has(m.band) ? `${m.basis.classLabel}${m.basis.classAssumed ? ' (Annahme)' : ''}` : MEAT_BAND_LABEL[m.band] },
      { label: 'Gewicht', value: `ca. ${m.kg} kg SG` },
      ...limits.map((l) => ({ label: l.title, value: `${Math.round(l.net)} Fr.` })),
    ],
    note: `Skala 0–${max} Fr.`,
  }
}

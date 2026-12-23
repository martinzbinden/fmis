import { describe, expect, it } from 'vitest'
import { animalPhase, animalSummary, iconStates, reproHeadline, sireUse, summaryBlocks, weightOf, type SummaryInput } from './animalSummary'
import type { BoardCard } from './board'
import { DEFAULT_THRESHOLDS, sccTestLimit } from './culling'
import { lastLactationOf, type LactationTest, type OffspringRow } from './herdContext'
import { DEFAULT_GAIN_LIMITS } from './lambGainLimits'
import type { Lamb } from './lambs'
import type { CardWeight } from './weights'

const TODAY = '2026-12-16'
const RULES = { erstkalbenMonate: 24, besamenAbTage: 45 }

const card = (p: Partial<BoardCard> = {}) =>
  ({
    id: 'a', laufNr: '101', earTag: 'CH999900000101', shortTag: '0000.0101', name: null, sex: 'w', birthDate: '2022-01-10', ageMonths: 59, groupId: null, listIds: [], dry: false, nursing: 0, bucketLambs: 0,
    pregnancy: null, expectedBirth: null, lastService: null, lastBirth: '2026-09-01', lactationStart: '2026-09-01', daysSinceBirth: 106, parity: 3, lactationNumber: 3, litterMean: null, lastLitterSize: 2, litterAlive: 2, litterDead: 0,
    ltlMilk: null, performanceRel: null, idxPerformance: null, scc12m: 320, idxScc: null, sccRelPeers: null, levels: [], sccLevels: [], trend: 'steigend', weighings: 1, lastScc: null, lastLabTest: null, intervalDays: null, lambMilk: null,
    breedingValue: null, breedingEstimate: null, reasons: [], reasonScore: 0, healthDays12m: 0, ...p,
  }) as BoardCard
const lab = (p: Partial<LactationTest> = {}): LactationTest => ({ date: '2026-11-26', scc: 105, lab: true, milk: 1.8, fat: 6.21, protein: 5.08, lactose: null, urea: 31, ...p })
const kid = (id: string): OffspringRow => ({ id, ear_tag: null, sex: 'w', stillborn: false, died_24h: false, died_on: null, birth_weight_kg: null })
const birth = (id: string, birth_date: string, n: number) => ({ id, birth_date, parity: null, sire_key: null, sire_ear_tag: null, sire_name: null, ease: null, source: 'test', offspring: Array.from({ length: n }, (_, k) => kid(`${id}${k}`)) })

const input = (p: Partial<SummaryInput> = {}): SummaryInput => ({
  species: 'sheep',
  today: TODAY,
  card: card(),
  ctx: { births: [birth('x', '2025-09-01', 1), birth('y', '2026-09-01', 2)], matings: [], performance: undefined, lactationTests: [], lastLactation: null },
  inactive: false,
  calving: 'Ablammung',
  series: undefined,
  milkingsPerDay: 2,
  thresholds: DEFAULT_THRESHOLDS.sheep,
  gainLimits: DEFAULT_GAIN_LIMITS.sheep,
  rules: null,
  checks: [],
  lamb: null,
  weight: null,
  pedigreeIndex: null,
  lastTreatment: null,
  withdrawal: false,
  claw: undefined,
  hasPedigree: true,
  ...p,
})

describe('animalPhase', () => {
  const none = { lastBirth: null, lactationStart: null, parity: 0, lactationNumber: null, dry: false }
  it('folgt den Karten-Profilen', () => {
    expect(animalPhase(card(), 'sheep')).toBe('laktierend')
    expect(animalPhase(card({ dry: true }), 'sheep')).toBe('galt')
    expect(animalPhase(card({ ...none, ageMonths: 5 }), 'sheep')).toBe('jungtier')
    expect(animalPhase(card({ ...none, ageMonths: 5, sex: 'm' }), 'cattle')).toBe('jungtier')
    expect(animalPhase(card({ ...none, ageMonths: 20, sex: 'm' }), 'cattle')).toBe('maennlich')
    expect(animalPhase(card({ ...none, ageMonths: 20 }), 'cattle')).toBe('aufzucht')
  })
  it('Jungschaf ab 12 Monaten ohne Geburt wie ein Rind, mit Laktationsnummer aus dem Herdebuch galt', () => {
    expect(animalPhase(card({ ...none, ageMonths: 14 }), 'sheep')).toBe('aufzucht')
    expect(animalPhase(card({ ...none, ageMonths: 50, lactationNumber: 2 }), 'sheep')).toBe('galt')
  })
  it('Blöcke: Schlachtwert offen nur beim Rind, Jungtier ohne Fortpflanzung', () => {
    expect(summaryBlocks('aufzucht', 'cattle')).toEqual(['gewicht', 'fortpflanzung', 'schlachtwert'])
    expect(summaryBlocks('aufzucht', 'sheep')).not.toContain('schlachtwert')
    expect(summaryBlocks('jungtier', 'sheep')).not.toContain('fortpflanzung')
    expect(summaryBlocks('galt', 'sheep')[0]).toBe('fortpflanzung')
  })
})

describe('animalSummary, laktierend', () => {
  it('Kopf, letzte Wägung, Kurve und Labor', () => {
    const s = animalSummary(input({ card: card({ lastLabTest: lab(), nursing: 1 }), series: [{ date: '2026-05-01', kg: 1, perMilking: true }, { date: '2026-11-26', kg: 1.8, perMilking: false }, { date: '2026-12-04', kg: 0.8, perMilking: true }] }))
    expect(s.lactation).toBe('3. Lakt. · Tag 106')
    expect(s.milk!.last).toEqual({ kg: 0.8, perMilking: true, when: 'vor 12 T.' })
    // die Wägung vor der Ablammung gehört zur alten Laktation
    expect(s.milk!.curve!.points.map((p) => p.kg)).toEqual([1.8, 1.6])
    expect(s.milk!.curve!.untilDay).toBe(106)
    expect(s.milk!.lab!.values.map((v) => v.value)).toEqual(["105'", '6.2 %', '5.1 %', '31'])
    expect(s.milk!.lab!.tip.rows).toContainEqual({ label: 'Zellzahl Ø 12 Mt.', value: "320'000/ml" })
    expect(s.young).toMatchObject({ text: '1 saugt · 1 abgesetzt', total: 'total 3 in 2 Würfen' })
  })
  it('Zellzahl rot nach den Schwellen der Ausmerzliste, je nach Laktationstag', () => {
    const t = DEFAULT_THRESHOLDS.sheep
    expect(sccTestLimit(2, t)).toBeNull()
    expect(sccTestLimit(100, t)).toBe(1000)
    expect(sccTestLimit(200, t)).toBe(1500)
    const high = (scc: number, date: string, lactationStart = '2026-09-01') => animalSummary(input({ card: card({ lactationStart, lastLabTest: lab({ scc, date }) }) })).milk!.lab!.values[0].high
    expect(high(1200, '2026-11-26')).toBe(true)
    expect(high(1200, '2026-09-03')).toBe(false)
    expect(high(1200, '2026-11-26', '2026-04-01')).toBe(false)
  })
  it('ohne Labor keine Zeile, ohne Wägung keine Kurve', () => {
    const m = animalSummary(input()).milk!
    expect(m).toEqual({ last: null, curve: null, lab: null })
  })
  it('Ausmerzgründe erst mit Geburt oder Laktation', () => {
    const reasons = [{ area: 'euter' as const, weight: 1, text: 'Testgrund' }]
    expect(animalSummary(input({ card: card({ reasons }) })).icons.find((x) => x.key === 'gruende')).toMatchObject({ state: 'achtung', value: '1' })
    expect(animalSummary(input({ card: card({ reasons, lactationNumber: null, sex: 'm' }) })).reasons).toEqual([])
  })
  it('abgegangen: kein Status, kein Laktationstag, keine Zeile zum Termin', () => {
    const s = animalSummary(input({ inactive: true, card: card({ lastService: { date: '2026-11-01', to: null, kind: null, sire: null, daysAgo: 45 }, expectedBirth: '2027-03-31' }) }))
    expect(s.status).toEqual([])
    expect(s.lactation).toBe('3. Lakt.')
    expect(s.repro.headline).toBeNull()
  })
})

describe('reproHeadline', () => {
  it('Termin, überfällig, besamen, leer', () => {
    const service = { date: '2026-10-12', to: null, kind: null, sire: null, daysAgo: 65 }
    expect(reproHeadline(card({ lastService: service, expectedBirth: '2027-03-12' }), 'sheep', null, TODAY)).toMatchObject({ text: 'in 86 T.', sub: '12.3.27 · belegt' })
    expect(reproHeadline(card({ lastService: service, expectedBirth: '2026-12-10' }), 'sheep', null, TODAY)).toMatchObject({ text: 'überfällig 6 T.', tone: 'bad' })
    expect(reproHeadline(card(), 'cattle', RULES, TODAY)).toMatchObject({ text: 'jetzt besamen' })
    expect(reproHeadline(card({ lastBirth: null, lactationStart: null, birthDate: '2025-12-01' }), 'cattle', RULES, TODAY)).toMatchObject({ text: 'besamen ab 21.2.27', sub: 'kalbt frühestens mit 24 Mt.' })
    expect(reproHeadline(card({ pregnancy: { result: 'nein', date: '2026-12-01', method: null, examiner: null, weeks: null } }), 'sheep', null, TODAY)).toMatchObject({ text: 'leer', sub: 'untersucht 1.12.' })
    expect(reproHeadline(card(), 'sheep', null, TODAY)).toMatchObject({ text: 'nicht belegt' })
  })
})

describe('weightOf', () => {
  const lamb = { birthDate: '2026-10-01', birthWeight: 4, weights: [{ date: '2026-12-10', kg: 25 }], gainPerDay: 300 } as Lamb
  const m = (date: string, kg: number, method: 'waage' | 'auge' | 'messband') => ({ date, kg, method, girthCm: null, at: '' })
  const heifer: CardWeight = { measurements: [m('2026-06-01', 250, 'messband'), m('2026-12-01', 380, 'auge'), m('2026-12-01', 372, 'waage')], latest: m('2026-12-01', 372, 'waage'), birthDate: '2025-06-01', birthWeight: null, birthEstimate: null, gain: null }
  const base = { species: 'sheep' as const, today: TODAY, lamb: null, weight: null, gainLimits: DEFAULT_GAIN_LIMITS.sheep }
  it('Lamm mit Ampel, ohne Wägung null', () => {
    expect(weightOf({ ...base, lamb }, 'jungtier')).toMatchObject({ kg: '25.0 kg', when: 'vor 6 T.', gain: { text: '300 g/Tag', since: 'seit Geburt' } })
    expect(weightOf({ ...base, lamb }, 'jungtier')!.gain!.level).not.toBeNull()
    expect(weightOf({ ...base, lamb: { ...lamb, weights: [] } }, 'jungtier')).toBeNull()
  })
  it('Rind: ein Punkt je Tag (genaueste Methode), keine Ampel', () => {
    const w = weightOf({ ...base, species: 'cattle', weight: heifer }, 'aufzucht')!
    expect(w.when).toBe('Waage · vor 15 T.')
    expect(w.curve!.weights.map((x) => x.kg)).toEqual([250, 372])
  })
  it('nur eine Messung ohne Geburtsgewicht: Zahl ohne Kurve', () => {
    expect(weightOf({ ...base, species: 'cattle', weight: { ...heifer, measurements: [heifer.latest] } }, 'aufzucht')!.curve).toBeNull()
  })
})

describe('Einzelnes', () => {
  it('Symbolleiste: farbig nur, wenn etwas ansteht', () => {
    const base = { today: TODAY, lastTreatment: null, withdrawal: false, claw: undefined, hasPedigree: false }
    expect(iconStates(base, 0).map((x) => x.state)).toEqual(['leer', 'leer', 'leer', 'leer', 'normal'])
    const claw = { last: { exam_date: '2026-12-01' }, mh: 3, lame: false, lesionCodes: [], affected12m: 1 } as unknown as SummaryInput['claw']
    const s = iconStates({ ...base, lastTreatment: '2026-12-14', withdrawal: true, claw }, 2)
    expect(s.map((x) => [x.state, x.value])).toEqual([['achtung', 'Frist'], ['achtung', 'MH 3'], ['leer', null], ['achtung', '2'], ['normal', null]])
  })
  it('Einsatz als Vater', () => {
    const m = (service_date: string, sire_key: string) => ({ id: service_date, seq: null, service_date, service_to: null, kind: null, sire_key, sire_name: null, sire_ear_tag: null, source: 'test' })
    expect(sireUse([{ matings: [m('2025-01-01', 'k'), m('2026-10-01', 'k'), m('2026-11-01', 'z')] }], 'k', TODAY)).toEqual({ matings12m: 1, lastMating: '2026-10-01' })
  })
  it('letzte Laktation: ganze vor Standard, Prognose nur ohne andere', () => {
    const l = (lactation_number: number, closure_type: number, milk_kg: number, days_in_milk: number) => ({ lactation_number, closure_type, milk_kg, days_in_milk })
    expect(lastLactationOf([l(1, 1, 400, 200), l(2, 1, 480, 150), l(2, 2, 520, 210), l(2, 9, 600, 305)])).toEqual({ number: 2, milkKg: 520, days: 210 })
    expect(lastLactationOf([l(1, 9, 6000, 305)])).toEqual({ number: 1, milkKg: 6000, days: 305 })
    expect(lastLactationOf([])).toBeNull()
  })
})

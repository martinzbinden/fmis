import { describe, expect, it } from 'vitest'
import type { AnimalSummary } from './animalSummary'
import { cardSummary, offspringBySire, type CardSummaryExtras } from './cardSummary'

const TIP = { title: 't', rows: [] }
const summary = (p: Partial<AnimalSummary>): AnimalSummary => ({ phase: 'laktierend', blocks: [], age: '', lactation: null, status: [], index: null, milk: null, lactations: null, young: null, rearing: null, weight: null, repro: { headline: null, marks: [] }, reasons: [], icons: [], ...p })
const extras = (p: Partial<CardSummaryExtras['card']> = {}, rest: Partial<CardSummaryExtras> = {}): CardSummaryExtras => ({ card: { choice: null, lastBirth: null, ageMonths: 40, breedingValue: null, breedingEstimate: null, ...p }, slaughterValue: null, offspring: 0, ...rest })
const due = { text: 'in 62 T.', sub: '16.2.27 · trächtig', tone: 'good' as const }
const weight = { kg: '412 kg', when: 'Messband · vor 3 T.', gain: { text: '780 g/Tag', since: 'seit Geburt', level: null }, curve: null, tip: TIP }

describe('cardSummary', () => {
  it('laktierend: Wägung gross, drei Laborwerte, Saugende, Fortpflanzung als Zeile', () => {
    const lab = (key: 'scc' | 'fat' | 'protein' | 'urea') => ({ key, label: key, value: '1', high: false })
    const m = cardSummary(
      summary({
        milk: { last: { kg: 0.84, perMilking: true, when: 'vor 4 T.' }, curve: null, lab: { values: [lab('scc'), lab('fat'), lab('protein'), lab('urea')], when: 'vor 10 T.', tip: TIP } },
        young: { litter: { birthDate: '', young: ['saugt', 'weg'] }, text: '1 saugt · 1 abgesetzt', total: 'total 3 in 2 Würfen' },
        repro: { headline: due, marks: [] },
      }),
      extras(),
    )
    expect(m.figure).toMatchObject({ text: '0.8 kg', lines: ['je Melkung', 'vor 4 T.'] })
    expect(m.lab!.values.map((v) => v.key)).toEqual(['scc', 'fat', 'protein'])
    expect(m.young!.text).toBe('1 saugt')
    expect(m.repro).toEqual(due)
    expect(m.showsWeight).toBe(false)
  })
  it('laktierend ohne Angaben: nur der Hinweis', () => {
    const m = cardSummary(summary({ milk: { last: null, curve: null, lab: null } }), extras())
    expect(m).toMatchObject({ figure: null, missing: 'noch nicht gewogen', lab: null, young: null, repro: null, facts: [] })
  })
  it('saugt keines mehr, steht der ganze Text', () => {
    expect(cardSummary(summary({ young: { litter: null, text: '2 abgesetzt · 1 tot', total: null } }), extras()).young!.text).toBe('2 abgesetzt · 1 tot')
    expect(cardSummary(summary({ young: { litter: null, text: '', total: 'total 3 in 2 Würfen' } }), extras()).young).toBeNull()
  })
  it('galt: Termin gross statt als Zeile, letzte Laktation', () => {
    const m = cardSummary(summary({ phase: 'galt', repro: { headline: due, marks: [] }, lactations: { levels: [], scc: [], tip: TIP, last: { number: 3, milkKg: 412.4, days: 230 } as never, scc12m: null } }), extras())
    expect(m.figure).toMatchObject({ text: 'in 62 T.', lines: ['16.2.27', 'trächtig'], tone: 'good' })
    expect(m.repro).toBeNull()
    expect(m.facts).toEqual(['3. Lakt. 412 kg in 230 T.'])
  })
  it('Rind: Gewicht, Zunahme, Fortpflanzung, Schlachtwert nur wenn gerechnet; ohne Gewicht der Termin gross', () => {
    const s = summary({ phase: 'aufzucht', weight, repro: { headline: due, marks: [] } })
    const m = cardSummary(s, extras({}, { slaughterValue: 1984.4 }))
    expect(m).toMatchObject({ figure: { text: '412 kg', lines: ['Messband', 'vor 3 T.'] }, gain: weight.gain, repro: due, showsWeight: true })
    expect(m.facts[0]).toMatch(/^Schlachtwert ≈ 1.984 Fr\.$/)
    expect(cardSummary(s, extras()).facts).toEqual([])
    expect(cardSummary({ ...s, weight: null }, extras())).toMatchObject({ figure: { text: 'in 62 T.' }, repro: null, showsWeight: false })
  })
  it('Jungtier: Aufzucht und Zuchtauswahl als Marke', () => {
    const s = summary({ phase: 'jungtier', rearing: { state: 'saugt', text: 'saugt' } })
    expect(cardSummary(s, extras({ choice: 'zucht', ageMonths: 3 }))).toMatchObject({ missing: 'noch nicht gewogen', facts: ['saugt'], choice: { key: 'zucht' } })
    expect(cardSummary(s, extras({ ageMonths: 3 })).choice).toEqual({ key: 'offen', label: 'Zucht offen' })
  })
  it('am Eimer: ohne Datum, das steht in der Tier-Info', () => {
    expect(cardSummary(summary({ phase: 'jungtier', rearing: { state: 'eimer', text: 'am Eimer seit 12.11.' } }), extras()).facts).toEqual(['am Eimer'])
  })
  it('männlich: Zuchtwert (auch geschätzt) und Junge im Betrieb', () => {
    const s = summary({ phase: 'maennlich' })
    // ohne Gewicht steht der Zuchtwert gross
    expect(cardSummary(s, extras({ breedingValue: 111.6 }, { offspring: 23 }))).toMatchObject({ figure: { text: '112', lines: ['Zuchtwert'] }, facts: ['23 Junge im Betrieb'] })
    expect(cardSummary({ ...s, weight }, extras({ breedingValue: 111.6 }, { offspring: 1 })).facts).toEqual(['Zuchtwert 112', '1 Junges im Betrieb'])
    expect(cardSummary(s, extras({ breedingEstimate: { value: 104, dam: null, sire: 108 } as never })).figure).toMatchObject({ text: '≈ 104', lines: ['Zuchtwert', 'Schätzung'] })
  })
})

it('offspringBySire zählt die Jungen je Vater', () => {
  const m = offspringBySire([{ births: [{ sire_key: 'v1', offspring: [1, 2] }, { sire_key: null, offspring: [1] }] }, { births: [{ sire_key: 'v1', offspring: [1] }] }])
  expect([...m]).toEqual([['v1', 3]])
})

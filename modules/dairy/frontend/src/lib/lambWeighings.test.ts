import { describe, expect, it } from 'vitest'
import { buildLambs, estimateBirthWeight, type LambInput } from './lambs'
import { segmentGainAt } from './lambCurve'
import { atLeastKg, basisText, damListName, damsOf, summarize, sortWeighings, weighingDates, weighingsOfDay } from './lambWeighings'

const TODAY = '2026-11-08'

type O = LambInput['offspring'][number]
const off = (id: string, birth: string, sex: 'w' | 'm', kg: number | null, key: string | null = null): O => ({ id, birth_id: birth, animal_key: key, sex, stillborn: false, died_24h: false, died_on: null, birth_weight_kg: kg })

/** Ein Wurf je Lamm (Einzelgeburt), Geburt am 2026-10-09, heute also 30 Tage */
function input(offspring: O[], weights: LambInput['weights'] = []): LambInput {
  return {
    births: offspring.map((o) => ({ id: o.birth_id, dam_id: 'm', birth_date: '2026-10-09' })),
    offspring,
    animals: offspring.flatMap((o, i) => (o.animal_key ? [{ id: `a${i}`, ear_tag: o.animal_key, lauf_nr: null, name: null, birth_date: '2026-10-09', sex: o.sex, status: 'aktiv' }] : [])),
    weanings: [],
    weights,
  }
}
const w = (offspring_id: string, weigh_date: string, weight_kg: number) => ({ offspring_id, animal_id: null, weigh_date, weight_kg })

describe('Tageszunahme mit Schätzung', () => {
  it('rechnet mit erfasstem Geburtsgewicht wie bisher', () => {
    const [l] = buildLambs(input([off('o1', 'b1', 'w', 4)], [w('o1', '2026-11-08', 19)]), TODAY)
    expect(l.gainPerDay).toBe(500)
    expect(l.gainEstimated).toBeNull()
    const [r] = weighingsOfDay([l], '2026-11-08')
    expect(r.gain).toMatchObject({ gain: 500, basis: 'geburt', fromKg: 4 })
  })

  it('rechnet ohne Geburtsgewicht ab der ersten früheren Wägung', () => {
    const [l] = buildLambs(input([off('o1', 'b1', 'w', null)], [w('o1', '2026-10-29', 9), w('o1', '2026-11-08', 14)]), TODAY)
    expect(l.gainPerDay).toBe(500)
    expect(weighingsOfDay([l], '2026-11-08')[0].gain).toMatchObject({ gain: 500, basis: 'waegung', fromDate: '2026-10-29' })
    // die erste Wägung selbst hat keine frühere Grundlage und keine Schätzung (keine Geburtsgewichte)
    expect(weighingsOfDay([l], '2026-10-29')[0].gain).toBeNull()
  })

  it('schätzt das Geburtsgewicht als Median der gleichen Klasse ab 5 Werten', () => {
    const base = [4, 4.2, 4.4, 4.6, 4.8].map((kg, i) => off(`k${i}`, `bk${i}`, 'w', kg))
    const maenner = [6, 6].map((kg, i) => off(`m${i}`, `bm${i}`, 'm', kg))
    const x = off('x', 'bx', 'w', null)
    const lambs = buildLambs(input([...base, ...maenner, x], [w('x', '2026-11-08', 19.4)]), TODAY)
    const l = lambs.find((q) => q.key === 'x')!
    expect(l.birthEstimate).toEqual({ kg: 4.4, source: 'klasse', n: 5 })
    expect(l.gainPerDay).toBeNull()
    expect(l.gainEstimated).toMatchObject({ gain: 500, basis: 'geschaetzt' })
    expect(weighingsOfDay([l], '2026-11-08')[0].gain).toMatchObject({ gain: 500, basis: 'geschaetzt', fromKg: 4.4 })
  })

  it('fällt mit weniger als 5 Werten der Klasse auf alle erfassten Geburtsgewichte zurück', () => {
    const o = [off('a', 'ba', 'w', 4), off('b', 'bb', 'm', 5), off('c', 'bc', 'm', 6), off('x', 'bx', 'w', null)]
    const l = buildLambs(input(o), TODAY).find((q) => q.key === 'x')!
    expect(l.birthEstimate).toEqual({ kg: 5, source: 'alle', n: 3 })
  })

  it('nimmt die Vorgabe, wenn keine Geburtsgewichte erfasst sind, sonst keine Schätzung', () => {
    const o = [off('x', 'bx', 'w', null)]
    const wts = [w('x', '2026-11-08', 14.5)]
    expect(buildLambs(input(o, wts), TODAY, 4.5)[0].birthEstimate).toEqual({ kg: 4.5, source: 'vorgabe', n: 0 })
    expect(buildLambs(input(o, wts), TODAY, 4.5)[0].gainEstimated?.gain).toBe(333)
    const none = buildLambs(input(o, wts), TODAY)[0]
    expect(none.birthEstimate).toBeNull()
    expect(none.gainEstimated).toBeNull()
    expect(weighingsOfDay([none], '2026-11-08')[0].gain).toBeNull()
  })

  it('zählt tot geborene und Nullwerte nicht zur Schätzgrundlage', () => {
    const dead = { ...off('d', 'bd', 'w', 9), stillborn: true }
    expect(estimateBirthWeight([], { sex: 'w', litter: 1 }, null)).toBeNull()
    const l = buildLambs(input([dead, off('z', 'bz', 'w', 0), off('x', 'bx', 'w', null)]), TODAY).find((q) => q.key === 'x')!
    expect(l.birthEstimate).toBeNull()
  })
})

describe('Wägungen eines Tages', () => {
  const o = [off('a', 'ba', 'w', 4), off('b', 'bb', 'm', 4), off('c', 'bc', 'm', null)]
  const wts = [w('a', '2026-11-08', 16), w('b', '2026-11-08', 13), w('c', '2026-11-08', 20), w('a', '2026-10-30', 10)]
  const lambs = buildLambs(input(o, wts), TODAY)

  it('wählt den Tag und listet die Tage mit Wägungen', () => {
    expect(weighingDates(lambs)).toEqual(['2026-11-08', '2026-10-30'])
    expect(weighingsOfDay(lambs, '2026-11-08').map((r) => r.lamb.key).sort()).toEqual(['a', 'b', 'c'])
    expect(weighingsOfDay(lambs, '2026-10-30').map((r) => r.lamb.key)).toEqual(['a'])
    expect(weighingsOfDay(lambs, '2026-11-01')).toEqual([])
    expect(weighingsOfDay(lambs, '2026-11-08')[0].ageDays).toBe(30)
  })

  it('sortiert nach Gewicht und Zunahme, ohne Zunahme zuletzt', () => {
    const rows = weighingsOfDay(lambs, '2026-11-08')
    expect(sortWeighings(rows, 'kg').map((r) => r.kg)).toEqual([20, 16, 13])
    expect(sortWeighings(rows, 'kg', false).map((r) => r.kg)).toEqual([13, 16, 20])
    expect(sortWeighings(rows, 'gain').map((r) => r.lamb.key)).toEqual(['a', 'c', 'b']) // a: 667 g seit Wägung 30.10., c: geschätzt 533 g, b: 300 g
    const ohne = weighingsOfDay(buildLambs(input([off('x', 'bx', 'w', null), off('y', 'by', 'w', null)], [w('x', '2026-11-08', 9), w('y', '2026-10-20', 7), w('y', '2026-11-08', 12)]), TODAY), '2026-11-08')
    expect(sortWeighings(ohne, 'gain').map((r) => r.lamb.key)).toEqual(['y', 'x']) // x: weder Geburtsgewicht noch frühere Wägung
  })

  it('filtert ab … kg', () => {
    const rows = weighingsOfDay(lambs, '2026-11-08')
    expect(atLeastKg(rows, 15).map((r) => r.kg).sort()).toEqual([16, 20])
    expect(atLeastKg(rows, 16).length).toBe(2)
    expect(atLeastKg(rows, null).length).toBe(3)
    expect(atLeastKg(rows, 0).length).toBe(3)
  })

  it('fasst zusammen und kennzeichnet Schätzungen', () => {
    const rows = weighingsOfDay(lambs, '2026-11-08')
    const s = summarize(rows)
    expect(s).toMatchObject({ n: 3, avgKg: 16.3, nGain: 3, nEstimated: 1 })
    expect(s.avgGain).toBe(Math.round((667 + 300 + 533) / 3)) // Abschnitts-Zunahme (a: seit Wägung 30.10.)
    expect(summarize([])).toMatchObject({ n: 0, avgKg: null, avgGain: null })
    const est = buildLambs(input([off('a', 'ba', 'w', 4), off('x', 'bx', 'w', null)], [w('x', '2026-11-08', 19)]), TODAY)
    const rs = weighingsOfDay(est, '2026-11-08')
    expect(summarize(rs).nEstimated).toBe(1)
    expect(basisText(rs[0].gain!, (d) => d)).toContain('geschätzt')
  })
})

describe('Mütter markierter Lämmer', () => {
  it('ohne Doppel, Lämmer ohne bekannte Mutter übersprungen', () => {
    expect(damsOf([{ damId: 'm1' }, { damId: 'm2' }, { damId: 'm1' }, { damId: null }])).toEqual(['m1', 'm2'])
    expect(damsOf([{ damId: null }])).toEqual([])
  })
  it('schlägt den Namen der Merkliste vor', () => {
    expect(damListName('2026-12-04')).toBe('Lämmer weg 4.12.')
    expect(damListName('2026-11-08', 'Kälber')).toBe('Kälber weg 8.11.')
  })
})

describe('Zunahme des letzten Abschnitts', () => {
  it('ist die Zunahme seit der vorherigen Wägung, «seit Geburt» bleibt als Nebenangabe', () => {
    const ls = buildLambs(input([off('a', 'ba', 'w', 4)], [w('a', '2026-10-30', 10), w('a', '2026-11-08', 16)]), TODAY)
    const [r1] = weighingsOfDay(ls, '2026-10-30')
    const [r2] = weighingsOfDay(ls, '2026-11-08')
    expect(r1.seg?.gain).toBe(286) // 6 kg in 21 Tagen
    expect(r2.seg).toMatchObject({ gain: 667, days: 9 })
    expect(r2.gain).toMatchObject({ gain: 400, basis: 'geburt' }) // 12 kg in 30 Tagen
    expect(segmentGainAt(ls[0], '2026-11-08')?.gain).toBe(667)
    expect(segmentGainAt(ls[0], '2026-11-01')).toBeNull()
  })
  it('ohne Grundlage keine Abschnitts-Zunahme', () => {
    const [l] = buildLambs(input([off('x', 'bx', 'w', null)], [w('x', '2026-11-08', 14)]), TODAY)
    expect(weighingsOfDay([l], '2026-11-08')[0].seg).toBeNull()
  })
})

describe('zuletzt erfasst', () => {
  it('sortiert nach Erfassungszeit, neueste zuerst; ohne Zeit nach Reihenfolge', () => {
    const ws = [
      { ...w('o1', '2026-11-08', 14), updated_at: '2026-11-08T08:00:00.000Z' },
      { ...w('o2', '2026-11-08', 16), updated_at: '2026-11-08T09:30:00.000Z' },
      { ...w('o3', '2026-11-08', 15), updated_at: '2026-11-08T08:45:00.000Z' },
    ]
    const ls = buildLambs(input([off('o1', 'b1', 'w', 4), off('o2', 'b2', 'm', 4), off('o3', 'b3', 'w', 4)], ws), TODAY)
    const rows = weighingsOfDay(ls, '2026-11-08')
    expect(rows.every((r) => r.at)).toBe(true)
    expect(sortWeighings(rows, 'recent').map((r) => r.kg)).toEqual([16, 15, 14])
    expect(sortWeighings(rows, 'recent', false).map((r) => r.kg)).toEqual([14, 15, 16])
    // ohne Zeit: später in der Liste = neuer
    const plain = weighingsOfDay(buildLambs(input([off('o1', 'b1', 'w', 4), off('o2', 'b2', 'm', 4)], [w('o1', '2026-11-08', 14), w('o2', '2026-11-08', 16)]), TODAY), '2026-11-08')
    expect(plain.every((r) => r.at === null)).toBe(true)
    expect(sortWeighings(plain, 'recent').map((r) => r.kg)).toEqual([16, 14])
  })
})

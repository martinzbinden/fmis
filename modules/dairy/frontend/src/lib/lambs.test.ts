import { describe, expect, it } from 'vitest'
import { buildLambs, companionsByDam, gainAt, nursingByDam, sucklingLambsByDam, unmarkedLabel, type LambInput } from './lambs'

const TODAY = '2026-11-08'
const base = (): LambInput => ({
  births: [
    { id: 'b1', dam_id: 'aue1', birth_date: '2026-09-20' },
    { id: 'b2', dam_id: 'aue2', birth_date: '2026-11-01' },
    { id: 'b3', dam_id: 'aue3', birth_date: '2024-03-01' },
  ],
  offspring: [
    { id: 'o1', birth_id: 'b1', animal_key: 'CH1', sex: 'w', stillborn: false, died_24h: false, died_on: null, birth_weight_kg: 4 },
    { id: 'o2', birth_id: 'b1', animal_key: null, sex: 'm', stillborn: true, died_24h: false, died_on: null, birth_weight_kg: null },
    { id: 'o3', birth_id: 'b2', animal_key: null, sex: 'm', stillborn: false, died_24h: false, died_on: null, birth_weight_kg: 3.5 },
    { id: 'o4', birth_id: 'b3', animal_key: null, sex: 'w', stillborn: false, died_24h: false, died_on: null, birth_weight_kg: null },
  ],
  animals: [
    { id: 'l1', ear_tag: 'CH1', lauf_nr: null, name: null, birth_date: '2026-09-20', sex: 'w', status: 'aktiv' },
    { id: 'aue1', ear_tag: 'CH9', lauf_nr: '101', name: null, birth_date: '2020-02-01', sex: 'w', status: 'aktiv' },
    { id: 'zukauf', ear_tag: 'CH5', lauf_nr: null, name: null, birth_date: '2026-08-01', sex: 'm', status: 'aktiv' },
  ],
  weanings: [],
  weights: [],
})

describe('buildLambs', () => {
  it('nimmt lebende Jungtiere bis ein Jahr, mit und ohne Ohrmarke, auch ohne erfasste Geburt', () => {
    const lambs = buildLambs(base(), TODAY)
    expect(lambs.map((l) => l.key)).toEqual(['zukauf', 'o1', 'o3'])
    expect(lambs.find((l) => l.key === 'o1')).toMatchObject({ animalId: 'l1', ageDays: 49, litter: 2, damId: 'aue1', nursing: true })
    expect(lambs.find((l) => l.key === 'o3')).toMatchObject({ animalId: null, earTag: null, ageDays: 7 })
  })

  it('gilt nach dem Absetzen oder ab dem Höchstalter nicht mehr als saugend', () => {
    const input = base()
    input.weanings = [{ offspring_id: null, animal_id: 'l1', wean_date: '2026-11-05' }]
    const lambs = buildLambs(input, TODAY)
    expect(lambs.find((l) => l.key === 'o1')).toMatchObject({ nursing: false, weanDate: '2026-11-05' })
    expect(lambs.find((l) => l.key === 'zukauf')?.nursing).toBe(false) // ohne bekannte Mutter
    expect(nursingByDam(lambs)).toEqual(new Map([['aue2', 1]]))
  })

  it('Eimer: der neueste Entscheid gilt; am Eimer saugt nicht und zählt nicht als saugend bei der Mutter', () => {
    const input = base()
    input.bucket = [{ offspring_id: 'o3', animal_id: null, decision: 'eimer', decided_on: '2026-11-03' }]
    let lambs = buildLambs(input, TODAY)
    expect(lambs.find((l) => l.key === 'o3')).toMatchObject({ nursing: true, suckling: false, bucketFrom: '2026-11-03' })
    expect(nursingByDam(lambs).get('aue2')).toBeUndefined()
    input.bucket.push({ offspring_id: 'o3', animal_id: null, decision: 'mutter', decided_on: '2026-11-05' })
    lambs = buildLambs(input, TODAY)
    expect(lambs.find((l) => l.key === 'o3')).toMatchObject({ suckling: true, bucketFrom: null })
  })

  it('rechnet die Tageszunahme ab Geburtsgewicht', () => {
    const input = base()
    input.weights = [
      { offspring_id: 'o1', animal_id: null, weigh_date: '2026-10-20', weight_kg: 10 },
      { offspring_id: null, animal_id: 'l1', weigh_date: '2026-11-04', weight_kg: 13 },
    ]
    const l = buildLambs(input, TODAY).find((x) => x.key === 'o1')!
    expect(l.weights.map((w) => w.kg)).toEqual([10, 13])
    expect(l.gainPerDay).toBe(Math.round((9 * 1000) / 45))
  })

  it('verknüpft eine Ohrmarke nur mit dem Tier gleichen Geburtsdatums', () => {
    const input = base()
    input.animals[0].birth_date = '2019-01-01'
    const l = buildLambs(input, TODAY).find((x) => x.key === 'o1')!
    expect(l.animalId).toBeNull()
  })

  it('kennzeichnet Lämmer ohne Ohrmarke mit Meldezeitpunkt, Nummer im Wurf und Mutter', () => {
    expect(unmarkedLabel({ reportedAt: '2026-11-02T13:32:00', birthDate: '2026-11-02', litter: 3, litterIndex: 2 }, '101')).toBe('prov. 101-2 · gemeldet 2.11. 13:32 · 2/3 · Mutter 101')
    expect(unmarkedLabel({ reportedAt: null, birthDate: '2026-11-02', litter: 1, litterIndex: 1 }, null)).toBe('geboren 2.11.')
    // in Listen, die die Mutter daneben als Link zeigen
    expect(unmarkedLabel({ reportedAt: '2026-11-02T13:32:00', birthDate: '2026-11-02', litter: 3, litterIndex: 2 }, '101', { dam: false })).toBe('prov. 101-2 · gemeldet 2.11. 13:32 · 2/3')
  })

  it('lässt abgegangene Tiere weg', () => {
    const input = base()
    input.animals[0].status = 'abgegangen'
    expect(buildLambs(input, TODAY).some((l) => l.key === 'o1')).toBe(false)
  })
})

describe('provisorische Nummer', () => {
  it('bleibt fest, auch wenn ein Geschwister vorher die Ohrmarke bekommt', async () => {
    const { litterIndexOf, provisionalNr } = await import('./lambs')
    expect(litterIndexOf('CH99990001|2026-11-15|#2', 1)).toBe(3)
    expect(litterIndexOf('CH99990001|2026-11-15|CH99990002', 2)).toBe(2)
    expect(litterIndexOf(null, 1)).toBe(1)
    expect(provisionalNr('101', 2)).toBe('101-2')
  })
})

describe('Wägung am Geburtstag ohne Ohrmarke', () => {
  it('zählt als Geburtsgewicht statt der Schätzung und ist Grundlage der Tageszunahme', () => {
    const input = base()
    input.weights = [
      { offspring_id: 'o3', animal_id: null, weigh_date: '2026-11-01', weight_kg: 4.2 },
      { offspring_id: 'o3', animal_id: null, weigh_date: '2026-11-08', weight_kg: 5.6 },
    ]
    // erfasstes Geburtsgewicht am Nachkommen hat Vorrang
    expect(buildLambs(input, TODAY).find((l) => l.key === 'o3')).toMatchObject({ birthWeight: 3.5 })
    input.offspring.find((o) => o.id === 'o3')!.birth_weight_kg = null
    const l = buildLambs(input, TODAY).find((x) => x.key === 'o3')!
    expect(l).toMatchObject({ birthWeight: 4.2, birthEstimate: null, gainPerDay: 200, gainEstimated: null })
    expect(gainAt(l, '2026-11-08', 5.6)).toMatchObject({ basis: 'geburt', fromKg: 4.2, gain: 200 })
  })
})

describe('companionsByDam (Gruppenwechsel: wer mit der Mutter mitzieht)', () => {
  // erfundene Tiere: Aue «aue1» mit fünf Lämmern aus einer Geburt, je eines saugend, am Eimer, abgesetzt, abgegangen, ohne Ohrmarke
  const input = (): LambInput => ({
    births: [{ id: 'b1', dam_id: 'aue1', birth_date: '2026-10-20' }],
    offspring: ['s', 'e', 'a', 'x', 'u'].map((k) => ({ id: `o${k}`, birth_id: 'b1', animal_key: k === 'u' ? null : `CH7${k.toUpperCase()}`, sex: 'w' as const, stillborn: false, died_24h: false, died_on: null, birth_weight_kg: null })),
    animals: ['s', 'e', 'a', 'x'].map((k) => ({ id: `l${k}`, ear_tag: `CH7${k.toUpperCase()}`, lauf_nr: null, name: null, birth_date: '2026-10-20', sex: 'w' as const, status: k === 'x' ? 'abgegangen' : 'aktiv' })),
    weanings: [{ offspring_id: null, animal_id: 'la', wean_date: '2026-12-01' }],
    weights: [],
    bucket: [
      { offspring_id: 'oe', animal_id: null, decision: 'eimer', decided_on: '2026-10-25' },
      // Eimer erst nach dem Stichtag: bis dahin saugt es noch bei der Mutter
      { offspring_id: 'os', animal_id: null, decision: 'eimer', decided_on: '2026-12-20' },
    ],
  })
  const refs = ['ls', 'le', 'la', 'aue1'].map((id) => ({ id }))

  it('nur saugende mit Ohrmarke, aktiv, nicht abgesetzt, nicht am Eimer (Stand Stichtag)', () => {
    const byDam = sucklingLambsByDam(buildLambs(input(), '2026-12-10'))
    expect(byDam.get('aue1')).toEqual({ ids: ['ls'], untagged: 1 })
    expect(companionsByDam(['aue1'], byDam, refs)).toEqual(new Map([['aue1', [{ id: 'ls' }]]]))
  })

  it('ab dem Tag des Eimer-Entscheids nicht mehr', () => {
    expect(companionsByDam(['aue1'], sucklingLambsByDam(buildLambs(input(), '2026-12-20')), refs)).toEqual(new Map())
  })

  it('nur gefragte Mütter und aktive Tiere', () => {
    const byDam = sucklingLambsByDam(buildLambs(input(), '2026-12-10'))
    expect(companionsByDam(['andere'], byDam, refs)).toEqual(new Map())
    expect(companionsByDam(['aue1'], byDam, [{ id: 'aue1' }])).toEqual(new Map())
  })
})

import { describe, expect, it } from 'vitest'
import { descendantsOf, herdByKeyOf, litterOf, provisionalNumbers, visibleDescendants, type RelBirth, type RelPedigree } from './relatives'

// erfundene Tiere
const herd = herdByKeyOf([
  { id: 'berta', ear_tag: 'CH90000130', lauf_nr: '101', name: 'Berta', status: 'aktiv', sex: 'w' as const },
  { id: 'lamm1', ear_tag: 'CH9000.0141', lauf_nr: null, name: null, status: 'aktiv', sex: 'w' as const },
  { id: 'lamm2', ear_tag: 'CH90000152', lauf_nr: '205', name: 'Flocke', status: 'abgegangen', sex: 'm' as const },
  { id: 'alt', ear_tag: 'CH90000163', lauf_nr: '150', name: 'Alma', status: 'aktiv', sex: 'w' as const, birth_date: '2021-03-01' },
])

const off = (id: string, ear_tag: string | null, extra: Partial<RelBirth['offspring'][number]> = {}) => ({ id, ear_tag, sex: 'w' as const, stillborn: false, died_24h: false, died_on: null, ...extra })

const births: RelBirth[] = [
  { id: 'g1', dam_id: 'berta', birth_date: '2025-02-10', sire_key: 'CH90000999', sire_ear_tag: null, offspring: [off('o1', 'CH90000152')] },
  { id: 'g2', dam_id: 'berta', birth_date: '2026-02-01', sire_key: null, sire_ear_tag: 'CH9000.0999', offspring: [off('o2', 'CH90000141'), off('o3', null, { stillborn: true }), off('o4', null)] },
  { id: 'g3', dam_id: 'andere', birth_date: '2026-03-01', sire_key: 'CH90000999', sire_ear_tag: null, offspring: [off('o5', null)] },
]

const pedigree: RelPedigree[] = [
  { animal_key: 'CH90000152', ear_tag: 'CH90000152', sire_key: 'CH90000999', dam_key: 'CH90000130', name: 'Flocke', birth_date: '2025-02-10' },
  { animal_key: 'CH90000163', ear_tag: 'CH113900001631', sire_key: 'CH90000999', dam_key: 'CH90000174', name: 'Alma', birth_date: null },
  { animal_key: 'CH90000185', ear_tag: 'CH90000185', sire_key: null, dam_key: 'CH90000130', name: null, birth_date: '2019-04-04' },
]

describe('Nachkommen', () => {
  it('Mutter: eigene Geburten und Stammbaum, neueste zuerst, Wurf in Reihenfolge, ohne Doppel', () => {
    const list = descendantsOf({ animalId: 'berta', key: 'CH90000130', births, pedigree, herdByKey: herd })
    expect(list.map((d) => d.id)).toEqual(['o:o2', 'o:o3', 'o:o4', 'o:o1', 'p:CH90000185'])
    expect(list[0].herd?.id).toBe('lamm1')
    expect(list[1].dead).toBe(true)
    expect(list[3].herd?.status).toBe('abgegangen')
    expect(list[4].herd).toBeNull()
  })
  it('Vater: Geburten über sire_key oder Ohrmarke, dazu Stammbaum (Geburtsdatum aus dem Bestand)', () => {
    const list = descendantsOf({ animalId: 'widder', key: 'CH90000999', births, pedigree, herdByKey: herd })
    expect(list.map((d) => d.id)).toEqual(['o:o5', 'o:o2', 'o:o3', 'o:o4', 'o:o1', 'p:CH90000163'])
    expect(list.at(-1)?.birthDate).toBe('2021-03-01')
    expect(list.at(-1)?.herd?.id).toBe('alt')
  })
})

describe('Wurf', () => {
  it('Geschwister aus derselben Geburt', () => {
    const l = litterOf('CH90000141', births, herd)
    expect(l?.birth.id).toBe('g2')
    expect(l?.siblings.map((s) => s.offspringId)).toEqual(['o3', 'o4'])
  })
  it('ohne Geburt: null', () => {
    expect(litterOf('CH90000185', births, herd)).toBeNull()
    expect(litterOf(null, births, herd)).toBeNull()
  })
})

describe('provisorische Nummern', () => {
  it('je Mutter und Nummer im Wurf', () => {
    const y = (id: string, birth_id: string, dam_id: string) => ({ id, birth_id, dam_id, import_key: null, sex: null, stillborn: false, died_24h: false, died_on: null, ear_tag: null })
    const nr = provisionalNumbers([y('a1', 'g2', 'berta'), y('a2', 'g2', 'berta'), y('b1', 'g3', 'andere')], (d) => (d === 'berta' ? '101' : null))
    expect(nr.get('a1')).toBe('101-1')
    expect(nr.get('a2')).toBe('101-2')
    expect(nr.get('b1')).toBe('?-1')
  })
})

describe('sichtbare Nachkommen', () => {
  const list = Array.from({ length: 12 }, (_, i) => i)
  it('die neuesten 8, Rest aufklappbar', () => {
    expect(visibleDescendants(list, false)).toEqual({ shown: list.slice(0, 8), hidden: 4 })
    expect(visibleDescendants(list, true).hidden).toBe(0)
  })
  it('für ein, zwei weitere kein Knopf', () => {
    expect(visibleDescendants(list.slice(0, 10), false).hidden).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import type { AccessInput, CategoryDay } from '@fmis/tiere/lib/outdoorAccess'
import type { HerdGroup, HerdStay } from '@fmis/tiere/types'
import { gruppenAuslauf, gruppenJeTag, massgeblicheGruppen, wirksamerAuslauf } from './auslaufWirksam'

const base = { updated_at: '2026-10-03T00:00:00Z', deleted_at: null }
const g = (id: string, name: string, species: 'schafe' | 'rinder'): HerdGroup => ({ id, name, species, milking: false, active: true, sort_order: 0, notes: null, ...base })
const stay = (id: string, group_id: string, slot: 'stall' | 'weide', place: string, from: string, to: string | null = null): HerdStay => ({
  id,
  group_id,
  slot,
  location_id: slot === 'stall' ? place : null,
  parcel_id: slot === 'weide' ? place : null,
  day_only: false,
  from_date: from,
  to_date: to,
  notes: null,
  ...base,
})
const count = (id: string, group_id: string, category: string, n: number, from = '2026-10-01') => ({ id, group_id, category, count: n, from_date: from, to_date: null, notes: null, ...base })

// Testbetrieb (erfunden): Milchkühe im Stall mit zeitweisem Laufhof, Jungvieh teils auf der Weide, Schafe mit ständigem
// Laufhof, Mastrinder ohne Aufenthalt
const herd: AccessInput = {
  groups: [g('kuehe', 'Milchkühe', 'rinder'), g('jung', 'Jungvieh', 'rinder'), g('schafe', 'Melkherde', 'schafe'), g('mast', 'Mastrinder', 'rinder')],
  stays: [
    stay('s1', 'kuehe', 'stall', 'kuhstall', '2026-10-01'),
    stay('s2', 'jung', 'stall', 'laufstall', '2026-10-01'),
    stay('s3', 'jung', 'weide', 'wyden', '2026-11-03', '2026-11-04'),
    stay('s4', 'schafe', 'stall', 'melkstall', '2026-10-01'),
  ],
  members: [],
  counts: [
    count('c1', 'kuehe', 'kuehe', 6),
    count('c2', 'jung', 'kuehe', 10),
    count('c3', 'schafe', 'auen_gemolken', 30),
    count('c4', 'mast', 'rinder', 5),
  ],
  locations: [
    { id: 'kuhstall', laufhof: 'zeitweise' },
    { id: 'laufstall', laufhof: 'zeitweise' },
    { id: 'melkstall', laufhof: 'staendig' },
  ],
  laufhof: [{ id: 'l1', group_id: 'kuehe', entry_date: '2026-11-02', notes: null, ...base }],
}

const tage = gruppenJeTag(herd, '2026-10-20', '2026-11-10', '2026-11-06')
const kat = (d: string, k: 'kuehe' | 'rinder' | 'schafe' | 'kaelber') => tage.get(d)?.get(k)

describe('gruppenAuslauf', () => {
  it('Kurztext nennt nur die Gruppen, die den Wert tragen', () => {
    // 3.11.: Weide-Mehrheit; 2.11.: Mehrheit ohne Auslauf – jeweils nicht alle Gruppen nennen
    const x = gruppenAuslauf(kat('2026-11-03', 'kuehe'))!
    const o = gruppenAuslauf(kat('2026-11-02', 'kuehe'))!
    const erste = (t: string) => t.split('\n')[0]
    const zeichen = (r: typeof x, name: string) => r.gruppen!.find((g) => g.name === name)!.wert
    for (const r of [x, o]) for (const g of r.gruppen!) expect(erste(r.titel).includes(g.name)).toBe(r.wert === 'L' ? zeichen(r, g.name) !== '0' : zeichen(r, g.name) === r.wert)
  })
  it('Mehrheit auf der Weide = X, Mehrheit mit Auslauf = L, sonst 0', () => {
    // 3.11.: 10 von 16 Kühen auf der Weide
    expect(gruppenAuslauf(kat('2026-11-03', 'kuehe'))).toMatchObject({ wert: 'X', teilmenge: true })
    // 2.11.: 6 im Laufhof, 10 ohne Auslauf → 0 (Mehrheit ohne)
    expect(gruppenAuslauf(kat('2026-11-02', 'kuehe'))).toMatchObject({ wert: '0', teilmenge: true })
    // 5.11.: alle im Stall ohne Laufhofgang
    expect(gruppenAuslauf(kat('2026-11-05', 'kuehe'))).toMatchObject({ wert: '0', teilmenge: false })
    // Schafe: ständiger Laufhof
    expect(gruppenAuslauf(kat('2026-11-05', 'schafe'))).toMatchObject({ wert: 'L', teilmenge: false })
  })

  it('Weide und Laufhof zusammen ergeben L, wenn keine allein die Mehrheit hat', () => {
    const c: CategoryDay = {
      animals: 10,
      withAccess: 8,
      groups: [
        { id: 'a', name: 'A', animals: 4, kind: 'weide', located: true },
        { id: 'b', name: 'B', animals: 4, kind: 'laufhof', located: true },
        { id: 'c', name: 'C', animals: 2, kind: null, located: true },
      ],
    }
    expect(gruppenAuslauf(c)?.wert).toBe('L')
  })

  it('Gruppe ohne Aufenthalt deckt nichts ab und zählt nicht', () => {
    expect(kat('2026-11-05', 'rinder')).toBeDefined()
    expect(gruppenAuslauf(kat('2026-11-05', 'rinder'))).toBeNull()
    const titel = gruppenAuslauf({
      animals: 7,
      withAccess: 2,
      groups: [
        { id: 'a', name: 'Stall', animals: 2, kind: 'laufhof_staendig', located: true },
        { id: 'b', name: 'Ohne', animals: 5, kind: null, located: false },
      ],
    })
    expect(titel).toMatchObject({ wert: 'L', teilmenge: true })
    expect(titel?.titel).toContain('Ohne (5): ohne Aufenthalt, nicht gezählt')
    expect(titel?.titel).toContain('Stall (2): Laufhof (ständig)')
  })

  it('schlüsselt je massgebliche Gruppe auf: Wert aus der Art des Auslaufs, Farbe, Anzahl', () => {
    const c: CategoryDay = {
      animals: 14,
      withAccess: 8,
      groups: [
        { id: 'a', name: 'A', animals: 4, kind: 'weide', located: true, color: 'violett' },
        { id: 'b', name: 'B', animals: 3, kind: 'laufhof', located: true, color: null },
        { id: 'c', name: 'C', animals: 1, kind: 'laufhof_staendig', located: true },
        { id: 'd', name: 'D', animals: 2, kind: null, located: true },
        { id: 'e', name: 'E', animals: 4, kind: null, located: false, color: 'blau' },
      ],
    }
    expect(gruppenAuslauf(c)?.gruppen).toEqual([
      { id: 'a', name: 'A', farbe: 'violett', wert: 'X', anzahl: 4 },
      { id: 'b', name: 'B', farbe: null, wert: 'L', anzahl: 3 },
      { id: 'c', name: 'C', farbe: null, wert: 'L', anzahl: 1 },
      { id: 'd', name: 'D', farbe: null, wert: '0', anzahl: 2 },
    ])
  })

  it('Farbe der Gruppe kommt aus herd_groups.color', () => {
    const farbig: AccessInput = { ...herd, groups: herd.groups.map((x) => (x.id === 'jung' ? { ...x, color: 'ocker' } : x)) }
    const k = gruppenJeTag(farbig, '2026-11-03', '2026-11-03', '2026-11-06').get('2026-11-03')?.get('kuehe')
    expect(gruppenAuslauf(k)?.gruppen).toEqual([
      { id: 'kuehe', name: 'Milchkühe', farbe: null, wert: '0', anzahl: 6 },
      { id: 'jung', name: 'Jungvieh', farbe: 'ocker', wert: 'X', anzahl: 10 },
    ])
  })
})

describe('wirksamerAuslauf', () => {
  it('ab Stichtag: Gruppen allein, Tagesjournal ohne Wirkung', () => {
    const w = wirksamerAuslauf('2026-11-03', kat('2026-11-03', 'kuehe'), 'L', '2026-11-01')
    expect(w).toMatchObject({ wert: 'X', quelle: 'gruppen', massgeblich: true, journal: 'L' })
    expect(w.titel).toContain('Tagesjournal: L (ohne Wirkung)')
    expect(w.titel).toContain('Jungvieh (10): Weide')
  })

  it('ohne Gruppen gilt das Tagesjournal, auch nach dem Stichtag', () => {
    expect(wirksamerAuslauf('2026-11-05', kat('2026-11-05', 'kaelber'), 'L', '2026-11-01')).toMatchObject({ wert: 'L', quelle: 'journal', massgeblich: false })
    expect(wirksamerAuslauf('2026-11-05', kat('2026-11-05', 'rinder'), null, '2026-11-01')).toMatchObject({ wert: null, quelle: 'journal' })
    // ältere Geräte: true = L
    expect(wirksamerAuslauf('2026-11-05', undefined, true, '2026-11-01')).toMatchObject({ wert: 'L', quelle: 'journal' })
  })

  it('vor dem Stichtag: Tagesjournal geht vor, Gruppen füllen nur Lücken mit Auslauf', () => {
    expect(wirksamerAuslauf('2026-10-25', kat('2026-10-25', 'schafe'), '0', '2026-11-01')).toMatchObject({ wert: '0', quelle: 'journal', massgeblich: false })
    expect(wirksamerAuslauf('2026-10-25', kat('2026-10-25', 'schafe'), null, '2026-11-01')).toMatchObject({ wert: 'L', quelle: 'gruppen', massgeblich: false })
    // «0» aus den Gruppen füllt keine Lücke vor dem Stichtag
    expect(wirksamerAuslauf('2026-10-25', kat('2026-10-25', 'kuehe'), null, '2026-11-01')).toMatchObject({ wert: null, quelle: 'journal' })
  })

  it('nach heute keine Gruppenwerte', () => {
    expect(tage.has('2026-11-07')).toBe(false)
    expect(wirksamerAuslauf('2026-11-08', tage.get('2026-11-08')?.get('kuehe'), null, '2026-11-01').wert).toBeNull()
  })
})

describe('massgeblicheGruppen', () => {
  it('nur ab Stichtag und nur abgedeckte Kategorien', () => {
    const m = massgeblicheGruppen(herd, '2026-11-10', '2026-11-06', '2026-11-01')
    expect([...m.keys()]).toEqual(['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'])
    expect([...m.get('2026-11-03')!.keys()].sort()).toEqual(['kuehe', 'schafe'])
    expect(m.get('2026-11-03')!.get('kuehe')!.wert).toBe('X')
  })
})

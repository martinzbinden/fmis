import { describe, expect, it } from 'vitest'
import type { AnimalRef } from './animals'
import {
  animalCaptureHits,
  byRankHere,
  animalRank,
  animalTermSplits,
  browseFunctions,
  filterScope,
  functionHits,
  functionPath,
  moduleFunctions,
  norm,
  SEARCH_SCOPES,
  startCaptures,
  textRank,
  type SearchAction,
} from './search'

describe('Suche über alles', () => {
  it('vereinfacht Umlaute und Satzzeichen', () => {
    expect(norm('Trächtigkeit / Ültraschall')).toBe('trachtigkeit ultraschall')
    expect(textRank('trachtig', 'Trächtigkeit')).toBe(1)
    expect(textRank('geburt', 'Geburt')).toBe(0)
    expect(textRank('burt', 'Geburt')).toBe(2)
    expect(textRank('kalb', 'Geburt', 'abkalbung kalben')).toBe(1)
    expect(textRank('xyz', 'Geburt')).toBeNull()
  })

  it('findet Tiere über Laufnummer, Ohrmarken-Ende und Name', () => {
    const a = { ear_tag: 'CH12345678', lauf_nr: '101', name: 'Testlinde' }
    expect(animalRank('101', a)).toBe(0)
    expect(animalRank('10', a)).toBe(1)
    expect(animalRank('5678', a)).toBe(1)
    expect(animalRank('12345678', a)).toBe(0)
    expect(animalRank('3456', a)).toBe(2)
    expect(animalRank('345', a)).toBeNull()
    expect(animalRank('testl', a)).toBe(1)
    expect(animalRank('999', a)).toBeNull()
    // Rind (erfunden, 9000.0020.3): die vier grossen Ziffern stehen vor der Prüfziffer
    const r = { ear_tag: 'CH120900000203', lauf_nr: null, name: null }
    expect(animalRank('0020', r)).toBe(1)
    expect(animalRank('90000020', r)).toBe(0)
    expect(animalRank('900000203', r)).toBe(0)
    expect(animalRank('9000.0020.3', r)).toBe(0)
    expect(animalRank('120900000203', r)).toBe(0)
    expect(animalRank('0203', r)).toBe(2)
    expect(animalRank('0021', r)).toBeNull()
    const b = { ...a, birth_date: '2021-03-12' }
    expect(animalRank('12.3.2021', b)).toBe(1)
    expect(animalRank('testl 3.2021', b)).toBe(1)
    expect(animalRank('101 12.3.', b)).toBe(0)
    expect(animalRank('13.3.', b)).toBeNull()
  })

  it('leitet Funktionen aus Fussleiste und Seitentiteln ab, eigene Liste geht vor', () => {
    const m = {
      key: 'x',
      title: 'Modul X',
      icon: '🐑',
      navItems: [{ to: '', label: 'Heute', icon: '🏠' }],
      pageTitles: { 'tiere/:id': 'Tier', geburt: 'Geburt' },
      functions: [{ to: 'geburt', label: 'Geburt', icon: '🐣', keywords: 'ablammung' }],
    }
    expect(moduleFunctions(m).map((f) => f.to)).toEqual(['geburt', ''])
    const hits = functionHits([m], 'ablammung')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ to: '/x/geburt', icon: '🐣', group: 'funktionen' })
    // nur der Modulname passt: alle Seiten, aber weiter unten
    expect(functionHits([m], 'modul x').every((h) => h.rank === 3)).toBe(true)
  })

  it('übernimmt absolute Ziele unverändert', () => {
    expect(functionPath('x', 'geburt')).toBe('/x/geburt')
    expect(functionPath('x', '')).toBe('/x')
    expect(functionPath('x', '/livestock/schlachtungen')).toBe('/livestock/schlachtungen')
    const m = { key: 'x', title: 'Modul X', icon: 'kuh', navItems: [], functions: [{ to: '/import', label: 'Datenimport' }] }
    expect(functionHits([m], 'datenimport')[0]).toMatchObject({ to: '/import' })
  })
})

// erfundene Testtiere und Module
const tier = (id: string, lauf: string, name: string | null, sex: AnimalRef['sex'] = 'w'): AnimalRef => ({
  moduleKey: 'herde',
  id,
  ear_tag: `CH1200000${lauf}`,
  lauf_nr: lauf,
  name,
  label: lauf,
  sex,
  birth_date: '2022-04-01',
  species: 'schafe',
  parity: 1,
})
const links = (a: AnimalRef): SearchAction[] => [
  { label: 'Behandlung / Medikament', icon: 'behandlung', keywords: 'medikament spritze', to: `/herde/journal?tier=${a.id}&art=behandlung` },
  { label: 'Klauen', icon: 'klauen', to: `/herde/klauen?tier=${a.id}` },
  ...(a.sex === 'w' ? [{ label: 'Ablammung', icon: 'geburt', keywords: 'geburt', to: `/herde/geburt?tier=${a.id}` }] : []),
]
const herde = {
  key: 'herde',
  title: 'Testherde',
  icon: 'schaf',
  group: 'tiere' as const,
  navItems: [{ to: '', label: 'Heute', icon: 'home' }],
  functions: [
    { to: 'tiere', label: 'Tierliste' },
    { to: 'geburt', label: 'Geburt', icon: 'geburt', kind: 'erfassen' as const },
    { to: 'klauen', label: 'Klauen', icon: 'klauen', kind: 'erfassen' as const },
    { to: 'journal', label: 'Behandlung', icon: 'behandlung', kind: 'erfassen' as const },
    { to: 'journal?art=brunst', label: 'Brunst erfassen', kind: 'erfassen' as const, variant: true },
  ],
}
const hof = {
  key: 'hof',
  title: 'Testhof',
  icon: 'hof',
  navItems: [{ to: 'maschinen', label: 'Maschinen', icon: 'traktor' }],
  functions: [{ to: 'uebergabe', label: 'Übergabe', kind: 'erfassen' as const }],
}
const acker = { key: 'acker', title: 'Testacker', icon: 'karte', navItems: [{ to: '', label: 'Karte', icon: 'karte' }] }

describe('Bereiche und Erfassungen', () => {
  it('Erfassungsseiten landen in der Gruppe «Erfassen», Bereich filtert', () => {
    const hits = functionHits([herde], 'klauen')
    expect(hits[0]).toMatchObject({ group: 'erfassen', to: '/herde/klauen' })
    expect(functionHits([herde], 'tierliste')[0].group).toBe('funktionen')
    const groups = [{ group: 'tiere' as const, hits: [] }, { group: 'erfassen' as const, hits: [] }]
    expect(filterScope(groups, 'alles')).toHaveLength(2)
    expect(filterScope(groups, 'erfassen').map((g) => g.group)).toEqual(['erfassen'])
    expect(SEARCH_SCOPES.map((s) => s.key).slice(0, 4)).toEqual(['alles', 'tiere', 'erfassen', 'funktionen'])
  })

  it('Stöbern: je Modul, aktuelles Modul zuerst', () => {
    const b = browseFunctions([herde, hof, acker], 'erfassen', 'hof')
    expect(b.map((g) => g.moduleKey)).toEqual(['hof', 'herde'])
    expect(b[1].hits.map((h) => h.title)).toEqual(['Geburt', 'Klauen', 'Behandlung', 'Brunst erfassen'])
    expect(browseFunctions([herde, hof, acker], 'funktionen').map((g) => g.moduleKey)).toEqual(['herde', 'hof', 'acker'])
  })

  it('Start-Kacheln: Haupt-Erfassungen des Moduls, kürzlich benutzte zuerst', () => {
    const t = startCaptures([herde, hof], '/herde/tierinfo', [{ path: '/herde/journal' }])
    expect(t.map((h) => h.title)).toEqual(['Behandlung', 'Geburt', 'Klauen'])
    expect(startCaptures([herde, hof], '/herde', [], 2)).toHaveLength(2)
    // im Modul ohne Erfassungen: zuletzt benutzte, dann die des ersten Tiermoduls
    expect(startCaptures([hof, herde, acker], '/acker', [{ path: '/hof/uebergabe' }]).map((h) => h.to)).toEqual(['/hof/uebergabe', '/herde/geburt', '/herde/klauen', '/herde/journal'])
    expect(startCaptures([hof, herde], '/', []).map((h) => h.to)).toEqual(['/herde/geburt', '/herde/klauen', '/herde/journal'])
  })
})

describe('Tier + Erfassung in einem Begriff', () => {
  const animals = [tier('a1', '101', 'Testblume'), tier('a2', '102', 'Probewolke', 'm'), tier('a3', '1010', null)]
  const src = [{ moduleKey: 'herde', title: 'Testherde', animals, captureLinks: links }]

  it('teilt den Begriff in Tier und Rest', () => {
    expect(animalTermSplits('101')).toEqual([])
    expect(animalTermSplits('101 behandlung')).toEqual([
      { animal: '101', rest: 'behandlung' },
      { animal: 'behandlung', rest: '101' },
    ])
    expect(animalTermSplits('a b c')).toHaveLength(5)
    expect(animalTermSplits('a b c d e f g')).toEqual([])
  })

  it('Nummer vorne oder hinten, Name, Suchwörter', async () => {
    const h = await animalCaptureHits('101 behandlung', src)
    expect(h[0]).toMatchObject({ group: 'erfassen', title: 'Behandlung / Medikament · 101 · CH1200000101 Testblume', to: '/herde/journal?tier=a1&art=behandlung' })
    expect(h[0].rank).toBeLessThan(0)
    expect((await animalCaptureHits('behandlung 101', src))[0].to).toBe('/herde/journal?tier=a1&art=behandlung')
    expect((await animalCaptureHits('testblume klauen', src)).map((x) => x.to)).toEqual(['/herde/klauen?tier=a1'])
    expect((await animalCaptureHits('101 spritze', src))[0].to).toContain('art=behandlung')
    // Widder: keine Geburt
    expect(await animalCaptureHits('probewolke geburt', src)).toEqual([])
    expect(await animalCaptureHits('101 xyz', src)).toEqual([])
  })

  it('höchstens die besten Tiere, keine Explosion', async () => {
    const many = Array.from({ length: 50 }, (_, i) => tier(`m${i}`, `1${String(i).padStart(2, '0')}`, null))
    let calls = 0
    const h = await animalCaptureHits('1 klauen', [{ moduleKey: 'herde', title: 'Testherde', animals: many, captureLinks: (a) => (calls++, links(a)) }])
    expect(h).toHaveLength(3)
    expect(calls).toBe(3)
    // ohne passende Erfassung höchstens 10 Tiere geprüft
    calls = 0
    await animalCaptureHits('1 xyz', [{ moduleKey: 'herde', title: 'Testherde', animals: many, captureLinks: (a) => (calls++, links(a)) }])
    expect(calls).toBe(10)
  })

  it('stellt bei gleichem Rang die Treffer des aktuellen Moduls voran', () => {
    const hit = (to: string, rank = 1) => ({ key: to, group: 'erfassen' as const, title: 'Behandlung', to, rank })
    const list = [hit('/kuehe/journal'), hit('/schafe/journal'), hit('/kuehe/geburt', 0)]
    expect([...list].sort(byRankHere('schafe')).map((h) => h.to)).toEqual(['/kuehe/geburt', '/schafe/journal', '/kuehe/journal'])
    expect([...list].sort(byRankHere(null)).map((h) => h.to)).toEqual(['/kuehe/geburt', '/kuehe/journal', '/schafe/journal'])
  })
})

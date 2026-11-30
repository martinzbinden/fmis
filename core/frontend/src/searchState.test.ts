import { beforeEach, describe, expect, it } from 'vitest'
import {
  expandSearchGroup,
  getSearchState,
  hasResultsFor,
  resetSearch,
  searchHasDraft,
  setSearchQuery,
  setSearchResults,
  setSearchScope,
  updateSearchCaptures,
} from './searchState'
import type { SearchHit } from './search'

const hit = (key: string): SearchHit => ({ key, group: 'tiere', title: `Tier ${key}`, to: `/x?tier=${key}`, rank: 0 })

describe('Zustand der Suche über alles', () => {
  beforeEach(() => resetSearch())

  it('beginnt leer, ohne Punkt an der Lupe', () => {
    expect(getSearchState()).toMatchObject({ q: '', scope: 'alles', groups: [], groupsFor: null })
    expect(searchHasDraft()).toBe(false)
  })

  it('Treffer, aufgeklappte Gruppen und Erfassungen bleiben stehen (Wiederöffnen sucht nicht neu)', () => {
    setSearchQuery('12')
    setSearchResults('12', [{ group: 'tiere', hits: [hit('a'), hit('b')] }])
    expandSearchGroup('tiere')
    updateSearchCaptures((m) => new Map(m).set('a', [{ label: 'Wägung', icon: 'waage', to: '/w' }]))
    expect(hasResultsFor('12')).toBe(true)
    const s = getSearchState()
    expect(s.groups[0].hits).toHaveLength(2)
    expect(s.expanded.has('tiere')).toBe(true)
    expect(s.captures.get('a')).toHaveLength(1)
    expect(searchHasDraft()).toBe(true)
  })

  it('neuer Begriff oder Bereich klappt die Gruppen zu; Treffer gelten nur für ihren Begriff', () => {
    setSearchQuery('12')
    setSearchResults('12', [{ group: 'tiere', hits: [hit('a')] }])
    expandSearchGroup('tiere')
    setSearchScope('gruppen')
    expect(getSearchState().expanded.size).toBe(0)
    expandSearchGroup('tiere')
    setSearchQuery('123')
    expect(getSearchState().expanded.size).toBe(0)
    expect(hasResultsFor('123')).toBe(false)
  })

  it('gleicher Begriff nochmals gesetzt ändert nichts', () => {
    setSearchQuery('12')
    expandSearchGroup('tiere')
    const before = getSearchState()
    setSearchQuery('12')
    expect(getSearchState()).toBe(before)
  })

  it('nur Leerzeichen gilt nicht als angefangen', () => {
    setSearchQuery('   ')
    expect(searchHasDraft()).toBe(false)
  })

  it('Treffer gewählt (abgeschlossen): alles zurück', () => {
    setSearchQuery('12')
    setSearchScope('tiere')
    resetSearch()
    expect(getSearchState()).toMatchObject({ q: '', scope: 'alles', groupsFor: null })
    expect(searchHasDraft()).toBe(false)
  })
})

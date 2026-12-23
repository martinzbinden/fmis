import { describe, expect, it } from 'vitest'
import { columnNeighbors, infoLinkTarget, withInfo, withoutInfo } from './boardNeighbors'

describe('columnNeighbors', () => {
  const ids = ['a', 'b', 'c']
  it('Stelle und Nachbarn, am Rand keine', () => {
    expect(columnNeighbors(ids, 'b')).toEqual({ position: 2, total: 3, prev: 'a', next: 'c' })
    expect(columnNeighbors(ids, 'a')).toEqual({ position: 1, total: 3, prev: null, next: 'b' })
    expect(columnNeighbors(ids, 'c')).toEqual({ position: 3, total: 3, prev: 'b', next: null })
    expect(columnNeighbors(['a'], 'a')).toEqual({ position: 1, total: 1, prev: null, next: null })
  })
  it('Tier nicht in der Spalte (z.B. Mutter): weder Stelle noch Nachbarn', () => {
    expect(columnNeighbors(ids, 'x')).toEqual({ position: null, total: 3, prev: null, next: null })
    expect(columnNeighbors([], 'x', ids)).toEqual({ position: null, total: 0, prev: null, next: null })
  })
  it('Tier hat die Spalte eben verlassen: weiter von seiner alten Stelle aus', () => {
    expect(columnNeighbors(['a', 'c'], 'b', ids)).toEqual({ position: null, total: 2, prev: 'a', next: 'c' })
    // auch der Nachbar ist weg (Lamm zieht mit)
    expect(columnNeighbors(['a', 'd'], 'b', ['a', 'b', 'c', 'd'])).toMatchObject({ prev: 'a', next: 'd' })
    expect(columnNeighbors(['b', 'c'], 'a', ids)).toMatchObject({ prev: null, next: 'b' })
  })
})

describe('Adresse des Blatts', () => {
  const base = 'https://hof.test/dairy/dashboard?gruppe=herde%3Ag1&tier=t1'
  const params = new URL(base).searchParams
  it('ergänzt und entfernt nur die eigenen Angaben', () => {
    const open = withInfo(params, 'a1', 'g:g1')
    expect(open.toString()).toBe('gruppe=herde%3Ag1&tier=t1&info=a1&spalte=g%3Ag1')
    expect(withInfo(open, 'a2').toString()).toBe('gruppe=herde%3Ag1&tier=t1&info=a2&spalte=g%3Ag1')
    expect(withoutInfo(open).toString()).toBe(params.toString())
    expect(params.has('info')).toBe(false)
  })
  it('erkennt Links, die im Blatt bleiben', () => {
    expect(infoLinkTarget('/dairy/dashboard?info=a2', base)).toBe('a2')
    expect(infoLinkTarget('/dairy/dashboard?gruppe=herde:g2&tier=a2', base)).toBeNull()
    expect(infoLinkTarget('/dairy/tierinfo?tier=a2', base)).toBeNull()
    expect(infoLinkTarget('https://anderswo.test/dairy/dashboard?info=a2', base)).toBeNull()
    expect(infoLinkTarget('http://[', base)).toBeNull()
  })
})

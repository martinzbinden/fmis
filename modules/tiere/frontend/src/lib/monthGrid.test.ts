import { describe, expect, it } from 'vitest'
import { monthGrid } from './monthGrid'

describe('monthGrid', () => {
  it('beginnt am Montag mit leeren Feldern vor dem 1.', () => {
    // 1. Dezember 2026 ist ein Dienstag
    const g = monthGrid('2026-12')
    expect(g[0]).toBeNull()
    expect(g[1]).toBe('2026-12-01')
    expect(g.filter(Boolean)).toHaveLength(31)
    expect(g.length % 7).toBe(0)
    expect(g).toHaveLength(35)
  })

  it('Monat mit Montag als 1. hat kein leeres Feld vorne', () => {
    const g = monthGrid('2027-02') // 1.2.2027 ist ein Montag, 28 Tage
    expect(g[0]).toBe('2027-02-01')
    expect(g).toHaveLength(28)
  })

  it('Sonntag als 1. braucht sechs leere Felder und sechs Wochen', () => {
    const g = monthGrid('2026-03') // 1.3.2026 ist ein Sonntag
    expect(g.slice(0, 6)).toEqual([null, null, null, null, null, null])
    expect(g[6]).toBe('2026-03-01')
    expect(g).toHaveLength(42)
    expect(g[g.length - 1]).toBeNull()
  })

  it('Schaltjahr', () => {
    expect(monthGrid('2028-02').filter(Boolean)).toHaveLength(29)
  })
})

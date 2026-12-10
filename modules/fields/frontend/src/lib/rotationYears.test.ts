import { describe, expect, it } from 'vitest'
import { declarationYears, effectiveDeclarations, isSupersededPlan, lockedYears, pickYear } from './rotationYears'

// erfundene Betriebe
const d = (farm_id: string, jahr: number, source: 'import' | 'plan', id = `${farm_id}-${jahr}-${source}`) => ({ id, farm_id, jahr, source })

describe('lockedYears', () => {
  it('sperrt ein Jahr je Betrieb, sobald es eine Import-Zeile gibt', () => {
    const locked = lockedYears([d('a', 2025, 'import'), d('a', 2026, 'plan'), d('b', 2026, 'import'), d('b', 2027, 'plan')])
    expect([...locked].sort()).toEqual(['a|2025', 'b|2026'])
  })

  it('ohne Import kein Schloss', () => {
    expect(lockedYears([d('a', 2027, 'plan')]).size).toBe(0)
    expect(lockedYears([]).size).toBe(0)
  })
})

describe('überholte Planungen', () => {
  const rows = [d('a', 2025, 'import'), d('a', 2025, 'plan', 'alt'), d('a', 2026, 'plan', 'neu'), d('b', 2025, 'plan', 'anderer')]
  it('Plan in deklariertem Jahr desselben Betriebs ist überholt', () => {
    const locked = lockedYears(rows)
    expect(isSupersededPlan(rows[1], locked)).toBe(true)
    expect(isSupersededPlan(rows[0], locked)).toBe(false)
    expect(isSupersededPlan(rows[2], locked)).toBe(false)
    // anderer Betrieb im selben Jahr: nicht gesperrt
    expect(isSupersededPlan(rows[3], locked)).toBe(false)
  })
  it('effectiveDeclarations lässt sie weg', () => {
    expect(effectiveDeclarations(rows).map((r) => r.id)).toEqual(['a-2025-import', 'neu', 'anderer'])
  })
})

describe('Jahrauswahl', () => {
  const years = declarationYears([{ jahr: 2024 }, { jahr: 2022 }, { jahr: 2024 }, { jahr: 2027 }])
  it('Jahre aufsteigend ohne Doppel', () => {
    expect(years).toEqual([2022, 2024, 2027])
  })
  it('Jahr aus der URL, falls es Daten hat', () => {
    expect(pickYear(years, '2022', 2024)).toBe(2022)
    expect(pickYear(years, '2023', 2024)).toBe(2024)
    expect(pickYear(years, 'abc', 2024)).toBe(2024)
  })
  it('sonst laufendes Jahr, sonst das jüngste mit Daten', () => {
    expect(pickYear(years, null, 2024)).toBe(2024)
    expect(pickYear(years, null, 2026)).toBe(2027)
    expect(pickYear([], null, 2026)).toBeNull()
  })
})

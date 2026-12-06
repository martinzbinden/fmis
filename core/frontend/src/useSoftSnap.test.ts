import { describe, expect, it } from 'vitest'
import { snapDelta } from './useSoftSnap'

describe('snapDelta', () => {
  it('knapp unter dem Ziel: nach unten scrollen', () => {
    expect(snapDelta(40, 4, 64)).toBe(36)
  })

  it('knapp darüber (Block teils weggescrollt): nach oben', () => {
    expect(snapDelta(-30, 4, 64)).toBe(-34)
  })

  it('schon (fast) am Ziel: nichts', () => {
    expect(snapDelta(4, 4, 64)).toBeNull()
    expect(snapDelta(6, 4, 64)).toBeNull()
    expect(snapDelta(2, 4, 64)).toBeNull()
    expect(snapDelta(7, 4, 64)).toBe(3)
  })

  it('Schwelle zählt noch, darüber hinaus nichts', () => {
    expect(snapDelta(68, 4, 64)).toBe(64)
    expect(snapDelta(69, 4, 64)).toBeNull()
    expect(snapDelta(-60, 4, 64)).toBe(-64)
    expect(snapDelta(-61, 4, 64)).toBeNull()
  })

  it('weit weg (Statistik unter der Tabelle): nichts', () => {
    expect(snapDelta(-900, 4, 64)).toBeNull()
    expect(snapDelta(500, 4, 64)).toBeNull()
  })
})

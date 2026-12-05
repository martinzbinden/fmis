import { describe, expect, it } from 'vitest'
import { BAR_HIDDEN, NAVIGATE_GRACE_MS, barVisible, nextBarState, stepKey } from './undoBarState'

const step = (id = 1, n = 1, undone = false) => ({ id, changes: { length: n }, undone })

describe('Sichtbarkeit der Rückgängig-Leiste', () => {
  const shown = nextBarState(BAR_HIDDEN, { type: 'change', key: '1:1', path: '/dairy/stall', now: 1000 })

  it('erscheint nach einer Änderung', () => {
    expect(barVisible(BAR_HIDDEN, step())).toBe(false)
    expect(barVisible(shown, step())).toBe(true)
  })

  it('bleibt auf demselben Bildschirm beliebig lange', () => {
    expect(nextBarState(shown, { type: 'navigate', path: '/dairy/stall', now: 999_999 })).toBe(shown)
  })

  it('verschwindet beim Seitenwechsel nach der Gnadenfrist', () => {
    const s = nextBarState(shown, { type: 'navigate', path: '/dairy/tiere', now: 1000 + NAVIGATE_GRACE_MS + 1 })
    expect(barVisible(s, step())).toBe(false)
  })

  it('folgt einer Weiterleitung unmittelbar nach dem Speichern', () => {
    const s = nextBarState(shown, { type: 'navigate', path: '/dairy', now: 1500 })
    expect(barVisible(s, step())).toBe(true)
    // danach gilt die neue Seite: ein weiterer Wechsel später blendet aus
    const later = nextBarState(s, { type: 'navigate', path: '/dairy/tiere', now: 1500 + NAVIGATE_GRACE_MS + 1 })
    expect(barVisible(later, step())).toBe(false)
  })

  it('verschwindet mit ✕', () => {
    expect(barVisible(nextBarState(shown, { type: 'close' }), step())).toBe(false)
  })

  it('eine neue Änderung ersetzt den Inhalt und zeigt die Leiste wieder', () => {
    const closed = nextBarState(shown, { type: 'close' })
    const again = nextBarState(closed, { type: 'change', key: stepKey(step(2, 1)), path: '/dairy/stall', now: 5000 })
    expect(barVisible(again, step(2, 1))).toBe(true)
    expect(barVisible(again, step(1, 1))).toBe(false)
  })

  it('wächst der Schritt (weitere Änderung im selben Zug), bleibt der Schlüssel massgebend', () => {
    expect(barVisible(shown, step(1, 2))).toBe(false)
  })

  it('ist weg, sobald der letzte Schritt zurückgenommen wurde', () => {
    expect(barVisible(shown, step(1, 1, true))).toBe(false)
    expect(barVisible(shown, undefined)).toBe(false)
  })

  it('Seitenwechsel ohne Leiste ändert nichts', () => {
    expect(nextBarState(BAR_HIDDEN, { type: 'navigate', path: '/x', now: 1 })).toBe(BAR_HIDDEN)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAwakeController, idleLimitMs, isAwakeSetting, INTERACTION_THROTTLE_MS } from './wakeLock'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const MIN = 60_000

describe('idleLimitMs', () => {
  it('rechnet die Einstellung um', () => {
    expect(idleLimitMs('immer')).toBeNull()
    expect(idleLimitMs('aus')).toBe(0)
    expect(idleLimitMs('3')).toBe(3 * MIN)
    expect(isAwakeSetting('10')).toBe(true)
    expect(isAwakeSetting('7')).toBe(false)
  })
})

describe('createAwakeController', () => {
  it('immer: hält sofort und lässt nie los', () => {
    const hold = vi.fn()
    createAwakeController('immer', hold)
    expect(hold).toHaveBeenCalledTimes(1)
    expect(hold).toHaveBeenLastCalledWith(true)
    vi.advanceTimersByTime(60 * MIN)
    expect(hold).toHaveBeenCalledTimes(1)
  })

  it('aus: hält nie', () => {
    const hold = vi.fn()
    const c = createAwakeController('aus', hold)
    c.interaction()
    expect(hold).toHaveBeenCalledTimes(1)
    expect(hold).toHaveBeenLastCalledWith(false)
  })

  it('nach N Minuten ohne Bedienung wird losgelassen, eine Bedienung holt zurück', () => {
    const hold = vi.fn()
    const c = createAwakeController('3', hold)
    vi.advanceTimersByTime(3 * MIN - 1)
    expect(hold).toHaveBeenLastCalledWith(true)
    vi.advanceTimersByTime(1)
    expect(hold).toHaveBeenLastCalledWith(false)
    c.interaction()
    expect(hold).toHaveBeenLastCalledWith(true)
    vi.advanceTimersByTime(3 * MIN)
    expect(hold).toHaveBeenLastCalledWith(false)
  })

  it('Bedienung startet die Zeit neu', () => {
    const hold = vi.fn()
    const c = createAwakeController('1', hold)
    vi.advanceTimersByTime(50_000)
    c.interaction()
    vi.advanceTimersByTime(50_000)
    expect(hold).toHaveBeenLastCalledWith(true)
    vi.advanceTimersByTime(10_000)
    expect(hold).toHaveBeenLastCalledWith(false)
  })

  it('Bedienungen dicht hintereinander werden gedrosselt', () => {
    const hold = vi.fn()
    const c = createAwakeController('1', hold)
    vi.advanceTimersByTime(10_000)
    c.interaction() // zählt
    vi.advanceTimersByTime(INTERACTION_THROTTLE_MS - 1)
    c.interaction() // gedrosselt: Zeit läuft von der ersten weiter
    vi.advanceTimersByTime(60_000 - INTERACTION_THROTTLE_MS + 1)
    expect(hold).toHaveBeenLastCalledWith(false)
  })

  it('im Hintergrund nicht halten, zurück im Vordergrund wieder', () => {
    const hold = vi.fn()
    const c = createAwakeController('immer', hold)
    c.setVisible(false)
    expect(hold).toHaveBeenLastCalledWith(false)
    c.setVisible(true)
    expect(hold).toHaveBeenLastCalledWith(true)
  })

  it('Einstellung wechseln wirkt sofort', () => {
    const hold = vi.fn()
    const c = createAwakeController('immer', hold)
    c.setSetting('aus')
    expect(hold).toHaveBeenLastCalledWith(false)
    c.setSetting('5')
    expect(hold).toHaveBeenLastCalledWith(true)
    vi.advanceTimersByTime(5 * MIN)
    expect(hold).toHaveBeenLastCalledWith(false)
    c.setSetting('immer')
    expect(hold).toHaveBeenLastCalledWith(true)
  })

  it('stop löst die Sperre und stoppt die Zeit', () => {
    const hold = vi.fn()
    const c = createAwakeController('1', hold)
    c.stop()
    expect(hold).toHaveBeenLastCalledWith(false)
    const n = hold.mock.calls.length
    vi.advanceTimersByTime(5 * MIN)
    expect(hold.mock.calls.length).toBe(n)
  })
})

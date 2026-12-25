import { afterEach, describe, expect, it, vi } from 'vitest'
import { bluetoothSupported, getReaderWay, setReaderWay, subscribeReaderWay } from './choice'

afterEach(() => {
  setReaderWay('server')
  vi.unstubAllGlobals()
})

function storage() {
  const m = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) })
  return m
}

describe('Weg zum Lesegerät', () => {
  it('Vorgabe Server, Wahl bleibt gespeichert, Unbekanntes gilt nicht', () => {
    const m = storage()
    expect(getReaderWay()).toBe('server')
    setReaderWay('bluetooth')
    expect(getReaderWay()).toBe('bluetooth')
    expect([...m.values()]).toEqual(['bluetooth'])
    setReaderWay('server')
    expect(m.size).toBe(0)
    m.set('fmis_reader_way', 'funk')
    expect(getReaderWay()).toBe('server')
  })
  it('ohne Speicher gilt die Wahl bis zum Neuladen', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(getReaderWay()).toBe('server')
    setReaderWay('wlan')
    expect(getReaderWay()).toBe('wlan')
    storage()
    setReaderWay('server')
    expect(getReaderWay()).toBe('server')
  })
  it('meldet Änderungen', () => {
    storage()
    const cb = vi.fn()
    const stop = subscribeReaderWay(cb)
    setReaderWay('wlan')
    stop()
    setReaderWay('server')
    expect(cb).toHaveBeenCalledTimes(1)
  })
  it('Web Serial wird am Merkmal erkannt', () => {
    vi.stubGlobal('navigator', {})
    expect(bluetoothSupported()).toBe(false)
    vi.stubGlobal('navigator', { serial: {} })
    expect(bluetoothSupported()).toBe(true)
  })
})

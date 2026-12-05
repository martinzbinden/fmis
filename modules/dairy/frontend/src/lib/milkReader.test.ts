import { describe, expect, it } from 'vitest'
import { readerStatus, type SessionState } from './milkReader'

const NOW = Date.parse('2026-12-05T06:00:00Z')
const base: SessionState = {
  active: true, session_date: '2026-12-05', capacity: 12, current_bank_id: null, bank_number: 1, reads: 3, last_read_at: null, last_error: null,
  started_by: null, handshake: '5|x', last_ignored: null, host: null, port: null, connected_since: null, pings: 4, pongs: 4,
  last_pong_at: '2026-12-05T05:59:50Z', rtt_ms: 120.4, noise_bytes: 0, frames: 3,
}

describe('readerStatus', () => {
  it('verbunden mit Umlaufzeit', () => {
    const r = readerStatus(base, NOW)
    expect(r).toMatchObject({ kind: 'connected', label: 'Leser verbunden', detail: '120 ms', isLatency: true, dot: 'bg-green-500' })
  })
  it('getrennt ohne Sitzung, Ersatzangabe ohne Lesung', () => {
    expect(readerStatus(null, NOW)).toMatchObject({ kind: 'off', label: 'Leser getrennt', detail: '–', isLatency: false })
  })
  it('getrennt zeigt die letzte Lesung als Ersatz', () => {
    const r = readerStatus({ ...base, active: false, last_read_at: '2026-12-05T05:00:00Z' }, NOW)
    expect(r.kind).toBe('off')
    expect(r.detail).toMatch(/^gelesen \d{2}:\d{2}$/)
  })
  it('Störung bei Fehler oder fehlender Antwort', () => {
    expect(readerStatus({ ...base, last_error: 'timed out' }, NOW).kind).toBe('fault')
    expect(readerStatus({ ...base, last_pong_at: '2026-12-05T05:50:00Z' }, NOW).kind).toBe('fault')
  })
  it('Fehler der beendeten Sitzung bleibt Störung', () => {
    expect(readerStatus({ ...base, active: false, last_error: 'refused' }, NOW).kind).toBe('fault')
  })
  it('ohne Handshake: verbinde', () => {
    expect(readerStatus({ ...base, handshake: null }, NOW)).toMatchObject({ kind: 'connecting', label: 'Verbinde…' })
  })
  it('mässige Umlaufzeit: gelb', () => {
    expect(readerStatus({ ...base, rtt_ms: 800 }, NOW).dot).toBe('bg-amber-400')
  })
})

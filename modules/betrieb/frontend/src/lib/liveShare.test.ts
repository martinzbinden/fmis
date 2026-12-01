import { describe, expect, it } from 'vitest'
import { ageText, FADE_AFTER_S, fleetView, HEARTBEAT_MS, HIDE_AFTER_S, MAX_FIX_AGE_MS, REPORT_EVERY_MS, shouldReport, type LivePosition } from './liveShare'
import type { Fix } from './trackingSession'

const T0 = 1_800_000_000_000

function pos(p: Partial<LivePosition>): LivePosition {
  return {
    device_id: 'geraet-x',
    track_id: 'spur-x',
    lat: 46.9,
    lng: 7.5,
    accuracy_m: 4,
    speed_ms: 2,
    heading_deg: 90,
    machine: 'Traktor Test',
    machine_id: 'm-x',
    work_type: 'Mähen',
    operator: 'Fahrer Test',
    started_at: '2027-01-15T08:00:00Z',
    age_s: 0,
    ...p,
  }
}

describe('Andere Maschinen: Alter, Verfall, eigene nicht doppelt', () => {
  const own = { deviceId: 'eigenes-geraet' }

  it('altert mit der Zeit seit dem Abruf: blass ab 2 min, weg ab 10 min', () => {
    const list = [pos({ age_s: 30 })]
    expect(fleetView(list, T0, T0, own)[0]).toMatchObject({ ageS: 30, stale: false })
    // 90 s später ohne neuen Abruf: 120 s alt → blass
    expect(fleetView(list, T0, T0 + 90_000, own)[0]).toMatchObject({ ageS: FADE_AFTER_S, stale: true })
    // 10 min seit der Position: weg
    expect(fleetView(list, T0, T0 + (HIDE_AFTER_S - 30) * 1000, own)).toEqual([])
  })

  it('vom Server schon alt geliefert: gleich blass bzw. gar nicht', () => {
    expect(fleetView([pos({ age_s: 200 })], T0, T0, own)[0].stale).toBe(true)
    expect(fleetView([pos({ age_s: HIDE_AFTER_S + 1 })], T0, T0, own)).toEqual([])
  })

  it('das eigene Gerät, die eigene Spur und die eigene Maschine erscheinen nicht als «andere»', () => {
    const list = [
      pos({ device_id: 'eigenes-geraet', machine_id: 'm-1', machine: 'A' }),
      pos({ device_id: 'g2', track_id: 'eigene-spur', machine_id: 'm-2', machine: 'B' }),
      pos({ device_id: 'g3', machine_id: 'eigene-maschine', machine: 'C' }),
      pos({ device_id: 'g4', machine_id: 'm-4', machine: 'D' }),
    ]
    const out = fleetView(list, T0, T0, { deviceId: 'eigenes-geraet', trackId: 'eigene-spur', machineId: 'eigene-maschine' })
    expect(out.map((m) => m.machine)).toEqual(['D'])
  })

  it('je Maschine nur die neueste Position (zwei Geräte melden dieselbe Maschine)', () => {
    const list = [
      pos({ device_id: 'g1', machine_id: 'm-1', machine: 'Traktor A', age_s: 50, lat: 46.1 }),
      pos({ device_id: 'g2', machine_id: 'm-1', machine: 'Traktor A', age_s: 5, lat: 46.2 }),
      // ohne machine_id: nach Name, gross/klein egal
      pos({ device_id: 'g3', machine_id: null, machine: 'Mäher', age_s: 9, lat: 46.3 }),
      pos({ device_id: 'g4', machine_id: null, machine: 'mäher ', age_s: 2, lat: 46.4 }),
      // ganz ohne Maschine: je Gerät
      pos({ device_id: 'g5', machine_id: null, machine: null }),
      pos({ device_id: 'g6', machine_id: null, machine: null }),
    ]
    const out = fleetView(list, T0, T0, own)
    expect(out).toHaveLength(4)
    expect(out.find((m) => m.machine_id === 'm-1')?.lat).toBe(46.2)
    expect(out.find((m) => m.machine?.trim().toLowerCase() === 'mäher')?.lat).toBe(46.4)
  })

  it('Alter als Text', () => {
    expect(ageText(3)).toBe('jetzt')
    expect(ageText(40)).toBe('vor 40 s')
    expect(ageText(185)).toBe('vor 3 min')
  })
})

describe('Melden: massvoller Takt', () => {
  const fix = (lat: number, at: number): Fix => ({ lat, lng: 7.5, accuracyM: 4, timestamp: at, speedMs: null, headingDeg: null })
  const dLat5m = 5 / 111_320

  it('erste Meldung sofort, auch nach neuer Spur', () => {
    expect(shouldReport(null, fix(46.9, T0), 's1', T0)).toBe(true)
    expect(shouldReport({ lat: 46.9, lng: 7.5, at: T0, trackId: 's1' }, fix(46.9, T0), 's2', T0 + 1000)).toBe(true)
  })

  it('in Fahrt höchstens alle 12 s', () => {
    const last = { lat: 46.9, lng: 7.5, at: T0, trackId: 's1' }
    expect(shouldReport(last, fix(46.9 + 10 * dLat5m, T0 + 5000), 's1', T0 + 5000)).toBe(false)
    expect(shouldReport(last, fix(46.9 + 10 * dLat5m, T0 + REPORT_EVERY_MS), 's1', T0 + REPORT_EVERY_MS)).toBe(true)
  })

  it('stehend ohne Änderung nur ein Lebenszeichen alle 90 s', () => {
    const last = { lat: 46.9, lng: 7.5, at: T0, trackId: 's1' }
    expect(shouldReport(last, fix(46.9 + dLat5m / 5, T0 + 30_000), 's1', T0 + 30_000)).toBe(false)
    expect(shouldReport(last, fix(46.9, T0 + HEARTBEAT_MS), 's1', T0 + HEARTBEAT_MS)).toBe(true)
  })

  it('GPS weg (letzter Punkt zu alt): nichts melden', () => {
    expect(shouldReport(null, fix(46.9, T0), 's1', T0 + MAX_FIX_AGE_MS + 1)).toBe(false)
  })
})

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// Spur schreiben: nur mitzählen (keine lokale Datenbank im Test)
const writes: { id: string; point_count: number; ended_at: string | null }[] = []
vi.mock('../db/write', () => ({
  upsertRow: vi.fn(async (_t: string, row: { id: string; point_count: number; ended_at: string | null }) => {
    writes.push({ id: row.id, point_count: row.point_count, ended_at: row.ended_at })
  }),
  softDeleteRow: vi.fn(),
}))
vi.mock('../db/pglite', () => ({ getDb: vi.fn() }))

import { closePanel, currentPanel, openPanel, panelNavigated } from '@fmis/core/headerPanel'
import { backToTrackingPanel, headingText, openTrackingFull, TRACKING_PATH, trackingSummary } from './trackingView'
import { getSession, startSession, stopSession } from './trackingSession'

// GPS und Browser nachbilden: watchPosition liefert die Punkte, die der Test schickt
let onFix: ((p: GeolocationPosition) => void) | null = null
const clearWatch = vi.fn()
const store = new Map<string, string>()

beforeAll(() => {
  vi.stubGlobal('navigator', {
    onLine: true,
    geolocation: {
      watchPosition: (ok: (p: GeolocationPosition) => void) => {
        onFix = ok
        return 7
      },
      clearWatch,
    },
  })
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  })
  const style = {} as CSSStyleDeclaration
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: vi.fn(), removeEventListener: vi.fn(), documentElement: { style }, body: { style } })
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
})
afterAll(() => {
  vi.unstubAllGlobals()
})

const T0 = Date.parse('2027-01-15T08:00:00Z')
let n = 0
/** nächster Punkt: 1 s später, 2 m weiter nach Norden */
function fix() {
  n++
  onFix!({
    coords: { latitude: 46.9 + (n * 2) / 111_320, longitude: 7.5, accuracy: 3, speed: 2, heading: 0, altitude: null, altitudeAccuracy: null },
    timestamp: T0 + n * 1000,
  } as unknown as GeolocationPosition)
}

describe('Tracking: Seitenfenster ↔ Vollbild unterbricht die Aufzeichnung nicht', () => {
  it('Vollbild hin und zurück: gleiche Spur, alle Punkte, GPS bleibt an', async () => {
    const navigate = vi.fn()
    const track = startSession(2027, { label: null, widthM: 3, workType: 'Mähen', machine: 'Traktor Test', operator: null })
    // am PC im Seitenfenster
    openPanel('tracking')
    for (let i = 0; i < 5; i++) fix()
    expect(getSession().points).toHaveLength(5)

    // Vollbild
    openTrackingFull(navigate, '/betrieb/dienste')
    panelNavigated()
    expect(navigate).toHaveBeenLastCalledWith(TRACKING_PATH, { state: { from: '/betrieb/dienste' } })
    expect(currentPanel()).toBeNull()
    for (let i = 0; i < 5; i++) fix()

    // zurück ins Seitenfenster: der Seitenwechsel schliesst es nicht gleich wieder
    backToTrackingPanel(navigate, '/betrieb/dienste')
    panelNavigated()
    expect(navigate).toHaveBeenLastCalledWith('/betrieb/dienste')
    expect(currentPanel()).toBe('tracking')
    for (let i = 0; i < 5; i++) fix()

    // Fenster schliessen und wieder öffnen, anderes Fenster dazwischen
    closePanel()
    openPanel('verlauf')
    openPanel('tracking')
    fix()

    const s = getSession()
    expect(s.track?.id).toBe(track.id)
    expect(s.points).toHaveLength(16)
    expect(s.points.map((p) => p.timestamp)).toEqual(Array.from({ length: 16 }, (_, i) => T0 + (i + 1) * 1000))
    expect(clearWatch).not.toHaveBeenCalled()
    expect(writes.every((w) => w.ended_at == null)).toBe(true)

    // erst Stopp beendet: alle Punkte in der Spur
    const ended = await stopSession()
    expect(ended?.id).toBe(track.id)
    expect(clearWatch).toHaveBeenCalledTimes(1)
    expect(writes[writes.length - 1]).toMatchObject({ id: track.id, point_count: 16 })
    expect(writes[writes.length - 1].ended_at).not.toBeNull()
    closePanel()
  })

  it('zurück ohne Herkunft oder aus dem Tracking selbst: Übersicht', () => {
    const navigate = vi.fn()
    backToTrackingPanel(navigate, null)
    expect(navigate).toHaveBeenLastCalledWith('/dashboard')
    backToTrackingPanel(navigate, TRACKING_PATH)
    expect(navigate).toHaveBeenLastCalledWith('/dashboard')
    closePanel()
  })
})

describe('Kennzahlen im Seitenfenster', () => {
  it('Strecke, Dauer, Kurs aus der Fahrt, Alter der Position', () => {
    const pts = Array.from({ length: 11 }, (_, i) => ({ lat: 46.9, lng: 7.5 + (i * 2) / 76_000, timestamp: T0 + i * 1000 }))
    const s = trackingSummary(pts, { lat: 46.9, lng: 7.5, accuracyM: 3, timestamp: T0 + 10_000, speedMs: null, headingDeg: null }, new Date(T0 - 60_000).toISOString(), T0 + 13_000)
    expect(s.distanceM).toBeGreaterThan(19)
    expect(s.distanceM).toBeLessThan(21.5)
    expect(s.durationMs).toBe(73_000)
    expect(Math.round(s.headingDeg!)).toBe(90)
    expect(s.fixAgeS).toBe(3)
    expect(s.speedMs).toBeGreaterThan(1.8)
  })

  it('ohne Fahrt: Kurs vom GPS, sonst keiner', () => {
    const f = { lat: 46.9, lng: 7.5, accuracyM: 3, timestamp: T0, speedMs: 0, headingDeg: 180 }
    expect(trackingSummary([], f, null, T0).headingDeg).toBe(180)
    expect(trackingSummary([], { ...f, headingDeg: null }, null, T0).headingDeg).toBeNull()
    expect(trackingSummary([], null, null, T0)).toMatchObject({ fixAgeS: null, speedMs: null, distanceM: 0 })
  })

  it('Kurs als Text', () => {
    expect(headingText(93)).toBe('O (93°)')
    expect(headingText(359)).toBe('N (359°)')
    expect(headingText(225)).toBe('SW (225°)')
  })
})

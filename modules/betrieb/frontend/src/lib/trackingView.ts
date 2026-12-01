// Tracking am PC zuerst als Seitenfenster (components/TrackingPanel.tsx), «Vollbild» = die grosse Ansicht
// (pages/Tracking.tsx), von dort zurück ins Seitenfenster. Am Handy wie bisher direkt die grosse Ansicht.
// Die Aufzeichnung lebt ausserhalb beider Ansichten (trackingSession.ts): Öffnen, Schliessen, Wechseln und
// Vergrössern ändern nur, was angezeigt wird.

import { closePanel, openPanel } from '@fmis/core/headerPanel'
import { haversineMeters } from './geo'
import { bearingDeg, recentSpeed } from './slurry'
import type { Fix } from './trackingSession'
import type { TrackPoint } from './tracking'

export const TRACKING_PATH = '/betrieb/tracking'
export const TRACKING_PANEL = 'tracking' as const

type Navigate = (to: string, opts?: { state?: unknown; replace?: boolean }) => void

/** Seitenfenster → grosse Ansicht. `from`: Seite, zu der «zurück» führt. */
export function openTrackingFull(navigate: Navigate, from: string): void {
  closePanel(TRACKING_PANEL)
  navigate(TRACKING_PATH, { state: { from } })
}

/** Grosse Ansicht → wieder Seitenfenster über der Seite, von der man kam. */
export function backToTrackingPanel(navigate: Navigate, from: string | null): void {
  // der Seitenwechsel schliesst das Fenster sonst gleich wieder (headerPanel.panelNavigated)
  openPanel(TRACKING_PANEL, { survivesNavigation: true })
  navigate(from && !from.startsWith(TRACKING_PATH) ? from : '/dashboard')
}

export interface TrackingSummary {
  durationMs: number
  distanceM: number
  /** GPS-Tempo, sonst aus den letzten Punkten */
  speedMs: number | null
  /** aus der Fahrt (letzte ≥ 6 m), sonst vom GPS */
  headingDeg: number | null
  /** Alter des letzten GPS-Punkts */
  fixAgeS: number | null
}

/** Kennzahlen für das Seitenfenster aus dem, was die Aufzeichnung ohnehin hat. */
export function trackingSummary(points: TrackPoint[], fix: Fix | null, startedAt: string | null, now: number): TrackingSummary {
  let distanceM = 0
  for (let i = 1; i < points.length; i++) distanceM += haversineMeters(points[i - 1], points[i])
  const pts = points.map((p) => ({ lat: p.lat, lng: p.lng, t: p.timestamp }))
  let headingDeg: number | null = null
  const end = pts[pts.length - 1]
  if (end) {
    for (let i = pts.length - 2; i >= 0; i--) {
      if (haversineMeters(pts[i], end) >= 6) {
        headingDeg = bearingDeg(pts[i], end)
        break
      }
    }
  }
  headingDeg ??= fix?.headingDeg ?? null
  const started = startedAt ? Date.parse(startedAt) : NaN
  return {
    durationMs: Number.isFinite(started) ? Math.max(0, now - started) : 0,
    distanceM,
    speedMs: fix?.speedMs ?? recentSpeed(pts),
    headingDeg,
    fixAgeS: fix ? Math.max(0, (now - fix.timestamp) / 1000) : null,
  }
}

const DIRS = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW']
/** 93 → «O (93°)» */
export function headingText(deg: number): string {
  const d = ((deg % 360) + 360) % 360
  return `${DIRS[Math.round(d / 45) % 8]} (${Math.round(d)}°)`
}

export function durationText(ms: number): string {
  const m = Math.floor(ms / 60000)
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`
}

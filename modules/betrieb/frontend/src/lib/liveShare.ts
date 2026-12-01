// Wer ist gerade wo (backend/app/live_positions.py): ein Gerät mit laufender Aufzeichnung meldet seine letzte
// Position, der PC zeigt die anderen Maschinen auf der Karte und in der Liste «Unterwegs» (TrackingPanel.tsx).
//
// Melden: nur während das Tracking auf diesem Gerät läuft, nur online, alle REPORT_EVERY_MS und nur nach Bewegung
// (≥ MIN_MOVE_M); steht die Maschine, höchstens alle HEARTBEAT_MS ein Lebenszeichen, damit sie am PC nicht als
// verschwunden gilt. Offline wird nichts aufgestaut: die nächste Meldung ersetzt einfach die letzte. Kein eigenes
// GPS und kein Wake Lock: gelesen wird der Stand der Aufzeichnung (trackingSession.ts). Beim Stopp oder Ausschalten
// löscht das Gerät seinen Eintrag. Der Fahrer sieht im Tracking, dass geteilt wird, und kann es ausschalten.

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { API_URL, getToken } from '@fmis/core/auth'
import { haversineMeters } from './geo'
import { getSession, subscribeSession, type Fix, type SessionState } from './trackingSession'

export interface LivePosition {
  device_id: string
  track_id: string
  lat: number
  lng: number
  accuracy_m: number | null
  speed_ms: number | null
  heading_deg: number | null
  machine: string | null
  machine_id: string | null
  work_type: string | null
  operator: string | null
  started_at: string | null
  /** Alter beim Abruf (Serveruhr) */
  age_s: number
}

/** Takt der Meldungen während der Fahrt */
export const REPORT_EVERY_MS = 12_000
/** Lebenszeichen einer stehenden Maschine (unter FADE_AFTER_S, damit sie nicht verblasst) */
export const HEARTBEAT_MS = 90_000
/** Bewegung, ab der neu gemeldet wird */
export const MIN_MOVE_M = 5
/** Ältere GPS-Punkte werden nicht gemeldet (GPS weg); der Server nimmt bis 120 s an */
export const MAX_FIX_AGE_MS = 60_000
/** Abruf am PC */
export const POLL_MS = 15_000
/** Ab diesem Alter blass */
export const FADE_AFTER_S = 120
/** Ab diesem Alter nicht mehr gezeigt (Server löscht ebenfalls nach 10 min) */
export const HIDE_AFTER_S = 600

// --- Gerät und Einstellung ---

const DEVICE_KEY = 'fmis_tracking_device_id'
const SHARE_KEY = 'fmis_tracking_share_position'
let memoryDeviceId: string | null = null

/** Zufällige Kennung dieses Geräts (nur für «letzte Position je Gerät»). */
export function deviceId(): string {
  try {
    const v = localStorage.getItem(DEVICE_KEY)
    if (v) return v
    const id = crypto.randomUUID()
    localStorage.setItem(DEVICE_KEY, id)
    return id
  } catch {
    memoryDeviceId ??= crypto.randomUUID()
    return memoryDeviceId
  }
}

const shareListeners = new Set<() => void>()
/** Position teilen, solange aufgezeichnet wird (Vorgabe: ja). */
export function sharingEnabled(): boolean {
  try {
    return localStorage.getItem(SHARE_KEY) !== '0'
  } catch {
    return true
  }
}
export function setSharing(on: boolean): void {
  try {
    localStorage.setItem(SHARE_KEY, on ? '1' : '0')
  } catch {
    // egal: gilt dann bis zum Neuladen nicht
  }
  shareListeners.forEach((l) => l())
}
export function useSharing(): boolean {
  return useSyncExternalStore(
    (l) => {
      shareListeners.add(l)
      return () => shareListeners.delete(l)
    },
    sharingEnabled,
  )
}

// --- Melden ---

export interface LastReport {
  lat: number
  lng: number
  at: number
  trackId: string
}

/** Soll jetzt gemeldet werden? (rein, für Tests) */
export function shouldReport(last: LastReport | null, fix: Fix, trackId: string, now: number): boolean {
  if (now - fix.timestamp > MAX_FIX_AGE_MS) return false
  if (!last || last.trackId !== trackId) return true
  const since = now - last.at
  if (since < REPORT_EVERY_MS) return false
  if (haversineMeters(last, fix) >= MIN_MOVE_M) return true
  return since >= HEARTBEAT_MS
}

/** Was gemeldet wird (rein, für Tests). */
export function reportBody(s: SessionState, device: string, now: number) {
  const t = s.track!
  const f = s.fix!
  return {
    device_id: device,
    track_id: t.id,
    lat: f.lat,
    lng: f.lng,
    accuracy_m: f.accuracyM,
    speed_ms: f.speedMs != null && f.speedMs >= 0 ? f.speedMs : null,
    heading_deg: f.headingDeg,
    age_ms: Math.max(0, Math.round(now - f.timestamp)),
    machine: t.machine,
    machine_id: t.machine_id,
    work_type: t.work_type ?? t.label,
    operator: t.operator,
    started_at: t.started_at,
  }
}

const authHeaders = (): Record<string, string> => ({ Authorization: `Bearer ${getToken()}` })
const online = () => typeof navigator === 'undefined' || navigator.onLine !== false

let last: LastReport | null = null
/** Hat der Server einen Eintrag dieses Geräts (dann beim Stopp löschen)? */
let shared = false
let timer: ReturnType<typeof setInterval> | null = null
let started = false
let sending = false
/** letzter Versuch (auch erfolglos): sofortige Meldungen höchstens im Takt */
let lastAttempt = 0

async function send(now = Date.now()): Promise<void> {
  const s = getSession()
  if (sending || !s.track || !s.fix || !sharingEnabled() || !online() || !getToken()) return
  if (!shouldReport(last, s.fix, s.track.id, now)) return
  sending = true
  lastAttempt = now
  try {
    const res = await fetch(`${API_URL}/betrieb/live/position`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(reportBody(s, deviceId(), now)),
    })
    // nur bei Erfolg merken; sonst beim nächsten Takt neu (nichts aufstauen)
    if (res.ok) {
      last = { lat: s.fix.lat, lng: s.fix.lng, at: now, trackId: s.track.id }
      shared = true
    }
  } catch {
    // offline o.ä.: nächster Takt
  } finally {
    sending = false
  }
}

function unshare(): void {
  last = null
  if (!shared || !getToken()) return
  shared = false
  void fetch(`${API_URL}/betrieb/live/position/${deviceId()}`, { method: 'DELETE', headers: authHeaders(), keepalive: true }).catch(() => undefined)
}

function sync(): void {
  const s = getSession()
  const active = !!s.track && sharingEnabled()
  if (active && !timer) {
    timer = setInterval(() => void send(), REPORT_EVERY_MS)
  }
  if (!active && timer) {
    clearInterval(timer)
    timer = null
  }
  if (!active) unshare()
  // sofort melden, wenn noch nichts gemeldet ist (Start, Fortsetzen, neue Spur)
  else if (s.fix && (!last || last.trackId !== s.track!.id) && Date.now() - lastAttempt >= REPORT_EVERY_MS) void send()
}

/** Einmal in der App (TrackingBadge): meldet, solange auf diesem Gerät aufgezeichnet wird. */
export function startLiveShare(): void {
  if (started) return
  started = true
  subscribeSession(sync)
  shareListeners.add(sync)
  sync()
}

// --- Anzeigen ---

export interface FleetMarker extends LivePosition {
  /** Alter jetzt (Abrufalter + Zeit seit dem Abruf) */
  ageS: number
  /** älter als FADE_AFTER_S: blass */
  stale: boolean
}

/** Andere Maschinen für Karte und Liste (rein, für Tests): altern, Verfall, ohne das eigene Gerät und die eigene
 * Maschine, je Maschine nur die neueste Position. */
export function fleetView(
  list: LivePosition[],
  fetchedAt: number,
  now: number,
  own: { deviceId: string; trackId?: string | null; machineId?: string | null },
): FleetMarker[] {
  const since = Math.max(0, (now - fetchedAt) / 1000)
  const best = new Map<string, FleetMarker>()
  for (const p of list) {
    if (p.device_id === own.deviceId) continue
    if (own.trackId && p.track_id === own.trackId) continue
    if (own.machineId && p.machine_id === own.machineId) continue
    const ageS = p.age_s + since
    if (ageS >= HIDE_AFTER_S) continue
    const key = p.machine_id ?? (p.machine ? `name:${p.machine.trim().toLowerCase()}` : `gerät:${p.device_id}`)
    const prev = best.get(key)
    if (prev && prev.ageS <= ageS) continue
    best.set(key, { ...p, ageS, stale: ageS >= FADE_AFTER_S })
  }
  return [...best.values()].sort((a, b) => (a.machine ?? '').localeCompare(b.machine ?? '', 'de-CH') || a.ageS - b.ageS)
}

/** «jetzt», «vor 40 s», «vor 3 min» */
export function ageText(s: number): string {
  if (s < 15) return 'jetzt'
  if (s < 90) return `vor ${Math.round(s)} s`
  return `vor ${Math.round(s / 60)} min`
}

/** Abruf der anderen Maschinen, solange `enabled` (Fenster/Vollbild offen, Recht zum Lesen). */
export function useLiveFleet(enabled: boolean): { markers: FleetMarker[]; error: boolean; loaded: boolean } {
  const [data, setData] = useState<{ list: LivePosition[]; at: number } | null>(null)
  const [error, setError] = useState(false)
  const [now, setNow] = useState(Date.now())
  const s = useSyncExternalStore(subscribeSession, getSession)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const load = async () => {
      if (!online() || !getToken() || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return
      try {
        const res = await fetch(`${API_URL}/betrieb/live/positions`, { headers: authHeaders() })
        if (!res.ok) throw new Error(String(res.status))
        const body = (await res.json()) as { positions: LivePosition[] }
        if (!cancelled) {
          setData({ list: body.positions, at: Date.now() })
          setError(false)
        }
      } catch {
        if (!cancelled) setError(true)
      }
    }
    void load()
    const poll = setInterval(() => void load(), POLL_MS)
    const tick = setInterval(() => setNow(Date.now()), 5000)
    return () => {
      cancelled = true
      clearInterval(poll)
      clearInterval(tick)
    }
  }, [enabled])
  const trackId = s.track?.id ?? null
  const machineId = s.track?.machine_id ?? null
  const markers = useMemo(
    () => (data ? fleetView(data.list, data.at, now, { deviceId: deviceId(), trackId, machineId }) : []),
    [data, now, trackId, machineId],
  )
  return { markers, error, loaded: data != null }
}

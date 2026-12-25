// Milchwägung: Zustand der Leser-Verbindung für die schmale Statuszeile (pages/Milchwaegung.tsx). Rein (testbar).

import type { DirectState } from '@fmis/core/directReader/connection'

export interface SessionState {
  active: boolean
  session_date: string | null
  capacity: number
  current_bank_id: string | null
  bank_number: number
  reads: number
  last_read_at: string | null
  last_error: string | null
  started_by: string | null
  handshake: string | null
  last_ignored: string | null
  host: string | null
  port: number | null
  connected_since: string | null
  pings: number
  pongs: number
  last_pong_at: string | null
  rtt_ms: number | null
  noise_bytes: number
  frames: number
}

/** Verbindungsqualität aus Keep-alive-Antworten: Alter der letzten Antwort und Umlaufzeit.
 * (Eine Funksignalstärke liefert das Protokoll nicht.) */
export function quality(s: SessionState, now: number): { label: string; color: string } {
  if (!s.active || !s.handshake) return { label: '–', color: 'text-gray-500' }
  if (s.pings === 0) return { label: 'noch kein Keep-alive', color: 'text-gray-500' }
  const age = s.last_pong_at ? (now - new Date(s.last_pong_at).getTime()) / 1000 : Infinity
  if (age > 65) return { label: `keine Antwort seit ${Number.isFinite(age) ? Math.round(age) + ' s' : 'Beginn'}`, color: 'text-red-600' }
  if ((s.rtt_ms ?? 0) > 1500) return { label: `träge (${Math.round(s.rtt_ms!)} ms)`, color: 'text-amber-600' }
  if ((s.rtt_ms ?? 0) > 300) return { label: `mässig (${Math.round(s.rtt_ms!)} ms)`, color: 'text-amber-600' }
  return { label: `gut (${s.rtt_ms != null ? Math.round(s.rtt_ms) + ' ms' : 'ok'})`, color: 'text-green-600' }
}

export type ReaderKind = 'connected' | 'connecting' | 'off' | 'fault'

export interface ReaderStatus {
  kind: ReaderKind
  /** «Leser verbunden» / «Verbinde…» / «Leser getrennt» / «Leser: Störung» */
  label: string
  /** Farbe der Ampel (Hintergrund) */
  dot: string
  /** Farbe des Statustexts */
  text: string
  /** Kleine Zeile darunter: Umlaufzeit «123 ms», sonst Zeit der letzten Lesung, sonst «–» */
  detail: string
  /** `detail` ist eine echte Umlaufzeit (sonst Ersatzangabe) */
  isLatency: boolean
  /** bei Störung: kurzer Grund für die Zeile («nicht erreichbar», «Gerät belegt» …) */
  reason: string | null
  /** bei Störung: der lange Fehlertext für die Verbindungsdetails (null = keine Antwort mehr) */
  error: string | null
}

/** Kurzer Grund einer Störung für die schmale Zeile; der lange Text gehört in die Verbindungsdetails. */
export function faultReason(err: string | null | undefined): string {
  if (!err) return 'keine Antwort'
  if (isBusy(err)) return 'Gerät belegt'
  if (isUnreachable(err)) return 'nicht erreichbar'
  return 'Verbindung fehlgeschlagen'
}

/** Das Gerät bedient gerade eine andere Verbindung (Antwort 409 des Servers). */
export function isBusy(err: string): boolean {
  return /belegt|bereits von einer anderen/i.test(err)
}

/** Leser nicht erreichbar (ausgeschaltet, anderes WLAN, keine Antwort) statt eines anderen Fehlers. */
export function isUnreachable(err: string): boolean {
  return /nicht erreichbar|unreachable|route to host|refused|timed out|keine Antwort innert/i.test(err)
}

function hhmm(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })
}

/** Ampel und Texte der Statuszeile. Störung: Fehler des Servers oder keine Keep-alive-Antwort mehr (> 65 s).
 * `fetchError`: letzter fehlgeschlagener Abruf vom Gerät ohne Live-Verbindung («Letzte Lesungen holen», automatischer
 * Abruf); er zählt nur, solange keine Live-Sitzung läuft. */
export function readerStatus(s: SessionState | null, now: number, fetchError: string | null = null): ReaderStatus {
  const lastRead = s?.last_read_at ? hhmm(s.last_read_at) : ''
  const fallback = lastRead ? `gelesen ${lastRead}` : '–'
  const fault = (error: string | null, detail: string, isLatency: boolean): ReaderStatus => ({
    kind: 'fault', label: 'Leser: Störung', dot: 'bg-red-500', text: 'text-red-700', detail, isLatency, reason: faultReason(error), error,
  })
  if (!s || !s.active) {
    // nicht verbunden; ein Fehler der letzten Sitzung oder des letzten Abrufs bleibt sichtbar
    const error = fetchError ?? s?.last_error ?? null
    if (error) return fault(error, fallback, false)
    return { kind: 'off', label: 'Leser getrennt', dot: 'bg-gray-300', text: 'text-gray-600', detail: fallback, isLatency: false, reason: null, error: null }
  }
  const q = quality(s, now)
  const stale = q.color === 'text-red-600'
  if (s.last_error || stale) return fault(s.last_error, s.rtt_ms != null ? `${Math.round(s.rtt_ms)} ms` : fallback, s.rtt_ms != null)
  if (!s.handshake) return { kind: 'connecting', label: 'Verbinde…', dot: 'bg-amber-400', text: 'text-amber-700', detail: fallback, isLatency: false, reason: null, error: null }
  const slow = q.color === 'text-amber-600'
  return {
    kind: 'connected',
    label: 'Leser verbunden',
    dot: slow ? 'bg-amber-400' : 'bg-green-500',
    text: slow ? 'text-amber-700' : 'text-green-800',
    detail: s.rtt_ms != null ? `${Math.round(s.rtt_ms)} ms` : fallback,
    isLatency: s.rtt_ms != null,
    reason: null,
    error: null,
  }
}

export interface DirectLive {
  /** «Bluetooth» / «WLAN direkt» */
  wayLabel: string
  /** die Seite nimmt Lesungen auf */
  listening: boolean
  /** seit dem Verbinden aufgenommen */
  reads: number
  /** letzte Lesung, falls übersprungen */
  skipped: string | null
  /** Fehler, nach dem es nicht von selbst weitergeht (Verbindung, Abruf) */
  error: string | null
  /** die Sitzung über das Hofnetz läuft noch: so lange nimmt die Seite nicht selbst auf */
  serverActive: boolean
}

/** Statuszeile auf dem direkten Weg (Bluetooth, WLAN direkt). */
export function directStatus(state: Pick<DirectState, 'phase' | 'message' | 'retrying'>, live: DirectLive): ReaderStatus {
  const row = (kind: ReaderKind, label: string, dot: string, text: string, detail: string | null, error: string | null = null): ReaderStatus => ({
    kind, label, dot, text, detail: detail ?? '–', isLatency: false, reason: null, error,
  })
  if (live.serverActive) return row('fault', 'Das Hofnetz liest noch', 'bg-amber-400', 'text-amber-700', 'zuerst dort trennen')
  if (live.listening) {
    const last = live.skipped ? `übersprungen: ${live.skipped}` : null
    const count = `${live.reads} gelesen`
    if (state.phase === 'ready') return row('connected', `${live.wayLabel} verbunden · ${count}`, 'bg-green-500', 'text-green-800', last ?? 'bereit: Ohrmarke lesen')
    if (state.phase === 'error') return row('fault', 'Verbindung unterbrochen, versuche es wieder …', 'bg-amber-400', 'text-amber-700', state.message, state.message)
    return row('connecting', 'Verbinde …', 'bg-amber-400', 'text-amber-700', live.reads > 0 ? count : null)
  }
  if (live.error) return row('fault', 'Leser: Störung', 'bg-red-500', 'text-red-700', live.error, live.error)
  if (state.phase === 'connecting') return row('connecting', 'Verbinde …', 'bg-amber-400', 'text-amber-700', null)
  if (state.phase === 'ready') return row('off', `${live.wayLabel} bereit, Aufnahme aus`, 'bg-gray-300', 'text-gray-600', 'zum Aufnehmen «Verbinden» antippen')
  if (state.phase === 'error' && state.message) return row('fault', 'Leser: Störung', 'bg-red-500', 'text-red-700', state.message, state.message)
  return row('off', 'Leser getrennt', 'bg-gray-300', 'text-gray-600', live.reads > 0 ? `${live.reads} gelesen` : `Weg: ${live.wayLabel}`)
}

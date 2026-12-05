// Milchwägung: Zustand der Leser-Verbindung für die schmale Statuszeile (pages/Milchwaegung.tsx). Rein (testbar).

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
}

function hhmm(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })
}

/** Ampel und Texte der Statuszeile. Störung: Fehler des Servers oder keine Keep-alive-Antwort mehr (> 65 s). */
export function readerStatus(s: SessionState | null, now: number): ReaderStatus {
  const lastRead = s?.last_read_at ? hhmm(s.last_read_at) : ''
  const fallback = lastRead ? `gelesen ${lastRead}` : '–'
  if (!s || !s.active) {
    // nicht verbunden; ein Fehler der letzten Sitzung bleibt sichtbar
    if (s?.last_error) return { kind: 'fault', label: 'Leser: Störung', dot: 'bg-red-500', text: 'text-red-700', detail: fallback, isLatency: false }
    return { kind: 'off', label: 'Leser getrennt', dot: 'bg-gray-300', text: 'text-gray-600', detail: fallback, isLatency: false }
  }
  const q = quality(s, now)
  const stale = q.color === 'text-red-600'
  if (s.last_error || stale) return { kind: 'fault', label: 'Leser: Störung', dot: 'bg-red-500', text: 'text-red-700', detail: s.rtt_ms != null ? `${Math.round(s.rtt_ms)} ms` : fallback, isLatency: s.rtt_ms != null }
  if (!s.handshake) return { kind: 'connecting', label: 'Verbinde…', dot: 'bg-amber-400', text: 'text-amber-700', detail: fallback, isLatency: false }
  const slow = q.color === 'text-amber-600'
  return {
    kind: 'connected',
    label: 'Leser verbunden',
    dot: slow ? 'bg-amber-400' : 'bg-green-500',
    text: slow ? 'text-amber-700' : 'text-green-800',
    detail: s.rtt_ms != null ? `${Math.round(s.rtt_ms)} ms` : fallback,
    isLatency: s.rtt_ms != null,
  }
}

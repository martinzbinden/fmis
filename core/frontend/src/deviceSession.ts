// Gerätefreigabe per QR-Code (Server: core/backend/fmis_core/device_sessions.py, Fristen device_policy.py).
// Ein gemeinsames Gerät (Tablet im Stall) hat kein eigenes Konto: es zeigt einen QR-Code, ein angemeldetes Handy gibt es
// frei, das Gerät bekommt ein befristetes Token. Hier: Zustand des Geräts, Fristen, Sperren, Verlängern, API-Aufrufe.
// Sync, Datenbank und Panels werden erst bei Gebrauch geladen (kein Zirkelbezug, kleines Startpaket).
import { useSyncExternalStore } from 'react'
import { API_URL, fetchMe, forgetPersonalKnown, getToken, isDeviceToken, jwtSub, logout, setCurrentUserEmail, setToken, type DeviceState } from './auth'
import { closePanel } from './headerPanel'

export { isDeviceToken }
export type { DeviceState }

const SHARED_KEY = 'fmis_shared_device'
const STATE_KEY = 'fmis_device_state'
const LAST_SUB_KEY = 'fmis_device_last_sub'
const PENDING_KEY = 'fmis_device_pending'
const CANDIDATE_KEY = 'fmis_device_candidate'

// Fristen wie device_policy.py
export const LEVELS = ['alles', 'alltag', 'lesen'] as const
export type Level = (typeof LEVELS)[number]
export const IDLE_OPTIONS = [1, 6, 12] as const
export const MAX_WRITE_HOURS = 16
export const MAX_READ_DAYS = 7
export const DEFAULT_IDLE_HOURS = 6
const HOUR = 3600_000
/** Bedienung höchstens so oft dem Server melden */
export const TOUCH_EVERY_MS = 3 * 60_000
const CHECK_EVERY_MS = 20_000
const SYNC_WAIT_END_MS = 5000

// --- Fristen (rein, getestet) ---------------------------------------------------------------

/** Nur lesen: bewusst gewählt, verlängert oder eine unbekannte Stufe (im Zweifel nur lesen). */
export function isReadonlyLevel(level: string | null | undefined, readonly: boolean): boolean {
  return readonly || (level !== 'alles' && level !== 'alltag')
}

/** Spätestes Ende ab dem Scan, auch bei dauernder Bedienung (ms). */
export function hardLimit(approvedAt: number, level: string | null | undefined, readonly: boolean): number {
  return approvedAt + (isReadonlyLevel(level, readonly) ? MAX_READ_DAYS * 24 * HOUR : MAX_WRITE_HOURS * HOUR)
}

/** Lokal geschätztes Ende nach einer Bedienung zur Zeit `now` (ms). */
export function estimateEnd(now: number, s: Pick<DeviceState, 'approved_at' | 'idle_hours' | 'level' | 'readonly'>): number {
  const idle = s.idle_hours > 0 ? s.idle_hours : DEFAULT_IDLE_HOURS
  return Math.min(now + idle * HOUR, hardLimit(Date.parse(s.approved_at), s.level, s.readonly))
}

// --- localStorage-Speicher mit Hook ----------------------------------------------------------

const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function write(key: string, value: string | null): void {
  try {
    if (value == null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // ohne Speicher gilt der Stand nur bis zum Neuladen
  }
}

/** Parsen nur bei geändertem Text, damit useSyncExternalStore denselben Verweis bekommt. */
function memo<T>(key: string, parse: (raw: string | null) => T): () => T {
  let raw: string | null | undefined
  let value: T
  return () => {
    const now = read(key)
    if (raw === undefined || now !== raw) {
      raw = now
      value = parse(now)
    }
    return value
  }
}

// gemeinsames Gerät
export interface SharedDevice {
  id: string
  name: string
}
const sharedNow = memo<SharedDevice | null>(SHARED_KEY, (raw) => parseDevice(raw))
export const getSharedDevice = (): SharedDevice | null => sharedNow()
export const useSharedDevice = (): SharedDevice | null => useSyncExternalStore(subscribe, sharedNow)

const cleanName = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, 40)

/** Dieses Gerät zum gemeinsamen Gerät machen (oder umbenennen; die Kennung bleibt). Mit `id`: genau diese Kennung (Kandidat). */
export function setSharedDevice(name: string, id?: string): void {
  const useId = id ?? getSharedDevice()?.id ?? crypto.randomUUID()
  write(SHARED_KEY, JSON.stringify({ id: useId, name: cleanName(name) || 'Tablet' }))
  // ein gemeinsames Gerät springt auf der Anmeldeseite nie mehr von selbst ins Portal (auth.ts)
  forgetPersonalKnown()
  emit()
}

// Kandidat: Kennung eines Geräts, das auf der Anmeldeseite einen Code zeigt, aber (noch) kein gemeinsames Gerät ist
const parseDevice = (raw: string | null): SharedDevice | null => {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<SharedDevice> | null
    return v && typeof v.id === 'string' && typeof v.name === 'string' ? { id: v.id, name: v.name } : null
  } catch {
    return null
  }
}
const candidateNow = memo<SharedDevice | null>(CANDIDATE_KEY, parseDevice)
export const getDeviceCandidate = (): SharedDevice | null => candidateNow()
export const useDeviceCandidate = (): SharedDevice | null => useSyncExternalStore(subscribe, candidateNow)

/** Vorgabename aus dem User-Agent: «Tablet», «Handy» oder «PC». iPadOS meldet sich wie ein Mac, verrät sich aber durch Berührung. */
export function defaultDeviceName(userAgent: string, touchPoints = 0): string {
  const ua = userAgent.toLowerCase()
  if (ua.includes('ipad') || ua.includes('tablet') || (ua.includes('android') && !ua.includes('mobile'))) return 'Tablet'
  if (ua.includes('macintosh') && touchPoints > 1) return 'Tablet'
  if (ua.includes('mobile') || ua.includes('iphone')) return 'Handy'
  return 'PC'
}

/** Den Kandidaten holen, beim ersten Gebrauch anlegen. */
export function ensureDeviceCandidate(): SharedDevice {
  const have = getDeviceCandidate()
  if (have) return have
  const nav = typeof navigator === 'undefined' ? null : navigator
  const c = { id: crypto.randomUUID(), name: defaultDeviceName(nav?.userAgent ?? '', nav?.maxTouchPoints ?? 0) }
  write(CANDIDATE_KEY, JSON.stringify(c))
  emit()
  return getDeviceCandidate() ?? c
}

/** Kandidat umbenennen; die Kennung bleibt. */
export function renameDeviceCandidate(name: string): void {
  const c = ensureDeviceCandidate()
  write(CANDIDATE_KEY, JSON.stringify({ id: c.id, name: cleanName(name) || c.name }))
  emit()
}

/**
 * Freigegeben: der Kandidat wird zum gemeinsamen Gerät, mit DERSELBEN Kennung, die an startDevice ging (`device`).
 * Der Name kommt vom gespeicherten Kandidaten, falls er dazu passt (etwa eben umbenannt).
 */
export function adoptDeviceCandidate(device: SharedDevice): SharedDevice {
  const c = getDeviceCandidate()
  const name = c && c.id === device.id ? c.name : device.name
  setSharedDevice(name, device.id)
  write(CANDIDATE_KEY, null)
  emit()
  return getSharedDevice() ?? { id: device.id, name }
}

/** Wieder ein persönliches Gerät. */
export function clearSharedDevice(): void {
  write(SHARED_KEY, null)
  clearDeviceState()
  write(LAST_SUB_KEY, null)
  write(PENDING_KEY, null)
  setLocked(false)
  emit()
}

// letzter Stand der Freigabe, dazu das lokal geschätzte Ende (ms)
export type StoredDeviceState = DeviceState & { local_until: number }
const stateNow = memo<StoredDeviceState | null>(STATE_KEY, (raw) => {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<StoredDeviceState> | null
    return v && typeof v.id === 'string' && typeof v.approved_at === 'string' && typeof v.local_until === 'number' ? (v as StoredDeviceState) : null
  } catch {
    return null
  }
})
export const getDeviceState = (): StoredDeviceState | null => stateNow()
export const useDeviceState = (): StoredDeviceState | null => useSyncExternalStore(subscribe, stateNow)

/** Stand vom Server merken (null: es läuft keine Freigabe mehr). */
export function saveDeviceState(d: DeviceState | null | undefined): void {
  write(STATE_KEY, d ? JSON.stringify({ ...d, local_until: Date.parse(d.active_until) }) : null)
  emit()
}
export function clearDeviceState(): void {
  saveDeviceState(null)
}

/** Läuft diese Sitzung mit einem Gerätetoken? (Hook: neu bewertet, wenn sich der Stand ändert) */
export function useIsSharedSession(): boolean {
  const s = useDeviceState()
  return s != null && isDeviceToken(getToken())
}

// Gesperrt: Freigabe zu Ende, die App darunter bleibt aber eingehängt (nichts geht verloren)
let locked = false
let pendingAtLock = 0
function setLocked(v: boolean) {
  if (locked === v) return
  locked = v
  emit()
}
export const isDeviceLocked = (): boolean => locked
export const useDeviceLocked = (): boolean => useSyncExternalStore(subscribe, () => locked)
/** Noch nicht gesendete Einträge, als das Gerät gesperrt wurde (auch nach Neuladen). */
export const getPendingAtLock = (): number => {
  const n = Number(read(PENDING_KEY))
  return Number.isFinite(n) && n > 0 ? n : pendingAtLock
}

// «Neu freigeben» ohne Sperre (Gate mit ✕)
let reapproving = false
export const openReapproval = () => {
  reapproving = true
  emit()
}
export const closeReapproval = () => {
  reapproving = false
  emit()
}
export const useReapproval = (): boolean => useSyncExternalStore(subscribe, () => reapproving)

// --- Ungesendetes zählen und abgleichen -------------------------------------------------------

/** Einträge in den Postausgängen aller Module (ohne Verlauf), wie sync.ts syncPendingModules. */
export async function countPendingRows(): Promise<number> {
  try {
    const [{ allSyncClients }, { getSharedDbRaw }] = await Promise.all([import('./sync'), import('./db')])
    const keys = allSyncClients().map((c) => c.getStats().moduleKey)
    if (keys.length === 0) return 0
    const pg = await getSharedDbRaw()
    let sum = 0
    for (const key of keys) {
      try {
        const { rows } = await pg.query<{ n: number }>(`select count(*)::int as n from "${key}".sync_outbox where table_name <> 'data_history'`)
        sum += rows[0]?.n ?? 0
      } catch {
        // Schema oder Outbox gibt es auf diesem Gerät (noch) nicht
      }
    }
    return sum
  } catch {
    return 0
  }
}

/** Wie countPendingRows, aber höchstens `waitMs`: eine langsam startende Datenbank darf den QR-Code nicht aufhalten. */
export const countPendingSoon = (waitMs = 3000): Promise<number> =>
  Promise.race([countPendingRows(), new Promise<number>((r) => setTimeout(() => r(0), waitMs))])

/** Alle Module abgleichen; wartet höchstens `waitMs`. */
export async function syncAll(waitMs: number): Promise<void> {
  try {
    const { allSyncClients } = await import('./sync')
    const run = Promise.allSettled(allSyncClients().map((c) => c.syncNow()))
    await Promise.race([run, new Promise((r) => setTimeout(r, waitMs))])
  } catch {
    // dann eben ohne
  }
}

// --- Sperren ----------------------------------------------------------------------------------

/**
 * Freigabe zu Ende: abmelden, ohne Entwürfe, Postausgang oder lokale Datenbank anzutasten. Die App darunter bleibt
 * stehen, DeviceGate liegt darüber. Die Zahl ungesendeter Einträge geht beim nächsten Code an den Server.
 */
export function lockDevice(): void {
  if (locked) return
  const sub = jwtSub(getToken())
  if (sub) write(LAST_SUB_KEY, sub)
  logout()
  setLocked(true)
  closePanel()
  void countPendingRows().then((n) => {
    pendingAtLock = n
    write(PENDING_KEY, String(n))
    emit()
  })
}

/**
 * 401 auf einem Gerät mit Gerätetoken: sperren statt abmelden und neu laden. Gibt true zurück, wenn so behandelt
 * (der Aufrufer meldet dann nicht ab). `sentToken` ist das Token DER ANFRAGE: eine späte Antwort zu einem alten Token
 * darf eine frisch erteilte Freigabe nicht sperren.
 */
export function handleDeviceUnauthorized(sentToken: string | null): boolean {
  const current = getToken()
  if (sentToken && isDeviceToken(sentToken)) {
    if (current === sentToken) lockDevice()
    return true
  }
  // nach dem Sperren sind Anfragen ohne Token zu erwarten; bei einem Gerätetoken war die Anfrage älter als es
  if (!sentToken && (locked || (current != null && isDeviceToken(current)))) return true
  if (current && isDeviceToken(current) && sentToken !== current) return true
  return false
}

// --- Bedienung melden und Ablauf prüfen ---------------------------------------------------------

let lastTouchAt = 0

function authInit(token: string): RequestInit {
  return { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
}

async function touch(token: string): Promise<void> {
  try {
    const res = await fetch(`${API_URL}/auth/device/touch`, { ...authInit(token), signal: AbortSignal.timeout?.(15_000) })
    if (res.status === 401) {
      handleDeviceUnauthorized(token)
      return
    }
    // 409 (durch eine neue Freigabe ersetzt), 423 oder sonst: ignorieren, der nächste Abgleich zeigt es
    if (!res.ok || getToken() !== token) return
    saveDeviceState((await res.json()) as DeviceState)
  } catch {
    // kein Netz: nur lokal geschätzt
    lastTouchAt = 0
  }
}

/** Eine Bedienung: lokales Ende neu schätzen, höchstens alle 3 Minuten dem Server melden. */
export function noteUse(now = Date.now()): void {
  const token = getToken()
  const s = getDeviceState()
  if (locked || !s || !token || !isDeviceToken(token)) return
  const until = estimateEnd(now, s)
  if (until > s.local_until) {
    write(STATE_KEY, JSON.stringify({ ...s, local_until: until }))
    emit()
  }
  if (now - lastTouchAt >= TOUCH_EVERY_MS && navigator.onLine !== false) {
    lastTouchAt = now
    void touch(token)
  }
}

/** Ist die Freigabe lokal abgelaufen? Auch ohne Netz. */
export function checkExpiry(now = Date.now()): boolean {
  const s = getDeviceState()
  if (locked || !s || !isDeviceToken(getToken())) return false
  const end = Math.min(s.local_until, hardLimit(Date.parse(s.approved_at), s.level, s.readonly))
  if (now >= end) {
    lockDevice()
    return true
  }
  return false
}

/** Einmal in der App (DeviceWatcher): Berührungen, Ablauf alle 20 s und beim Zurückkehren in die App. */
export function startDeviceWatch(): () => void {
  const onInput = () => noteUse()
  const check = () => void checkExpiry()
  const onVisible = () => document.visibilityState === 'visible' && check()
  // Aufnahmephase: auch Berührungen, die ein Element abfängt
  window.addEventListener('pointerdown', onInput, true)
  window.addEventListener('keydown', onInput, true)
  document.addEventListener('visibilitychange', onVisible)
  const timer = setInterval(check, CHECK_EVERY_MS)
  check()
  return () => {
    window.removeEventListener('pointerdown', onInput, true)
    window.removeEventListener('keydown', onInput, true)
    document.removeEventListener('visibilitychange', onVisible)
    clearInterval(timer)
  }
}

// --- Verlängern und Beenden ----------------------------------------------------------------------

export type DeviceResult = { ok: true } | { ok: false; message: string }

/** Nur lesend verlängern (bis 7 Tage nach dem Scan). Zuerst alles senden: nur lesend geht danach nichts mehr hoch. */
export async function extendDevice(): Promise<DeviceResult> {
  const token = getToken()
  if (!token || !isDeviceToken(token)) return { ok: false, message: 'Dieses Gerät ist nicht freigegeben.' }
  await syncAll(15_000)
  const left = await countPendingRows()
  if (left > 0) {
    return { ok: false, message: `${left} ${left === 1 ? 'Eingabe ist' : 'Eingaben sind'} noch nicht gesendet. Erst mit Netz senden, dann verlängern.` }
  }
  try {
    const res = await fetch(`${API_URL}/auth/device/extend`, authInit(token))
    if (res.status === 401) {
      handleDeviceUnauthorized(token)
      return { ok: false, message: 'Die Freigabe ist abgelaufen.' }
    }
    if (!res.ok) return { ok: false, message: res.status === 409 ? 'Diese Freigabe ist beendet oder ersetzt.' : `Verlängern fehlgeschlagen (${res.status}).` }
    saveDeviceState((await res.json()) as DeviceState)
    window.dispatchEvent(new Event('fmis:auth-refreshed'))
    return { ok: true }
  } catch {
    return { ok: false, message: 'Kein Netz. Zum Verlängern braucht das Gerät eine Verbindung.' }
  }
}

/** Freigabe beenden («Sperren / Person wechseln»): erst abgleichen (höchstens ~5 s), dann beim Server beenden, dann sperren. */
export async function endDevice(): Promise<boolean> {
  const token = getToken()
  await syncAll(SYNC_WAIT_END_MS)
  let ended = false
  if (token && isDeviceToken(token)) {
    try {
      const res = await fetch(`${API_URL}/auth/device/end`, { ...authInit(token), signal: AbortSignal.timeout?.(8000) })
      ended = res.ok
    } catch {
      // ohne Netz bleibt die Freigabe serverseitig bis zum Ablauf, das Gerät ist trotzdem gesperrt
    }
  }
  lockDevice()
  return ended
}

// --- Aufrufe ohne Anmeldung (Gerät) und mit (Handy) ---------------------------------------------------

export class DeviceApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'DeviceApiError'
    this.status = status
  }
}

async function call<T>(path: string, init: RequestInit & { token?: string | null } = {}): Promise<T> {
  const { token, ...rest } = init
  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...rest,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout?.(15_000),
    })
  } catch {
    throw new DeviceApiError('Kein Netz. Zum Freigeben braucht das Gerät eine Verbindung.', 0)
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: unknown } | null
    const detail = typeof body?.detail === 'string' ? body.detail : null
    throw new DeviceApiError(detail ?? `Anfrage fehlgeschlagen (${res.status})`, res.status)
  }
  return (await res.json()) as T
}

/** Verständlicher Text zu einem Fehler der Freigabe-Aufrufe. */
export function deviceErrorText(err: unknown): string {
  if (err instanceof DeviceApiError) {
    if (err.status === 404 && err.message.startsWith('Gerätefreigabe')) return err.message
    if (err.status === 429) return 'Zu viele Anfragen. Bitte eine Minute warten.'
    return err.message
  }
  return err instanceof Error ? err.message : String(err)
}

export interface StartedCode {
  id: string
  secret: string
  code: string
  expires_in: number
}
export const startDevice = (deviceId: string, name: string, pendingRows: number) =>
  call<StartedCode>('/auth/device/start', { method: 'POST', body: JSON.stringify({ device_id: deviceId, device_name: name, pending_rows: pendingRows }) })

export const pollDevice = (id: string, secret: string) =>
  call<{ status: 'pending' | 'approved' | 'expired'; access_token: string | null }>('/auth/device/poll', { method: 'POST', body: JSON.stringify({ id, secret }) })

export interface Lookup {
  device_name: string
  same_network: boolean | null
  user_agent: string | null
  pending_rows: number
  expires_at: string
  known_since: string | null
  last_approved_at: string | null
  last_approved_by: string | null
  level: string
  idle_hours: number
}
export const lookupDevice = (code: string) => call<Lookup>('/auth/device/lookup', { method: 'POST', token: getToken(), body: JSON.stringify({ code }) })

export const approveDevice = (code: string, level: Level, idleHours: number) =>
  call<{ id: string; device_name: string; active_until: string }>('/auth/device/approve', {
    method: 'POST',
    token: getToken(),
    body: JSON.stringify({ code, level, idle_hours: idleHours }),
  })

export interface DeviceRow {
  id: string
  device_name: string
  email: string
  level: string
  readonly: boolean
  approved_at: string
  active_until: string
  last_active_at: string | null
  in_lan: boolean | null
}
export const listDevices = () => call<DeviceRow[]>('/auth/devices', { token: getToken() })
export const endRemoteDevice = (id: string) => call<{ ok: boolean }>(`/auth/devices/${encodeURIComponent(id)}/end`, { method: 'POST', token: getToken() })

/**
 * Das Gerät hat sein Token bekommen: speichern, entsperren, Stand holen, Sync anstossen.
 * Gibt zurück, ob dieselbe Person wie vorher angemeldet ist (dann bleibt die Seite darunter wie sie war).
 */
export async function acceptDeviceToken(token: string): Promise<{ samePerson: boolean }> {
  const before = jwtSub(getToken()) ?? read(LAST_SUB_KEY)
  const sub = jwtSub(token)
  clearDeviceState()
  setToken(token)
  write(LAST_SUB_KEY, sub)
  write(PENDING_KEY, null)
  pendingAtLock = 0
  lastTouchAt = Date.now()
  // Name (für neue Einträge) und Fristen braucht es, bevor das Gerät entsperrt wird: ohne sie sperrte es nie von selbst
  for (let i = 0; i < 5 && getDeviceState() == null; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 1500))
    try {
      const me = await fetchMe()
      setCurrentUserEmail(me.email)
      saveDeviceState(me.device)
    } catch {
      // schwaches Netz: nochmals
    }
  }
  if (getDeviceState() == null) {
    logout()
    throw new DeviceApiError('Freigegeben, aber der Server antwortet nicht. Bitte nochmals scannen.', 0)
  }
  setLocked(false)
  closeReapproval()
  window.dispatchEvent(new Event('fmis:auth-refreshed'))
  // Eingaben von vorher gehen jetzt unter dem neuen Namen raus
  void import('./sync').then(({ allSyncClients }) => allSyncClients().forEach((c) => void c.syncNow()))
  return { samePerson: before != null && before === sub }
}

// --- Code aus QR oder Eingabe ----------------------------------------------------------------------------

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const CODE_LENGTH = 8

/** Wie der Server (device_policy.normalize_code): Grossbuchstaben ohne Leerzeichen und Striche, sonst ''. */
export function normalizeCode(text: string): string {
  const code = [...text.toUpperCase()].filter((c) => !' -\t\n\r'.includes(c)).join('')
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c)) ? code : ''
}

/** ABCD-2345 */
export const formatCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`

/** Inhalt des QR-Codes auf dem Gerät. */
export const approvalUrl = (origin: string, code: string): string => `${origin}/freigabe#${code}`

/**
 * Code aus einem gescannten Text: ein reiner Code oder eine Adresse DIESER App mit Pfad /freigabe. Alles andere
 * (fremde Herkunft, anderer Pfad) gilt nicht; gescannte Adressen werden nie geöffnet.
 */
export function codeFromScan(text: string, origin: string): string | null {
  const t = text.trim()
  const plain = normalizeCode(t)
  if (plain) return plain
  try {
    const u = new URL(t)
    if (u.origin !== origin || u.pathname.replace(/\/+$/, '') !== '/freigabe') return null
    return normalizeCode(decodeURIComponent(u.hash.slice(1))) || null
  } catch {
    return null
  }
}

// --- Anzeige ---------------------------------------------------------------------------------------------------

const two = (n: number) => String(n).padStart(2, '0')
/** HH:MM, bei einem anderen Tag mit Wochentag davor («Do. 14:30»). */
export function clockText(ms: number, now = Date.now()): string {
  const d = new Date(ms)
  const hm = `${two(d.getHours())}:${two(d.getMinutes())}`
  return new Date(now).toDateString() === d.toDateString() ? hm : `${['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'][d.getDay()]} ${hm}`
}

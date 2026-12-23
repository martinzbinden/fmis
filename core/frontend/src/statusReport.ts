import type { SyncErrorDetail, SyncStats, SyncStatus } from './sync'

// Texte der Status-Anzeige (SyncStatusPanel.tsx) als reine Funktionen und daraus der Statustext zum Kopieren:
// Fenster und kopierter Text sagen dasselbe. Der Text geht bei einem Fehler an Dritte, darum nichts Persönliches
// (keine Tokens, keine Mailadressen, keine Namen) und von der Adresse nur Herkunft und Pfad.

export interface ServerStatus {
  server_time: string
  started_at: string
  instanz: string | null
  db: { ok: boolean; ms?: number; size_bytes?: number | null; fehler?: string }
}
export interface Version {
  commit: string | null
  commit_date: string | null
  build_time: string | null
}
export interface ServerCheck {
  data: ServerStatus | null
  ms: number | null
  error: string | null
  loading: boolean
}
export interface StorageInfo {
  usage: number | null
  quota: number | null
  persisted: boolean | null
}
/** Abgleich eines Moduls, wie ihn das Fenster zeigt. */
export interface ModuleReport {
  title: string
  status: SyncStatus
  pending: number
  error: string | null
  detail: SyncErrorDetail | null
  stats: SyncStats
}

export const STATUS_TEXT: Record<SyncStatus, { text: string; mark: string; cls: string }> = {
  synced: { text: 'in Ordnung', mark: '✓', cls: 'text-green-800' },
  syncing: { text: 'gleicht ab …', mark: '⟳', cls: 'text-amber-800' },
  offline: { text: 'offline', mark: '○', cls: 'text-gray-700' },
  error: { text: 'Fehler', mark: '✕', cls: 'text-red-700' },
}

export function fmtBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '–'
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} kB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function fmtAgo(ms: number | null, now: number): string {
  if (ms == null) return 'seit dem Öffnen noch nicht'
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 10) return 'gerade eben'
  if (s < 90) return `vor ${s} s`
  if (s < 3600) return `vor ${Math.round(s / 60)} min`
  return `vor ${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`
}

export function fmtStamp(iso: string | null | undefined, seconds = false): string {
  if (!iso) return '–'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '–'
  return d.toLocaleString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined })
}

export const shortCommit = (sha: string | null | undefined): string | null => (sha ? sha.slice(0, 7) : null)

/** Liegt auf dem Server eine andere Fassung als die, die gerade läuft? */
export const isNewer = (app: Version, live: Version | null): boolean => !!(live && app.build_time && live.build_time && live.build_time !== app.build_time)

const STEP_TEXT: Record<SyncErrorDetail['step'], string> = { push: 'Senden (Push)', pull: 'Holen (Pull)' }
const AREA_TEXT: Record<SyncErrorDetail['area'], string> = { local: 'lokale Datenbank', server: 'Anfrage an den Server' }

/** Technische Angabe zum letzten Fehler: Schritt, Stelle, ursprüngliche Meldung, Zeit. */
export function syncErrorDetailText(d: SyncErrorDetail): string {
  // eine Anfrage nur nennen, wenn der Fehler bei ihr auftrat (nicht davor oder danach in der lokalen Datenbank)
  const where = d.area === 'server' && d.request ? `${AREA_TEXT.server} (${d.request})` : AREA_TEXT[d.area]
  return `${STEP_TEXT[d.step]}, ${where} · ${d.message} · ${fmtStamp(new Date(d.at).toISOString(), true)}`
}

type ModuleState = Pick<ModuleReport, 'status' | 'pending'>
const pendingSum = (modules: ModuleState[]): number => modules.reduce((n, m) => n + m.pending, 0)
const hasError = (modules: ModuleState[]): boolean => modules.some((m) => m.status === 'error')

/** Kein Fehler, nichts offen, Server und Datenbank antworten. */
export const isAllGood = (modules: ModuleState[], server: ServerCheck): boolean => !hasError(modules) && pendingSum(modules) === 0 && !!server.data?.db.ok

/** Satz zuoberst im Fenster. */
export function headlineText(modules: ModuleState[], server: ServerCheck): string {
  const pendingTotal = pendingSum(modules)
  const anyError = hasError(modules)
  if (server.loading) return 'Prüfe …'
  if (isAllGood(modules, server)) return '✓ Alles in Ordnung: Daten sind gesendet, Server und Datenbank antworten.'
  if (server.error) return `⚠ ${server.error}. Deine Eingaben bleiben auf diesem Gerät und werden später gesendet.`
  if (anyError) return '⚠ Ein Abgleich meldet einen Fehler (siehe unten).'
  if (pendingTotal > 0) return `⚠ ${pendingTotal} ${pendingTotal === 1 ? 'Änderung ist' : 'Änderungen sind'} noch nicht auf dem Server.`
  return '⚠ Die Datenbank des Servers antwortet nicht.'
}

export const lastSyncText = (s: SyncStats, now: number): string =>
  `${s.lastOkAt == null ? 'seit dem Öffnen der App noch nicht abgeglichen' : `letzter Abgleich ${fmtAgo(s.lastOkAt, now)}`}${s.lastDurationMs != null ? ` (${(s.lastDurationMs / 1000).toFixed(1)} s)` : ''}`

export const transferText = (s: SyncStats): string =>
  `seit dem Öffnen: ${s.rowsDown.toLocaleString('de-CH')} Zeilen geholt (${fmtBytes(s.bytesDown)}), ${s.rowsUp.toLocaleString('de-CH')} gesendet (${fmtBytes(s.bytesUp)})${s.failures > 0 ? ` · ${s.failures} von ${s.runs} Abgleichen fehlgeschlagen` : ''}`

export const serverText = (c: ServerCheck): string => (c.loading ? '…' : c.data ? `✓ antwortet in ${c.ms} ms` : '✕ nicht erreichbar')

export const dbText = (c: ServerCheck): string =>
  c.loading ? '…' : !c.data ? '–' : c.data.db.ok ? `✓ in Ordnung (${c.data.db.ms} ms), ${fmtBytes(c.data.db.size_bytes)}` : `✕ Fehler (${c.data.db.fehler ?? '?'})`

export const instanzText = (instanz: string): string => (instanz === 'dev' ? 'Testumgebung' : instanz)

export const storageText = (s: StorageInfo): string =>
  s.usage != null ? `${fmtBytes(s.usage)}${s.quota ? ` von ${fmtBytes(s.quota)} (${Math.max(0.1, (s.usage / s.quota) * 100).toFixed(1)} %)` : ''}` : 'keine Angabe'

/** Fassung auf dem Server in Klammern: Commit und Datum, sonst die Bauzeit. */
export const liveVersionText = (live: Version | null): string =>
  shortCommit(live?.commit) ? `${shortCommit(live?.commit)}, ${fmtStamp(live?.commit_date)}` : `gebaut ${fmtStamp(live?.build_time)}`

/** Mailadressen und Tokens aus fremden Texten (Fehlermeldungen) nehmen: der Statustext wird weitergegeben. */
export function scrub(text: string): string {
  return text
    .replace(/\beyJ[\w-]{5,}\.[\w-]+\.[\w-]*/g, '[Token entfernt]')
    .replace(/\b(Bearer|token=)\s*[\w.~+/-]{8,}=*/gi, '$1 [entfernt]')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[Mailadresse entfernt]')
}

export interface StatusReportInput {
  /** Zeitpunkt des Kopierens (ms seit 1970) */
  now: number
  /** Adresse der Seite: nur Herkunft und Pfad (location.origin + location.pathname), in den Parametern können Tiere stehen */
  url: string
  userAgent: string
  online: boolean
  modules: ModuleReport[]
  server: ServerCheck
  storage: StorageInfo
  /** Fassung, die im Browser läuft, und die auf dem Server (null = nicht abrufbar) */
  app: Version
  live: Version | null
}

/** Der ganze Status als reiner Text für die Zwischenablage, in der Reihenfolge des Fensters. */
export function buildStatusReport(r: StatusReportInput): string {
  const out: string[] = []
  // Parameter und Anker auch dann weglassen, wenn sie doch mitkommen
  const url = r.url.split(/[?#]/)[0]
  out.push(`FMIS Status · ${fmtStamp(new Date(r.now).toISOString())} · ${url}`)
  out.push(headlineText(r.modules, r.server))

  out.push('', 'Abgleich je Modul')
  if (r.modules.length === 0) out.push('Noch kein Modul geöffnet.')
  for (const m of r.modules) {
    const st = STATUS_TEXT[m.status]
    const sent = m.pending > 0 ? `${m.pending} noch nicht gesendet` : 'alles gesendet'
    out.push(`- ${m.title}: ${st.mark} ${st.text} · ${sent} · ${lastSyncText(m.stats, r.now)}`)
    out.push(`  ${transferText(m.stats)}`)
    if (m.error) out.push(`  ${m.error}`)
    if (m.detail) out.push(`  ${m.error ? 'Technisch' : 'Letzter Fehler, technisch'}: ${syncErrorDetailText(m.detail)}`)
  }

  out.push('', 'Dienste')
  out.push(`Server: ${r.server.loading ? 'wird geprüft …' : serverText(r.server)}`)
  out.push(`Datenbank: ${r.server.loading ? 'wird geprüft …' : dbText(r.server)}`)
  if (r.server.data) out.push(`Server läuft seit: ${fmtStamp(r.server.data.started_at)}`)
  if (r.server.data?.instanz) out.push(`Instanz: ${instanzText(r.server.data.instanz)}`)
  out.push(`Netz dieses Geräts: ${r.online ? '✓ online' : '○ offline'}`)

  out.push('', 'Daten auf diesem Gerät')
  out.push(`Belegter Speicher: ${storageText(r.storage)}`)
  out.push(`Vor dem Aufräumen geschützt: ${r.storage.persisted == null ? 'keine Angabe' : r.storage.persisted ? '✓ ja' : 'nein'}`)

  out.push('', 'Programmversion')
  out.push(`Diese App: ${shortCommit(r.app.commit) ? `${shortCommit(r.app.commit)} vom ${fmtStamp(r.app.commit_date)}` : 'ohne Commit-Angabe'}`)
  out.push(`Gebaut am: ${fmtStamp(r.app.build_time)}`)
  out.push(
    !r.live
      ? 'Auf dem Server: Fassung nicht abrufbar'
      : isNewer(r.app, r.live)
        ? `Auf dem Server liegt eine neuere Fassung (${liveVersionText(r.live)}).`
        : `Auf dem Server: gleiche Fassung (${liveVersionText(r.live)})`,
  )
  out.push(`Browser: ${r.userAgent || 'keine Angabe'}`)

  return scrub(out.join('\n')) + '\n'
}

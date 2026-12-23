import { useEffect, useReducer, useRef, useState } from 'react'
import SidePanel from './SidePanel'
import { useOpenPanel } from './headerPanel'
import { cachedModules } from './modulesApi'
import { API_URL, getToken } from './auth'
import { allSyncClients, type SyncClient } from './sync'
import {
  buildStatusReport,
  dbText,
  fmtStamp,
  headlineText,
  instanzText,
  isAllGood,
  isNewer,
  lastSyncText,
  liveVersionText,
  serverText,
  shortCommit as short,
  STATUS_TEXT,
  storageText,
  syncErrorDetailText,
  transferText,
  type ModuleReport,
  type ServerCheck,
  type ServerStatus,
  type StorageInfo,
  type Version,
} from './statusReport'

// Status-Anzeige beim Sync-Punkt: Abgleich je Modul (Zustand, offene Änderungen, letzter Abgleich, Datenmenge),
// Dienste (Server, Datenbank), Speicher auf diesem Gerät, Programmversion. Alles in Worten, nie nur als Farbe.
// Die Texte stehen in statusReport.ts: «Kopieren» legt denselben Stand als reinen Text in die Zwischenablage.

/** Version der App, die gerade im Browser läuft (beim Bauen eingesetzt). */
export const APP_VERSION: Version = {
  commit: import.meta.env.VITE_FMIS_COMMIT || null,
  commit_date: import.meta.env.VITE_FMIS_COMMIT_DATE || null,
  build_time: import.meta.env.VITE_BUILD_TIME || null,
}

/** Stand eines Moduls für Fenster und Statustext. */
function moduleReport(client: SyncClient, title: string): ModuleReport {
  return { title, status: client.getSyncStatus(), pending: client.getPendingCount(), error: client.getSyncError(), detail: client.getSyncErrorDetail(), stats: client.getStats() }
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 py-0.5">
      <dt className="text-gray-600">{k}</dt>
      <dd className="text-right font-medium text-gray-900">{children}</dd>
    </div>
  )
}

function ModuleRow({ client, title, now }: { client: SyncClient; title: string; now: number }) {
  const { stats: s, status, pending, error, detail } = moduleReport(client, title)
  const st = STATUS_TEXT[status]
  return (
    <li className="py-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold text-gray-900">{title}</span>
        <span className={`font-semibold ${st.cls}`}>
          <span aria-hidden>{st.mark}</span> {st.text}
        </span>
      </div>
      <p className="text-sm text-gray-700">
        {pending > 0 ? <b className="text-amber-800">{pending} noch nicht gesendet · </b> : 'alles gesendet · '}
        {lastSyncText(s, now)}
      </p>
      <p className="text-sm text-gray-600">{transferText(s)}</p>
      {error && <p className="mt-0.5 rounded bg-red-50 p-1.5 text-sm text-red-800">{error}</p>}
      {/* Schritt und ursprüngliche Meldung des letzten Fehlers: für die Fehlersuche, nicht für den Alltag */}
      {detail && (
        <p className="mt-0.5 break-words text-xs text-gray-600">
          {error ? 'Technisch' : 'Letzter Fehler, technisch'}: {syncErrorDetailText(detail)}
        </p>
      )}
    </li>
  )
}

/** Seitenfenster «Status» (Sync-Punkt oder Profil-Menü): wird nur aufgebaut, solange es offen ist. */
export default function SyncStatusPanel() {
  const open = useOpenPanel() === 'status'
  if (!open) return null
  return <StatusContent />
}

function StatusContent() {
  const titles: Record<string, string> = Object.fromEntries((cachedModules() ?? []).map((m) => [m.key, m.title]))
  const clients = allSyncClients()
  const [, tick] = useReducer((x: number) => x + 1, 0)
  const [now, setNow] = useState(() => Date.now())
  const [server, setServer] = useState<ServerCheck>({ data: null, ms: null, error: null, loading: true })
  const [live, setLive] = useState<Version | null>(null)
  const [storage, setStorage] = useState<StorageInfo>({ usage: null, quota: null, persisted: null })
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  // Kopieren ging nicht (kein sicherer Kontext, abgelehnt): Text zum Markieren von Hand
  const [manual, setManual] = useState<string | null>(null)
  const manualBox = useRef<HTMLTextAreaElement>(null)
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(copiedTimer.current), [])

  // Zustand der Clients mitverfolgen, Uhr für «vor … s»
  useEffect(() => {
    const offs = clients.map((c) => c.subscribeSyncStatus(tick))
    const t = setInterval(() => setNow(Date.now()), 5000)
    return () => {
      offs.forEach((off) => off())
      clearInterval(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients.length])

  async function check() {
    setServer((s) => ({ ...s, loading: true }))
    const t0 = performance.now()
    try {
      const res = await fetch(`${API_URL}/core/status`, { headers: { Authorization: `Bearer ${getToken()}` }, signal: 'timeout' in AbortSignal ? AbortSignal.timeout(10_000) : undefined })
      if (!res.ok) throw new Error(`Antwort ${res.status}`)
      const data = (await res.json()) as ServerStatus
      setServer({ data, ms: Math.round(performance.now() - t0), error: null, loading: false })
    } catch (e) {
      setServer({ data: null, ms: null, error: navigator.onLine ? `Server antwortet nicht (${e instanceof Error ? e.message : 'Fehler'})` : 'Dieses Gerät ist offline', loading: false })
    }
    try {
      const res = await fetch('/version.json', { cache: 'no-store' })
      const v = res.ok ? ((await res.json()) as Version) : null
      setLive(v && typeof v === 'object' && 'build_time' in v ? v : null)
    } catch {
      setLive(null)
    }
    try {
      const est = await navigator.storage?.estimate?.()
      const persisted = (await navigator.storage?.persisted?.()) ?? null
      setStorage({ usage: est?.usage ?? null, quota: est?.quota ?? null, persisted })
    } catch {
      // ältere Browser: keine Angabe
    }
    setNow(Date.now())
  }
  useEffect(() => {
    void check()
  }, [])

  /** Den Browser bitten, die Daten dieser App nicht bei Platzmangel zu löschen. */
  async function protect() {
    try {
      const ok = (await navigator.storage?.persist?.()) ?? false
      setStorage((s) => ({ ...s, persisted: ok }))
      if (!ok) setServer((s) => ({ ...s }))
    } catch {
      // Browser ohne diese Möglichkeit
    }
  }

  async function syncAll() {
    setBusy(true)
    try {
      await Promise.all(clients.map((c) => c.syncNow().catch(() => [])))
      await check()
    } finally {
      setBusy(false)
    }
  }

  const modules = clients.map((c) => {
    const key = c.getStats().moduleKey
    return moduleReport(c, titles?.[key] ?? key)
  })

  /** Den ganzen Status als Text in die Zwischenablage, zum Weitergeben bei einem Fehler. */
  async function copyStatus() {
    const text = buildStatusReport({
      now: Date.now(),
      // ohne Parameter: dort können Tiere stehen
      url: window.location.origin + window.location.pathname,
      userAgent: navigator.userAgent,
      online: navigator.onLine,
      modules,
      server,
      storage,
      app: APP_VERSION,
      live,
    })
    try {
      await navigator.clipboard.writeText(text)
      setManual(null)
      setCopied(true)
      clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(false), 2500)
    } catch {
      setManual(text)
    }
  }
  // Ausweichweg: Text sichtbar machen und markieren
  useEffect(() => {
    if (manual == null || !manualBox.current) return
    manualBox.current.scrollIntoView({ block: 'nearest' })
    manualBox.current.focus({ preventScroll: true })
    manualBox.current.select()
    // iOS markiert nur so
    manualBox.current.setSelectionRange(0, manual.length)
  }, [manual])

  const headline = headlineText(modules, server)
  const allGood = isAllGood(modules, server)
  const newer = isNewer(APP_VERSION, live)
  const h = 'mb-1 mt-3 text-sm font-bold text-gray-800'

  return (
    <SidePanel
      panel="status"
      title="Status und Version"
      actions={
        <button type="button" onClick={() => void copyStatus()} title="Status als Text kopieren, zum Weitergeben bei einem Fehler" className="min-h-11 min-w-[5.75rem] rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium text-gray-900 active:bg-gray-100">
          <span aria-live="polite">{copied ? '✓ Kopiert' : 'Kopieren'}</span>
        </button>
      }
    >
      <p role="status" className={`rounded-lg p-2.5 font-semibold ${server.loading ? 'bg-gray-100 text-gray-800' : allGood ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900'}`}>
        {headline}
      </p>

      {manual != null && (
        <div className="mt-2 rounded-lg border border-amber-400 bg-amber-50 p-2">
          <p className="text-sm text-gray-900">Kopieren ging nicht von selbst. Der Text ist markiert: jetzt von Hand kopieren (lange drücken oder Ctrl+C).</p>
          <textarea
            ref={manualBox}
            readOnly
            value={manual}
            rows={10}
            aria-label="Status als Text"
            onFocus={(e) => e.currentTarget.select()}
            className="mt-1 w-full rounded border border-gray-300 bg-white p-2 font-mono text-xs text-gray-900"
          />
          <button type="button" onClick={() => setManual(null)} className="mt-1 min-h-11 rounded-lg border border-gray-400 bg-white px-3 text-sm font-semibold text-gray-800">
            Schliessen
          </button>
        </div>
      )}

      <h3 className={h}>Abgleich je Modul</h3>
      {clients.length === 0 ? (
        <p className="text-sm text-gray-600">Noch kein Modul geöffnet.</p>
      ) : (
        <ul className="divide-y">
          {clients.map((c) => {
            const key = c.getStats().moduleKey
            return <ModuleRow key={key} client={c} title={titles?.[key] ?? key} now={now} />
          })}
        </ul>
      )}

      <h3 className={h}>Dienste</h3>
      <dl className="text-sm">
        <Row k="Server">{serverText(server)}</Row>
        <Row k="Datenbank">{dbText(server)}</Row>
        {server.data && <Row k="Server läuft seit">{fmtStamp(server.data.started_at)}</Row>}
        {server.data?.instanz && <Row k="Instanz">{instanzText(server.data.instanz)}</Row>}
        <Row k="Netz dieses Geräts">{navigator.onLine ? '✓ online' : '○ offline'}</Row>
      </dl>

      <h3 className={h}>Daten auf diesem Gerät</h3>
      <dl className="text-sm">
        <Row k="Belegter Speicher">{storageText(storage)}</Row>
        <Row k="Vor dem Aufräumen geschützt">
          {storage.persisted == null ? (
            'keine Angabe'
          ) : storage.persisted ? (
            '✓ ja'
          ) : (
            <span>
              nein{' '}
              <button type="button" onClick={() => void protect()} className="ml-1 min-h-10 rounded-lg border border-gray-400 bg-white px-2.5 font-semibold text-gray-800">
                Schützen
              </button>
            </span>
          )}
        </Row>
        {storage.persisted === false && (
          <p className="text-xs text-gray-600">Ohne Schutz darf der Browser die Daten auf diesem Gerät bei Platzmangel löschen. Was schon gesendet ist, liegt sicher auf dem Server; nur noch nicht Gesendetes ginge verloren.</p>
        )}
      </dl>

      <h3 className={h}>Programmversion</h3>
      <dl className="text-sm">
        <Row k="Diese App">
          {short(APP_VERSION.commit) ? (
            <>
              <code className="rounded bg-gray-100 px-1">{short(APP_VERSION.commit)}</code> vom {fmtStamp(APP_VERSION.commit_date)}
            </>
          ) : (
            'ohne Commit-Angabe'
          )}
        </Row>
        <Row k="Gebaut am">{fmtStamp(APP_VERSION.build_time)}</Row>
        {newer && (
          <div className="mt-1 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
            Auf dem Server liegt eine neuere Fassung ({liveVersionText(live)}).
            <button type="button" onClick={() => window.location.reload()} className="ml-2 min-h-10 rounded-lg border border-amber-600 bg-white px-3 font-semibold text-amber-900">
              Neu laden
            </button>
          </div>
        )}
      </dl>

      <div className="mt-4 flex gap-2">
        <button type="button" disabled={busy} onClick={() => void syncAll()} className="min-h-12 flex-1 rounded-lg bg-brand-700 px-3 font-semibold text-white disabled:bg-gray-400">
          {busy ? 'Gleiche ab …' : 'Jetzt abgleichen und prüfen'}
        </button>
      </div>
    </SidePanel>
  )
}

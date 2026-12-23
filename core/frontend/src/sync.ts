import { isUniqueViolation, mergeInto, setAsideConflicts } from './pullConflicts'
import type { PGlite } from '@electric-sql/pglite'
import { API_URL, getToken, logout } from './auth'
import { clearSent, describeRejected, readOutbox, revertRejected, type RejectedRow } from './outbox'
import { notifyError, notifyInfo, errorText } from './toast'
import { isDbHandedOff, onDbHandedOff } from './dbLock'
import { handleDeviceUnauthorized } from './deviceSession'

export type SyncStatus = 'offline' | 'synced' | 'syncing' | 'error'

// Frist je Anfrage. Ohne Frist blieb eine hängende Verbindung (schwaches WLAN im Stall) für immer auf
// «Synchronisiert…» (gelb), und jeder weitere Sync wartete dahinter. Ein abgebrochener Push ist harmlos:
// die Outbox bleibt stehen und wird beim nächsten Sync nochmals gesendet (Last-Write-Wins, gleicher Stand).
const PUSH_TIMEOUT_MS = 60_000
const PULL_TIMEOUT_MS = 120_000

/** Fehler des Abgleichs mit technischer Zusatzangabe (Antwortcode, Frist): `message` bleibt der Text für den
 * Benutzer, `technical` steht nur in der Status-Anzeige unter «Technisch». */
class SyncFailure extends Error {
  constructor(message: string, readonly technical: string) {
    super(message)
  }
}

async function fetchWithin(ms: number, input: string, init: RequestInit): Promise<Response> {
  const hasTimeout = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
  try {
    // cache 'no-store': der Abgleich darf nie aus dem Zwischenspeicher des Browsers beantwortet werden. Gesehen am
    // 23.12.2026: Chrome hatte zu genau einer Pull-Adresse (gleicher `since`) eine Umleitung auf http gespeichert und
    // blockierte sie als «mixed content» — der Abgleich scheiterte endlos, ohne dass je eine Anfrage beim Server ankam.
    const noStore: RequestInit = { cache: 'no-store', ...init }
    return await fetch(input, hasTimeout ? { ...noStore, signal: AbortSignal.timeout(ms) } : noStore)
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new SyncFailure(`Keine Antwort vom Server innert ${Math.round(ms / 1000)} s — nochmals versuchen (Punkt antippen)`, `${err.name}: ${err.message} (Frist ${Math.round(ms / 1000)} s)`)
    }
    throw err
  }
}

/** Wo der letzte Abgleich scheiterte, für die Status-Anzeige und den kopierten Statustext (statusReport.ts). */
export interface SyncErrorDetail {
  /** Schritt des Abgleichs: Senden oder Holen */
  step: 'push' | 'pull'
  /** innerhalb des Schritts: Arbeit an der lokalen Datenbank (öffnen, lesen, schreiben) oder Anfrage an den Server */
  area: 'local' | 'server'
  /** Anfrage, die lief oder zuletzt gelaufen ist (Methode und Pfad, ohne Parameter); null = keine */
  request: string | null
  /** ursprüngliche Meldung («Name: Text»), gekürzt; nie Werte aus Zeilen */
  message: string
  /** Zeitpunkt (ms seit 1970) */
  at: number
}

const TECHNICAL_MAX = 300

/** Ursprüngliche Meldung eines Fehlers als «Name: Text», gekürzt. Ohne `detail` der Datenbank: dort stehen Werte
 * aus den Zeilen. */
export function technicalMessage(err: unknown, max = TECHNICAL_MAX): string {
  let text: string
  if (err instanceof SyncFailure) text = err.technical
  else if (typeof err === 'object' && err !== null) {
    const e = err as { name?: unknown; message?: unknown }
    const name = typeof e.name === 'string' && e.name ? e.name : 'Fehler'
    text = typeof e.message === 'string' ? `${name}: ${e.message}` : `${name}: ${String(err)}`
  } else text = String(err)
  text = text.replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** Laufzettel eines Abgleichs: push() und pull() tragen ein, woran sie gerade sind. */
type SyncTrace = Pick<SyncErrorDetail, 'step' | 'area' | 'request'>

export interface SyncClient {
  /** Gibt die vom Server abgelehnten Zeilen zurück (bleiben in der Outbox). */
  push(): Promise<RejectedRow[]>
  pull(): Promise<void>
  /** Läuft schon einer, folgt danach genau einer mehr. Gibt die abgelehnten Zeilen zurück. */
  syncNow(): Promise<RejectedRow[]>
  startSyncLoop(): void
  subscribeSyncStatus(listener: () => void): () => void
  getSyncStatus(): SyncStatus
  getSyncError(): string | null
  /** Schritt und ursprüngliche Meldung des letzten Fehlers; null nach einem Abgleich ohne Fehler. Bleibt über
   * «gleicht ab …» und «offline» hinweg stehen, damit die Angabe beim Kopieren des Status nicht fehlt. */
  getSyncErrorDetail(): SyncErrorDetail | null
  /** Anzahl noch nicht an den Server gesendeter Einträge (ohne Verlauf). */
  getPendingCount(): number
  /** Zähler neu aus der Outbox lesen (meldet sich nur bei Änderung). */
  refreshPending(): Promise<void>
  /** Kennzahlen seit dem Öffnen der App, für die Status-Anzeige (core SyncStatusPanel.tsx). */
  getStats(): SyncStats
}

export interface SyncStats {
  moduleKey: string
  /** letzter erfolgreicher Abgleich (ms seit 1970), null = seit dem Öffnen noch keiner */
  lastOkAt: number | null
  /** Dauer des letzten Abgleichs */
  lastDurationMs: number | null
  /** Abgleiche und Fehlschläge seit dem Öffnen */
  runs: number
  failures: number
  /** übertragene Zeichen (unkomprimiert) und Zeilen seit dem Öffnen */
  bytesDown: number
  bytesUp: number
  rowsDown: number
  rowsUp: number
}

function authHeaders(): Record<string, string> {
  const token = getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/**
 * Abgelaufenes oder entzogenes Token am eigenen Backend (fmis-api liegt
 * bewusst NICHT hinter Authelia, siehe core/backend/fmis_core/auth.py) wird
 * hier bislang nirgends erkannt: push()/pull() werfen bei jedem Fehlschlag
 * denselben generischen Error, syncNow() faengt ihn als stillen
 * Sync-Status "error" ab (SyncStatusDot) — ohne jemals zur Anmeldung
 * zurueckzufuehren. Bei einem 60-Sekunden-Takt scheitert das nach
 * Tokenablauf endlos leise, bis jemand von Hand neu laedt. Analog zu
 * fetchModules()' eigener 401-Behandlung in modulesApi.ts, nur hier per
 * echtem Neuladen statt React-State: dieser Code liegt ausserhalb des
 * Komponentenbaums und hat kein onLoggedOut() zur Hand.
 */
function handleUnauthorized(res: Response, sentToken: string | null): void {
  if (res.status !== 401) return
  // Gerät mit Gerätefreigabe (QR): sperren statt abmelden, die Daten bleiben (deviceSession.ts)
  if (handleDeviceUnauthorized(sentToken)) return
  logout()
  window.location.reload()
}

/** Nur-Lesen-Gerät: der Server weist Schreiben als Ganzes ab (Antwort 423, device_policy.blocks_request). */
export const readonlyDeviceText = (n: number): string =>
  `Dieses Gerät darf nur lesen — ${n} ${n === 1 ? 'Eingabe bleibt' : 'Eingaben bleiben'} hier, bis es wieder freigegeben wird.`

const UNREACHABLE = 'Server nicht erreichbar — Änderungen bleiben auf dem Gerät und werden später gesendet.'

/** Verständlicher Text zu einer Fehlerantwort. 404/405/5xx heisst fast immer:
 * das Backend antwortet nicht (z.B. fängt der Webserver die Anfrage ab). */
function failureText(what: 'Push' | 'Pull', status: number): string {
  return [404, 405, 502, 503, 504].includes(status) ? UNREACHABLE : `${what} fehlgeschlagen (${status})`
}

/** Antwort des Servers für die technische Angabe: Code und, wenn vorhanden, Statustext und Inhaltstyp. */
function answerText(res: Response): string {
  const type = res.headers?.get?.('content-type')
  return `Antwort ${res.status}${res.statusText ? ` ${res.statusText}` : ''}${type ? ` (${type.split(';')[0]})` : ''}`
}

function formatValue(value: unknown, dateOnly: boolean): unknown {
  if (value instanceof Date) {
    const iso = value.toISOString()
    return dateOnly ? iso.slice(0, 10) : iso
  }
  return value
}

/**
 * Baut einen eigenständigen Sync-Client für EIN Modul: eigene
 * Outbox/since-Verfolgung, eigener Backend-Pfadpräfix (/<moduleKey>/sync/*,
 * siehe backend/app/main.py), eigener Sync-Status. Jedes Modul ruft dies
 * einmal in seinem db/sync.ts auf (siehe modules/<name>/frontend/src/db/sync.ts)
 * — entspricht 1:1 der Logik, die vor dem Merge in jedem Modul eigenständig
 * dupliziert war, nur parametrisiert statt hart codiert.
 */
export function createSyncClient(
  moduleKey: string,
  syncTables: Record<string, readonly string[]>,
  dateOnlyColumns: Record<string, ReadonlySet<string>>,
  getDb: () => Promise<PGlite>,
  ensureOutbox: (pg: PGlite) => Promise<void>,
  notifyDataChanged: () => void,
): SyncClient {
  // Stand des letzten Pulls: steht IN der lokalen Datenbank (Tabelle sync_state) und wird in derselben
  // Transaktion geschrieben wie die geholten Zeilen. Früher lag er im localStorage: Der ist sofort
  // gespeichert, die Datenbank aber erst, wenn pglite sie nach IndexedDB zurückschreibt. Brach das ab
  // (Neuladen, Handy beendet den Tab), war die Datenbank älter als der Stand, und die Zeilen dazwischen
  // fehlten auf diesem Gerät für immer (gesehen 15.11.2026). Jetzt sind beide immer gleich alt.
  const sinceKey = `${moduleKey}_sync_since` // nur noch zum Aufräumen des alten Eintrags
  // Signatur der Spaltenlisten: kommt mit einem App-Update eine neue Spalte
  // dazu (z.B. animals.lauf_nr), wären bereits gepullte Zeilen lokal ohne
  // diesen Wert und würden wegen `since` nie nachgeholt — deshalb bei
  // geänderter Signatur einmal komplett neu pullen.
  const schemaKey = `${moduleKey}_sync_schema`
  // "shared-db-v1": Modul-Instanzen teilen sich seither EINE pglite-Datenbank
  // (ein Postgres-Schema je Instanz statt vorher je einer eigenen IndexedDB,
  // siehe core/frontend/src/db.ts) — jedes Gerät startet dadurch mit leeren
  // neuen Schemas. Der Präfix zwingt genau EINMAL einen Voll-Pull, damit
  // schon synchronisierte Daten sofort wieder da sind (nicht erst nach der
  // nächsten inhaltlichen Schema-Änderung). Noch nicht hochgeladene lokale
  // Änderungen holt getModuleDb() separat aus der alten Datenbank.
  // "synced-at-v2" (2026-10-03): der Pull filtert seither auf die
  // Server-Ankunftszeit (core/backend/fmis_core/sync_stamps.py) statt auf
  // die Gerätezeit — Zeilen, die vorher wegen eines schon weitergerückten
  // `since` verpasst wurden (K03-Import), holt dieser eine Voll-Pull nach.
  const schemaSignature =
    'shared-db-v1:synced-at-v2:' + JSON.stringify(Object.entries(syncTables).map(([t, cols]) => [t, [...cols]]))
  let resetSince = false
  try {
    if (localStorage.getItem(schemaKey) !== schemaSignature) {
      resetSince = true
      localStorage.setItem(schemaKey, schemaSignature)
    }
    localStorage.removeItem(sinceKey)
  } catch {
    // ohne localStorage: der Stand in der Datenbank genügt
  }
  let sinceTableReady = false

  /** Stand des letzten Pulls aus der lokalen Datenbank (null = alles holen). */
  async function readSince(pg: PGlite): Promise<string | null> {
    if (!sinceTableReady) {
      await pg.query('create table if not exists sync_state (key text primary key, value text not null)')
      sinceTableReady = true
    }
    if (resetSince) {
      await pg.query("delete from sync_state where key = 'since'")
      resetSince = false
    }
    const { rows } = await pg.query<{ value: string }>("select value from sync_state where key = 'since'")
    return rows[0]?.value ?? null
  }
  const base = `${API_URL}/${moduleKey}/sync`

  let status: SyncStatus = navigator.onLine ? 'synced' : 'offline'
  let lastError: string | null = null
  let lastDetail: SyncErrorDetail | null = null
  let pending = 0
  const stats: SyncStats = { moduleKey, lastOkAt: null, lastDurationMs: null, runs: 0, failures: 0, bytesDown: 0, bytesUp: 0, rowsDown: 0, rowsUp: 0 }
  const listeners = new Set<() => void>()
  // Anzahl Einträge, die der letzte push() wegen «nur lesen» (423) behalten hat; null = nicht blockiert
  let readonlyBlocked: number | null = null

  function setStatus(next: SyncStatus, error?: string) {
    status = next
    lastError = error ?? null
    listeners.forEach((l) => l())
  }

  /** Offene Einträge zählen; der Verlauf (data_history) zählt nicht mit — er
   * entsteht als Nebeneffekt jeder Änderung und sagt nichts über offene Daten. */
  async function refreshPending(): Promise<void> {
    try {
      const pg = await getDb()
      await ensureOutbox(pg)
      const { rows } = await pg.query<{ n: number }>(
        `select count(*)::int as n from sync_outbox where table_name <> 'data_history'`,
      )
      const next = rows[0]?.n ?? 0
      if (next !== pending) {
        pending = next
        listeners.forEach((l) => l())
      }
    } catch {
      // Zähler ist nur Anzeige
    }
  }

  function subscribeSyncStatus(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  /** Sendet alle noch nicht gesyncten lokalen Änderungen an POST /<module>/sync/push.
   * Der Server quittiert zeilenweise: akzeptierte Zeilen verlassen die Outbox,
   * abgelehnte bleiben (und werden zurückgemeldet), ohne den Rest zu blockieren. */
  async function push(trace: SyncTrace = { step: 'push', area: 'local', request: null }): Promise<RejectedRow[]> {
    readonlyBlocked = null
    trace.area = 'local'
    const pg = await getDb()
    await ensureOutbox(pg)

    const outbox = await readOutbox(pg)
    if (outbox.length === 0) return []

    const byTable = new Map<string, string[]>()
    for (const r of outbox) {
      const list = byTable.get(r.table) ?? []
      list.push(r.id)
      byTable.set(r.table, list)
    }

    // In der Reihenfolge der Tabellenliste (Eltern vor Kindern): der Server
    // prüft Fremdschlüssel zeilenweise sofort.
    const payload: Record<string, Record<string, unknown>[]> = {}
    for (const table of Object.keys(syncTables)) {
      const ids = byTable.get(table)
      const columns = syncTables[table]
      if (!ids || !columns) continue
      const dateOnly = dateOnlyColumns[table]
      const colList = columns.map((c) => `"${c}"`).join(', ')
      const { rows } = await pg.query<Record<string, unknown>>(
        `select ${colList} from "${table}" where id = any($1::uuid[])`,
        [ids],
      )
      payload[table] = rows.map((row) => {
        const out: Record<string, unknown> = {}
        for (const c of columns) out[c] = formatValue(row[c], dateOnly.has(c))
        return out
      })
    }

    const pushBody = JSON.stringify({ tables: payload })
    const sentToken = getToken()
    trace.area = 'server'
    trace.request = `POST ${base}/push`
    const res = await fetchWithin(PUSH_TIMEOUT_MS, `${base}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: pushBody,
    })
    if (res.status === 423) {
      // nur lesen: nichts wurde gespeichert, die Outbox bleibt unberührt, der Pull darf trotzdem laufen
      readonlyBlocked = outbox.filter((e) => e.table !== 'data_history').length
      return []
    }
    if (!res.ok) {
      handleUnauthorized(res, sentToken)
      throw new SyncFailure(failureText('Push', res.status), answerText(res))
    }
    // Nur eine echte Push-Antwort (JSON mit "accepted") gilt als Quittung. Eine
    // «erfolgreiche» Antwort anderer Herkunft (z.B. die HTML-Startseite, wenn
    // das Backend fehlt) darf die Outbox NIE leeren.
    const body = (await res.json().catch(() => null)) as { accepted?: unknown; rejected?: RejectedRow[] } | null
    if (!body || typeof body.accepted !== 'object' || body.accepted === null) throw new SyncFailure(UNREACHABLE, `${answerText(res)}, aber keine Quittung des Abgleichs`)
    trace.area = 'local'
    // Ältere Server kennen "rejected" nicht → alles gilt als angenommen.
    const rejected = body.rejected ?? []

    // Nur genau die gesendeten Stände quittieren (siehe outbox.ts)
    // (Zeilen unbekannter Tabellen wurden nicht gesendet und bleiben stehen.)
    await clearSent(pg, outbox.filter((e) => syncTables[e.table]), rejected)
    stats.bytesUp += pushBody.length
    stats.rowsUp += Object.values(payload).reduce((n, rows) => n + rows.length, 0)
    // Nach Ablauf der Korrekturfrist oder ohne Recht abgelehnt: Änderung auf dem Gerät zurücknehmen
    const reverted = await revertRejected(pg, rejected, syncTables)
    if (reverted.length > 0) {
      notifyDataChanged()
      const shown = reverted.filter((r) => r.table !== 'data_history')
      if (shown.length > 0) notifyError(describeRejected(shown))
    }
    return rejected
  }

  /** Holt alle serverseitigen Änderungen seit dem letzten Sync (GET /<module>/sync/pull) und wendet sie per Last-Write-Wins lokal an. */
  async function pull(trace: SyncTrace = { step: 'pull', area: 'local', request: null }): Promise<void> {
    trace.area = 'local'
    const pg = await getDb()
    const since = await readSince(pg)

    // Zweiter Parameter (base) nötig: API_URL ist in Produktion bewusst leer
    // (same-origin), und new URL() akzeptiert relative Strings nur mit base.
    const url = new URL(`${base}/pull`, window.location.origin)
    if (since) url.searchParams.set('since', since)

    const sentToken = getToken()
    trace.area = 'server'
    trace.request = `GET ${base}/pull`
    const res = await fetchWithin(PULL_TIMEOUT_MS, url.toString(), { headers: authHeaders() })
    if (!res.ok) {
      handleUnauthorized(res, sentToken)
      throw new SyncFailure(failureText('Pull', res.status), answerText(res))
    }
    const pullText = await res.text().catch(() => '')
    let data: { server_time: string; tables: Record<string, Record<string, unknown>[]> } | null = null
    try {
      data = JSON.parse(pullText)
    } catch {
      data = null
    }
    if (!data || typeof data.server_time !== 'string' || !data.tables) throw new SyncFailure(UNREACHABLE, `${answerText(res)}, aber kein Inhalt des Abgleichs (${pullText.length} Zeichen)`)
    trace.area = 'local'
    stats.bytesDown += pullText.length
    stats.rowsDown += Object.values(data.tables).reduce((n, rows) => n + (rows?.length ?? 0), 0)

    // Alles in EINER Transaktion: ausserhalb einer Transaktion committet
    // pglite jede Query einzeln nach IndexedDB — bei einem Erst-Pull mit
    // tausenden Zeilen (z.B. data_history nach einem Import) dauert das
    // Minuten und wird von jedem Seiten-Reload wieder abgebrochen.
    const merged: string[] = []
    await pg.transaction(async (tx) => {
      // Tabellen mit weiteren eindeutigen Feldern (Ohrmarke, import_key …): dort kann eine
      // Server-Zeile mit einer lokalen Doppelzeile zusammenstossen (core pullConflicts.ts)
      const { rows: uniq } = await tx.query<{ tablename: string }>(
        `select distinct tablename from pg_indexes
         where schemaname = current_schema() and indexdef ilike 'create unique%' and indexname not like '%_pkey'`,
      )
      const guarded = new Set(uniq.map((u) => u.tablename))
      for (const [table, columns] of Object.entries(syncTables)) {
        const rows = data.tables[table]
        if (!rows || rows.length === 0) continue
        const colList = columns.map((c) => `"${c}"`).join(', ')
        const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ')
        const setClause = columns
          .filter((c) => c !== 'id')
          .map((c) => `"${c}" = excluded."${c}"`)
          .join(', ')
        // Last-write-wins, identisch zum Backend-Push-Handler: nur übernehmen
        // wenn die Zeile lokal fehlt oder remote.updated_at neuer ist.
        const sql = `insert into "${table}" (${colList}) values (${placeholders})
             on conflict (id) do update set ${setClause}
             where "${table}".updated_at < excluded.updated_at`
        for (const row of rows) {
          const values = columns.map((c) => row[c] ?? null)
          if (!guarded.has(table)) {
            await tx.query(sql, values)
            continue
          }
          await tx.query('savepoint pull_row')
          try {
            await tx.query(sql, values)
            await tx.query('release savepoint pull_row')
          } catch (e) {
            await tx.query('rollback to savepoint pull_row')
            if (!isUniqueViolation(e)) throw e
            const aside = await setAsideConflicts(tx, table, row, e)
            if (!aside) throw e
            await tx.query(sql, values)
            for (const localId of aside) await mergeInto(tx, table, localId, String(row.id))
            merged.push(String(row.ear_tag ?? row.animal_key ?? row.import_key ?? row.id))
          }
        }
      }
      // gleiche Transaktion wie die Zeilen: entweder beides gespeichert oder keines
      await tx.query("insert into sync_state (key, value) values ('since', $1) on conflict (key) do update set value = excluded.value", [data.server_time])
    })

    notifyDataChanged()
    if (merged.length)
      notifyInfo(`Doppelt erfasst und mit dem Stand des Servers zusammengeführt: ${merged.slice(0, 5).join(', ')}${merged.length > 5 ? ` und ${merged.length - 5} weitere` : ''}`)
  }

  let running: Promise<RejectedRow[]> | null = null
  let again: Promise<RejectedRow[]> | null = null

  /** Führt push() gefolgt von pull() aus und aktualisiert den Sync-Status für die UI. */
  function syncNow(): Promise<RejectedRow[]> {
    if (running) {
      // läuft schon: danach genau einmal nochmals (für Änderungen seit dessen Start)
      again ??= running.then(() => {
        again = null
        return syncNow()
      })
      return again
    }
    running = runSync().finally(() => {
      running = null
    })
    return running
  }

  async function runSync(): Promise<RejectedRow[]> {
    // Datenbank an einen anderen Tab abgegeben (dbLock.ts): dieser Tab gleicht nichts mehr ab
    if (!getToken() || isDbHandedOff()) return []
    if (!navigator.onLine) {
      setStatus('offline')
      return []
    }
    setStatus('syncing')
    const startedAt = Date.now()
    stats.runs++
    const trace: SyncTrace = { step: 'push', area: 'local', request: null }
    try {
      const rejected = await push(trace)
      const pushRequest = trace.request
      trace.step = 'pull'
      trace.request = null
      await pull(trace)
      stats.lastOkAt = Date.now()
      stats.lastDurationMs = stats.lastOkAt - startedAt
      // Der Abgleich lief durch, der Server hat aber das Senden abgewiesen: technisch gehört das zum Senden
      const refused = (message: string): SyncErrorDetail => ({ step: 'push', area: 'server', request: pushRequest, message, at: Date.now() })
      if (readonlyBlocked != null && readonlyBlocked > 0) {
        lastDetail = refused('Antwort 423: Gerät darf nur lesen')
        setStatus('error', readonlyDeviceText(readonlyBlocked))
      } else if (rejected.length > 0) {
        lastDetail = refused(technicalMessage(`${rejected.length} abgelehnt: ${rejected.slice(0, 5).map((r) => `${r.table} (${r.reason})`).join(', ')}${rejected.length > 5 ? ' …' : ''}`))
        setStatus('error', describeRejected(rejected))
      } else {
        lastDetail = null
        setStatus('synced')
      }
      return rejected
    } catch (err) {
      stats.failures++
      console.error(`Sync fehlgeschlagen (${moduleKey})`, err)
      lastDetail = { ...trace, message: technicalMessage(err), at: Date.now() }
      setStatus('error', errorText(err))
      return []
    } finally {
      void refreshPending()
    }
  }

  let loopStarted = false

  /** Startet den automatischen Sync-Loop: bei App-Start, alle 60s, und bei online-Event. */
  function startSyncLoop(): void {
    if (loopStarted) return
    loopStarted = true

    const onOnline = () => {
      setStatus('syncing')
      void syncNow()
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', () => setStatus('offline'))

    void syncNow()
    const timer = setInterval(() => void syncNow(), 60_000)
    onDbHandedOff(() => {
      clearInterval(timer)
      window.removeEventListener('online', onOnline)
    })
  }

  const client: SyncClient = {
    // ohne Laufzettel von aussen: jeder Aufruf bekommt seinen eigenen
    push: () => push(),
    pull: () => pull(),
    syncNow,
    startSyncLoop,
    subscribeSyncStatus,
    getSyncStatus: () => status,
    getSyncError: () => lastError,
    getSyncErrorDetail: () => lastDetail,
    getPendingCount: () => pending,
    refreshPending,
    getStats: () => ({ ...stats }),
  }
  registry.set(moduleKey, client)
  return client
}

/** Alle Sync-Clients nach Modul-Instanz (= Schema, siehe core db.ts schemaOf). */
const registry = new Map<string, SyncClient>()

/** Alle Sync-Clients, die in dieser Sitzung angelegt wurden (Module, die geöffnet oder gestartet sind). */
export const allSyncClients = (): SyncClient[] => [...registry.values()]
const timers = new Map<string, ReturnType<typeof setTimeout>>()

/** Nach dem Speichern: kurz danach senden, statt bis zu 60 s auf den Takt zu
 * warten — auch wenn das Modul in dieser Sitzung nie angezeigt wurde (z.B.
 * Gruppen aus einer Merkliste). Mehrere Schreibungen kurz hintereinander
 * ergeben einen Sync. */
export function scheduleSync(moduleKey: string | undefined, delayMs = 2000): void {
  if (!moduleKey || !registry.has(moduleKey) || isDbHandedOff()) return
  const t = timers.get(moduleKey)
  if (t) clearTimeout(t)
  timers.set(
    moduleKey,
    setTimeout(() => {
      timers.delete(moduleKey)
      void registry.get(moduleKey)?.syncNow()
    }, delayMs),
  )
}

/** Sofort synchronisieren und die Ablehnungen abwarten (z.B. nach Rückgängig). */
export async function syncModuleNow(moduleKey: string): Promise<RejectedRow[]> {
  const t = timers.get(moduleKey)
  if (t) {
    clearTimeout(t)
    timers.delete(moduleKey)
  }
  return (await registry.get(moduleKey)?.syncNow()) ?? []
}

/** Beim App-Start: Module mit noch nicht gesendeten Änderungen (z.B. vor dem
 * Neuladen offline gespeichert) synchronisieren, auch wenn sie in dieser
 * Sitzung nicht geöffnet werden. Liest die Outbox direkt aus der gemeinsamen
 * Datenbank; ein Modul ohne Schema auf diesem Gerät hat nichts offen. */
export async function syncPendingModules(keys: string[], getSharedDb: () => Promise<PGlite>): Promise<void> {
  const pg = await getSharedDb()
  for (const key of keys) {
    const client = registry.get(key)
    if (!client) continue
    try {
      const { rows } = await pg.query<{ n: number }>(
        `select count(*)::int as n from "${key}".sync_outbox where table_name <> 'data_history'`,
      )
      if ((rows[0]?.n ?? 0) > 0) client.startSyncLoop()
    } catch {
      // Schema oder Outbox gibt es auf diesem Gerät (noch) nicht
    }
  }
}

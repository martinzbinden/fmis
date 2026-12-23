/**
 * Höchstens EIN Tab (bzw. PWA-Fenster) arbeitet mit der lokalen Datenbank.
 *
 * Warum: Jeder Tab hält in pglite eine eigene Postgres-Instanz im Speicher, geladen aus derselben
 * IndexedDB. Beim Wegschreiben (Emscripten-IDBFS, `syncfs`) überschreibt ein Tab jede Datei, deren
 * Stand von seinem abweicht, und löscht Dateien, die er nicht hat: Es gewinnt der Tab, der zuletzt
 * schreibt, mit seinem ganzen, evtl. veralteten Stand. So gingen auf einem Handy mit vielen offenen
 * Tabs erfasste Ohrmarken samt Outbox-Eintrag verloren, ohne Meldung.
 *
 * Ablauf (Web Locks, gelten für alle Tabs derselben Herkunft):
 * - Beim Start fordert jeder Tab die Sperre `fmis-db` mit `steal: true` an und hält sie bis zum Ende
 *   der Seite: der neueste Tab übernimmt immer. Erst danach darf er pglite öffnen (db.ts).
 * - Wird sie ihm entzogen, ist der bisherige Tab «abgegeben»: kein Wegschreiben mehr, keine Abfragen
 *   mehr (DbHandedOffError), Sync-Schleife angehalten, Überlagerung «Hier weiterarbeiten» (neu laden).
 * - Jedes Wegschreiben läuft unter der zweiten Sperre `fmis-db-flush` und prüft unmittelbar davor, ob
 *   dieser Tab die Datenbank noch hat — nicht nur am eigenen Merker, sondern am tatsächlichen Halter
 *   von `fmis-db` (navigator.locks.query): Die Ablehnung des Entzugs kommt in einem eingefrorenen oder
 *   beschäftigten Tab erst später an, schreiben darf er trotzdem schon nicht mehr.
 * - Der übernehmende Tab holt nach dem Entzug zuerst `fmis-db-flush` (wartet also ein laufendes
 *   Wegschreiben des alten Tabs ab) und öffnet erst dann pglite: Er liest nie einen halb geschriebenen
 *   Stand, und der alte schreibt danach nie mehr.
 * - Antwortet der alte Tab nicht (Android friert Hintergrund-Tabs ein, auch mitten im Wegschreiben), wartet
 *   niemand ewig: Nach FLUSH_TIMEOUT_MS entzieht der Halter von `fmis-db` auch die Flush-Sperre. Taut der alte
 *   Tab später auf, bricht die Schranke in der IndexedDB (dbFence.ts) sein angefangenes Wegschreiben ab. Tabs
 *   mit einem älteren Stand der App kennen diese Schranke nicht; ihnen wird nichts entzogen, dann hilft nur
 *   der Hinweis, die anderen Fenster zu schliessen (DbContext.tsx).
 * - Ohne Web Locks (sehr alte Browser, unsichere Herkunft http://): wie früher, mit einem Hinweis.
 */

import { setDbOpenStep } from './dbOpenStep'

export const DB_LOCK = 'fmis-db'
export const FLUSH_LOCK = 'fmis-db-flush'
/** Name der Erkennungssperre von Tabs, deren Schreiben die Schranke in der IndexedDB prüft (dbFence.ts). */
export const FENCED_TAB_PREFIX = 'fmis-tab2-'
/** So lange darf ein anderer Tab die Flush-Sperre behalten; ein Wegschreiben dauert sonst weit unter 1 s. */
export const FLUSH_TIMEOUT_MS = 6000
const RETRY_MS = 1500

export class DbHandedOffError extends Error {
  constructor() {
    super('fmis ist in einem anderen Tab offen. Dieser Tab ist angehalten – «Hier weiterarbeiten» lädt ihn neu.')
    this.name = 'DbHandedOffError'
  }
}

/** Ausschnitt von LockManager, den dieses Modul braucht (in Tests nachgebaut). */
export interface LocksLike {
  request(name: string, options: { steal?: boolean; mode?: 'exclusive' | 'shared' }, callback: () => Promise<unknown>): Promise<unknown>
  request(name: string, callback: () => Promise<unknown>): Promise<unknown>
  query?: () => Promise<{ held?: { name?: string; clientId?: string }[] }>
}

export interface DbLock {
  /** false: Browser ohne Web Locks — es läuft wie früher, ohne Abstimmung zwischen Tabs. */
  readonly supported: boolean
  /** Kennung dieses Tabs, zugleich sein Eintrag in der Schranke (dbFence.ts). */
  readonly id: string
  /** Sperre anfordern (der neueste Tab übernimmt); erfüllt, sobald dieser Tab pglite öffnen darf. Mehrfach aufrufbar. */
  acquire(): Promise<void>
  isHandedOff(): boolean
  /** Von aussen festgestellt (Schranke in der IndexedDB): Ein anderer Tab hat übernommen. */
  markHandedOff(): void
  /** Wirft DbHandedOffError, wenn dieser Tab die Datenbank abgegeben hat. */
  assertActive(): void
  /** `write` nur ausführen, wenn dieser Tab die Datenbank noch hat, unter der Flush-Sperre.
   * false = nicht geschrieben (abgegeben). */
  guardedWrite(write: () => Promise<void>): Promise<boolean>
  onHandedOff(listener: () => void): () => void
}

export function createDbLock(
  locks: LocksLike | undefined,
  { flushTimeoutMs = FLUSH_TIMEOUT_MS, onWaiting }: { flushTimeoutMs?: number; onWaiting?: () => void } = {},
): DbLock {
  let handedOff = false
  let acquiring: Promise<void> | null = null
  const listeners = new Set<() => void>()
  // eigene, nur von diesem Tab gehaltene Sperre: ihr clientId (navigator.locks.query) ist der dieses Tabs
  const tabLock = `${FENCED_TAB_PREFIX}${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`

  function handOff(): void {
    if (handedOff) return
    handedOff = true
    for (const l of [...listeners]) {
      try {
        l()
      } catch (err) {
        console.error(err)
      }
    }
  }

  /** Hält dieser Tab `fmis-db` noch? Setzt «abgegeben», wenn nicht. */
  async function stillOwner(): Promise<boolean> {
    if (handedOff) return false
    if (!locks?.query) return true
    let held: { name?: string; clientId?: string }[] | undefined
    try {
      held = (await locks.query()).held
    } catch {
      return !handedOff // Abfrage nicht möglich: dann gilt der Merker
    }
    const db = held?.find((l) => l.name === DB_LOCK)
    const me = held?.find((l) => l.name === tabLock)
    if (!db) {
      handOff()
      return false
    }
    if (db.clientId && me?.clientId && db.clientId !== me.clientId) {
      handOff()
      return false
    }
    return !handedOff
  }

  /** Darf dieser Tab die Flush-Sperre entziehen? Nur als Halter von `fmis-db`, nie sich selbst, und nur
   * einem Tab, dessen späteres Schreiben die Schranke abfängt. */
  async function mayStealFlush(): Promise<boolean> {
    const held = (await locks?.query?.().catch(() => undefined))?.held
    const clientOf = (name: string) => held?.find((l) => l.name === name)?.clientId
    const [me, db, flush] = [clientOf(tabLock), clientOf(DB_LOCK), clientOf(FLUSH_LOCK)]
    if (!held || !me || !flush || flush === me || db !== me) return false
    return held.some((l) => l.clientId === flush && l.name?.startsWith(FENCED_TAB_PREFIX))
  }

  /** `body` unter der Flush-Sperre; wartet nicht ewig auf einen eingefrorenen Tab.
   * undefined = die Sperre wurde diesem Tab entzogen (abgegeben). */
  function withFlushLock<T>(l: LocksLike, body: () => Promise<T>): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      let started = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const run = async () => {
        if (started) return // die ursprüngliche Anfrage kommt nach dem Entziehen doch noch dran
        started = true
        clearTimeout(timer)
        try {
          resolve(await body())
        } catch (err) {
          reject(err)
        }
      }
      const broken = (err: unknown) => {
        if (!started) return reject(err)
        handOff()
        resolve(undefined)
      }
      const impatient = async () => {
        if (started) return
        const steal = await mayStealFlush()
        if (started) return
        if (steal) return void l.request(FLUSH_LOCK, { steal: true }, run).catch(broken)
        onWaiting?.()
        timer = setTimeout(() => void impatient(), Math.min(RETRY_MS, flushTimeoutMs))
      }
      timer = setTimeout(() => void impatient(), flushTimeoutMs)
      l.request(FLUSH_LOCK, run).catch(broken)
    })
  }

  function acquire(): Promise<void> {
    if (!locks) return Promise.resolve()
    acquiring ??= new Promise<void>((resolve, reject) => {
      const forever = () => new Promise<never>(() => {})
      // Erkennungssperre zuerst (sofort gewährt, nie verlangt von anderen)
      void locks.request(tabLock, forever).catch(() => undefined)
      let granted = false
      locks
        .request(DB_LOCK, { steal: true }, async () => {
          granted = true
          // Ein laufendes Wegschreiben des bisherigen Tabs abwarten, danach schreibt er nie mehr
          await withFlushLock(locks, async () => undefined)
          resolve()
          return forever() // halten bis die Seite geht (der Browser gibt die Sperre dann frei)
        })
        .catch((err: unknown) => {
          // Entzogen (AbortError) oder Sperre ging sonst verloren: ab jetzt nichts mehr
          if (granted) handOff()
          else reject(err)
        })
    })
    return acquiring
  }

  return {
    supported: !!locks,
    id: tabLock,
    acquire,
    isHandedOff: () => handedOff,
    markHandedOff: handOff,
    assertActive() {
      if (handedOff) throw new DbHandedOffError()
    },
    async guardedWrite(write) {
      if (!locks) {
        await write()
        return true
      }
      if (handedOff) return false
      const done = await withFlushLock(locks, async () => {
        if (!(await stillOwner())) return false
        try {
          await write()
        } catch (err) {
          if (handedOff) return false // von der Schranke abgebrochen: nichts geschrieben
          throw err
        }
        return true
      })
      return done === true
    },
    onHandedOff(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

let shared: DbLock | null = null
/** Die Sperre dieses Tabs (eine je Seite). */
export function dbLock(): DbLock {
  if (!shared) {
    const locks = typeof navigator !== 'undefined' ? (navigator as { locks?: LocksLike }).locks : undefined
    shared = createDbLock(locks && typeof locks.request === 'function' ? locks : undefined, {
      onWaiting: () => setDbOpenStep('anderer-tab'),
    })
  }
  return shared
}

export const isDbHandedOff = (): boolean => shared?.isHandedOff() ?? false
export const onDbHandedOff = (listener: () => void): (() => void) => dbLock().onHandedOff(listener)

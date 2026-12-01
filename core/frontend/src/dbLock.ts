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
 * - Ohne Web Locks (sehr alte Browser, unsichere Herkunft http://): wie früher, mit einem Hinweis.
 */

export const DB_LOCK = 'fmis-db'
export const FLUSH_LOCK = 'fmis-db-flush'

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
  /** Sperre anfordern (der neueste Tab übernimmt); erfüllt, sobald dieser Tab pglite öffnen darf. Mehrfach aufrufbar. */
  acquire(): Promise<void>
  isHandedOff(): boolean
  /** Wirft DbHandedOffError, wenn dieser Tab die Datenbank abgegeben hat. */
  assertActive(): void
  /** `write` nur ausführen, wenn dieser Tab die Datenbank noch hat, unter der Flush-Sperre.
   * false = nicht geschrieben (abgegeben). */
  guardedWrite(write: () => Promise<void>): Promise<boolean>
  onHandedOff(listener: () => void): () => void
}

export function createDbLock(locks: LocksLike | undefined): DbLock {
  let handedOff = false
  let acquiring: Promise<void> | null = null
  const listeners = new Set<() => void>()
  // eigene, nur von diesem Tab gehaltene Sperre: ihr clientId (navigator.locks.query) ist der dieses Tabs
  const tabLock = `fmis-tab-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`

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
          await locks.request(FLUSH_LOCK, async () => undefined)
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
    acquire,
    isHandedOff: () => handedOff,
    assertActive() {
      if (handedOff) throw new DbHandedOffError()
    },
    async guardedWrite(write) {
      if (!locks) {
        await write()
        return true
      }
      if (handedOff) return false
      const done = await locks.request(FLUSH_LOCK, async () => {
        if (!(await stillOwner())) return false
        await write()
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
    shared = createDbLock(locks && typeof locks.request === 'function' ? locks : undefined)
  }
  return shared
}

export const isDbHandedOff = (): boolean => shared?.isHandedOff() ?? false
export const onDbHandedOff = (listener: () => void): (() => void) => dbLock().onHandedOff(listener)

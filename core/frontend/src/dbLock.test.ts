import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDbLock, DbHandedOffError, DB_LOCK, FLUSH_LOCK, type LocksLike } from './dbLock'

/**
 * Nachbau von navigator.locks über mehrere «Tabs»: exklusive Sperren mit Warteschlange, steal
 * (entzieht dem bisherigen Halter sofort, dessen request() wird mit AbortError abgelehnt) und query()
 * mit clientId. `deliverAbort` steuert, wann die Ablehnung beim alten Tab ankommt (eingefrorener Tab).
 */
type Holder = { client: string; reject: (e: unknown) => void }
type Waiter = { client: string; grant: () => void }
class FakeLockWorld {
  held = new Map<string, Holder>()
  queue = new Map<string, Waiter[]>()
  /** Abweichende Zustellung der Ablehnung beim Entzug (z.B. Tab eingefroren). */
  deliverAbort: (deliver: () => void) => void = (d) => queueMicrotask(d)

  private next(name: string) {
    if (this.held.has(name)) return
    const w = this.queue.get(name)?.shift()
    if (w) w.grant()
  }

  client(id: string): LocksLike {
    const request = (name: string, a: unknown, b?: unknown): Promise<unknown> => {
      const options = (typeof a === 'function' ? {} : a) as { steal?: boolean }
      const callback = (typeof a === 'function' ? a : b) as () => Promise<unknown>
      return new Promise((resolve, reject) => {
        const holder: Holder = { client: id, reject }
        const grant = () => {
          this.held.set(name, holder)
          Promise.resolve()
            .then(callback)
            .then(resolve, reject)
            .finally(() => {
              if (this.held.get(name) === holder) {
                this.held.delete(name)
                this.next(name)
              }
            })
        }
        if (options.steal) {
          const old = this.held.get(name)
          if (old) {
            this.held.delete(name)
            this.deliverAbort(() => old.reject(new DOMException('Lock broken by steal', 'AbortError')))
          }
          grant()
        } else if (!this.held.has(name)) grant()
        else this.queue.set(name, [...(this.queue.get(name) ?? []), { client: id, grant }])
      })
    }
    return {
      request: request as LocksLike['request'],
      query: async () => ({ held: [...this.held].map(([name, h]) => ({ name, clientId: h.client })) }),
    }
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0))
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

describe('dbLock: höchstens ein Tab mit der lokalen Datenbank', () => {
  it('der neue Tab übernimmt, der alte gilt als abgegeben', async () => {
    const world = new FakeLockWorld()
    const a = createDbLock(world.client('A'))
    const b = createDbLock(world.client('B'))
    await a.acquire()
    const told = vi.fn()
    a.onHandedOff(told)
    expect(a.isHandedOff()).toBe(false)

    await b.acquire()
    await tick()
    expect(told).toHaveBeenCalledTimes(1)
    expect(a.isHandedOff()).toBe(true)
    expect(b.isHandedOff()).toBe(false)
    expect(world.held.get(DB_LOCK)?.client).toBe('B')
  })

  it('der alte Tab schreibt nach dem Entzug nie mehr', async () => {
    const world = new FakeLockWorld()
    const a = createDbLock(world.client('A'))
    const b = createDbLock(world.client('B'))
    await a.acquire()
    const writes: string[] = []
    expect(await a.guardedWrite(async () => void writes.push('A vorher'))).toBe(true)

    await b.acquire()
    await tick()
    expect(await a.guardedWrite(async () => void writes.push('A nachher'))).toBe(false)
    expect(await b.guardedWrite(async () => void writes.push('B'))).toBe(true)
    expect(writes).toEqual(['A vorher', 'B'])
  })

  it('auch wenn die Ablehnung beim alten Tab noch nicht angekommen ist (eingefroren)', async () => {
    const world = new FakeLockWorld()
    let pendingAbort: (() => void) | null = null
    world.deliverAbort = (d) => (pendingAbort = d) // erst beim «Auftauen»
    const a = createDbLock(world.client('A'))
    const b = createDbLock(world.client('B'))
    await a.acquire()
    await b.acquire()
    expect(a.isHandedOff()).toBe(false) // weiss es noch nicht …

    const write = vi.fn(async () => undefined)
    expect(await a.guardedWrite(write)).toBe(false) // … schreibt aber trotzdem nicht
    expect(write).not.toHaveBeenCalled()
    expect(a.isHandedOff()).toBe(true)
    pendingAbort!()
    await tick()
    expect(a.isHandedOff()).toBe(true)
  })

  it('die Übernahme wartet ein laufendes Wegschreiben des alten Tabs ab', async () => {
    const world = new FakeLockWorld()
    const a = createDbLock(world.client('A'))
    const b = createDbLock(world.client('B'))
    await a.acquire()
    const slow = deferred()
    const order: string[] = []
    const aWrite = a.guardedWrite(async () => {
      order.push('A schreibt')
      await slow.promise
      order.push('A fertig')
    })
    await tick()
    let bReady = false
    const bAcquired = b.acquire().then(() => {
      bReady = true
      order.push('B öffnet')
    })
    await tick()
    await tick()
    expect(bReady).toBe(false) // B wartet, solange A schreibt

    slow.resolve()
    expect(await aWrite).toBe(true)
    await bAcquired
    expect(order).toEqual(['A schreibt', 'A fertig', 'B öffnet'])
    expect(await a.guardedWrite(async () => void order.push('A danach'))).toBe(false)
    expect(order).not.toContain('A danach')
  })

  it('eingefrorener Tab mitten im Wegschreiben: der neue übernimmt nach der Frist und kann schreiben', async () => {
    const world = new FakeLockWorld()
    const a = createDbLock(world.client('A'), { flushTimeoutMs: 20 })
    const b = createDbLock(world.client('B'), { flushTimeoutMs: 20 })
    await a.acquire()
    const frozen = deferred()
    const aWrite = a.guardedWrite(() => frozen.promise)
    await tick()
    await b.acquire() // hing früher endlos
    expect(await b.guardedWrite(async () => undefined)).toBe(true)
    // A taut auf: sein Schreiben gilt nicht als gespeichert
    frozen.resolve()
    expect(await aWrite).toBe(false)
    expect(a.isHandedOff()).toBe(true)
    expect(b.isHandedOff()).toBe(false)
  })

  it('einem Tab mit älterem Stand (ohne Schranke) wird die Flush-Sperre nie entzogen', async () => {
    const world = new FakeLockWorld()
    const old = world.client('ALT')
    void old.request('fmis-tab-alt', () => new Promise(() => {}))
    const writing = deferred()
    void old.request(FLUSH_LOCK, () => writing.promise)
    const onWaiting = vi.fn()
    const b = createDbLock(world.client('B'), { flushTimeoutMs: 10, onWaiting })
    let ready = false
    const acquired = b.acquire().then(() => (ready = true))
    await new Promise((r) => setTimeout(r, 60))
    expect(ready).toBe(false)
    expect(onWaiting).toHaveBeenCalled()
    expect(world.held.get(FLUSH_LOCK)?.client).toBe('ALT')
    writing.resolve() // Fenster geschlossen oder fertig: geht von selbst weiter
    await acquired
    expect(ready).toBe(true)
  })

  it('ein eigenes langsames Wegschreiben wird nicht entzogen, das nächste wartet darauf', async () => {
    const world = new FakeLockWorld()
    const a = createDbLock(world.client('A'), { flushTimeoutMs: 10 })
    await a.acquire()
    const slow = deferred()
    const order: string[] = []
    const first = a.guardedWrite(async () => {
      await slow.promise
      order.push('1')
    })
    const second = a.guardedWrite(async () => void order.push('2'))
    await new Promise((r) => setTimeout(r, 50))
    expect(order).toEqual([])
    slow.resolve()
    expect([await first, await second]).toEqual([true, true])
    expect(order).toEqual(['1', '2'])
    expect(a.isHandedOff()).toBe(false)
  })

  it('bricht die Schranke der IndexedDB das Schreiben ab, gilt es als nicht geschrieben', async () => {
    const a = createDbLock(new FakeLockWorld().client('A'))
    await a.acquire()
    const done = a.guardedWrite(async () => {
      a.markHandedOff()
      throw new DOMException('abgebrochen', 'AbortError')
    })
    expect(await done).toBe(false)
  })

  it('Abfragen im abgegebenen Tab scheitern mit klarer Meldung', async () => {
    const world = new FakeLockWorld()
    const a = createDbLock(world.client('A'))
    await a.acquire()
    expect(() => a.assertActive()).not.toThrow()
    await createDbLock(world.client('B')).acquire()
    await tick()
    expect(() => a.assertActive()).toThrow(DbHandedOffError)
    expect(() => a.assertActive()).toThrow(/anderen Tab offen/)
  })

  it('ohne navigator.locks läuft alles wie bisher', async () => {
    const lock = createDbLock(undefined)
    expect(lock.supported).toBe(false)
    await lock.acquire()
    const write = vi.fn(async () => undefined)
    expect(await lock.guardedWrite(write)).toBe(true)
    expect(write).toHaveBeenCalledTimes(1)
    expect(() => lock.assertActive()).not.toThrow()
  })
})

// ---- db.ts mit nachgebauten Tabs: pglite im Speicher statt IndexedDB, Wegschreiben wird gezählt ----

const fsSyncs: string[] = []
vi.mock('./dbFence', () => ({ installFence: async () => undefined })) // braucht echte IndexedDB
vi.mock('@electric-sql/pglite', async (importOriginal) => {
  const m = await importOriginal<typeof import('@electric-sql/pglite')>()
  class IdbFs extends m.MemoryFS {
    constructor(_dataDir?: string) {
      super()
    }
    async syncToFs(): Promise<void> {
      fsSyncs.push(String((globalThis as { __tab?: string }).__tab))
    }
  }
  return { ...m, IdbFs }
})

describe('db.ts im abgegebenen Tab', () => {
  const g = globalThis as Record<string, unknown>
  // navigator hat in Node ab 21 nur einen Getter: Globale per defineProperty setzen und so auch zurückstellen
  const KEYS = ['navigator', 'document', 'addEventListener', 'indexedDB'] as const
  const saved = KEYS.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const)
  const setGlobal = (key: string, value: unknown) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  afterEach(() => {
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(globalThis, k, d)
      else delete g[k]
    }
    vi.resetModules()
  })

  // nach vi.resetModules ist DbHandedOffError eine andere Klasse: an der Meldung erkennen
  const HANDED_OFF = /anderen Tab offen/

  async function startTab(world: FakeLockWorld, id: string) {
    vi.resetModules()
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
    g.document = doc
    // kein globales window: sonst hält sich pglite (Emscripten) für einen Browser
    const win = new EventTarget()
    g.addEventListener = win.addEventListener.bind(win)
    g.indexedDB = { databases: async () => [] } // keine alte Datenbank zu übernehmen (migrateLegacyOutbox)
    setGlobal('navigator', { onLine: true, locks: world.client(id) })
    g.__tab = id
    const db = await import('./db')
    const dbLockMod = await import('./dbLock')
    return { db, doc, win, lock: dbLockMod.dbLock() }
  }

  it('schreibt nicht mehr (auch nicht über visibilitychange/pagehide) und weist Abfragen ab', async () => {
    const world = new FakeLockWorld()
    const a = await startTab(world, 'A')
    const pgA = await a.db.getModuleDb({ schema: 'probe', legacyIdbName: 'gibt-es-nicht', migrations: [], syncTables: {} })
    await pgA.query('create table t (v text)')
    fsSyncs.length = 0
    await pgA.query("insert into t values ('vor der Übergabe')")
    expect(fsSyncs).toContain('A') // Schreiben wartet aufs Wegschreiben

    // Tab B übernimmt (eigene Modul-Instanzen, dieselbe nachgebaute Sperren-Welt)
    const tabA = { doc: a.doc, win: a.win, lock: a.lock }
    await createDbLock(world.client('B')).acquire()
    await tick()
    expect(tabA.lock.isHandedOff()).toBe(true)

    fsSyncs.length = 0
    g.__tab = 'A'
    ;(tabA.doc as unknown as { visibilityState: string }).visibilityState = 'hidden'
    tabA.doc.dispatchEvent(new Event('visibilitychange'))
    tabA.win.dispatchEvent(new Event('pagehide'))
    await a.db.flushNow().catch(() => undefined)
    await tick()
    expect(fsSyncs).toEqual([])

    await expect(pgA.query('select * from t')).rejects.toThrow(HANDED_OFF)
    await expect(pgA.query("insert into t values ('nach der Übergabe')")).rejects.toThrow(/anderen Tab offen/)
    await expect(pgA.exec('delete from t')).rejects.toThrow(HANDED_OFF)
    await expect(pgA.transaction(async () => undefined)).rejects.toThrow(HANDED_OFF)
    const raw = await a.db.getSharedDbRaw()
    await expect(raw.query('select 1')).rejects.toThrow(HANDED_OFF)
    expect(fsSyncs).toEqual([])
  }, 60_000)

  it('Schreibvorgang, dessen Wegschreiben in die Übergabe fällt, meldet einen Fehler statt «gespeichert»', async () => {
    const world = new FakeLockWorld()
    const a = await startTab(world, 'A')
    const pgA = await a.db.getModuleDb({ schema: 'probe2', legacyIdbName: 'gibt-es-nicht', migrations: [], syncTables: {} })
    await pgA.query('create table t (v text)')
    // B übernimmt, die Ablehnung kommt bei A aber erst später an (eingefroren / beschäftigt)
    world.deliverAbort = () => undefined
    await createDbLock(world.client('B')).acquire()
    fsSyncs.length = 0
    await expect(pgA.query("insert into t values ('x')")).rejects.toThrow(HANDED_OFF)
    expect(fsSyncs).toEqual([])
  }, 60_000)

  it('im Hintergrund wird nur weggeschrieben, was noch offen ist', async () => {
    const a = await startTab(new FakeLockWorld(), 'A')
    const pg = await a.db.getModuleDb({ schema: 'probe4', legacyIdbName: 'gibt-es-nicht', migrations: [], syncTables: {} })
    await pg.query('create table t (v text)')
    ;(a.doc as unknown as { visibilityState: string }).visibilityState = 'hidden'
    fsSyncs.length = 0
    a.doc.dispatchEvent(new Event('visibilitychange'))
    await pg.query('select * from t')
    await tick()
    expect(fsSyncs).toEqual([])
    await pg.query("insert into t values ('x')")
    expect(fsSyncs).toContain('A') // Schreiben ist auch im Hintergrund erst gespeichert, wenn es steht
  }, 60_000)

  it('ohne navigator.locks: startet wie bisher und schreibt weg', async () => {
    vi.resetModules()
    g.document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
    g.addEventListener = () => undefined
    g.indexedDB = { databases: async () => [] }
    setGlobal('navigator', { onLine: true })
    g.__tab = 'alt'
    const db = await import('./db')
    const pg = await db.getModuleDb({ schema: 'probe3', legacyIdbName: 'gibt-es-nicht', migrations: [], syncTables: {} })
    await pg.query('create table t (v text)')
    fsSyncs.length = 0
    await pg.query("insert into t values ('x')")
    expect(fsSyncs).toContain('alt')
    expect((await pg.query<{ v: string }>('select v from t')).rows).toEqual([{ v: 'x' }])
  }, 60_000)
})

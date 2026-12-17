import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.resetModules()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  })
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {}, location: { origin: 'https://fmis.example.test' } })
  vi.stubGlobal('navigator', { onLine: true })
  store.set('fmis_token', 'a.b.c')
})
afterEach(() => vi.unstubAllGlobals())

/** Kleine Attrappe der lokalen Datenbank: eine Zeile in der Outbox, jede Abfrage wird mitgeschrieben. */
function fakeDb() {
  const queries: string[] = []
  const pg = {
    queries,
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('table_name, row_id')) return { rows: [{ table_name: 'animals', row_id: '00000000-0000-0000-0000-000000000001', stamp: '2026-01-01T00:00:00Z' }] }
      if (sql.includes('select count(*)')) return { rows: [{ n: 1 }] }
      return { rows: [], affectedRows: 0 }
    },
    transaction: async (fn: (tx: unknown) => Promise<void>) => fn(pg),
  }
  return pg
}

describe('Abgleich auf einem Nur-Lesen-Gerät (423)', () => {
  it('behält die Outbox, holt trotzdem ab und meldet «nur lesen»', async () => {
    const { createSyncClient } = await import('./sync')
    const pg = fakeDb()
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url)
        if (url.endsWith('/push')) return new Response(JSON.stringify({ detail: 'nur lesen' }), { status: 423 })
        return new Response(JSON.stringify({ server_time: '2026-01-01T00:00:00Z', tables: {} }), { status: 200 })
      }),
    )
    const client = createSyncClient('testmod', { animals: ['id', 'updated_at'] }, { animals: new Set() }, async () => pg as never, async () => {}, () => {})

    await client.syncNow()

    expect(calls.some((u) => u.endsWith('/testmod/sync/push'))).toBe(true)
    expect(calls.some((u) => u.includes('/testmod/sync/pull'))).toBe(true)
    // nichts aus der Outbox gelöscht, nichts zurückgenommen
    expect(pg.queries.some((q) => q.includes('delete from sync_outbox'))).toBe(false)
    expect(client.getSyncStatus()).toBe('error')
    expect(client.getSyncError()).toBe('Dieses Gerät darf nur lesen — 1 Eingabe bleibt hier, bis es wieder freigegeben wird.')
  })

  it('push() allein wirft bei 423 nicht', async () => {
    const { createSyncClient } = await import('./sync')
    const pg = fakeDb()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 423 })))
    const client = createSyncClient('testmod2', { animals: ['id', 'updated_at'] }, { animals: new Set() }, async () => pg as never, async () => {}, () => {})
    await expect(client.push()).resolves.toEqual([])
  })
})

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
  // der Abgleich schreibt jeden Fehler in die Konsole
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Attrappe der lokalen Datenbank: eine Zeile in der Outbox; `failOn` lässt Abfragen mit diesem Text scheitern. */
function fakeDb(failOn?: string) {
  const pg = {
    query: async (sql: string) => {
      if (failOn && sql.includes(failOn)) throw Object.assign(new Error('relation "sync_state" does not exist'), { name: 'error', detail: 'Key (ear_tag)=(TEST 0001) already exists' })
      if (sql.includes('table_name, row_id')) return { rows: [{ table_name: 'animals', row_id: '00000000-0000-0000-0000-000000000001', stamp: '2026-01-01T00:00:00Z' }] }
      if (sql.includes('select count(*)')) return { rows: [{ n: 1 }] }
      return { rows: [], affectedRows: 0 }
    },
    transaction: async (fn: (tx: unknown) => Promise<void>) => fn(pg),
  }
  return pg
}

const pushOk = () => new Response(JSON.stringify({ accepted: { animals: 1 }, rejected: [] }), { status: 200 })
const pullOk = () => new Response(JSON.stringify({ server_time: '2026-01-01T00:00:00Z', tables: {} }), { status: 200 })

async function clientWith(key: string, pg: unknown, getDb?: () => Promise<never>) {
  const { createSyncClient } = await import('./sync')
  return createSyncClient(key, { animals: ['id', 'updated_at'] }, { animals: new Set() }, getDb ?? (async () => pg as never), async () => {}, () => {})
}

describe('Abgleich: Schritt und ursprüngliche Meldung des letzten Fehlers', () => {
  it('ohne Fehler gibt es keine Angabe', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/push') ? pushOk() : pullOk())))
    const client = await clientWith('detail0', fakeDb())
    expect(client.getSyncErrorDetail()).toBeNull()
    await client.syncNow()
    expect(client.getSyncStatus()).toBe('synced')
    expect(client.getSyncErrorDetail()).toBeNull()
  })

  it('Senden und Holen gehen am Zwischenspeicher des Browsers vorbei (cache no-store)', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => (url.endsWith('/push') ? pushOk() : pullOk()))
    vi.stubGlobal('fetch', fetchMock)
    const client = await clientWith('nostore', fakeDb())
    await client.syncNow()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const [, init] of fetchMock.mock.calls) expect(init?.cache).toBe('no-store')
  })

  it('Holen scheitert an der Verbindung: Schritt «pull», Anfrage, Meldung des Browsers; nach Erfolg wieder leer', async () => {
    let down = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/push')) return pushOk()
        if (down) throw new TypeError('Failed to fetch')
        return pullOk()
      }),
    )
    const client = await clientWith('detail1', fakeDb())
    const before = Date.now()

    await client.syncNow()

    // Status und übersetzter Text wie bisher
    expect(client.getSyncStatus()).toBe('error')
    expect(client.getSyncError()).toBe('Keine Verbindung zum Server. Später nochmals versuchen.')
    expect(client.getStats().failures).toBe(1)
    const d = client.getSyncErrorDetail()
    expect(d).toMatchObject({ step: 'pull', area: 'server', message: 'TypeError: Failed to fetch' })
    expect(d?.request).toMatch(/^GET \S*\/detail1\/sync\/pull$/)
    expect(d?.at).toBeGreaterThanOrEqual(before)
    // gleiche Angabe, solange sich nichts ändert (useSyncExternalStore)
    expect(client.getSyncErrorDetail()).toBe(d)

    down = false
    await client.syncNow()
    expect(client.getSyncStatus()).toBe('synced')
    expect(client.getSyncError()).toBeNull()
    expect(client.getSyncErrorDetail()).toBeNull()
  })

  it('Senden scheitert an der Verbindung: Schritt «push»', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    const client = await clientWith('detail2', fakeDb())
    await client.syncNow()
    const d = client.getSyncErrorDetail()
    expect(d).toMatchObject({ step: 'push', area: 'server', message: 'TypeError: Failed to fetch' })
    expect(d?.request).toMatch(/^POST \S*\/detail2\/sync\/push$/)
  })

  it('lokale Datenbank lässt sich nicht öffnen: Stelle «local», keine Anfrage an den Server', async () => {
    const fetchMock = vi.fn(async () => pullOk())
    vi.stubGlobal('fetch', fetchMock)
    const client = await clientWith('detail3', null, async () => {
      throw new TypeError('Failed to fetch')
    })
    await client.syncNow()
    expect(fetchMock).not.toHaveBeenCalled()
    // der Text für den Benutzer ist derselbe wie bei fehlender Verbindung, erst die Angabe zeigt den Unterschied
    expect(client.getSyncError()).toBe('Keine Verbindung zum Server. Später nochmals versuchen.')
    expect(client.getSyncErrorDetail()).toMatchObject({ step: 'push', area: 'local', request: null, message: 'TypeError: Failed to fetch' })
  })

  it('Fehler der lokalen Datenbank beim Holen: Schritt «pull», Stelle «local», ohne Werte aus den Zeilen', async () => {
    const fetchMock = vi.fn(async (url: string) => (url.endsWith('/push') ? pushOk() : pullOk()))
    vi.stubGlobal('fetch', fetchMock)
    const client = await clientWith('detail4', fakeDb('sync_state'))
    await client.syncNow()
    const d = client.getSyncErrorDetail()
    expect(d).toMatchObject({ step: 'pull', area: 'local', message: 'error: relation "sync_state" does not exist' })
    expect(JSON.stringify(d)).not.toContain('TEST 0001')
    // gescheitert vor der Anfrage: nur gesendet, nicht geholt
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('Antwort 502: Text für den Benutzer bleibt, die Angabe nennt den Antwortcode', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/push') ? pushOk() : new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html; charset=utf-8' } }))))
    const client = await clientWith('detail5', fakeDb())
    await client.syncNow()
    expect(client.getSyncError()).toBe('Server nicht erreichbar — Änderungen bleiben auf dem Gerät und werden später gesendet.')
    const d = client.getSyncErrorDetail()
    expect(d).toMatchObject({ step: 'pull', area: 'server' })
    expect(d?.message).toMatch(/^Antwort 502\b.*\(text\/html\)$/)
  })

  it('Antwort 200 ohne Quittung (z.B. Startseite statt Backend): als solche benannt', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })))
    const client = await clientWith('detail6', fakeDb())
    await client.syncNow()
    expect(client.getSyncErrorDetail()).toMatchObject({ step: 'push', area: 'server' })
    expect(client.getSyncErrorDetail()?.message).toContain('keine Quittung')
  })

  it('lange Meldungen werden gekürzt', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('x'.repeat(2000)))))
    const client = await clientWith('detail7', fakeDb())
    await client.syncNow()
    const message = client.getSyncErrorDetail()?.message ?? ''
    expect(message.length).toBe(300)
    expect(message.startsWith('Error: xxx')).toBe(true)
    expect(message.endsWith('…')).toBe(true)
  })

  it('Nur-Lesen-Gerät (423) und abgelehnte Zeilen: Angabe beim Senden, obwohl der Abgleich durchlief', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/push') ? new Response('{}', { status: 423 }) : pullOk())))
    const readonly = await clientWith('detail8', fakeDb())
    await readonly.syncNow()
    expect(readonly.getSyncStatus()).toBe('error')
    expect(readonly.getSyncErrorDetail()).toMatchObject({ step: 'push', area: 'server', message: 'Antwort 423: Gerät darf nur lesen' })

    const rejected = [{ table: 'animals', id: '00000000-0000-0000-0000-000000000001', reason: 'invalid', detail: 'Key (ear_tag)=(TEST 0001) already exists' }]
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/push') ? new Response(JSON.stringify({ accepted: {}, rejected }), { status: 200 }) : pullOk())))
    const refused = await clientWith('detail9', fakeDb())
    await refused.syncNow()
    expect(refused.getSyncStatus()).toBe('error')
    const d = refused.getSyncErrorDetail()
    expect(d).toMatchObject({ step: 'push', area: 'server', message: '1 abgelehnt: animals (invalid)' })
    expect(d?.message).not.toContain('TEST 0001')
  })
})

describe('technicalMessage', () => {
  it('nimmt Name und Text, auch von Fehlern, die keine Error-Objekte sind', async () => {
    const { technicalMessage } = await import('./sync')
    expect(technicalMessage(new TypeError('Failed to fetch'))).toBe('TypeError: Failed to fetch')
    expect(technicalMessage({ message: 'kaputt' })).toBe('Fehler: kaputt')
    expect(technicalMessage('nur Text')).toBe('nur Text')
    expect(technicalMessage(new Error('eins\n  zwei'))).toBe('Error: eins zwei')
    expect(technicalMessage(new Error('abcdefghij'), 8)).toBe('Error: …')
  })
})

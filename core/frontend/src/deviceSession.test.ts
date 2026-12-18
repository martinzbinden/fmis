import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Die lokale Datenbank wird beim Sperren nur gezählt: hier nicht öffnen
vi.mock('./db', () => ({ getSharedDbRaw: async () => Promise.reject(new Error('keine Datenbank im Test')) }))

const store = new Map<string, string>()

/** Unsigniertes JWT mit den Nutzdaten (nur die Form zählt) */
function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${b64({ alg: 'none' })}.${b64(payload)}.sig`
}
const PERSON = jwt({ sub: 'u1', exp: 4_000_000_000 })
const DEVICE_A = jwt({ sub: 'u1', dev: 'a1', exp: 4_000_000_000 })
const DEVICE_B = jwt({ sub: 'u1', dev: 'b2', exp: 4_000_000_000 })

beforeEach(() => {
  store.clear()
  vi.resetModules()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  })
})
afterEach(() => vi.unstubAllGlobals())

const H = 3600_000

describe('Fristen', () => {
  const base = { approved_at: new Date(0).toISOString(), idle_hours: 6, level: 'alles', readonly: false }

  it('schätzt das Ende: Ruhezeit nach der Bedienung, höchstens 16 Stunden nach dem Scan', async () => {
    const { estimateEnd } = await import('./deviceSession')
    expect(estimateEnd(2 * H, base)).toBe(8 * H)
    expect(estimateEnd(12 * H, base)).toBe(16 * H)
    expect(estimateEnd(12 * H, { ...base, idle_hours: 1 })).toBe(13 * H)
  })

  it('nur lesen gilt bis 7 Tage nach dem Scan', async () => {
    const { estimateEnd, hardLimit } = await import('./deviceSession')
    expect(hardLimit(0, 'alles', true)).toBe(7 * 24 * H)
    expect(hardLimit(0, 'lesen', false)).toBe(7 * 24 * H)
    expect(estimateEnd(100 * H, { ...base, readonly: true })).toBe(106 * H)
    expect(estimateEnd(165 * H, { ...base, readonly: true })).toBe(168 * H)
  })

  it('unbekannte Stufe heisst nur lesen, fehlende Ruhezeit nimmt 6 Stunden', async () => {
    const { isReadonlyLevel, estimateEnd } = await import('./deviceSession')
    expect(isReadonlyLevel('alles', false)).toBe(false)
    expect(isReadonlyLevel('alltag', false)).toBe(false)
    expect(isReadonlyLevel('irgendwas', false)).toBe(true)
    expect(isReadonlyLevel(null, false)).toBe(true)
    expect(estimateEnd(0, { ...base, idle_hours: 0 })).toBe(6 * H)
  })
})

describe('QR-Inhalt', () => {
  const origin = 'https://fmis.example.test'

  it('liest eigene Adresse, reinen Code, Kleinschreibung und Striche', async () => {
    const { codeFromScan, approvalUrl } = await import('./deviceSession')
    expect(codeFromScan(approvalUrl(origin, 'ABCD2345'), origin)).toBe('ABCD2345')
    expect(codeFromScan(`${origin}/freigabe/#abcd-2345`, origin)).toBe('ABCD2345')
    expect(codeFromScan('abcd-2345', origin)).toBe('ABCD2345')
    expect(codeFromScan('  ABCD 2345\n', origin)).toBe('ABCD2345')
  })

  it('weist fremde Herkunft, anderen Pfad und Unsinn ab', async () => {
    const { codeFromScan } = await import('./deviceSession')
    expect(codeFromScan('https://boese.example.test/freigabe#ABCD2345', origin)).toBeNull()
    expect(codeFromScan(`${origin}.boese.test/freigabe#ABCD2345`, origin)).toBeNull()
    expect(codeFromScan(`${origin}/anderes#ABCD2345`, origin)).toBeNull()
    expect(codeFromScan(`${origin}/freigabe#ABCD234`, origin)).toBeNull()
    expect(codeFromScan(`${origin}/freigabe#ABCD2O45`, origin)).toBeNull() // O gibt es im Code nicht
    expect(codeFromScan('WIFI:S:netz;T:WPA;P:geheim;;', origin)).toBeNull()
    expect(codeFromScan('', origin)).toBeNull()
  })

  it('formatiert den Code zum Vergleichen', async () => {
    const { formatCode } = await import('./deviceSession')
    expect(formatCode('ABCD2345')).toBe('ABCD-2345')
  })
})

describe('Gerätetoken', () => {
  it('erkennt den Claim dev', async () => {
    const { isDeviceToken } = await import('./auth')
    expect(isDeviceToken(DEVICE_A)).toBe(true)
    expect(isDeviceToken(PERSON)).toBe(false)
    expect(isDeviceToken(jwt({ sub: 'u1', dev: 5 }))).toBe(false)
    expect(isDeviceToken(null)).toBe(false)
    expect(isDeviceToken('kaputt')).toBe(false)
  })
})

describe('401 auf einem Gerät', () => {
  it('sperrt, wenn die Anfrage mit dem jetzigen Gerätetoken lief', async () => {
    const { handleDeviceUnauthorized, isDeviceLocked } = await import('./deviceSession')
    store.set('fmis_token', DEVICE_A)
    expect(handleDeviceUnauthorized(DEVICE_A)).toBe(true)
    expect(isDeviceLocked()).toBe(true)
    // abgemeldet, aber nichts gelöscht ausser der Anmeldung
    expect(store.has('fmis_token')).toBe(false)
  })

  it('späte 401 zu einem ALTEN Token sperrt eine frische Freigabe nicht', async () => {
    const { handleDeviceUnauthorized, isDeviceLocked } = await import('./deviceSession')
    store.set('fmis_token', DEVICE_B)
    expect(handleDeviceUnauthorized(DEVICE_A)).toBe(true)
    expect(isDeviceLocked()).toBe(false)
    expect(store.get('fmis_token')).toBe(DEVICE_B)
  })

  it('nach dem Sperren melden Anfragen ohne Token nicht ab', async () => {
    const { handleDeviceUnauthorized } = await import('./deviceSession')
    store.set('fmis_token', DEVICE_A)
    handleDeviceUnauthorized(DEVICE_A)
    expect(handleDeviceUnauthorized(null)).toBe(true)
  })

  it('ein persönliches Gerät läuft wie bisher (false: abmelden)', async () => {
    const { handleDeviceUnauthorized } = await import('./deviceSession')
    store.set('fmis_token', PERSON)
    expect(handleDeviceUnauthorized(PERSON)).toBe(false)
    expect(handleDeviceUnauthorized(null)).toBe(false)
  })

  it('lässt Entwürfe stehen (kein forgetDrafts)', async () => {
    const { lockDevice } = await import('./deviceSession')
    store.set('fmis_token', DEVICE_A)
    store.set('fmis_draft:u1:x', '{"a":1}')
    lockDevice()
    expect(store.get('fmis_draft:u1:x')).toBe('{"a":1}')
  })
})

describe('Ablauf lokal', () => {
  it('sperrt nach dem geschätzten Ende, auch ohne Netz', async () => {
    const { checkExpiry, saveDeviceState, isDeviceLocked } = await import('./deviceSession')
    store.set('fmis_token', DEVICE_A)
    saveDeviceState({ id: 'a1', name: 'Tablet', level: 'alles', readonly: false, idle_hours: 6, approved_at: new Date(0).toISOString(), active_until: new Date(6 * H).toISOString() })
    expect(checkExpiry(5 * H)).toBe(false)
    expect(checkExpiry(6 * H + 1)).toBe(true)
    expect(isDeviceLocked()).toBe(true)
  })
})

describe('Gerät vor der Freigabe (Kandidat)', () => {
  it('leitet den Vorgabenamen aus dem User-Agent ab', async () => {
    const { defaultDeviceName } = await import('./deviceSession')
    expect(defaultDeviceName('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148')).toBe('Tablet')
    expect(defaultDeviceName('Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 Chrome/120.0 Safari/537.36')).toBe('Tablet')
    expect(defaultDeviceName('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36')).toBe('Handy')
    expect(defaultDeviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148')).toBe('Handy')
    expect(defaultDeviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36')).toBe('PC')
    expect(defaultDeviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15')).toBe('PC')
    // iPadOS meldet sich als Mac, hat aber einen Berührungsschirm
    expect(defaultDeviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 5)).toBe('Tablet')
    expect(defaultDeviceName('')).toBe('PC')
  })

  it('legt den Kandidaten einmal an und behält die Kennung beim Umbenennen', async () => {
    const { ensureDeviceCandidate, renameDeviceCandidate, getDeviceCandidate, getSharedDevice } = await import('./deviceSession')
    const first = ensureDeviceCandidate()
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(ensureDeviceCandidate().id).toBe(first.id)
    renameDeviceCandidate('  Stall   Tablet ')
    expect(getDeviceCandidate()).toEqual({ id: first.id, name: 'Stall Tablet' })
    // ein Kandidat ist noch kein gemeinsames Gerät
    expect(getSharedDevice()).toBeNull()
  })

  it('übernimmt den Kandidaten mit derselben Kennung als gemeinsames Gerät', async () => {
    const { ensureDeviceCandidate, renameDeviceCandidate, adoptDeviceCandidate, getDeviceCandidate, getSharedDevice } = await import('./deviceSession')
    const c = ensureDeviceCandidate()
    renameDeviceCandidate('Gerät A')
    store.set('fmis_personal_known', '1')
    const shared = adoptDeviceCandidate(c)
    expect(shared).toEqual({ id: c.id, name: 'Gerät A' })
    expect(getSharedDevice()).toEqual({ id: c.id, name: 'Gerät A' })
    expect(getDeviceCandidate()).toBeNull()
    expect(store.has('fmis_device_candidate')).toBe(false)
    // ein gemeinsames Gerät springt nicht mehr von selbst ins Portal
    expect(store.has('fmis_personal_known')).toBe(false)
  })

  it('übernimmt die Kennung, die an den Server ging, auch ohne gespeicherten Kandidaten', async () => {
    const { adoptDeviceCandidate, getSharedDevice } = await import('./deviceSession')
    adoptDeviceCandidate({ id: 'kennung-1', name: 'PC' })
    expect(getSharedDevice()).toEqual({ id: 'kennung-1', name: 'PC' })
  })
})

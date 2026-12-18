import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('cachedMe', () => {
  it('liefert die zuletzt gespeicherten Rechte', async () => {
    const { cachedMe } = await import('./auth')
    store.set('fmis_me', JSON.stringify({ email: 'a@b.ch', role: 'Admin', permissions: ['betrieb:tracking:write'] }))
    expect(cachedMe()).toEqual({ email: 'a@b.ch', role: 'Admin', permissions: ['betrieb:tracking:write'] })
  })

  it('ignoriert fehlenden oder beschädigten Speicher', async () => {
    const { cachedMe } = await import('./auth')
    expect(cachedMe()).toBeNull()
    store.set('fmis_me', '{kaputt')
    expect(cachedMe()).toBeNull()
    store.set('fmis_me', JSON.stringify({ email: 'a@b.ch', permissions: 'alle' }))
    expect(cachedMe()).toBeNull()
  })

  it('Abmelden entfernt die Rechte', async () => {
    const { cachedMe, logout } = await import('./auth')
    store.set('fmis_me', JSON.stringify({ email: 'a@b.ch', role: null, permissions: [] }))
    logout()
    expect(cachedMe()).toBeNull()
  })
})

describe('Portal-Prüfung', () => {
  it('ist nach 6 Stunden fällig, nach einem Fehlversuch erst nach 30 Minuten wieder', async () => {
    const { ssoRecheckDue, SSO_RECHECK_MS, SSO_RETRY_MS } = await import('./auth')
    const now = 100 * 3600_000
    expect(ssoRecheckDue(null, null, now)).toBe(true)
    expect(ssoRecheckDue(now - SSO_RECHECK_MS + 1, null, now)).toBe(false)
    expect(ssoRecheckDue(now - SSO_RECHECK_MS, null, now)).toBe(true)
    expect(ssoRecheckDue(now - SSO_RECHECK_MS - 1, now - SSO_RETRY_MS + 1, now)).toBe(false)
    expect(ssoRecheckDue(now - SSO_RECHECK_MS - 1, now - SSO_RETRY_MS, now)).toBe(true)
  })

  it('liest die Nutzer-ID aus einem Token', async () => {
    const { jwtSub } = await import('./auth')
    const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
    expect(jwtSub(`x.${b64({ sub: 'u-1' })}.y`)).toBe('u-1')
    expect(jwtSub('kaputt')).toBeNull()
    expect(jwtSub(null)).toBeNull()
  })
})

describe('sessionRenewal', () => {
  const DAY = 86_400_000
  const now = Date.UTC(2026, 11, 5, 12, 0, 0)
  const b64url = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const jwt = (payload: Record<string, unknown>) =>
    `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify(payload))}.signatur`
  const sec = (ms: number) => Math.floor(ms / 1000)

  it('mit renew_at: fällig ab renew_at, Tage bis exp', async () => {
    const { sessionRenewal } = await import('./auth')
    const token = jwt({ sub: 'u1', exp: sec(now + 55 * DAY + 3600_000), renew_at: sec(now + 1000) })
    expect(sessionRenewal(token, now)).toEqual({ due: false, daysLeft: 55 })
    expect(sessionRenewal(token, now + 1000)).toEqual({ due: true, daysLeft: 55 })
  })

  it('mit renew_at: frisches Token ist nicht fällig, auch wenn wenig Zeit bleibt', async () => {
    const { sessionRenewal } = await import('./auth')
    const token = jwt({ sub: 'u1', exp: sec(now + 10 * DAY), renew_at: sec(now + 5 * DAY) })
    expect(sessionRenewal(token, now)).toEqual({ due: false, daysLeft: 10 })
  })

  it('ohne renew_at: fällig ab 55 Tagen vor exp', async () => {
    const { sessionRenewal } = await import('./auth')
    const token = jwt({ sub: 'u1', exp: sec(now + 55 * DAY) })
    expect(sessionRenewal(token, now - 1000)).toEqual({ due: false, daysLeft: 55 })
    expect(sessionRenewal(token, now)).toEqual({ due: true, daysLeft: 55 })
    expect(sessionRenewal(token, now + 54.5 * DAY)).toEqual({ due: true, daysLeft: 0 })
  })

  it('abgelaufen: fällig, 0 Tage, nie negativ', async () => {
    const { sessionRenewal } = await import('./auth')
    const token = jwt({ sub: 'u1', exp: sec(now - 3 * DAY) })
    expect(sessionRenewal(token, now)).toEqual({ due: true, daysLeft: 0 })
  })

  it('ohne exp oder kaputtes Token: nie fällig', async () => {
    const { sessionRenewal } = await import('./auth')
    expect(sessionRenewal(null, now)).toEqual({ due: false, daysLeft: null })
    expect(sessionRenewal('kaputt', now)).toEqual({ due: false, daysLeft: null })
    expect(sessionRenewal('a.%%%.c', now)).toEqual({ due: false, daysLeft: null })
    expect(sessionRenewal(jwt({ sub: 'u1', renew_at: sec(now - DAY) }), now)).toEqual({ due: false, daysLeft: null })
    expect(sessionRenewal(jwt({ sub: 'u1', exp: 'morgen' }), now)).toEqual({ due: false, daysLeft: null })
  })
})

describe('portalFresh', () => {
  const now = Date.UTC(2026, 11, 5, 12, 0, 0)
  const s = now / 1000
  const b64url = (v: string) => btoa(v).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const jwt = (payload: Record<string, unknown>) => `${b64url('{"alg":"HS256"}')}.${b64url(JSON.stringify(payload))}.x`
  const portal = { sso: true, ssoMaxAgeHours: 24 }

  it('ohne Portal oder mit Frist 0 immer frisch', async () => {
    const { portalFresh } = await import('./auth')
    expect(portalFresh(null, { sso: false, ssoMaxAgeHours: 24 }, now)).toBe(true)
    expect(portalFresh(jwt({ sub: 'u1' }), { sso: true, ssoMaxAgeHours: 0 }, now)).toBe(true)
    expect(portalFresh(jwt({ sub: 'u1', sso_at: s - 999 * 3600 }), { sso: true, ssoMaxAgeHours: 0 }, now)).toBe(true)
  })

  it('innerhalb der Frist, genau an der Grenze, danach', async () => {
    const { portalFresh } = await import('./auth')
    expect(portalFresh(jwt({ sub: 'u1', sso_at: s }), portal, now)).toBe(true)
    expect(portalFresh(jwt({ sub: 'u1', sso_at: s - 3600 }), portal, now)).toBe(true)
    expect(portalFresh(jwt({ sub: 'u1', sso_at: s - 24 * 3600 }), portal, now)).toBe(true)
    expect(portalFresh(jwt({ sub: 'u1', sso_at: s - 24 * 3600 - 1 }), portal, now)).toBe(false)
  })

  it('ohne sso_at (Mail-Link) oder kaputtes Token mit Portal nicht frisch', async () => {
    const { portalFresh } = await import('./auth')
    expect(portalFresh(jwt({ sub: 'u1' }), portal, now)).toBe(false)
    expect(portalFresh(jwt({ sub: 'u1', sso_at: 'gestern' }), portal, now)).toBe(false)
    expect(portalFresh(null, portal, now)).toBe(false)
    expect(portalFresh('kaputt', portal, now)).toBe(false)
  })

  it('sso_at in der Zukunft zählt nicht', async () => {
    const { portalFresh } = await import('./auth')
    expect(portalFresh(jwt({ sub: 'u1', sso_at: s + 60 }), portal, now)).toBe(false)
  })
})

describe('Gerätetoken (QR-Freigabe)', () => {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const device = `${b64({ alg: 'none' })}.${b64({ sub: 'u1', dev: 'a1', exp: 4_000_000_000, renew_at: 1 })}.x`

  it('sessionRenewal mahnt bei einem Gerätetoken nie', async () => {
    const { sessionRenewal } = await import('./auth')
    expect(sessionRenewal(device, 2_000_000_000_000)).toEqual({ due: false, daysLeft: null })
  })

  it('recheckSso tauscht ein Gerätetoken nicht gegen ein Portal-Token', async () => {
    const { recheckSso } = await import('./auth')
    store.set('fmis_token', device)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await recheckSso(Date.now())).toBe('skipped')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(store.get('fmis_token')).toBe(device)
  })

  it('renewSession tut bei einem Gerätetoken nichts', async () => {
    const { renewSession } = await import('./auth')
    store.set('fmis_token', device)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await renewSession()).toBe('failed')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Sprung ins Portal', () => {
  const base = { sso: true, deviceLogin: true, known: false, path: '/', tried: false }

  it('springt nur, wo schon jemand persönlich angemeldet war', async () => {
    const { shouldJumpToPortal } = await import('./auth')
    expect(shouldJumpToPortal(base)).toBe(false)
    expect(shouldJumpToPortal({ ...base, known: true })).toBe(true)
  })

  it('springt für /freigabe und ohne Gerätefreigabe immer', async () => {
    const { shouldJumpToPortal } = await import('./auth')
    expect(shouldJumpToPortal({ ...base, path: '/freigabe' })).toBe(true)
    expect(shouldJumpToPortal({ ...base, deviceLogin: false })).toBe(true)
  })

  it('nie ohne Portal und nie ein zweites Mal', async () => {
    const { shouldJumpToPortal } = await import('./auth')
    expect(shouldJumpToPortal({ ...base, sso: false, known: true })).toBe(false)
    expect(shouldJumpToPortal({ ...base, known: true, tried: true })).toBe(false)
    expect(shouldJumpToPortal({ ...base, path: '/freigabe', tried: true })).toBe(false)
  })

  it('merkt sich persönliche Anmeldungen, Gerätetoken nicht, Abmelden lässt die Merke stehen', async () => {
    const { markPersonalKnown, isPersonalKnown, logout } = await import('./auth')
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
    markPersonalKnown(`${b64({ alg: 'none' })}.${b64({ sub: 'u1', dev: 'd1' })}.sig`)
    expect(isPersonalKnown()).toBe(false)
    markPersonalKnown(null)
    expect(isPersonalKnown()).toBe(false)
    const person = `${b64({ alg: 'none' })}.${b64({ sub: 'u1' })}.sig`
    store.set('fmis_token', person)
    markPersonalKnown()
    expect(isPersonalKnown()).toBe(true)
    logout()
    expect(isPersonalKnown()).toBe(true)
  })
})

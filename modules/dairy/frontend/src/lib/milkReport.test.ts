import { afterEach, describe, expect, it, vi } from 'vitest'
import { alreadyMilked, parseReportPath, readMemory, rememberReport, sendReport } from './milkReport'
import { checkInput, emptyInput, type TankValues } from './milkTank'

const TOKEN = 'erfundenes_Token-0123456789'

describe('parseReportPath', () => {
  it('erkennt nur die Meldeseite', () => {
    expect(parseReportPath(`/milchmeldung/dairy_schafe/${TOKEN}`)).toEqual({ moduleKey: 'dairy_schafe', token: TOKEN })
    expect(parseReportPath(`/milchmeldung/dairy/${TOKEN}/`)).toEqual({ moduleKey: 'dairy', token: TOKEN })
    for (const p of ['/', '/dairy/milch', '/milchmeldungen', `/x/milchmeldung/dairy/${TOKEN}`]) expect(parseReportPath(p), p).toBeNull()
  })
  it('unvollständig oder fremd: Seite ohne Link', () => {
    for (const p of ['/milchmeldung', '/milchmeldung/dairy', `/milchmeldung/tiere/${TOKEN}`, '/milchmeldung/dairy/kurz', `/milchmeldung/dairy/${TOKEN}%2F..`]) expect(parseReportPath(p), p).toEqual({ moduleKey: '', token: '' })
  })
})

describe('im Browser gemerkt', () => {
  it('Name und eigener Tag, nach zwei Tagen vergessen', () => {
    const m = new Map<string, string>()
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
    expect(readMemory('dairy', store)).toEqual({ name: '', milked: [] })
    rememberReport('dairy', { kind: 'gemolken', date: '2026-06-10', name: 'Test Eins' }, '2026-06-10', store)
    expect(readMemory('dairy', store).name).toBe('Test Eins')
    expect(alreadyMilked('dairy', '2026-06-10', ' test eins', store)).toBe(true)
    expect(alreadyMilked('dairy', '2026-06-10', 'Test Zwei', store)).toBe(false)
    expect(alreadyMilked('dairy_schafe', '2026-06-10', 'Test Eins', store)).toBe(false)
    rememberReport('dairy', { kind: 'bezug', date: '2026-06-13', name: 'Test Zwei' }, '2026-06-13', store)
    expect(readMemory('dairy', store)).toEqual({ name: 'Test Zwei', milked: [] })
    m.set('fmis_milchmeldung_dairy', 'kaputt')
    expect(readMemory('dairy', store)).toEqual({ name: '', milked: [] })
  })
})

describe('sendReport', () => {
  afterEach(() => vi.unstubAllGlobals())
  const values = (checkInput({ ...emptyInput('gemolken', 'Test Eins'), total: '10', tank: '9' }) as { values: TankValues }).values
  const send = () => sendReport({ moduleKey: 'dairy', token: TOKEN }, 'id-1', '2026-06-10', values)
  it('ohne Anmeldung, nur die nötigen Felder', async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'))
    vi.stubGlobal('fetch', f)
    await send()
    const [url, init] = f.mock.calls[0]
    expect(url).toMatch(new RegExp(`/dairy/sync/milch/public/${TOKEN}$`))
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body as string)).toEqual({ id: 'id-1', date: '2026-06-10', kind: 'gemolken', total_kg: 10, tank_kg: 9, withdrawn_kg: null, purpose: null, name: 'Test Eins', notes: null })
  })
  it('Fehler verständlich', async () => {
    for (const [status, body, text] of [
      [404, '{"detail":"Not Found"}', 'gilt nicht'],
      [422, '{"detail":"Zweck wählen"}', 'Zweck wählen'],
      [500, 'Internal Server Error', 'Nicht gespeichert'],
    ] as const) {
      vi.stubGlobal('fetch', async () => new Response(body, { status }))
      await expect(send()).rejects.toThrow(text)
    }
    vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('Failed to fetch')))
    await expect(send()).rejects.toThrow('Keine Verbindung')
  })
})

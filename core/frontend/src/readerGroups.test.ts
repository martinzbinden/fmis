import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./auth', () => ({ API_URL: 'http://api.test', getToken: () => 'tok' }))

import { feedReads, feedSummary, loadGroupReads, loadReaderGroups, loadRecentReads, ReaderApiError, retryBusy, toTagRead, type ReadOutcome } from './readerGroups'

afterEach(() => vi.unstubAllGlobals())

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const stubFetch = (...answers: Response[]) => {
  const f = vi.fn(async (_url: string, _init?: RequestInit) => answers.shift()!)
  vi.stubGlobal('fetch', f)
  return f
}
const reads = (...nr: string[]) => nr.map((n) => toTagRead({ tag: `CH0000${n}`, ear_tag: `CH${n}` }))

describe('Aufrufe', () => {
  it('neuste, Gruppen und Inhalt gehen an den Kern mit dem Modul der Seite', async () => {
    const f = stubFetch(answer({ group: null, tags: [] }), answer({ groups: [{ group_id: '3', name: 'Abend', count: 2 }] }), answer({ groups: [], missing: ['3'] }))
    expect(await loadRecentReads('dairy_schafe')).toEqual({ group: null, tags: [] })
    expect((await loadReaderGroups('dairy_schafe'))[0].name).toBe('Abend')
    expect((await loadGroupReads('dairy_schafe', ['3'])).missing).toEqual(['3'])
    expect(f.mock.calls.map((c) => c[0])).toEqual(['recent', 'groups', 'groups/tags'].map((p) => `http://api.test/core/reader/${p}?module=dairy_schafe`))
    expect(f.mock.calls[2][1]).toMatchObject({ method: 'POST', body: '{"group_ids":["3"]}' })
  })
  it('Fehlertext des Servers mit Status', async () => {
    stubFetch(answer({ detail: 'Lesegerät ist belegt' }, 409))
    await expect(loadReaderGroups('tiere')).rejects.toMatchObject({ message: 'Lesegerät ist belegt', status: 409 })
  })
})

describe('retryBusy', () => {
  it('wartet, bis der Server das Gerät nach dem Live-Lesen freigibt', async () => {
    const f = stubFetch(answer({}, 409), answer({}, 409), answer({ groups: [] }))
    expect(await retryBusy(() => loadReaderGroups('tiere'), 5, 0)).toEqual([])
    expect(f).toHaveBeenCalledTimes(3)
  })
  it('ohne laufenden Leser oder bei anderem Fehler nur ein Versuch', async () => {
    const busy = vi.fn(async () => Promise.reject(new ReaderApiError('belegt', 409)))
    await expect(retryBusy(busy, 0, 0)).rejects.toThrow('belegt')
    expect(busy).toHaveBeenCalledTimes(1)
    const gone = vi.fn(async () => Promise.reject(new ReaderApiError('weg', 502)))
    await expect(retryBusy(gone, 5, 0)).rejects.toThrow('weg')
    expect(gone).toHaveBeenCalledTimes(1)
  })
})

describe('feedReads', () => {
  it('gibt alle sofort nacheinander in Gerätereihenfolge ab, Schon-Vorhandenes und Abgewiesenes getrennt', () => {
    const list = ['CH99990002']
    const give = vi.fn((r: { earTag: string }): ReadOutcome => {
      if (list.includes(r.earTag)) return { kind: 'duplicate', text: 'schon gewählt' }
      if (r.earTag === 'CH99990009') return { kind: 'rejected', text: '9999.0009: nicht in der Auswahl' }
      list.push(r.earTag)
      return { kind: 'taken', text: '' }
    })
    const r = feedReads(reads('99990003', '99990002', '99990001', '99990009'), give)
    expect(list).toEqual(['CH99990002', 'CH99990003', 'CH99990001'])
    expect(r).toEqual({ taken: 2, duplicates: ['schon gewählt'], rejected: ['9999.0009: nicht in der Auswahl'] })
    expect(feedSummary(r)).toEqual({ text: '2 Tiere geholt, 1 schon da, 1 nicht übernommen (9999.0009: nicht in der Auswahl)', tone: 'warn' })
  })
  it('dieselbe Marke zählt im selben Abruf nur einmal', () => {
    const give = vi.fn((): ReadOutcome => ({ kind: 'taken', text: '' }))
    expect(feedReads(reads('99990001', '99990002', '99990001'), give).taken).toBe(2)
    expect(give).toHaveBeenCalledTimes(2)
  })
  it('Zusammenfassung: Einzahl, fehlende Gruppen', () => {
    expect(feedSummary({ taken: 1, duplicates: [], rejected: [] })).toEqual({ text: '1 Tier geholt', tone: 'ok' })
    expect(feedSummary({ taken: 0, duplicates: [], rejected: [] }, 1).text).toBe('0 Tiere geholt, 1 Gruppe liegt nicht mehr auf dem Gerät')
  })
})

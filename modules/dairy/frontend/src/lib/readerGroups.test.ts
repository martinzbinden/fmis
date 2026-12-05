import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@fmis/core/auth', () => ({ API_URL: 'http://api.test', getToken: () => 'tok' }))

import {
  defaultSelection,
  fetchDeviceGroups,
  groupResultLine,
  loadDeviceGroups,
  newestFirst,
  readsLabel,
  resultSummary,
  selectAll,
  selectedIds,
  selectedReadCount,
  type DeviceGroup,
} from './readerGroups'

// Gerätereihenfolge: die letzte ist die neueste
const groups: DeviceGroup[] = [
  { group_id: '3', name: 'Abend', count: 11 },
  { group_id: '4', name: 'Leer', count: 0 },
  { group_id: '5', name: 'Morgen', count: 12 },
]

describe('Auswahl', () => {
  it('neueste zuoberst', () => {
    expect(newestFirst(groups).map((g) => g.group_id)).toEqual(['5', '4', '3'])
    expect(groups[0].group_id).toBe('3') // nicht verändert
  })
  it('die neueste ist vorgewählt', () => {
    expect([...defaultSelection(groups)]).toEqual(['5'])
  })
  it('eine leere neueste wird übersprungen', () => {
    expect([...defaultSelection([...groups, { group_id: '6', name: 'neu', count: 0 }])]).toEqual(['5'])
    expect(defaultSelection([{ group_id: '1', name: null, count: 0 }]).size).toBe(0)
  })
  it('Alle ohne leere, höchstens 20', () => {
    expect([...selectAll(groups)].sort()).toEqual(['3', '5'])
    const many = Array.from({ length: 25 }, (_, i) => ({ group_id: String(i + 1), name: null, count: 1 }))
    const all = selectAll(many)
    expect(all.size).toBe(20)
    expect(all.has('25')).toBe(true) // die neuesten
    expect(all.has('1')).toBe(false)
  })
  it('Anzahl Lesungen und Kennungen in Gerätereihenfolge', () => {
    const sel = new Set(['5', '3'])
    expect(selectedReadCount(groups, sel)).toBe(23)
    expect(selectedIds(groups, sel)).toEqual(['3', '5'])
  })
})

describe('Texte', () => {
  it('Lesungen', () => {
    expect(readsLabel(1)).toBe('1 Lesung')
    expect(readsLabel(12)).toBe('12 Lesungen')
    expect(readsLabel(null)).toBe('? Lesungen')
  })
  it('Ergebnis je Gruppe und Summe', () => {
    expect(groupResultLine({ group_id: '5', name: 'Morgen', found: 12, added: 12, already_there: 0 })).toBe('Morgen: 12 neu, 0 schon da')
    expect(groupResultLine({ group_id: '7', name: null, found: 1, added: 0, already_there: 1 })).toBe('Gruppe 7: 0 neu, 1 schon da')
    expect(resultSummary({ groups: [], added: 22, already_there: 1, banks_opened: 2, missing: [] })).toBe('Zusammen 22 neu, 1 schon da, 2 neue Bänke.')
    expect(resultSummary({ groups: [], added: 0, already_there: 3, banks_opened: 0, missing: ['9'] })).toBe('Zusammen 0 neu, 3 schon da. 1 Lesung gibt es am Gerät nicht mehr.')
  })
})

describe('API', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('Gruppen laden', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ groups }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await loadDeviceGroups('dairy_schafe')).toEqual(groups)
    expect(fetchMock).toHaveBeenCalledWith('http://api.test/dairy_schafe/reader/session/groups', expect.objectContaining({ method: 'GET' }))
  })
  it('Holen schickt Datum, Plätze und Kennungen', async () => {
    const result = { groups: [], added: 0, already_there: 0, banks_opened: 0, missing: [] }
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(result), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await fetchDeviceGroups('dairy', { session_date: '2026-12-05', capacity: 12, group_ids: ['3', '5'] })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('http://api.test/dairy/reader/session/fetch-groups')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ session_date: '2026-12-05', capacity: 12, group_ids: ['3', '5'] })
  })
  it('Fehlertext des Servers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'Lesegerät wird bereits von einer anderen Sitzung verwendet' }), { status: 409 })))
    await expect(loadDeviceGroups('dairy')).rejects.toThrow('Lesegerät wird bereits von einer anderen Sitzung verwendet')
  })
})

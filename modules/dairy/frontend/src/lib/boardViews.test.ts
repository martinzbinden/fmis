import { describe, expect, it, vi } from 'vitest'

vi.mock('../db/write', () => ({ upsertRow: vi.fn(), softDeleteRow: vi.fn() }))

const { applyView, captureView, parseSettings, viewSignature, viewSync, visibleViews } = await import('./boardViews')
type BoardView = import('./boardViews').BoardView

function memStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }
}

const view = (id: string, owner: string, shared: boolean, settings = {}): BoardView => ({ id, name: id, owner, shared, settings, updated_at: '2026-01-01T00:00:00Z', deleted: false })

describe('captureView / applyView', () => {
  it('nimmt nur die Schlüssel des Dashboards dieses Moduls', () => {
    const s = memStore({ m_board_kinds: 'gruppen', m_board_sort: 'nr', m_other: 'x', n_board_kinds: 'merklisten' })
    expect(captureView('m', s)).toEqual({ board_kinds: 'gruppen', board_sort: 'nr' })
  })
  it('schreibt die Ansicht und entfernt, was sie nicht enthält', () => {
    const s = memStore({ m_board_kinds: 'gruppen', m_board_presets: '[]', m_other: 'x' })
    applyView('m', { board_sort: 'zz' }, s)
    expect(Object.fromEntries(s.m)).toEqual({ m_board_sort: 'zz', m_other: 'x' })
  })
})

describe('parseSettings', () => {
  it('lässt Unbekanntes und Kaputtes weg', () => {
    expect(parseSettings('{"board_kinds":"gruppen","fremd":"x","board_sort":3}')).toEqual({ board_kinds: 'gruppen' })
    expect(parseSettings('kaputt')).toEqual({})
  })
})

describe('visibleViews', () => {
  it('eigene (auch freigegebene) und freigegebene der anderen, private der anderen nicht', () => {
    const all = [view('a', 'ich@hof.test', false), view('b', 'Ich@hof.test', true), view('c', 'du@hof.test', true), view('d', 'du@hof.test', false), { ...view('e', 'ich@hof.test', true), deleted: true }]
    const { mine, others } = visibleViews(all, 'ich@hof.test')
    expect(mine.map((v) => v.id)).toEqual(['a', 'b'])
    expect(others.map((v) => v.id)).toEqual(['c'])
  })
})

describe('viewSync', () => {
  const A = { board_kinds: 'gruppen' }
  const B = { board_kinds: 'merklisten' }
  const C = { board_kinds: 'beides' }
  const cur = { id: 'v', sig: viewSignature(A) }
  it('ohne gemerkte Ansicht nichts', () => expect(viewSync(null, view('v', 'x', false, A), viewSignature(A))).toBe('none'))
  it('gelöscht', () => expect(viewSync(cur, { ...view('v', 'x', false, A), deleted: true }, viewSignature(A))).toBe('gone'))
  it('nicht mehr freigegeben', () => expect(viewSync(cur, view('v', 'x', false, A), viewSignature(A), false)).toBe('gone'))
  it('noch nicht geladen (gleich nach dem Speichern): warten', () => expect(viewSync(cur, undefined, viewSignature(B))).toBe('none'))
  it('gleich', () => expect(viewSync(cur, view('v', 'x', false, A), viewSignature(A))).toBe('same'))
  it('hier geändert', () => expect(viewSync(cur, view('v', 'x', false, A), viewSignature(B))).toBe('changed'))
  it('anderswo gespeichert, hier unverändert → übernehmen', () => expect(viewSync(cur, view('v', 'x', false, B), viewSignature(A))).toBe('adopt'))
  it('beides geändert', () => expect(viewSync(cur, view('v', 'x', false, B), viewSignature(C))).toBe('conflict'))
})

describe('Kartenfelder «Nach Tier» in Ansichten', () => {
  it('Modus und Profile gehören zur Ansicht', () => {
    const s = memStore({ m_board_card_mode: 'tier', m_board_card_profiles: '{"lamm":{"plus":["zw"],"minus":[]}}' })
    expect(captureView('m', s)).toEqual({ board_card_mode: 'tier', board_card_profiles: '{"lamm":{"plus":["zw"],"minus":[]}}' })
  })
  it('ältere Ansicht ohne die neuen Schlüssel: mit Feldauswahl gilt wie bisher «eigene»', async () => {
    const { loadCardMode, loadProfileOverrides, answerModeHint, needsModeHint } = await import('./cardProfiles')
    const s = memStore({ m_board_card_mode: 'tier', m_board_card_profiles: '{"lamm":{"plus":["zw"],"minus":[]}}' })
    answerModeHint('m', 'tier', s)
    applyView('m', { board_card_fields: '["milk","scc"]' }, s)
    expect(loadCardMode('m', s)).toBe('eigene')
    expect(loadProfileOverrides('m', s)).toEqual({})
    // der Vorschlag kommt nicht wieder (gehört dem Gerät, nicht der Ansicht)
    expect(needsModeHint('m', s)).toBe(false)
  })
  it('Kurzfassung: ältere Ansichten laden je nach Inhalt, neue bringen den Modus mit', async () => {
    const { loadCardMode, saveCardMode } = await import('./cardProfiles')
    const s = memStore()
    applyView('m', { board_card_mode: 'tier' }, s)
    expect(loadCardMode('m', s)).toBe('tier')
    applyView('m', { board_card_profiles: '{"galt":{"plus":["zw"],"minus":[]}}' }, s)
    expect(loadCardMode('m', s)).toBe('tier')
    applyView('m', { board_card_mode: 'eigene', board_card_fields: '["milk"]' }, s)
    expect(loadCardMode('m', s)).toBe('eigene')
    applyView('m', { board_kinds: 'gruppen' }, s)
    expect(loadCardMode('m', s)).toBe('kurz')
    // die Vorgabe allein ändert die Ansicht nicht (keine «ungespeicherte Änderung»)
    expect(captureView('m', s)).toEqual({ board_kinds: 'gruppen' })
    saveCardMode('m', 'kurz', s)
    expect(parseSettings(JSON.stringify(captureView('m', s)))).toEqual({ board_kinds: 'gruppen', board_card_mode: 'kurz' })
  })
  it('«Milch gegen Futter» gehört nicht mehr zur Ansicht: ältere Ansichten laden ohne ihn, das Gerät behält seinen Schlüssel', () => {
    const settings = parseSettings(JSON.stringify({ board_kinds: 'gruppen', milk_feed_settings: '{"milkPrice":3}' }))
    expect(settings).toEqual({ board_kinds: 'gruppen' })
    const s = memStore({ m_milk_feed_settings: '{"milkPrice":2}' })
    expect(captureView('m', s)).toEqual({})
    applyView('m', settings, s)
    expect(s.m.get('m_milk_feed_settings')).toBe('{"milkPrice":2}')
    expect(viewSignature(settings)).toBe(viewSignature({ board_kinds: 'gruppen' }))
  })
  it('Rechenwerte (Fleischwert, Milch der Lämmer, Zucht-Mehrwert) gehören nicht mehr zur Ansicht: das Gerät behält seine Schlüssel', () => {
    const settings = parseSettings(JSON.stringify({ board_kinds: 'gruppen', meat_settings: '{"lambKgOld":19}', lamb_milk: '{"factor":4}', lamb_value: '{"lactations":5}' }))
    expect(settings).toEqual({ board_kinds: 'gruppen' })
    const s = memStore({ m_meat_settings: '{"lambKgOld":18}', m_lamb_milk: '{"factor":6}', m_lamb_value: '{}' })
    expect(captureView('m', s)).toEqual({})
    applyView('m', settings, s)
    expect(Object.fromEntries(s.m)).toEqual({ m_board_kinds: 'gruppen', m_meat_settings: '{"lambKgOld":18}', m_lamb_milk: '{"factor":6}', m_lamb_value: '{}' })
    expect(viewSignature({ board_kinds: 'gruppen', lamb_value: '{}' } as never)).toBe(viewSignature({ board_kinds: 'gruppen' }))
  })
  it('Signatur älterer Ansichten bleibt gleich, solange die neuen Schlüssel fehlen', () => {
    const old = { board_kinds: 'gruppen' }
    // so sah die Signatur vor den neuen Schlüsseln aus (13 Schlüssel)
    const before = JSON.stringify(['board_card_fields', 'board_hidden_columns', 'board_kinds', 'board_column_order', 'board_collapsed_columns', 'board_totals', 'board_presets', 'board_sort', 'board_sort_auto', 'meat_settings', 'lamb_milk', 'milk_feed_settings', 'lamb_value'].map((k) => (old as Record<string, string>)[k] ?? null))
    expect(viewSignature(old)).toBe(before)
    expect(viewSignature({ ...old, board_card_mode: 'tier' })).not.toBe(before)
  })
})

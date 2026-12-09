import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DRAFT_MAX_AGE_MS,
  createDraftController,
  draftModules,
  draftScope,
  draftStorageKey,
  draftTimeText,
  forgetDrafts,
  onDraftsChanged,
  parseDraft,
  pruneDrafts,
  type DraftStorage,
} from './drafts'

/** localStorage-Ersatz für Node */
function memoryStorage(): DraftStorage & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    get length() {
      return map.size
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  }
}

interface Form {
  dam: string | null
  notes: string
}
const EMPTY: Form = { dam: null, notes: '' }
const isEmpty = (f: Form) => !f.notes.trim()

const T0 = new Date(2026, 11, 9, 14, 32).getTime()

describe('Entwürfe: Schlüssel und Lesen', () => {
  it('baut Schlüssel je Person, Modul, Maske und Objekt', () => {
    expect(draftScope('dairy_schafe', 'geburt')).toBe('dairy_schafe:geburt')
    expect(draftScope('dairy', 'milchwaegung', 'bank-1')).toBe('dairy:milchwaegung:bank-1')
    expect(draftStorageKey('u-1', 'dairy:geburt')).toBe('fmis_draft:u-1:dairy:geburt')
    // Doppelpunkt in der Nutzer-ID verschiebt die Teile nicht
    expect(draftStorageKey('a:b', 'dairy:geburt')).toBe('fmis_draft:a%3Ab:dairy:geburt')
  })

  it('liest nur gültige Entwürfe der richtigen Version, die nicht abgelaufen sind', () => {
    const raw = JSON.stringify({ v: 2, at: T0, data: { notes: 'x' } })
    expect(parseDraft(raw, 2, T0 + 1000)).toEqual({ v: 2, at: T0, data: { notes: 'x' } })
    expect(parseDraft(raw, 1, T0)).toBeNull()
    expect(parseDraft(raw, 2, T0 + DRAFT_MAX_AGE_MS + 1)).toBeNull()
    expect(parseDraft('kaputt{', 2, T0)).toBeNull()
    expect(parseDraft(JSON.stringify({ v: 2, at: T0 }), 2, T0)).toBeNull()
    expect(parseDraft(null, 2, T0)).toBeNull()
  })

  it('zeigt die Zeit kurz: heute, gestern, sonst mit Datum', () => {
    expect(draftTimeText(T0, T0 + 60_000)).toBe('14:32')
    expect(draftTimeText(T0, new Date(2026, 11, 10, 8, 0).getTime())).toBe('gestern 14:32')
    expect(draftTimeText(T0, new Date(2026, 11, 12, 8, 0).getTime())).toBe('09.12. 14:32')
  })
})

describe('Entwürfe: Aufräumen und Register', () => {
  it('nennt die Module mit gültigem Entwurf der Person', () => {
    const s = memoryStorage()
    s.setItem(draftStorageKey('u1', 'dairy_schafe:geburt'), JSON.stringify({ v: 1, at: T0, data: {} }))
    s.setItem(draftStorageKey('u1', 'dairy:milchwaegung:b1'), JSON.stringify({ v: 1, at: T0, data: {} }))
    s.setItem(draftStorageKey('u1', 'fields:alt'), JSON.stringify({ v: 1, at: T0 - DRAFT_MAX_AGE_MS - 1, data: {} }))
    s.setItem(draftStorageKey('u2', 'livestock:x'), JSON.stringify({ v: 1, at: T0, data: {} }))
    s.setItem('fmis_module_tabs', '[]')
    expect(draftModules(s, 'u1', T0)).toEqual(['dairy', 'dairy_schafe'])
    expect(draftModules(s, 'u2', T0)).toEqual(['livestock'])
  })

  it('löscht beim Abmelden nur die Entwürfe der Person, ohne Person alle', () => {
    const s = memoryStorage()
    s.setItem(draftStorageKey('u1', 'dairy:geburt'), '{}')
    s.setItem(draftStorageKey('u2', 'dairy:geburt'), '{}')
    s.setItem('fmis_token', 't')
    forgetDrafts(s, 'u1')
    expect([...s.map.keys()].sort()).toEqual(['fmis_draft:u2:dairy:geburt', 'fmis_token'])
    forgetDrafts(s)
    expect([...s.map.keys()]).toEqual(['fmis_token'])
  })

  it('räumt abgelaufene und kaputte Entwürfe weg', () => {
    const s = memoryStorage()
    s.setItem(draftStorageKey('u1', 'a:x'), JSON.stringify({ v: 1, at: T0, data: 1 }))
    s.setItem(draftStorageKey('u1', 'a:alt'), JSON.stringify({ v: 1, at: T0 - DRAFT_MAX_AGE_MS - 1, data: 1 }))
    s.setItem(draftStorageKey('u1', 'a:kaputt'), 'nicht json')
    pruneDrafts(s, T0)
    expect([...s.map.keys()]).toEqual(['fmis_draft:u1:a:x'])
  })
})

describe('Entwürfe: Ablauf einer Maske', () => {
  const key = draftStorageKey('u1', 'dairy:geburt')
  let s: ReturnType<typeof memoryStorage>
  let now: number
  const make = () => createDraftController<Form>({ storage: s, key, version: 1, isEmpty, now: () => now })
  const stored = () => JSON.parse(s.getItem(key) ?? 'null') as { v: number; at: number; data: Form } | null

  beforeEach(() => {
    vi.useFakeTimers()
    s = memoryStorage()
    now = T0
  })
  afterEach(() => vi.useRealTimers())

  it('speichert erst, was vom Ausgangszustand abweicht, verzögert und nur nicht leer', () => {
    const c = make()
    expect(c.open(EMPTY)).toEqual({ kind: 'none' })
    c.change(EMPTY)
    vi.advanceTimersByTime(1000)
    expect(stored()).toBeNull()
    c.change({ dam: 'a1', notes: 'Z' })
    vi.advanceTimersByTime(399)
    expect(stored()).toBeNull()
    c.change({ dam: 'a1', notes: 'Zw' })
    vi.advanceTimersByTime(399)
    expect(stored()).toBeNull()
    now = T0 + 5000
    vi.advanceTimersByTime(1)
    expect(stored()).toEqual({ v: 1, at: T0 + 5000, data: { dam: 'a1', notes: 'Zw' } })
    // nur Mutter gewählt (leer im Sinn der Maske): Entwurf weg
    c.change({ dam: 'a1', notes: '' })
    vi.advanceTimersByTime(400)
    expect(stored()).toBeNull()
  })

  it('eine Vorbelegung allein ist noch kein Entwurf', () => {
    const c = make()
    c.open({ dam: 'a1', notes: 'vorbelegt' })
    c.change({ dam: 'a1', notes: 'vorbelegt' })
    vi.advanceTimersByTime(1000)
    expect(stored()).toBeNull()
  })

  it('schreibt beim Verlassen sofort, ohne ausstehende Änderung nichts', () => {
    const c = make()
    c.open(EMPTY)
    c.flush()
    expect(stored()).toBeNull()
    c.change({ dam: null, notes: 'x' })
    c.flush()
    expect(stored()?.data.notes).toBe('x')
  })

  it('stellt wieder her und schreibt den unveränderten Entwurf nicht neu', () => {
    s.setItem(key, JSON.stringify({ v: 1, at: T0, data: { dam: 'a1', notes: 'alt' } }))
    now = T0 + 60_000
    const c = make()
    expect(c.open(EMPTY)).toEqual({ kind: 'restore', at: T0, data: { dam: 'a1', notes: 'alt' } })
    c.change({ dam: 'a1', notes: 'alt' })
    vi.advanceTimersByTime(1000)
    expect(stored()?.at).toBe(T0)
  })

  it('verwirft Entwürfe einer anderen Version', () => {
    s.setItem(key, JSON.stringify({ v: 0, at: T0, data: { dam: 'a1', notes: 'alt' } }))
    expect(make().open(EMPTY)).toEqual({ kind: 'none' })
    expect(stored()).toBeNull()
  })

  it('löscht nach dem Speichern und beim Verwerfen, auch wenn noch etwas aussteht', () => {
    const c = make()
    c.open(EMPTY)
    c.change({ dam: 'a1', notes: 'x' })
    c.flush()
    c.change({ dam: 'a1', notes: 'xy' })
    c.clear()
    vi.advanceTimersByTime(1000)
    expect(stored()).toBeNull()
    c.change({ dam: null, notes: 'neu' })
    c.flush()
    c.discard()
    expect(stored()).toBeNull()
  })

  it('lässt einen Entwurf für ein anderes Tier liegen, bis entschieden ist', () => {
    s.setItem(key, JSON.stringify({ v: 1, at: T0, data: { dam: 'a1', notes: 'fremd' } }))
    const c = make()
    const r = c.open({ dam: 'a2', notes: '' }, (d) => d.dam === 'a2')
    expect(r).toEqual({ kind: 'parked', at: T0, data: { dam: 'a1', notes: 'fremd' } })
    // Eingabe für a2 überschreibt ihn nicht, Speichern für a2 löscht ihn nicht
    c.change({ dam: 'a2', notes: 'neu' })
    c.flush()
    vi.advanceTimersByTime(1000)
    c.clear()
    expect(stored()?.data.dam).toBe('a1')
    // verwerfen: ab jetzt gilt die aktuelle Eingabe
    c.dropParked()
    vi.advanceTimersByTime(400)
    expect(stored()?.data).toEqual({ dam: 'a2', notes: 'neu' })
  })

  it('übernimmt einen liegengelassenen Entwurf auf Wunsch', () => {
    s.setItem(key, JSON.stringify({ v: 1, at: T0, data: { dam: 'a1', notes: 'fremd' } }))
    const c = make()
    c.open({ dam: 'a2', notes: '' }, (d) => d.dam === 'a2')
    expect(c.takeParked()).toEqual({ dam: 'a1', notes: 'fremd' })
    c.change({ dam: 'a1', notes: 'fremd' })
    vi.advanceTimersByTime(1000)
    expect(stored()?.at).toBe(T0)
    c.change({ dam: 'a1', notes: 'fremd, ergänzt' })
    c.flush()
    expect(stored()?.data.notes).toBe('fremd, ergänzt')
  })

  it('meldet neue und gelöschte Entwürfe (Punkt am Register)', () => {
    const seen = vi.fn()
    const off = onDraftsChanged(seen)
    const c = make()
    c.open(EMPTY)
    c.change({ dam: null, notes: 'x' })
    c.flush()
    c.change({ dam: null, notes: 'xy' })
    c.flush()
    expect(seen).toHaveBeenCalledTimes(1)
    c.clear()
    expect(seen).toHaveBeenCalledTimes(2)
    off()
  })

  it('läuft ohne Speicher einfach ohne Entwurf', () => {
    const c = createDraftController<Form>({ storage: null, key, version: 1, isEmpty })
    expect(c.open(EMPTY)).toEqual({ kind: 'none' })
    c.change({ dam: null, notes: 'x' })
    c.flush()
    c.clear()
  })
})

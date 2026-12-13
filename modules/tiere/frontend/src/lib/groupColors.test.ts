import { describe, expect, it } from 'vitest'
import { herdenVonTiere } from '@fmis/wiesenjournal/agff/fmis/abbildung'
import { herdenMarken } from '@fmis/wiesenjournal/agff/lib/herdenFarben'
import { groupMarks, HERDEN_FARBEN } from './groupColors'

const base = { updated_at: '2026-10-03T00:00:00Z', deleted_at: null as string | null, notes: null, species: 'rinder' as const, milking: false }
const grp = (id: string, name: string, sort_order: number, extra: Partial<{ active: boolean; color: string | null; deleted_at: string | null }> = {}) => ({ id, name, sort_order, active: true, color: null, ...base, ...extra })

describe('groupMarks', () => {
  const groups = [
    grp('g1', 'Testkühe', 0),
    grp('g2', 'Testrinder', 1, { color: 'blau' }),
    grp('g3', 'Gruppe 2', 2),
    grp('g4', 'Aufgelöst', 3, { active: false }),
    grp('g5', 'Gelöscht', 4, { deleted_at: '2026-11-01T00:00:00Z' }),
  ]

  it('gewählte Farbe bleibt, die übrigen bekommen die nächste freie; Kürzel aus dem Namen', () => {
    const m = groupMarks(groups)
    expect(m.get('g2')).toMatchObject({ farbKey: 'blau', farbe: HERDEN_FARBEN.blau.hex, gewaehlt: true })
    expect(m.get('g1')).toMatchObject({ farbKey: 'orange', gewaehlt: false, kuerzel: 'Te' })
    expect(m.get('g3')).toMatchObject({ farbKey: 'violett', kuerzel: 'G2' })
    expect(m.has('g5')).toBe(false)
  })

  it('gleich wie im Journal (Brücke herdenVonTiere)', () => {
    const journal = herdenMarken(herdenVonTiere({ groups, stays: [], locations: [], bestand: new Map() }))
    const hier = groupMarks(groups)
    expect([...hier].map(([id, x]) => [id, x.farbKey, x.kuerzel])).toEqual([...journal].map(([id, x]) => [id, x.farbKey, x.kuerzel]))
  })
})

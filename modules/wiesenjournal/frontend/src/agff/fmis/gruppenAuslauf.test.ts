import { describe, expect, it } from 'vitest'
import type { GruppenAuslauf } from '../../lib/auslaufWirksam'
import type { AnimalCategory } from '../types'
import { gruppenUeberlagern, gruppenWert, MARKE, NUR_GRUPPEN, tagesId, vorSchreiben, wiederGruppen } from './gruppenAuslauf'

const gw = (wert: 'X' | 'L' | '0', teilmenge = false): GruppenAuslauf => ({ wert, teilmenge, titel: `${wert} aus den Tiergruppen:\nTestgruppe (5)` })
const gruppen = new Map<string, Map<AnimalCategory, GruppenAuslauf>>([
  ['2026-11-05', new Map([['kuehe', gw('X')]])],
  ['2026-11-06', new Map([['kuehe', gw('L')], ['schafe', gw('0', true)]])],
])
const log = (id: string, entry_date: string, extra: Record<string, unknown> = {}) => ({ id, entry_date, laufhof_kuehe: null, laufhof_schafe: null, wetter_code: null, notes: null, updated_at: '2026-11-05T10:00:00.000Z', deleted_at: null, ...extra })

describe('Laufhof aus den Tiergruppen im AGFF-Journal', () => {
  const logs = gruppenUeberlagern([log('a', '2026-11-04', { laufhof_kuehe: 'L' }), log('b', '2026-11-05', { laufhof_kuehe: '0', wetter_code: 'sonnig' })], gruppen)

  it('überlagert bestehende Tagesmeldungen, lässt Tage ohne Gruppen unberührt', () => {
    expect(logs[0]).toEqual(log('a', '2026-11-04', { laufhof_kuehe: 'L' }))
    expect(logs[1]).toMatchObject({ id: 'b', laufhof_kuehe: 'X', wetter_code: 'sonnig' })
    expect(gruppenWert(logs[1], 'kuehe')?.titel).toContain('Tagesjournal: 0 (ohne Wirkung)')
    expect(gruppenWert(logs[1], 'schafe')).toBeNull()
  })

  it('Tag ohne Tagesmeldung: Zeile nur im Store mit fester id', () => {
    const z = logs.find((l) => l.entry_date === '2026-11-06')!
    expect(z).toMatchObject({ id: tagesId('2026-11-06'), laufhof_kuehe: 'L', laufhof_schafe: '0', laufhof_rinder: null, [NUR_GRUPPEN]: true })
    expect(z.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(gruppenWert(z, 'schafe')).toMatchObject({ wert: '0', teilmenge: true })
  })

  it('schreibt überlagerte Felder nie zurück; Änderungsversuche werden gemeldet', () => {
    const b = logs[1]
    // unverändert gespeichert (z.B. Wetter geändert): Laufhof fällt weg, Rest bleibt
    const v = vorSchreiben({ ...b, wetter_code: 'Regen' })
    expect(v.verworfen).toEqual([])
    expect(v.row).not.toHaveProperty('laufhof_kuehe')
    expect(v.row).not.toHaveProperty(MARKE)
    expect(v.row).toMatchObject({ id: 'b', wetter_code: 'Regen', laufhof_schafe: null })
    // Laufhof geändert: verworfen
    expect(vorSchreiben({ ...b, laufhof_kuehe: 'L' }).verworfen).toEqual(['kuehe'])
    expect(wiederGruppen({ ...b, laufhof_kuehe: 'L' }).laufhof_kuehe).toBe('X')
  })

  it('Zeile nur aus Gruppen wird erst mit eigenem Inhalt gespeichert', () => {
    const z = logs.find((l) => l.entry_date === '2026-11-06')!
    expect(vorSchreiben({ ...z, laufhof_kuehe: '0' })).toEqual({ row: null, verworfen: ['kuehe'] })
    const mitNotiz = vorSchreiben({ ...z, notes: 'Tierarzt' })
    expect(mitNotiz.row).toMatchObject({ id: tagesId('2026-11-06'), entry_date: '2026-11-06', notes: 'Tierarzt' })
    expect(mitNotiz.row).not.toHaveProperty(NUR_GRUPPEN)
    expect(mitNotiz.row).not.toHaveProperty('laufhof_kuehe')
    // Kategorie ohne Gruppen darf von Hand gesetzt werden
    expect(vorSchreiben({ ...z, laufhof_rinder: 'L' }).row).toMatchObject({ laufhof_rinder: 'L' })
  })

  it('Zeilen ohne Marke gehen unverändert durch', () => {
    const r = log('a', '2026-11-04', { laufhof_kuehe: 'L' })
    expect(vorSchreiben(r)).toEqual({ row: r, verworfen: [] })
  })
})

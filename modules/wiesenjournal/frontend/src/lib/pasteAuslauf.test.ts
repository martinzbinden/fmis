import { describe, expect, it } from 'vitest'
import { checkAuslauf, planAuslauf, readAuslauf, type AuslaufValue, type ExistingDayLog, type GruppenTage } from './pasteAuslauf'

const TODAY = '2026-11-20'
const log = (entry_date: string, extra: Record<string, unknown> = {}) => ({ id: `id-${entry_date}`, entry_date, notes: null, ...extra }) as ExistingDayLog

describe('Tagesjournal Auslauf einfügen', () => {
  it('liest X, L, 0 und Synonyme, leer = nicht anfassen', () => {
    expect(['X', 'x', 'Weide', ' weide '].map((v) => readAuslauf(v).value)).toEqual(['X', 'X', 'X', 'X'])
    expect(['L', 'l', 'Laufhof'].map((v) => readAuslauf(v).value)).toEqual(['L', 'L', 'L'])
    expect(['0', 0, 'kein', 'Kein Auslauf'].map((v) => readAuslauf(v).value)).toEqual(['0', '0', '0', '0'])
    expect([null, undefined, '', '  '].map((v) => readAuslauf(v))).toEqual([{ value: null }, { value: null }, { value: null }, { value: null }])
    expect(readAuslauf('Stall').error).toBeTruthy()
  })

  it('neuer Tag: neue Tagesmeldung, nur gesetzte Kategorien', () => {
    const [r] = checkAuslauf([{ datum: '2026-11-12', kuehe: 'weide', schafe: 'l', rinder: '' }], [], TODAY)
    expect(r.status).toBe('neu')
    expect(r.value).toEqual({ date: '2026-11-12', wanted: { kuehe: 'X', schafe: 'L' }, note: null })
    expect(planAuslauf(r.value as AuslaufValue, null).patch).toEqual({ id: null, set: { kuehe: 'X', schafe: 'L' }, notes: undefined })
  })

  it('bestehender Tag: leere Felder ergänzen, gleiche lassen, andere nicht überschreiben', () => {
    const ex = log('2026-11-12', { laufhof_kuehe: 'L', laufhof_rinder: 'X', laufhof_kaelber: null, animal_counts: '{"kuehe":20}' })
    const [r] = checkAuslauf([{ datum: '2026-11-12', kuehe: 'X', rinder: 'X', kaelber: 'L' }], [ex], TODAY)
    expect(r.status).toBe('neu')
    expect(r.warnings).toContain('kuehe am 12.11.: bleibt L, Import wollte X')
    expect(r.info?.join(' ')).toContain('schon so eingetragen: rinder X')
    expect(planAuslauf(r.value as AuslaufValue, ex).patch).toEqual({ id: 'id-2026-11-12', set: { kaelber: 'L' }, notes: undefined })
  })

  it('alles schon gleich = schon vorhanden; nur Abweichungen = nichts zu ergänzen', () => {
    const ex = log('2026-11-12', { laufhof_kuehe: 'X', laufhof_schafe: '0' })
    const r = checkAuslauf(
      [
        { datum: '2026-11-12', kuehe: 'X', schafe: 'kein' },
        { datum: '2026-11-13', kuehe: 'X' },
      ],
      [ex, log('2026-11-13', { laufhof_kuehe: 'L' })],
      TODAY,
    )
    expect(r.map((x) => x.status)).toEqual(['doppelt', 'doppelt'])
    expect(r[1].warnings).toEqual(['kuehe am 13.11.: bleibt L, Import wollte X'])
  })

  it('ältere Geräte: true gilt als L, false als leer', () => {
    const ex = log('2026-11-12', { laufhof_kuehe: true, laufhof_rinder: false })
    const plan = planAuslauf({ date: '2026-11-12', wanted: { kuehe: 'L', rinder: 'X' }, note: null }, ex)
    expect(plan.same).toEqual(['kuehe'])
    expect(plan.patch?.set).toEqual({ rinder: 'X' })
  })

  it('Notiz wird angehängt, nicht ersetzt, und nicht doppelt', () => {
    const ex = log('2026-11-12', { notes: 'Tierarzt da' })
    expect(planAuslauf({ date: '2026-11-12', wanted: {}, note: 'Regen' }, ex).patch).toEqual({ id: 'id-2026-11-12', set: {}, notes: 'Tierarzt da · Regen' })
    expect(planAuslauf({ date: '2026-11-12', wanted: {}, note: 'Regen' }, log('2026-11-12')).patch?.notes).toBe('Regen')
    const [r] = checkAuslauf([{ datum: '2026-11-12', notiz: 'Tierarzt da' }], [ex], TODAY)
    expect(r.status).toBe('doppelt')
  })

  it('doppelte Daten im Block, Zukunft, fehlendes Datum, leere Zeile und falsche Zeichen sind Fehler', () => {
    const r = checkAuslauf(
      [
        { datum: '2026-11-10', kuehe: 'X' },
        { datum: '10.11.2026', kuehe: 'L' },
        { datum: '2026-11-21', kuehe: 'X' },
        { kuehe: 'X' },
        { datum: '2026-11-11' },
        { datum: '2026-11-12', schafe: 'Stall' },
        { datum: TODAY, kuehe: 'X', ziegen: 'X' },
      ],
      [],
      TODAY,
    )
    expect(r.map((x) => x.status)).toEqual(['fehler', 'fehler', 'fehler', 'fehler', 'fehler', 'fehler', 'neu'])
    expect(r[0].problems[0]).toContain('mehrfach')
    expect(r[2].problems[0]).toContain('Zukunft')
    expect(r[6].warnings).toContain('unbekannte Felder ignoriert: ziegen')
  })

  it('von den Tiergruppen bestimmte Kategorien werden übersprungen (Warnung), der Rest ergänzt', () => {
    const gruppen: GruppenTage = new Map([['2026-11-12', new Map([['kuehe', { wert: 'L' as const, teilmenge: false, titel: '' }]])]])
    const [r] = checkAuslauf([{ datum: '2026-11-12', kuehe: 'X', schafe: 'L' }], [], TODAY, gruppen)
    expect(r.status).toBe('neu')
    expect(r.warnings).toContain('kuehe am 12.11.: wird von den Tiergruppen bestimmt (L), Eintrag übersprungen')
    expect(planAuslauf(r.value as AuslaufValue, null, gruppen).patch).toEqual({ id: null, set: { schafe: 'L' }, notes: undefined })
    // nur bestimmte Kategorien: nichts zu tun, bestehender Wert bleibt unangetastet
    const ex = log('2026-11-12', { laufhof_kuehe: '0' })
    const [d] = checkAuslauf([{ datum: '2026-11-12', kuehe: 'X' }], [ex], TODAY, gruppen)
    expect(d.status).toBe('doppelt')
    expect(d.problems).toEqual(['nichts zu ergänzen (von den Tiergruppen bestimmt)'])
    expect(planAuslauf({ date: '2026-11-12', wanted: { kuehe: 'X' }, note: null }, ex, gruppen).patch).toBeNull()
  })
})

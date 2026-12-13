import { afterEach, describe, expect, it } from 'vitest'
import type { GruppenAuslauf } from '../../lib/auslaufWirksam'
import { setDb } from '../db/db'
import { Store, type Persist, emptySnapshot, SCHEMA } from '../db/store'
import { laufhofSetzen, laufhofZelle } from '../lib/laufhof'
import type { AnimalCategory } from '../types'
import { AUSLAUF_LINK, auslaufAusGruppen, gleicheGruppen, type GruppenJeTag } from './auslaufAussen'
import { fmisPfad } from './router'

const gw = (wert: 'X' | 'L' | '0', teilmenge = false): GruppenAuslauf => ({ wert, teilmenge, titel: `${wert} aus den Tiergruppen:\nTestgruppe (5)` })
const gruppen: GruppenJeTag = new Map([
  ['2026-11-05', new Map<AnimalCategory, GruppenAuslauf>([['kuehe', gw('X')]])],
  ['2026-11-06', new Map<AnimalCategory, GruppenAuslauf>([['kuehe', gw('L')], ['schafe', gw('0', true)]])],
])
const meldungen: Record<string, Record<string, unknown>> = {
  '2026-11-04': { laufhof_kuehe: 'L' },
  '2026-11-05': { laufhof_kuehe: '0' },
  '2026-11-06': { laufhof_kuehe: 'L' },
}
const fn = auslaufAusGruppen(gruppen, (d) => meldungen[d])

function speicher(): Persist {
  const snap = emptySnapshot()
  snap.settings = { schema: SCHEMA }
  return { name: 'test', load: async () => snap, write: async () => {}, replace: async () => {} }
}

afterEach(() => setDb(null))

describe('Laufhof aus den Tiergruppen (Erweiterungspunkt «Auslauf von aussen»)', () => {
  it('liefert Wert, Titel und Link für Tage und Kategorien der Gruppen, sonst null', () => {
    expect(fn('2026-11-05', 'kuehe')).toEqual({ wert: 'X', titel: gw('X').titel + '\nTagesjournal: 0 (ohne Wirkung)', teilmenge: false, link: AUSLAUF_LINK })
    expect(fn('2026-11-06', 'schafe')).toMatchObject({ wert: '0', teilmenge: true })
    // Tagesjournal gleich wie die Gruppen: kein Hinweis
    expect(fn('2026-11-06', 'kuehe')?.titel).toBe(gw('L').titel)
    // vor dem Stichtag oder ohne Gruppen: Tagesjournal gilt
    expect(fn('2026-11-04', 'kuehe')).toBeNull()
    expect(fn('2026-11-05', 'rinder')).toBeNull()
    // der Link führt ins Auslaufjournal des Moduls Tiere, nicht unter /wiesenjournal
    expect(fmisPfad(AUSLAUF_LINK.href)).toBe('/tiere/auslauf')
  })

  it('erkennt unveränderte Gruppen (kein neues Setzen)', () => {
    const kopie: GruppenJeTag = new Map([...gruppen].map(([d, m]) => [d, new Map(m)]))
    expect(gleicheGruppen(gruppen, kopie)).toBe(true)
    expect(gleicheGruppen(null, kopie)).toBe(false)
    kopie.get('2026-11-05')!.set('kuehe', gw('L'))
    expect(gleicheGruppen(gruppen, kopie)).toBe(false)
  })

  it('gibt die Aufschlüsselung je Gruppe mit Farbe weiter (AGFF 0.66 «gruppen»)', () => {
    const mit: GruppenJeTag = new Map([
      [
        '2026-11-07',
        new Map<AnimalCategory, GruppenAuslauf>([
          [
            'kuehe',
            {
              ...gw('X', true),
              gruppen: [
                { id: 'g-a', name: 'Testgruppe A', farbe: 'orange', wert: 'X', anzahl: 8 },
                { id: 'g-b', name: 'Testgruppe B', farbe: null, wert: 'L', anzahl: 3 },
              ],
            },
          ],
        ]),
      ],
    ])
    const f = auslaufAusGruppen(mit, () => undefined)
    expect(f('2026-11-07', 'kuehe')?.gruppen).toEqual([
      { id: 'g-a', name: 'Testgruppe A', farbe: 'orange', wert: 'X', anzahl: 8 },
      { id: 'g-b', name: 'Testgruppe B', farbe: null, wert: 'L', anzahl: 3 },
    ])
    // ohne Aufschlüsselung kein Feld (wie AGFF 0.65)
    expect(fn('2026-11-05', 'kuehe')).not.toHaveProperty('gruppen')
    // andere Farbe einer Gruppe: neu setzen
    const anders: GruppenJeTag = new Map([['2026-11-07', new Map([['kuehe', { ...mit.get('2026-11-07')!.get('kuehe')!, gruppen: [{ id: 'g-a', name: 'Testgruppe A', farbe: 'blau', wert: 'X', anzahl: 8 }, { id: 'g-b', name: 'Testgruppe B', farbe: null, wert: 'L', anzahl: 3 }] }]])]]) as GruppenJeTag
    expect(gleicheGruppen(mit, anders)).toBe(false)
    expect(gleicheGruppen(mit, new Map([...mit].map(([d, m]) => [d, new Map(m)])))).toBe(true)
  })

  it('im Store: Wert von aussen gilt, Laufhof setzen ohne Wirkung', async () => {
    const s = await Store.open(speicher())
    setDb(s)
    s.auslaufVonAussenSetzen(auslaufAusGruppen(gruppen, (d) => s.rows('daily_farm_log').find((l) => l.entry_date === d) as never))
    laufhofSetzen(s, '2026-11-05', 'kuehe', '0')
    expect(s.rows('daily_farm_log')).toHaveLength(0)
    // ohne Gruppen am Tag schreibt die Auswahl wie bisher
    laufhofSetzen(s, '2026-11-04', 'kuehe', 'L')
    expect(s.rows('daily_farm_log').map((l) => [l.entry_date, l.laufhof_kuehe])).toEqual([['2026-11-04', 'L']])
    expect(laufhofZelle(null, false, [], null, s.auslaufVonAussen!('2026-11-05', 'kuehe'))).toMatchObject({ zeichen: 'X', auto: true })
  })
})

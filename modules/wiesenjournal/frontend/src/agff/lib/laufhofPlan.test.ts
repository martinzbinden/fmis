import { describe, expect, it } from 'vitest'
import { emptySnapshot, memoryPersist, Store } from '../db/store'
import { memoryDb } from '../test/helpers'
import { herdeAnlegen, stallAuslauf, umziehen } from './herden'
import { laufhofSetzen } from './laufhof'
import {
  erfasstBis,
  isoWochentag,
  laufhofEintragen,
  laufhofErinnerung,
  monatsPlan,
  monatsPruefung,
  planIndex,
  planWarnung,
  schemaTage,
  tageLesen,
  tageSchreiben,
  tageText,
} from './laufhofPlan'

// 10.12.2026 ist ein Donnerstag
const HEUTE = '2026-12-10'

async function setup(schema: string | null = '2,4,6', extra: string | null = '3', ort: 'L' | '0' | 'weide' = 'L') {
  const s = await memoryDb()
  s.put('parcels', { id: 'a', season_year: 2026, name: 'Hausmatte' })
  const id = herdeAnlegen(
    s,
    { name: 'Muster-Kühe', kategorie: 'kuehe', anzahl: 20 },
    ort === 'weide' ? { ort: 'weide', parcel_id: 'a' } : { ort: 'stall', auslauf: ort },
    '2026-12-01',
  )
  s.put('herden', { id, laufhof_tage: schema, laufhof_extra: extra })
  return { s, id, herde: () => s.get('herden', id)! }
}

describe('Wochentage', () => {
  it('lesen, schreiben, Text; Unbekanntes fällt weg', () => {
    expect(tageLesen('6, 2,4,x,9,2')).toEqual([2, 4, 6])
    expect(tageLesen(null)).toEqual([])
    expect(tageSchreiben([6, 2, 4])).toBe('2,4,6')
    expect(tageSchreiben([])).toBeNull()
    expect(tageText('2,4,6')).toBe('Di, Do, Sa')
    expect(isoWochentag('2026-12-10')).toBe(4)
    expect(isoWochentag('2026-12-13')).toBe(7)
  })
})

describe('Schema und Vorschlag', () => {
  it('Schema-Tage nur im Stall mit Laufhof und bei leerem Laufhof', async () => {
    const { s, herde } = await setup()
    laufhofSetzen(s, '2026-12-03', 'kuehe', 'L')
    laufhofSetzen(s, '2026-12-05', 'kuehe', '0')
    const idx = planIndex(s)
    expect(schemaTage(idx, herde(), '2026-12-01', HEUTE).map((d) => d.datum.slice(8))).toEqual(['01', '08', '10'])
  })

  it('auf der Weide und im Stall ohne Auslauf kein Vorschlag', async () => {
    for (const ort of ['weide', '0'] as const) {
      const { s, herde } = await setup('2,4,6', null, ort)
      expect(schemaTage(planIndex(s), herde(), '2026-12-01', HEUTE)).toEqual([])
    }
  })

  it('Herde mit Schema: Stall-Laufhof ist kein Auto-L mehr; ohne Schema weiterhin', async () => {
    const mit = await setup('2,4,6')
    expect(stallAuslauf(mit.s, '2026-12-01', '2026-12-05', '2026-12-05').size).toBe(0)
    const ohne = await setup(null)
    expect(stallAuslauf(ohne.s, '2026-12-01', '2026-12-05', '2026-12-05').size).toBe(5)
  })
})

describe('RAUS-Monatsplan (Winter)', () => {
  it('Schema reicht nicht: Ergänzungstage ab heute, Zukunft nach Schema angenommen', async () => {
    const { s, herde } = await setup()
    const p = monatsPlan(planIndex(s), herde(), '2026-12', HEUTE)!
    expect(p).toMatchObject({ soll: 13, anwesend: 31, erfasst: 0, angenommen: 10, voraussicht: 10, fehlt: 0 })
    expect(p.ergaenzung.map((d) => `${d.datum.slice(8)}${d.art[0]}`)).toEqual(['16e', '23e', '30e'])
    expect(planWarnung(p)).toBe('knapp')
  })

  it('eingetragene Tage und Weide zählen mit, dann keine Warnung', async () => {
    const { s, herde } = await setup()
    for (const d of ['01', '03', '05', '08', '10']) laufhofSetzen(s, `2026-12-${d}`, 'kuehe', 'L')
    const p = monatsPlan(planIndex(s), herde(), '2026-12', HEUTE)!
    expect(p.erfasst).toBe(5)
    expect(p.voraussicht).toBeGreaterThanOrEqual(13)
    expect(planWarnung(p)).toBeNull()
    expect(p.ergaenzung).toEqual([])
  })

  it('Zusatztage, wenn Ergänzungstage nicht reichen; verfehlt, wenn auch so zu wenig', async () => {
    const { s, herde } = await setup('6', '3') // nur Sa, dazu Mi
    const p = monatsPlan(planIndex(s), herde(), '2026-12', HEUTE)!
    expect(p.ergaenzung).toHaveLength(13 - p.voraussicht)
    expect(p.ergaenzung.filter((d) => d.art === 'ergaenzung')).toHaveLength(5)
    expect(p.ergaenzung.some((d) => d.art === 'zusatz')).toBe(true)
    // Aufenthalt erst ab 28.12.: wenige Tage, Vorgabe anteilig
    const e = await setup('2,4,6', null)
    umziehen(e.s, [e.id], { ort: 'stall', auslauf: '0' }, '2026-12-01')
    const v = monatsPlan(planIndex(e.s), e.herde(), '2026-12', HEUTE)!
    expect(v.fehlt).toBe(13)
    expect(planWarnung(v)).toBe('verfehlt')
  })

  it('Sommer: keine Prüfung; Weide im Winter zählt', async () => {
    const { s, herde } = await setup()
    expect(monatsPlan(planIndex(s), herde(), '2026-07', HEUTE)).toBeNull()
    const w = await setup('2,4,6', null, 'weide')
    expect(monatsPruefung(w.s, '2026-12', HEUTE, w.s.rows('herden'))).toEqual([])
  })

  it('Prüfung je Herde; Legehennen und inaktive Herden nicht', async () => {
    const { s } = await setup()
    herdeAnlegen(s, { name: 'Muster-Hühner', kategorie: 'legehennen', anzahl: 50 }, { ort: 'stall', auslauf: '0' }, '2026-12-01')
    const r = monatsPruefung(s, '2026-12', HEUTE, s.rows('herden'))
    expect(r.map((x) => x.herde.name)).toEqual(['Muster-Kühe'])
    expect(r[0]).toMatchObject({ warnung: 'knapp', schema: true })
  })
})

describe('Erinnerung «Laufhof nachtragen»', () => {
  it('Schema-Tage seit «erfasst bis»; bei frischem Stand keine Karte', async () => {
    const { s, id, herde } = await setup()
    s.put('herden', { id, laufhof_erfasst_bis: '2026-12-04' })
    const r = laufhofErinnerung(planIndex(s), herde(), HEUTE)!
    expect(r).toMatchObject({ von: '2026-12-05', bis: HEUTE, erfasstBis: '2026-12-04', gekuerzt: false })
    expect(r.tage.map((d) => `${d.datum.slice(8)}${d.art[0]}`)).toEqual(['05s', '08s', '10s'])
    s.put('herden', { id, laufhof_erfasst_bis: '2026-12-08' })
    expect(laufhofErinnerung(planIndex(s), herde(), HEUTE)).toBeNull()
  })

  it('Ergänzungstage im offenen Zeitraum, mit «+»-Art', async () => {
    const { s, id, herde } = await setup('6', '3')
    s.put('herden', { id, laufhof_erfasst_bis: '2026-12-04' })
    const r = laufhofErinnerung(planIndex(s), herde(), HEUTE)!
    expect(r.tage.map((d) => `${d.datum.slice(8)}${d.art[0]}`)).toEqual(['05s', '09e'])
  })

  it('ohne Datum: letzter Laufhof-Eintrag, sonst 14 Tage zurück; ohne Schema oder auf Weide nichts', async () => {
    const { s, id, herde } = await setup('2,4,6', null)
    expect(laufhofErinnerung(planIndex(s), herde(), HEUTE)!.von).toBe('2026-11-27') // 14 Tage zurück
    laufhofSetzen(s, '2026-12-03', 'kuehe', 'L')
    expect(erfasstBis(herde(), planIndex(s).logs, HEUTE)).toBe('2026-12-03')
    s.put('herden', { id, laufhof_tage: null })
    expect(laufhofErinnerung(planIndex(s), herde(), HEUTE)).toBeNull()
    const w = await setup('2,4,6', null, 'weide')
    expect(laufhofErinnerung(planIndex(w.s), w.herde(), HEUTE)).toBeNull()
  })
})

describe('Eintragen mit Rückgängig', () => {
  it('schreibt L, setzt «erfasst bis», lässt Gesetztes und Zukunft aus; Rückgängig stellt her', async () => {
    const { s, id } = await setup()
    laufhofSetzen(s, '2026-12-03', 'kuehe', '0')
    const h = s.get('herden', id)!
    const v0 = s.version
    const r = laufhofEintragen(s, h, ['2026-12-03', '2026-12-05', '2026-12-08', '2026-12-15'], HEUTE, HEUTE)
    expect(s.version).toBe(v0 + 1) // ein Speichervorgang
    expect(r.anzahl).toBe(2)
    const wert = (d: string) => s.rows('daily_farm_log').find((l) => l.entry_date === d)?.laufhof_kuehe ?? null
    expect([wert('2026-12-03'), wert('2026-12-05'), wert('2026-12-08'), wert('2026-12-15')]).toEqual(['0', 'L', 'L', null])
    expect(s.get('herden', id)?.laufhof_erfasst_bis).toBe(HEUTE)
    r.rueck()
    expect([wert('2026-12-03'), wert('2026-12-05'), wert('2026-12-08')]).toEqual(['0', null, null])
    expect(s.get('herden', id)?.laufhof_erfasst_bis).toBeNull()
  })
})

describe('Speicherformat', () => {
  it('alte Sicherung ohne Schema-Felder lädt, Felder sind null', async () => {
    const alt = emptySnapshot()
    alt.herden = [{ id: 'h', name: 'Alt', kategorie: 'kuehe', anzahl: 5, sort_order: 0, aktiv: true, notes: null, updated_at: '2026-01-01T00:00:00Z', deleted_at: null }] as never
    const s = await Store.open(memoryPersist(alt))
    expect(s.get('herden', 'h')).toMatchObject({ laufhof_tage: null, laufhof_extra: null, laufhof_erfasst_bis: null })
  })
})

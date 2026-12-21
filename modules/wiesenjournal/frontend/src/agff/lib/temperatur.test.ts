// Temperatur von graswachstum.ch – nie live: Fixture (erfunden) aus src/test/fixtures/graswachstum/temperatur_2026.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { temperaturAktualisieren, temperaturAm, temperaturHolen, temperaturMittel, temperaturZuruecksetzen, TEMPERATUR_KEY, type TemperaturSpeicher } from './temperatur'

const FIX = new URL('../test/fixtures/graswachstum/', import.meta.url)
const fixFetch = (abrufe: string[] = []) => async (url: string) => {
  abrufe.push(url)
  const m = url.match(/\/tage\/(temperatur_\d{4})\/(index|\d+_\d+)\.json$/)
  try {
    if (!m) throw new Error()
    return new Response(readFileSync(new URL(`${m[1]}/${m[2]}.json`, FIX), 'utf8'), { status: 200 })
  } catch {
    return new Response('', { status: 404 })
  }
}
// Demohof im Grossen Moos (Zelle 220 in Kachel 3_2)
const LNG = 7.18
const LAT = 46.988

describe('Temperatur', () => {
  beforeEach(() => temperaturZuruecksetzen())

  it('holt Index und eine Kachel, Zehntel-Grad', async () => {
    const abrufe: string[] = []
    const e = await temperaturHolen(2026, LNG, LAT, fixFetch(abrufe))
    expect(abrufe.map((u) => u.split('/').slice(-2).join('/'))).toEqual(['temperatur_2026/index.json', 'temperatur_2026/3_2.json'])
    expect(e.fehlt).toBe(false)
    const sp: TemperaturSpeicher = { 2026: e }
    expect(temperaturAm(sp, '2026-01-16')).toBeLessThan(2)
    expect(temperaturAm(sp, '2026-07-16')).toBeGreaterThan(15)
    expect(temperaturMittel(sp, '2026-07-19')).toBeGreaterThan(15)
    expect(temperaturMittel(sp, '2026-12-31')).toBeNull()
  })

  it('fehlt die Ebene (404), bleibt es still: fehlt, keine Werte', async () => {
    const e = await temperaturHolen(2025, LNG, LAT, fixFetch())
    expect(e).toMatchObject({ fehlt: true, mm10: [] })
  })

  it('aktualisieren legt die Werte im Gerät ab (nicht in der Cloud-Tabelle)', async () => {
    const s = await memoryDb()
    s.put('parcels', { id: 'p', season_year: 2026, name: 'A', base_geometry: JSON.stringify({ type: 'Polygon', coordinates: [[[LNG - 0.001, LAT - 0.001], [LNG + 0.001, LAT - 0.001], [LNG + 0.001, LAT + 0.001], [LNG - 0.001, LAT + 0.001], [LNG - 0.001, LAT - 0.001]]] }) })
    await temperaturAktualisieren(s, 2026, { fetch: fixFetch(), jetzt: new Date('2026-11-20T10:00:00Z') })
    const sp = s.getSetting<TemperaturSpeicher>(TEMPERATUR_KEY, {})
    expect(sp[2026]?.fehlt).toBe(false)
    expect(s.get('einstellungen', TEMPERATUR_KEY)).toBeNull()
  })
})

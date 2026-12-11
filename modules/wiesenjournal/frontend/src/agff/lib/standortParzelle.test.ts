import { describe, expect, it } from 'vitest'
import { lv95ToWgs84 } from './lv95'
import { parzelleAmStandort } from './standortParzelle'
import type { Parcel } from '../types'

const E = 2580700
const N = 1203500
const quadrat = (dx: number, dy: number, g = 100) => {
  const ring = [[0, 0], [g, 0], [g, g], [0, g], [0, 0]].map(([x, y]) => lv95ToWgs84([E + dx + x, N + dy + y]))
  return JSON.stringify({ type: 'Polygon', coordinates: [ring] })
}
const parz = (id: string, name: string, geo: string | null) => ({ id, name, season_year: 2026, category: 'futter', sort_order: 1, base_geometry: geo }) as unknown as Parcel
const punkt = (dx: number, dy: number) => {
  const [lng, lat] = lv95ToWgs84([E + dx, N + dy])
  return [lat, lng] as const
}

describe('Parzelle am Standort', () => {
  const a = parz('a', 'Hausmatte', quadrat(0, 0))
  const b = parz('b', 'Rain', quadrat(250, 0))
  const c = parz('c', 'Fern', quadrat(3000, 0))

  it('in einer Parzelle', () => {
    expect(parzelleAmStandort([a, b, c], ...punkt(50, 50))).toEqual({ art: 'drin', parcel: a })
  })
  it('in der Nähe: nächste zuerst, mit Abstand', () => {
    const r = parzelleAmStandort([a, b, c], ...punkt(180, 50))
    expect(r.art).toBe('naehe')
    if (r.art === 'naehe') expect(r.liste.map((x) => `${x.parcel.name}:${x.m}`)).toEqual(['Hausmatte:80', 'Rain:70'].sort((x, y) => Number(x.split(':')[1]) - Number(y.split(':')[1])))
  })
  it('überlappende Parzellen: nicht raten, Auswahl anbieten', () => {
    const a2 = parz('a2', 'Hausmatte Teil', quadrat(20, 20, 40))
    const r = parzelleAmStandort([a, a2], ...punkt(30, 30))
    expect(r.art).toBe('naehe')
    if (r.art === 'naehe') expect(r.liste).toHaveLength(2)
  })
  it('nichts in der Nähe: nächste Parzelle mit Abstand', () => {
    const r = parzelleAmStandort([a, b, c], ...punkt(1500, 50))
    expect(r.art).toBe('keine')
    if (r.art === 'keine') {
      expect(r.naechste?.parcel.name).toBe('Rain')
      expect(r.naechste?.m).toBeGreaterThan(1000)
    }
  })
  it('Parzellen ohne Umriss', () => {
    expect(parzelleAmStandort([parz('x', 'Ohne', null), parz('y', 'Leer', '')], ...punkt(0, 0))).toEqual({ art: 'ohneUmriss' })
    expect(parzelleAmStandort([], ...punkt(0, 0))).toEqual({ art: 'ohneUmriss' })
  })
  it('einzelne Parzelle ohne Umriss wird übergangen', () => {
    expect(parzelleAmStandort([parz('x', 'Ohne', null), a], ...punkt(50, 50))).toEqual({ art: 'drin', parcel: a })
  })
})

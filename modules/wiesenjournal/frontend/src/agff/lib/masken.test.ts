import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { duengenSpeichern, letzteHoeheEinheit, letzterGemeinsamerSchnitt, mengeProHa, offen, pflegeSpeichern, schnittNummer, schnittSpeichern, weideSpeichern } from './masken'
import { rueckgaengig } from './schnell'
import { herbometerSchreiben } from './weideZuwachs'

async function setup() {
  const s = await memoryDb()
  const p = (id: string, name: string, area_a: number) => s.put('parcels', { id, season_year: 2026, name, area_a, category: 'futter' })
  return { s, a: p('a', 'Moos', 300), b: p('b', 'Bodenacher', 100), c: p('c', 'Hausmatte', 180) }
}

describe('Masken (Etappe 3)', () => {
  it('Düngen: eine Gabe auf mehrere Parzellen, nach Fläche verteilt; Rückgängig', async () => {
    const { s, a, b } = await setup()
    const guelle = s.rows('fertilizer_types').find((t) => t.unit === 'm3')!
    const e = { type: guelle, amount: null, container_count: 8, container_size: 5, dilution: null, parcels: [b, a], datum: '2026-06-16' }
    expect(mengeProHa(e)).toBe(10) // 40 m³ auf 4 ha
    const erfasst = duengenSpeichern(s, e)
    const f = s.get('fertilization_entries', erfasst[0].id)!
    expect(f.extent_type).toBe('parcels')
    expect(f.parcel_id).toBe('a') // Anker = grösste
    const anteile = s.rows('fertilization_shares').filter((x) => x.entry_id === f.id)
    expect(anteile.map((x) => [x.parcel_id, Number(x.area_a)]).sort()).toEqual([['a', 300], ['b', 100]])
    expect(Number(anteile.find((x) => x.parcel_id === 'a')!.n_kg)).toBeCloseTo(3 * Number(anteile.find((x) => x.parcel_id === 'b')!.n_kg), 5)
    rueckgaengig(s, erfasst)
    expect(s.rows('fertilization_entries')).toHaveLength(0)
  })
  it('Schnitt: Ertrag je Parzelle, Schnittnummer, Vorschlag wie letzter gemeinsamer Schnitt, Offen ohne Ertrag', async () => {
    const { s, a, b, c } = await setup()
    schnittSpeichern(s, { usage_type: 'silage', zeilen: [{ parcel: a, ertrag: 22 }, { parcel: b, ertrag: null }], einheit: 'rb', datum: '2026-05-10' })
    expect(schnittNummer(s, 'a', '2026-06-16')).toBe(2)
    expect(schnittNummer(s, 'c', '2026-06-16')).toBe(1)
    expect(letzterGemeinsamerSchnitt(s, '2026-06-16')).toMatchObject({ datum: '2026-05-10', usage_type: 'silage', parcelIds: ['a', 'b'] })
    const u = s.rows('usage_entries').find((x) => x.parcel_id === 'a')!
    expect(u).toMatchObject({ yield_amount: 22, yield_unit: 'rb' })
    expect(s.rows('usage_entries').find((x) => x.parcel_id === 'b')!.yield_unit).toBeNull()
    const o = offen(s, '2026-06-16')
    expect(o).toHaveLength(1)
    expect(o[0]).toMatchObject({ art: 'ertrag', text: 'Silage vom 10.5.: Bodenacher', parcelIds: ['b'] })
    void c
  })
  it('Weide von–bis auf mehreren Parzellen mit Tieren; Pflege mit Mittel', async () => {
    const { s, a, c } = await setup()
    const w = weideSpeichern(s, { parcels: [a, c], von: '2026-06-14', bis: '2026-06-16', tiere: { animal_category: 'rinder', animal_group: 'Jungvieh', animal_count: 12 }, tagweide: true })
    expect(w).toHaveLength(6)
    expect(s.rows('usage_entries').every((u) => u.usage_type === 'weide' && u.animal_category === 'rinder' && u.animal_count === 12 && u.day_only)).toBe(true)
    pflegeSpeichern(s, { usage_type: 'blacken_stechen', parcels: [a], datum: '2026-06-16', label: 'Harmony', wert: null })
    expect(s.rows('usage_entries').find((u) => u.usage_type === 'blacken_stechen')).toMatchObject({ parcel_id: 'a', label: 'Harmony' })
  })
  it('Pflege Aufwuchshöhe: Herbometer in Klicks speichert Klicks und cm (wie Demo Grangeneuve), sonst nur cm', async () => {
    const { s, a, b } = await setup()
    expect(letzteHoeheEinheit(s)).toBe('klick') // Einstellung «Herbometer», Vorgabe Klicks
    pflegeSpeichern(s, { usage_type: 'aufwuchshoehe', parcels: [a], datum: '2026-06-10', label: null, wert: 14, messart: 'herbometer', hoehe_bezug: 'vor', hoehe_je: 'klick' })
    expect(s.rows('usage_entries').find((u) => u.parcel_id === 'a')).toMatchObject({ value_num: 7, klicks: 14, messart: 'herbometer', hoehe_bezug: 'vor' })
    // cm am Herbometer und Zollstock (Klick-Wahl gilt nur fürs Herbometer)
    pflegeSpeichern(s, { usage_type: 'aufwuchshoehe', parcels: [b], datum: '2026-06-11', label: null, wert: 8, messart: 'herbometer', hoehe_je: 'cm' })
    expect(letzteHoeheEinheit(s)).toBe('cm')
    pflegeSpeichern(s, { usage_type: 'aufwuchshoehe', parcels: [b], datum: '2026-06-12', label: null, wert: 9, messart: 'zollstock', hoehe_je: 'klick' })
    const hb = s.rows('usage_entries').filter((u) => u.parcel_id === 'b').sort((x, y) => (x.entry_date < y.entry_date ? -1 : 1))
    expect(hb.map((u) => [u.value_num, u.klicks])).toEqual([[8, null], [9, null]])
    expect(letzteHoeheEinheit(s)).toBe('cm') // Zollstock zählt nicht
    // eigene Umrechnung aus der Einstellung
    herbometerSchreiben(s, { klick_cm: 0.6 })
    pflegeSpeichern(s, { usage_type: 'aufwuchshoehe', parcels: [a], datum: '2026-06-13', label: null, wert: 10, messart: 'herbometer', hoehe_je: 'klick' })
    expect(s.rows('usage_entries').find((u) => u.entry_date === '2026-06-13')).toMatchObject({ value_num: 6, klicks: 10 })
    expect(letzteHoeheEinheit(s)).toBe('klick')
  })
})

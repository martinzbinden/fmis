import { describe, expect, it } from 'vitest'
import { memoryDb } from '../test/helpers'
import { gabeFuer, gabeText, KUERZEL, letzteGabe, letzteTiere, rueckgaengig, schnellErfassen, tageVonBis, tiereFuerNeueWeide, tiereNachfragen, weideWeiter, weideWeiterErfassen, weideWeiterText } from './schnell'
import { loadFertilizerTypes, saveFertilizationEntry } from './fertilization'
import type { Parcel } from '../types'

const k = (key: string) => KUERZEL.find((x) => x.key === key)!

async function setup() {
  const s = await memoryDb()
  s.put('parcels', { id: 'p1', season_year: 2026, name: 'Hausmatte', area_a: 100 })
  s.put('parcels', { id: 'p2', season_year: 2026, name: 'Rain', area_a: 50 })
  return { s, p1: s.get('parcels', 'p1') as Parcel, p2: s.get('parcels', 'p2') as Parcel }
}

describe('Schnellerfassung', () => {
  it('Tage von–bis, auch rückwärts gezogen', () => {
    expect(tageVonBis('2026-05-03', '2026-05-01')).toEqual(['2026-05-01', '2026-05-02', '2026-05-03'])
    expect(tageVonBis('2026-02-28', '2026-03-01')).toEqual(['2026-02-28', '2026-03-01'])
  })

  it('X: erster Weidegang seit N Tagen fragt nach Tieren, danach wie beim letzten Mal', async () => {
    const { s, p1 } = await setup()
    expect(tiereNachfragen(s, 'p1', '2026-05-01')).toBe(true)
    schnellErfassen(s, p1, ['2026-05-01', '2026-05-02'], k('X'), { tiere: { animal_category: 'rinder', animal_group: 'Jungvieh', animal_count: 12 } })
    expect(tiereNachfragen(s, 'p1', '2026-05-05')).toBe(false)
    expect(tiereNachfragen(s, 'p1', '2026-05-20', 14)).toBe(true)
    schnellErfassen(s, p1, ['2026-05-05'], k('X'))
    const u = s.rows('usage_entries').find((x) => x.entry_date === '2026-05-05')!
    expect(u).toMatchObject({ usage_type: 'weide', animal_category: 'rinder', animal_group: 'Jungvieh', animal_count: 12 })
    expect(letzteTiere(s)[0]).toMatchObject({ animal_category: 'rinder', animal_group: 'Jungvieh' })
  })

  it('S über drei Tage, Rückgängig entfernt alle', async () => {
    const { s, p1 } = await setup()
    const neu = schnellErfassen(s, p1, tageVonBis('2026-06-01', '2026-06-03'), k('S'))
    expect(neu).toHaveLength(3)
    expect(s.rows('usage_entries').map((u) => u.usage_type)).toEqual(['silage', 'silage', 'silage'])
    rueckgaengig(s, neu)
    expect(s.rows('usage_entries')).toHaveLength(0)
  })

  it('Gü mit der zuletzt verwendeten Sorte und Menge; Nährstoffe gerechnet; Rückgängig', async () => {
    const { s, p1, p2 } = await setup()
    expect(letzteGabe(s, 'guelle')).toBeNull()
    const rgk = loadFertilizerTypes(s).find((t) => t.code === 'RGk')!
    saveFertilizationEntry(s, {
      id: null, anchorParcel: p2, entry_date: '2026-04-01', season_year: 2026, type: rgk, amount: null, container_count: 3, container_size: 6.5,
      dilution: null, gabe_number: null, notes: null, extent_type: 'parcel', extra_parcels: [], geometry: null,
    })
    const g = letzteGabe(s, 'guelle')!
    // 3 Fass × 6.5 m³ = 19.5 m³ auf Rain (50 a) = 39 m³/ha
    expect(g).toMatchObject({ container_count: 3, container_size: 6.5, proHa: 39 })
    expect(g.type.code).toBe('RGk')
    expect(gabeText(g)).toBe('RGk 39 m³/ha')
    expect(letzteGabe(s, 'mist')).toBeNull()
    // auf Hausmatte (100 a): je Hektare umgerechnet, nicht 19.5 m³ wie zuletzt (Befund U6)
    expect(gabeText(g, p1)).toBe('RGk 39 m³ (39 m³/ha)')
    const neu = schnellErfassen(s, p1, ['2026-05-10'], k('Gü'), { gabe: g })
    const e = s.get('fertilization_entries', neu[0].id)!
    expect(e).toMatchObject({ code: 'RGk', container_count: null, amount: 39, parcel_id: 'p1' })
    expect(Number(e.n_kg)).toBeCloseTo(39 * 4.6, 1)
    // Parzelle ohne Fläche: Menge wie zuletzt
    expect(gabeFuer(g, { area_a: null })).toMatchObject({ container_count: 3, container_size: 6.5, umgerechnet: false })
    // kleine Parzelle 12 a: 39 × 0.12 = 4.68 → 4.5 m³ (auf 0.5 gerundet)
    expect(gabeFuer(g, { area_a: 12 }).amount).toBe(4.5)
    rueckgaengig(s, neu)
    expect(s.get('fertilization_entries', neu[0].id)).toBeNull()
    expect(s.rows('fertilization_shares').filter((x) => x.entry_id === neu[0].id)).toHaveLength(0)
  })
})

describe('Weide weiter', () => {
  const kuehe = { animal_category: 'kuehe' as const, animal_group: null, animal_count: 42, day_only: false }

  it('Vorlage vom Vortag, nur wenn der Tag noch keine Weide hat', async () => {
    const { s, p1 } = await setup()
    expect(weideWeiter(s, 'p1', ['2026-05-20'])).toBeNull()
    weideWeiterErfassen(s, p1, ['2026-05-19'], kuehe)
    expect(weideWeiter(s, 'p1', ['2026-05-20'])).toEqual(kuehe)
    expect(weideWeiter(s, 'p2', ['2026-05-20'])).toBeNull()
    // am Tag selbst schon Weide: kein Knopf
    schnellErfassen(s, p1, ['2026-05-20'], k('X'))
    expect(weideWeiter(s, 'p1', ['2026-05-20'])).toBeNull()
    // vorgestern statt gestern: nein
    expect(weideWeiter(s, 'p1', ['2026-05-22'])).toBeNull()
  })

  it('übernimmt Gruppe, Anzahl und «nur Tagweide»; mehrere Tage; Rückgängig', async () => {
    const { s, p1 } = await setup()
    const w = { animal_category: 'rinder' as const, animal_group: 'Jungvieh', animal_count: 12, day_only: true }
    weideWeiterErfassen(s, p1, ['2026-06-01'], w)
    const vorlage = weideWeiter(s, 'p1', ['2026-06-02', '2026-06-03', '2026-06-04'])!
    expect(vorlage).toEqual(w)
    const neu = weideWeiterErfassen(s, p1, ['2026-06-02', '2026-06-03', '2026-06-04'], vorlage)
    expect(neu).toHaveLength(3)
    const u = s.rows('usage_entries').find((x) => x.entry_date === '2026-06-03')!
    expect(u).toMatchObject({ usage_type: 'weide', animal_category: 'rinder', animal_group: 'Jungvieh', animal_count: 12, day_only: true })
    // läuft schon ein Tag des Bereichs, gibt es keine Vorlage
    expect(weideWeiter(s, 'p1', ['2026-06-04', '2026-06-05'])).toBeNull()
    rueckgaengig(s, neu)
    expect(s.rows('usage_entries')).toHaveLength(1)
  })

  it('Weide aus einer Herde am Vortag zählt nicht; Düngung und andere Nutzung auch nicht', async () => {
    const { s, p1 } = await setup()
    s.put('usage_entries', { id: 'h1', parcel_id: 'p1', entry_date: '2026-05-19', usage_type: 'weide', animal_category: 'kuehe', animal_group: 'Herde A', animal_count: 30, day_only: false, herde_aufenthalt_id: 'a1' })
    expect(weideWeiter(s, 'p1', ['2026-05-20'])).toBeNull()
    schnellErfassen(s, p1, ['2026-05-19'], k('S'))
    expect(weideWeiter(s, 'p1', ['2026-05-20'])).toBeNull()
  })

  it('Text: Anzahl, Tierart, Gruppe', () => {
    expect(weideWeiterText({ animal_category: 'kuehe', animal_group: null, animal_count: 42 })).toBe('42 Kühe, wie gestern')
    expect(weideWeiterText({ animal_category: 'rinder', animal_group: 'Jungvieh', animal_count: null, day_only: true })).toBe('Jungvieh: Rinder (Tagweide), wie gestern')
  })

  it('«+ Eintrag» im Tagesdialog: Tiere der letzten Weide, wenn höchstens 14 Tage her', async () => {
    const { s, p1 } = await setup()
    expect(tiereFuerNeueWeide(s, 'p1', '2026-05-20')).toBeNull()
    weideWeiterErfassen(s, p1, ['2026-05-10'], { animal_category: 'rinder', animal_group: 'Jungvieh', animal_count: 12, day_only: false })
    expect(tiereFuerNeueWeide(s, 'p1', '2026-05-20')).toEqual({ animal_category: 'rinder', animal_group: 'Jungvieh', animal_count: 12 })
    expect(tiereFuerNeueWeide(s, 'p1', '2026-05-24')).not.toBeNull()
    expect(tiereFuerNeueWeide(s, 'p1', '2026-05-25')).toBeNull()
    expect(tiereFuerNeueWeide(s, 'p2', '2026-05-20')).toBeNull()
  })
})

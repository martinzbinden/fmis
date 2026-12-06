import { describe, expect, it } from 'vitest'
import { milkDayStats, milkHistogram } from './milkStats'

describe('milkDayStats', () => {
  it('zählt nur Werte > 0 als gewogen, Zeichenketten wie aus der DB', () => {
    const s = milkDayStats([1.2, '0.8', null, undefined, 0, '0', 2.16, ''])
    expect(s.slots).toBe(8)
    expect(s.weighed).toBe(3)
    expect(s.totalKg).toBe(4.2) // 4.16 → 4.2
    expect(s.avgKg).toBe(1.39) // 1.3866…
    expect(s.minKg).toBe(0.8)
    expect(s.maxKg).toBe(2.16)
  })

  it('ohne gewogenes Tier', () => {
    expect(milkDayStats([null, 0])).toEqual({ slots: 2, weighed: 0, totalKg: 0, avgKg: null, minKg: null, maxKg: null })
    expect(milkDayStats([])).toEqual({ slots: 0, weighed: 0, totalKg: 0, avgKg: null, minKg: null, maxKg: null })
  })

  it('Summe ohne Gleitkomma-Rest', () => {
    expect(milkDayStats([0.1, 0.2]).totalKg).toBe(0.3)
  })
})

describe('milkHistogram', () => {
  it('leere Eingabe', () => {
    expect(milkHistogram([])).toEqual([])
  })

  it('0.1-Schritte ohne Gleitkommafehler', () => {
    // 0.3, 0.7, 1.1 → Breite 0.1 ergäbe 9 Klassen, also 0.2: 0.2–0.4 … 1.0–1.2
    const h = milkHistogram([0.3, 0.7, 1.1])
    expect(h.map((b) => b.label)).toEqual(['0.2–0.4', '0.4–0.6', '0.6–0.8', '0.8–1.0', '1.0–1.2'])
    expect(h.map((b) => b.count)).toEqual([1, 0, 1, 0, 1])
    expect(h[0]).toEqual({ from: 0.2, to: 0.4, count: 1, label: '0.2–0.4' })
  })

  it('Werte auf der Grenze gehören in die obere Klasse', () => {
    const h = milkHistogram([0.3, 0.7, 1.1], 9)
    expect(h).toHaveLength(9)
    expect(h[0]).toMatchObject({ from: 0.3, to: 0.4, count: 1 })
    expect(h[4]).toMatchObject({ from: 0.7, to: 0.8, count: 1 })
    expect(h[8]).toMatchObject({ from: 1.1, to: 1.2, count: 1, label: '1.1–1.2' })
  })

  it('Schafe: 0.4 bis 3.9 kg', () => {
    const h = milkHistogram([0.4, 0.9, 1.2, 1.45, 1.5, 1.8, 2.3, 3.9])
    // Breite 0.5: 0.0–0.5 … 3.5–4.0 = 8 Klassen
    expect(h).toHaveLength(8)
    expect(h[0].label).toBe('0.0–0.5')
    expect(h[7].label).toBe('3.5–4.0')
    expect(h.map((b) => b.count)).toEqual([1, 1, 2, 2, 1, 0, 0, 1])
    expect(h.reduce((t, b) => t + b.count, 0)).toBe(8)
  })

  it('Kühe: 6 bis 44 kg, ganze Breiten', () => {
    const h = milkHistogram([6.5, 12, 18.4, 22, 23.9, 31, 44])
    // Breite 5: 5–10 … 40–45 = 8 Klassen
    expect(h.map((b) => b.label)).toEqual(['5–10', '10–15', '15–20', '20–25', '25–30', '30–35', '35–40', '40–45'])
    expect(h.map((b) => b.count)).toEqual([1, 1, 1, 2, 0, 1, 0, 1])
  })

  it('Kühe mit enger Streuung: Breite 2', () => {
    const h = milkHistogram([10.5, 12, 19.9])
    expect(h.map((b) => b.label)).toEqual(['10–12', '12–14', '14–16', '16–18', '18–20'])
    expect(h.map((b) => b.count)).toEqual([1, 1, 0, 0, 1])
  })

  it('ein einziger Wert ergibt eine Klasse der kleinsten Breite', () => {
    expect(milkHistogram([1.25])).toEqual([{ from: 1.2, to: 1.3, count: 1, label: '1.2–1.3' }])
  })

  it('sehr breite Streuung: grösste Breite, auch wenn mehr Klassen entstehen', () => {
    expect(milkHistogram([1, 200])).toHaveLength(11)
  })
})

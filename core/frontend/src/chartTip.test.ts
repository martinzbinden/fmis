import { describe, expect, it } from 'vitest'
import { chartTipLabel, placeTip } from './chartTip'

describe('chartTipLabel', () => {
  it('Titel, Zeilen und Hinweis als Satz', () => {
    expect(chartTipLabel({ title: 'Milch', rows: [{ label: 'Letzte', value: '1.8 kg' }, { label: 'Anzahl', value: '4' }], note: 'hohl = privat' })).toBe('Milch. Letzte 1.8 kg, Anzahl 4. hohl = privat')
    expect(chartTipLabel({ title: 'Leer', rows: [] })).toBe('Leer')
  })
})

describe('placeTip', () => {
  const view = { width: 375, height: 700 }
  const tip = { width: 200, height: 100 }
  it('unter der Grafik, mittig', () => {
    expect(placeTip({ left: 100, top: 100, width: 60, height: 20 }, tip, view)).toEqual({ left: 30, top: 126 })
  })
  it('am rechten und linken Rand ganz im Bild', () => {
    expect(placeTip({ left: 340, top: 100, width: 30, height: 20 }, tip, view).left).toBe(375 - 200 - 8)
    expect(placeTip({ left: 0, top: 100, width: 20, height: 20 }, tip, view).left).toBe(8)
  })
  it('unten zu wenig Platz: darüber', () => {
    expect(placeTip({ left: 100, top: 650, width: 60, height: 20 }, tip, view).top).toBe(650 - 6 - 100)
  })
  it('höher als das Bild: oben beginnen', () => {
    expect(placeTip({ left: 100, top: 300, width: 60, height: 20 }, { width: 200, height: 900 }, view).top).toBe(8)
  })
})

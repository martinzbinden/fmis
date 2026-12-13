// Farbe und Kürzel je Herde (seit 0.66). Namen erfunden.
import { describe, expect, it } from 'vitest'
import { farbeHex, FARB_SCHLUESSEL, gruppenMarken, HERDEN_FARBEN, herdenFarben, herdenMarken, kuerzelFuer, kuerzelVorschlaege } from './herdenFarben'
import type { Herde } from '../types'

const herde = (id: string, name: string, x: Partial<Herde> = {}): Herde => ({
  id,
  name,
  kategorie: 'kuehe',
  anzahl: null,
  sort_order: 0,
  aktiv: true,
  notes: null,
  farbe: null,
  updated_at: '',
  deleted_at: null,
  ...x,
})

describe('Kürzel', () => {
  it('aus dem Namen: ein Wort zwei Buchstaben, mehrere Wörter Anfangsbuchstaben, Zahlen bleiben', () => {
    expect(kuerzelVorschlaege('Milchkühe')[0]).toBe('Mi')
    expect(kuerzelVorschlaege('Galtkühe')[0]).toBe('Ga')
    expect(kuerzelVorschlaege('Muster-Milchkühe')[0]).toBe('MM')
    expect(kuerzelVorschlaege('Gruppe 2')[0]).toBe('G2')
    expect(kuerzelVorschlaege('Rinder Alp 2')[0]).toBe('RA2')
    expect(kuerzelVorschlaege('')).toEqual([])
    for (const k of kuerzelVorschlaege('Mutterkühe mit Kälbern')) expect(k.length).toBeGreaterThanOrEqual(2), expect(k.length).toBeLessThanOrEqual(3)
  })

  it('eindeutig ohne Rücksicht auf Gross/Klein; wer zuerst kommt, behält den besten Vorschlag', () => {
    const k = kuerzelFuer([
      { id: 'a', name: 'Milchkühe' },
      { id: 'b', name: 'Mischherde' },
      { id: 'c', name: 'milchkühe alt' },
      { id: 'd', name: 'Gruppe 1' },
      { id: 'e', name: 'Gruppe 1' },
    ])
    expect(k.get('a')).toBe('Mi')
    expect(k.get('b')).not.toBe('Mi')
    expect(k.get('d')).toBe('G1')
    const alle = [...k.values()].map((x) => x.toLowerCase())
    expect(new Set(alle).size).toBe(alle.length)
    for (const x of k.values()) expect(x.length).toBeGreaterThanOrEqual(2), expect(x.length).toBeLessThanOrEqual(3)
  })

  it('gleiche Namen: Rückfall Anfangsbuchstabe + Zahl', () => {
    const k = kuerzelFuer(Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: 'Ab' })))
    expect(new Set(k.values()).size).toBe(30)
    expect(k.get('0')).toBe('Ab')
  })

  it('aktive Herden zuerst: eine inaktive gleichnamige nimmt einem aktiven das Kürzel nicht weg', () => {
    const m = herdenMarken([herde('alt', 'Rinder', { aktiv: false, sort_order: 0 }), herde('neu', 'Rinder', { sort_order: 1 })])
    expect(m.get('neu')!.kuerzel).toBe('Ri')
    expect(m.get('alt')!.kuerzel).not.toBe('Ri')
  })
})

describe('Farbe', () => {
  it('automatisch nach sort_order stabil, gewählte Farben bleiben und werden übersprungen', () => {
    const h = [herde('c', 'C', { sort_order: 2 }), herde('a', 'A', { sort_order: 0 }), herde('b', 'B', { sort_order: 1, farbe: 'blau' })]
    const f = herdenFarben(h)
    expect(f.get('b')).toBe('blau')
    expect(f.get('a')).toBe(FARB_SCHLUESSEL[1]) // blau ist vergeben
    expect(f.get('c')).toBe(FARB_SCHLUESSEL[2])
    // andere Reihenfolge der Liste ändert nichts
    expect(herdenFarben([...h].reverse())).toEqual(f)
  })

  it('aktive Herden zuerst; mehr Herden als Farben: Palette von vorn', () => {
    const h = Array.from({ length: 10 }, (_, i) => herde(`h${i}`, `H${i}`, { sort_order: i, aktiv: i !== 0 }))
    const f = herdenFarben(h)
    expect(f.get('h1')).toBe(FARB_SCHLUESSEL[0])
    expect(new Set([...f.values()]).size).toBe(FARB_SCHLUESSEL.length)
    expect(f.size).toBe(10)
  })

  it('unbekannter Farbschlüssel gilt als automatisch; Anzeigefarbe aus Palette oder #rrggbb', () => {
    expect(herdenFarben([herde('a', 'A', { farbe: 'pink' })]).get('a')).toBe(FARB_SCHLUESSEL[0])
    expect(farbeHex('orange')).toBe(HERDEN_FARBEN.orange.hex)
    expect(farbeHex('#123abc')).toBe('#123abc')
    expect(farbeHex('red')).toBeNull()
    expect(farbeHex(null)).toBeNull()
  })

  it('Gruppen von aussen: id einer Herde übernimmt deren Marke, sonst freie Farbe und eindeutiges Kürzel', () => {
    const herden = herdenMarken([herde('h1', 'Milchkühe')])
    const g = gruppenMarken(
      [
        { key: 'h1', id: 'h1', name: 'Milchkühe (FMIS)' },
        { key: 'aussen:x', id: 'x', name: 'Mitläufer' },
        { key: 'aussen:Jungvieh', name: 'Jungvieh', farbe: '#334455' },
      ],
      herden,
    )
    expect(g.get('h1')).toBe(herden.get('h1'))
    expect(g.get('aussen:x')).toMatchObject({ kuerzel: expect.not.stringMatching(/^mi$/i), extern: true })
    expect(g.get('aussen:x')!.farbe).not.toBe(herden.get('h1')!.farbe)
    expect(g.get('aussen:Jungvieh')!.farbe).toBe('#334455')
  })
})

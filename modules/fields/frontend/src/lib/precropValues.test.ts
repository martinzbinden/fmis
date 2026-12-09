import { describe, expect, it } from 'vitest'
import {
  PRECROP_COLS,
  PRECROP_GRID,
  PRECROP_HATCH,
  PRECROP_ROWS,
  isPrecropWarning,
  precropCell,
  precropIds,
  precropLabel,
  precropNotes,
  precropReason,
  precropValue,
  type ColId,
  type PrecropValue,
  type RowId,
} from './precropValues'

describe('Matrix', () => {
  it('hat 37 Folgekulturen × 35 Vorfrüchte mit gültigen Zeichen', () => {
    expect(PRECROP_ROWS).toHaveLength(37)
    expect(PRECROP_COLS).toHaveLength(35)
    for (const r of PRECROP_ROWS) {
      expect(PRECROP_GRID[r.id]).toMatch(/^[12345x]{35}$/)
      expect(PRECROP_HATCH[r.id]).toMatch(/^[./]{35}$/)
    }
  })

  it('Stichproben aus dem PDF (Seite 1, von Auge geprüft)', () => {
    const cases: [RowId, ColId, PrecropValue, boolean, string?][] = [
      ['weizen_w', 'weizen_w', 'schlecht', false, '1/2'],
      ['weizen_w', 'mais_koerner', 'schlecht', false, '4'],
      ['weizen_w', 'mais_silo', 'mittel', false, '4'],
      ['weizen_w', 'rueben', 'gut', true],
      ['hafer_w', 'hafer_w', 'ungeeignet', false, '3/4'],
      ['gerste_w', 'mais_koerner', 'grau', false],
      ['mais_koerner', 'mais_silo', 'gut', false, '1,7'],
      ['mais_koerner', 'kartoffel_frueh', 'gut', true, '2'],
      ['kartoffel_speise', 'kartoffel_frueh', 'ungeeignet', false],
      ['raps_w', 'mais_koerner', 'grau', false],
      ['erbsen_w', 'erbsen_w', 'ungeeignet', false, '6/7'],
      ['tabak_virgin', 'tabak_virgin', 'mittel', false, '3/4'],
      ['kunstwiese_sommer', 'kunstwiese', 'gut', false, '10'],
      ['zwiebeln', 'zwiebeln', 'ungeeignet', false, '5/7'],
      ['sorghum', 'sorghum', 'gut', false, '2/3'],
    ]
    for (const [row, col, value, early, mark] of cases) {
      expect(precropCell(row, col), `${row} nach ${col}`).toEqual({ value, early, ...(mark ? { mark } : {}) })
    }
  })

  // Abgleich mit Jeangros/Courvoisier 2019 (Agrarforschung Schweiz 10, Tab. 2), Farben aus dem
  // Rasterbild der Seiten 2–3 an denselben Zellen. Gleich bis auf diese 21 Zellen
  // (AGRIDEA 2024 links, 2019 rechts); drei Zellen in 2019 von grauen Punkten verdeckt.
  // Die Daten folgen AGRIDEA 2024.
  const DIFF_2019: [RowId, ColId, PrecropValue, string][] = [
    ['roggen', 'raps_w', 'mittel', 'sehr_gut'],
    ['hanf', 'lein', 'sehr_gut', 'gut'],
    ['kunstwiese_sommer', 'mais_koerner', 'gut', 'grau'],
    ['kunstwiese_sommer', 'mais_silo', 'gut', 'grau'],
    ['kunstwiese_sommer', 'kartoffel_frueh', 'sehr_gut', 'dunkelgrün (nicht in der Legende)'],
    ['kunstwiese_sommer', 'raps_s', 'gut', 'schlecht'],
    ['kunstwiese_sommer', 'tabak_burley', 'gut', 'grau'],
    ['kunstwiese_sommer', 'kunstwiese', 'gut', 'ungeeignet'],
    ['kunstwiese_sommer', 'luzerne', 'gut', 'ungeeignet'],
    ['kunstwiese_fruehling', 'kunstwiese', 'gut', 'mittel'],
    ['kunstwiese_fruehling', 'luzerne', 'gut', 'mittel'],
    ['luzerne_sommer', 'mais_koerner', 'gut', 'grau'],
    ['luzerne_sommer', 'mais_silo', 'gut', 'grau'],
    ['luzerne_sommer', 'kartoffel_frueh', 'mittel', 'sehr_gut'],
    ['luzerne_sommer', 'raps_s', 'gut', 'schlecht'],
    ['luzerne_sommer', 'kunstwiese', 'gut', 'schlecht'],
    ['luzerne_sommer', 'luzerne', 'gut', 'ungeeignet'],
    ['luzerne_fruehling', 'kunstwiese', 'gut', 'ungeeignet'],
    ['luzerne_fruehling', 'luzerne', 'gut', 'ungeeignet'],
    ['endivien', 'ackerbohnen_s', 'mittel', 'sehr_gut'],
    ['endivien', 'soja', 'sehr_gut', 'mittel'],
  ]
  it('Abweichungen zu 2019: hier gilt der Wert von 2024', () => {
    for (const [row, col, v2024] of DIFF_2019) expect(precropCell(row, col).value, `${row} nach ${col}`).toBe(v2024)
  })
})

describe('precropIds (GELAN-Namen)', () => {
  it('ordnet eindeutige Namen einer Zeile/Spalte zu', () => {
    expect(precropIds('Winterweizen')).toEqual({ rows: ['weizen_w'], cols: ['weizen_w'] })
    expect(precropIds('GiwR Dinkel (BFF)')).toEqual({ rows: ['dinkel'], cols: ['dinkel'] })
    expect(precropIds('Silo- und Grünmais')).toEqual({ rows: ['mais_silo'], cols: ['mais_silo'] })
    expect(precropIds('Körnermais')).toEqual({ rows: ['mais_koerner'], cols: ['mais_koerner'] })
    expect(precropIds('Zuckerrüben')).toEqual({ rows: ['rueben'], cols: ['rueben'] })
    expect(precropIds('Kunstwiesen (ohne Weiden)')).toEqual({ rows: ['kunstwiese_sommer', 'kunstwiese_fruehling'], cols: ['kunstwiese'] })
  })
  it('mehrdeutig = mehrere, unbekannt oder Mischung = keine', () => {
    expect(precropIds('Hafer').rows).toEqual(['hafer_w', 'hafer_s'])
    expect(precropIds('Kartoffeln').rows).toEqual(['kartoffel_frueh', 'kartoffel_speise'])
    expect(precropIds('Buchweizen')).toEqual({ rows: [], cols: [] })
    expect(precropIds('Mischungen von Bohnen, Wicken, Erbsen mit Getreide')).toEqual({ rows: [], cols: [] })
    expect(precropIds('Übrige Dauerwiesen')).toEqual({ rows: [], cols: [] })
    expect(precropIds('Leindotter')).toEqual({ rows: [], cols: [] })
    expect(precropIds('Öllein')).toEqual({ rows: ['lein'], cols: ['lein'] })
  })
})

describe('precropValue', () => {
  it('liefert den Wert für Vorfrucht → Folgekultur', () => {
    const r = precropValue('Silo- und Grünmais', 'Winterweizen')!
    expect(r).toMatchObject({ value: 'mittel', marks: ['4'], early: false, group: 'Weizen' })
    expect(precropReason(r)).toMatch(/Mykotoxin/)
    expect(isPrecropWarning(r)).toBe(false)
  })
  it('schlecht mit Risiken der Folgekultur', () => {
    const r = precropValue('Winterweizen', 'Winterweizen')!
    expect(r.value).toBe('schlecht')
    expect(isPrecropWarning(r)).toBe(true)
    expect(precropLabel(r)).toBe('schlecht')
    expect(precropReason(r)).toMatch(/^Risiko: Schwarzbeinigkeit, Fusariose, Halmbruchkrankheit/)
  })
  it('grau: rechtzeitige Ansaat nicht möglich', () => {
    const r = precropValue('Körnermais', 'Winterraps zur Speiseölgewinnung')!
    expect(r.value).toBe('grau')
    expect(isPrecropWarning(r)).toBe(true)
  })
  it('nicht eindeutig: alle möglichen Werte, keine Markierung', () => {
    const r = precropValue('Winterweizen', 'Kunstwiesen (ohne Weiden)')!
    expect(r.value).toBeNull()
    expect(r.values.length).toBeGreaterThan(1)
    expect(precropLabel(r)).toMatch(/^je nach Form /)
    expect(isPrecropWarning(r)).toBe(false)
    // beide Formen gleich: doch eindeutig
    expect(precropValue('Winterweizen', 'Hafer')!.value).toBe('gut')
  })
  it('keine Wertung bei unbekannter Kultur oder stehender Wiese', () => {
    expect(precropValue('Buchweizen', 'Winterweizen')).toBeNull()
    expect(precropValue('Winterweizen', null)).toBeNull()
    expect(precropValue('Kunstwiesen (ohne Weiden)', 'Kunstwiesen (ohne Weiden)')).toBeNull()
  })
})

describe('precropNotes', () => {
  it('wertet je Parzelle die Hauptkultur des Vorjahres', () => {
    const c = (jahr: number, name: string, seq = 1) => ({ lineage_id: 'p', farm_id: 'f', jahr, kultur_code: '599', kultur_name_de: name, area_a: 50, sequence_in_year: seq })
    const notes = precropNotes([c(2024, 'GiwR Winterweizen (BFF)'), c(2024, 'Zwischenfutter', 2), c(2025, 'Winterweizen'), c(2027, 'Körnermais')])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ jahr: 2025, result: { value: 'schlecht' } })
    expect(notes[0].text).toMatch(/^Vorfrucht Winterweizen → Winterweizen: schlecht \(Risiko: /)
  })
})

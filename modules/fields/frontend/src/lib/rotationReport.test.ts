import { describe, expect, it } from 'vitest'
import { precropNotes } from './precropValues'
import { parcelHints } from './rotationRules'
import { reportCell, reportCsv, reportYears, rotationReport, type ReportDecl } from './rotationReport'

// erfundener Betrieb mit erfundenen Parzellen
const d = (lineage_id: string, jahr: number, name: string, extra: Partial<ReportDecl> = {}): ReportDecl => ({
  lineage_id,
  farm_id: 'hof',
  jahr,
  sequence_in_year: 1,
  kultur_code: name.startsWith('Kunstwiese') ? '601' : '599',
  kultur_name_de: name,
  source: 'import',
  area_a: 100,
  ...extra,
})

describe('reportYears', () => {
  it('gewähltes Jahr und 5 Vorjahre, soweit Daten', () => {
    expect(reportYears(2026, [{ jahr: 2018, source: 'import' }, { jahr: 2026, source: 'import' }])).toEqual([2021, 2022, 2023, 2024, 2025, 2026])
    expect(reportYears(2026, [{ jahr: 2024, source: 'import' }])).toEqual([2024, 2025, 2026])
  })
  it('Folgejahre nur bis zur letzten Planung', () => {
    expect(reportYears(2025, [{ jahr: 2025, source: 'import' }, { jahr: 2026, source: 'import' }, { jahr: 2028, source: 'plan' }])).toEqual([2025, 2026, 2027, 2028])
    expect(reportYears(2025, [{ jahr: 2025, source: 'import' }, { jahr: 2026, source: 'import' }])).toEqual([2025])
  })
})

describe('reportCell', () => {
  it('Hauptkultur, Zwischenfutter und Planzusatz', () => {
    expect(reportCell([d('a', 2026, 'Winterweizen')])).toBe('Winterweizen')
    expect(reportCell([d('a', 2026, 'Sommerwicke', { sequence_in_year: 2, source: 'plan' }), d('a', 2026, 'Hafer', { source: 'plan' })])).toBe('Hafer (Plan) / ZF: Sommerwicke (Plan)')
    expect(reportCell([d('a', 2026, 'Grünschnittroggen', { sequence_in_year: 2 })])).toBe('ZF: Grünschnittroggen')
    expect(reportCell([])).toBe('')
  })
})

describe('rotationReport', () => {
  const decls = [
    d('a', 2023, 'Hafer'),
    d('a', 2024, 'Winterweizen'),
    d('a', 2025, 'Hafer', { area_a: 120 }),
    d('a', 2026, 'Körnermais', { source: 'plan', area_a: 120 }),
    d('b', 2025, 'Kunstwiesen (ohne Weiden)', { area_a: 80 }),
    d('alt', 2015, 'Winterweizen'),
  ]
  const lineages = [
    { lineage_id: 'b', farm_id: 'hof', flurname: 'Beispielmatte', kultur_code: '601', kultur_name_de: 'Kunstwiese' },
    { lineage_id: 'a', farm_id: 'hof', flurname: 'Ackerstück', kultur_code: '599', kultur_name_de: 'Hafer' },
    { lineage_id: 'alt', farm_id: 'hof', flurname: 'Früher', kultur_code: '599', kultur_name_de: 'Winterweizen' },
  ]
  const report = rotationReport({
    year: 2025,
    lineages,
    declarations: decls,
    farmNames: new Map([['hof', 'Musterhof']]),
    pauseHints: parcelHints(decls),
    precrop: precropNotes(decls),
  })

  it('je Betrieb, Parzellen nach Flurname, ohne Parzellen ohne Daten in den Jahren', () => {
    expect(report.years).toEqual([2020, 2021, 2022, 2023, 2024, 2025, 2026])
    expect(report.farms).toHaveLength(1)
    expect(report.farms[0].name).toBe('Musterhof')
    expect(report.farms[0].rows.map((r) => r.flurname)).toEqual(['Ackerstück', 'Beispielmatte'])
  })

  it('Zellen, Fläche der jüngsten Deklaration und Hinweise', () => {
    const a = report.farms[0].rows[0]
    expect(a.cells).toEqual(['', '', '', 'Hafer', 'Winterweizen', 'Hafer', 'Körnermais (Plan)'])
    expect(a.area_a).toBe(120)
    // Hafer 2023 → 2025: 3 Jahre Pause nötig
    expect(a.hints.some((h) => h.startsWith('2025: ⚠ Hafer'))).toBe(true)
  })

  it('CSV mit BOM, Semikolon und Kopfzeile', () => {
    const csv = reportCsv(report)
    expect(csv.startsWith('﻿Betrieb;Flurname;Fläche (a);2020;2021;2022;2023;2024;2025;2026;Hinweise\r\n')).toBe(true)
    const lines = csv.trim().split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[1].startsWith('Musterhof;Ackerstück;120;;;;Hafer;Winterweizen;Hafer;Körnermais (Plan);')).toBe(true)
    expect(lines[2]).toBe('Musterhof;Beispielmatte;80;;;;;;Kunstwiesen (ohne Weiden);;')
  })
})

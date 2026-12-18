import { describe, expect, it } from 'vitest'
import type { BoardCard } from './board'
import {
  A4,
  buildBoardPdf,
  buildExportTable,
  dateText,
  exportFileName,
  fitText,
  MARGIN,
  MIN_SIZE,
  NOTES_MIN,
  numText,
  paginate,
  planLayout,
  rowsPerPage,
  slug,
  tableCsv,
  tvdCsv,
  tvdList,
  winAnsi,
  type ExportTable,
  type Measure,
} from './boardExport'
import type { MeatValue } from './meatValue'

// erfundene Tiere und Nummern
const card = (p: Partial<BoardCard> = {}): BoardCard => ({
  id: 'a1', laufNr: '7', earTag: 'CH 999.0000.0001.1', shortTag: '0001', name: null, sex: 'w', birthDate: '2022-03-04', ageMonths: 45,
  groupId: null, listIds: [], dry: false, nursing: 0, pregnancy: null, expectedBirth: null, lastBirth: null, daysSinceBirth: null, parity: 2,
  lactationNumber: 2, litterMean: null, lastLitterSize: null, litterAlive: null, litterDead: null, ltlMilk: null, performanceRel: null,
  idxPerformance: null, scc12m: null, idxScc: null, sccRelPeers: null, levels: [], sccLevels: [], trend: null, weighings: 0, intervalDays: null,
  lambMilk: null, breedingValue: null, breedingEstimate: null, reasons: [], reasonScore: 0, healthDays12m: 0, ...p,
})

/** einfache Breite: jedes Zeichen halb so breit wie die Schrift hoch, fett etwas breiter */
const measure: Measure = (t, s, b) => t.length * s * (b ? 0.55 : 0.5)

describe('Tabelle', () => {
  it('Grundspalten immer, Werte als Text, fehlende leer', () => {
    const t = buildExportTable([card({ name: 'Testa', sex: 'm', birthDate: null, laufNr: null })], [], () => ({}))
    // der letzte Wurf steht auf jeder Karte: seine drei Spalten kommen immer mit
    expect(t.head).toEqual(['Laufnummer', 'TVD-Nr.', 'Name', 'Geschlecht', 'Geburtsdatum', 'Abgesetzt letzter Wurf', 'Lebend geboren letzter Wurf', 'Verendet letzter Wurf'])
    expect(t.rows).toEqual([['', 'CH 999.0000.0001.1', 'Testa', 'männlich', '', '', '', '']])
    expect(t.bold[0]).toBe(true)
  })

  it('Milch und Zellzahl: mehrteilig, gleiche Rundung wie die Karte, Minigrafik ohne Spalte', () => {
    const t = buildExportTable([card({ idxPerformance: 104.6, performanceRel: 1.123, trend: 'steigend', scc12m: 123.4567, idxScc: 98.2, sccRelPeers: 87 })], ['spark', 'scc', 'milk'], () => ({}))
    expect(t.head.slice(8)).toEqual(['Milch Index', 'Milch % Gleichaltrige', 'Milch Tendenz', 'Zellzahl Ø 12 Mt. (Zellen/ml)', 'Zellzahl Index', 'Zellzahl % Gleichaltrige'])
    expect(t.rows[0].slice(8)).toEqual(['105', '112', 'steigend', '123457', '98', '87'])
    expect(t.numeric.slice(8)).toEqual([true, true, false, true, true, true])
  })

  it('Belegung: Datum, bis, Art, Vater, Tage, Anzahl', () => {
    const t = buildExportTable([card({ lastService: { date: '2026-10-01', to: '2026-10-20', kind: 'natursprung', sire: 'Bock X', daysAgo: 69 }, servicesSinceBirth: 2 }), card({ id: 'a2' })], ['service'], () => ({}))
    expect(t.rows[0].slice(8)).toEqual(['01.10.2026', '20.10.2026', 'Natursprung', 'Bock X', '69', '2'])
    expect(t.rows[1].slice(8)).toEqual(['', '', '', '', '', ''])
  })

  it('Werte aus Nebentabellen kommen vom Aufrufer (Fleischwert, Wägung, Zucht-Mehrwert)', () => {
    const meat = { band: 'schaf', kind: 'Schaf', ageDays: 900, kg: 28.25, pricePerKg: 5, gross: 141, net: 118.6, boundary: null } as unknown as MeatValue
    const young = card({ id: 'j', ageMonths: 5, lastBirth: '2026-01-10', lactationStart: '2026-01-10' })
    const t = buildExportTable([young], ['meat', 'weighings', 'lambValue'], () => ({ meat, lastMilk: { date: '2026-02-01', kg: 1.26, perMilking: true }, lambValue: { francs: -12, pct: -3 } }))
    const row = Object.fromEntries(t.head.map((h, i) => [h, t.rows[0][i]]))
    expect(row['Fleischwert Fr.']).toBe('119')
    expect(row['Fleischwert Klasse']).toBe('Schaf')
    expect(row['Fleischwert kg SG']).toBe('28.3')
    expect(row['Letzte Wägung kg']).toBe('1.3')
    expect(row['Letzte Wägung je']).toBe('Melkung')
    expect(row['Zucht-Mehrwert Fr.']).toBe('-12')
    // Wägung aus der alten Laktation zählt nicht
    const old = buildExportTable([young], ['weighings'], () => ({ lastMilk: { date: '2025-12-01', kg: 2, perMilking: false } }))
    expect(old.rows[0][6]).toBe('')
  })

  it('Zahlen mit Punkt, ohne Tausender, ohne «-0»', () => {
    expect(numText(1234567.4)).toBe('1234567')
    expect(numText(2.345, 2)).toBe('2.35')
    expect(numText(-0.2)).toBe('0')
    expect(numText(null)).toBe('')
    expect(dateText('2026-03-04')).toBe('04.03.2026')
  })
})

describe('CSV', () => {
  it('Semikolon, BOM, CRLF, Anführungszeichen nur bei Bedarf', () => {
    const t: ExportTable = { head: ['A', 'B'], numeric: [false, false], bold: [false, false], rows: [['x;y', 'sagt "hi"'], ['zwei\nZeilen', '1.5']] }
    expect(tableCsv(t)).toBe('﻿A;B\r\n"x;y";"sagt ""hi"""\r\n"zwei\nZeilen";1.5')
  })

  it('TVD-Liste ohne Kopf, Tiere ohne Ohrmarke weggelassen', () => {
    const tags = tvdList([card(), card({ earTag: '' }), card({ earTag: 'CH 999.0000.0002.2' })])
    expect(tags).toEqual(['CH 999.0000.0001.1', 'CH 999.0000.0002.2'])
    expect(tvdCsv(tags)).toBe('﻿CH 999.0000.0001.1\r\nCH 999.0000.0002.2')
  })
})

describe('Dateinamen', () => {
  it('Slug mit Umlauten', () => {
    expect(slug('Grosse Böcke & Mütter')).toBe('grosse-boecke-muetter')
    expect(slug('Àlp 2026/Süd')).toBe('alp-2026-sued')
    expect(slug('★★')).toBe('ohne-name')
    expect(exportFileName('gruppe', 'Melkende', '2026-12-09', 'tvd')).toBe('gruppe-melkende-2026-12-09-tvd.csv')
    expect(exportFileName('merkliste', 'Klauen', '2026-12-09', 'notizen')).toBe('merkliste-klauen-2026-12-09-notizen.pdf')
  })
})

describe('WinAnsi', () => {
  it('ersetzt bekannte Zeichen und lässt übrige weg', () => {
    expect(winAnsi('≈ 5 → 6 − 1 ★')).toBe('~ 5 -> 6 - 1 *')
    expect(winAnsi('Schaf 🐑 «Ä» € … ő')).toBe('Schaf «Ä» € … o')
    expect(winAnsi('a\nb')).toBe('a b')
  })

  it('pdf-lib stürzt mit fremden Zeichen nicht ab', async () => {
    const t = buildExportTable([card({ name: 'Stern ★ 🐑 ≈ → ⚲ 中' })], ['milk'], () => ({}))
    const bytes = await buildBoardPdf({ title: 'Gruppe Test 🐄', table: t, date: '2026-12-09', info: 'Suche: ZZ ≥ 200' })
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
  })
})

describe('PDF-Aufteilung', () => {
  const table = (cols: number, cell: string, rows = 3): ExportTable => ({
    head: Array.from({ length: cols }, (_, i) => `Spalte ${i}`),
    numeric: Array(cols).fill(false),
    bold: Array(cols).fill(false),
    rows: Array.from({ length: rows }, () => Array(cols).fill(cell)),
  })

  it('schmal: A4 hoch, 8 pt', () => {
    const l = planLayout(table(3, 'abcdef'), measure)
    expect(l).toMatchObject({ landscape: false, fontSize: 8, truncated: false })
  })

  it('breiter: A4 quer, dann kleinere Schrift, zuletzt gekürzt', () => {
    // 8 pt: 20 Zeichen × 4 + 6 = 86 pt je Spalte; quer 785 pt nutzbar (7 passen hoch nicht, 10 erst mit 7 pt)
    expect(planLayout(table(7, 'x'.repeat(20)), measure)).toMatchObject({ landscape: true, fontSize: 8 })
    expect(planLayout(table(10, 'x'.repeat(20)), measure)).toMatchObject({ landscape: true, truncated: false })
    expect(planLayout(table(10, 'x'.repeat(20)), measure).fontSize).toBeLessThan(8)
    const l = planLayout(table(20, 'x'.repeat(30)), measure)
    expect(l).toMatchObject({ landscape: true, fontSize: MIN_SIZE, truncated: true })
    expect(l.colWidths.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(A4.h - 2 * MARGIN)
  })

  it('Notizen: höhere Zeilen und mindestens 50 mm Notizspalte, sonst quer', () => {
    const narrow = planLayout(table(3, 'abcdef'), measure, true)
    expect(narrow.landscape).toBe(false)
    expect(narrow.rowHeight).toBeGreaterThan(planLayout(table(3, 'abcdef'), measure).rowHeight * 1.5)
    expect(narrow.notesWidth + narrow.colWidths.reduce((a, b) => a + b, 0)).toBeCloseTo(A4.w - 2 * MARGIN, 0)
    // passt ohne Notizen hoch, mit Notizen nicht mehr
    const mid = planLayout(table(5, 'x'.repeat(20)), measure, true)
    expect(planLayout(table(5, 'x'.repeat(20)), measure).landscape).toBe(false)
    expect(mid.landscape).toBe(true)
    expect(mid.notesWidth).toBeGreaterThanOrEqual(NOTES_MIN)
  })

  it('Seitenumbruch: Zeilen je Seite, erste Seite mit Titel', () => {
    expect(paginate(0, 40, 50)).toEqual([[0, 0]])
    expect(paginate(40, 40, 50)).toEqual([[0, 40]])
    expect(paginate(95, 40, 50)).toEqual([[0, 40], [40, 90], [90, 95]])
    const l = planLayout(table(3, 'abc'), measure)
    const p = rowsPerPage(l, true)
    expect(p.first).toBeLessThan(p.others)
    expect(p.others * l.rowHeight).toBeLessThanOrEqual(A4.h)
    // Legende in der Fusszeile nimmt Platz weg, nie mehr Zeilen
    const withLegend = rowsPerPage(l, true, 2)
    expect(withLegend.others).toBeLessThanOrEqual(p.others)
    expect(withLegend.first).toBeLessThanOrEqual(p.first)
  })

  it('PDF mit Legende in der Fusszeile entsteht', async () => {
    const bytes = await buildBoardPdf({ title: 'Milchwägung: Test', table: table(3, 'abc', 80), date: '2026-12-09', legend: 'Code: 5 = Galt\n6 = verstellt' })
    const { PDFDocument } = await import('pdf-lib')
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1)
  })

  it('kürzt mit «…»', () => {
    expect(fitText('abcdefghij', 30, 8, false, measure)).toBe('abcdef…')
    expect(fitText('abc', 30, 8, false, measure)).toBe('abc')
  })

  it('mehrseitiges PDF mit Notizspalte entsteht', async () => {
    const cards = Array.from({ length: 60 }, (_, i) => card({ id: `a${i}`, laufNr: String(i + 1) }))
    const bytes = await buildBoardPdf({ title: 'Merkliste Test', table: buildExportTable(cards, ['milk', 'service'], () => ({})), date: '2026-12-09', notes: true })
    const { PDFDocument } = await import('pdf-lib')
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBeGreaterThan(2)
  })
})

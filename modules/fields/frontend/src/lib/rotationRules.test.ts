import { describe, expect, it } from 'vitest'
import { checkYear, countCultures, cropInfo, parcelHints, type MainCrop } from './rotationRules'

// erfundene Parzellen und Flächen
const crop = (lineage: string, jahr: number, code: string, name: string | null, area = 100): MainCrop => ({
  lineage_id: lineage,
  farm_id: 'f',
  jahr,
  kultur_code: code,
  kultur_name_de: name,
  area_a: area,
  sequence_in_year: 1,
})

/** Fruchtfolge einer Parzelle ab `start`, `null` = Jahr ohne Angabe */
const rotation = (start: number, names: (string | null)[], lineage = 'a') =>
  names.flatMap((n, i) => (n ? [crop(lineage, start + i, n === 'Kunstwiesen (ohne Weiden)' ? '601' : '599', n)] : []))

const hintsOf = (crops: MainCrop[]) => parcelHints(crops).map((h) => `${h.jahr} ${h.text}`).sort()

describe('cropInfo', () => {
  it('ordnet Kulturen den Gruppen nach KIP zu', () => {
    expect(cropInfo('513', 'GiwR Winterweizen (BFF)')).toMatchObject({ label: 'Winterweizen', groups: ['getreide', 'weizen_dinkel'], open: true, kind: 'getreide', species: 'Weizen/Dinkel' })
    expect(cropInfo('516', 'GiwR Dinkel (BFF)').species).toBe('Weizen/Dinkel')
    expect(cropInfo('515', 'Emmer').species).toBe('Emmer')
    expect(cropInfo('515', 'Emmer').groups).toEqual(['getreide'])
    expect(cropInfo('502', 'Wintergerste').groups).toEqual(['getreide'])
    expect(cropInfo('504', 'GiwR Hafer (BFF)')).toMatchObject({ groups: ['hafer'], kind: 'hafer' })
    expect(cropInfo('521', 'Silo- und Grünmais')).toMatchObject({ groups: ['mais'], maisForm: 'uebrig', formUnknown: true })
    expect(cropInfo('599', 'Mais mit Untersaat')).toMatchObject({ maisForm: 'schonend', formUnknown: false })
    expect(cropInfo('599', 'Buchweizen')).toMatchObject({ groups: [], kind: 'uebrig', family: 'knoeterich' })
    expect(cropInfo('601', 'Kunstwiesen (ohne Weiden)')).toMatchObject({ kunstwiese: true, open: false })
    expect(cropInfo('569', null)).toMatchObject({ unknown: true, label: 'Code 569', groups: [] })
    expect(cropInfo('524', 'Kartoffeln')).toMatchObject({ kind: 'kartoffel', frueh: false, formUnknown: true })
    expect(cropInfo('599', 'Frühkartoffeln')).toMatchObject({ frueh: true, formUnknown: false })
    expect(cropInfo('522', 'Zuckerrüben')).toMatchObject({ kind: 'rueben', family: 'gaensefuss' })
    expect(cropInfo('556', 'Buntbrache')).toMatchObject({ kind: 'uebrig', family: 'buntbrache', perennial: true })
  })
  it('Leguminosen-Getreide-Mischung (GELAN 569) ist keine Getreide-, sondern eine Erbsen-Mischung', () => {
    const i = cropInfo('569', 'Mischungen von Bohnen, Wicken, Erbsen, Kichererbsen und Lupinen mit Getreide oder Leindotter')
    expect(i).toMatchObject({ kind: 'erbse_getreide', groups: ['erbsen_getreide'], formUnknown: true })
  })
  it('Sommer- und Winterform zählen als eine Kultur', () => {
    expect(cropInfo('513', 'Winterweizen').key).toBe(cropInfo('512', 'Sommerweizen').key)
    expect(cropInfo('526', 'Winterraps zur Speiseölgewinnung').key).toBe(cropInfo('527', 'Sommerraps zur Speiseölgewinnung').key)
  })
})

describe('countCultures (Ziff. 4.1)', () => {
  it('zählt ab 10 %, kleine zusammen je 10 %, Kunstwiese doppelt/dreifach', () => {
    expect(countCultures([{ share: 0.4, kunstwiese: false }, { share: 0.6, kunstwiese: false }])).toBe(2)
    expect(countCultures([{ share: 0.06, kunstwiese: false }, { share: 0.07, kunstwiese: false }, { share: 0.87, kunstwiese: false }])).toBe(2)
    expect(countCultures([{ share: 0.25, kunstwiese: true }, { share: 0.75, kunstwiese: false }])).toBe(3)
    expect(countCultures([{ share: 0.67, kunstwiese: true }, { share: 0.33, kunstwiese: false }])).toBe(4)
  })
})

describe('checkYear (Variante 2)', () => {
  it('rechnet Anteile an der Ackerfläche (offen + Kunstwiese) und die 3-ha-Grenze', () => {
    const r = checkYear(2026, [
      crop('a', 2026, '513', 'Winterweizen', 200),
      crop('b', 2026, '516', 'GiwR Dinkel (BFF)', 100),
      crop('c', 2026, '502', 'Wintergerste', 100),
      crop('d', 2026, '601', 'Kunstwiesen (ohne Weiden)', 200),
      crop('e', 2026, '613', 'Übrige Dauerwiesen', 500),
    ])
    expect(r.openHa).toBe(4)
    expect(r.arableHa).toBe(6)
    expect(r.applies).toBe(true)
    // Weizen 33 %, Dinkel 17 %, Gerste 17 %, Kunstwiese 33 % (zählt 3)
    expect(r.cultures).toBe(6)
    expect(r.shares.find((s) => s.rule.group === 'weizen_dinkel')).toMatchObject({ pct: 50, ok: true })
    expect(r.shares.find((s) => s.rule.group === 'getreide')).toMatchObject({ pct: 66.7, ok: false })
    expect(r.v2Ok).toBe(false)
  })
  it('zählt Sommer- und Winterweizen als eine Kultur', () => {
    const r = checkYear(2026, [
      crop('a', 2026, '513', 'Winterweizen', 200),
      crop('b', 2026, '512', 'Sommerweizen', 200),
      crop('c', 2026, '522', 'Zuckerrüben', 200),
    ])
    expect(r.cultures).toBe(2)
  })
  it('Mais: Höchstanteil nach Anbauform gewichtet, ohne Angabe 40 % mit Hinweis', () => {
    const base = [crop('b', 2026, '513', 'Winterweizen', 250), crop('c', 2026, '522', 'Zuckerrüben', 250)]
    const plain = checkYear(2026, [...base, crop('a', 2026, '508', 'Körnermais', 500)])
    expect(plain.shares.find((s) => s.rule.group === 'mais')).toMatchObject({ pct: 50, maxPct: 40, ok: false })
    expect(plain.shares.find((s) => s.rule.group === 'mais')?.note).toMatch(/Untersaat/)
    const mixed = checkYear(2026, [...base, crop('a', 2026, '599', 'Maiswiese', 250), crop('d', 2026, '508', 'Körnermais', 250)])
    // (250 × 60 + 250 × 40) / 500 = 50
    expect(mixed.shares.find((s) => s.rule.group === 'mais')).toMatchObject({ pct: 50, maxPct: 50, ok: true })
  })
  it('Kunstwiese ab dem 7. Jahr zählt als Dauergrünland', () => {
    const kw = [2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y) => crop('k', y, '601', 'Kunstwiesen (ohne Weiden)', 300))
    const open = [crop('a', 2026, '513', 'Winterweizen', 400)]
    expect(checkYear(2025, [...kw, ...open]).arableHa).toBe(3)
    const r = checkYear(2026, [...kw, ...open])
    expect(r.oldMeadows).toBe(1)
    expect(r.arableHa).toBe(4)
  })
  it('Variante 1 je Jahr: Anbaupausen aller Parzellen', () => {
    const crops = [...rotation(2024, ['Hafer', 'Winterweizen', 'Hafer']), crop('b', 2026, '522', 'Zuckerrüben', 400)]
    const r = checkYear(2026, crops)
    expect(r.v1Ok).toBe(false)
    expect(r.v1Hints.map((h) => h.text)).toEqual(['Hafer: 3 Jahre Pause nötig, zuletzt 2024'])
    expect(checkYear(2025, crops).v1Ok).toBe(true)
  })
})

describe('parcelHints (Variante 1)', () => {
  it('gleiche Getreideart 1 Jahr Pause, Weizen und Dinkel gleich, Emmer eigene Art', () => {
    expect(hintsOf(rotation(2023, ['Winterweizen', 'Dinkel']))).toEqual(['2024 Weizen/Dinkel: 1 Jahr Pause nötig, zuletzt 2023'])
    expect(hintsOf(rotation(2023, ['Winterweizen', 'Sommerweizen']))).toEqual(['2024 Weizen/Dinkel: 1 Jahr Pause nötig, zuletzt 2023'])
    expect(hintsOf(rotation(2023, ['Winterweizen', 'Emmer']))).toEqual([])
    expect(hintsOf(rotation(2023, ['Winterweizen', 'Wintergerste', 'Winterweizen']))).toEqual([])
  })
  it('Getreide: nach 2 Jahren 1 Jahr, nach 3 Jahren 2 Jahre ohne Getreide, höchstens 3 hintereinander', () => {
    expect(hintsOf(rotation(2020, ['Winterweizen', 'Wintergerste', 'Kunstwiesen (ohne Weiden)', 'Roggen']))).toEqual([])
    expect(hintsOf(rotation(2020, ['Winterweizen', 'Wintergerste', 'Roggen', 'Zuckerrüben', 'Winterweizen']))).toEqual([
      '2024 Getreide: nach 3 Jahren Getreide 2 Jahre ohne Getreide nötig, zuletzt 2022',
    ])
    expect(hintsOf(rotation(2020, ['Winterweizen', 'Wintergerste', 'Roggen', 'Triticale']))).toEqual(['2023 Getreide: höchstens 3 Jahre hintereinander'])
    // Hafer zählt nicht als Getreide in dieser Regel
    expect(hintsOf(rotation(2020, ['Winterweizen', 'Wintergerste', 'Hafer', 'Roggen']))).toEqual([])
  })
  it('Hafer 3 Jahre Pause', () => {
    expect(hintsOf(rotation(2020, ['Hafer', 'Winterweizen', 'Zuckerrüben', 'Hafer']))).toEqual(['2023 Hafer: 3 Jahre Pause nötig, zuletzt 2020'])
    expect(hintsOf(rotation(2020, ['Hafer', 'Winterweizen', 'Zuckerrüben', 'Kunstwiesen (ohne Weiden)', 'Hafer']))).toEqual([])
  })
  it('Mais ohne Anbauform im Namen: streng, mit Hinweis auf die mildere Regel', () => {
    expect(hintsOf(rotation(2020, ['Körnermais', 'Silo- und Grünmais', 'Winterweizen', 'Wintergerste', 'Silo- und Grünmais']))).toEqual([
      '2024 Mais: nach 2 Jahren Mais 3 Jahre Pause nötig, zuletzt 2021 (falls mit Untersaat oder Mulch-, Streifenfräs-, Direktsaat: 2 Jahre)',
    ])
    expect(hintsOf(rotation(2020, ['Körnermais', 'Körnermais', 'Körnermais']))).toEqual([
      '2022 Mais: höchstens 2 Jahre hintereinander (Maiswiese: 3 Jahre)',
    ])
    // 1 Jahr Mais, 1 Jahr Pause — aber höchstens 2 von 5
    expect(hintsOf(rotation(2020, ['Körnermais', 'Winterweizen', 'Körnermais', 'Wintergerste', 'Körnermais']))).toEqual([
      '2024 Mais: höchstens in 2 von 5 Jahren (falls mit Untersaat oder Mulch-, Streifenfräs-, Direktsaat: erlaubt)',
    ])
    expect(hintsOf(rotation(2020, ['Körnermais', 'Winterweizen', 'Wintergerste', 'Körnermais']))).toEqual([])
  })
  it('Mais mit Untersaat: 2 Jahre dann 2 Pause; Maiswiese bis 3 Jahre', () => {
    expect(hintsOf(rotation(2020, ['Mais mit Untersaat', 'Mais mit Untersaat', 'Winterweizen', 'Wintergerste', 'Mais mit Untersaat']))).toEqual([])
    expect(hintsOf(rotation(2020, ['Mais mit Untersaat', 'Mais mit Untersaat', 'Winterweizen', 'Mais mit Untersaat']))).toEqual([
      '2023 Mais: nach 2 Jahren Mais 2 Jahre Pause nötig, zuletzt 2021',
    ])
    expect(hintsOf(rotation(2020, ['Maiswiese', 'Maiswiese', 'Maiswiese', 'Winterweizen', 'Wintergerste', 'Maiswiese']))).toEqual([])
  })
  it('Kartoffeln 3 Jahre, Frühkartoffeln 2', () => {
    expect(hintsOf(rotation(2020, ['Kartoffeln', 'Winterweizen', 'Wintergerste', 'Kartoffeln']))).toEqual([
      '2023 Kartoffeln: 3 Jahre Pause nötig, zuletzt 2020 (falls Frühkartoffeln: 2 Jahre)',
    ])
    expect(hintsOf(rotation(2020, ['Frühkartoffeln', 'Winterweizen', 'Wintergerste', 'Frühkartoffeln']))).toEqual([])
    expect(hintsOf(rotation(2020, ['Frühkartoffeln', 'Winterweizen', 'Frühkartoffeln']))).toEqual(['2022 Frühkartoffeln: 2 Jahre Pause nötig, zuletzt 2020'])
  })
  it('Leguminosen, Raps und Sonnenblumen', () => {
    expect(hintsOf(rotation(2020, ['Eiweisserbsen', 'Winterweizen', 'Wintergerste', 'Zuckerrüben', 'Winterweizen', 'Silo- und Grünmais', 'Eiweisserbsen']))).toEqual([
      '2026 Proteinerbsen: 6 Jahre Pause nötig, zuletzt 2020',
    ])
    expect(hintsOf(rotation(2020, ['Soja', 'Winterweizen', 'Wintergerste', 'Soja']))).toEqual(['2023 Soja: 3 Jahre Pause nötig, zuletzt 2020'])
    expect(hintsOf(rotation(2020, ['Winterraps', 'Winterweizen', 'Sonnenblumen']))).toEqual(['2022 Raps und Sonnenblumen: 2 Jahre Pause nötig, zuletzt 2020'])
    expect(hintsOf(rotation(2020, ['Winterraps', 'Winterweizen', 'Wintergerste', 'Sonnenblumen']))).toEqual([])
  })
  it('übrige Ackerkulturen gleicher Familie 2 Jahre, mehrjährige Brache ist kein Neuanbau', () => {
    expect(hintsOf(rotation(2020, ['Buchweizen', 'Winterweizen', 'Buchweizen']))).toEqual(['2022 Knöterichgewächse: 2 Jahre Pause nötig, zuletzt 2020'])
    expect(parcelHints(rotation(2020, ['Buchweizen', 'Winterweizen', 'Buchweizen']))[0].rule).toBe('familie')
    expect(hintsOf(rotation(2020, ['Buntbrache', 'Buntbrache', 'Buntbrache', 'Winterweizen']))).toEqual([])
    expect(hintsOf(rotation(2020, ['Buntbrache', 'Winterweizen', 'Buntbrache']))).toEqual(['2022 Buntbrache: 2 Jahre Pause nötig, zuletzt 2020'])
  })
  it('lässt eine Fruchtfolge mit Pausen in Ruhe', () => {
    expect(hintsOf(rotation(2020, ['Winterweizen', 'Kunstwiesen (ohne Weiden)', 'Kunstwiesen (ohne Weiden)', 'Körnermais', 'Winterweizen', 'Wintergerste']))).toEqual([])
  })
})

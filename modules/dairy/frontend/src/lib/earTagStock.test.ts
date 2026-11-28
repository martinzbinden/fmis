import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { utils } from 'xlsx'
import { isStockList, loadTagStock, orderFreeTags, readStockList, stockDateOf, suggestTags } from './earTagStock'

const s = (animal_key: string) => ({ animal_key })
const keys = (stock: { animal_key: string }[], used: string[] = []) => orderFreeTags(stock, new Set(used)).map((x) => x.animal_key)

describe('Ohrmarken-Vorrat', () => {
  it('erkennt den Lagerbestand, nicht den Tierbestand', () => {
    expect(isStockList(['Ohrmarken-Nr.', 'Ohrmarkentyp', 'Gattung', 'Individueller Text'])).toBe(true)
    expect(isStockList(['Ohrmarken-Nr.', 'Tiername', 'Geschlecht'])).toBe(false)
  })

  it('liest die Zellen auch bei falsch deklariertem Bereich', () => {
    const sheet = utils.aoa_to_sheet([
      ['Ohrmarken-Nr.', 'Ohrmarkentyp', 'Gattung', 'Individueller Text'],
      ['CH 120.9999.0001.4', 'Rinder: Doppelohrmarke', 'Rinder', '"Test"'],
      ['CH99990012', 'Schafe: mit Chip', 'Schafe', '"TEST"'],
      ['CH99990013', 'Ziegen', 'Ziegen', ''],
      ['', 'leer', 'Schafe', ''],
    ])
    sheet['!ref'] = 'A1:A1'
    const rows = readStockList({ SheetNames: ['Lagerbestand'], Sheets: { Lagerbestand: sheet } })!
    expect(rows.map((r) => [r.ear_tag, r.key, r.species])).toEqual([
      ['CH120999900014', 'CH120999900014', 'cattle'],
      ['CH99990012', 'CH99990012', 'sheep'],
      ['CH99990013', 'CH99990013', null],
    ])
  })

  it('lehnt andere Listen ab', () => {
    const sheet = utils.aoa_to_sheet([['Ohrmarken-Nr.', 'Tiername'], ['CH99990012', 'Test']])
    expect(readStockList({ SheetNames: ['a'], Sheets: { a: sheet } })).toBeNull()
  })

  it('nimmt den Stand aus dem Dateinamen', () => {
    expect(stockDateOf('2026-11-06_Ohrmarken_Lagerbestand.xlsx', '2026-12-01')).toBe('2026-11-06')
    expect(stockDateOf('lagerbestand.xlsx', '2026-12-01')).toBe('2026-12-01')
  })

  it('schlägt die längste Reihe aufsteigend vor, einzelne Reste zuletzt', () => {
    const stock = [s('CH99990103'), s('CH88880001'), s('CH99990101'), s('CH99990102')]
    expect(keys(stock)).toEqual(['CH99990101', 'CH99990102', 'CH99990103', 'CH88880001'])
  })

  it('erkennt Reihen bei Rindern trotz Prüfziffer', () => {
    const stock = [s('CH120777700019'), s('CH120999900015'), s('CH120999900023'), s('CH120999900031')]
    expect(keys(stock)).toEqual(['CH120999900015', 'CH120999900023', 'CH120999900031', 'CH120777700019'])
  })

  it('überspringt schon benutzte Marken', () => {
    const stock = [s('CH99990101'), s('CH99990102'), s('CH99990103')]
    expect(keys(stock, ['CH99990101'])).toEqual(['CH99990102', 'CH99990103'])
    expect(keys(stock, ['CH99990101', 'CH99990102', 'CH99990103'])).toEqual([])
  })

  it('gibt unbekannte Nummern zuletzt zurück', () => {
    expect(keys([s('DE12345'), s('CH99990101')])).toEqual(['CH99990101', 'DE12345'])
  })
})

describe('loadTagStock', () => {
  let pg: PGlite
  beforeAll(async () => {
    pg = new PGlite()
    await pg.exec(`
      create table ear_tag_stock (ear_tag text, animal_key text, stock_date date, deleted_at timestamptz);
      create table animals (ear_tag text, deleted_at timestamptz);
      create table birth_offspring (ear_tag text, deleted_at timestamptz);
      create table pedigree (animal_key text, deleted_at timestamptz);
    `)
  }, 60_000) // pglite startet im vollen Testlauf langsam
  afterAll(async () => {
    await pg.close()
  })

  it('ohne Liste kein Stand', async () => {
    expect(await loadTagStock(pg)).toEqual({ free: [], date: null })
  })

  it('zählt nur den neuesten Stand und lässt benutzte Marken aus', async () => {
    await pg.exec(`
      insert into ear_tag_stock values
        ('CH99990100', 'CH99990100', '2026-10-01', null),
        ('CH99990101', 'CH99990101', '2026-11-06', null),
        ('CH99990102', 'CH99990102', '2026-11-06', null),
        ('CH99990103', 'CH99990103', '2026-11-06', null),
        ('CH99990104', 'CH99990104', '2026-11-06', null),
        ('CH99990105', 'CH99990105', '2026-11-06', null);
      insert into animals values ('CH113999901011', null), ('CH99990105', now());
      insert into birth_offspring values ('CH99990102', null);
      insert into pedigree values ('CH99990103', null);
    `)
    expect(await loadTagStock(pg)).toEqual({ free: ['CH99990104', 'CH99990105'], date: '2026-11-06' })
  })
})

describe('Ohrmarken-Vorschläge im Formular', () => {
  const free = ['CH99990201', 'CH99990202', 'CH99990203', 'CH99990204', 'CH99990205', 'CH99990206', 'CH99990207', 'CH99990208']

  it('zeigt die nächsten Marken der Reihe nach, die erste ist die Empfehlung', () => {
    expect(suggestTags(free, [''], 0)).toEqual({ tags: free.slice(0, 6), recommended: free[0], more: free.slice(6) })
  })

  it('Nachkomme 2 sieht die Marke nach der von Nachkomme 1 gewählten, nicht dieselbe', () => {
    expect(suggestTags(free, ['CH 9999 0203', ''], 1).recommended).toBe('CH99990204')
    // Knöpfe bleiben in der Reihenfolge des Vorrats, die übersprungenen davor
    expect(suggestTags(free, ['CH 9999 0203', ''], 1).tags.slice(0, 4)).toEqual(['CH99990201', 'CH99990202', 'CH99990204', 'CH99990205'])
    expect(suggestTags(free, ['CH99990203', ''], 1).tags).not.toContain('CH99990203')
  })

  it('ein offener früherer Nachkomme hält die nächste Marke frei, ein toter nicht', () => {
    expect(suggestTags(free, ['', ''], 1).recommended).toBe('CH99990202')
    expect(suggestTags(free, [null, ''], 1).recommended).toBe('CH99990201')
  })

  it('andere Reihenfolge im Stall: Nachkomme 1 nimmt eine spätere Marke, Nachkomme 2 bekommt die übersprungene nicht als Empfehlung', () => {
    // 1 nimmt 202: Empfehlung für 2 ist 203, 201 bleibt als Knopf davor sichtbar
    const s = suggestTags(free, ['CH99990202', ''], 1)
    expect(s.recommended).toBe('CH99990203')
    expect(s.tags.slice(0, 2)).toEqual(['CH99990201', 'CH99990203'])
  })

  it('eine Marke ausserhalb des Vorrats verschiebt nichts', () => {
    expect(suggestTags(free, ['CH99998888', ''], 1).recommended).toBe('CH99990201')
  })

  it('am Ende des Vorrats beginnt es von vorne, leerer Vorrat ergibt nichts', () => {
    expect(suggestTags(free, ['CH99990208', ''], 1).recommended).toBe('CH99990201')
    expect(suggestTags([], [''], 0)).toEqual({ tags: [], recommended: null, more: [] })
  })
})

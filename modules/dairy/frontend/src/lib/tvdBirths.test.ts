import { describe, expect, it } from 'vitest'
import { ageDays, CATTLE_COLUMNS, COLUMNS, ddmmyyyy, deadlineDays, deadlineTone, lambDetails, lambFields, lambState, lambTabText, reportable, toCsv, toTabText, tvdColumns, type TvdBirth, type TvdLamb } from './tvdBirths'

const lamb = (over: Partial<TvdLamb> = {}): TvdLamb => ({ id: 'l1', ear_tag: 'CH90000101', sex: 'w', stillborn: false, diedUntagged: false, breed: 'MIL', color: 'weiss', birthWeightKg: null, tailLengthCm: null, reportedOn: null, ...over })
const birth = (over: Partial<TvdBirth> = {}): TvdBirth => ({
  id: 'b1',
  birth_date: '2026-03-04',
  dam_ear_tag: 'CH90000001',
  dam_lauf_nr: '12',
  dam_name: null,
  sire: null,
  litter: 2,
  offspring: [lamb(), lamb({ id: 'l2', ear_tag: 'CH90000102', sex: 'm' })],
  ...over,
})

describe('lambState', () => {
  it('open with tag, done once reported', () => {
    expect(lambState(lamb())).toBe('offen')
    expect(lambState(lamb({ reportedOn: '2026-03-10' }))).toBe('gemeldet')
  })
  it('without tag: pending tag, or nothing to report if died before tagging', () => {
    expect(lambState(lamb({ ear_tag: null }))).toBe('ohne_marke')
    expect(lambState(lamb({ ear_tag: null, diedUntagged: true }))).toBe('nicht_noetig')
  })
})

describe('lines for the portal', () => {
  it('has the fields in the order of COLUMNS', () => {
    const f = lambFields(birth(), lamb())
    expect(f).toHaveLength(COLUMNS.length)
    expect(f).toEqual(['04.03.2026', 'CH90000101', 'weiblich', 'MIL', 'weiss', '', '', 'CH90000001', 'unbekannt', 'nein', '2'])
  })
  it('sheep columns follow the portal: colour, weight and tail between breed and dam', () => {
    expect(COLUMNS).toEqual(['Ereignisdatum', 'Ohrmarke', 'Geschlecht', 'Rasse', 'Farbe', 'Gewicht kg', 'Schwanzlänge cm', 'Mutter', 'Vater', 'Totgeburt', 'Wurfgrösse'])
    expect(tvdColumns('sheep')).toBe(COLUMNS)
  })
  it('colour, birth weight and tail length when recorded; colour defaults to weiss', () => {
    const f = lambFields(birth(), lamb({ color: 'schwarzweiss', birthWeightKg: 4.9, tailLengthCm: 22.5 }))
    expect(f.slice(4, 7)).toEqual(['schwarzweiss', '4.9', '22.5'])
    expect(lambFields(birth(), lamb({ color: null }))[4]).toBe('weiss')
  })
  it('cattle: columns as before, without colour, weight and tail length', () => {
    const f = lambFields(birth(), lamb({ color: null, birthWeightKg: 41, tailLengthCm: null }), 'cattle')
    expect(f).toHaveLength(CATTLE_COLUMNS.length)
    expect(f).toEqual(['04.03.2026', 'CH90000101', 'weiblich', 'MIL', 'CH90000001', 'unbekannt', 'nein', '2'])
    expect(toTabText([birth()], 'cattle').split('\n')[0]).toBe(CATTLE_COLUMNS.join('\t'))
    expect(toCsv([birth()], 'cattle')).not.toContain('Farbe')
  })
  it('short details on the page: colour always, weight and tail only when recorded', () => {
    expect(lambDetails(lamb())).toBe('weiss')
    expect(lambDetails(lamb({ birthWeightKg: 4.9, tailLengthCm: 22.5 }))).toBe('weiss · 4.9 kg · 22.5 cm')
    expect(lambDetails(lamb({ color: 'braun', tailLengthCm: 21 }))).toBe('braun · 21 cm')
    expect(lambDetails(lamb({ color: null, birthWeightKg: 40 }), 'cattle')).toBe('')
  })
  it('single line with header for «Zeile kopieren»', () => {
    const t = lambTabText(birth(), lamb({ birthWeightKg: 4.2 })).split('\n')
    expect(t[0]).toBe(COLUMNS.join('\t'))
    expect(t[1].split('\t')[5]).toBe('4.2')
  })
  it('stillborn with a tag is marked as Totgeburt, known sire is used', () => {
    const f = lambFields(birth({ sire: 'CH90000555' }), lamb({ stillborn: true, sex: 'm' }))
    expect(f[2]).toBe('männlich')
    expect(f[8]).toBe('CH90000555')
    expect(f[9]).toBe('ja')
  })
  it('unclear sire (no matching mating) is reported as unbekannt', () => {
    expect(lambFields(birth({ sire: 'CH90000555', sireDoubt: true }), lamb())[8]).toBe('unbekannt')
  })
  it('only open lambs with a tag are listed', () => {
    const b = birth({ offspring: [lamb(), lamb({ id: 'x', reportedOn: '2026-03-09' }), lamb({ id: 'y', ear_tag: null })] })
    expect(reportable(b).map((l) => l.id)).toEqual(['l1'])
    expect(toTabText([b]).split('\n')).toHaveLength(2) // Kopf + 1 Lamm
  })
  it('tab text is empty without open lambs; CSV has a BOM and a header', () => {
    expect(toTabText([birth({ offspring: [lamb({ reportedOn: '2026-03-09' })] })])).toBe('')
    const csv = toCsv([birth()])
    expect(csv.startsWith('﻿Ereignisdatum;Ohrmarke;')).toBe(true)
    expect(csv.split('\r\n')).toHaveLength(3)
  })
  it('quotes cells with a semicolon', () => {
    expect(toCsv([birth({ offspring: [lamb({ breed: 'A;B' })] })])).toContain('"A;B"')
  })
})

describe('dates and deadlines', () => {
  it('formats dd.mm.yyyy', () => expect(ddmmyyyy('2026-03-04')).toBe('04.03.2026'))
  it('counts days and rates the deadline', () => {
    expect(ageDays('2026-03-04', '2026-03-14')).toBe(10)
    expect(deadlineDays('sheep')).toBe(30)
    expect(deadlineTone(10, 30)).toBe('ok')
    expect(deadlineTone(24, 30)).toBe('soon')
    expect(deadlineTone(31, 30)).toBe('over')
  })
})

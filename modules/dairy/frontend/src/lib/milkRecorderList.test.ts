import { describe, expect, it } from 'vitest'
import { RECORDER_LEGEND, recorderCode, recorderInfo, recorderList, weighDecision, type RecorderCard } from './milkRecorderList'

const TODAY = '2026-12-09'
const ewe = (over: Partial<RecorderCard> = {}): RecorderCard => ({ laufNr: '9501', earTag: '99000001', lastBirth: '2026-09-01', lactationStart: '2026-09-01', lastOfficialTest: null, dry: false, nursing: 0, ...over })

describe('weighDecision', () => {
  it('wägt ein melkendes Schaf ab dem 36. Tag nach dem Ablammen', () => {
    // 9.12. − 36 Tage = 3.11., − 35 Tage = 4.11.
    expect(weighDecision(ewe({ lastBirth: '2026-11-03' }), TODAY)).toEqual({ weigh: true, reason: '' })
    expect(weighDecision(ewe({ lastBirth: '2026-11-04' }), TODAY)).toEqual({ weigh: false, reason: '35 Tage seit Ablammung' })
    expect(weighDecision(ewe({ lastBirth: '2026-12-08' }), TODAY).reason).toBe('1 Tag seit Ablammung')
  })

  it('wartet mit saugendem Lamm bis und mit dem 40. Tag', () => {
    // 9.12. − 41 Tage = 29.10., − 40 Tage = 30.10.
    expect(weighDecision(ewe({ lastBirth: '2026-10-29', nursing: 1 }), TODAY)).toEqual({ weigh: true, reason: '' })
    expect(weighDecision(ewe({ lastBirth: '2026-10-30', nursing: 2 }), TODAY)).toEqual({ weigh: false, reason: '40 Tage seit Ablammung, Lamm saugt' })
    expect(weighDecision(ewe({ lastBirth: '2026-11-03', nursing: 1 }), TODAY).weigh).toBe(false)
    expect(weighDecision(ewe({ lastBirth: '2026-10-30' }), TODAY).weigh).toBe(true)
  })

  it('wägt nicht mehr, wenn die letzte Prüfung mit 17 Tagen die 200 Tage erreicht', () => {
    // Ablammung 1.3.: Tag 183 = 31.8., Tag 182 = 30.8.
    expect(weighDecision(ewe({ lastBirth: '2026-03-01', lastOfficialTest: '2026-08-31' }), TODAY)).toEqual({ weigh: false, reason: '200 Tage erreicht' })
    expect(weighDecision(ewe({ lastBirth: '2026-03-01', lastOfficialTest: '2026-08-30' }), TODAY).weigh).toBe(true)
  })

  it('zählt nur Prüfungen der laufenden Laktation', () => {
    expect(weighDecision(ewe({ lastBirth: '2026-09-01', lastOfficialTest: '2026-06-01' }), TODAY).weigh).toBe(true)
  })

  it('wägt trockene Schafe und Tiere ohne Ablammung nicht', () => {
    expect(weighDecision(ewe({ dry: true }), TODAY)).toEqual({ weigh: false, reason: 'trocken' })
    expect(weighDecision(ewe({ lastBirth: null, lactationStart: null }), TODAY)).toEqual({ weigh: false, reason: 'keine Ablammung' })
  })

  it('nimmt ohne erfasste Geburt das Ablammdatum der Milchprüfung', () => {
    expect(weighDecision(ewe({ lastBirth: null, lactationStart: '2026-10-01' }), TODAY).weigh).toBe(true)
  })
})

describe('recorderList', () => {
  const cards = [
    ewe({ laufNr: '9510', earTag: '99000010' }),
    ewe({ laufNr: '992', earTag: '99000002', lastBirth: '2026-12-01' }),
    ewe({ laufNr: null, earTag: '99000099', lastBirth: null, lactationStart: null }),
    ewe({ laufNr: '9502', earTag: '99000003', dry: true }),
  ]

  it('sortiert nach Laufnummer als Zahl und lässt Tiere ohne Ablammung weg', () => {
    const l = recorderList(cards, TODAY)
    expect(l.table.head).toEqual(['Laufnummer', 'TVD-Nr.', 'Letzte Ablammung', 'Wägen', 'Code'])
    expect(l.table.rows).toEqual([
      ['992', '99000002', '01.12.2026', 'nein (8 Tage seit Ablammung)', ''],
      ['9502', '99000003', '01.09.2026', 'nein (trocken)', '5'],
      ['9510', '99000010', '01.09.2026', 'ja', ''],
    ])
    expect(l).toMatchObject({ yes: 1, no: 2, skipped: 1 })
  })

  it('fasst in der Erklärzeile zusammen', () => {
    const info = recorderInfo(recorderList(cards, TODAY))
    expect(info).toMatch(/^Wägen: 1 ja, 2 nein · /)
    expect(info).toContain('bis 35 Tage seit Ablammung (mit saugendem Lamm bis 40)')
  })
})

describe('recorderCode', () => {
  const code = (c: RecorderCard) => recorderCode(c, weighDecision(c, TODAY))

  it('setzt 5 für trockene Schafe', () => {
    expect(code(ewe({ dry: true }))).toBe('5')
    expect(code(ewe({ dry: true, nursing: 1 }))).toBe('5')
  })

  it('setzt 6, wenn gewogen wird, solange ein Lamm saugt', () => {
    expect(code(ewe({ lastBirth: '2026-10-29', nursing: 1 }))).toBe('6')
    // noch nicht gewogen: kein Code
    expect(code(ewe({ lastBirth: '2026-10-30', nursing: 1 }))).toBe('')
  })

  it('lässt den Code sonst leer (7 trägt der Milchwäger von Hand ein)', () => {
    expect(code(ewe())).toBe('')
  })

  it('erklärt alle drei Codes in der Legende', () => {
    expect(RECORDER_LEGEND).toContain('5 = Galt')
    expect(RECORDER_LEGEND).toContain('6 = verstellt')
    expect(RECORDER_LEGEND).toContain('7 = beeinträchtigte Probe')
  })
})

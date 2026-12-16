import { describe, expect, it } from 'vitest'
import { DEFAULT_MILK_RULES, type MilkRules } from '@fmis/tiere/lib/milkRules'
import { RECORDER_LEGEND, recorderCode, recorderInfo, recorderList, weighDecision, type RecorderCard } from './milkRecorderList'
import { milkLight } from './milkLight'

const TODAY = '2026-12-09'
const ewe = (over: Partial<RecorderCard> = {}): RecorderCard => ({ id: over.laufNr ?? '9501', laufNr: '9501', earTag: '99000001', lastBirth: '2026-09-01', lactationStart: '2026-09-01', lastOfficialTest: null, dry: false, nursing: 0, ...over })

describe('weighDecision', () => {
  it('wägt ohne saugendes Lamm ab dem 5. Tag nach dem Ablammen', () => {
    expect(weighDecision(ewe({ lastBirth: '2026-12-04' }), TODAY)).toEqual({ weigh: true, reason: '' })
    expect(weighDecision(ewe({ lastBirth: '2026-12-05' }), TODAY)).toEqual({ weigh: false, reason: '4 Tage seit Ablammung' })
    expect(weighDecision(ewe({ lastBirth: '2026-12-08' }), TODAY).reason).toBe('1 Tag seit Ablammung')
  })

  it('wägt mit saugendem Lamm erst ab dem 40. Tag', () => {
    // 9.12. − 40 Tage = 30.10., − 39 Tage = 31.10.
    expect(weighDecision(ewe({ lastBirth: '2026-10-30', nursing: 1 }), TODAY).weigh).toBe(true)
    expect(weighDecision(ewe({ lastBirth: '2026-10-31', nursing: 2 }), TODAY)).toEqual({ weigh: false, reason: '39 Tage seit Ablammung, Lamm saugt' })
    // gerechnet wird auf den Tag der Wägung
    expect(weighDecision(ewe({ lastBirth: '2026-10-31', nursing: 2 }), '2026-12-10').weigh).toBe(true)
  })

  it('richtet sich nach angepassten Regeln', () => {
    const rules = { ...DEFAULT_MILK_RULES, fromDay: 36, fromDayNursing: 41, standardDays: 0 }
    expect(weighDecision(ewe({ lastBirth: '2026-11-04' }), TODAY, rules).weigh).toBe(false)
    expect(weighDecision(ewe({ lastBirth: '2026-10-30', nursing: 1 }), TODAY, rules).weigh).toBe(false)
    expect(weighDecision(ewe({ lastBirth: '2026-10-29', nursing: 1 }), TODAY, rules).weigh).toBe(true)
    // 0 = keine Obergrenze
    expect(weighDecision(ewe({ lastBirth: '2026-03-01', lastOfficialTest: '2026-08-31' }), TODAY, rules).weigh).toBe(true)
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
    ewe({ laufNr: '992', earTag: '99000002', lastBirth: '2026-12-01', nursing: 1 }),
    ewe({ laufNr: null, earTag: '99000099', lastBirth: null, lactationStart: null }),
    ewe({ laufNr: '9502', earTag: '99000003', dry: true }),
  ]

  it('sortiert nach Laufnummer als Zahl und lässt Tiere ohne Ablammung weg', () => {
    const l = recorderList(cards, TODAY)
    expect(l.table.head).toEqual(['Laufnummer', 'TVD-Nr.', 'Letzte Ablammung', 'Wägen', 'Code'])
    expect(l.table.rows).toEqual([
      ['992', '99000002', '01.12.2026', 'nein (8 Tage seit Ablammung, Lamm saugt)', ''],
      ['9502', '99000003', '01.09.2026', 'nein (trocken)', '5'],
      ['9510', '99000010', '01.09.2026', 'ja', ''],
    ])
    expect(l).toMatchObject({ yes: 1, no: 2, skipped: 1 })
  })

  it('fasst in der Erklärzeile zusammen', () => {
    const info = recorderInfo(recorderList(cards, TODAY), TODAY)
    expect(info).toMatch(/^Wägung am 09\.12\.2026: 1 ja, 2 nein · /)
    expect(info).toContain('ab Tag 5 nach Ablammung, mit saugendem Lamm ab Tag 40, bis 200 Tage geprüft sind')
    expect(info).not.toContain('je nach Tiergruppe')
  })

  it('führt saugende Lämmer gewogener Schafe zum Entfernen auf', () => {
    const list = [...cards, ewe({ laufNr: '9520', earTag: '99000020', lastBirth: '2026-10-20', nursing: 2 }), ewe({ laufNr: '9521', earTag: '99000021', lastBirth: '2026-10-20', nursing: 1 })]
    const lambsOf = (id: string) => (id === '9520' ? ['9900.0031', '9900.0032'] : [])
    const l = recorderList(list, TODAY, DEFAULT_MILK_RULES, lambsOf)
    expect(l.table.head.at(-1)).toBe('Lämmer vorher entfernen')
    expect(l.table.rows.map((r) => [r[0], r[4], r[5]])).toEqual([
      ['992', '', ''],
      ['9502', '5', ''],
      ['9510', '', ''],
      ['9520', '', '9900.0031, 9900.0032'],
      ['9521', '', '1 ohne Ohrmarke'],
    ])
    expect(l.remove.map((c) => c.laufNr)).toEqual(['9520', '9521'])
    // ausgeschaltet: keine Spalte, dafür Code 6
    const off = recorderList(list, TODAY, { ...DEFAULT_MILK_RULES, removeLambs: false }, lambsOf)
    expect(off.remove).toEqual([])
    expect(off.table.rows.find((r) => r[0] === '9520')).toEqual(['9520', '99000020', '20.10.2026', 'ja', '6'])
  })

  it('wendet je Tier die Regeln seiner Gruppe an', () => {
    const early = { ...DEFAULT_MILK_RULES, fromDayNursing: 30, removeLambs: false }
    const list = [ewe({ laufNr: '9530', earTag: '99000030', lastBirth: '2026-11-04', nursing: 1 }), ewe({ laufNr: '9531', earTag: '99000031', lastBirth: '2026-11-04', nursing: 1 })]
    const l = recorderList(list, TODAY, (c) => (c.laufNr === '9530' ? early : DEFAULT_MILK_RULES))
    expect(l.table.rows.map((r) => [r[0], r[3], r[4]])).toEqual([
      ['9530', 'ja', '6'],
      ['9531', 'nein (35 Tage seit Ablammung, Lamm saugt)', ''],
    ])
    expect(l.rules).toHaveLength(2)
    // Erklärzeile: keine Zahl, die nicht für alle gilt
    const info = recorderInfo(l, TODAY)
    expect(info).toContain('ab Tag 5 nach Ablammung, mit saugendem Lamm ab Tag 30–40, bis 200 Tage geprüft sind (je nach Tiergruppe)')
    const open = recorderInfo({ ...l, rules: [DEFAULT_MILK_RULES, { ...DEFAULT_MILK_RULES, standardDays: 0 }] }, TODAY)
    expect(open).toContain('bis 200 Tage geprüft sind (teils ohne Grenze) (je nach Tiergruppe)')
  })
})

describe('recorderCode', () => {
  const code = (c: RecorderCard) => recorderCode(c, weighDecision(c, TODAY))

  it('setzt 5 für trockene Schafe', () => {
    expect(code(ewe({ dry: true }))).toBe('5')
    expect(code(ewe({ dry: true, nursing: 1 }))).toBe('5')
  })

  it('setzt 6 nur, wenn mit saugendem Lamm gewogen wird und es nicht vorher wegkommt', () => {
    const keep = { ...DEFAULT_MILK_RULES, removeLambs: false }
    const c = ewe({ lastBirth: '2026-10-20', nursing: 1 })
    expect(recorderCode(c, weighDecision(c, TODAY, keep), keep)).toBe('6')
    expect(code(c)).toBe('')
    // noch nicht gewogen: kein Code
    const young = ewe({ lastBirth: '2026-11-20', nursing: 1 })
    expect(recorderCode(young, weighDecision(young, TODAY, keep), keep)).toBe('')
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

describe('Ampel und Liste stimmen überein', () => {
  // Alle Laktationstage 0–260, mit und ohne saugendes Lamm, trocken, mehrere Regelsätze
  const sets: MilkRules[] = [
    DEFAULT_MILK_RULES,
    { ...DEFAULT_MILK_RULES, fromDay: 10, fromDayNursing: 36, lightTo: 150 },
    { ...DEFAULT_MILK_RULES, fromDay: 50, fromDayNursing: 40, standardDays: 0 },
  ]
  const dayBefore = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10)

  it('rot heisst «nein», grün heisst «ja» (solange die Laktationstage des Abschlusses nicht geprüft sind)', () => {
    for (const rules of sets)
      for (let day = 0; day <= 260; day++)
        for (const nursing of [0, 1, 2])
          for (const dry of [false, true]) {
            const c = ewe({ lastBirth: dayBefore(day), lactationStart: null, nursing, dry })
            const light = milkLight({ noWeigh: false, dry, day, nursing }, rules)!
            const d = weighDecision(c, TODAY, rules)
            if (light.light === 'rot') expect(d.weigh, `Tag ${day}, ${nursing} Lämmer, trocken ${dry}`).toBe(false)
            if (light.light === 'gruen') expect(d.weigh, `Tag ${day}, ${nursing} Lämmer`).toBe(true)
          }
  })
})

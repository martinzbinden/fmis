import { describe, expect, it } from 'vitest'
import { contentsText, dueInfo, growthInfo, lambCurveTip, meatTip, milkCurvePoints, milkCurveTip, sparkTip, weighingsText } from './cardInfo'
import type { Lamb } from './lambs'
import type { LactationTest } from './herdContext'

const TODAY = '2026-12-16'
const lab = (p: Partial<LactationTest> = {}): LactationTest => ({ date: '2026-11-26', scc: 105, lab: true, milk: 1.8, fat: 6.21, protein: 5.08, lactose: null, urea: null, ...p })

describe('contentsText', () => {
  it('Fett, Eiweiss, Zellzahl und vor wie vielen Tagen', () => {
    const c = contentsText({ lactationStart: '2026-10-01', lastLabTest: lab() }, TODAY)!
    expect(c.text).toBe("F 6.2 · E 5.1 · ZZ 105' · vor 20 T.")
    expect(c.tip[0]).toBe('Prüfung vom 26.11.2026 (vor 20 Tagen)')
    expect(c.tip.some((l) => l.startsWith('Laktose'))).toBe(false)
  })
  it('Laktose und Harnstoff in der Info, wenn vorhanden', () => {
    const c = contentsText({ lactationStart: '2026-10-01', lastLabTest: lab({ lactose: 4.8, urea: 31 }) }, TODAY)!
    expect(c.tip).toContain('Laktose 4.80 %')
    expect(c.tip).toContain('Harnstoff 31 mg/dl')
    expect(c.tip).toContain("Zellzahl 105'000/ml")
  })
  it('ohne Laktation weglassen, laktierend ohne Prüfung sagen', () => {
    expect(contentsText({ lactationStart: null, lastLabTest: null }, TODAY)).toBeNull()
    expect(contentsText({ lactationStart: '2026-12-01', lastLabTest: null }, TODAY)).toMatchObject({ text: 'noch keine Prüfung', missing: true })
  })
})

describe('weighingsText', () => {
  const c = { lactationStart: '2026-10-01', lastBirth: '2026-10-01', lastScc: { value: 105, date: '2026-11-26' }, weighings: 5 }
  const milk = { date: '2026-12-04', kg: 1.4, perMilking: true }
  it('mit «vor x T.», Zellzahl nur ohne Gehalte', () => {
    expect(weighingsText(c, milk, TODAY, false)).toMatchObject({ text: '1.4 kg · vor 12 T.', count: null })
    expect(weighingsText(c, milk, TODAY, true)).toMatchObject({ text: "1.4 kg · vor 12 T. · ZZ 105'", count: '5 W.' })
  })
  it('Wägung der alten Laktation zählt nicht', () => {
    expect(weighingsText(c, { ...milk, date: '2026-09-01' }, TODAY, false)).toMatchObject({ text: 'keine in dieser Laktation', missing: true })
  })
})

describe('dueInfo', () => {
  const base = { sex: 'w' as const, expectedBirth: null, pregnancy: null, lastService: null, lastBirth: '2026-03-01' }
  const service = { date: '2026-10-01', to: null, kind: 'natursprung' as const, sire: null, daysAgo: 76 }
  it('aus der Belegung', () => {
    const d = dueInfo({ ...base, expectedBirth: '2027-02-28', lastService: service }, 'sheep', TODAY)!
    expect(d.text).toBe('28.02.2027 · in 74 T. · belegt')
    expect(d.overdue).toBe(false)
  })
  it('trächtig untersucht, überfällig deutlich', () => {
    const d = dueInfo({ ...base, expectedBirth: '2026-12-10', lastService: { ...service, date: '2026-07-13' }, pregnancy: { result: 'ja', date: '2026-09-01', examiner: null, method: 'ultraschall', weeks: null } }, 'sheep', TODAY)!
    expect(d.text).toBe('10.12. · überfällig 6 T. · trächtig')
    expect(d.overdue).toBe(true)
  })
  it('nur aus der Untersuchung mit Wochen', () => {
    const d = dueInfo({ ...base, pregnancy: { result: 'ja', date: '2026-12-01', examiner: null, method: 'ultraschall', weeks: 10 } }, 'sheep', TODAY)!
    // 150 Tage Tragzeit − 10 Wochen = 80 Tage nach der Untersuchung
    expect(d.date).toBe('2027-02-19')
  })
  it('ohne Grundlage «–», leer untersucht, männlich weg', () => {
    expect(dueInfo(base, 'sheep', TODAY)).toMatchObject({ text: '–', missing: true })
    expect(dueInfo({ ...base, expectedBirth: '2027-02-28', lastService: service, pregnancy: { result: 'nein', date: '2026-11-20', examiner: null, method: null, weeks: null } }, 'sheep', TODAY)?.text).toBe('– (leer)')
    expect(dueInfo({ ...base, sex: 'm' }, 'sheep', TODAY)).toBeNull()
  })

  // Tragzeit nach Vaterrasse (lib/gestationHint.ts): nur Rindvieh, nur wenn der Termin aus der Belegung stammt
  const kb = { date: '2026-03-30', to: null, kind: 'kb' as const, sire: 'Teststier', sireBreed: '60', daysAgo: 261 }
  const longer = { breed: '60', days: 7, mean: 290, n: 4 }
  it('Rindvieh ohne Hinweis: wie bisher', () => {
    const d = dueInfo({ ...base, expectedBirth: '2027-01-07', lastService: kb, gestationShift: null }, 'cattle', TODAY)!
    expect(d.text).toBe('07.01.2027 · in 22 T. · belegt')
    expect(d.tip).toEqual(['Erwartet am 07.01.2027 (in 22 Tagen)', 'Aus der Belegung vom 30.03.2026 + 283 Tage Tragzeit', 'Nur belegt, nicht untersucht'])
    expect(d.shift ?? null).toBeNull()
    expect(dueInfo({ ...base, expectedBirth: '2027-01-07', lastService: kb }, 'cattle', TODAY)!.text).toBe(d.text)
  })
  it('Vaterrasse trägt länger: Klammer nach dem Datum, Termin und Tage bleiben bei 283', () => {
    const d = dueInfo({ ...base, expectedBirth: '2027-01-07', lastService: kb, gestationShift: longer }, 'cattle', TODAY)!
    expect(d.text).toBe('07.01.2027 (+7 T.) · in 22 T. · belegt')
    expect(d).toMatchObject({ date: '2027-01-07', days: 22, overdue: false, likely: '2027-01-14' })
    expect(d.tip).toEqual([
      'Erwartet am 07.01.2027 (in 22 Tagen)',
      'Aus der Belegung vom 30.03.2026 + 283 Tage Tragzeit',
      'Vaterrasse 60: bisher Ø 290 Tage Tragzeit (4 Abkalbungen) – eher um den 14.01.2027',
      'Nur belegt, nicht untersucht',
    ])
    expect(d.shiftNote).toBe(d.tip[2])
  })
  it('Vaterrasse trägt kürzer, überfällig nach 283 Tagen', () => {
    const d = dueInfo({ ...base, expectedBirth: '2026-12-14', lastService: { ...kb, date: '2026-03-06', sireBreed: 'JE' }, gestationShift: { breed: 'JE', days: -5, mean: 278, n: 3 } }, 'cattle', TODAY)!
    expect(d.text).toBe('14.12. (−5 T.) · überfällig 2 T. · belegt')
    expect(d.likely).toBe('2026-12-09')
    expect(d.tip).toContain('Vaterrasse JE: bisher Ø 278 Tage Tragzeit (3 Abkalbungen) – eher um den 09.12.2026')
  })
  it('Termin aus der Untersuchung mit Wochen: kein Hinweis', () => {
    const d = dueInfo({ ...base, lastService: null, gestationShift: longer, pregnancy: { result: 'ja', date: '2026-12-01', examiner: null, method: 'ultraschall', weeks: 30 } }, 'cattle', TODAY)!
    expect(d.text).not.toContain('(')
    expect(d.shift ?? null).toBeNull()
  })
  it('Schafe unverändert, auch wenn ein Hinweis mitkäme', () => {
    const d = dueInfo({ ...base, expectedBirth: '2027-02-28', lastService: service, gestationShift: longer }, 'sheep', TODAY)!
    expect(d.text).toBe('28.02.2027 · in 74 T. · belegt')
    expect(d.tip).toHaveLength(3)
    expect(d.shift ?? null).toBeNull()
  })
})

const lamb = (p: Partial<Lamb> = {}): Lamb => ({
  key: 'o1',
  offspringId: 'o1',
  animalId: 'a1',
  earTag: 'CH113999990101',
  lauf_nr: '901',
  name: null,
  sex: 'w',
  birthDate: '2026-11-01',
  ageDays: 45,
  damId: 'd1',
  litter: 2,
  litterIndex: 1,
  reportedAt: null,
  birthWeight: 4,
  weights: [],
  gainPerDay: null,
  birthEstimate: null,
  gainEstimated: null,
  weanDate: null,
  nursing: true,
  bucketFrom: null,
  suckling: true,
  ...p,
})
const limits = { good: 250, low: 150 }

describe('growthInfo / lambCurveTip', () => {
  it('noch nicht gewogen', () => {
    expect(growthInfo(lamb(), TODAY, limits)).toMatchObject({ text: 'noch nicht gewogen', weighed: false })
  })
  it('letzte Wägung, Zunahme mit Ampel und letzter Abschnitt', () => {
    const l = lamb({ weights: [{ date: '2026-11-21', kg: 9 }, { date: '2026-12-13', kg: 13.4 }], gainPerDay: 223 })
    const g = growthInfo(l, TODAY, limits)
    expect(g.text).toBe('13.4 kg · vor 3 T.')
    expect(g).toMatchObject({ gain: 223, gainEstimated: false, gainSince: 'geburt', level: 'mittel' })
    expect(g.last).toMatchObject({ gain: 200, days: 22, level: 'mittel' })
    const t = lambCurveTip(l, TODAY)
    expect(t.rows).toEqual([
      { label: 'Letztes Gewicht', value: '13.4 kg (13.12.)' },
      { label: 'Letzter Abschnitt', value: '200 g/Tag (22 T.)' },
      { label: 'Seit Geburt', value: '223 g/Tag' },
      { label: 'Geburtsgewicht', value: '4.0 kg' },
    ])
    expect(t.note).toBeUndefined()
  })
  it('geschätzt mit ≈ gekennzeichnet', () => {
    const est = { kg: 4.5, source: 'alle' as const, n: 12 }
    const l = lamb({ birthWeight: null, birthEstimate: est, weights: [{ date: '2026-11-21', kg: 9.5 }], gainEstimated: { gain: 250, basis: 'geschaetzt', fromDate: '2026-11-01', fromKg: 4.5, estimate: est } })
    const g = growthInfo(l, TODAY, limits)
    expect(g).toMatchObject({ gain: 250, gainEstimated: true, level: 'gut', last: null })
    const t = lambCurveTip(l, TODAY)
    expect(t.rows.find((r) => r.label === 'Geburtsgewicht')?.value).toBe('≈ 4.5 kg')
    expect(t.rows.find((r) => r.label === 'Seit Geburt')?.value).toBe('≈ 250 g/Tag')
    expect(t.note).toMatch(/geschätzt/)
  })
})

describe('milkCurvePoints / milkCurveTip', () => {
  const series = [
    { date: '2026-09-20', kg: 2, perMilking: false },
    { date: '2026-10-11', kg: 1.2, perMilking: true },
    { date: '2026-11-01', kg: 2.1, perMilking: false },
    { date: '2026-11-01', kg: 0.9, perMilking: true },
    { date: '2026-12-01', kg: 0.8, perMilking: true },
  ]
  it('nur diese Laktation, Milchwägung × Melkungen, am selben Tag gilt die Prüfung', () => {
    const p = milkCurvePoints(series, '2026-10-01', 2)
    expect(p).toEqual([
      { date: '2026-10-11', dim: 10, kg: 2.4, official: false },
      { date: '2026-11-01', dim: 31, kg: 2.1, official: true },
      { date: '2026-12-01', dim: 61, kg: 1.6, official: false },
    ])
    const t = milkCurveTip(p, TODAY)
    expect(t.rows).toEqual([
      { label: 'Letzte', value: '1.6 kg (Tag 61, 01.12.)' },
      { label: 'Höchste', value: '2.4 kg (Tag 10)' },
      { label: 'Schnitt', value: '2.0 kg' },
      { label: 'Anzahl', value: '1 Prüf. · 2 Wäg.' },
    ])
  })
  it('ohne Laktation oder Wägungen keine Punkte', () => {
    expect(milkCurvePoints(series, null, 1)).toEqual([])
    expect(milkCurvePoints(undefined, '2026-10-01', 1)).toEqual([])
  })
})

describe('sparkTip / meatTip', () => {
  it('die letzten 6 Laktationen, laufende gekennzeichnet', () => {
    const levels = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ lactation_number: n, level: 1 + n / 100, running: n === 7, tests: 5 }))
    const t = sparkTip(levels, [{ lactation_number: 7, scc: 180, tests: 3 }])
    expect(t.rows).toHaveLength(6)
    expect(t.rows[0].label).toBe('2.')
    expect(t.rows[5]).toEqual({ label: '7. (läuft)', value: "107 % · ZZ 180'" })
    expect(t.rows[4].value).toBe('106 % · ZZ –')
  })
  it('Fleischwert mit Klasse, Gewicht und Grenzen', () => {
    const t = meatTip({ band: 'schaf', kind: 'Schaf', ageDays: 2000, kg: 27, pricePerKg: 6.3, gross: 170.1, net: 158.9 }, [{ key: 'aue', label: 'Aue', net: 210, title: 'schwere Aue' }], 330)
    expect(t.rows).toEqual([
      { label: 'Wert', value: '≈ 159 Fr.' },
      { label: 'Klasse', value: 'Schaf' },
      { label: 'Gewicht', value: 'ca. 27 kg SG' },
      { label: 'schwere Aue', value: '210 Fr.' },
    ])
    expect(t.note).toBe('Skala 0–330 Fr.')
  })
})

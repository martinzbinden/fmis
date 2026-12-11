import { describe, expect, it } from 'vitest'
import { accessIndex, type AccessInput } from './outdoorAccess'
import { checkedUntil, daysText, formatDays, isoWeekday, laufhofReminder, monthPlan, parseDays, planWarning, scheduleDays } from './laufhofPlan'
import type { HerdGroup, HerdLaufhof, HerdStay } from '../types'

// Februar 2027: 28 Tage, beginnt am Montag. Di/Do/Sa = 12 Tage, Vorgabe 13 → ein Ergänzungstag nötig.
const base = { updated_at: '2027-01-01T00:00:00Z', deleted_at: null }
const g = (id: string, days: string | null, extra: string | null = null, checked: string | null = null): HerdGroup => ({
  id,
  name: id,
  species: 'rinder',
  milking: false,
  active: true,
  sort_order: 0,
  notes: null,
  laufhof_days: days,
  laufhof_extra_days: extra,
  laufhof_checked_until: checked,
  ...base,
})
const stay = (id: string, group_id: string, slot: 'stall' | 'weide', place: string, from: string, to: string | null = null): HerdStay => ({
  id,
  group_id,
  slot,
  location_id: slot === 'stall' ? place : null,
  parcel_id: slot === 'weide' ? place : null,
  day_only: false,
  from_date: from,
  to_date: to,
  notes: null,
  ...base,
})
const lh = (group_id: string, dates: string[]): HerdLaufhof[] => dates.map((d) => ({ id: `${group_id}-${d}`, group_id, entry_date: d, notes: null, ...base }))
const feb = (...days: number[]) => days.map((d) => `2027-02-${String(d).padStart(2, '0')}`)

function setup(groups: HerdGroup[], laufhof: HerdLaufhof[], extraStays: HerdStay[] = []) {
  const input: AccessInput = {
    groups,
    // «offen»: Stall mit ständigem Laufhof; «dunkel»: bis 19.2. im Stall ohne Laufhof, danach im Kuhstall
    stays: [
      ...groups.map((x) =>
        x.id === 'dunkel'
          ? stay(`s-${x.id}`, x.id, 'stall', 'dunkelstall', '2026-11-01', '2027-02-19')
          : stay(`s-${x.id}`, x.id, 'stall', x.id === 'offen' ? 'offenstall' : 'kuhstall', '2026-11-01'),
      ),
      ...groups.filter((x) => x.id === 'dunkel').map((x) => stay(`s2-${x.id}`, x.id, 'stall', 'kuhstall', '2027-02-20')),
      ...extraStays,
    ],
    members: [],
    counts: groups.map((x) => ({ id: `c-${x.id}`, group_id: x.id, category: 'kuehe', count: 10, from_date: '2026-11-01', to_date: null, notes: null, ...base })),
    locations: [
      { id: 'kuhstall', laufhof: 'zeitweise' },
      { id: 'offenstall', laufhof: 'staendig' },
      { id: 'dunkelstall', laufhof: 'keiner' },
    ],
    laufhof,
  }
  return accessIndex(input)
}

describe('Wochentage', () => {
  it('liest und schreibt das Format', () => {
    expect(parseDays('6, 2,4,9,x,2')).toEqual([2, 4, 6])
    expect(parseDays(null)).toEqual([])
    expect(formatDays([6, 2, 4])).toBe('2,4,6')
    expect(formatDays([])).toBeNull()
    expect(daysText('2,4,6')).toBe('Di, Do, Sa')
    expect(isoWeekday('2027-02-01')).toBe(1)
    expect(isoWeekday('2027-02-07')).toBe(7)
  })
})

describe('scheduleDays', () => {
  it('nur offene Schema-Tage im Stall mit zeitweisem Laufhof, nicht auf der Weide', () => {
    const kuehe = g('kuehe', '2,4,6')
    const idx = setup([kuehe], lh('kuehe', feb(4)), [stay('w', 'kuehe', 'weide', 'parz', '2027-02-06', '2027-02-06')])
    expect(scheduleDays(idx, kuehe, '2027-02-01', '2027-02-10').map((d) => d.date)).toEqual(feb(2, 9))
  })
})

describe('monthPlan', () => {
  it('ein Ergänzungstag, zuerst ab heute', () => {
    const kuehe = g('kuehe', '2,4,6', '3')
    const idx = setup([kuehe], lh('kuehe', feb(2, 4, 6, 9)))
    const p = monthPlan(idx, kuehe, '2027-02', '2027-02-10')!
    expect(p).toMatchObject({ target: 13, recorded: 4, assumed: 8, projected: 12, missing: 0 })
    expect(p.supplements).toEqual([{ date: '2027-02-10', kind: 'ergaenzung' }])
  })

  it('kein Ergänzungstag mehr ab heute: der letzte vergangene', () => {
    const kuehe = g('kuehe', '2,4,6', '3')
    const idx = setup([kuehe], lh('kuehe', feb(2, 4, 6, 9, 11, 13, 16, 18, 20, 23, 25)))
    const p = monthPlan(idx, kuehe, '2027-02', '2027-02-26')!
    expect(p.projected).toBe(12)
    expect(p.supplements).toEqual([{ date: '2027-02-24', kind: 'ergaenzung' }])
  })

  it('genügt das Schema, keine Zusatztage', () => {
    // Dezember 2026: Di/Do/Sa = 14 Tage
    const kuehe = g('kuehe', '2,4,6', '3')
    const idx = setup([kuehe], [])
    const p = monthPlan(idx, kuehe, '2026-12', '2026-12-01')!
    expect(p.projected).toBe(14)
    expect(p.supplements).toEqual([])
    expect(planWarning(p, true, null)).toBeNull()
  })

  it('ohne Ergänzungstage weitere Tage als Zusatztag', () => {
    const rinder = g('rinder', '1,3,4')
    const idx = setup([rinder], [])
    const p = monthPlan(idx, rinder, '2027-02', '2027-02-01')!
    expect(p.projected).toBe(12)
    expect(p.supplements).toEqual([{ date: '2027-02-02', kind: 'zusatz' }])
    expect(planWarning(p, true, null)).toBe('knapp')
  })

  it('Ergänzungstage zuerst, dann Zusatztage; verfehlt, wenn auch alles nicht reicht', () => {
    const kuehe = g('kuehe', '6', '3')
    const idx = setup([kuehe], [])
    const p = monthPlan(idx, kuehe, '2027-02', '2027-02-01')!
    // Sa = 4, Vorgabe 13 → 4 Mittwoche, dann 5 weitere Tage
    expect(p.supplements.filter((s) => s.kind === 'ergaenzung').map((s) => s.date)).toEqual(feb(3, 10, 17, 24))
    expect(p.supplements.filter((s) => s.kind === 'zusatz')).toHaveLength(5)
    expect(p.missing).toBe(0)
    // bis 19.2. ohne Laufhof: vom 20. an höchstens 9 Tage
    const dunkel = g('dunkel', '6', '3')
    const p2 = monthPlan(setup([dunkel], []), dunkel, '2027-02', '2027-02-20')!
    expect(p2.missing).toBe(13 - 9)
    expect(planWarning(p2, true, null)).toBe('verfehlt')
  })

  it('Sommer: keine Rechnung', () => {
    const kuehe = g('kuehe', '2,4,6', '3')
    expect(monthPlan(setup([kuehe], []), kuehe, '2027-06', '2027-06-01')).toBeNull()
  })

  it('Laufhof ständig zählt von selbst, auch im Rest des Monats', () => {
    const offen = g('offen', null)
    const p = monthPlan(setup([offen], []), offen, '2027-02', '2027-02-10')!
    expect(p.recorded).toBe(28)
    expect(p.supplements).toEqual([])
  })
})

describe('laufhofReminder', () => {
  const today = '2027-02-10'

  it('erinnert mit Schema-Tagen und nötigem Ergänzungstag', () => {
    const kuehe = g('kuehe', '2,4,6', '3', '2027-02-05')
    const laufhof = lh('kuehe', feb(2, 4))
    const r = laufhofReminder(setup([kuehe], laufhof), kuehe, laufhof, today)!
    expect(r.from).toBe('2027-02-06')
    expect(r.days).toEqual([
      { date: '2027-02-06', kind: 'schema' },
      { date: '2027-02-09', kind: 'schema' },
      { date: '2027-02-10', kind: 'ergaenzung' },
    ])
  })

  it('keine Erinnerung innert 2 Tagen vor gestern', () => {
    const kuehe = g('kuehe', '2,4,6', '3', '2027-02-07')
    expect(laufhofReminder(setup([kuehe], []), kuehe, [], today)).toBeNull()
  })

  it('ohne Datum zählt der letzte Laufhofgang', () => {
    const kuehe = g('kuehe', '2,4,6')
    const laufhof = lh('kuehe', feb(2, 4))
    expect(checkedUntil(kuehe, laufhof, today)).toBe('2027-02-04')
    const r = laufhofReminder(setup([kuehe], laufhof), kuehe, laufhof, today)!
    expect(r.from).toBe('2027-02-05')
    expect(r.days.map((d) => d.date)).toEqual(feb(6, 9))
  })

  it('nur Gruppen mit Schema, aktiv, im Stall mit zeitweisem Laufhof', () => {
    const ohne = g('ohne', null)
    expect(laufhofReminder(setup([ohne], []), ohne, [], today)).toBeNull()
    const inaktiv = { ...g('kuehe', '2,4,6'), active: false }
    expect(laufhofReminder(setup([inaktiv], []), inaktiv, [], today)).toBeNull()
    const offen = g('offen', '2,4,6')
    expect(laufhofReminder(setup([offen], []), offen, [], today)).toBeNull()
  })

  it('heute nur, wenn Schema- oder Ergänzungstag', () => {
    // Do 11.2.: Schema-Tag
    const kuehe = g('kuehe', '2,4,6', null, '2027-02-06')
    const r = laufhofReminder(setup([kuehe], []), kuehe, [], '2027-02-11')!
    expect(r.days.map((d) => d.date)).toEqual(feb(9, 11))
    // Fr 12.2.: kein Schema-Tag → nicht vorgeschlagen
    const r2 = laufhofReminder(setup([kuehe], []), kuehe, [], '2027-02-12')!
    expect(r2.days.map((d) => d.date)).toEqual(feb(9, 11))
  })
})

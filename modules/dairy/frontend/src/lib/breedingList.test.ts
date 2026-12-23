import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import { migrations } from '../db/pglite'
import { serviceDue } from './board'
import { breedingSummary, buildBreedingList, heatWindow, loadBreeding, openText, restText, type BreedingAnimal, type BreedingCheck, type BreedingInput, type BreedingList, type BreedingMating } from './breedingList'
import { DEFAULT_STALL_RULES } from './stallRules'
import { addDays } from './format'

const TODAY = '2026-11-20'
const cattle = DEFAULT_STALL_RULES.cattle
const ago = (n: number) => addDays(TODAY, -n)
const animal = (id: string, birthDate: string | null = '2020-01-01', p: Partial<BreedingAnimal> = {}): BreedingAnimal => ({ id, ear_tag: `CH99990000${id.padStart(4, '0')}`, lauf_nr: id, name: null, birthDate, choice: null, mark: null, ...p })
const mating = (animal_id: string, service_date: string, service_to: string | null = null, p: Partial<BreedingMating> = {}): BreedingMating => ({ animal_id, service_date, service_to, kind: 'kb', sire_name: 'Teststier', sire_breed: null, ...p })
const birth = (dam_id: string, birth_date: string) => ({ dam_id, birth_date, conception_date: null })
const check = (animal_id: string, check_date: string, result: BreedingCheck['result']): BreedingCheck => ({ animal_id, check_date, result, recorded_at: `${check_date}T10:00:00Z`, examiner: null, method: null, weeks: null })

const build = (p: Partial<BreedingInput>, o: Partial<Parameters<typeof buildBreedingList>[1]> = {}): BreedingList =>
  buildBreedingList({ animals: [], matings: [], births: [], checks: [], ...p }, { species: 'cattle', today: TODAY, rules: cattle, rulesOf: () => cattle, ...o })
const ids = (l: { animal: { id: string } }[]) => l.map((e) => e.animal.id)
const count = (l: BreedingList) => l.due.length + l.soon.length + l.heat.length + l.overdue.length + l.check.length + l.mated.length + l.excluded.length + l.rest.young + l.rest.fresh + l.rest.open
const fmt = (iso: string) => iso

describe('Zu besamen und bald', () => {
  // Solldatum Rind: Geburt + 24 Monate − 283 Tage; heute für Geburt am 30.08.2025
  it('Rinder nach Erstkalbealter, Kühe nach Laktationstag, längst Überfällige zuerst', () => {
    const l = build({
      animals: [animal('1', '2025-08-30'), animal('2', '2025-02-20'), animal('3', '2025-10-01'), animal('4', '2026-05-01'), animal('5'), animal('6'), animal('7')],
      births: [birth('5', ago(92)), birth('6', ago(35)), birth('7', ago(20))],
    })
    expect(ids(l.due)).toEqual(['2', '5', '1'])
    // Tag 45 der Kuh 6 in 10 Tagen, Rind 3 in rund einem Monat; Kuh 7 erst in 25 Tagen (Kühe: 14 Tage Vorlauf)
    expect(ids(l.soon)).toEqual(['6', '3'])
    expect(l.rest).toEqual({ young: 1, fresh: 1, open: 0 })
    expect(count(l)).toBe(l.total)
    expect(restText(l.rest, 'cattle')).toBe('1 noch zu jung, 1 kurz nach der Abkalbung')
  })
  it('Texte', () => {
    const l = build({ animals: [animal('2', '2025-02-20'), animal('5'), animal('6')], births: [birth('5', ago(92)), birth('6', ago(35))], matings: [mating('5', ago(40)), mating('5', ago(30))], checks: [check('5', ago(2), 'nein')] })
    expect(openText(l.due[0], 'cattle', fmt)).toBe('21 Monate · seit 191 Tagen fällig · kalbt frühestens mit 30 Monaten')
    expect(openText(l.due[1], 'cattle', fmt)).toBe(`Laktationstag 92 · seit 47 Tagen fällig · bisher 2 Besamungen · leer untersucht am ${ago(2)}`)
    expect(openText(l.soon[0], 'cattle', fmt)).toBe(`Laktationstag 35 · ab ${addDays(TODAY, 10)} (in 10 Tagen)`)
    expect(breedingSummary(l)).toBe('3 Tiere: 2 zu besamen · 1 bald')
  })
  it('Mast und «schlachten» stehen unter «nicht vorgesehen», «leben» nicht', () => {
    const l = build({ animals: [animal('1', '2024-06-01', { choice: 'mast' }), animal('2', '2020-01-01', { mark: 'schlachten' }), animal('3', '2020-01-01', { mark: 'leben' })], births: [birth('2', ago(100)), birth('3', ago(100))] })
    expect(l.excluded.map((e) => e.excluded)).toEqual(['mast', 'schlachten'])
    expect(ids(l.due)).toEqual(['3'])
  })
  it('Regel der Gruppe gilt je Tier, 0 schaltet aus', () => {
    const l = build({ animals: [animal('1'), animal('2'), animal('3')], births: ['1', '2', '3'].map((x) => birth(x, ago(60))) }, { rulesOf: (id) => ({ ...cattle, besamenAbTage: id === '1' ? 45 : id === '2' ? 70 : 0 }) })
    expect([ids(l.due), ids(l.soon), l.rest.open]).toEqual([['1'], ['2'], 1])
  })
  it('gleiche Tiere wie «zu besamen» im Dashboard', () => {
    const animals = [animal('1', '2025-02-20'), animal('2'), animal('3'), animal('4', null), animal('5', '2020-01-01', { mark: 'schlachten' })]
    const births = [birth('2', ago(100)), birth('3', ago(100)), birth('5', ago(100))]
    const l = build({ animals, births, matings: [mating('3', ago(60))] })
    const dash = animals.filter((a) => {
      const lastBirth = births.find((b) => b.dam_id === a.id)?.birth_date ?? null
      const lastService = a.id === '3' ? { date: ago(60), to: null, kind: 'kb' as const, sire: null, daysAgo: 60 } : null
      return serviceDue({ sex: 'w', choice: a.choice, cullMark: a.mark, birthDate: a.birthDate, lastBirth, lastService, pregnancy: null }, cattle, TODAY)
    })
    expect(ids(l.due).sort()).toEqual(dash.map((a) => a.id))
  })
})

describe('Belegte Tiere', () => {
  it('Brunst beobachten: 1. und 2. Zyklus ± 3 Tage, nur ohne Untersuchung und nur an einem Tag belegt', () => {
    const tage = [17, 18, 24, 25, 39, 45, 46]
    const l = build({ animals: tage.map((t) => animal(String(t))), matings: tage.map((t) => mating(String(t), ago(t))) })
    expect(ids(l.heat).sort()).toEqual(['18', '24', '39', '45'])
    expect(ids(l.check)).toEqual(['46'])
    expect(heatWindow(ago(30), TODAY, 'cattle')).toEqual({ from: addDays(TODAY, 9), to: addDays(TODAY, 15) })
    expect(heatWindow(ago(46), TODAY, 'cattle')).toBeNull()
    const other = build({ animals: [animal('1'), animal('2')], matings: [mating('1', ago(21), ago(10)), mating('2', ago(21))], checks: [check('2', ago(1), 'unsicher')] })
    expect(other.heat).toEqual([])
  })
  it('Termin vorbei ohne Geburt: überfällig, auch nach mehr als 14 Tagen; nicht nach «leer» oder Geburt', () => {
    const m = ['1', '2', '3', '4'].map((x) => mating(x, ago(283 + 26)))
    const l = build({ animals: ['1', '2', '3', '4'].map((x) => animal(x)), matings: m, checks: [check('1', ago(200), 'ja'), check('2', ago(200), 'nein')], births: [birth('3', ago(28)), birth('2', ago(400))] })
    expect(ids(l.overdue)).toEqual(['1', '4'])
    expect(l.overdue[0]).toMatchObject({ status: 'traechtig', expected: ago(26) })
    expect(ids(l.due)).toEqual(['2'])
  })
  it('Ende des Zeitraums zählt für «überfällig»', () => {
    const l = build({ animals: [animal('1')], matings: [mating('1', ago(300), ago(270))] })
    expect(l.overdue).toEqual([])
  })
  it('untersuchen ab Tag 40, unsicher bleibt offen, trächtig nicht; Rest nach Termin', () => {
    const l = build({
      animals: ['1', '2', '3', '4', '5'].map((x) => animal(x)),
      matings: [mating('1', ago(60)), mating('2', ago(100)), mating('3', ago(90)), mating('4', ago(5))],
      checks: [check('2', ago(20), 'unsicher'), check('3', ago(30), 'ja'), check('5', ago(3), 'ja')],
    })
    expect(ids(l.check)).toEqual(['2', '1'])
    // ohne erfasste Belegung trächtig: ohne Termin zuletzt
    expect(ids(l.mated)).toEqual(['3', '4', '5'])
    expect(l.mated[2]).toMatchObject({ status: 'traechtig', expected: null })
    expect(count(l)).toBe(5)
    expect(breedingSummary(l)).toBe('5 Tiere: 3 belegt · 2 trächtig')
  })
  it('nur Tiere des gewählten Stalls', () => {
    const l = build({ animals: [animal('1'), animal('2')], births: [birth('1', ago(90)), birth('2', ago(90))] }, { include: (id) => id === '2' })
    expect([l.total, ids(l.due)]).toEqual([1, ['2']])
  })
})

describe('Schafe', () => {
  it('ohne Regeln: nur belegte, der Rest wird gezählt', () => {
    const rules = DEFAULT_STALL_RULES.sheep
    const l = build({ animals: [animal('1'), animal('2'), animal('3', ago(60)), animal('4')], matings: [mating('1', ago(17)), mating('4', ago(60), ago(40))] }, { species: 'sheep', rules, rulesOf: () => rules })
    expect([l.due, l.soon, l.heat, l.excluded]).toEqual([[], [], [], []])
    expect(ids(l.check)).toEqual(['4'])
    expect(ids(l.mated)).toEqual(['1'])
    expect(l.rest).toEqual({ young: 1, fresh: 0, open: 1 })
  })
})

describe('Laden', () => {
  it('aktive weibliche Tiere mit Belegungen, Untersuchungen und Markierung der Ausmerzliste', async () => {
    const pg = new PGlite()
    for (const m of migrations) await pg.exec(m.sql)
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    for (const [n, sex, status] of [[1, 'w', 'aktiv'], [2, 'm', 'aktiv'], [3, 'w', 'abgegangen'], [4, null, 'aktiv']] as const)
      await pg.query('insert into animals (id, ear_tag, lauf_nr, birth_date, sex, status) values ($1, $2, $3, $4, $5, $6)', [id(n), `CH9999000${n}`, String(n), '2025-02-20', sex, status])
    await pg.query("insert into matings (id, animal_id, service_date, kind, seq, source, import_key, sire_name) values ($1, $2, '2026-10-30', 'kb', 1, 'manual', 'x', 'Teststier')", [id(11), id(1)])
    await pg.query("insert into pregnancy_checks (id, animal_id, check_date, result, source, recorded_at) values ($1, $2, '2026-11-18', 'nein', 'manual', now())", [id(12), id(1)])
    await pg.query("insert into culling_marks (id, animal_id, mark, marked_on) values ($1, $2, 'schlachten', '2026-11-01')", [id(13), id(4)])
    const input = await loadBreeding(pg, 'cattle')
    expect(input.animals.map((a) => [a.id, a.birthDate, a.mark]).sort()).toEqual([[id(1), '2025-02-20', null], [id(4), '2025-02-20', 'schlachten']])
    const l = build(input)
    expect(l.due[0]).toMatchObject({ animal: { id: id(1) }, services: 1, emptyOn: '2026-11-18' })
    expect(ids(l.excluded)).toEqual([id(4)])
  }, 60000)
})

import { describe, expect, it } from 'vitest'
import { buildBreedingList, type BreedingInput } from './breedingList'
import { addDays } from './format'
import { agendaSection, buildAgenda, dueNowCount, previewText, type AgendaInput, type AgendaSection } from './stallAgenda'
import { DEFAULT_STALL_RULES } from './stallRules'

const TODAY = '2026-11-20'
const cattle = DEFAULT_STALL_RULES.cattle
const ago = (n: number) => addDays(TODAY, -n)
const ref = (id: string) => ({ id, ear_tag: `CH99990000${id.padStart(4, '0')}`, lauf_nr: id, name: null })
const animal = (id: string) => ({ ...ref(id), birthDate: '2020-01-01', choice: null, mark: null })
const mating = (animal_id: string, service_date: string, service_to: string | null = null) => ({ animal_id, service_date, service_to, kind: 'kb' as const, sire_name: null, sire_breed: null })
const breeding = (p: Partial<BreedingInput>) => buildBreedingList({ animals: [], matings: [], births: [], checks: [], ...p }, { species: 'cattle', today: TODAY, rules: cattle, rulesOf: () => cattle })
const agenda = (p: Partial<AgendaInput>) => buildAgenda({ breeding: breeding({}), hints: [], reminders: [], withdrawals: [], ...p }, TODAY)
const flat = (s: AgendaSection[]) => s.flatMap((x) => x.groups.map((g) => `${x.key}:${g.kind}:${g.items.map((i) => i.key).join(',')}`))

describe('Termine', () => {
  it('Abschnitte', () => {
    expect([-1, 0, 1, 7, 8, 14, 15].map((n) => agendaSection(addDays(TODAY, n), TODAY))).toEqual(['ueberfaellig', 'heute', 'woche', 'woche', 'spaeter', 'spaeter', null])
    expect(agenda({})).toEqual([])
  })
  it('besamen: am Solldatum «heute», ab dem Tag danach überfällig, eine Zeile je Art', () => {
    const tage = [46, 45, 40, 33, 20, 90]
    const s = agenda({ breeding: breeding({ animals: tage.map((t) => animal(String(t))), births: tage.map((t) => ({ dam_id: String(t), birth_date: ago(t) })) }) })
    expect(flat(s)).toEqual(['ueberfaellig:besamen:90,46', 'heute:besamen:45', 'woche:besamen:40', 'spaeter:besamen:33'])
  })
  it('Brunst: laufendes Fenster heute, geht vor Untersuchen; künftiges am ersten Tag', () => {
    const s = agenda({ breeding: breeding({ animals: ['21', '42', '30', '60'].map(animal), matings: ['21', '42', '30', '60'].map((t) => mating(t, ago(Number(t)))) }) })
    expect(flat(s)).toEqual(['ueberfaellig:untersuchen:60', 'heute:brunst:21,42', 'spaeter:brunst:30', 'spaeter:untersuchen:30'])
    expect(dueNowCount(s)).toBe(3)
    expect(dueNowCount(s, ['brunst'])).toBe(2)
  })
  it('Geburt: überfällig ohne Untersuchen und Trockenstellen, laufender Zeitraum heute', () => {
    const b = breeding({ animals: ['1', '2', '3'].map(animal), matings: [mating('1', ago(309)), mating('2', ago(290), ago(280)), mating('3', ago(273))] })
    const dry = { kind: 'trockenstellen' as const, items: ['1', '3'].map((id) => ({ key: id, lamb: null, animal: ref(id), due: ago(50) })) }
    const s = agenda({ breeding: b, hints: [dry] }).map((x) => ({ ...x, groups: x.groups.filter((g) => g.kind !== 'untersuchen') })).filter((x) => x.groups.length)
    expect(flat(s)).toEqual(['ueberfaellig:geburt:1', 'ueberfaellig:trockenstellen:3', 'heute:geburt:2', 'spaeter:geburt:3'])
    expect(flat(agenda({ breeding: b })).some((x) => x.includes('untersuchen') && /[:,]1(,|$)/.test(x))).toBe(false)
  })
  it('Pendenzen und Ende der Absetzfrist; mehr als 14 Tage voraus fehlt', () => {
    const rem = (id: string, due_date: string) => ({ ...ref('9'), id, animal_id: '9', case_id: null, due_date, title: 'Kontrolle', exited: false })
    const s = agenda({ reminders: [rem('p1', ago(2)), rem('p2', addDays(TODAY, 3)), rem('p3', addDays(TODAY, 30))], withdrawals: [{ ...ref('8'), until: TODAY }] })
    expect(flat(s)).toEqual(['ueberfaellig:pendenz:p1', 'heute:absetzfrist:8', 'woche:pendenz:p2'])
    expect(s[0].groups[0].items[0]).toMatchObject({ title: 'Kontrolle', animal: { id: '9' } })
  })
  it('Vorschau der Nummern', () => {
    const items = ['1', '2', '3', '4', '5', '6'].map((id) => ({ key: id, animal: ref(id), lamb: null, due: TODAY }))
    expect(previewText(items)).toBe('1, 2, 3, 4 +2')
    expect(previewText([{ key: 'x', animal: { ...ref('7'), lauf_nr: null, ear_tag: 'CH99990130' }, lamb: null, due: TODAY }])).toBe('0130')
  })
})

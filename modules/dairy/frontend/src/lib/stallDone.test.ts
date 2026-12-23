import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import { migrations } from '../db/pglite'
import type { Species } from './fertility'
import { addDays, fmtDate } from './format'
import { buildDoneItems, doneDays, donePreview, groupSummary, lastRound, loadStallDone, matingDay, type DoneInput, type DoneItem, type DoneView } from './stallDone'

const TODAY = '2026-11-20'
const ago = (n: number) => addDays(TODAY, -n)
const FROM = ago(14)
const EMPTY: DoneInput = { animals: [], births: [], offspring: [], matings: [], damBirths: [], checks: [], weanings: [], decisions: [], journal: [], claws: [], reminders: [] }
const animal = (id: string, p: Partial<DoneInput['animals'][number]> = {}) => ({ id, ear_tag: `CH9999${id.padStart(4, '0')}`, lauf_nr: id, name: null, birth_date: '2020-01-01', exited: false, ...p })
const check = (animal_id: string, check_date: string, result: DoneInput['checks'][number]['result'], p: Partial<DoneInput['checks'][number]> = {}) => ({ id: `c${animal_id}${check_date}${p.method ?? ''}`, animal_id, check_date, result, method: null, weeks: null, duration_unit: null, round_id: null, recorded_at: `${check_date}T10:00:00Z`, ...p })
const mating = (animal_id: string, service_date: string, service_to: string | null = null, sire: string | null = 'Teststier', kind: string | null = 'kb') => ({ id: `m${animal_id}${service_date}`, animal_id, service_date, service_to, kind, sire })
const kid = (id: string, birth_id: string, p: Partial<DoneInput['offspring'][number]> = {}) => ({ id, birth_id, import_key: null, animal_key: null, sex: 'w' as const, stillborn: false, died_24h: false, died: false, ...p })
const birth = (id: string, dam_id: string, birth_date: string) => ({ id, dam_id, birth_date, reported_at: null, sire: null })
const journal = (id: string, category: DoneInput['journal'][number]['category'], p: Partial<DoneInput['journal'][number]> = {}) => ({ id, animal_id: '1', offspring_id: null, ear_tag: null, animal_name: null, entry_date: ago(1), category, text: '', diagnosis: null, medication: null, dose: null, ...p })
const build = (p: Partial<DoneInput>, species: Species = 'cattle') => buildDoneItems({ ...EMPTY, ...p }, species, FROM, TODAY)
const flat = (items: DoneItem[], view: DoneView) => doneDays(items, view, FROM, TODAY).flatMap((d) => d.groups.map((g) => `${d.day}:${g.kind}:${g.items.map((i) => i.who.nr).join(',')}`))
const text = (items: DoneItem[]) => items.map((i) => i.text)

describe('Trächtigkeit', () => {
  it('Tag → Art → Tiere, neueste zuerst; nur der Zeitraum, nichts Künftiges', () => {
    const animals = ['1', '2', '10'].map((x) => animal(x))
    const items = build({ animals, checks: [check('10', ago(3), 'ja'), check('2', ago(3), 'nein'), check('1', ago(1), 'unsicher'), check('1', ago(14), 'ja'), check('1', ago(15), 'ja')], matings: [mating('1', addDays(TODAY, 2)), mating('2', TODAY)] })
    expect(flat(items, 'traechtigkeit')).toEqual([`${TODAY}:besamen:2`, `${ago(1)}:untersuchen:1`, `${ago(3)}:untersuchen:2,10`, `${ago(14)}:untersuchen:1`])
    expect(flat(items, 'jungtiere')).toEqual([])
  })
  it('Zusammenfassung', () => {
    const ids = ['1', '2', '3', '4', '5', '6']
    const [d] = doneDays(build({ animals: ids.map((x) => animal(x)), checks: ids.map((x, n) => check(x, ago(2), n < 3 ? 'ja' : n < 5 ? 'nein' : 'unsicher')) }), 'termine', FROM, TODAY)
    expect(groupSummary(d.groups[0], 'Abkalbung')).toBe('6 untersucht: 3 trächtig, 2 leer, 1 unsicher')
    expect(donePreview(d.groups[0].items)).toBe('1, 2, 3, 4 +2')
  })
  it('gleicher Tag: die genauere Methode zählt, sonst der spätere Eintrag', () => {
    const items = build({ animals: [animal('1'), animal('2')], checks: [check('1', ago(2), 'ja', { method: 'ultraschall' }), check('1', ago(2), 'nein', { method: 'auge', recorded_at: `${ago(2)}T18:00:00Z` }), check('2', ago(2), 'ja', { id: 'a' }), check('2', ago(2), 'nein', { id: 'b', recorded_at: `${ago(2)}T18:00:00Z` })] })
    expect(items.map((i) => [i.who.nr, i.result])).toEqual([['1', 'ja'], ['2', 'nein']])
  })
  it('Methode, Alter und Termin: aus der Belegung, sonst aus der geschätzten Dauer', () => {
    const one = (p: Partial<DoneInput>, species: Species = 'cattle') => text(build({ animals: [animal('1')], ...p }, species).filter((i) => i.kind === 'untersuchen'))
    const day = ago(2)
    const served = ago(62)
    expect(one({ checks: [check('1', day, 'ja', { method: 'ultraschall' })], matings: [mating('1', served)] })).toEqual([`Ultraschall · Tag 60 · Termin ${fmtDate(addDays(served, 283))}`])
    expect(one({ checks: [check('1', day, 'ja', { weeks: 8, duration_unit: 'wochen' })] })).toEqual([`8 Wo. · Termin ca. ${fmtDate(addDays(day, 283 - 56))}`])
    // Zeitraum: Termin von/bis, kein Tag
    expect(one({ checks: [check('1', day, 'ja')], matings: [mating('1', ago(80), ago(50))] })).toEqual([`Termin ${fmtDate(addDays(ago(80), 283))} – ${fmtDate(addDays(ago(50), 283))}`])
    // leer: kein Termin; Belegung vor der letzten Geburt oder längst abgelaufen zählt nicht; seither geboren
    expect(one({ checks: [check('1', day, 'nein', { method: 'auge' })], matings: [mating('1', served)] })).toEqual(['Auge'])
    expect(one({ checks: [check('1', day, 'ja')], matings: [mating('1', ago(300))], damBirths: [{ dam_id: '1', birth_date: ago(20) }] })).toEqual([''])
    expect(one({ checks: [check('1', day, 'ja')], matings: [mating('1', ago(400))] })).toEqual([''])
    expect(one({ checks: [check('1', day, 'ja', { weeks: 20 })], matings: [mating('1', ago(150))], damBirths: [{ dam_id: '1', birth_date: ago(1) }] }, 'sheep')).toEqual(['20 Wo.'])
  })
  it('letzte Untersuchung: ganzer Durchgang, nur wenn im Zeitraum keine war', () => {
    const animals = ['1', '2', '3', '4'].map((x) => animal(x))
    const r = { round_id: 'r1' }
    const checks = [check('1', ago(40), 'ja', r), check('2', ago(41), 'nein', r), check('1', ago(41), 'unsicher', r), check('3', ago(40), 'unsicher'), check('4', ago(90), 'ja')]
    const last = lastRound(build({ animals, checks }), FROM)
    expect(last?.day).toBe(ago(40))
    expect(last?.groups[0].items.map((i) => `${i.who.nr}:${i.result}`)).toEqual(['1:ja', '2:nein', '3:unsicher'])
    expect(lastRound(build({ animals, checks: [...checks, check('4', ago(3), 'ja')] }), FROM)).toBeNull()
    expect(lastRound([], FROM)).toBeNull()
  })
  it('Belegung: beendeter Zeitraum am letzten Tag, laufender am ersten', () => {
    expect([matingDay({ service_date: ago(40), service_to: ago(5) }, TODAY), matingDay({ service_date: ago(5), service_to: addDays(TODAY, 9) }, TODAY)]).toEqual([ago(5), ago(5)])
    const items = build({ animals: ['1', '2', '3'].map((x) => animal(x)), matings: [mating('1', ago(40), ago(5), 'Testwidder', 'natursprung'), mating('2', ago(5), addDays(TODAY, 9), null, null), mating('3', ago(5))] }, 'sheep')
    expect(text(items)).toEqual([`mit Testwidder · Natursprung · ${fmtDate(ago(40))} – ${fmtDate(ago(5))}`, `Vater nicht erfasst · läuft bis ${fmtDate(addDays(TODAY, 9))}`, 'mit Teststier · KB'])
  })
  it('Geburt: lebend und tot, doppelte Zeile einmal', () => {
    const items = build({ animals: [animal('1'), animal('2'), animal('3')], births: [birth('b0', '1', ago(2)), birth('b1', '1', ago(2)), birth('b2', '2', ago(2)), birth('b3', '3', ago(2))], offspring: [kid('o1', 'b1'), kid('o2', 'b1', { sex: 'm', stillborn: true }), kid('o3', 'b2')] }, 'sheep')
    expect(text(items)).toEqual(['2 Lämmer: 1 lebend, 1 tot · ♀ ♂', '1 Lamm lebend · ♀', 'Junge nicht erfasst'])
    expect(groupSummary(doneDays(items, 'termine', FROM, TODAY)[0].groups[0], 'Ablammung')).toBe('3 Ablammungen: 2 lebend, 1 tot')
  })
})

describe('Jungtiere', () => {
  const births = [birth('b1', '1', ago(12))]
  const offspring = [kid('o1', 'b1', { import_key: 'x|#0' }), kid('o2', 'b1', { import_key: 'x|#1', animal_key: 'CH99990050' })]
  const animals = [animal('1'), animal('50', { birth_date: ago(12) })]
  const decide = (id: string, offspring_id: string, decision: DoneInput['decisions'][number]['decision'], decided_on: string, step: 'eimer' | 'milchzusatz' = 'eimer') => ({ id, step, offspring_id, animal_id: null, decision, decided_on })
  it('neuester Entscheid gilt, «später» ist nicht erledigt', () => {
    const items = build({ animals, births, offspring, decisions: [decide('d1', 'o1', 'eimer', ago(3)), decide('d2', 'o1', 'spaeter', ago(2)), decide('d3', 'o2', 'spaeter', ago(3)), decide('d4', 'o2', 'mutter', ago(1))] }, 'sheep')
    expect(items.filter((i) => i.kind === 'eimer').map((i) => [i.key, i.text])).toEqual([['d4', 'bleibt bei der Mutter']])
    expect(groupSummary(doneDays(items, 'jungtiere', FROM, TODAY)[0].groups[0], 'Ablammung')).toBe('1 bei der Mutter')
  })
  it('ohne Ohrmarke mit provisorischer Nummer und Mutter, nachgetragene Ohrmarke als Tier', () => {
    const items = build({ animals, births, offspring, decisions: [decide('d1', 'o1', 'eimer', ago(1)), decide('d2', 'o2', 'eimer', ago(1))] }, 'sheep').filter((i) => i.kind === 'eimer')
    expect(items.map((i) => [i.who.nr, i.who.animalId, i.who.damId])).toEqual([['1-1', null, '1'], ['50', '50', '1']])
    expect(items[0].who.title).toContain('Mutter 1')
  })
  it('absetzen bzw. abtränken mit Alter, einmal je Tier und Tag', () => {
    const wean = (id: string, offspring_id: string | null, animal_id: string | null, reason: string | null = null) => ({ id, offspring_id, animal_id, wean_date: ago(2), reason })
    const items = build({ animals, births, offspring, weanings: [wean('w1', 'o2', null), wean('w2', null, '50'), wean('w3', 'o1', null, 'weggenommen')] }, 'sheep').filter((i) => i.kind === 'absetzen')
    expect(text(items)).toEqual(['abgesetzt mit 10 Tagen', 'von der Mutter weggenommen mit 10 Tagen'])
    const calves = build({ animals: [animal('50', { birth_date: ago(110) })], weanings: [wean('w', null, '50')], decisions: [{ ...decide('d', 'o9', 'erledigt', ago(2), 'milchzusatz'), animal_id: '50', offspring_id: null }] })
    expect(calves.map((i) => [i.kind, i.text])).toEqual([['abtraenken', 'abgetränkt mit 108 Tagen'], ['milchzusatz', 'Milchzusatz beendet']])
  })
})

describe('Tierarzt', () => {
  it('Behandlung: eine Zeile je Tier und Tag, die heutigen stehen schon unter «Heute abgegeben»', () => {
    const items = build({
      animals: [animal('1')],
      journal: [
        journal('j1', 'behandlung', { diagnosis: 'Euterentzündung', medication: 'Testmittel A', dose: '10 ml' }),
        journal('j2', 'behandlung', { diagnosis: 'Euterentzündung', medication: 'Testmittel B' }),
        journal('j3', 'behandlung', { entry_date: TODAY, text: 'heute' }),
        journal('j4', 'behandlung', { animal_id: null, ear_tag: 'CH99990077', animal_name: 'Fremd', text: 'Verband' }),
        journal('j5', 'trocken'),
      ],
    })
    expect(flat(items, 'tierarzt')).toEqual([`${ago(1)}:behandlung:1,0077`])
    expect(text(items)).toEqual(['trockengestellt', 'Euterentzündung – Testmittel A 10 ml, Testmittel B', 'heute', 'Verband'])
    expect(flat(items, 'termine')).toEqual([`${ago(1)}:trockenstellen:1`])
  })
  it('Klauen: Journaleintrag nur ohne Untersuchung am selben Tag; Pendenz mit Titel; Abgegangene gekennzeichnet', () => {
    const exam = { id: 'k1', animal_id: '1', exam_date: ago(1), findings: [], locomotion: null, trimmed: true, treatment: null }
    const items = build({ animals: [animal('1'), animal('2', { exited: true })], claws: [exam], journal: [journal('j1', 'klauen', { text: 'geschnitten' })], reminders: [{ id: 'p1', animal_id: '2', title: 'Kontrolle', due_date: ago(5), done_on: ago(4) }] })
    expect(items.map((i) => [i.kind, i.text, i.who.exited])).toEqual([['klauen', 'geschnitten', false], ['pendenz', `Kontrolle · fällig war ${fmtDate(ago(5))}`, true]])
  })
})

describe('Laden', () => {
  it('Ereignisdatum statt Erfassungszeit, Pendenz am lokalen Tag, letzte Untersuchung auch von früher', async () => {
    const pg = new PGlite()
    for (const m of migrations) await pg.exec(m.sql)
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    for (const [n, status] of [[1, 'aktiv'], [2, 'abgegangen'], [3, 'aktiv']] as const)
      await pg.query("insert into animals (id, ear_tag, lauf_nr, birth_date, sex, status) values ($1, $2, $3, '2020-02-20', 'w', $4)", [id(n), `CH9999000${n}`, String(n), status])
    // alte Geburt, eben erst importiert (updated_at = jetzt)
    await pg.query("insert into births (id, dam_id, birth_date) values ($1, $2, '2024-03-01'), ($3, $4, $5)", [id(11), id(1), id(12), id(3), ago(12)])
    await pg.query("insert into birth_offspring (id, birth_id, sex, import_key) values ($1, $2, 'w', 'x|#0'), ($3, $2, 'm', 'x|#1')", [id(21), id(12), id(22)])
    await pg.query("insert into pregnancy_checks (id, animal_id, check_date, result, method) values ($1, $2, $3, 'ja', 'ultraschall')", [id(31), id(1), ago(50)])
    await pg.query("insert into matings (id, animal_id, service_date, sire_name) values ($1, $2, $3, 'Testwidder'), ($4, $5, '2025-01-01', null)", [id(41), id(1), ago(100), id(42), id(3)])
    await pg.query("insert into stall_decisions (id, step, offspring_id, decision, decided_on) values ($1, 'eimer', $2, 'eimer', $3)", [id(51), id(22), ago(1)])
    await pg.query("insert into weanings (id, offspring_id, wean_date) values ($1, $2, $3)", [id(52), id(21), ago(1)])
    await pg.query("insert into animal_journal (id, animal_id, entry_date, text, category) values ($1, $2, $3, 'x', 'trocken')", [id(61), id(1), ago(2)])
    await pg.query("insert into animal_journal (id, animal_id, entry_date, text, category, corrects_id) values ($1, $2, $3, 'x', 'trocken', $4)", [id(62), id(1), ago(3), id(61)])
    await pg.query("insert into claw_exams (id, animal_id, exam_date, trimmed) values ($1, $2, $3, true), ($4, $2, $5, true)", [id(71), id(1), ago(4), id(72), ago(40)])
    await pg.query("insert into claw_findings (id, exam_id, animal_id, foot, code, grade) values ($1, $2, $3, 'VL', 'MH', '2')", [id(73), id(71), id(1)])
    const done = new Date(2026, 10, 20, 0, 30) // kurz nach Mitternacht Ortszeit
    await pg.query("insert into reminders (id, animal_id, due_date, title, done_at) values ($1, $2, $3, 'Kontrolle', $4), ($5, $2, $3, 'offen', null)", [id(81), id(2), TODAY, done.toISOString(), id(82)])

    const { items } = await loadStallDone(pg, 'sheep', FROM, TODAY)
    expect(flat(items, 'termine')).toEqual([`${TODAY}:pendenz:2`, `${ago(1)}:eimer:3-2`, `${ago(1)}:absetzen:3-1`, `${ago(3)}:trockenstellen:1`, `${ago(12)}:geburt:3`])
    expect(items.find((i) => i.kind === 'klauen')?.text).toBe('MH 2 (VL 2) · geschnitten')
    expect(items.filter((i) => i.kind === 'klauen')).toHaveLength(1)
    expect(items.find((i) => i.kind === 'pendenz')?.who.exited).toBe(true)
    expect(lastRound(items, FROM)).toMatchObject({ day: ago(50), groups: [{ items: [{ who: { nr: '1' }, result: 'ja', text: `Ultraschall · Tag 50 · Termin ${fmtDate(addDays(ago(100), 150))}` }] }] })
    // nichts ausser der Untersuchung: leere Listen dürfen nicht scheitern
    expect((await loadStallDone(pg, 'sheep', addDays(TODAY, 1), addDays(TODAY, 1))).items.map((i) => i.kind)).toEqual(['untersuchen'])
  }, 60000)
})

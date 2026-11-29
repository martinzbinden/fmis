import { describe, expect, it } from 'vitest'
import { checkTemplate, nextMonday, readWeekday, type TemplatePasteValue } from './pasteTemplate'
import { templateSlotId } from './dutyPlan'
import type { DutyPerson, DutyTemplate, DutyTemplateSlot, DutyType } from '../types'

const T = (id: string, animal: string, name: string, start: string, weekdays = '1111111', active = true): DutyType => ({
  id, name, start_time: start, duration_min: 90, weekdays, color: null, description: null, active, sort_order: 0, updated_at: '', deleted_at: null,
  animal, active_from: null, active_to: null, summer_from: null, summer_to: null, times: null,
})
const P = (id: string, name: string): DutyPerson => ({ id, name, email: null, color: null, active: true, sort_order: 0, notes: null, updated_at: '', deleted_at: null, school_class: null, school_half: null, companion: false })
const types = [
  T('km', 'Kühe', 'Melken morgens', '06:00'),
  T('ka', 'Kühe', 'Melken abends', '17:00'),
  T('sm', 'Schafe', 'Melken morgens', '06:00'),
  T('sa', 'Schafe', 'Melken abends', '17:00', '1111111', false),
  T('sc', 'Schafe', 'Milch zur Käserei', '07:30', '0100100'),
  T('la', 'Schafe', 'Lämmer', '00:00', '0000000'),
]
const people = [P('a', 'Muster Anna'), P('b', 'Beispiel Beat'), P('c', 'Muster Carla')]
const v = (r: { value: unknown }) => r.value as TemplatePasteValue
const today = '2026-11-29' // Sonntag

describe('Standardwoche einfügen', () => {
  it('liest Wochentage', () => {
    expect(readWeekday('Montag')).toBe(0)
    expect(readWeekday('di')).toBe(1)
    expect(readWeekday('Mi.')).toBe(2)
    expect(readWeekday('7')).toBe(6)
    expect(readWeekday('Feiertag')).toBeNull()
    expect(nextMonday(today)).toBe('2026-11-30')
    expect(nextMonday('2026-11-30')).toBe('2026-12-07')
  })

  it('Tierart = alle aktiven Dienste des Wochentags, neuer Plan ab nächstem Montag', () => {
    const [mo, di, diMorgen] = checkTemplate(
      [
        { wochentag: 'Montag', person: 'Beat', dienst: 'Kühe' },
        { wochentag: 'Dienstag', person: 'Beispiel Beat', dienst: 'Schafe' },
        { wochentag: 'Mittwoch', person: 'Carla', dienst: 'Kühe', teil: 'morgens' },
      ],
      people, types, [], [], today,
    )
    expect(mo.status).toBe('neu')
    expect(v(mo).slots.map((s) => s.type_id)).toEqual(['km', 'ka'])
    expect(v(mo).templateId).toBeNull()
    expect(v(mo).templateName).toBe('Standardwoche')
    expect(v(mo).validFrom).toBe('2026-11-30')
    expect(mo.warnings.join()).toContain('neuer Plan')
    // Dienstag: Käserei dazu, Schafe abends ist inaktiv, reine Unterkarte nie
    expect(v(di).slots.map((s) => s.type_id)).toEqual(['sm', 'sc'])
    expect(v(di).weekday).toBe(1)
    expect(v(diMorgen).slots.map((s) => s.type_id)).toEqual(['km'])
  })

  it('mehrdeutige oder unbekannte Personen und gleicher Platz zweimal sind Fehler', () => {
    const [muster, niemand, eins, zwei] = checkTemplate(
      [
        { wochentag: 'Mo', person: 'Muster', dienst: 'Kühe' },
        { wochentag: 'Mo', person: 'Zora', dienst: 'Kühe' },
        { wochentag: 'Di', person: 'Anna', dienst: 'Kühe' },
        { wochentag: 'Di', person: 'Beat', dienst: 'Kühe' },
      ],
      people, types, [], [], today,
    )
    expect(muster.status).toBe('fehler')
    expect(muster.problems.join()).toContain('mehrere')
    expect(niemand.status).toBe('fehler')
    expect(eins.status).toBe('neu')
    expect(zwei.status).toBe('fehler')
    expect(zwei.problems.join()).toContain('Datensatz 3')
  })

  it('bestehender Plan: besetzte Plätze bleiben, gleiche Person ist doppelt, «ab» wird ignoriert', () => {
    const tpl: DutyTemplate = { id: 't1', name: 'Standardwoche', valid_from: '2026-12-07', cycle_weeks: 1, notes: null, updated_at: '', deleted_at: null }
    const slot = (type_id: string, weekday: number, person_id: string): DutyTemplateSlot => ({ id: templateSlotId('t1', 0, weekday, type_id, 0), template_id: 't1', week_no: 0, weekday, type_id, slot: 0, person_id, updated_at: '', deleted_at: null })
    const [besetzt, gleich, teil] = checkTemplate(
      [
        { wochentag: 'Montag', person: 'Anna', dienst: 'Kühe', ab: '2026-12-01' },
        { wochentag: 'Dienstag', person: 'Beat', dienst: 'Kühe · Melken morgens' },
        { wochentag: 'Mittwoch', person: 'Anna', dienst: 'Kühe' },
      ],
      people, types, [tpl], [slot('km', 0, 'b'), slot('ka', 0, 'b'), slot('km', 1, 'b'), slot('km', 2, 'a')], today,
    )
    expect(besetzt.status).toBe('fehler')
    expect(besetzt.problems.join()).toContain('Beispiel Beat')
    expect(besetzt.warnings.join()).toContain('wird ignoriert')
    expect(gleich.status).toBe('doppelt')
    expect(teil.status).toBe('neu')
    expect(v(teil).templateId).toBe('t1')
    expect(v(teil).slots.map((s) => s.type_id)).toEqual(['ka'])
    expect(teil.warnings.join()).toContain('Rest wird ergänzt')
  })

  it('Woche im Wechsel: beim bestehenden Plan nur innerhalb seiner Wochen', () => {
    const tpl: DutyTemplate = { id: 't1', name: 'Standardwoche', valid_from: '2026-12-07', cycle_weeks: 1, notes: null, updated_at: '', deleted_at: null }
    const [zu, neu] = checkTemplate(
      [
        { wochentag: 'Montag', person: 'Anna', dienst: 'Kühe', woche: 2 },
        { wochentag: 'Montag', person: 'Anna', dienst: 'Kühe', woche: 2, vorlage: 'Wechsel' },
      ],
      people, types, [tpl], [], today,
    )
    expect(zu.status).toBe('fehler')
    expect(neu.status).toBe('neu')
    expect(v(neu).weekNo).toBe(1)
  })
})

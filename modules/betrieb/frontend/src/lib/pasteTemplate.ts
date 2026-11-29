// «Strukturierte Daten einfügen» für den Standardplan (schema/0006 duty_templates): je Zeile Wochentag, Person und
// Tierart («Kühe» = alle Dienste dieser Tierart an dem Wochentag, mit teil nur morgens oder abends). Gibt es noch
// keinen Plan mit diesem Namen, wird er angelegt (gültig ab `ab`, sonst ab nächstem Montag). Besetzte Plätze der
// Vorlage werden nie überschrieben; die Wochen selbst erzeugt danach wie gewohnt «Planung».

import type { PGlite } from '@electric-sql/pglite'
import { readDate, readNumber, readText, unknownFields, type CheckedRow, type PasteField, type PasteImporter } from '@fmis/core/pasteImport'
import { writeBatch } from '../db/write'
import { addDays, isAreaOnly, localToday, mondayOf, typeLabel } from './duty'
import { templateSlotId } from './dutyPlan'
import { fmtDate, isoDate } from './format'
import type { DutyPerson, DutyTemplate, DutyTemplateSlot, DutyType } from '../types'

const PARTS = ['ganz', 'morgens', 'abends'] as const
type Part = (typeof PARTS)[number]

export const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']
export const DEFAULT_TEMPLATE_NAME = 'Standardwoche'

export const TEMPLATE_FIELDS: PasteField[] = [
  { name: 'wochentag', required: true, type: 'Text', description: 'Montag … Sonntag (auch Mo, Di …)' },
  { name: 'person', required: true, type: 'Text', description: 'Name wie im Dienstplan (Teil genügt, wenn eindeutig)' },
  { name: 'dienst', required: true, type: 'Text', description: 'Tierart (z.B. Kühe, Schafe) = alle Dienste dieser Tierart an dem Wochentag, oder ein einzelner Dienst «Kühe · Melken morgens»' },
  { name: 'teil', type: 'Text', description: 'ganz (Standard), morgens (Beginn vor 12 Uhr) oder abends' },
  { name: 'woche', type: 'Zahl', description: 'Woche im Wechsel A/B … (1 = erste Woche, Standard 1)' },
  { name: 'vorlage', type: 'Text', description: `Name des Standardplans (Standard «${DEFAULT_TEMPLATE_NAME}»); gibt es ihn noch nicht, wird er angelegt` },
  { name: 'ab', type: 'Datum JJJJ-MM-TT', description: 'gültig ab (nur für einen neuen Plan; Standard: nächster Montag)' },
]

export interface TemplatePasteValue {
  /** bestehender Plan oder null = neu anlegen */
  templateId: string | null
  templateName: string
  validFrom: string
  weekNo: number
  weekday: number
  personId: string
  slots: { type_id: string; slot: number }[]
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
const startMin = (t: Pick<DutyType, 'start_time'>) => {
  const [h, m] = t.start_time.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** «Montag», «mo», «Mo.», «1» → 0 (Montag) … 6 (Sonntag); null = unbekannt. */
export function readWeekday(v: unknown): number | null {
  const s = norm(String(v ?? '')).replace(/\.$/, '')
  if (!s) return null
  if (/^[1-7]$/.test(s)) return Number(s) - 1
  const i = WEEKDAYS.findIndex((d) => norm(d) === s || norm(d).slice(0, 2) === s)
  return i >= 0 ? i : null
}

/** Montag der nächsten Woche (Standard für «gültig ab»). */
export const nextMonday = (today = localToday()) => addDays(mondayOf(today), 7)

export function checkTemplate(
  rows: Record<string, unknown>[],
  people: DutyPerson[],
  types: DutyType[],
  templates: DutyTemplate[],
  slots: DutyTemplateSlot[],
  today = localToday(),
): CheckedRow[] {
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? '?'
  // nur Dienste mit Plätzen (keine reinen Unterkarten der Übergabe), aktiv
  const live = types.filter((t) => !t.deleted_at && t.active && !isAreaOnly(t))
  const planned = new Map<string, number>() // Platz -> Datensatz in diesem Text
  // gültig ab je neuem Plan: erste Angabe im Text
  const newFrom = new Map<string, string>()
  return rows.map((row, index) => {
    const problems: string[] = []
    const warnings: string[] = []
    const extra = unknownFields(row, TEMPLATE_FIELDS)
    if (extra.length) warnings.push(`unbekannte Felder ignoriert: ${extra.join(', ')}`)

    const weekday = readWeekday(row.wochentag)
    if (row.wochentag == null || row.wochentag === '') problems.push('wochentag fehlt')
    else if (weekday == null) problems.push(`Wochentag «${String(row.wochentag)}» unbekannt`)

    const pName = readText(row.person)
    let person: DutyPerson | undefined
    if (!pName) problems.push('person fehlt')
    else {
      person = people.find((p) => norm(p.name) === norm(pName))
      if (!person) {
        const hits = people.filter((p) => norm(p.name).split(' ').includes(norm(pName)) || norm(p.name).includes(norm(pName)))
        if (hits.length === 1) {
          person = hits[0]
          warnings.push(`zugeordnet zu «${person.name}»`)
        } else if (hits.length > 1) problems.push(`«${pName}» passt auf mehrere: ${hits.map((h) => h.name).join(', ')}`)
        else problems.push(`«${pName}» gibt es im Dienstplan nicht (zuerst unter Einstellungen anlegen)`)
      }
    }

    const week = readNumber(row.woche)
    if (week.error) problems.push(week.error)
    const weekNo = (week.value ?? 1) - 1
    if (!Number.isInteger(weekNo) || weekNo < 0 || weekNo > 7) problems.push('woche muss 1 bis 8 sein')

    const tName = readText(row.vorlage) ?? DEFAULT_TEMPLATE_NAME
    const existing = templates.find((t) => !t.deleted_at && norm(t.name) === norm(tName))
    const ab = readDate(row.ab)
    if (ab.error) problems.push(ab.error)
    let validFrom: string
    let firstOfNew = false
    if (existing) {
      validFrom = existing.valid_from
      if (ab.value && ab.value !== existing.valid_from) warnings.push(`«${existing.name}» gilt schon ab ${fmtDate(existing.valid_from)}; «ab» wird ignoriert`)
      if (weekNo >= existing.cycle_weeks) problems.push(`«${existing.name}» hat nur ${existing.cycle_weeks} Woche(n) im Wechsel`)
    } else {
      validFrom = newFrom.get(norm(tName)) ?? ab.value ?? nextMonday(today)
      if (!newFrom.has(norm(tName)) && !ab.error) {
        newFrom.set(norm(tName), validFrom)
        firstOfNew = true
      }
    }

    const dienst = readText(row.dienst)
    const part = (readText(row.teil) ?? 'ganz').toLowerCase() as Part
    if (!PARTS.includes(part)) problems.push(`teil «${part}» unbekannt (ganz, morgens, abends)`)
    let matched: DutyType[] = []
    if (!dienst) problems.push('dienst fehlt')
    else {
      const single = live.filter((t) => norm(typeLabel(t)) === norm(dienst) || norm(t.name) === norm(dienst))
      matched = single.length ? single : live.filter((t) => norm(t.animal) === norm(dienst))
      if (!matched.length) problems.push(`Dienst «${dienst}» gibt es nicht (Tierarten: ${[...new Set(live.map((t) => t.animal).filter(Boolean))].join(', ')})`)
    }

    const out: TemplatePasteValue['slots'] = []
    const labels: string[] = []
    let already = 0
    if (weekday != null && matched.length && PARTS.includes(part) && weekNo >= 0 && weekNo <= 7) {
      const day = matched
        .filter((t) => Number(t.weekdays[weekday] ?? 0) > 0)
        .filter((t) => part === 'ganz' || (part === 'morgens') === startMin(t) < 12 * 60)
        .sort((a, b) => startMin(a) - startMin(b))
      if (!day.length) problems.push(`am ${WEEKDAYS[weekday]} gibt es keinen Dienst «${dienst}»${part === 'ganz' ? '' : ` ${part}`}`)
      // Plätze dieses Plans: bestehende Vorlage-Plätze (mit Person) gelten als besetzt
      const tplKey = existing?.id ?? `neu:${norm(tName)}`
      const taken = new Map<string, string>()
      if (existing) for (const s of slots) if (!s.deleted_at && s.template_id === existing.id && s.week_no === weekNo && s.weekday === weekday && s.person_id) taken.set(`${s.type_id}|${s.slot}`, s.person_id)
      for (const t of day) {
        const n = Number(t.weekdays[weekday] ?? 0)
        const keys = Array.from({ length: n }, (_, i) => ({ key: `${t.id}|${i}`, slot: i }))
        if (person && keys.some((k) => taken.get(k.key) === person!.id)) {
          already++
          continue
        }
        const free = keys.find((k) => !taken.has(k.key) && !planned.has(`${tplKey}|${weekNo}|${weekday}|${k.key}`))
        if (free) {
          out.push({ type_id: t.id, slot: free.slot })
          labels.push(`${t.start_time} ${typeLabel(t)}`)
          continue
        }
        const inText = keys.map((k) => planned.get(`${tplKey}|${weekNo}|${weekday}|${k.key}`)).find((x) => x != null)
        problems.push(
          inText != null
            ? `${typeLabel(t)}: gleicher Platz wie Datensatz ${inText + 1} in diesem Text`
            : `${typeLabel(t)} ist im Plan schon besetzt (${keys.map((k) => nameOf(taken.get(k.key)!)).join(', ')}) — wird nicht überschrieben`,
        )
      }
      if (!problems.length) for (const s of out) planned.set(`${tplKey}|${weekNo}|${weekday}|${s.type_id}|${s.slot}`, index)
    }

    let status: CheckedRow['status'] = problems.length ? 'fehler' : 'neu'
    if (status === 'neu' && !out.length && already) {
      status = 'doppelt'
      problems.push('schon so im Plan')
    }
    if (status === 'neu' && already) warnings.push(`${already} Dienst(e) schon so im Plan, der Rest wird ergänzt`)
    // nur beim ersten Datensatz des neuen Plans, sonst steht es überall
    if (!existing && firstOfNew) warnings.push(`neuer Plan «${tName}», gültig ab ${fmtDate(validFrom)}`)

    const value: TemplatePasteValue = { templateId: existing?.id ?? null, templateName: existing?.name ?? tName, validFrom, weekNo, weekday: weekday ?? 0, personId: person?.id ?? '', slots: out }
    return {
      index,
      status,
      title: `${weekday != null ? WEEKDAYS[weekday] : '?'}${weekNo > 0 ? ` (Woche ${weekNo + 1})` : ''} · ${person?.name ?? pName ?? '?'} · ${dienst ?? '?'}${part !== 'ganz' ? ` ${part}` : ''}`,
      detail: labels.join(', '),
      problems,
      warnings,
      value,
    }
  })
}

async function loadForCheck(db: PGlite) {
  const [people, types, templates, slots] = await Promise.all([
    db.query<DutyPerson>('select * from duty_people where deleted_at is null order by sort_order, name'),
    db.query<DutyType>('select * from duty_types where deleted_at is null order by sort_order, start_time, name'),
    db.query<DutyTemplate>('select * from duty_templates where deleted_at is null order by valid_from'),
    db.query<DutyTemplateSlot>('select * from duty_template_slots where deleted_at is null'),
  ])
  return {
    people: people.rows,
    types: types.rows.map((t) => ({ ...t, duration_min: Number(t.duration_min) })),
    templates: templates.rows.map((t) => ({ ...t, valid_from: isoDate(t.valid_from) ?? '', cycle_weeks: Number(t.cycle_weeks) || 1 })),
    slots: slots.rows.map((s) => ({ ...s, week_no: Number(s.week_no), weekday: Number(s.weekday), slot: Number(s.slot) })),
  }
}

export const templatePasteImporter: PasteImporter = {
  area: 'standardwoche',
  label: 'Dienstplan: Standardwoche (Standardplan)',
  description:
    'Je Zeile Wochentag, Person und Tierart («Kühe» = alle Kühe-Dienste an dem Wochentag, mit teil nur morgens oder abends). ' +
    `Ohne Plan «${DEFAULT_TEMPLATE_NAME}» wird er angelegt (ab nächstem Montag oder «ab»). Besetzte Plätze werden nicht überschrieben; ` +
    'die Wochen erzeugt danach «Planung». Freie Tage nicht aufführen.',
  permission: 'betrieb:dienste:write',
  fields: TEMPLATE_FIELDS,
  example: [
    { wochentag: 'Montag', person: 'Anna', dienst: 'Schafe' },
    { wochentag: 'Montag', person: 'Beat', dienst: 'Kühe' },
    { wochentag: 'Dienstag', person: 'Beat', dienst: 'Kühe', teil: 'morgens' },
  ],
  check: async (db, rows) => {
    const { people, types, templates, slots } = await loadForCheck(db)
    return checkTemplate(rows, people, types, templates, slots)
  },
  apply: async (db, rows) => {
    // gegen den aktuellen Stand: inzwischen Eingetragenes nicht überschreiben
    const { templates, slots } = await loadForCheck(db)
    const taken = new Set(slots.filter((s) => s.person_id).map((s) => s.id))
    const { rows: skillRows } = await db.query<{ person_id: string; type_id: string }>('select person_id, type_id from duty_skills where deleted_at is null')
    const skills = new Set(skillRows.map((s) => `${s.person_id}|${s.type_id}`))
    const vals = rows.map((r) => r.value as TemplatePasteValue)
    // neue Pläne: einmal je Name, Wochen im Wechsel nach der höchsten Woche im Text
    const ids = new Map<string, string>()
    for (const t of templates) ids.set(norm(t.name), t.id)
    let n = 0
    await writeBatch(async (w) => {
      for (const v of vals) {
        const key = norm(v.templateName)
        if (ids.has(key)) continue
        const id = crypto.randomUUID()
        ids.set(key, id)
        const cycle = Math.max(1, ...vals.filter((x) => norm(x.templateName) === key).map((x) => x.weekNo + 1))
        await w.upsert('duty_templates', { id, name: v.templateName, valid_from: v.validFrom, cycle_weeks: cycle, notes: 'aus «Strukturierte Daten einfügen»', deleted_at: null })
      }
      for (const v of vals) {
        const templateId = ids.get(norm(v.templateName))!
        for (const s of v.slots) {
          const id = templateSlotId(templateId, v.weekNo, v.weekday, s.type_id, s.slot)
          if (taken.has(id)) continue
          taken.add(id)
          await w.upsert('duty_template_slots', { id, template_id: templateId, week_no: v.weekNo, weekday: v.weekday, type_id: s.type_id, slot: s.slot, person_id: v.personId, deleted_at: null })
          if (!skills.has(`${v.personId}|${s.type_id}`)) {
            skills.add(`${v.personId}|${s.type_id}`)
            await w.upsert('duty_skills', { id: crypto.randomUUID(), person_id: v.personId, type_id: s.type_id, deleted_at: null })
          }
          n++
        }
      }
    })
    return n
  },
}

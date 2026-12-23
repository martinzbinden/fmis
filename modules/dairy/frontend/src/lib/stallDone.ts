// Kalender, Schalter «Erledigte» (components/StallDone.tsx): was in den letzten Tagen erledigt wurde, mit Ergebnis.
// Zusammengefasst wie «Termine»: Tag → Art → Tiere. Massgebend ist das Datum des Ereignisses (bei Pendenzen done_at als
// lokaler Tag), nie die Erfassungszeit: importierte alte Geburten erscheinen nicht. Auswertung rein (testbar), das Laden
// steht darunter.

import type { PGlite } from '@electric-sql/pglite'
import { localDateOf } from '@fmis/core/dates'
import { animalKey, bigDigits, shortEarTag } from '@fmis/core/earTag'
import { examSummary, loadClawExams, type ClawExam } from './clawHealth'
import { GESTATION_DAYS, type Species } from './fertility'
import { addDays, daysBetween, fmtDate, isoDate, num } from './format'
import { categoryLabel, journalSummary, notSupersededSql } from './journal'
import { litterIndexOf, provisionalNr, unmarkedLabel } from './lambs'
import { fmtDuration, METHOD_LABEL, METHOD_RANK, RESULT_LABEL } from './pregnancy'
import { previewNumbers } from './stallAgenda'
import type { DecisionStep, DecisionValue } from './stallCalendar'
import type { DurationUnit, PregnancyMethod, PregnancyResult } from '../types'

export const DONE_DAYS = 14
export const DONE_DAYS_MORE = 60
/** So weit zurück sucht «Letzte Untersuchung», wenn im gezeigten Zeitraum keine war */
export const LAST_ROUND_DAYS = 365

export type DoneKind = 'pendenz' | 'geburt' | 'besamen' | 'untersuchen' | 'trockenstellen' | 'eimer' | 'milchzusatz' | 'absetzen' | 'abtraenken' | 'behandlung' | 'klauen'
const KIND_ORDER: DoneKind[] = ['untersuchen', 'geburt', 'besamen', 'trockenstellen', 'eimer', 'milchzusatz', 'absetzen', 'abtraenken', 'behandlung', 'klauen', 'pendenz']

export type DoneView = 'termine' | 'traechtigkeit' | 'jungtiere' | 'tierarzt'
/** Arten je Ansicht (Jungtiere samt Trockenstellen: dessen Hinweise stehen auch dort) */
export const DONE_KINDS: Record<DoneView, DoneKind[]> = {
  termine: ['untersuchen', 'geburt', 'besamen', 'trockenstellen', 'eimer', 'milchzusatz', 'absetzen', 'abtraenken', 'pendenz'],
  traechtigkeit: ['untersuchen', 'geburt', 'besamen'],
  jungtiere: ['trockenstellen', 'eimer', 'milchzusatz', 'absetzen', 'abtraenken'],
  tierarzt: ['untersuchen', 'behandlung', 'klauen', 'pendenz'],
}

export interface DoneAnimal {
  /** Tier-ID, ohne Ohrmarke die des Jungtiers in der Geburt */
  key: string
  /** null: nicht im Bestand (Jungtier ohne Ohrmarke, fremdes Tier) */
  animalId: string | null
  damId: string | null
  ear_tag: string | null
  lauf_nr: string | null
  name: string | null
  /** ohne Ohrmarke: provisorische Nummer, Meldung, Mutter */
  title: string
  /** kurze Nummer für die Vorschau */
  nr: string
  /** inzwischen abgegangen oder verendet */
  exited: boolean
}

export interface DoneItem {
  key: string
  kind: DoneKind
  day: string
  who: DoneAnimal
  /** Ergebnis in Worten; kann leer sein (Untersuchung ohne Methode) */
  text: string
  /** Untersuchung */
  result?: PregnancyResult
  roundId?: string | null
  /** Geburt */
  alive?: number
  dead?: number
  /** Eimer-Entscheid */
  choice?: 'eimer' | 'mutter'
}

export interface DoneGroup {
  kind: DoneKind
  items: DoneItem[]
}

export interface DoneDay {
  day: string
  groups: DoneGroup[]
}

export interface DoneInput {
  animals: { id: string; ear_tag: string; lauf_nr: string | null; name: string | null; birth_date: string | null; exited: boolean }[]
  /** Geburten im Zeitraum und jene der betroffenen Jungtiere */
  births: { id: string; dam_id: string; birth_date: string; reported_at: string | null; sire: string | null }[]
  /** alle Nachkommen dieser Geburten */
  offspring: { id: string; birth_id: string; import_key: string | null; animal_key: string | null; sex: 'w' | 'm' | null; stillborn: boolean; died_24h: boolean; died: boolean }[]
  /** Belegungen im Zeitraum und alle früheren der untersuchten Tiere */
  matings: { id: string; animal_id: string; service_date: string; service_to: string | null; kind: string | null; sire: string | null }[]
  /** Geburtsdaten der untersuchten Tiere */
  damBirths: { dam_id: string; birth_date: string }[]
  checks: { id: string; animal_id: string; check_date: string; result: PregnancyResult; method: PregnancyMethod | null; weeks: number | null; duration_unit: DurationUnit | null; round_id: string | null; recorded_at: string }[]
  weanings: { id: string; offspring_id: string | null; animal_id: string | null; wean_date: string; reason: string | null }[]
  /** älteste zuerst */
  decisions: { id: string; step: DecisionStep; offspring_id: string | null; animal_id: string | null; decision: DecisionValue; decided_on: string }[]
  /** Trockenstellen, Behandlung, Klauen; ohne korrigierte Einträge */
  journal: { id: string; animal_id: string | null; offspring_id: string | null; ear_tag: string | null; animal_name: string | null; entry_date: string; category: 'trocken' | 'behandlung' | 'klauen'; text: string; diagnosis: string | null; medication: string | null; dose: string | null }[]
  claws: Pick<ClawExam, 'id' | 'animal_id' | 'exam_date' | 'findings' | 'locomotion' | 'trimmed' | 'treatment'>[]
  reminders: { id: string; animal_id: string; title: string; due_date: string; done_on: string }[]
}

const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')
const uniq = (list: (string | null)[]) => [...new Set(list.filter((x): x is string => !!x))]

/** Zeilen zusammenfassen, die dasselbe Tier am selben Tag betreffen (Reihenfolge bleibt) */
function perAnimalDay<T>(rows: T[], id: (r: T) => string, day: (r: T) => string): T[][] {
  const m = new Map<string, T[]>()
  for (const r of rows) {
    const k = `${id(r)}|${day(r)}`
    const list = m.get(k)
    if (list) list.push(r)
    else m.set(k, [r])
  }
  return [...m.values()]
}

/** Belegung über einen Zeitraum: beendet = ihr letzter Tag, sonst der Beginn */
export const matingDay = (m: { service_date: string; service_to: string | null }, today: string): string => (m.service_to && m.service_to <= today ? m.service_to : m.service_date)

/** «trächtig» bzw. «unsicher»: Alter und erwarteter Termin nach der Belegung vor der Untersuchung, sonst nach der
 * geschätzten Dauer («ca.»). Kein Termin, wenn das Tier seither geboren hat. */
function pregnancyText(c: DoneInput['checks'][number], matings: DoneInput['matings'], births: string[], species: Species): string {
  const method = c.method && METHOD_LABEL[c.method]
  if (c.result === 'nein') return method ?? ''
  const gestation = GESTATION_DAYS[species]
  const lastBirth = births.filter((b) => b <= c.check_date).sort().at(-1) ?? ''
  const mating = matings.filter((m) => m.service_date <= c.check_date && m.service_date > lastBirth).sort((a, b) => a.service_date.localeCompare(b.service_date)).at(-1)
  const from = mating ? addDays(mating.service_date, gestation) : null
  const to = mating ? addDays(mating.service_to ?? mating.service_date, gestation) : null
  const valid = !!to && to >= c.check_date
  const age = fmtDuration(c.weeks, c.duration_unit) ?? (valid && from === to ? `Tag ${daysBetween(mating!.service_date, c.check_date)}` : null)
  let expected: string | null = null
  if (!births.some((b) => b > c.check_date)) {
    if (valid) expected = `Termin ${fmtDate(from)}${from !== to ? ` – ${fmtDate(to)}` : ''}`
    else if (c.weeks != null) expected = `Termin ca. ${fmtDate(addDays(c.check_date, gestation - Math.round(c.weeks * 7)))}`
  }
  return join(method, age, expected)
}

/** Alles Erledigte von `from` bis `today`; Untersuchungen auch ältere (für lastRound). */
export function buildDoneItems(input: DoneInput, species: Species, from: string, today: string): DoneItem[] {
  const sheep = species === 'sheep'
  const inRange = (day: string) => day >= from && day <= today
  const byId = new Map(input.animals.map((a) => [a.id, a]))
  const byKey = new Map(input.animals.map((a) => [animalKey(a.ear_tag), a]))
  const birthById = new Map(input.births.map((b) => [b.id, b]))
  const offspringById = new Map(input.offspring.map((o) => [o.id, o]))
  const litters = new Map<string, DoneInput['offspring']>()
  for (const o of [...input.offspring].sort((a, b) => (a.import_key ?? a.id).localeCompare(b.import_key ?? b.id))) litters.set(o.birth_id, [...(litters.get(o.birth_id) ?? []), o])

  const ofAnimal = (a: DoneInput['animals'][number], damId: string | null = null): DoneAnimal => ({
    key: a.id,
    animalId: a.id,
    damId,
    ear_tag: a.ear_tag,
    lauf_nr: a.lauf_nr,
    name: a.name,
    title: shortEarTag(a.ear_tag),
    nr: a.lauf_nr?.trim() || bigDigits(a.ear_tag) || 'ohne Ohrmarke',
    exited: a.exited,
  })
  const adult = (id: string) => {
    const a = byId.get(id)
    return a ? ofAnimal(a) : null
  }
  /** Jungtier über Tier oder Geburt; die Ohrmarke kann inzwischen nachgetragen sein (gleiche Regel wie lib/lambs.ts) */
  const young = (offspringId: string | null, animalId: string | null): { who: DoneAnimal; birthDate: string | null } | null => {
    const o = offspringId ? offspringById.get(offspringId) : undefined
    const b = o && birthById.get(o.birth_id)
    const tagged = o?.animal_key ? byKey.get(o.animal_key) : undefined
    const a = (animalId ? byId.get(animalId) : undefined) ?? (tagged && b && (!tagged.birth_date || tagged.birth_date === b.birth_date) ? tagged : undefined)
    if (a) return { who: ofAnimal(a, b?.dam_id ?? null), birthDate: b?.birth_date ?? a.birth_date }
    if (!o || !b) return null
    const dam = byId.get(b.dam_id)
    const damLabel = dam ? dam.lauf_nr?.trim() || shortEarTag(dam.ear_tag) : null
    const litter = litters.get(b.id) ?? [o]
    const litterIndex = litterIndexOf(o.import_key, litter.indexOf(o) + 1)
    return {
      who: {
        key: o.id,
        animalId: null,
        damId: b.dam_id,
        ear_tag: null,
        lauf_nr: null,
        name: null,
        title: unmarkedLabel({ reportedAt: b.reported_at, birthDate: b.birth_date, litter: litter.length, litterIndex }, damLabel),
        nr: provisionalNr(damLabel, litterIndex),
        exited: o.died || o.stillborn || o.died_24h,
      },
      birthDate: b.birth_date,
    }
  }

  const out: DoneItem[] = []
  const add = (who: DoneAnimal | null | undefined, item: Omit<DoneItem, 'who'>) => {
    if (who && (inRange(item.day) || (item.kind === 'untersuchen' && item.day <= today))) out.push({ ...item, who })
  }

  // am selben Tag gilt je Tier die genauere Methode, dann der spätere Eintrag (wie lib/pregnancy.ts latestPregnancy)
  const rank = (m: PregnancyMethod | null) => (m ? METHOD_RANK[m] : 0)
  for (const rows of perAnimalDay(input.checks, (c) => c.animal_id, (c) => c.check_date)) {
    const c = rows.reduce((a, b) => (rank(b.method) > rank(a.method) || (rank(b.method) === rank(a.method) && b.recorded_at > a.recorded_at) ? b : a))
    const text = pregnancyText(c, input.matings.filter((m) => m.animal_id === c.animal_id), input.damBirths.filter((b) => b.dam_id === c.animal_id).map((b) => b.birth_date), species)
    add(adult(c.animal_id), { key: c.id, kind: 'untersuchen', day: c.check_date, text, result: c.result, roundId: c.round_id })
  }

  for (const rows of perAnimalDay(input.matings, (m) => m.animal_id, (m) => matingDay(m, today))) {
    const [m] = rows
    const range = m.service_to && m.service_to !== m.service_date ? (m.service_to <= today ? `${fmtDate(m.service_date)} – ${fmtDate(m.service_to)}` : `läuft bis ${fmtDate(m.service_to)}`) : null
    const sires = uniq(rows.map((r) => r.sire))
    const kinds = uniq(rows.map((r) => (r.kind === 'kb' ? 'KB' : r.kind === 'natursprung' ? 'Natursprung' : null)))
    add(adult(m.animal_id), { key: m.id, kind: 'besamen', day: matingDay(m, today), text: join(sires.length ? `mit ${sires.join(', ')}` : 'Vater nicht erfasst', kinds.join(', '), range) })
  }

  // dieselbe Geburt kann doppelt vorliegen (Import und Erfassung): die mit mehr Nachkommen zählt
  for (const rows of perAnimalDay(input.births, (b) => b.dam_id, (b) => b.birth_date)) {
    const b = rows.reduce((x, y) => ((litters.get(y.id)?.length ?? 0) > (litters.get(x.id)?.length ?? 0) ? y : x))
    const litter = litters.get(b.id) ?? []
    const dead = litter.filter((o) => o.stillborn || o.died_24h).length
    const alive = litter.length - dead
    const word = sheep ? (litter.length === 1 ? 'Lamm' : 'Lämmer') : litter.length === 1 ? 'Kalb' : 'Kälber'
    const state = dead === 0 ? ' lebend' : alive === 0 ? ' tot' : `: ${alive} lebend, ${dead} tot`
    const sexes = litter.map((o) => (o.sex === 'm' ? '♂' : o.sex === 'w' ? '♀' : '?')).join(' ')
    add(adult(b.dam_id), {
      key: b.id,
      kind: 'geburt',
      day: b.birth_date,
      text: join(litter.length ? `${litter.length} ${word}${state}` : 'Junge nicht erfasst', sexes, b.sire && `V ${b.sire}`),
      alive,
      dead,
    })
  }

  for (const rows of perAnimalDay(input.weanings, (w) => young(w.offspring_id, w.animal_id)?.who.key ?? w.id, (w) => w.wean_date)) {
    const [w] = rows
    const y = young(w.offspring_id, w.animal_id)
    const age = y?.birthDate ? daysBetween(y.birthDate, w.wean_date) : null
    const what = w.reason === 'weggenommen' ? 'von der Mutter weggenommen' : sheep ? 'abgesetzt' : 'abgetränkt'
    add(y?.who, { key: w.id, kind: sheep ? 'absetzen' : 'abtraenken', day: w.wean_date, text: `${what}${age != null && age >= 0 ? ` mit ${age} Tagen` : ''}` })
  }

  // je Jungtier und Schritt gilt der neueste Entscheid; «später» ist nicht erledigt
  const latest = new Map<string, { d: DoneInput['decisions'][number]; who: DoneAnimal }>()
  for (const d of input.decisions) {
    const who = young(d.offspring_id, d.animal_id)?.who
    if (!who || d.decided_on > today) continue
    const k = `${d.step}|${who.key}`
    const prev = latest.get(k)
    if (!prev || d.decided_on >= prev.d.decided_on) latest.set(k, { d, who })
  }
  for (const { d, who } of latest.values()) {
    if (d.step === 'eimer' && (d.decision === 'eimer' || d.decision === 'mutter')) {
      add(who, { key: d.id, kind: 'eimer', day: d.decided_on, text: d.decision === 'eimer' ? 'auf Eimer umgestellt' : 'bleibt bei der Mutter', choice: d.decision })
    } else if (d.step === 'milchzusatz' && d.decision === 'erledigt') {
      add(who, { key: d.id, kind: 'milchzusatz', day: d.decided_on, text: 'Milchzusatz beendet' })
    }
  }

  for (const e of input.claws) add(adult(e.animal_id), { key: e.id, kind: 'klauen', day: e.exam_date, text: examSummary(e, species) })
  const clawDone = new Set(input.claws.map((e) => `${e.animal_id}|${e.exam_date}`))

  const journalWho = (j: DoneInput['journal'][number]): DoneAnimal | null => {
    const own = young(j.offspring_id, j.animal_id)?.who
    if (own) return own
    // Behandlungsjournal: auch Tiere ausserhalb der Herde, nur mit Ohrmarke oder Name
    const a = j.ear_tag ? byKey.get(animalKey(j.ear_tag)) : undefined
    if (a) return ofAnimal(a)
    if (!j.ear_tag && !j.animal_name) return null
    return { key: j.ear_tag ?? j.animal_name!, animalId: null, damId: null, ear_tag: j.ear_tag, lauf_nr: null, name: j.animal_name, title: j.animal_name ?? '', nr: bigDigits(j.ear_tag) || j.animal_name || 'ohne Ohrmarke', exited: false }
  }
  // mehrere Präparate oder Einträge am selben Tag: eine Zeile je Tier
  for (const category of ['trocken', 'behandlung', 'klauen'] as const) {
    const entries = input.journal.filter((j) => j.category === category)
    for (const rows of perAnimalDay(entries, (j) => journalWho(j)?.key ?? j.id, (j) => j.entry_date)) {
      const [j] = rows
      const base = { key: j.id, day: j.entry_date }
      if (category === 'trocken') add(journalWho(j), { ...base, kind: 'trockenstellen', text: 'trockengestellt' })
      else if (category === 'behandlung') {
        const what = [uniq(rows.map((r) => r.diagnosis)).join(', '), uniq(rows.map((r) => [r.medication, r.dose].filter(Boolean).join(' '))).join(', ')].filter(Boolean).join(' – ')
        add(journalWho(j), { ...base, kind: 'behandlung', text: what || uniq(rows.map((r) => r.text)).join(', ') || categoryLabel(category) })
      } else if (!clawDone.has(`${j.animal_id}|${j.entry_date}`)) add(journalWho(j), { ...base, kind: 'klauen', text: uniq(rows.map((r) => r.text || journalSummary(r))).join(', ') })
    }
  }

  for (const r of input.reminders) add(adult(r.animal_id), { key: r.id, kind: 'pendenz', day: r.done_on, text: join(r.title, r.due_date !== r.done_on && `fällig war ${fmtDate(r.due_date)}`) })
  return out
}

const byNr = (a: DoneItem, b: DoneItem) => a.who.nr.localeCompare(b.who.nr, 'de', { numeric: true })

/** Tage (neueste zuerst) → Arten → Tiere. Beim Tierarzt ohne die heutigen Behandlungen: die stehen dort schon unter
 * «Heute abgegeben». */
export function doneDays(items: DoneItem[], view: DoneView, from: string, today: string): DoneDay[] {
  const days = new Map<string, DoneItem[]>()
  for (const i of items) {
    if (i.day < from || !DONE_KINDS[view].includes(i.kind)) continue
    if (view === 'tierarzt' && i.kind === 'behandlung' && i.day === today) continue
    days.set(i.day, [...(days.get(i.day) ?? []), i])
  }
  return [...days]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, list]) => ({
      day,
      groups: KIND_ORDER.filter((k) => list.some((i) => i.kind === k)).map((kind) => ({ kind, items: list.filter((i) => i.kind === kind).sort(byNr) })),
    }))
}

/** Letzte Untersuchung vor `from`, wenn seither keine war: der ganze Durchgang bzw. alle vom selben Tag, je Tier das
 * neueste Ergebnis. */
export function lastRound(items: DoneItem[], from: string): DoneDay | null {
  const checks = items.filter((i) => i.kind === 'untersuchen').sort((a, b) => b.day.localeCompare(a.day))
  const [newest] = checks
  if (!newest || newest.day >= from) return null
  const rounds = new Set(checks.filter((i) => i.day === newest.day && i.roundId).map((i) => i.roundId))
  const seen = new Set<string>()
  const round = checks.filter((i) => {
    if (seen.has(i.who.key) || !(i.day === newest.day || rounds.has(i.roundId))) return false
    seen.add(i.who.key)
    return true
  })
  return { day: newest.day, groups: [{ kind: 'untersuchen', items: round.sort(byNr) }] }
}

/** Ergebnis einer Zeile, z.B. «12 untersucht: 9 trächtig, 2 leer, 1 unsicher»; null, wenn die Anzahl alles sagt.
 * `calving`: «Abkalbung» / «Ablammung» */
export function groupSummary(g: DoneGroup, calving: string): string | null {
  const n = g.items.length
  const count = (parts: [number, string][]) =>
    parts
      .filter(([x]) => x > 0)
      .map(([x, t]) => `${x} ${t}`)
      .join(', ')
  if (g.kind === 'untersuchen') return `${n} untersucht: ${count((['ja', 'nein', 'unsicher'] as const).map((r) => [g.items.filter((i) => i.result === r).length, RESULT_LABEL[r]]))}`
  if (g.kind === 'geburt') {
    const sum = (k: 'alive' | 'dead') => g.items.reduce((s, i) => s + (i[k] ?? 0), 0)
    const young = count([[sum('alive'), 'lebend'], [sum('dead'), 'tot']])
    return young ? `${n} ${calving}${n === 1 ? '' : 'en'}: ${young}` : null
  }
  if (g.kind === 'eimer') return count([[g.items.filter((i) => i.choice === 'eimer').length, 'auf Eimer'], [g.items.filter((i) => i.choice === 'mutter').length, 'bei der Mutter']])
  return null
}

export const donePreview = (items: DoneItem[]): string => previewNumbers(items.map((i) => i.who.nr))

export interface StallDoneData {
  /** geladener Zeitraum */
  from: string
  items: DoneItem[]
}

export async function loadStallDone(pg: PGlite, species: Species, from: string, today: string): Promise<StallDoneData> {
  type Row = Record<string, unknown>
  const q = (sql: string, params: unknown[] = []) => pg.query<Row>(sql, params).then((r) => r.rows)
  const s = (v: unknown) => (v == null || v === '' ? null : String(v))
  const ts = (v: unknown) => (v instanceof Date ? v.toISOString() : s(v))
  const range = [from, today]
  const sinceCheck = [addDays(today, -LAST_ROUND_DAYS), today]
  const checked = 'select animal_id from pregnancy_checks where deleted_at is null and check_date between $1::date and $2::date'

  const [animals, windowBirths, matings, damBirths, checks, weanings, decisions, journal, claws, reminders] = await Promise.all([
    q('select id, ear_tag, lauf_nr, name, birth_date, status, exit_date from animals where deleted_at is null'),
    q('select id from births where deleted_at is null and birth_date between $1::date and $2::date', range),
    q(
      `select id, animal_id, service_date, service_to, kind, sire_name, sire_ear_tag from matings
       where deleted_at is null and service_date <= $2::date and (service_date >= $3::date or service_to >= $3::date or animal_id in (${checked}))
       order by service_date, updated_at`,
      [...sinceCheck, from],
    ),
    q(`select dam_id, birth_date from births where deleted_at is null and dam_id in (${checked})`, sinceCheck),
    q('select id, animal_id, check_date, result, method, weeks, duration_unit, round_id, recorded_at from pregnancy_checks where deleted_at is null and check_date between $1::date and $2::date', sinceCheck),
    q('select id, offspring_id, animal_id, wean_date, reason from weanings where deleted_at is null and wean_date between $1::date and $2::date', range),
    q('select id, step, offspring_id, animal_id, decision, decided_on from stall_decisions where deleted_at is null and decided_on between $1::date and $2::date order by decided_on, updated_at', range),
    q(
      `select j.id, j.animal_id, j.offspring_id, j.ear_tag, j.animal_name, j.entry_date, j.category, j.text, j.diagnosis, j.medication, j.dose from animal_journal j
       where j.deleted_at is null and j.category in ('trocken', 'behandlung', 'klauen') and j.entry_date between $1::date and $2::date and ${notSupersededSql('j')}
       order by j.entry_date, j.updated_at`,
      range,
    ),
    loadClawExams(pg, undefined, from),
    // done_at ist ein Zeitpunkt: einen Tag weiter lesen, der lokale Tag entscheidet
    q('select id, animal_id, title, due_date, done_at from reminders where deleted_at is null and done_at >= $1::date - 1', [from]),
  ])

  // Jungtiere: ihre Geburt samt Geschwistern (Nummer im Wurf, Mutter)
  const youngIds = uniq([...weanings, ...decisions, ...journal].map((r) => s(r.offspring_id)))
  const offspring = await q(
    `select id, birth_id, import_key, animal_key, sex, stillborn, died_24h, died_on from birth_offspring
     where deleted_at is null and (birth_id = any($1::uuid[]) or birth_id in (select birth_id from birth_offspring where id = any($2::uuid[])))`,
    [windowBirths.map((b) => String(b.id)), youngIds],
  )
  const births = await q(
    `select b.id, b.dam_id, b.birth_date, b.sire_name, b.sire_ear_tag, coalesce(h.first_at, b.updated_at) as reported_at from births b
     left join (select row_id, min(changed_at) as first_at from data_history where table_name = 'births' group by row_id) h on h.row_id = b.id
     where b.deleted_at is null and b.id = any($1::uuid[])`,
    [uniq([...windowBirths.map((b) => String(b.id)), ...offspring.map((o) => String(o.birth_id))])],
  )

  const sire = (r: Row) => s(r.sire_name) ?? (r.sire_ear_tag ? shortEarTag(String(r.sire_ear_tag)) : null)
  const input: DoneInput = {
    animals: animals.map((a) => ({ id: String(a.id), ear_tag: String(a.ear_tag), lauf_nr: s(a.lauf_nr), name: s(a.name), birth_date: isoDate(a.birth_date), exited: a.status !== 'aktiv' || a.exit_date != null })),
    births: births.map((b) => ({ id: String(b.id), dam_id: String(b.dam_id), birth_date: isoDate(b.birth_date)!, reported_at: ts(b.reported_at), sire: sire(b) })),
    offspring: offspring.map((o) => ({
      id: String(o.id),
      birth_id: String(o.birth_id),
      import_key: s(o.import_key),
      animal_key: s(o.animal_key),
      sex: (o.sex as 'w' | 'm' | null) ?? null,
      stillborn: Boolean(o.stillborn),
      died_24h: Boolean(o.died_24h),
      died: o.died_on != null,
    })),
    matings: matings.map((m) => ({ id: String(m.id), animal_id: String(m.animal_id), service_date: isoDate(m.service_date)!, service_to: isoDate(m.service_to), kind: s(m.kind), sire: sire(m) })),
    damBirths: damBirths.map((b) => ({ dam_id: String(b.dam_id), birth_date: isoDate(b.birth_date)! })),
    checks: checks.map((c) => ({
      id: String(c.id),
      animal_id: String(c.animal_id),
      check_date: isoDate(c.check_date)!,
      result: c.result as PregnancyResult,
      method: (c.method as PregnancyMethod | null) ?? null,
      weeks: num(c.weeks),
      duration_unit: (c.duration_unit as DurationUnit | null) ?? null,
      round_id: s(c.round_id),
      recorded_at: ts(c.recorded_at) ?? '',
    })),
    weanings: weanings.map((w) => ({ id: String(w.id), offspring_id: s(w.offspring_id), animal_id: s(w.animal_id), wean_date: isoDate(w.wean_date)!, reason: s(w.reason) })),
    decisions: decisions.map((d) => ({ id: String(d.id), step: d.step as DecisionStep, offspring_id: s(d.offspring_id), animal_id: s(d.animal_id), decision: d.decision as DecisionValue, decided_on: isoDate(d.decided_on)! })),
    journal: journal.map((j) => ({
      id: String(j.id),
      animal_id: s(j.animal_id),
      offspring_id: s(j.offspring_id),
      ear_tag: s(j.ear_tag),
      animal_name: s(j.animal_name),
      entry_date: isoDate(j.entry_date)!,
      category: j.category as DoneInput['journal'][number]['category'],
      text: s(j.text) ?? '',
      diagnosis: s(j.diagnosis),
      medication: s(j.medication),
      dose: s(j.dose),
    })),
    claws,
    reminders: reminders.map((r) => ({ id: String(r.id), animal_id: String(r.animal_id), title: String(r.title), due_date: isoDate(r.due_date)!, done_on: localDateOf(r.done_at as string | Date) })),
  }
  return { from, items: buildDoneItems(input, species, from, today) }
}

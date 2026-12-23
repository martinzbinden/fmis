// Kalender, Ansicht «Trächtigkeit» (components/BreedingView.tsx): welche weiblichen Tiere besamt, beobachtet,
// untersucht oder zur Geburt überwacht werden müssen. Jedes Tier steht in höchstens einem Abschnitt; der Rest (zu jung,
// frisch abgekalbt, ohne Belegung) wird nur gezählt, damit die Summe zur Tierzahl passt.
//
// «Zu besamen» entscheidet lib/board.ts (serviceDue, serviceTarget): dieselben Tiere wie im Dashboard.
// Auswertung rein (testbar), das Laden steht darunter.

import type { PGlite } from '@electric-sql/pglite'
import { animalKey } from '@fmis/core/earTag'
import { serviceDue, serviceExcluded, serviceOpen, serviceTarget, type BoardCard, type ServiceRules } from './board'
import { loadChoicesByKey } from './breedingChoice'
import { loadCullingMarks } from './cullingMarks'
import type { Mark } from './cullingPlan'
import { GESTATION_DAYS, type MatingEvent, type Species } from './fertility'
import { addDays, daysBetween, isoDate, num } from './format'
import { gestationBySireBreed, loadPedigreeBreeds, serviceShift, sireBreedOf, type GestationBirth, type GestationShift } from './gestationHint'
import type { Preselection } from './lambRecommendation'
import { CYCLE_DAYS } from './markerColor'
import { isYoung, latestPregnancy, monthsBetween } from './pregnancy'
import type { StallRules } from './stallRules'
import type { TodayAnimal } from './today'
import type { PregnancyCheck } from '../types'
import { pendingChecks } from './vetVisit'

/** «Bald zu besamen»: Solldatum in so vielen Tagen; bei Kühen kürzer, sonst stünde jede frisch abgekalbte da */
export const SOON_DAYS = { heifer: 42, cow: 14 }
/** Brunst beobachten: so viele Tage vor und nach dem 1. und 2. Zyklus */
export const HEAT_MARGIN = 3
/** So weit voraus kennt die Liste Untersuchungen (für die Termine, lib/stallAgenda.ts) */
export const CHECK_HORIZON_DAYS = 14

export interface BreedingAnimal extends TodayAnimal {
  birthDate: string | null
  choice: Preselection | null
  mark: Mark | null
}

export type BreedingMating = Pick<MatingEvent, 'service_date' | 'service_to' | 'kind' | 'sire_name' | 'sire_breed'> & { animal_id: string }
export type BreedingCheck = Pick<PregnancyCheck, 'animal_id' | 'check_date' | 'result' | 'recorded_at' | 'examiner' | 'method' | 'weeks'>

/** Alle Zeilen der Herde (auch von abgegangenen Tieren: für die Tragzeit je Vaterrasse) */
export interface BreedingInput {
  /** aktive weibliche Tiere */
  animals: BreedingAnimal[]
  matings: BreedingMating[]
  births: GestationBirth[]
  checks: BreedingCheck[]
}

/** Offenes Tier: zu besamen, bald zu besamen oder nicht vorgesehen */
export interface OpenEntry {
  animal: BreedingAnimal
  /** ab diesem Tag besamen */
  target: string
  /** Tage seit dem Solldatum (negativ = noch so viele Tage) */
  daysDue: number
  lastBirth: string | null
  /** Rind ohne Geburt: Alter in Monaten */
  ageMonths: number | null
  /** Rind: Alter bei der Abkalbung, wenn es heute aufnimmt */
  earliestCalvingMonths: number | null
  /** Kuh: Tage seit der letzten Abkalbung */
  lactationDay: number | null
  /** Belegungen seit der letzten Geburt */
  services: number
  /** «leer» untersucht am … */
  emptyOn: string | null
  excluded: 'mast' | 'schlachten' | null
}

export interface HeatWindow {
  from: string
  to: string
}

/** Belegtes oder trächtiges Tier */
export interface MatedEntry {
  animal: BreedingAnimal
  status: 'belegt' | 'unsicher' | 'traechtig'
  /** letzte Belegung seit der letzten Geburt; null: trächtig untersucht ohne erfasste Belegung */
  serviceDate: string | null
  /** Ende bei einer Belegung über einen Zeitraum, sonst null */
  serviceTo: string | null
  sire: string | null
  /** Tag der Trächtigkeit bzw. seit der Belegung (Beginn) */
  day: number | null
  /** erwarteter Termin, bei einem Zeitraum von/bis */
  expected: string | null
  expectedTo: string | null
  shift: GestationShift | null
  /** Datum der letzten Untersuchung seit der Belegung */
  checkedOn: string | null
  /** Untersuchung fällig ab (auch künftig, bis CHECK_HORIZON_DAYS voraus) */
  checkDue: string | null
  /** Rindvieh, nicht untersucht: laufendes oder nächstes Fenster zum Beobachten der Brunst */
  heat: HeatWindow | null
}

export interface BreedingList {
  total: number
  due: OpenEntry[]
  soon: OpenEntry[]
  heat: MatedEntry[]
  overdue: MatedEntry[]
  check: MatedEntry[]
  mated: MatedEntry[]
  excluded: OpenEntry[]
  /** nur gezählt: noch zu jung · kurz nach der Abkalbung · nicht belegt oder leer, ohne Solldatum */
  rest: { young: number; fresh: number; open: number }
}

/** Laufendes oder nächstes Fenster (1. oder 2. Zyklus ± 3 Tage) nach einer Belegung; null, wenn beide vorbei sind. */
export function heatWindow(serviceDate: string, today: string, species: Species): HeatWindow | null {
  for (const n of [1, 2]) {
    const mid = CYCLE_DAYS[species] * n
    const to = addDays(serviceDate, mid + HEAT_MARGIN)
    if (to >= today) return { from: addDays(serviceDate, mid - HEAT_MARGIN), to }
  }
  return null
}

const byAnimal = <T,>(rows: T[], id: (r: T) => string): Map<string, T[]> => {
  const m = new Map<string, T[]>()
  for (const r of rows) {
    const list = m.get(id(r))
    if (list) list.push(r)
    else m.set(id(r), [r])
  }
  return m
}

export interface BreedingOptions {
  species: Species
  today: string
  /** Grundwert: Untersuchen ab Tag (wie Ansicht «Tierarzt») */
  rules: StallRules
  /** besamen ab: Regeln der Gruppe des Tiers */
  rulesOf: (animalId: string) => ServiceRules
  /** nur diese Tiere (gewählter Stall) */
  include?: (animalId: string) => boolean
}

export function buildBreedingList(input: BreedingInput, opts: BreedingOptions): BreedingList {
  const { species, today, rules } = opts
  const gestation = GESTATION_DAYS[species]
  const animals = opts.include ? input.animals.filter((a) => opts.include!(a.id)) : input.animals
  const matings = byAnimal([...input.matings].sort((a, b) => a.service_date.localeCompare(b.service_date)), (m) => m.animal_id)
  const births = byAnimal(input.births, (b) => b.dam_id)
  const checks = byAnimal(input.checks, (c) => c.animal_id)
  const stats = species === 'cattle' ? gestationBySireBreed(input.births, input.matings) : null
  // gleiche Regel wie «Trächtigkeit untersuchen» beim Tierarzt, auch was in den nächsten Tagen fällig wird
  const checkDue = new Map(
    pendingChecks({ animals, matings: input.matings, births: input.births, checks: input.checks }, rules, addDays(today, CHECK_HORIZON_DAYS)).map((p) => [p.animal.id, addDays(p.serviceDate, rules.kontrolleFromDays)]),
  )

  const out: BreedingList = { total: animals.length, due: [], soon: [], heat: [], overdue: [], check: [], mated: [], excluded: [], rest: { young: 0, fresh: 0, open: 0 } }
  for (const a of animals) {
    const own = matings.get(a.id) ?? []
    const lastBirth = (births.get(a.id) ?? []).reduce<string | null>((max, b) => (!max || b.birth_date > max ? b.birth_date : max), null)
    const since = own.filter((m) => !lastBirth || m.service_date > lastBirth)
    const last = own.at(-1)
    const pregnancy = latestPregnancy(checks.get(a.id) ?? [], lastBirth)
    // dieselben Angaben wie auf der Dashboard-Karte (lib/board.ts buildCards)
    const card: Pick<BoardCard, 'sex' | 'choice' | 'cullMark' | 'birthDate' | 'lastBirth' | 'lastService' | 'pregnancy'> = {
      sex: 'w',
      choice: a.choice,
      cullMark: a.mark,
      birthDate: a.birthDate,
      lastBirth,
      lastService: last ? { date: last.service_date, to: last.service_to, kind: last.kind, sire: last.sire_name, sireBreed: last.sire_breed ?? null, daysAgo: daysBetween(last.service_date, today) } : null,
      pregnancy,
    }

    if (serviceOpen(card, today)) {
      const serviceRules = opts.rulesOf(a.id)
      const target = serviceTarget(card, serviceRules)
      const young = a.birthDate != null && isYoung({ birth_date: a.birthDate }, today)
      if (target == null) {
        if (!lastBirth && young) out.rest.young++
        else out.rest.open++
        continue
      }
      if (target > addDays(today, lastBirth ? SOON_DAYS.cow : SOON_DAYS.heifer)) {
        if (lastBirth) out.rest.fresh++
        else out.rest.young++
        continue
      }
      const entry: OpenEntry = {
        animal: a,
        target,
        daysDue: daysBetween(target, today),
        lastBirth,
        ageMonths: !lastBirth && a.birthDate ? monthsBetween(a.birthDate, today) : null,
        earliestCalvingMonths: !lastBirth && a.birthDate ? monthsBetween(a.birthDate, addDays(today, gestation)) : null,
        lactationDay: lastBirth ? daysBetween(lastBirth, today) : null,
        services: since.length,
        emptyOn: pregnancy?.result === 'nein' ? pregnancy.date : null,
        excluded: serviceExcluded(card),
      }
      if (entry.excluded) out.excluded.push(entry)
      else if (serviceDue(card, serviceRules, today)) out.due.push(entry)
      else out.soon.push(entry)
      continue
    }

    const m = since.at(-1) ?? null
    // ein Ergebnis vor der letzten Belegung gilt nicht mehr für diese
    const checked = pregnancy && (!m || pregnancy.date >= m.service_date) ? pregnancy : null
    const range = !!m?.service_to && m.service_to !== m.service_date
    const expected = m ? addDays(m.service_date, gestation) : null
    const entry: MatedEntry = {
      animal: a,
      status: checked?.result === 'ja' ? 'traechtig' : checked?.result === 'unsicher' ? 'unsicher' : 'belegt',
      serviceDate: m?.service_date ?? null,
      serviceTo: range ? m!.service_to : null,
      sire: m?.sire_name ?? null,
      day: m ? daysBetween(m.service_date, today) : null,
      expected,
      expectedTo: m ? addDays(m.service_to ?? m.service_date, gestation) : null,
      shift: serviceShift(m, stats, gestation),
      checkedOn: checked?.date ?? null,
      checkDue: checkDue.get(a.id) ?? null,
      heat: species === 'cattle' && m && !range && !checked ? heatWindow(m.service_date, today, species) : null,
    }
    if (entry.expectedTo && entry.expectedTo < today) out.overdue.push(entry)
    else if (entry.heat && entry.heat.from <= today) out.heat.push(entry)
    else if (entry.checkDue && entry.checkDue <= today) out.check.push(entry)
    else out.mated.push(entry)
  }

  const nr = (x: { animal: TodayAnimal }) => x.animal.lauf_nr ?? x.animal.ear_tag
  const byNr = (x: { animal: TodayAnimal }, y: { animal: TodayAnimal }) => nr(x).localeCompare(nr(y), 'de', { numeric: true })
  const byDate = <T extends { animal: TodayAnimal }>(date: (x: T) => string | null) => (x: T, y: T) => (date(x) ?? '9999').localeCompare(date(y) ?? '9999') || byNr(x, y)
  for (const list of [out.due, out.soon, out.excluded]) list.sort(byDate((x) => x.target))
  out.heat.sort(byDate((x) => x.heat!.to))
  out.check.sort(byDate((x) => x.checkDue))
  for (const list of [out.overdue, out.mated]) list.sort(byDate((x) => x.expected))
  return out
}

/** Alle belegten und trächtigen Tiere über die Abschnitte hinweg */
export const allMated = (l: BreedingList): MatedEntry[] => [...l.overdue, ...l.heat, ...l.check, ...l.mated]

/** «18 Tiere: 4 zu besamen · 2 bald · 7 belegt · 1 trächtig» */
export function breedingSummary(l: BreedingList): string {
  const mated = allMated(l)
  const pregnant = mated.filter((e) => e.status === 'traechtig').length
  const parts: [number, string][] = [
    [l.due.length, 'zu besamen'],
    [l.soon.length, 'bald'],
    [mated.length - pregnant, 'belegt'],
    [pregnant, 'trächtig'],
    [l.excluded.length, 'nicht vorgesehen'],
  ]
  const text = parts.filter(([n]) => n > 0).map(([n, t]) => `${n} ${t}`).join(' · ')
  return `${l.total} ${l.total === 1 ? 'Tier' : 'Tiere'}${text ? `: ${text}` : ''}`
}

/** «6 noch zu jung, 3 kurz nach der Abkalbung»; null ohne */
export function restText(rest: BreedingList['rest'], species: Species): string | null {
  const parts = [
    rest.young > 0 ? `${rest.young} noch zu jung` : null,
    rest.fresh > 0 ? `${rest.fresh} kurz nach der ${species === 'sheep' ? 'Ablammung' : 'Abkalbung'}` : null,
    rest.open > 0 ? `${rest.open} nicht belegt oder leer` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(', ') : null
}

const days = (n: number) => `${n} ${n === 1 ? 'Tag' : 'Tagen'}`

/** Zeile unter einem offenen Tier: «21 Monate · seit 190 Tagen fällig · kalbt frühestens mit 30 Monaten» */
export function openText(e: OpenEntry, species: Species, fmt: (iso: string) => string): string {
  const due = e.daysDue > 0 ? `seit ${days(e.daysDue)} fällig` : e.daysDue === 0 ? 'heute fällig' : `ab ${fmt(e.target)} (in ${days(-e.daysDue)})`
  const service = species === 'sheep' ? (e.services === 1 ? 'Belegung' : 'Belegungen') : e.services === 1 ? 'Besamung' : 'Besamungen'
  return [
    e.lactationDay != null ? `Laktationstag ${e.lactationDay}` : e.ageMonths != null ? `${e.ageMonths} Monate` : null,
    due,
    e.earliestCalvingMonths != null && e.daysDue >= 0 ? `kalbt frühestens mit ${e.earliestCalvingMonths} Monaten` : null,
    e.services > 0 ? `bisher ${e.services} ${service}` : null,
    e.emptyOn ? `leer untersucht am ${fmt(e.emptyOn)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

export async function loadBreeding(pg: PGlite, species: Species): Promise<BreedingInput> {
  const [animals, matings, births, checks, breeds, choices, marks] = await Promise.all([
    pg.query<TodayAnimal & { birth_date: unknown }>(`select id, ear_tag, lauf_nr, name, birth_date from animals where deleted_at is null and status = 'aktiv' and coalesce(sex, 'w') = 'w'`),
    pg.query<Record<string, unknown>>('select animal_id, service_date, service_to, kind, sire_name, sire_ear_tag, sire_breed, sire_key from matings where deleted_at is null order by service_date, updated_at'),
    pg.query<{ dam_id: string; birth_date: unknown; conception_date: unknown }>('select dam_id, birth_date, conception_date from births where deleted_at is null'),
    pg.query<Record<string, unknown>>('select animal_id, check_date, result, recorded_at, examiner, method, weeks from pregnancy_checks where deleted_at is null'),
    // Vaterrasse von Hand erfasster Belegungen (Tragzeit-Hinweis, nur Rindvieh)
    species === 'cattle' ? loadPedigreeBreeds(pg) : new Map<string, string>(),
    loadChoicesByKey(pg),
    loadCullingMarks(pg),
  ])
  return {
    animals: animals.rows.map((a) => ({
      id: a.id,
      ear_tag: a.ear_tag,
      lauf_nr: a.lauf_nr,
      name: a.name,
      birthDate: isoDate(a.birth_date),
      choice: choices.get(animalKey(a.ear_tag) ?? '') ?? null,
      mark: marks.get(a.id) ?? null,
    })),
    matings: matings.rows.map((m) => ({
      animal_id: String(m.animal_id),
      service_date: isoDate(m.service_date)!,
      service_to: isoDate(m.service_to),
      kind: (m.kind as MatingEvent['kind']) ?? null,
      sire_name: (m.sire_name as string | null) || (m.sire_ear_tag as string | null) || null,
      sire_breed: sireBreedOf(m, breeds),
    })),
    births: births.rows.map((b) => ({ dam_id: b.dam_id, birth_date: isoDate(b.birth_date)!, conception_date: isoDate(b.conception_date) })),
    checks: checks.rows.map((c) => ({
      animal_id: String(c.animal_id),
      check_date: isoDate(c.check_date)!,
      result: c.result as PregnancyCheck['result'],
      recorded_at: c.recorded_at instanceof Date ? c.recorded_at.toISOString() : String(c.recorded_at),
      examiner: (c.examiner as string | null) ?? null,
      method: (c.method as PregnancyCheck['method']) ?? null,
      weeks: num(c.weeks),
    })),
  }
}

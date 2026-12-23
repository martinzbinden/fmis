// Lädt alles, was Tierdetail und Ausmerzliste je Muttertier brauchen, in
// wenigen Abfragen und rechnet die Kennzahlen (Fruchtbarkeit, Leistung im
// Herdenvergleich, Zellzahl, Zuchtwerte). Herdenvergleich nur unter den
// aktiven weiblichen Tieren — wie im bisherigen Selektionsablauf, der nur
// den aktuellen Bestand kannte.

import type { PGlite } from '@electric-sql/pglite'
import { computeFertility, GESTATION_DAYS, type FertilityStatus, type MatingEvent, type Species } from './fertility'
import { gestationBySireBreed, loadPedigreeBreeds, serviceShift, sireBreedOf, type GestationShift } from './gestationHint'
import { computeHerdPerformance, geoMean, RUNNING_STANDARD, type PerformanceMetrics } from './herdPerformance'
import { isoDate, num } from './format'
import { notSupersededSql } from './journal'
import { lactationDayAt } from './lactationDay'
import { analyzeLactations, buildTestDayModel, type TestPoint } from './lactationCurves'
import { trendsByAnimal, type LactationTrend } from './lactationTrend'
import { latestPregnancy, monthsBetween, type PregnancyStatus } from './pregnancy'
import type { CullingInput } from './culling'
import type { Animal, PregnancyCheck } from '../types'

export interface BreedingValueEntry {
  value: number
  reliability: number | null
  eval_date: string
  base: string | null
}

export interface OffspringRow {
  id: string
  ear_tag: string | null
  sex: 'w' | 'm' | null
  stillborn: boolean
  died_24h: boolean
  /** vor dem Markieren verendet (schema/0018) */
  died_on: string | null
  birth_weight_kg: number | null
}

export interface BirthRow {
  id: string
  birth_date: string
  parity: number | null
  sire_key: string | null
  sire_ear_tag: string | null
  sire_name: string | null
  ease: number | null
  source: string
  offspring: OffspringRow[]
}

export interface MatingRow extends MatingEvent {
  id: string
  seq: number | null
  sire_ear_tag: string | null
  source: string
}

export interface AnimalContext {
  animal: Animal
  births: BirthRow[]
  matings: MatingRow[]
  fertility: FertilityStatus
  performance: PerformanceMetrics | undefined
  currentLactationScc: (number | null)[]
  /** Proben der laufenden Laktation mit Laktationstag (für die stadienabhängige Zellzahl). */
  currentLactationTests: { scc: number | null; dim: number | null }[]
  /** Für die Karte: Beginn der laufenden Laktation (letzte Geburt oder Abkalbedatum der letzten Milchprüfung, das
   * spätere; auch für Tiere ohne erfasste Geburt) und ihre Milchprüfungen; `lab` = mit Gehalten (offiziell, SMG) */
  lactationStart: string | null
  lactationTests: LactationTest[]
  breedingValues: Record<string, BreedingValueEntry>
  lactationNumber: number | null
  /** Tage mit Krankheit/Behandlung im Journal der letzten 12 Monate. */
  healthEvents12m: { date: string; diagnosis: string | null }[]
  /** Tendenz über die Laktationen (lib/lactationTrend.ts; F+E, ohne erste Wägung). */
  trend: LactationTrend | undefined
  /** Trächtigkeitsuntersuchung seit der letzten Geburt (null = keine). */
  pregnancy: PregnancyStatus | null
  /** Alter in ganzen Monaten (null = Geburtsdatum unbekannt). */
  ageMonths: number | null
  /** Zellzahl je Laktation: geometrisches Mittel der Proben (Tsd./ml), aufsteigend nach Laktation */
  sccByLactation: SccLevel[]
  /** Rindvieh, mit erwarteter Geburt aus einer Belegung: die Vaterrasse trug auf dem Betrieb bisher kürzer oder länger
   * (lib/gestationHint.ts); null = kein Hinweis */
  gestationShift?: GestationShift | null
  /** neueste Laktation aus dem Herdebuch (Tier-Info der galten Tiere); null ohne */
  lastLactation?: LastLactation | null
}

export interface LastLactation {
  number: number
  milkKg: number
  days: number | null
}

/** Laktation mit der höchsten Nummer; unter ihren Abschlussarten jene mit den meisten Melktagen (die ganze, nicht die
 * Standardlaktation), die Prognose einer laufenden (RUNNING_STANDARD) nur ohne andere. */
export function lastLactationOf(rows: { lactation_number?: unknown; closure_type?: unknown; milk_kg?: unknown; days_in_milk?: unknown }[]): LastLactation | null {
  let best: (LastLactation & { forecast: boolean }) | null = null
  for (const r of rows) {
    const number = num(r.lactation_number)
    const milkKg = num(r.milk_kg)
    if (number == null || milkKg == null || milkKg <= 0) continue
    const c = { number, milkKg, days: num(r.days_in_milk), forecast: num(r.closure_type) === RUNNING_STANDARD }
    const better = !best || c.number > best.number || (c.number === best.number && (best.forecast !== c.forecast ? best.forecast : (c.days ?? 0) > (best.days ?? 0)))
    if (better) best = c
  }
  return best && { number: best.number, milkKg: best.milkKg, days: best.days }
}

/** Milchprüfung der laufenden Laktation (Karte: Felder «Letzte Wägung», «Gehalte», «Milch dieser Laktation») */
export interface LactationTest {
  date: string
  scc: number | null
  /** mit Gehalten (offiziell, SMG) */
  lab: boolean
  /** Tagesmilch kg */
  milk: number | null
  fat: number | null
  protein: number | null
  lactose: number | null
  /** Harnstoff mg/dl */
  urea: number | null
}

export interface SccLevel {
  lactation_number: number
  /** geometrisches Mittel, Tsd./ml */
  scc: number
  tests: number
}

/** Zellzahl je Laktation aus den Proben mit Laktationsnummer (geometrisches Mittel, wie die Zellzahl Ø 12 Monate). */
export function sccByLactation(tests: { lactation_number?: unknown; cell_count: unknown }[]): SccLevel[] {
  const by = new Map<number, number[]>()
  for (const t of tests) {
    const nr = num(t.lactation_number)
    const c = num(t.cell_count)
    if (nr == null || nr <= 0 || c == null || c <= 0) continue
    by.set(nr, [...(by.get(nr) ?? []), c])
  }
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([nr, cs]) => ({ lactation_number: nr, scc: Math.round(geoMean(cs) ?? 0), tests: cs.length }))
}

/** Laufende Laktation für die Karte (Feld «Letzte Wägung»): Tests sind nach Datum sortiert. */
function cardLactation(tests: Record<string, unknown>[], lastBirth: string | null): { lactationStart: string | null; lactationTests: LactationTest[] } {
  const last = tests[tests.length - 1]
  const testCalving = last ? isoDate(last.calving_date) : null
  const start = [lastBirth, testCalving].filter((d): d is string => !!d).sort().pop() ?? null
  if (!start) return { lactationStart: null, lactationTests: [] }
  return {
    lactationStart: start,
    lactationTests: tests
      .filter((t) => (isoDate(t.test_date) ?? '') >= start)
      .map((t) => ({
        date: isoDate(t.test_date)!,
        scc: num(t.cell_count),
        lab: num(t.protein_pct) != null || num(t.fat_pct) != null,
        milk: num(t.milk_kg),
        fat: num(t.fat_pct),
        protein: num(t.protein_pct),
        lactose: num(t.lactose_pct),
        urea: num(t.urea_mg_dl),
      })),
  }
}

/** Tendenz über die Laktationen je Tier: Testtag-Vergleich wie in der Laktationsauswertung (F+E, erste Wägung
 * weggelassen — Säugezeit). Auch für die Säulen in der Milchwägung (lib/milkRowInfo.ts). */
export function lactationTrends(tests: (Record<string, unknown> & { animal_id: string })[], lactations: Record<string, unknown>[]): Map<string, LactationTrend> {
  const curveTests: TestPoint[] = tests
    .filter((t) => t.calving_date != null && t.lactation_number != null)
    .map((t) => ({
      animal_id: t.animal_id,
      lactation_number: num(t.lactation_number)!,
      calving_date: isoDate(t.calving_date)!,
      test_date: isoDate(t.test_date)!,
      milk_kg: num(t.milk_kg) ?? 0,
      fat_pct: num(t.fat_pct),
      protein_pct: num(t.protein_pct),
    }))
  const curves = analyzeLactations(curveTests, buildTestDayModel(curveTests, 'fe'), 1)
  // läuft = alle Abschlussarten dieser Laktation sind "laufend/Prognose" (≥ 7)
  const closures = new Map<string, number[]>()
  for (const l of lactations) {
    const key = `${l.animal_id}|${num(l.lactation_number)}`
    closures.set(key, [...(closures.get(key) ?? []), num(l.closure_type) ?? 0])
  }
  return trendsByAnimal(curves.values(), (id, nr) => {
    const c = closures.get(`${id}|${nr}`)
    return c == null || c.every((x) => x >= 7)
  })
}

export async function loadHerdContext(pg: PGlite, species: Species, today: string): Promise<Map<string, AnimalContext>> {
  const yearAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10)
  const [animals, lactations, tests, births, offspring, matings, bvs, health, pregnancy, pedigreeBreeds] = await Promise.all([
    pg.query<Animal>('select * from animals where deleted_at is null'),
    pg.query<Record<string, unknown>>(
      'select animal_id, lactation_number, closure_type, milk_kg, fat_kg, protein_kg, days_in_milk, calving_date from lactations where deleted_at is null',
    ),
    pg.query<Record<string, unknown> & { animal_id: string; test_date: unknown; cell_count: unknown }>(
      `select animal_id, test_date, cell_count, calving_date, lactation_number, milk_kg, fat_pct, protein_pct, lactose_pct, urea_mg_dl
       from milk_tests where deleted_at is null order by test_date`,
    ),
    pg.query<Record<string, unknown>>('select * from births where deleted_at is null'),
    pg.query<Record<string, unknown>>('select * from birth_offspring where deleted_at is null'),
    pg.query<Record<string, unknown>>('select * from matings where deleted_at is null'),
    pg.query<Record<string, unknown>>('select * from breeding_values where deleted_at is null order by eval_date'),
    pg.query<{ animal_id: string; entry_date: unknown; diagnosis: string | null }>(
      `select animal_id, entry_date, max(diagnosis) as diagnosis from animal_journal j
       where deleted_at is null and category in ('krankheit', 'behandlung') and entry_date >= $1 and ${notSupersededSql('j')}
       group by animal_id, entry_date`,
      [yearAgo],
    ),
    pg.query<PregnancyCheck>('select * from pregnancy_checks where deleted_at is null'),
    // Vaterrasse von Hand erfasster Belegungen (Tragzeit-Hinweis, nur Rindvieh)
    species === 'cattle' ? loadPedigreeBreeds(pg) : new Map<string, string>(),
  ])

  const byAnimal = <T>(rows: T[], key: (r: T) => string) => {
    const m = new Map<string, T[]>()
    for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r])
    return m
  }

  const offspringByBirth = byAnimal(offspring.rows, (r) => String(r.birth_id))
  const birthsByDam = byAnimal(
    births.rows.map((b): BirthRow & { dam_id: string } => ({
      id: String(b.id),
      dam_id: String(b.dam_id),
      birth_date: isoDate(b.birth_date)!,
      parity: num(b.parity),
      sire_key: (b.sire_key as string) ?? null,
      sire_ear_tag: (b.sire_ear_tag as string) ?? null,
      sire_name: (b.sire_name as string) ?? null,
      ease: num(b.ease),
      source: String(b.source),
      offspring: (offspringByBirth.get(String(b.id)) ?? []).map((o) => ({
        id: String(o.id),
        ear_tag: (o.ear_tag as string) ?? null,
        sex: (o.sex as 'w' | 'm') ?? null,
        stillborn: Boolean(o.stillborn),
        died_24h: Boolean(o.died_24h),
        died_on: isoDate(o.died_on),
        birth_weight_kg: num(o.birth_weight_kg),
      })),
    })),
    (b) => b.dam_id,
  )
  const conceptionByBirth = new Map(births.rows.map((b) => [String(b.id), isoDate(b.conception_date)]))
  const matingRows = matings.rows.map((m): MatingRow & { animal_id: string } => ({
    id: String(m.id),
    animal_id: String(m.animal_id),
    service_date: isoDate(m.service_date)!,
    service_to: isoDate(m.service_to),
    kind: (m.kind as MatingEvent['kind']) ?? null,
    seq: num(m.seq),
    sire_key: (m.sire_key as string) ?? null,
    sire_ear_tag: (m.sire_ear_tag as string) ?? null,
    sire_name: (m.sire_name as string) ?? null,
    sire_breed: sireBreedOf(m, pedigreeBreeds),
    source: String(m.source),
  }))
  const matingsByAnimal = byAnimal(matingRows, (m) => m.animal_id)
  // Tragzeit je Vaterrasse aus den eigenen Abkalbungen: einmal je Laden, nur Rindvieh
  const gestation =
    species === 'cattle'
      ? gestationBySireBreed(
          births.rows.map((b) => ({ dam_id: String(b.dam_id), birth_date: isoDate(b.birth_date)!, conception_date: isoDate(b.conception_date) })),
          matingRows,
        )
      : null
  const lactationsByAnimal = byAnimal(lactations.rows, (l) => String(l.animal_id))
  const healthByAnimal = byAnimal(health.rows, (h) => h.animal_id)
  const testsByAnimal = byAnimal(tests.rows, (t) => t.animal_id)
  const bvByAnimal = new Map<string, Record<string, BreedingValueEntry>>()
  for (const bv of bvs.rows) {
    const rec = bvByAnimal.get(String(bv.animal_id)) ?? {}
    // nach eval_date sortiert geladen — der neueste Wert gewinnt
    rec[String(bv.trait)] = {
      value: num(bv.value)!,
      reliability: num(bv.reliability),
      eval_date: isoDate(bv.eval_date)!,
      base: (bv.base as string) ?? null,
    }
    bvByAnimal.set(String(bv.animal_id), rec)
  }

  const herd = animals.rows.filter((a) => a.status === 'aktiv' && a.sex !== 'm')
  const performance = computeHerdPerformance(
    herd.map((a) => ({
      id: a.id,
      birth_date: isoDate(a.birth_date),
      lactations: (lactationsByAnimal.get(a.id) ?? []).map((l) => ({
        lactation_number: num(l.lactation_number)!,
        closure_type: num(l.closure_type)!,
        milk_kg: num(l.milk_kg),
        fat_kg: num(l.fat_kg),
        protein_kg: num(l.protein_kg),
        days_in_milk: num(l.days_in_milk),
        calving_date: isoDate(l.calving_date),
      })),
      tests: (testsByAnimal.get(a.id) ?? []).map((t) => ({ test_date: isoDate(t.test_date)!, cell_count: num(t.cell_count) })),
    })),
    today,
  )

  const trends = lactationTrends(tests.rows, lactations.rows)

  const checksByAnimal = byAnimal(
    pregnancy.rows.map((c) => ({
      ...c,
      check_date: isoDate(c.check_date)!,
      weeks: num(c.weeks),
      recorded_at: (c.recorded_at as unknown) instanceof Date ? (c.recorded_at as unknown as Date).toISOString() : String(c.recorded_at),
    })),
    (c) => c.animal_id,
  )

  const out = new Map<string, AnimalContext>()
  for (const a of animals.rows) {
    const animal = { ...a, birth_date: isoDate(a.birth_date), entry_date: isoDate(a.entry_date), exit_date: isoDate(a.exit_date) }
    const animalBirths = (birthsByDam.get(a.id) ?? []).sort((x, y) => x.birth_date.localeCompare(y.birth_date))
    const animalMatings = (matingsByAnimal.get(a.id) ?? []).sort((x, y) => x.service_date.localeCompare(y.service_date))
    const fertility = computeFertility(
      animalBirths.map((b) => ({ birth_date: b.birth_date, parity: b.parity, conception_date: conceptionByBirth.get(b.id) ?? null })),
      animalMatings,
      species,
      today,
    )
    const lastBirth = fertility.last_birth
    const lactNumbers = (lactationsByAnimal.get(a.id) ?? []).map((l) => num(l.lactation_number) ?? 0)
    const parities = animalBirths.map((b) => b.parity ?? 0)
    // Milchwägungen tragen die Laktationsnummer auch dann, wenn (noch) keine Laktation abgeschlossen ist
    const testLacts = (testsByAnimal.get(a.id) ?? []).map((t) => num(t.lactation_number) ?? 0)
    const maxLact = Math.max(0, ...lactNumbers, ...parities, ...testLacts)
    out.set(a.id, {
      animal,
      births: animalBirths,
      matings: animalMatings,
      fertility,
      performance: performance.get(a.id),
      currentLactationScc: lastBirth
        ? (testsByAnimal.get(a.id) ?? []).filter((t) => (isoDate(t.test_date) ?? '') >= lastBirth).map((t) => num(t.cell_count))
        : [],
      currentLactationTests: lastBirth
        ? (testsByAnimal.get(a.id) ?? [])
            .filter((t) => (isoDate(t.test_date) ?? '') >= lastBirth)
            .map((t) => ({ scc: num(t.cell_count), dim: lactationDayAt(lastBirth, isoDate(t.test_date)) }))
        : [],
      ...cardLactation(testsByAnimal.get(a.id) ?? [], lastBirth),
      breedingValues: bvByAnimal.get(a.id) ?? {},
      lactationNumber: maxLact || null,
      healthEvents12m: (healthByAnimal.get(a.id) ?? []).map((h) => ({ date: isoDate(h.entry_date)!, diagnosis: h.diagnosis })),
      trend: trends.get(a.id),
      pregnancy: latestPregnancy(checksByAnimal.get(a.id) ?? [], lastBirth),
      ageMonths: animal.birth_date ? monthsBetween(animal.birth_date, today) : null,
      sccByLactation: sccByLactation(testsByAnimal.get(a.id) ?? []),
      gestationShift: fertility.expected_birth ? serviceShift(fertility.last_service, gestation, GESTATION_DAYS[species]) : null,
      lastLactation: lastLactationOf(lactationsByAnimal.get(a.id) ?? []),
    })
  }
  return out
}

/** Eingabe für lib/culling.ts cullingReasons (Ausmerzliste und Tierdetail). */
export function cullingInput(ctx: AnimalContext, species: Species): CullingInput {
  return {
    species,
    fertility: ctx.fertility,
    performance: ctx.performance,
    currentLactationScc: ctx.currentLactationScc,
    currentLactationTests: ctx.currentLactationTests,
    breedingValues: latestValues(ctx.breedingValues),
    lactationNumber: ctx.lactationNumber,
    recentOffspring: ctx.births.slice(-2).flatMap((b) => b.offspring),
    healthEvents12m: ctx.healthEvents12m,
    trend: ctx.trend,
    pregnancy: ctx.pregnancy,
    ageMonths: ctx.ageMonths,
  }
}

/** Nur die Werte je Merkmal — Eingabe für lib/culling.ts. */
export function latestValues(bvs: Record<string, BreedingValueEntry>): Record<string, number> {
  return Object.fromEntries(Object.entries(bvs).map(([k, v]) => [k, v.value]))
}

export interface LitterSummary {
  /** Wurfgrössen (inkl. tot geborene), älteste zuerst */
  sizes: number[]
  mean: number | null
  /** davon lebend geboren (ohne tot geboren/verendet < 24 h) */
  aliveMean: number | null
}

/** Wurfgrössen eines Muttertiers aus den erfassten bzw. importierten Geburten. */
export function litterSummary(births: Pick<BirthRow, 'birth_date' | 'offspring'>[]): LitterSummary {
  const withOffspring = [...births].filter((b) => b.offspring.length > 0).sort((a, b) => a.birth_date.localeCompare(b.birth_date))
  const sizes = withOffspring.map((b) => b.offspring.length)
  const alive = withOffspring.map((b) => b.offspring.filter((o) => !o.stillborn && !o.died_24h).length)
  const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)
  return { sizes, mean: mean(sizes), aliveMean: mean(alive) }
}

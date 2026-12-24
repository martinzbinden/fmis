// Zusatzangaben je Zeile der Milchwägung (pages/Milchwaegung.tsx): Leistung je Laktation (wie «Laktationen» auf den
// Karten) und der letzte Wurf – wie viele Junge es waren, wie viele noch saugen.

import type { PGlite } from '@electric-sql/pglite'
import { lactationTrends, sccByLactation, type SccLevel } from './herdContext'
import type { LactationLevel } from './lactationTrend'
import { buildLambs, type LambInput } from './lambs'
import { animalKey } from '@fmis/core/earTag'
import { daysBetween, fmtDate, isoDate } from './format'

/** saugt = läuft mit und saugt; eimer = bei der Mutter, saugt aber nicht; weg = abgesetzt (auch verkauft oder
 * geschlachtet); tot = tot geboren oder verendet */
export type YoungState = 'saugt' | 'eimer' | 'weg' | 'tot'

export interface LitterInfo {
  birthDate: string
  /** je Junges ein Eintrag, Reihenfolge saugt, eimer, weg, tot */
  young: YoungState[]
  /** letzter Tag, an dem ein Junges von der Mutter wegkam (abgesetzt oder Abgang); fehlt, wenn unbekannt */
  goneOn?: string
}

/** So lange nach dem Wegnehmen trägt die Mutter in der Milchwägung den Stern «Lämmer weg» */
export const LAMBS_GONE_DAYS = 42

export interface LambsGone {
  /** false = es sind noch Junge bei der Mutter */
  all: boolean
  since: string
  days: number
}

/** Kamen der Mutter in den letzten `LAMBS_GONE_DAYS` Tagen Junge weg? Direkt aus den Absetzdaten, ohne Merkliste. */
export function lambsGone(litter: LitterInfo | undefined, date: string): LambsGone | null {
  if (!litter?.goneOn) return null
  const days = daysBetween(litter.goneOn, date)
  if (days < 0 || days > LAMBS_GONE_DAYS) return null
  return { all: !litter.young.some((y) => y === 'saugt' || y === 'eimer'), since: litter.goneOn, days }
}

/** «Lämmer weg seit 17.12.2026 (8 Tage)» */
export function lambsGoneText(g: LambsGone): string {
  const ago = g.days === 0 ? 'heute' : `${g.days} ${g.days === 1 ? 'Tag' : 'Tage'}`
  return `${g.all ? 'Lämmer weg' : 'Zum Teil weg, es ist noch mindestens ein Lamm bei der Mutter. Zuletzt weggenommen'}${g.all ? ' seit' : ':'} ${fmtDate(g.since)} (${ago})`
}

export interface LitterInput extends Pick<LambInput, 'births' | 'offspring' | 'weanings' | 'bucket'> {
  animals: (LambInput['animals'][number] & { exit_date: string | null })[]
}

const ORDER: YoungState[] = ['saugt', 'eimer', 'weg', 'tot']

/** Letzter Wurf je Mutter am Tag `date` (Tag der Wägung): spätere Ereignisse zählen noch nicht. Saugend gilt wie auf den
 * Karten (lib/lambs.ts). Ohne erfasste Junge kein Eintrag. */
export function litterInfo(input: LitterInput, date: string): Map<string, LitterInfo> {
  const last = new Map<string, LitterInput['births'][number]>()
  for (const b of input.births) {
    if (b.birth_date > date) continue
    const prev = last.get(b.dam_id)
    if (!prev || prev.birth_date < b.birth_date) last.set(b.dam_id, b)
  }
  const births = [...last.values()]
  const birthIds = new Set(births.map((b) => b.id))
  const offspring = input.offspring
    .filter((o) => birthIds.has(o.birth_id))
    .map((o) => ({ ...o, died_on: o.died_on && o.died_on <= date ? o.died_on : null }))
  const lambs = buildLambs(
    {
      births,
      offspring,
      animals: input.animals.map((a) => (a.status !== 'aktiv' && a.exit_date && a.exit_date > date ? { ...a, status: 'aktiv' } : a)),
      weanings: input.weanings.filter((w) => w.wean_date <= date),
      weights: [],
      bucket: input.bucket,
    },
    date,
  )
  const lambOf = new Map(lambs.flatMap((l) => (l.offspringId ? [[l.offspringId, l] as const] : [])))
  // Abgang (verkauft, geschlachtet) ohne erfasstes Absetzen: der Abgangstag zählt als Tag des Wegnehmens
  const exitOf = new Map(input.animals.flatMap((a) => (a.status !== 'aktiv' && a.exit_date && a.exit_date <= date ? [[`${animalKey(a.ear_tag)}|${a.birth_date ?? ''}`, a.exit_date] as const] : [])))
  const weanedOn = new Map<string, string>()
  for (const w of input.weanings) if (w.offspring_id && w.wean_date <= date && w.wean_date < (weanedOn.get(w.offspring_id) ?? '9')) weanedOn.set(w.offspring_id, w.wean_date)
  const out = new Map<string, LitterInfo>()
  for (const b of births) {
    let goneOn: string | undefined
    const young = offspring
      .filter((o) => o.birth_id === b.id)
      .map((o): YoungState => {
        if (o.stillborn || o.died_24h || o.died_on) return 'tot'
        const l = lambOf.get(o.id)
        if (l?.suckling) return 'saugt'
        if (l?.nursing) return 'eimer'
        const day = l?.weanDate ?? weanedOn.get(o.id) ?? (o.animal_key ? (exitOf.get(`${o.animal_key}|${b.birth_date}`) ?? exitOf.get(`${o.animal_key}|`)) : undefined)
        if (day && (!goneOn || day > goneOn)) goneOn = day
        return 'weg'
      })
      .sort((x, y) => ORDER.indexOf(x) - ORDER.indexOf(y))
    if (young.length) out.set(b.dam_id, { birthDate: b.birth_date, young, ...(goneOn ? { goneOn } : {}) })
  }
  return out
}

/** «3 Lämmer beim letzten Wurf: 1 saugt, 2 abgesetzt» */
export function litterText(l: LitterInfo, sheep: boolean): string {
  const n = (s: YoungState) => l.young.filter((y) => y === s).length
  const total = l.young.length
  const word = sheep ? (total === 1 ? 'Lamm' : 'Lämmer') : total === 1 ? 'Kalb' : 'Kälber'
  const parts = [
    n('saugt') > 0 ? `${n('saugt')} ${n('saugt') === 1 ? 'saugt' : 'saugen'}` : 'keines saugt',
    n('eimer') > 0 ? `${n('eimer')} am Eimer` : null,
    n('weg') > 0 ? `${n('weg')} abgesetzt` : null,
    n('tot') > 0 ? `${n('tot')} tot` : null,
  ].filter(Boolean)
  return `${total} ${word} beim letzten Wurf: ${parts.join(', ')}`
}

export async function loadLitters(pg: PGlite, damIds: string[], date: string): Promise<Map<string, LitterInfo>> {
  if (damIds.length === 0) return new Map()
  const s = (v: unknown) => (v == null ? null : String(v))
  const births = (
    await pg.query<Record<string, unknown>>(
      `select distinct on (dam_id) id, dam_id, birth_date from births
       where dam_id = any($1) and birth_date <= $2 and deleted_at is null order by dam_id, birth_date desc`,
      [damIds, date],
    )
  ).rows.map((b) => ({ id: String(b.id), dam_id: String(b.dam_id), birth_date: isoDate(b.birth_date)! }))
  if (births.length === 0) return new Map()
  const [offspring, animals, weanings, bucket] = await Promise.all([
    pg.query<Record<string, unknown>>(
      'select id, birth_id, import_key, animal_key, sex, stillborn, died_24h, died_on from birth_offspring where birth_id = any($1) and deleted_at is null',
      [births.map((b) => b.id)],
    ),
    pg.query<Record<string, unknown>>(
      'select id, ear_tag, lauf_nr, name, birth_date, sex, status, exit_date from animals where deleted_at is null and (birth_date is null or birth_date = any($1::date[]))',
      [[...new Set(births.map((b) => b.birth_date))]],
    ),
    pg.query<Record<string, unknown>>('select offspring_id, animal_id, wean_date from weanings where deleted_at is null'),
    pg.query<Record<string, unknown>>("select offspring_id, animal_id, decision, decided_on from stall_decisions where deleted_at is null and step = 'eimer' order by decided_on, updated_at"),
  ])
  return litterInfo(
    {
      births,
      offspring: offspring.rows.map((o) => ({
        id: String(o.id),
        birth_id: String(o.birth_id),
        import_key: s(o.import_key),
        animal_key: s(o.animal_key),
        sex: (o.sex as 'w' | 'm' | null) ?? null,
        stillborn: Boolean(o.stillborn),
        died_24h: Boolean(o.died_24h),
        died_on: isoDate(o.died_on),
        birth_weight_kg: null,
      })),
      animals: animals.rows.map((a) => ({
        id: String(a.id),
        ear_tag: String(a.ear_tag),
        lauf_nr: s(a.lauf_nr),
        name: s(a.name),
        birth_date: isoDate(a.birth_date),
        sex: (a.sex as 'w' | 'm' | null) ?? null,
        status: String(a.status),
        exit_date: isoDate(a.exit_date),
      })),
      weanings: weanings.rows.map((w) => ({ offspring_id: s(w.offspring_id), animal_id: s(w.animal_id), wean_date: isoDate(w.wean_date)! })),
      bucket: bucket.rows.map((d) => ({ offspring_id: s(d.offspring_id), animal_id: s(d.animal_id), decision: String(d.decision), decided_on: isoDate(d.decided_on)! })),
    },
    date,
  )
}

export interface LactationBars {
  levels: LactationLevel[]
  scc: SccLevel[]
}

/** Stand der Milchprüfungen: Nur wenn er ändert, müssen die Säulen neu gerechnet werden (nicht bei jeder Lesung). */
export async function lactationDataStamp(pg: PGlite): Promise<string> {
  const { rows } = await pg.query<{ stamp: string }>(
    `select (select count(*) || '|' || coalesce(max(updated_at)::text, '') from milk_tests)
         || '#' || (select count(*) || '|' || coalesce(max(updated_at)::text, '') from lactations) as stamp`,
  )
  return rows[0].stamp
}

/** Säulen und Zellzahl je Laktation für alle Tiere (der Herdenvergleich braucht ohnehin alle Prüfungen). */
export async function loadLactationBars(pg: PGlite): Promise<Map<string, LactationBars>> {
  const [tests, lactations] = await Promise.all([
    pg.query<Record<string, unknown> & { animal_id: string }>(
      `select animal_id, test_date, cell_count, calving_date, lactation_number, milk_kg, fat_pct, protein_pct
       from milk_tests where deleted_at is null order by test_date`,
    ),
    pg.query<Record<string, unknown>>('select animal_id, lactation_number, closure_type from lactations where deleted_at is null'),
  ])
  const trends = lactationTrends(tests.rows, lactations.rows)
  const byAnimal = new Map<string, (typeof tests.rows)[number][]>()
  for (const t of tests.rows) {
    const list = byAnimal.get(t.animal_id)
    if (list) list.push(t)
    else byAnimal.set(t.animal_id, [t])
  }
  return new Map([...byAnimal].map(([id, list]) => [id, { levels: trends.get(id)?.levels ?? [], scc: sccByLactation(list as never) }]))
}

/** «Milch je Laktation in % der Herde: 1. 95 %, 2. 110 % (läuft). Zellzahl Ø 180'000» (Zellzahl der neuesten Laktation) */
export function lactationText(b: LactationBars): string {
  const levels = b.levels.slice(-6).map((l) => `${l.lactation_number}. ${Math.round(l.level * 100)} %${l.running ? ' (läuft)' : ''}`)
  const scc = b.scc.at(-1)
  return [
    levels.length ? `Milch je Laktation in % der Herde: ${levels.join(', ')}` : null,
    scc ? `Zellzahl Ø ${scc.lactation_number}. Laktation ${Math.round(scc.scc * 1000).toLocaleString('de-CH')}` : null,
  ]
    .filter(Boolean)
    .join('. ')
}

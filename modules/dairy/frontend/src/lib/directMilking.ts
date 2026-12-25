// Milchwägung auf dem direkten Weg (Bluetooth, WLAN direkt): Lesungen ohne Server in die Bänke des Tages aufnehmen, über
// den normalen Schreibweg (Verlauf, «Rückgängig», Sync), wie die Aufnahme von Hand. Dieselben Regeln wie die
// Server-Sitzung (backend/app/reader.py, Planung der Gruppen reader_groups.py); wer dort etwas ändert, ändert es hier auch.
//
// Alles läuft nacheinander in einer Warteschlange, und jeder Schritt liest den Stand in seiner Transaktion aus der
// Datenbank: zwei schnelle Lesungen ergeben sonst denselben Platz oder zwei Bänke.

import type { PGlite } from '@electric-sql/pglite'
import { animalKey, animalText, shortEarTag } from '@fmis/core/earTag'
import type { FetchedGroup, FetchedTag } from '@fmis/core/readerGroups'
import { errorText } from '@fmis/core/toast'
import { inTransaction } from '../db/transaction'
import { upsertRow } from '../db/write'
import type { FetchGroupsResult } from './readerGroups'

/** Derselbe Transponder innert dieser Frist: Wiederholung (reader.py DUPLICATE_WINDOW_S) */
export const DUPLICATE_WINDOW_MS = 60_000
/** Abrufe: in dieser Frist schon aufgenommen = schon da (reader.py FETCH_SAME_READ_HOURS) */
export const SAME_READ_HOURS = 3

// ---- Planung der Gruppen (reader_groups.py) ----

export interface GroupPlan {
  group_id: string
  found: number
  /** neue Lesungen in Gerätereihenfolge */
  tags: string[]
  already_there: number
  /** vor der ersten Lesung dieser Gruppe eine neue Bank öffnen */
  new_bank: boolean
}

/** Die erste Gruppe füllt zuerst die offene Bank; jede weitere mit etwas Neuem beginnt in einer neuen, ausser die offene ist
 * leer. `openUsed`: belegte Plätze der offenen Bank, null ohne offene Bank. */
export function planGroupImport(groups: { group_id: string; tags: string[] }[], seen: ReadonlySet<string>, openUsed: number | null, capacity: number): { groups: GroupPlan[]; banks_opened: number } {
  const places = Math.max(1, capacity)
  const known = new Set(seen)
  let used = openUsed
  let opened = 0
  let first = true // erste Gruppe mit Lesungen (eine leere zählt nicht)
  const out = groups.map(({ group_id, tags }) => {
    const plan: GroupPlan = { group_id, found: tags.length, tags: [], already_there: 0, new_bank: false }
    for (const tag of tags) {
      if (known.has(tag)) {
        plan.already_there++
        continue
      }
      known.add(tag)
      plan.tags.push(tag)
    }
    if (plan.tags.length > 0 && !first && used !== null && used > 0) {
      plan.new_bank = true
      used = 0
      opened++
    }
    for (let i = 0; i < plan.tags.length; i++) {
      if (used === null || used >= places) {
        used = 0
        opened++
      }
      used++
    }
    if (tags.length > 0) first = false
    return plan
  })
  return { groups: out, banks_opened: opened }
}

// ---- Aufnahme ----

/** Tag der Seite und Plätze je Bank (Einstellung), beim Eintreffen der Lesung */
export interface MilkingTarget {
  date: string
  capacity: number
}

export type LiveResult =
  | { kind: 'added'; bank: number; place: number }
  /** übersprungen; `text` nennt Tier und Grund (wie last_ignored am Server) */
  | { kind: 'skipped'; text: string }
  /** Tag abgeschlossen: nichts aufgenommen */
  | { kind: 'closed'; text: string }
  /** nicht gespeichert; `text` nennt die Ohrmarke */
  | { kind: 'failed'; text: string }

export interface RecentResult {
  found: number
  added: number
  already_there: number
  /** kein freier Platz mehr in der offenen Bank */
  waiting: number
  /** davon schon da, weil das Tier von Hand aufgenommen ist: «9000.0130 (schon auf Platz 4)» */
  by_hand: string[]
}

export interface DirectMilking {
  /** Live-Lesung; null = nach dem Verlassen der Seite (nicht mehr aufgenommen). Scheitert nie. */
  read(tag: FetchedTag, target: MilkingTarget): Promise<LiveResult | null>
  /** «Letzte Lesungen holen»: nur bis zu den freien Plätzen der offenen Bank */
  addRecent(tags: readonly FetchedTag[], target: MilkingTarget): Promise<RecentResult>
  /** ganze Gruppen vom Gerät, alles oder nichts */
  addGroups(groups: readonly FetchedGroup[], target: MilkingTarget): Promise<Omit<FetchGroupsResult, 'missing'>>
  /** offene Bank schliessen und eine neue, leere öffnen */
  nextBank(target: MilkingTarget): Promise<void>
  /** alle offenen Bänke des Tages schliessen, nach den schon eingetroffenen Lesungen */
  closeDay(date: string): Promise<void>
  /** wartet, bis alles Eingetroffene gespeichert ist */
  idle(): Promise<void>
  /** Seite verlassen: was schon eingetroffen ist, wird noch gespeichert, Neues nicht mehr */
  stop(): void
}

interface BankRow {
  id: string
  bank_number: number
  closed_at: unknown
}
interface SlotRow {
  position: number
  transponder: string | null
  ear_tag: string | null
  animal_id: string | null
}
interface AnimalRow {
  id: string
  ear_tag: string
  lauf_nr: string | null
  name: string | null
}

/** Stand des Tages innerhalb einer Transaktion */
interface Day {
  target: MilkingTarget
  numbers: number[]
  open: { id: string; number: number; slots: SlotRow[] } | null
}

async function loadDay(tx: PGlite, target: MilkingTarget): Promise<Day> {
  const { rows } = await tx.query<BankRow>('select id, bank_number, closed_at from milking_banks where session_date = $1 and deleted_at is null order by bank_number', [target.date])
  const bank = rows.filter((b) => !b.closed_at).pop()
  const slots = bank ? (await tx.query<SlotRow>('select position, transponder, ear_tag, animal_id from milking_slots where bank_id = $1 and deleted_at is null', [bank.id])).rows : []
  return { target, numbers: rows.map((b) => b.bank_number), open: bank ? { id: bank.id, number: bank.bank_number, slots } : null }
}

async function openBank(tx: PGlite, day: Day, at: string): Promise<NonNullable<Day['open']>> {
  if (day.open) await upsertRow(tx, 'milking_banks', { id: day.open.id, closed_at: at })
  const bank = { id: crypto.randomUUID(), number: Math.max(0, ...day.numbers) + 1, slots: [] }
  await upsertRow(tx, 'milking_banks', {
    id: bank.id,
    session_date: day.target.date,
    bank_number: bank.number,
    capacity: day.target.capacity,
    opened_at: at,
    closed_at: null,
    notes: null,
  })
  day.numbers.push(bank.number)
  day.open = bank
  return bank
}

/** Tiere nach Ohrmarke (Kurz- oder Langform); bei gleicher Marke das aktive. */
async function loadAnimals(tx: PGlite): Promise<Map<string, AnimalRow>> {
  const { rows } = await tx.query<AnimalRow>("select id, ear_tag, lauf_nr, name from animals where deleted_at is null order by status = 'aktiv' desc nulls last, id")
  const out = new Map<string, AnimalRow>()
  for (const a of rows) {
    const key = animalKey(a.ear_tag)
    if (key && !out.has(key)) out.set(key, a)
  }
  return out
}

const animalOf = (animals: Map<string, AnimalRow>, tag: FetchedTag) => animals.get(animalKey(tag.ear_tag) ?? '') ?? null
const nameOf = (animal: AnimalRow | null, tag: FetchedTag) => (animal ? animalText(animal) : shortEarTag(tag.ear_tag))

/** Platz, auf dem dieses Tier in der offenen Bank schon steht: gelesen oder von Hand aufgenommen */
function placeOf(day: Day, animal: AnimalRow | null, tag: FetchedTag): SlotRow | undefined {
  const key = animalKey(tag.ear_tag)
  return day.open?.slots.find((s) => s.transponder === tag.tag || (animal && s.animal_id === animal.id) || (key && animalKey(s.ear_tag) === key))
}

/** Auf den nächsten Platz; ist die Bank voll oder keine offen, in eine neue. */
async function addSlot(tx: PGlite, day: Day, animal: AnimalRow | null, tag: FetchedTag, at: string): Promise<{ bank: number; place: number }> {
  const bank = day.open && day.open.slots.length < day.target.capacity ? day.open : await openBank(tx, day, at)
  // nach dem höchsten Platz, auch wenn Plätze verschoben oder entfernt wurden
  const place = Math.max(0, ...bank.slots.map((s) => s.position)) + 1
  const slot: SlotRow = { position: place, transponder: tag.tag, ear_tag: animal?.ear_tag ?? tag.ear_tag, animal_id: animal?.id ?? null }
  await upsertRow(tx, 'milking_slots', { id: crypto.randomUUID(), bank_id: bank.id, original_position: place, weighed: false, notes: null, read_at: at, ...slot })
  bank.slots.push(slot)
  return { bank: bank.number, place }
}

/** In den letzten Stunden schon aufgenommene Transponder, auch wenn der Platz seither von Hand entfernt wurde. */
async function loadSeen(tx: PGlite, now: number): Promise<Set<string>> {
  const { rows } = await tx.query<{ transponder: string }>(
    `select distinct s.transponder from milking_slots s join milking_banks b on b.id = s.bank_id
     where b.deleted_at is null and s.transponder is not null and s.read_at >= $1`,
    [new Date(now - SAME_READ_HOURS * 3_600_000).toISOString()],
  )
  return new Set(rows.map((r) => r.transponder))
}

export function createDirectMilking(pg: PGlite, clock: () => number = Date.now): DirectMilking {
  let tail: Promise<unknown> = Promise.resolve()
  let stopped = false
  /** letzte Live-Lesung je Transponder, auch übersprungene (wie am Server) */
  const lastRead = new Map<string, number>()

  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = tail.then(job)
    tail = result.catch(() => undefined)
    return result
  }
  const normal = (t: MilkingTarget): MilkingTarget => ({ date: t.date, capacity: Math.max(1, Math.min(60, Math.round(t.capacity))) })

  /** Abruf: Stand laden, `job` ausführen. Von Hand Aufgenommenes in der offenen Bank zählt als schon da. */
  function fetchJob<T>(tags: readonly FetchedTag[], target: MilkingTarget, job: (c: { tx: PGlite; day: Day; seen: Set<string>; byHand: string[]; add: (tag: FetchedTag) => Promise<unknown>; at: string }) => Promise<T>): Promise<T> {
    if (stopped) return Promise.reject(new Error('Die Milchwägung wurde verlassen, nichts aufgenommen.'))
    const now = clock()
    const at = new Date(now).toISOString()
    return enqueue(() =>
      inTransaction(pg, async (tx) => {
        const day = await loadDay(tx, normal(target))
        const animals = await loadAnimals(tx)
        const seen = await loadSeen(tx, now)
        const byHand: string[] = []
        for (const tag of tags) {
          if (seen.has(tag.tag)) continue
          const animal = animalOf(animals, tag)
          const slot = placeOf(day, animal, tag)
          if (!slot) continue
          seen.add(tag.tag)
          byHand.push(`${nameOf(animal, tag)} (schon auf Platz ${slot.position})`)
        }
        return job({ tx, day, seen, byHand, at, add: (tag) => addSlot(tx, day, animalOf(animals, tag), tag, at) })
      }),
    )
  }

  return {
    async read(tag, target) {
      if (stopped) return null
      const now = clock()
      try {
        return await enqueue(async () => {
          const result = await inTransaction(pg, async (tx): Promise<LiveResult> => {
            const day = await loadDay(tx, normal(target))
            const animal = animalOf(await loadAnimals(tx), tag)
            const name = nameOf(animal, tag)
            if (day.numbers.length > 0 && !day.open) return { kind: 'closed', text: `${name} nicht aufgenommen: Die Wägung ist abgeschlossen. Zuerst «Wägung wieder öffnen».` }
            const slot = placeOf(day, animal, tag)
            if (slot) return { kind: 'skipped', text: `${name} (schon auf Platz ${slot.position})` }
            const last = lastRead.get(tag.tag)
            if (last !== undefined && now - last < DUPLICATE_WINDOW_MS) return { kind: 'skipped', text: `${name} (Wiederholung)` }
            return { kind: 'added', ...(await addSlot(tx, day, animal, tag, new Date(now).toISOString())) }
            // wie über das Hofnetz ohne «Rückgängig»: der Balken läge bei jeder Lesung über den Plätzen, und der Schritt
            // verschmölze mit der Menge, die im selben Moment eingetippt wird
          }, { undo: false })
          // erst jetzt: was nicht gespeichert wurde, muss sich sofort nochmals lesen lassen
          if (result.kind !== 'closed') lastRead.set(tag.tag, now)
          return result
        })
      } catch (e) {
        return { kind: 'failed', text: `${shortEarTag(tag.ear_tag)} nicht gespeichert, bitte nochmals lesen: ${errorText(e)}` }
      }
    },

    addRecent: (tags, target) =>
      fetchJob(tags, target, async ({ day, seen, byHand, add }) => {
        const free = day.open ? Math.max(0, day.target.capacity - day.open.slots.length) : day.target.capacity
        const r: RecentResult = { found: tags.length, added: 0, already_there: 0, waiting: 0, by_hand: byHand }
        for (const tag of tags) {
          if (seen.has(tag.tag)) r.already_there++
          else if (r.added >= free) r.waiting++
          else {
            seen.add(tag.tag)
            await add(tag)
            r.added++
          }
        }
        return r
      }),

    addGroups: (groups, target) => {
      const tags = groups.flatMap((g) => g.tags)
      return fetchJob(tags, target, async ({ tx, day, seen, add, at }) => {
        const byTag = new Map(tags.map((t) => [t.tag, t]))
        const plan = planGroupImport(groups.map((g) => ({ group_id: g.group_id, tags: g.tags.map((t) => t.tag) })), seen, day.open ? day.open.slots.length : null, day.target.capacity)
        for (const g of plan.groups) {
          if (g.new_bank) await openBank(tx, day, at)
          for (const tag of g.tags) await add(byTag.get(tag)!)
        }
        const results = plan.groups.map((g, i) => ({ group_id: g.group_id, name: groups[i].name, found: g.found, added: g.tags.length, already_there: g.already_there }))
        return {
          groups: results,
          added: results.reduce((n, g) => n + g.added, 0),
          already_there: results.reduce((n, g) => n + g.already_there, 0),
          banks_opened: plan.banks_opened,
        }
      })
    },

    nextBank: (target) =>
      enqueue(() =>
        inTransaction(pg, async (tx) => {
          await openBank(tx, await loadDay(tx, normal(target)), new Date(clock()).toISOString())
        }),
      ),

    closeDay: (date) =>
      enqueue(() =>
        inTransaction(pg, async (tx) => {
          const { rows } = await tx.query<{ id: string }>('select id from milking_banks where session_date = $1 and deleted_at is null and closed_at is null', [date])
          for (const { id } of rows) await upsertRow(tx, 'milking_banks', { id, closed_at: new Date(clock()).toISOString() })
        }),
      ),

    async idle() {
      await tail
    },
    stop() {
      stopped = true
    },
  }
}

// Übergabe-Checkliste zwischen den Diensten (schema/0016_handover.sql, 0017_duty_locations.sql). Gegliedert nach
// Standort: eine Schicht ist Standort + Tag + Tageszeit (morgen/abend); darin die Karte «Ganzer Standort» und die
// Diensttypen des Standorts als Unterkarten (auch reine Unterkarten ohne Dienst im Plan, lib/duty.ts isAreaOnly).
// Ein Punkt ist einmalig (die nächste Schicht hakt ab), wiederkehrend bis zu einem Datum oder dauerhaft (ohne Datum).
// Altbestand ohne Standort und Diensttyp gilt wie früher für jeden Dienst seiner Tierart.
// Ziele wie bei den Arbeiten (lib/workTasks.ts), dazu Jungtiere ohne Ohrmarke (provisorische Nummer, Modul Milch).
// Liest und schreibt über die Ablage des Moduls Betrieb, auch wenn die Seite zu einem anderen Modul gehört (Stall).

import type { PGlite } from '@electric-sql/pglite'
import { getCurrentUserEmail } from '@fmis/core/auth'
// mit Sync: wird auch von Seiten anderer Module aufgerufen (Stall, Tierseite)
import { getSyncedDb as getDb } from '../db/access'
import { softDeleteRow, upsertRow, upsertRows } from '../db/write'
import { isoDate } from './format'
import type { TaskTarget } from './workTasks'
import type { DutyLocation, DutyType } from '../types'
import { isAreaOnly, localToday, runsOn, slotsOn, timeOn } from './duty'

export { isAreaOnly }
export type { DutyLocation }

export type HandoverTarget = TaskTarget | { kind: 'jungtier'; module: string; id: string; label: string }

export interface HandoverItem {
  id: string
  text: string
  targets: HandoverTarget[]
  type_id: string | null
  animal: string | null
  from_date: string
  until_date: string | null
  recurring: boolean
  created_by: string | null
  created_at: string
  closed_at: string | null
  /** ganzer Standort (type_id leer), schema/0017 */
  location_id: string | null
  /** nur morgens/abends; wirkt in reinen Unterkarten und «Ganzer Standort» */
  part: DayPart | null
  sort_order: number
  /** temporär gestrichen ab/bis (bis leer = bis auf Weiteres) */
  paused_from: string | null
  paused_until: string | null
}

export interface HandoverCheck {
  id: string
  item_id: string
  date: string
  type_id: string | null
  done_by: string | null
  done_at: string
  note: string | null
  /** Tageszeit der Schicht (reine Unterkarten, «Ganzer Standort»); leer = Dienst mit Zeit bzw. Altbestand */
  part: DayPart | null
}

/** Ein Dienst an einem Tag (Platz im Dienstplan oder Diensttyp). */
export interface DutyOccasion {
  date: string
  /** location_id/start_time optional: damit gelten auch Punkte für den ganzen Standort (und deren Tageszeit) */
  type: { id: string; animal: string | null; location_id?: string | null; start_time?: string }
}

// --- Schicht: Standort + Tag + Tageszeit ---------------------------------------

export type DayPart = 'morgen' | 'abend'
const asPart = (v: unknown): DayPart | null => (v === 'morgen' || v === 'abend' ? v : null)

/** Beginn vor 12:00 = morgen, sonst abend. */
export const partOfTime = (hhmm: string): DayPart => {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0) < 12 * 60 ? 'morgen' : 'abend'
}
/** Tageszeit jetzt (Ortszeit des Geräts). */
export const currentPart = (now = new Date()): DayPart => (now.getHours() < 12 ? 'morgen' : 'abend')

/** locationId null = Diensttypen ohne Standort. */
export interface Shift {
  locationId: string | null
  date: string
  part: DayPart
}

export interface ShiftCard {
  /** 'standort' oder type.id */
  key: string
  /** null = Karte «Ganzer Standort» */
  type: DutyType | null
  /** Unterkarte mit Dienstzeit an diesem Tag */
  timed: boolean
  /** sortiert nach sort_order, dann created_at */
  rows: { item: HandoverItem; check: HandoverCheck | null }[]
  /** an diesem Tag temporär gestrichen */
  paused: HandoverItem[]
}

/** Standort eines Diensttyps; ein entfernter Standort (nicht in `locations`) zählt als «ohne Standort». */
export function typeLocation(t: Pick<DutyType, 'location_id'>, locations?: Pick<DutyLocation, 'id'>[]): string | null {
  const id = t.location_id ?? null
  if (!id || !locations) return id
  return locations.some((l) => l.id === id) ? id : null
}

/** Am Datum temporär gestrichen? */
export const isPaused = (i: Pick<HandoverItem, 'paused_from' | 'paused_until'>, date: string) =>
  !!i.paused_from && i.paused_from <= date && (!i.paused_until || date <= i.paused_until)

const inDates = (i: Pick<HandoverItem, 'from_date' | 'until_date' | 'closed_at'>, date: string) =>
  !i.closed_at && date >= i.from_date && (!i.until_date || date <= i.until_date)

const byOrder = (a: HandoverItem, b: HandoverItem) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at)

/** Karten einer Schicht: zuerst «Ganzer Standort», dann die Unterkarten des Standorts nach sort_order.
 * Unterkarte mit Dienstzeit nur, wenn der Typ an dem Tag läuft (runsOn), Plätze hat (slotsOn > 0) und in diese
 * Tageszeit fällt (Beginn des Tages über timeOn); reine Unterkarten (isAreaOnly) immer, sofern aktiv/in Saison.
 * Haken: einmalige Punkte ein Haken irgendwann genügt (danach nur noch in der Schicht sichtbar, in der abgehakt
 * wurde); wiederkehrende je Tag + Diensttyp (Karte mit Dienstzeit) bzw. je Tag + Tageszeit (sonst).
 * `opts.locations`: aktive Standorte; Diensttypen eines entfernten Standorts gelten dann als «ohne Standort». */
export function shiftCards(types: DutyType[], items: HandoverItem[], checks: HandoverCheck[], shift: Shift, opts?: { locations?: Pick<DutyLocation, 'id'>[] }): ShiftCard[] {
  const { date, part } = shift
  const here = types
    .filter((t) => !t.deleted_at && typeLocation(t, opts?.locations) === shift.locationId)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de-CH'))
  const animals = new Set(here.map((t) => t.animal?.trim()).filter(Boolean))

  const card = (key: string, type: DutyType | null, timed: boolean, belongs: (i: HandoverItem) => boolean): ShiftCard => {
    // Haken dieser Schicht: Karte mit Dienstzeit je Diensttyp, sonst je Tageszeit (Haken ohne Tageszeit = Altbestand)
    const inShift = (c: HandoverCheck) =>
      c.date === date && (timed ? c.type_id === type!.id || c.type_id == null : (c.part == null || c.part === part) && (c.type_id == null || c.type_id === type?.id))
    const mine = items.filter((i) => inDates(i, date) && belongs(i) && (timed || !i.part || i.part === part))
    const rows = mine
      .filter((i) => !isPaused(i, date))
      .sort(byOrder)
      .map((item) => {
        const own = checks.filter((c) => c.item_id === item.id)
        const check = item.recurring ? (own.find(inShift) ?? null) : (own[0] ?? null)
        return { item, check }
      })
      .filter(({ item, check }) => item.recurring || !check || inShift(check))
    return { key, type, timed, rows, paused: mine.filter((i) => isPaused(i, date)).sort(byOrder) }
  }

  const out: ShiftCard[] = [
    card('standort', null, false, (i) => {
      if (i.type_id) return false
      if (i.location_id) return i.location_id === shift.locationId
      // Altbestand (nur Tierart): in jedem Standort mit Diensten dieser Tierart, ohne Tierart überall
      return !i.animal || animals.has(i.animal.trim())
    }),
  ]
  for (const t of here) {
    if (!runsOn(t, date)) continue
    const area = isAreaOnly(t)
    if (!area && (slotsOn(t, date) <= 0 || partOfTime(timeOn(t, date).start_time) !== part)) continue
    out.push(card(t.id, t, !area, (i) => i.type_id === t.id))
  }
  return out
}

/** Anzahl verschiedener offener Punkte der Schicht. */
export function openInShift(cards: ShiftCard[]): number {
  return new Set(cards.flatMap((c) => c.rows.filter((r) => !r.check).map((r) => r.item.id))).size
}

/** Für «Heute» im Stall: offene Punkte in der aktuellen Schicht der Standorte, zu denen die (nicht gelöschten)
 * Diensttypen dieser Tierart gehören — meist einer; Diensttypen ohne Standort zählen als Standort «ohne».
 * Ein Punkt zählt einmal, auch wenn er in mehreren dieser Standorte steht. */
export function openCountForAnimal(
  types: DutyType[],
  items: HandoverItem[],
  checks: HandoverCheck[],
  animal: string,
  opts?: { now?: Date; locations?: Pick<DutyLocation, 'id'>[] },
): number {
  const now = opts?.now ?? new Date()
  const own = types.filter((t) => !t.deleted_at && t.animal?.trim() === animal.trim())
  const locs = [...new Set(own.map((t) => typeLocation(t, opts?.locations)))]
  const date = localToday(now)
  const part = currentPart(now)
  const ids = new Set<string>()
  for (const locationId of locs)
    for (const c of shiftCards(types, items, checks, { locationId, date, part }, opts)) for (const r of c.rows) if (!r.check) ids.add(r.item.id)
  return ids.size
}

/** Wie openCountForAnimal, liest selbst (Diensttypen, Standorte, Punkte und Haken von heute). */
export async function loadOpenCountForAnimal(animal: string, now = new Date(), pg?: PGlite): Promise<number> {
  const db = pg ?? (await getDb())
  const [types, locations, h] = await Promise.all([
    db.query<DutyType>('select * from duty_types where deleted_at is null').then((r) => r.rows.map((t) => ({ ...t, duration_min: Number(t.duration_min), sort_order: Number(t.sort_order) }))),
    loadLocations(db),
    loadHandover(db, localToday(now)),
  ])
  return openCountForAnimal(types, h.items, h.checks, animal, { now, locations })
}

/** Vorlagen für die Schnellwahl. */
export const HANDOVER_TEMPLATES = ['Kontrolle ob saugt', 'Milch mit Flasche geben', 'Fieber messen', 'Nachkontrolle Behandlung', 'Kolostrum geben', 'Einstreu/Box kontrollieren', 'Klauen kontrollieren']

/** Vorlagen für Frosttage: Jungtiere und alles, was einfrieren kann. */
export const HANDOVER_TEMPLATES_FROST = [
  'Kältekontrolle Jungtiere',
  'Wasserschlauch entleeren',
  'Melkzeuge im Verarbeitungsraum lagern',
  'Tränken kontrollieren, bei Eis auftauen',
]

const parse = (v: unknown): HandoverTarget[] => {
  try {
    const t = JSON.parse(String(v ?? '[]')) as HandoverTarget[]
    return Array.isArray(t) ? t : []
  } catch {
    return []
  }
}
const ts = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v))

/** Gilt der Punkt für diesen Dienst? */
export function applies(
  item: Pick<HandoverItem, 'type_id' | 'animal' | 'from_date' | 'until_date' | 'closed_at'> & Partial<Pick<HandoverItem, 'location_id' | 'part' | 'paused_from' | 'paused_until'>>,
  o: DutyOccasion,
): boolean {
  if (o.date < item.from_date) return false
  if (item.until_date && o.date > item.until_date) return false
  if (isPaused({ paused_from: item.paused_from ?? null, paused_until: item.paused_until ?? null }, o.date)) return false
  if (item.type_id) return item.type_id === o.type.id
  if (item.location_id) {
    // ganzer Standort: jeder Dienst dort, mit Tageszeit nur die Dienste, die dann beginnen
    if ((o.type.location_id ?? null) !== item.location_id) return false
    return !item.part || !o.type.start_time || partOfTime(o.type.start_time) === item.part
  }
  return !item.animal || item.animal === o.type.animal
}

/** Abgehakt für diesen Dienst? Einmalige Punkte: ein Haken irgendwann genügt; wiederkehrende: je Tag und Dienst. */
export function checkFor(item: Pick<HandoverItem, 'id' | 'recurring'>, checks: HandoverCheck[], o: DutyOccasion): HandoverCheck | null {
  const mine = checks.filter((c) => c.item_id === item.id)
  if (!item.recurring) return mine[0] ?? null
  return mine.find((c) => c.date === o.date && (c.type_id === o.type.id || c.type_id == null)) ?? null
}

/** Punkte, die für diesen Dienst anstehen (offen oder hier abgehakt), älteste zuerst. */
export function itemsFor(items: HandoverItem[], checks: HandoverCheck[], o: DutyOccasion): { item: HandoverItem; check: HandoverCheck | null }[] {
  return items
    .filter((i) => applies(i, o))
    .map((item) => ({ item, check: checkFor(item, checks, o) }))
    // einmalige, schon früher erledigte Punkte nur zeigen, wenn sie in diesem Dienst abgehakt wurden
    .filter(({ item, check }) => item.recurring || !check || (check.date === o.date && (check.type_id === o.type.id || check.type_id == null)))
    .sort((a, b) => a.item.created_at.localeCompare(b.item.created_at))
}

const toItem = (r: Record<string, unknown>): HandoverItem => ({
  id: String(r.id),
  text: String(r.text),
  targets: parse(r.targets),
  type_id: (r.type_id as string | null) ?? null,
  animal: (r.animal as string | null) ?? null,
  from_date: isoDate(r.from_date),
  until_date: r.until_date ? isoDate(r.until_date) : null,
  recurring: Boolean(r.recurring),
  created_by: (r.created_by as string | null) ?? null,
  created_at: ts(r.created_at) ?? '',
  closed_at: ts(r.closed_at),
  location_id: (r.location_id as string | null) ?? null,
  part: asPart(r.part),
  sort_order: Number(r.sort_order ?? 0) || 0,
  paused_from: r.paused_from ? isoDate(r.paused_from) : null,
  paused_until: r.paused_until ? isoDate(r.paused_until) : null,
})
const toCheck = (r: Record<string, unknown>): HandoverCheck => ({
  id: String(r.id),
  item_id: String(r.item_id),
  date: isoDate(r.date),
  type_id: (r.type_id as string | null) ?? null,
  done_by: (r.done_by as string | null) ?? null,
  done_at: ts(r.done_at) ?? '',
  note: (r.note as string | null) ?? null,
  part: asPart(r.part),
})

/** Offene, nicht abgeschlossene Punkte, die Haken ab `since` und alle Haken einmaliger Punkte. */
export async function loadHandover(pg?: PGlite, since?: string): Promise<{ items: HandoverItem[]; checks: HandoverCheck[] }> {
  const db = pg ?? (await getDb())
  const [items, checks] = await Promise.all([
    db.query<Record<string, unknown>>('select * from handover_items where deleted_at is null and closed_at is null order by created_at'),
    // einmalige Punkte: auch ältere Haken, sonst wäre ein gestern erledigter Punkt heute wieder offen
    db.query<Record<string, unknown>>(
      `select c.* from handover_checks c where c.deleted_at is null
         and (c.date >= $1 or c.item_id in (select id from handover_items where deleted_at is null and closed_at is null and not recurring))`,
      [since ?? '2000-01-01'],
    ),
  ])
  return { items: items.rows.map(toItem), checks: checks.rows.map(toCheck) }
}

/** Ein Eintrag im Verlauf: Punkt mit seinen Haken im Zeitraum, beendet oder nicht. */
export interface HandoverHistoryEntry {
  item: HandoverItem
  checks: HandoverCheck[]
  /** zuletzt passiert (Haken oder Beenden), für die Sortierung */
  last: string
}

/** Verlauf ab `since` (Datum): abgehakte und beendete Punkte, samt Bemerkungen; neueste zuerst. */
export function handoverHistory(items: HandoverItem[], checks: HandoverCheck[], since: string): HandoverHistoryEntry[] {
  const out: HandoverHistoryEntry[] = []
  for (const item of items) {
    const mine = checks.filter((c) => c.item_id === item.id && c.date >= since).sort((a, b) => b.done_at.localeCompare(a.done_at))
    const closed = !!item.closed_at && item.closed_at.slice(0, 10) >= since
    if (!mine.length && !closed) continue
    const last = [closed ? item.closed_at! : '', mine[0]?.done_at ?? ''].sort().pop()!
    out.push({ item, checks: mine, last })
  }
  return out.sort((a, b) => b.last.localeCompare(a.last))
}

/** Für den Verlauf: Punkte mit Haken ab `since` oder seit `since` beendet. */
export async function loadHandoverHistory(pg: PGlite, since: string): Promise<HandoverHistoryEntry[]> {
  const [items, checks] = await Promise.all([
    pg.query<Record<string, unknown>>(
      `select * from handover_items where deleted_at is null
         and (closed_at >= $1::date or id in (select item_id from handover_checks where deleted_at is null and date >= $1::date))`,
      [since],
    ),
    pg.query<Record<string, unknown>>('select * from handover_checks where deleted_at is null and date >= $1::date', [since]),
  ])
  return handoverHistory(items.rows.map(toItem), checks.rows.map(toCheck), since)
}

/** Text und Enddatum eines Punkts ändern (Ersteller und Zeitpunkt bleiben). */
export async function updateHandoverItem(item: HandoverItem, change: { text: string; until_date: string | null }): Promise<void> {
  // nur die geänderten Spalten: der Schreibweg ergänzt den Rest aus der bestehenden Zeile
  await upsertRow('handover_items', { id: item.id, text: change.text.trim(), until_date: change.until_date } as never)
}

type NewFields = 'location_id' | 'part' | 'sort_order' | 'paused_from' | 'paused_until'

/** Nächster freier Platz am Ende einer Karte (Diensttyp bzw. ganzer Standort). */
async function nextItemOrder(typeId: string | null, locationId: string | null): Promise<number> {
  const db = await getDb()
  const r = await db.query<{ m: number | null }>(
    `select max(sort_order) as m from handover_items where deleted_at is null and closed_at is null
       and type_id is not distinct from $1 and location_id is not distinct from $2`,
    [typeId, typeId ? null : locationId],
  )
  return Number(r.rows[0]?.m ?? 0) + 10
}

/** Neuer Punkt (ans Ende seiner Karte) oder ganzer Punkt neu schreiben. location_id gilt nur ohne type_id. */
export async function saveHandoverItem(
  i: Omit<HandoverItem, 'id' | 'created_by' | 'created_at' | 'closed_at' | NewFields> & Partial<Pick<HandoverItem, NewFields>> & { id?: string },
): Promise<void> {
  const location_id = i.type_id ? null : (i.location_id ?? null)
  await upsertRow('handover_items', {
    id: i.id ?? crypto.randomUUID(),
    text: i.text.trim(),
    targets: JSON.stringify(i.targets),
    type_id: i.type_id,
    animal: i.animal,
    from_date: i.from_date,
    until_date: i.until_date,
    recurring: i.recurring,
    location_id,
    part: i.part ?? null,
    sort_order: i.sort_order ?? (await nextItemOrder(i.type_id, location_id)),
    paused_from: i.paused_from ?? null,
    paused_until: i.paused_until ?? null,
    created_by: getCurrentUserEmail(),
    created_at: new Date().toISOString(),
    closed_at: null,
    closed_by: null,
    deleted_at: null,
  } as never)
}

/** In eine andere Karte verschieben (Diensttyp oder ganzer Standort), dort ans Ende. */
export async function moveHandoverItem(item: Pick<HandoverItem, 'id'>, to: { type_id: string | null; location_id: string | null }): Promise<void> {
  const location_id = to.type_id ? null : to.location_id
  await upsertRow('handover_items', { id: item.id, type_id: to.type_id, location_id, sort_order: await nextItemOrder(to.type_id, location_id) } as never)
}

/** Neue Reihenfolge, wenn `id` um eine Stelle nach oben (-1) oder unten (1) rückt: nur die geänderten Zeilen.
 * `list` in der angezeigten Reihenfolge. Zahlen neu in Zehnern, damit es auch klappt, wenn alle 0 sind. */
export function reorderedRows<T extends { id: string; sort_order: number }>(list: T[], id: string, dir: -1 | 1): { id: string; sort_order: number }[] {
  const i = list.findIndex((x) => x.id === id)
  const j = i + dir
  if (i < 0 || j < 0 || j >= list.length) return []
  const next = [...list]
  ;[next[i], next[j]] = [next[j], next[i]]
  return next.map((x, k) => ({ id: x.id, sort_order: (k + 1) * 10, was: x.sort_order })).filter((x) => x.sort_order !== x.was).map(({ id, sort_order }) => ({ id, sort_order }))
}

/** Punkt innerhalb seiner Karte verschieben (`cardItems` = Punkte der Karte in angezeigter Reihenfolge). */
export async function reorderHandover(cardItems: Pick<HandoverItem, 'id' | 'sort_order'>[], id: string, dir: -1 | 1): Promise<void> {
  const rows = reorderedRows(cardItems, id, dir)
  if (rows.length) await upsertRows('handover_items', rows as never)
}

/** Temporär streichen ab `from` bis `until` (null = bis auf Weiteres). */
export async function pauseHandover(item: Pick<HandoverItem, 'id'>, from: string, until: string | null): Promise<void> {
  await upsertRow('handover_items', { id: item.id, paused_from: from, paused_until: until } as never)
}

/** Gestrichenen Punkt wieder aufnehmen. */
export async function resumeHandover(item: Pick<HandoverItem, 'id'>): Promise<void> {
  await upsertRow('handover_items', { id: item.id, paused_from: null, paused_until: null } as never)
}

/** Nur morgens, nur abends oder beide (null). */
export async function setHandoverPart(item: Pick<HandoverItem, 'id'>, part: DayPart | null): Promise<void> {
  await upsertRow('handover_items', { id: item.id, part } as never)
}

/** Abhaken für einen Dienst; `part` für Karten ohne Dienstzeit (reine Unterkarte), sonst weglassen. */
export async function checkHandover(item: Pick<HandoverItem, 'id'>, o: { date: string; type: { id: string } | null }, note: string | null, part: DayPart | null = null): Promise<void> {
  await upsertRow('handover_checks', {
    id: crypto.randomUUID(),
    item_id: item.id,
    date: o.date,
    type_id: o.type?.id ?? null,
    done_by: getCurrentUserEmail(),
    done_at: new Date().toISOString(),
    note: note?.trim() || null,
    part,
    deleted_at: null,
  } as never)
}

/** Abhaken in einer Karte der Schicht: mit Dienstzeit je Diensttyp, sonst je Tageszeit. */
export const checkInShift = (item: Pick<HandoverItem, 'id'>, card: Pick<ShiftCard, 'type' | 'timed'>, shift: Pick<Shift, 'date' | 'part'>, note: string | null) =>
  checkHandover(item, { date: shift.date, type: card.type }, note, card.timed ? null : shift.part)

/** Haken zurücknehmen (falsch angetippt). */
export async function uncheckHandover(check: HandoverCheck): Promise<void> {
  await upsertRow('handover_checks', { ...check, deleted_at: new Date().toISOString() } as never)
}

/** Wiederkehrenden Punkt beenden (z.B. Flasche nicht mehr nötig) oder einmaligen verwerfen. */
export async function closeHandover(item: Pick<HandoverItem, 'id'>): Promise<void> {
  // nur die geänderten Spalten (der Schreibweg ergänzt den Rest)
  await upsertRow('handover_items', { id: item.id, closed_at: new Date().toISOString(), closed_by: getCurrentUserEmail() } as never)
}

// --- Standorte und Unterkarten (Einstellungen) ---------------------------------

/** Aktive Standorte nach Reihenfolge. */
export async function loadLocations(pg?: PGlite): Promise<DutyLocation[]> {
  const db = pg ?? (await getDb())
  const r = await db.query<Record<string, unknown>>('select id, name, sort_order from duty_locations where deleted_at is null order by sort_order, name')
  return r.rows.map((x) => ({ id: String(x.id), name: String(x.name), sort_order: Number(x.sort_order ?? 0) || 0 }))
}

/** Standort anlegen (ans Ende) oder umbenennen; gibt die id zurück. */
export async function saveLocation(loc: { id?: string; name: string; sort_order?: number }): Promise<string> {
  const id = loc.id ?? crypto.randomUUID()
  let sort_order = loc.sort_order
  if (sort_order == null && !loc.id) {
    const db = await getDb()
    const r = await db.query<{ m: number | null }>('select max(sort_order) as m from duty_locations where deleted_at is null')
    sort_order = Number(r.rows[0]?.m ?? 0) + 10
  }
  await upsertRow('duty_locations', { id, name: loc.name.trim(), ...(sort_order != null ? { sort_order } : {}), deleted_at: null } as never)
  return id
}

/** Standort entfernen (soft delete); seine Diensttypen behalten location_id und gelten als «ohne Standort». */
export async function removeLocation(loc: Pick<DutyLocation, 'id'>): Promise<void> {
  await softDeleteRow('duty_locations', loc.id)
}

/** Standort um eine Stelle verschieben (`list` in angezeigter Reihenfolge). */
export async function reorderLocations(list: Pick<DutyLocation, 'id' | 'sort_order'>[], id: string, dir: -1 | 1): Promise<void> {
  const rows = reorderedRows(list, id, dir)
  if (rows.length) await upsertRows('duty_locations', rows as never)
}

/** Diensttyp einem Standort zuordnen (null = ohne Standort). */
export async function setTypeLocation(typeId: string, locationId: string | null): Promise<void> {
  await upsertRow('duty_types', { id: typeId, location_id: locationId } as never)
}

/** Mehrere Diensttypen in einem Zug zuordnen (Einstellungen: Ankreuzliste eines Standorts). */
export async function setTypeLocations(rows: { id: string; location_id: string | null }[]): Promise<void> {
  if (rows.length) await upsertRows('duty_types', rows as never)
}

/** Reihenfolge der Unterkarten (duty_types.sort_order); `types` = Unterkarten eines Standorts in angezeigter Reihenfolge.
 * Achtung: sort_order ordnet auch die Dienste im Plan innerhalb ihrer Tierart. */
export async function reorderTypes(types: Pick<DutyType, 'id' | 'sort_order'>[], id: string, dir: -1 | 1): Promise<void> {
  const rows = reorderedRows(types, id, dir)
  if (rows.length) await upsertRows('duty_types', rows as never)
}

/** Reine Unterkarte anlegen (Diensttyp ohne Plätze, also kein Dienst im Plan), ans Ende des Standorts; gibt die id zurück. */
export async function createAreaType(name: string, locationId: string | null): Promise<string> {
  const db = await getDb()
  const r = await db.query<{ m: number | null }>('select max(sort_order) as m from duty_types where deleted_at is null and location_id is not distinct from $1', [locationId])
  const id = crypto.randomUUID()
  await upsertRow('duty_types', {
    id,
    name: name.trim(),
    // Zeit ist für eine reine Unterkarte ohne Bedeutung, die Spalten verlangen aber einen Wert
    start_time: '00:00',
    duration_min: 0,
    weekdays: '0000000',
    color: '#64748b',
    description: null,
    active: true,
    sort_order: Number(r.rows[0]?.m ?? 0) + 10,
    animal: null,
    active_from: null,
    active_to: null,
    summer_from: null,
    summer_to: null,
    times: null,
    location_id: locationId,
    deleted_at: null,
  } as never)
  return id
}

export const targetText = (ts: HandoverTarget[]) => ts.map((t) => t.label).join(', ')

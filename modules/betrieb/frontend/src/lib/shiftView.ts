// Bedienung der Übergabe nach Schicht (components/ShiftHandover.tsx): Vorgabe-Standort, Beschriftungen, Adresse,
// Reihenfolge über sichtbare Nachbarn. Die Logik der Schicht selbst steht in lib/handover.ts.

import { upsertRows } from '../db/write'
import { isAreaOnly, typeLabel, weekdayIndex } from './duty'
import { typeLocation, type DayPart, type HandoverItem, type Shift } from './handover'
import type { DutyLocation, DutyType } from '../types'

const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
/** 3.12. */
export const dmy = (iso: string) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`
/** Sa 28.11. */
export const dayText = (iso: string) => `${WD[weekdayIndex(iso)]} ${dmy(iso)}`

/** Wählbare Standorte der Schicht in Reihenfolge; null = «Ohne Standort» (wenn es Diensttypen ohne Standort gibt
 * oder noch gar keine Standorte). */
export function locationOptions(locations: Pick<DutyLocation, 'id'>[], types: Pick<DutyType, 'location_id' | 'deleted_at'>[]): (string | null)[] {
  const loose = types.some((t) => !t.deleted_at && typeLocation(t, locations) === null)
  return [...locations.map((l) => l.id), ...(loose || locations.length === 0 ? [null] : [])]
}

/** Gespeicherte Wahl («ohne» = ohne Standort); undefined = nichts gespeichert. */
export const decodeLocation = (v: string | null | undefined): string | null | undefined => (v == null || v === '' ? undefined : v === 'ohne' ? null : v)
export const encodeLocation = (id: string | null) => id ?? 'ohne'

/** Vorgabe-Standort: der mit Diensttypen der Tierart `preferAnimal` (erster in der Reihenfolge), sonst der zuletzt
 * gewählte, sonst der erste. */
export function defaultLocation(
  options: (string | null)[],
  types: Pick<DutyType, 'location_id' | 'deleted_at' | 'animal'>[],
  locations: Pick<DutyLocation, 'id'>[],
  preferAnimal?: string | null,
  stored?: string | null,
): string | null {
  if (preferAnimal?.trim()) {
    const own = new Set(types.filter((t) => !t.deleted_at && t.animal?.trim() === preferAnimal.trim()).map((t) => typeLocation(t, locations)))
    const hit = options.find((o) => own.has(o))
    if (hit !== undefined) return hit
  }
  if (stored !== undefined && options.includes(stored)) return stored
  return options[0] ?? null
}

/** Art eines Punkts: einmal / jede Schicht bis … / dauerhaft. */
export function kindLabel(i: Pick<HandoverItem, 'recurring' | 'until_date'>): string {
  if (!i.recurring) return 'einmal'
  return i.until_date ? `jede Schicht bis ${dmy(i.until_date)}` : 'dauerhaft'
}
export const partLabel = (p: DayPart | null) => (p === 'morgen' ? 'nur morgens' : p === 'abend' ? 'nur abends' : '')
export const pauseLabel = (i: Pick<HandoverItem, 'paused_until'>) => (i.paused_until ? `gestrichen bis ${dmy(i.paused_until)}` : 'gestrichen bis auf Weiteres')

/** Schicht aus der Adresse: ?standort=<id|ohne>&datum=YYYY-MM-DD&teil=morgen|abend (fehlende Teile bleiben offen). */
export function shiftFromParams(p: URLSearchParams): Partial<Shift> {
  const out: Partial<Shift> = {}
  const loc = decodeLocation(p.get('standort'))
  if (loc !== undefined) out.locationId = loc
  const d = p.get('datum')
  if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) out.date = d
  const t = p.get('teil')
  if (t === 'morgen' || t === 'abend') out.part = t
  return out
}

/** Adresse zur Schicht; übrige Parameter aus `base` bleiben. */
export function shiftParams(s: Shift, base?: URLSearchParams): URLSearchParams {
  const p = new URLSearchParams(base)
  p.set('standort', encodeLocation(s.locationId))
  p.set('datum', s.date)
  p.set('teil', s.part)
  return p
}
export const shiftLink = (s: Shift) => `/betrieb/uebergabe?${shiftParams(s).toString()}`

/** Unterkarten eines Standorts (alle, auch die heute nicht sichtbaren), wie in shiftCards sortiert. */
export function locationTypes<T extends Pick<DutyType, 'location_id' | 'deleted_at' | 'sort_order' | 'name'>>(types: T[], locations: Pick<DutyLocation, 'id'>[], locationId: string | null): T[] {
  return types
    .filter((t) => !t.deleted_at && typeLocation(t, locations) === locationId)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de-CH'))
}

/** Auswahl «Für» im Formular bzw. «verschieben nach …». */
export interface CardChoice {
  /** 'standort' oder type.id */
  key: string
  label: string
  /** Unterkarte mit Dienstzeit (Tageszeit des Punkts wirkt dort nicht) */
  timed: boolean
  type_id: string | null
  /** Tierart, die der Punkt bekommt (Altbestand-Logik bei «Ganzer Standort» ohne Standort) */
  animal: string | null
}

export const wholeLabel = (locationId: string | null) => (locationId ? 'Ganzer Standort' : 'Allgemein (ohne Standort)')

/** «Ganzer Standort» und alle Unterkarten des Standorts. Ohne Standort bekommt ein allgemeiner Punkt die Tierart
 * `fallbackAnimal` bzw. die einzige Tierart der Diensttypen ohne Standort (sonst gilt er in allen Standorten). */
export function cardChoices(types: DutyType[], locations: Pick<DutyLocation, 'id'>[], locationId: string | null, fallbackAnimal?: string | null): CardChoice[] {
  const here = locationTypes(types, locations, locationId)
  const animals = [...new Set(here.map((t) => t.animal?.trim()).filter(Boolean))] as string[]
  const animal = locationId ? null : (fallbackAnimal?.trim() || (animals.length === 1 ? animals[0] : null))
  return [
    { key: 'standort', label: wholeLabel(locationId), timed: false, type_id: null, animal },
    ...here.map((t) => ({
      key: t.id,
      label: `${typeLabel(t)}${isAreaOnly(t) ? '' : ` (${t.start_time})`}${t.active ? '' : ' (inaktiv)'}`,
      timed: !isAreaOnly(t),
      type_id: t.id,
      animal: t.animal?.trim() || null,
    })),
  ]
}

/** Neue Reihenfolge, wenn `id` mit dem nächsten SICHTBAREN Nachbarn (`visibleIds`, angezeigte Reihenfolge) tauscht;
 * `full` = alle Einträge der Liste in ihrer Reihenfolge, auch unsichtbare (diese behalten ihren Platz relativ).
 * Nur geänderte Zeilen, Zahlen in Zehnern. */
export function swapWithNeighbor(full: { id: string; sort_order: number }[], visibleIds: string[], id: string, dir: -1 | 1): { id: string; sort_order: number }[] {
  const vi = visibleIds.indexOf(id)
  const other = vi < 0 ? undefined : visibleIds[vi + dir]
  if (!other) return []
  const order = full.map((x) => x.id)
  const a = order.indexOf(id)
  const b = order.indexOf(other)
  if (a < 0 || b < 0) return []
  ;[order[a], order[b]] = [order[b], order[a]]
  const was = new Map(full.map((x) => [x.id, x.sort_order]))
  return order.map((x, k) => ({ id: x, sort_order: (k + 1) * 10 })).filter((r) => was.get(r.id) !== r.sort_order)
}

/** Reihenfolge speichern (Punkte einer Karte bzw. Unterkarten eines Standorts). */
export async function saveOrder(table: 'handover_items' | 'duty_types', rows: { id: string; sort_order: number }[]): Promise<void> {
  if (rows.length) await upsertRows(table, rows as never)
}

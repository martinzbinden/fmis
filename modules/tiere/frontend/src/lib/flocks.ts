// Geflügel-Herden laden und ändern (schema/0007). Rechnen: lib/flock.ts.
// Jede Aktion ist EINE Transaktion (writeBatch), «Rückgängig» nimmt sie ganz zurück.
// Fällt der Bestand durch ein Ereignis auf 0, wird die Herde aufgelöst (Stall/Weide enden am Tag danach, inaktiv);
// steigt er durch eine Korrektur wieder, ist sie wieder aktiv.

import type { BatchWriter } from '@fmis/core/writer'
import { getSyncedDb as getBetriebDb } from '@fmis/betrieb/db/access'
import { getSyncedDb } from '../db/access'
import type { SYNC_TABLES } from '../db/tables'
import { writeBatch } from '../db/write'
import type { Destination, FlockEvent, HerdGroup } from '../types'
import { addDaysIso } from './format'
import { delta, groupEvents, type HealthReport, type ReportHolder } from './flock'
import type { HerdData } from './herds'

type W = BatchWriter<typeof SYNC_TABLES>

export async function loadDestinations(): Promise<Destination[]> {
  const pg = await getSyncedDb()
  const { rows } = await pg.query<Destination>('select * from destinations where deleted_at is null order by sort_order, name')
  return rows
}

export async function saveDestination(d: Omit<Destination, 'updated_at' | 'deleted_at'>): Promise<void> {
  await writeBatch((w) => w.upsert('destinations', d as never))
}

export async function deleteDestination(id: string): Promise<void> {
  await writeBatch((w) => w.softDelete('destinations', id))
}

export type EventInput = Omit<FlockEvent, 'updated_at' | 'deleted_at'>

export const newEvent = (groupId: string, kind: FlockEvent['kind'], date: string): EventInput => ({
  id: crypto.randomUUID(),
  group_id: groupId,
  event_date: date,
  kind,
  count: null,
  category: null,
  reason: null,
  destination_id: null,
  age_days: null,
  result: null,
  notes: null,
  report: null,
})

/** Gruppe aktiv halten bzw. auflösen, je nach Bestand nach dem letzten Ereignis (events = Stand nach der Änderung). */
export async function followStock(w: W, data: Pick<HerdData, 'stays'>, group: HerdGroup, events: FlockEvent[]): Promise<void> {
  const evs = groupEvents(events, group.id).filter((e) => delta(e) !== 0)
  if (!evs.length) return
  const last = evs[evs.length - 1].event_date
  const stock = evs.reduce((s, e) => s + delta(e), 0)
  if (stock <= 0 && group.active) {
    const end = addDaysIso(last, 1)
    for (const st of data.stays.filter((s) => s.group_id === group.id && (s.to_date == null || s.to_date >= end))) {
      if (st.from_date >= end) await w.softDelete('herd_stays', st.id)
      else await w.upsert('herd_stays', { ...st, to_date: last } as never)
    }
    await w.upsert('herd_groups', { ...group, active: false } as never)
  } else if (stock > 0 && !group.active) {
    await w.upsert('herd_groups', { ...group, active: true } as never)
  }
}

const asRow = (e: EventInput): FlockEvent => ({ ...e, updated_at: new Date().toISOString(), deleted_at: null })

/** Ereignis neu oder korrigiert speichern. */
export async function saveEvent(data: HerdData, e: EventInput): Promise<void> {
  const group = data.groups.find((g) => g.id === e.group_id)
  if (!group) throw new Error('Herde nicht gefunden')
  const after = [...data.flockEvents.filter((x) => x.id !== e.id), asRow(e)]
  await writeBatch(async (w) => {
    await w.upsert('flock_events', e as never)
    await followStock(w, data, group, after)
  })
}

/** Ereignis entfernen (Soft-Delete, bleibt im Verlauf). */
export async function deleteEvent(data: HerdData, id: string): Promise<void> {
  const e = data.flockEvents.find((x) => x.id === id)
  const group = e && data.groups.find((g) => g.id === e.group_id)
  await writeBatch(async (w) => {
    await w.softDelete('flock_events', id)
    if (group) await followStock(w, data, group, data.flockEvents.filter((x) => x.id !== id))
  })
}

/** Zeile einer neuen Geflügelgruppe (ohne Zeitstempel). */
export const newFlockGroup = (name: string, sortOrder: number, id: string = crypto.randomUUID()) => ({
  id,
  name: name.trim(),
  species: 'gefluegel' as const,
  milking: false,
  active: true,
  sort_order: sortOrder,
  notes: null,
  laufhof_days: null,
  laufhof_extra_days: null,
  laufhof_checked_until: null,
  color: null,
})

/** Neue Herde: Gruppe (Tierart Geflügel), erste Einstallung und auf Wunsch der Stall — ein Schritt. */
export async function createFlock(
  data: HerdData,
  input: { name: string; category: string; date: string; count: number; ageDays: number | null; stallId: string | null; notes: string | null },
): Promise<HerdGroup> {
  const group = newFlockGroup(input.name, Math.max(0, ...data.groups.map((g) => g.sort_order)) + 1)
  await writeBatch(async (w) => {
    await w.upsert('herd_groups', group)
    await w.upsert('flock_events', {
      ...newEvent(group.id, 'einstallung', input.date),
      count: input.count,
      category: input.category,
      age_days: input.ageDays,
      notes: input.notes,
    })
    if (input.stallId) {
      await w.upsert('herd_stays', {
        id: crypto.randomUUID(),
        group_id: group.id,
        slot: 'stall',
        location_id: input.stallId,
        parcel_id: null,
        day_only: false,
        from_date: input.date,
        to_date: null,
        notes: null,
      })
    }
  })
  return { ...group, updated_at: new Date().toISOString(), deleted_at: null }
}

/** Gesundheitsmeldung zur Ausstallung speichern (zum Wiederdrucken). */
export async function saveReport(e: FlockEvent, report: HealthReport): Promise<void> {
  const { updated_at: _u, deleted_at: _d, ...row } = e
  await writeBatch((w) => w.upsert('flock_events', { ...row, report: JSON.stringify(report) } as never))
}

// --- Herkunftsbetrieb ------------------------------------------------------------------------------------------------

const HOLDER_KEY = 'fmis_gefluegel_holder'
const EMPTY: ReportHolder = { name: '', phone: '', address: '', place: '', tvd: '', internal: '' }

/** Angaben zum Herkunftsbetrieb: Betriebsdaten (Modul Betrieb, «Nummern»), darüber die zuletzt verwendeten. */
export async function reportHolder(): Promise<ReportHolder> {
  let fromFarm: Partial<ReportHolder> = {}
  try {
    const pg = await getBetriebDb()
    const { rows } = await pg.query<{ label: string; value: string }>('select label, value from farm_numbers where deleted_at is null order by sort_order')
    const find = (re: RegExp) => rows.find((r) => re.test(r.label))?.value.trim()
    fromFarm = {
      tvd: find(/tvd/i)?.replace(/\s+/g, ''),
      name: find(/tierhalter|name/i),
      address: find(/^adresse|strasse/i),
      place: find(/plz|wohnort/i),
      phone: find(/telefon|mobile|natel|handy/i),
    }
  } catch {
    /* ohne Betriebsdaten: nur die zuletzt verwendeten */
  }
  let last: Partial<ReportHolder> = {}
  try {
    last = JSON.parse(localStorage.getItem(HOLDER_KEY) ?? '{}') as Partial<ReportHolder>
  } catch {
    /* leer */
  }
  const out = { ...EMPTY }
  for (const k of Object.keys(EMPTY) as (keyof ReportHolder)[]) out[k] = fromFarm[k] || last[k] || ''
  return out
}

export function rememberHolder(h: ReportHolder): void {
  localStorage.setItem(HOLDER_KEY, JSON.stringify(h))
}

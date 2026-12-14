// «Strukturierte Daten einfügen» für Geflügel-Herden (schema/0007): eine Zeile je Ereignis — Einstallung,
// Ausstallung, Tod, Salmonellenuntersuchung, Bemerkung. Eine Einstallung mit unbekanntem Herdennamen legt die
// Herde an (Tierart Geflügel, auf Wunsch mit Stall). Doppelt = gleiche Herde, gleicher Tag, gleiche Art und
// Anzahl (schon erfasst oder zweimal im Block). Nur ergänzen, nie überschreiben oder löschen.

import type { PGlite } from '@electric-sql/pglite'
import { readDate, readNumber, readText, unknownFields, type CheckedRow, type PasteField, type PasteImporter } from '@fmis/core/pasteImport'
import { writeBatch } from '../db/write'
import type { Destination, FlockEvent, FlockEventKind, HerdGroup, HerdLocation, HerdStay } from '../types'
import { DEATH_REASONS, delta, eventText, FLOCK_CATEGORIES, fmtDay, NOTE_KINDS, OUT_REASONS, TEST_RESULTS } from './flock'
import { followStock, newEvent, newFlockGroup } from './flocks'

const KINDS: FlockEventKind[] = ['einstallung', 'ausstallung', 'tod', 'untersuchung', 'bemerkung']
const keys = (list: readonly { key: string }[]) => list.map((x) => x.key).join(', ')

export const FLOCK_FIELDS: PasteField[] = [
  { name: 'herde', required: true, type: 'Text', description: 'Name der Herde; bei einer Einstallung mit neuem Namen wird die Herde angelegt' },
  { name: 'datum', required: true, type: 'Datum JJJJ-MM-TT', description: 'Tag des Ereignisses' },
  { name: 'art', required: true, type: 'Text', description: `${KINDS.join(', ')}` },
  { name: 'anzahl', type: 'Zahl', description: 'Tiere (Pflicht bei einstallung, ausstallung, tod)' },
  { name: 'kategorie', type: 'Text', description: `nur einstallung: ${keys(FLOCK_CATEGORIES)} (Vorgabe legehennen)` },
  { name: 'alter_tage', type: 'Zahl', description: 'nur einstallung: Alter der Tiere beim Einstallen in Tagen' },
  { name: 'stall', type: 'Text', description: 'nur einstallung einer neuen Herde: Name des Orts (Tiergruppen → Orte)' },
  {
    name: 'grund',
    type: 'Text',
    description: `ausstallung: ${keys(OUT_REASONS)} · tod: ${keys(DEATH_REASONS)} · bemerkung: ${keys(NOTE_KINDS)}`,
  },
  { name: 'bestimmungsort', type: 'Text', description: 'nur ausstallung: Name eines Bestimmungsorts (Seite Geflügel), sonst nachher im Ereignis wählen' },
  { name: 'ergebnis', type: 'Text', description: `nur untersuchung: ${keys(TEST_RESULTS)}` },
  { name: 'bemerkung', type: 'Text', description: 'freier Text' },
]

export interface FlockImportContext {
  groups: Pick<HerdGroup, 'id' | 'name' | 'species'>[]
  events: FlockEvent[]
  destinations: Pick<Destination, 'id' | 'name'>[]
  locations: Pick<HerdLocation, 'id' | 'name'>[]
}

export interface FlockImportValue {
  herd: string
  /** bestehende Herde, sonst null (wird mit der ersten Einstallung angelegt) */
  group_id: string | null
  stall_id: string | null
  event: Omit<FlockEvent, 'id' | 'group_id' | 'updated_at' | 'deleted_at'>
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
const pick = (list: readonly { key: string }[], v: string | null) => (v ? list.find((x) => x.key === norm(v).replace(/ö/g, 'oe').replace(/ü/g, 'ue'))?.key ?? null : null)
const dupKey = (herd: string, date: string, kind: string, count: number | null) => `${norm(herd)}|${date}|${kind}|${count ?? ''}`

export function checkFlocks(rows: Record<string, unknown>[], ctx: FlockImportContext): CheckedRow[] {
  const byName = new Map(ctx.groups.map((g) => [norm(g.name), g]))
  const nameOf = new Map(ctx.groups.map((g) => [g.id, g.name]))
  const known = new Set(ctx.events.filter((e) => !e.deleted_at).map((e) => dupKey(nameOf.get(e.group_id) ?? e.group_id, e.event_date, e.kind, e.count)))
  // Neue Herden: Namen mit einer Einstallung im Block
  const newHerds = new Set(rows.filter((r) => readText(r.art)?.toLowerCase() === 'einstallung').map((r) => readText(r.herde)).filter(Boolean).map((h) => norm(h!)))
  const inBlock = new Set<string>()

  const checked = rows.map((row, index): CheckedRow => {
    const problems: string[] = []
    const warnings: string[] = []
    const info: string[] = []
    const herd = readText(row.herde)
    if (!herd) problems.push('herde fehlt')
    const date = readDate(row.datum)
    if (date.error) problems.push(date.error)
    else if (!date.value) problems.push('datum fehlt')
    const kindText = readText(row.art)?.toLowerCase() ?? null
    const kind = KINDS.find((k) => k === kindText) ?? null
    if (!kind) problems.push(kindText ? `art «${kindText}» unbekannt (${KINDS.join(', ')})` : 'art fehlt')
    const count = readNumber(row.anzahl)
    if (count.error) problems.push(`anzahl: ${count.error}`)
    const needsCount = kind === 'einstallung' || kind === 'ausstallung' || kind === 'tod'
    if (needsCount && count.value == null) problems.push('anzahl fehlt')
    if (count.value != null && (!Number.isInteger(count.value) || count.value < (needsCount ? 1 : 0))) problems.push(`anzahl ${count.value} ungültig`)
    const age = readNumber(row.alter_tage)
    if (age.error) problems.push(`alter_tage: ${age.error}`)

    const group = herd ? byName.get(norm(herd)) : undefined
    if (group && group.species !== 'gefluegel') problems.push(`«${group.name}» ist eine Gruppe ohne Geflügel`)
    if (herd && !group && !newHerds.has(norm(herd))) problems.push(`Herde «${herd}» unbekannt — zuerst eine Einstallung`)
    if (herd && !group && kind === 'einstallung') info.push('neue Herde')
    if (group && kind === 'einstallung') info.push('Nachstallung in bestehende Herde')

    const category = kind === 'einstallung' ? (pick(FLOCK_CATEGORIES, readText(row.kategorie)) ?? (readText(row.kategorie) ? null : 'legehennen')) : null
    if (kind === 'einstallung' && !category) problems.push(`kategorie «${String(row.kategorie)}» unbekannt (${keys(FLOCK_CATEGORIES)})`)
    const reasonList = kind === 'ausstallung' ? OUT_REASONS : kind === 'tod' ? DEATH_REASONS : kind === 'bemerkung' ? NOTE_KINDS : null
    const reasonText = readText(row.grund)
    const reason = reasonList ? pick(reasonList, reasonText) : null
    if (reasonText && reasonList && !reason) problems.push(`grund «${reasonText}» unbekannt (${keys(reasonList)})`)
    if (kind === 'ausstallung' && !reasonText) problems.push(`grund fehlt (${keys(OUT_REASONS)})`)
    const resultText = readText(row.ergebnis)
    const result = kind === 'untersuchung' ? pick(TEST_RESULTS, resultText) : null
    if (kind === 'untersuchung' && resultText && !result) problems.push(`ergebnis «${resultText}» unbekannt (${keys(TEST_RESULTS)})`)

    const destText = readText(row.bestimmungsort)
    const dest = destText ? ctx.destinations.find((d) => norm(d.name) === norm(destText)) : undefined
    if (destText && !dest) warnings.push(`Bestimmungsort «${destText}» nicht gefunden — nachher im Ereignis wählen`)
    if (kind === 'ausstallung' && reason === 'schlachtung' && !destText) warnings.push('ohne Schlachtbetrieb — für die Gesundheitsmeldung im Ereignis wählen')
    const stallText = readText(row.stall)
    const stall = stallText ? ctx.locations.find((l) => norm(l.name) === norm(stallText)) : undefined
    if (stallText && !stall) warnings.push(`Stall «${stallText}» nicht gefunden — nachher auf der Gruppenseite setzen`)
    if (stallText && group) warnings.push('stall gilt nur für eine neue Herde, wird ignoriert')
    if (date.value && date.value > new Date().toISOString().slice(0, 10)) warnings.push('Datum in der Zukunft')
    const unknown = unknownFields(row, FLOCK_FIELDS)
    if (unknown.length) warnings.push(`unbekannte Felder ignoriert: ${unknown.join(', ')}`)

    let status: CheckedRow['status'] = problems.length ? 'fehler' : 'neu'
    const dup = herd && date.value && kind ? dupKey(group?.name ?? herd, date.value, kind, count.value) : null
    if (status === 'neu' && dup && known.has(dup)) {
      status = 'doppelt'
      problems.push('schon erfasst (gleiche Herde, Tag, Art und Anzahl)')
      info.length = 0
    } else if (status === 'neu' && dup && inBlock.has(dup)) {
      status = 'doppelt'
      problems.push('zweimal im eingefügten Block')
    }
    if (dup) inBlock.add(dup)

    const event = {
      event_date: date.value ?? '',
      kind: kind ?? 'bemerkung',
      count: count.value,
      category,
      reason: reason ?? (kind === 'untersuchung' ? 'salmonellen' : null),
      destination_id: dest?.id ?? null,
      age_days: kind === 'einstallung' ? age.value : null,
      result,
      notes: readText(row.bemerkung),
      report: null,
    }
    const shown = { ...event, id: '', group_id: '', updated_at: '', deleted_at: null } as FlockEvent
    return {
      index,
      status,
      title: `${fmtDay(date.value) || '?'} · ${herd ?? '?'} · ${kind ? eventText(shown, ctx.destinations as Destination[]) : '?'}`,
      detail: event.notes ?? undefined,
      problems,
      warnings,
      info,
      value: { herd: herd ?? '', group_id: group?.id ?? null, stall_id: stall?.id ?? null, event } satisfies FlockImportValue,
    }
  })

  // Bestand: Ausstallungen und Todesfälle dürfen nicht mehr Tiere wegnehmen als am Tag da sind
  // (bestehende Ereignisse + die gültigen Zeilen des Blocks, in Datumsfolge).
  const stock = new Map<string, number>()
  for (const e of ctx.events.filter((x) => !x.deleted_at)) {
    const k = norm(nameOf.get(e.group_id) ?? e.group_id)
    stock.set(k, (stock.get(k) ?? 0) + delta(e))
  }
  const future = new Map<string, { date: string; d: number; row: CheckedRow }[]>()
  for (const e of ctx.events.filter((x) => !x.deleted_at)) {
    const k = norm(nameOf.get(e.group_id) ?? e.group_id)
    future.set(k, [...(future.get(k) ?? []), { date: e.event_date, d: delta(e), row: null as never }])
  }
  for (const r of checked.filter((x) => x.status === 'neu')) {
    const v = r.value as FlockImportValue
    const k = norm(v.herd)
    future.set(k, [...(future.get(k) ?? []), { date: v.event.event_date, d: delta(v.event), row: r }])
  }
  for (const list of future.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date) || b.d - a.d)
    let s = 0
    for (const x of list) {
      s += x.d
      if (x.row && s < 0) {
        x.row.status = 'fehler'
        x.row.problems.push(`mehr Tiere weg als am ${fmtDay(x.date)} da sind (Bestand wäre ${s})`)
      }
    }
  }
  return checked
}

async function loadContext(db: PGlite): Promise<FlockImportContext & { stays: HerdStay[]; fullGroups: HerdGroup[] }> {
  const [groups, events, destinations, locations, stays] = await Promise.all([
    db.query<HerdGroup>('select * from herd_groups where deleted_at is null'),
    db.query<FlockEvent>('select * from flock_events where deleted_at is null'),
    db.query<Destination>('select * from destinations where deleted_at is null'),
    db.query<HerdLocation>('select * from locations where deleted_at is null'),
    db.query<HerdStay>('select * from herd_stays where deleted_at is null'),
  ])
  const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))
  return {
    groups: groups.rows,
    fullGroups: groups.rows,
    events: events.rows.map((e) => ({ ...e, event_date: day(e.event_date) })),
    destinations: destinations.rows,
    locations: locations.rows,
    stays: stays.rows,
  }
}

export const flockPasteImporter: PasteImporter = {
  area: 'gefluegel',
  label: 'Geflügel-Herden (Ein-/Ausstallungen)',
  description:
    'Eine Zeile je Ereignis einer Geflügelherde: einstallung, ausstallung, tod, untersuchung (Salmonellen), bemerkung. ' +
    'Eine Einstallung mit neuem Herdennamen legt die Herde an. Bestand und Sterblichkeit rechnet FMIS aus den Ereignissen. ' +
    'Gleiche Herde, Tag, Art und Anzahl gilt als doppelt.',
  permission: 'tiere:herden:write',
  fields: FLOCK_FIELDS,
  example: [
    { herde: 'Legehennen 2026', datum: '2026-04-30', art: 'einstallung', anzahl: 20, kategorie: 'legehennen', alter_tage: 126, stall: 'Hühnerstall' },
    { herde: 'Legehennen 2026', datum: '2026-09-02', art: 'tod', anzahl: 1, grund: 'verendet' },
    { herde: 'Legehennen 2026', datum: '2026-12-01', art: 'ausstallung', anzahl: 12, grund: 'schlachtung', bestimmungsort: 'Schlachterei' },
  ],
  check: async (db, rows) => checkFlocks(rows, await loadContext(db)),
  apply: async (db, rows) => {
    // gegen den aktuellen Stand prüfen: inzwischen Erfasstes nicht doppelt
    const ctx = await loadContext(db)
    const again = checkFlocks(
      rows.map((r) => r.value as FlockImportValue).map((v) => ({ herde: v.herd, datum: v.event.event_date, art: v.event.kind, anzahl: v.event.count })),
      ctx,
    )
    const todo = rows.filter((_, i) => again[i].status !== 'doppelt').map((r) => r.value as FlockImportValue)
    if (!todo.length) return 0
    const groups = new Map(ctx.fullGroups.map((g) => [norm(g.name), g]))
    const stays = [...ctx.stays]
    const events: FlockEvent[] = [...ctx.events]
    const touched = new Set<string>()
    let sort = Math.max(0, ...ctx.fullGroups.map((g) => g.sort_order))
    // Einstallungen zuerst, in Datumsfolge: die früheste legt eine neue Herde an
    todo.sort((a, b) => Number(b.event.kind === 'einstallung') - Number(a.event.kind === 'einstallung') || a.event.event_date.localeCompare(b.event.event_date))
    await writeBatch(async (w) => {
      for (const v of todo) {
        let g = groups.get(norm(v.herd))
        if (!g) {
          g = { ...newFlockGroup(v.herd, ++sort), updated_at: new Date().toISOString(), deleted_at: null }
          groups.set(norm(v.herd), g)
          await w.upsert('herd_groups', newFlockGroup(v.herd, sort, g.id))
          if (v.stall_id) {
            const stay = { id: crypto.randomUUID(), group_id: g.id, slot: 'stall' as const, location_id: v.stall_id, parcel_id: null, day_only: false, from_date: v.event.event_date, to_date: null, notes: null }
            await w.upsert('herd_stays', stay)
            stays.push({ ...stay, updated_at: '', deleted_at: null } as HerdStay)
          }
        }
        const e = { ...newEvent(g.id, v.event.kind, v.event.event_date), ...v.event }
        await w.upsert('flock_events', e)
        events.push({ ...e, updated_at: new Date().toISOString(), deleted_at: null })
        touched.add(g.id)
      }
      for (const id of touched) {
        const g = [...groups.values()].find((x) => x.id === id)!
        await followStock(w, { stays }, g, events)
      }
    })
    return todo.length
  },
}

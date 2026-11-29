// «Strukturierte Daten einfügen» für die Standorte der Übergabe (schema/0017 duty_locations): je Zeile Standort und
// Dienst. Fehlt der Standort, wird er angelegt. Ein bestehender Dienst ohne Standort wird ihm zugeordnet; ein Dienst,
// der schon an einem anderen Standort steht, bleibt dort (Importe ergänzen nur). Gibt es den Dienst nicht, wird er als
// reine Unterkarte angelegt (ohne Plätze, also kein Dienst im Plan).

import type { PGlite } from '@electric-sql/pglite'
import { readText, unknownFields, type CheckedRow, type PasteField, type PasteImporter } from '@fmis/core/pasteImport'
import { writeBatch } from '../db/write'
import { typeLabel } from './duty'
import type { DutyLocation, DutyType } from '../types'

export const LOCATION_FIELDS: PasteField[] = [
  { name: 'standort', required: true, type: 'Text', description: 'Name des Standorts; fehlt er, wird er angelegt' },
  { name: 'dienst', required: true, type: 'Text', description: 'Dienst wie im Dienstplan («Melken morgens» oder «Schafe · Melken morgens»); unbekannt = neue reine Unterkarte' },
  { name: 'tierart', type: 'Text', description: 'Tierart, wenn der Dienstname mehrdeutig ist (z.B. Kühe, Schafe)' },
]

export interface LocationPasteValue {
  /** bestehender Standort oder null = neu */
  locationId: string | null
  locationName: string
  /** bestehender Dienst oder null = neue reine Unterkarte */
  typeId: string | null
  typeName: string
  /** Dienst steht schon an diesem Standort: nur der Standort wird (falls neu) angelegt */
  assigned: boolean
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

export function checkLocations(rows: Record<string, unknown>[], locations: Pick<DutyLocation, 'id' | 'name'>[], types: DutyType[]): CheckedRow[] {
  const live = types.filter((t) => !t.deleted_at)
  const known = new Set(locations.map((l) => l.id))
  const seenType = new Map<string, { index: number; loc: string }>() // Dienst -> erster Datensatz im Text
  const newLoc = new Set<string>()
  return rows.map((row, index) => {
    const problems: string[] = []
    const warnings: string[] = []
    const extra = unknownFields(row, LOCATION_FIELDS)
    if (extra.length) warnings.push(`unbekannte Felder ignoriert: ${extra.join(', ')}`)

    const lName = readText(row.standort)
    const loc = lName ? locations.find((l) => norm(l.name) === norm(lName)) : undefined
    if (!lName) problems.push('standort fehlt')
    else if (!loc && !newLoc.has(norm(lName))) {
      newLoc.add(norm(lName))
      warnings.push(`neuer Standort «${lName}»`)
    }

    const dName = readText(row.dienst)
    const animal = readText(row.tierart)
    let type: DutyType | undefined
    if (!dName) problems.push('dienst fehlt')
    else {
      let hits = live.filter((t) => norm(typeLabel(t)) === norm(dName) || norm(t.name) === norm(dName))
      if (animal) hits = hits.filter((t) => norm(t.animal) === norm(animal))
      if (hits.length === 1) type = hits[0]
      else if (hits.length > 1) problems.push(`«${dName}» gibt es mehrmals (${hits.map((t) => typeLabel(t)).join(', ')}): tierart angeben`)
      else warnings.push(`«${dName}» gibt es noch nicht: wird als reine Unterkarte angelegt (nur Übergabe, kein Dienst im Plan)`)
    }

    const locKey = loc?.id ?? `neu:${norm(lName)}`
    const typeKey = type?.id ?? `neu:${norm(lName)}|${norm(dName)}`
    let assigned = false
    if (lName && dName && !problems.length) {
      const at = type?.location_id && known.has(type.location_id) ? type.location_id : null
      if (type && at) {
        if (at === loc?.id) assigned = true
        else problems.push(`steht schon bei «${locations.find((l) => l.id === at)?.name}» — wird nicht umgehängt (in den Einstellungen ändern)`)
      }
      // eine neue Unterkarte gleichen Namens an einem anderen Standort ist eine eigene Karte
      const prev = seenType.get(typeKey)
      if (prev) problems.push(`gleicher Dienst wie Datensatz ${prev.index + 1} in diesem Text`)
      else if (!problems.length) seenType.set(typeKey, { index, loc: locKey })
    }

    let status: CheckedRow['status'] = problems.length ? 'fehler' : 'neu'
    if (status === 'neu' && assigned) {
      status = 'doppelt'
      problems.push('steht schon an diesem Standort')
    }
    const value: LocationPasteValue = { locationId: loc?.id ?? null, locationName: loc?.name ?? lName ?? '', typeId: type?.id ?? null, typeName: dName ?? '', assigned }
    return {
      index,
      status,
      title: `📍 ${loc?.name ?? lName ?? '?'} · ${type ? typeLabel(type) : (dName ?? '?')}`,
      detail: type || problems.length ? '' : 'neue Unterkarte',
      problems,
      warnings,
      value,
    }
  })
}

async function loadForCheck(db: PGlite) {
  const [locations, types] = await Promise.all([
    db.query<DutyLocation>('select id, name, sort_order from duty_locations where deleted_at is null order by sort_order, name'),
    db.query<DutyType>('select * from duty_types where deleted_at is null order by sort_order, start_time, name'),
  ])
  return {
    locations: locations.rows.map((l) => ({ ...l, sort_order: Number(l.sort_order) || 0 })),
    types: types.rows.map((t) => ({ ...t, sort_order: Number(t.sort_order) || 0 })),
  }
}

export const locationPasteImporter: PasteImporter = {
  area: 'standorte',
  label: 'Dienstplan: Standorte der Übergabe',
  description:
    'Je Zeile Standort und Dienst. Fehlende Standorte werden angelegt, Dienste ohne Standort zugeordnet; ' +
    'ein Dienst an einem anderen Standort bleibt dort. Unbekannte Dienste werden reine Unterkarten (nur Übergabe).',
  permission: 'betrieb:dienste:write',
  fields: LOCATION_FIELDS,
  example: [
    { standort: 'Hof oben', dienst: 'Melken morgens', tierart: 'Schafe' },
    { standort: 'Hof oben', dienst: 'Lämmer' },
    { standort: 'Hof unten', dienst: 'Kühe · Melken abends' },
  ],
  check: async (db, rows) => {
    const { locations, types } = await loadForCheck(db)
    return checkLocations(rows, locations, types)
  },
  apply: async (db, rows) => {
    // gegen den aktuellen Stand: inzwischen Zugeordnetes nicht umhängen
    const { locations, types } = await loadForCheck(db)
    const known = new Set(locations.map((l) => l.id))
    const locIds = new Map<string, string>()
    for (const l of locations) locIds.set(norm(l.name), l.id)
    let locSort = Math.max(0, ...locations.map((l) => l.sort_order))
    const typeSort = new Map<string, number>()
    for (const t of types) if (t.location_id) typeSort.set(t.location_id, Math.max(typeSort.get(t.location_id) ?? 0, t.sort_order))
    let n = 0
    await writeBatch(async (w) => {
      for (const r of rows) {
        const v = r.value as LocationPasteValue
        let locId = locIds.get(norm(v.locationName))
        if (!locId) {
          locId = crypto.randomUUID()
          locIds.set(norm(v.locationName), locId)
          locSort += 10
          await w.upsert('duty_locations', { id: locId, name: v.locationName.trim(), sort_order: locSort, deleted_at: null })
          n++
        }
        if (v.assigned) continue
        if (v.typeId) {
          const t = types.find((x) => x.id === v.typeId)
          if (!t || (t.location_id && known.has(t.location_id))) continue
          await w.upsert('duty_types', { id: t.id, location_id: locId })
          n++
          continue
        }
        const sort = (typeSort.get(locId) ?? 0) + 10
        typeSort.set(locId, sort)
        await w.upsert('duty_types', {
          id: crypto.randomUUID(),
          name: v.typeName.trim(),
          start_time: '00:00',
          duration_min: 0,
          weekdays: '0000000',
          color: '#64748b',
          description: null,
          active: true,
          sort_order: sort,
          animal: null,
          active_from: null,
          active_to: null,
          summer_from: null,
          summer_to: null,
          times: null,
          location_id: locId,
          deleted_at: null,
        })
        n++
      }
    })
    return n
  },
}

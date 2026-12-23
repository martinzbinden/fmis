// Herdengruppen und Standorte (schema/0017_herds.sql) — reine Funktionen
// (getestet): Kategorien, Bestand an einem Tag, Weide fürs Journal-Raster.

import type { AnimalGroupPeriod, AnimalLocation, AnimalRef } from '@fmis/core/animals'
import { earTagEndsWith } from '@fmis/core/earTag'
import type { HerdCount, HerdGroup, HerdMember, HerdSpecies, HerdStay } from '../types'
import type { AnimalCategory, UsageEntry } from '@fmis/wiesenjournal/types'
import { addDaysIso } from './format'

export interface HerdCategory {
  key: string
  label: string
  /** Kategorie im Weidejournal (Buchstabe X/Y/Z/G/W) */
  journal: AnimalCategory
}

export const HERD_CATEGORIES: Record<HerdSpecies, HerdCategory[]> = {
  schafe: [
    { key: 'auen_gemolken', label: 'Auen gemolken', journal: 'schafe' },
    { key: 'auen_galt', label: 'Auen galt', journal: 'schafe' },
    { key: 'jungschafe', label: 'Jungschafe', journal: 'schafe' },
    { key: 'widder', label: 'Widder', journal: 'schafe' },
    { key: 'laemmer', label: 'Lämmer', journal: 'schafe' },
  ],
  rinder: [
    { key: 'kuehe', label: 'Kühe', journal: 'kuehe' },
    { key: 'galtkuehe', label: 'Galtkühe', journal: 'galtkuehe' },
    { key: 'rinder', label: 'Rinder', journal: 'rinder' },
    { key: 'kaelber', label: 'Kälber', journal: 'kaelber' },
  ],
  // Geflügel (schema/0007): im Weide-/Auslaufjournal gibt es nur «Legehennen» (V) — alle Arten zählen dort
  gefluegel: [
    { key: 'legehennen', label: 'Legehennen', journal: 'legehennen' },
    { key: 'masthuehner', label: 'Masthühner', journal: 'legehennen' },
    { key: 'truten', label: 'Truten', journal: 'legehennen' },
    { key: 'andere_gefluegel', label: 'anderes Geflügel', journal: 'legehennen' },
  ],
}

const ALL_CATEGORIES = [...HERD_CATEGORIES.schafe, ...HERD_CATEGORIES.rinder, ...HERD_CATEGORIES.gefluegel]
export const categoryLabel = (key: string) => ALL_CATEGORIES.find((c) => c.key === key)?.label ?? key
export const journalCategory = (key: string): AnimalCategory => ALL_CATEGORIES.find((c) => c.key === key)?.journal ?? 'schafe'

const ageDays = (birth: string | null, date: string) =>
  birth ? Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${birth}T00:00:00Z`)) / 86_400_000) : null

/** Vorschlag für die Kategorie eines Einzeltiers in einer Gruppe. */
export function defaultCategory(a: AnimalRef, milkingGroup: boolean, date: string): string {
  const age = ageDays(a.birth_date, date)
  if (a.species === 'schafe') {
    if (a.fattening || (age != null && age < 180)) return 'laemmer'
    if (a.sex === 'm') return 'widder'
    if (!a.parity) return 'jungschafe'
    return milkingGroup && !a.dry ? 'auen_gemolken' : 'auen_galt'
  }
  if (age != null && age < 180) return 'kaelber'
  if (a.sex !== 'w' || !a.parity) return 'rinder'
  return milkingGroup && !a.dry ? 'kuehe' : 'galtkuehe'
}

/** Zeile gilt am Tag `date` (from ≤ date ≤ to, to leer = offen). */
export const activeAt = (r: { from_date: string; to_date: string | null; deleted_at?: string | null }, date: string) =>
  !r.deleted_at && r.from_date <= date && (r.to_date == null || r.to_date >= date)

export interface Composition {
  members: HerdMember[]
  counts: HerdCount[]
  /** je Kategorie: Einzeltiere und ohne Nummer */
  byCategory: Map<string, { identified: number; anonymous: number }>
  total: number
}

export function compositionAt(groupId: string, members: HerdMember[], counts: HerdCount[], date: string): Composition {
  const m = members.filter((x) => x.group_id === groupId && activeAt(x, date))
  const c = counts.filter((x) => x.group_id === groupId && activeAt(x, date) && x.count > 0)
  const byCategory = new Map<string, { identified: number; anonymous: number }>()
  for (const x of m) {
    const e = byCategory.get(x.category) ?? { identified: 0, anonymous: 0 }
    e.identified++
    byCategory.set(x.category, e)
  }
  for (const x of c) {
    const e = byCategory.get(x.category) ?? { identified: 0, anonymous: 0 }
    e.anonymous += x.count
    byCategory.set(x.category, e)
  }
  return { members: m, counts: c, byCategory, total: m.length + c.reduce((s, x) => s + x.count, 0) }
}

/** "6 Auen gemolken (Nr.) · 11 Auen galt · 6 Jungschafe" */
export function compositionText(comp: Composition): string {
  return [...comp.byCategory]
    .map(([cat, n]) => {
      const total = n.identified + n.anonymous
      const detail = n.identified && n.anonymous ? ` (${n.identified} mit Nr.)` : n.identified ? ' (Nr.)' : ''
      return `${total} ${categoryLabel(cat)}${detail}`
    })
    .join(' · ')
}

/** Weide im Journal-Raster aus den Aufenthalten: je Tag, Parzelle und
 * Journal-Kategorie ein Eintrag mit der Anzahl Tiere der Gruppe. */
export function derivedWeideEntries(
  groups: HerdGroup[],
  stays: HerdStay[],
  members: HerdMember[],
  counts: HerdCount[],
  from: string,
  to: string,
  /** Offene Aufenthalte zählen bis zu diesem Tag (heute) — nicht in die Zukunft. */
  until: string = to,
): UsageEntry[] {
  const out: UsageEntry[] = []
  const byId = new Map(groups.map((g) => [g.id, g]))
  for (const s of stays) {
    if (s.deleted_at || s.slot !== 'weide' || !s.parcel_id) continue
    const group = byId.get(s.group_id)
    if (!group || group.deleted_at) continue
    let day = s.from_date > from ? s.from_date : from
    const end = s.to_date ?? (until < to ? until : to)
    const last = end > to ? to : end
    while (day <= last) {
      const comp = compositionAt(group.id, members, counts, day)
      const perJournal = new Map<AnimalCategory, number>()
      for (const [cat, n] of comp.byCategory) {
        const j = journalCategory(cat)
        perJournal.set(j, (perJournal.get(j) ?? 0) + n.identified + n.anonymous)
      }
      for (const [cat, n] of perJournal) {
        if (n <= 0) continue
        out.push({
          id: `herd-${s.id}-${day}-${cat}`,
          parcel_id: s.parcel_id,
          entry_date: day,
          usage_type: 'weide',
          animal_count: n,
          animal_group: group.name,
          paddock_version_id: null,
          notes: `Herde «${group.name}»`,
          updated_at: s.updated_at,
          deleted_at: null,
          animal_category: cat,
          day_only: s.day_only,
          label: null,
          value_num: null,
          yield_amount: null,
          yield_unit: null,
          import_key: null,
          is_planned: false,
          herd_group_id: group.id,
        })
      }
      day = addDaysIso(day, 1)
    }
  }
  return out
}

/** Ein Weide-Aufenthalt einer Gruppe als eine Zeile (Journal-Liste),
 * statt einer Zeile je Tag. Bestand am letzten Tag (bis heute). */
export interface HerdWeidePeriod {
  stay: HerdStay
  group: HerdGroup
  parcelId: string
  from: string
  /** null = läuft noch */
  to: string | null
  /** letzter gezählter Tag (Ende oder heute) */
  last: string
  comp: Composition
  /** Bestand hat sich während des Aufenthalts geändert */
  changed: boolean
}

export function herdWeidePeriods(
  groups: HerdGroup[],
  stays: HerdStay[],
  members: HerdMember[],
  counts: HerdCount[],
  today: string,
  parcelIds?: Set<string>,
): HerdWeidePeriod[] {
  const byId = new Map(groups.map((g) => [g.id, g]))
  const out: HerdWeidePeriod[] = []
  for (const s of stays) {
    if (s.deleted_at || s.slot !== 'weide' || !s.parcel_id || s.from_date > today) continue
    if (parcelIds && !parcelIds.has(s.parcel_id)) continue
    const group = byId.get(s.group_id)
    if (!group || group.deleted_at) continue
    const last = s.to_date != null && s.to_date < today ? s.to_date : today
    const comp = compositionAt(group.id, members, counts, last)
    // Bestand gewechselt: Einzeltiere oder Anzahlen beginnen/enden innerhalb
    const inside = (d: string | null) => d != null && d > s.from_date && d <= last
    const changed = [...members, ...counts].some(
      (r) => r.group_id === group.id && !r.deleted_at && (inside(r.from_date) || inside(r.to_date == null ? null : addDaysIso(r.to_date, 1))),
    )
    out.push({ stay: s, group, parcelId: s.parcel_id, from: s.from_date, to: s.to_date, last, comp, changed })
  }
  return out
}

// --- Standort eines Einzeltiers (für das Tierdetail der Tiermodule) ---

export interface LocateInput {
  groups: HerdGroup[]
  stays: HerdStay[]
  members: HerdMember[]
  locations: { id: string; name: string }[]
  parcels: { id: string; name: string }[]
}

const minDate = (a: string | null, b: string | null) => (a == null ? b : b == null ? a : a < b ? a : b)

/** Gruppen-Zeiten eines Tiers mit Stall und Weide der Gruppe in dieser
 * Zeit; aktuelle Zeile am Tag `date`. */
export function locateAnimal(input: LocateInput, animalId: string, date: string): AnimalLocation {
  const placeName = (s: HerdStay) =>
    s.parcel_id ? (input.parcels.find((p) => p.id === s.parcel_id)?.name ?? 'Parzelle?') : (input.locations.find((l) => l.id === s.location_id)?.name ?? 'Ort?')
  const periods: AnimalGroupPeriod[] = input.members
    .filter((m) => m.animal_id === animalId && !m.deleted_at)
    .sort((a, b) => b.from_date.localeCompare(a.from_date))
    .map((m) => {
      const group = input.groups.find((g) => g.id === m.group_id)
      const places = input.stays
        .filter((s) => s.group_id === m.group_id && !s.deleted_at)
        .filter((s) => (s.to_date == null || s.to_date >= m.from_date) && (m.to_date == null || s.from_date <= m.to_date))
        .map((s) => ({
          slot: s.slot,
          name: placeName(s),
          from: s.from_date > m.from_date ? s.from_date : m.from_date,
          to: minDate(s.to_date, m.to_date),
          dayOnly: s.day_only,
        }))
        .sort((a, b) => b.from.localeCompare(a.from))
      return {
        groupId: m.group_id,
        groupName: group?.name ?? 'Gruppe?',
        category: m.category,
        categoryLabel: categoryLabel(m.category),
        from: m.from_date,
        to: m.to_date,
        places,
      }
    })
  const cur = periods.find((p) => p.from <= date && (p.to == null || p.to >= date))
  const placeAt = (slot: 'stall' | 'weide') => {
    const s = input.stays.find((x) => x.group_id === cur?.groupId && x.slot === slot && activeAt(x, date))
    return s ? { name: placeName(s), since: s.from_date, dayOnly: s.day_only } : null
  }
  return { current: cur ? { ...cur, stall: placeAt('stall'), weide: placeAt('weide') } : null, history: periods }
}

/** Nummer → Tier: zuerst exakte Laufnummer, sonst Ende der Ohrmarke (Ziffern auf der
 * Marke, bei Rindern ohne Prüfziffer) — aber nur, wenn es genau ein Tier trifft
 * (sonst wäre die Zuordnung Zufall). */
export function matchNumber(animals: AnimalRef[], token: string): AnimalRef | 'mehrdeutig' | null {
  const t = token.trim().toLowerCase()
  if (!t) return null
  const exact = animals.filter((a) => (a.lauf_nr ?? '').toLowerCase() === t)
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) return 'mehrdeutig'
  const suffix = animals.filter((a) => earTagEndsWith(a.ear_tag, t))
  return suffix.length === 1 ? suffix[0] : suffix.length > 1 ? 'mehrdeutig' : null
}

export const numberTokens = (text: string) => text.split(/[\s,;]+/).map((t) => t.trim().toLowerCase()).filter(Boolean)

/** Tiere, die an `date` in mehr als einer Gruppe stehen. Ein Tier gehört immer
 * genau einer Gruppe an (Zügeln beendet die alte Zugehörigkeit); doppelt kann es
 * nur werden, wenn zwei Geräte ohne Netz dasselbe Tier verschieden zuteilen.
 * Die zuletzt begonnene Zugehörigkeit gilt (`keep`), die anderen sind zu viel. */
export function doubleMemberships(members: HerdMember[], date: string): { animalId: string; keep: HerdMember; extra: HerdMember[] }[] {
  const byAnimal = new Map<string, HerdMember[]>()
  for (const m of members) if (activeAt(m, date)) byAnimal.set(m.animal_id, [...(byAnimal.get(m.animal_id) ?? []), m])
  return [...byAnimal.entries()]
    .filter(([, ms]) => ms.length > 1)
    .map(([animalId, ms]) => {
      const [keep, ...extra] = [...ms].sort((a, b) => b.from_date.localeCompare(a.from_date) || b.updated_at.localeCompare(a.updated_at))
      return { animalId, keep, extra }
    })
}

export type MoveSuggestion =
  | { kind: 'animal'; animal: AnimalRef }
  | { kind: 'group'; id: string; name: string; animalIds: string[] }
  | { kind: 'list'; id: string; name: string; animalIds: string[] }

/** Ein Suchfeld für «Tiere zuteilen»: Gruppen und Merklisten nach Namen,
 * Tiere nach Laufnummer (Anfang), Ende der Ohrmarke oder Name. Gruppen und
 * Listen zuerst (es sind wenige), dann höchstens `limit` Tiere. Ohne Eingabe:
 * nur Gruppen und Listen als Vorschlag. */
export function searchMoveSources(
  query: string,
  input: { animals: AnimalRef[]; groups: { id: string; name: string; animalIds: string[] }[]; lists: { id: string; name: string; animalIds: string[] }[] },
  limit = 8,
): MoveSuggestion[] {
  const q = query.trim().toLowerCase()
  const byName = (n: string) => !q || n.toLowerCase().includes(q)
  const sets: MoveSuggestion[] = [
    ...input.groups.filter((g) => byName(g.name)).map((g) => ({ kind: 'group' as const, ...g })),
    ...input.lists.filter((l) => byName(l.name)).map((l) => ({ kind: 'list' as const, ...l })),
  ]
  if (!q) return sets
  const digits = q.replace(/[.\s]/g, '')
  const score = (a: AnimalRef) => {
    const nr = (a.lauf_nr ?? '').toLowerCase()
    if (nr === q) return 0
    if (/^\d+$/.test(digits) && earTagEndsWith(a.ear_tag, digits)) return 1
    if (nr.startsWith(q)) return 2
    if ((a.name ?? '').toLowerCase().includes(q)) return 3
    return 9
  }
  const animals = input.animals
    .map((a) => ({ a, s: score(a) }))
    .filter((x) => x.s < 9)
    .sort((x, y) => x.s - y.s || (x.a.lauf_nr ?? '').localeCompare(y.a.lauf_nr ?? '', 'de-CH', { numeric: true }))
    .slice(0, limit)
    .map((x) => ({ kind: 'animal' as const, animal: x.a }))
  return [...sets, ...animals]
}

/** Welche Gruppen die Seite «Herden & Standorte» am Tag `date` zeigt: alle aktiven und dazu aufgelöste,
 * die an diesem Tag noch Tiere (mit oder ohne Nummer) oder einen offenen Stall/Weide hatten — so steht bei
 * einem früheren «Stand am» die Gruppe wieder da. Die übrigen aufgelösten kommen in `dissolved`. */
export function groupsAt(
  data: { groups: HerdGroup[]; members: HerdMember[]; counts: HerdCount[]; stays: HerdStay[] },
  date: string,
): { shown: HerdGroup[]; dissolved: HerdGroup[] } {
  const occupied = new Set<string>()
  for (const rows of [data.members, data.counts, data.stays] as { group_id: string; from_date: string; to_date: string | null; deleted_at?: string | null }[][]) {
    for (const r of rows) if (activeAt(r, date)) occupied.add(r.group_id)
  }
  const shown: HerdGroup[] = []
  const dissolved: HerdGroup[] = []
  for (const g of data.groups) {
    if (g.deleted_at) continue
    if (g.active || occupied.has(g.id)) shown.push(g)
    else dissolved.push(g)
  }
  return { shown, dissolved }
}

/** Prüft einen geänderten Aufenthalt (Stall bzw. Weide einer Gruppe): Daten in Ordnung und keine
 * Überschneidung mit einem anderen Aufenthalt derselben Gruppe im selben Platz. Gibt den Grund zurück
 * oder null, wenn alles passt. */
export function stayProblem(stays: HerdStay[], edited: Pick<HerdStay, 'id' | 'group_id' | 'slot' | 'from_date' | 'to_date' | 'location_id' | 'parcel_id'>): string | null {
  if (!edited.from_date) return 'Beginn fehlt.'
  if (!edited.location_id && !edited.parcel_id) return 'Ort fehlt.'
  if (edited.to_date && edited.to_date < edited.from_date) return 'Das Ende liegt vor dem Beginn.'
  const end = edited.to_date ?? '9999-12-31'
  const clash = stays.find(
    (s) => s.id !== edited.id && !s.deleted_at && s.group_id === edited.group_id && s.slot === edited.slot && s.from_date <= end && (s.to_date ?? '9999-12-31') >= edited.from_date,
  )
  return clash ? `Überschneidet sich mit dem Aufenthalt ab ${clash.from_date.split('-').reverse().join('.')}${clash.to_date ? ` bis ${clash.to_date.split('-').reverse().join('.')}` : ''}.` : null
}

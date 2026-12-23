// Stall-Auswahl im Kalender (pages/Stall.tsx): in welchem Stall steht heute welches Tier dieser Herde? Aus der heutigen
// Tiergruppe und dem heutigen Aufenthalt der Gruppe (Modul tiere). Mehrere Gruppen am selben Standort zählen zusammen.
// Rein (testbar); gelesen wird mit useHerdCalc({ members: true }).

import type { HerdGroup, HerdLocation, HerdStay } from '@fmis/tiere/types'

/** Schlüssel der Auswahl: `l-<Standort>`, `g-<Gruppe>` (ohne Standort) oder `ohne` (ohne Gruppe) */
export const NO_GROUP = 'ohne'

export interface StallPlace {
  key: string
  /** Standort, sonst Name der Gruppe */
  label: string
  /** Gruppen an diesem Standort (leer, wenn der Name schon die Gruppe ist) */
  groups: string[]
  /** aktive Tiere */
  count: number
}

export interface PlaceAnimal {
  id: string
  /** Mutter eines Jungtiers: gilt, wenn das Jungtier selbst in keiner Gruppe ist */
  damId?: string | null
}

export interface StallPlaces {
  /** Auswahl in der Reihenfolge der Standorte, dann Gruppen ohne Standort, zuletzt «ohne Gruppe» */
  places: StallPlace[]
  /** Schlüssel je aktivem Tier */
  keyOf: ReadonlyMap<string, string>
}

export interface PlaceInput {
  animals: PlaceAnimal[]
  groups: Pick<HerdGroup, 'id' | 'name' | 'sort_order'>[]
  /** heutige Gruppe je Tier */
  groupToday: ReadonlyMap<string, string>
  /** heute geltende Aufenthalte */
  stays: Pick<HerdStay, 'group_id' | 'slot' | 'location_id' | 'day_only'>[]
  locations: Pick<HerdLocation, 'id' | 'name' | 'kind' | 'sort_order'>[]
}

/** Standort einer Gruppe: der Stall geht vor (tags auf der Weide, nachts im Stall), dann der Platz «Stall», zuletzt ein
 * anderer Ort (Alp …); nie die Tagweide, solange es etwas anderes gibt. Parzellen sind keine Standorte: null. */
export function locationOfGroup(groupId: string, input: Pick<PlaceInput, 'stays' | 'locations'>): PlaceInput['locations'][number] | null {
  const rank = (kind: string, slot: string, dayOnly: boolean) => (kind === 'stall' ? 0 : slot === 'stall' ? 1 : dayOnly ? 3 : 2)
  let best: { loc: PlaceInput['locations'][number]; rank: number } | null = null
  for (const s of input.stays) {
    if (s.group_id !== groupId || !s.location_id) continue
    const loc = input.locations.find((l) => l.id === s.location_id)
    if (!loc) continue
    const r = rank(loc.kind, s.slot, s.day_only)
    if (!best || r < best.rank) best = { loc, rank: r }
  }
  return best?.loc ?? null
}

export function stallPlaces(input: PlaceInput): StallPlaces {
  const groupById = new Map(input.groups.map((g) => [g.id, g]))
  const keyOf = new Map<string, string>()
  const placeOfGroup = new Map<string, { key: string; label: string; order: number; isLocation: boolean }>()
  const found = new Map<string, { label: string; order: number; isLocation: boolean; groups: Map<string, { name: string; order: number }>; count: number }>()
  for (const a of input.animals) {
    const own = input.groupToday.get(a.id)
    const groupId = own && groupById.has(own) ? own : a.damId ? input.groupToday.get(a.damId) : undefined
    const group = groupId ? groupById.get(groupId) : undefined
    if (!group) {
      keyOf.set(a.id, NO_GROUP)
      continue
    }
    let p = placeOfGroup.get(group.id)
    if (!p) {
      const loc = locationOfGroup(group.id, input)
      p = loc ? { key: `l-${loc.id}`, label: loc.name, order: loc.sort_order, isLocation: true } : { key: `g-${group.id}`, label: group.name, order: group.sort_order, isLocation: false }
      placeOfGroup.set(group.id, p)
    }
    keyOf.set(a.id, p.key)
    const e = found.get(p.key) ?? { label: p.label, order: p.order, isLocation: p.isLocation, groups: new Map(), count: 0 }
    e.groups.set(group.id, { name: group.name, order: group.sort_order })
    e.count++
    found.set(p.key, e)
  }
  const places: StallPlace[] = [...found]
    .sort(([, a], [, b]) => Number(b.isLocation) - Number(a.isLocation) || a.order - b.order || a.label.localeCompare(b.label, 'de', { numeric: true }))
    .map(([key, e]) => ({
      key,
      label: e.label,
      groups: e.isLocation ? [...e.groups.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'de', { numeric: true })).map((g) => g.name) : [],
      count: e.count,
    }))
  const without = [...keyOf.values()].filter((k) => k === NO_GROUP).length
  if (without > 0) places.push({ key: NO_GROUP, label: 'ohne Gruppe', groups: [], count: without })
  return { places, keyOf }
}

/** Gewählter Stall: aus der Adresse, sonst zuletzt gewählt; leer, weg oder nur eine Möglichkeit → null («Alle»). */
export function activePlace(places: StallPlace[], fromUrl: string | null, remembered: string | null): string | null {
  if (places.length < 2) return null
  const wanted = fromUrl ?? remembered
  return wanted && places.some((p) => p.key === wanted) ? wanted : null
}

/** Gehört das Tier (Jungtier ohne Ohrmarke: über die Mutter) zum gewählten Stall? `selected` null = alle. */
export function inPlace(keyOf: ReadonlyMap<string, string>, selected: string | null, animalId: string | null | undefined, damId?: string | null): boolean {
  if (!selected) return true
  const key = animalId ? keyOf.get(animalId) : damId ? (keyOf.get(damId) ?? NO_GROUP) : NO_GROUP
  return key === selected
}

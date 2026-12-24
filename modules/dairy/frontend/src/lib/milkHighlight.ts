// Milchwägung: Plätze mit Tieren von gewählten Merklisten hervorheben (z.B. «Lämmer weg 4.12.»: Mütter nach dem Absetzen im
// Auge behalten). Rein (testbar); die Merklisten werden nur gelesen. Das Laden des Milchverlaufs steht ganz unten.

import type { PGlite } from '@electric-sql/pglite'
import { tvdParts } from '@fmis/core/earTag'
import { isoDate } from './format'
import type { Watchlist, WatchlistEntry } from './watchlists'

export interface HighlightSlot {
  id: string
  position: number
  animal_id: string | null
  /** Anzeigename des Tiers (Laufnummer) für den Hinweis */
  label?: string
}

/** Gewählte Merklisten, die es noch gibt (gelöschte fehlen in `lists` und fallen still weg). */
export function activeLists(lists: Pick<Watchlist, 'id' | 'name'>[], selectedIds: string[]): Pick<Watchlist, 'id' | 'name'>[] {
  const sel = new Set(selectedIds)
  return lists.filter((l) => sel.has(l.id))
}

/** Platz-ID → Namen der gewählten Merklisten, auf denen das Tier (offen, nicht abgehakt) steht. */
export function highlightMap(
  slots: HighlightSlot[],
  lists: Pick<Watchlist, 'id' | 'name'>[],
  entries: Pick<WatchlistEntry, 'list_id' | 'animal_id' | 'done_at'>[],
  selectedIds: string[],
): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const active = activeLists(lists, selectedIds)
  if (active.length === 0) return out
  const byAnimal = new Map<string, Set<string>>()
  for (const e of entries) {
    if (e.done_at) continue
    byAnimal.set(e.animal_id, (byAnimal.get(e.animal_id) ?? new Set()).add(e.list_id))
  }
  for (const s of slots) {
    if (!s.animal_id) continue
    const on = byAnimal.get(s.animal_id)
    if (!on) continue
    const names = active.filter((l) => on.has(l.id)).map((l) => l.name)
    if (names.length > 0) out.set(s.id, names)
  }
  return out
}

export interface HighlightAlert {
  key: string
  text: string
  position: number
}

/** Hinweise für hervorgehobene Tiere, die in dieser Bank noch nicht gemeldet wurden (`seen` enthält «Bank|Tier»). */
export function newAlerts(bankId: string, slots: HighlightSlot[], map: Map<string, string[]>, seen: Set<string>): HighlightAlert[] {
  const out: HighlightAlert[] = []
  const local = new Set<string>()
  for (const s of [...slots].sort((a, b) => a.position - b.position)) {
    const names = map.get(s.id)
    if (!names || !s.animal_id) continue
    const key = `${bankId}|${s.animal_id}`
    if (seen.has(key) || local.has(key)) continue
    local.add(key)
    out.push({ key, text: `Platz ${s.position}: ${s.label ?? '?'} – ${names.join(' / ')}`, position: s.position })
  }
  return out
}

/** Eine einzige kurze Meldung für alle neu eingelesenen Hervorhebungen (Einzelheiten stehen in der Legende über der Tabelle). */
export function alertSummary(alerts: Pick<HighlightAlert, 'position'>[]): string | null {
  if (alerts.length === 0) return null
  const places = alerts.map((a) => a.position).sort((a, b) => a - b)
  return `★ ${alerts.length} ${alerts.length === 1 ? 'Hervorhebung' : 'Hervorhebungen'}: Platz ${places.join(', ')}`
}

export interface MilkDay {
  date: string
  kg: number
}

/** Tagesmengen (Summe der gewogenen Plätze je Tag, mehrere Bänke) der letzten Wägungen vor `beforeDate`. */
export async function loadMilkHistory(pg: PGlite, animalIds: string[], beforeDate: string): Promise<Map<string, MilkDay[]>> {
  const out = new Map<string, MilkDay[]>()
  if (animalIds.length === 0) return out
  const { rows } = await pg.query<{ animal_id: string; session_date: unknown; kg: number | string }>(
    `select s.animal_id, b.session_date, sum(s.milk_kg) as kg
     from milking_slots s join milking_banks b on b.id = s.bank_id and b.deleted_at is null
     where s.deleted_at is null and s.animal_id = any($1) and s.milk_kg > 0 and b.session_date < $2
     group by s.animal_id, b.session_date
     order by b.session_date desc`,
    [animalIds, beforeDate],
  )
  for (const r of rows) {
    const date = isoDate(r.session_date)
    if (!date) continue
    out.set(r.animal_id, [...(out.get(r.animal_id) ?? []), { date, kg: Number(r.kg) }])
  }
  return out
}

/** Farbe des Sterns «Lämmer weg» (lib/milkRowInfo.ts lambsGone), er kommt von selbst und braucht keine Merkliste */
export const GONE_COLOR = { text: 'text-amber-600', border: 'border-amber-500', bg: 'bg-amber-50' } as const

/** Sternfarben je gewählter Merkliste (Reihenfolge der Listen, ohne die Farbe von «Lämmer weg»); Text- und Rahmenfarbe für die Legende über der Tabelle. */
export const HIGHLIGHT_COLORS = [
  { text: 'text-sky-600', border: 'border-sky-600', bg: 'bg-sky-50' },
  { text: 'text-rose-600', border: 'border-rose-600', bg: 'bg-rose-50' },
  { text: 'text-violet-600', border: 'border-violet-600', bg: 'bg-violet-50' },
  { text: 'text-emerald-600', border: 'border-emerald-600', bg: 'bg-emerald-50' },
  { text: 'text-slate-600', border: 'border-slate-600', bg: 'bg-slate-50' },
] as const

export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number]

/** Listenname → Farbe, nach der Reihenfolge der gewählten Listen (ab der sechsten wiederholt). */
export function highlightColors(active: { name: string }[]): Map<string, HighlightColor> {
  const out = new Map<string, HighlightColor>()
  active.forEach((l, i) => {
    if (!out.has(l.name)) out.set(l.name, HIGHLIGHT_COLORS[i % HIGHLIGHT_COLORS.length])
  })
  return out
}

/** Legende über der Tabelle: je gewählter Liste ihre Plätze in dieser Staffel. */
export function highlightLegend(slots: HighlightSlot[], map: Map<string, string[]>, active: { name: string }[]): { name: string; places: number[] }[] {
  return active.map((l) => ({
    name: l.name,
    places: slots.filter((s) => map.get(s.id)?.includes(l.name)).map((s) => s.position).sort((a, b) => a - b),
  }))
}

/** Letzte Wägung vor `refDate` (Tagesmenge), sonst null. */
export function lastMilk(days: MilkDay[], refDate: string): MilkDay | null {
  return days.filter((x) => x.date < refDate && x.kg > 0).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null
}

/** Ohrmarke für die Tabelle: vier Ziffern klein und die vier grossen der Marke (bei Rindern ohne Prüfziffer);
 * Nummern, die sich nicht zerlegen lassen: die vier Ziffern vor den letzten vier und die letzten vier. */
export function earTagParts(earTag: string): { head: string; tail: string } {
  const p = tvdParts(earTag)
  if (p) return { head: p.head, tail: p.tail }
  const digits = earTag.replace(/\D/g, '')
  return { head: digits.slice(-8, -4), tail: digits.slice(-4) }
}

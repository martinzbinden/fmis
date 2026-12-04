// Milchwägung: Plätze mit Tieren von gewählten Merklisten hervorheben (z.B. «Lämmer weg 4.12.»: Mütter nach dem Absetzen im
// Auge behalten). Rein (testbar); die Merklisten werden nur gelesen. Das Laden des Milchverlaufs steht ganz unten.

import type { PGlite } from '@electric-sql/pglite'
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

/** Zeile über der Tabelle; null, wenn keine (vorhandene) Liste gewählt ist. */
export function highlightSummary(slots: HighlightSlot[], map: Map<string, string[]>, active: { name: string }[]): string | null {
  if (active.length === 0) return null
  const title = active.map((l) => l.name).join(' / ')
  const places = slots.filter((s) => map.has(s.id)).map((s) => s.position).sort((a, b) => a - b)
  return places.length === 0 ? `${title}: keine in dieser Staffel` : `${title}: Platz ${places.join(', ')}`
}

export interface HighlightAlert {
  key: string
  text: string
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
    out.push({ key, text: `Platz ${s.position}: ${s.label ?? '?'} – ${names.join(' / ')}` })
  }
  return out
}

const d = (iso: string) => {
  const [, m, day] = iso.split('-')
  return `${Number(day)}.${Number(m)}.`
}
const daysBefore = (ref: string, iso: string) => Math.round((Date.parse(`${ref}T00:00:00Z`) - Date.parse(`${iso}T00:00:00Z`)) / 86_400_000)

export interface MilkDay {
  date: string
  kg: number
}

/** «gestern 1.4 · vorgestern 1.6 kg»; ältere Tage mit Datum («3.12. 1.5»). Neueste zuerst, höchstens `max`. */
export function milkHistoryText(days: MilkDay[], refDate: string, max = 3): string | null {
  const recent = days.filter((x) => x.date < refDate && x.kg > 0).sort((a, b) => b.date.localeCompare(a.date)).slice(0, max)
  if (recent.length === 0) return null
  const kg = (v: number) => (Math.round(v * 10) / 10).toFixed(1)
  const label = (iso: string) => {
    const n = daysBefore(refDate, iso)
    return n === 1 ? 'gestern' : n === 2 ? 'vorgestern' : d(iso)
  }
  if (recent.length === 1) return `letzte: ${kg(recent[0].kg)} kg (${d(recent[0].date)})`
  return `${recent.map((x) => `${label(x.date)} ${kg(x.kg)}`).join(' · ')} kg`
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

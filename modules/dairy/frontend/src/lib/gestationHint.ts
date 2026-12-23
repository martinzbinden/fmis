// Tragzeit nach Vaterrasse aus den EIGENEN Abkalbungen des Betriebs: Hinweis bei der erwarteten Abkalbung, wenn die
// Vaterrasse der letzten Belegung bisher deutlich kürzer oder länger trug als die feste Tragzeit (lib/fertility.ts
// GESTATION_DAYS). Der Termin selbst (Sortierung, Trockenstellen, «Geburt in x Tagen») rechnet weiter mit der festen
// Tragzeit; der Hinweis steht nur daneben. Keine Literaturwerte je Rasse. Nur Rindvieh: bei Schafen (Natursprung über
// Zeiträume) ist der Decktag zu ungenau.

import type { PGlite } from '@electric-sql/pglite'
import { addDays, daysBetween } from './format'

/** Eine Belegung gilt als Zeugung einer Abkalbung, wenn sie so viele Tage davor liegt */
export const GESTATION_WINDOW = { min: 255, max: 305 }
/** Hinweis erst ab so vielen Abkalbungen dieser Vaterrasse … */
export const SHIFT_MIN_CASES = 3
/** … und ab so vielen Tagen Abweichung des gerundeten Mittels */
export const SHIFT_MIN_DAYS = 3

export interface GestationBirth {
  dam_id: string
  birth_date: string
  /** Belegdatum laut Herdebuch bzw. Geburtsmeldung; zählt, wenn eine Belegung im Fenster genau dazu passt */
  conception_date?: string | null
}

export interface GestationMating {
  animal_id: string
  service_date: string
  service_to?: string | null
  sire_breed?: string | null
}

export interface BreedGestation {
  /** Rasse wie gespeichert (Code, z.B. «60») */
  breed: string
  /** Mittel der Tage Belegung → Abkalbung (ungerundet) */
  mean: number
  /** Anzahl Abkalbungen */
  n: number
}

/** je Vaterrasse; Schlüssel siehe breedKey */
export type GestationStats = Map<string, BreedGestation>

const clean = (breed: string | null | undefined): string | null => breed?.trim() || null
const breedKey = (breed: string) => breed.toLowerCase()
/** Belegung über einen Zeitraum (Stier lief mit): Decktag unbekannt */
const isRange = (m: { service_date: string; service_to?: string | null }) => !!m.service_to && m.service_to !== m.service_date

/** Tragzeit je Vaterrasse: je Abkalbung (Mutter + Datum; Mehrlinge und doppelte Zeilen = eine) die LETZTE Belegung,
 * die 255 bis 305 Tage davor liegt (bzw. jene am gemeldeten Belegdatum). Ohne Rasse oder mit Zeitraum zählt die
 * Abkalbung nicht. */
export function gestationBySireBreed(births: GestationBirth[], matings: GestationMating[]): GestationStats {
  const byDam = new Map<string, GestationMating[]>()
  for (const m of matings) byDam.set(m.animal_id, [...(byDam.get(m.animal_id) ?? []), m])
  const seen = new Set<string>()
  const days = new Map<string, { breed: string; values: number[] }>()
  for (const b of births) {
    const id = `${b.dam_id}|${b.birth_date}`
    if (seen.has(id)) continue
    seen.add(id)
    let hit: GestationMating | null = null
    for (const m of byDam.get(b.dam_id) ?? []) {
      const d = daysBetween(m.service_date, b.birth_date)
      if (d < GESTATION_WINDOW.min || d > GESTATION_WINDOW.max) continue
      if (b.conception_date && m.service_date === b.conception_date) {
        hit = m
        break
      }
      if (!hit || m.service_date > hit.service_date) hit = m
    }
    const breed = hit ? clean(hit.sire_breed) : null
    if (!hit || !breed || isRange(hit)) continue
    const entry = days.get(breedKey(breed)) ?? { breed, values: [] }
    entry.values.push(daysBetween(hit.service_date, b.birth_date))
    days.set(breedKey(breed), entry)
  }
  return new Map([...days].map(([key, e]) => [key, { breed: e.breed, mean: e.values.reduce((s, v) => s + v, 0) / e.values.length, n: e.values.length }]))
}

export interface GestationShift {
  /** Vaterrasse der Belegung, wie gespeichert */
  breed: string
  /** gerundetes Mittel − feste Tragzeit (negativ = kürzer) */
  days: number
  /** gerundetes Mittel der Tragzeit dieser Vaterrasse */
  mean: number
  n: number
}

/** Hinweis nur mit mindestens 3 Abkalbungen dieser Vaterrasse UND gerundetem Mittel mindestens 3 Tage neben `base`. */
export function gestationShift(sireBreed: string | null | undefined, stats: GestationStats | null | undefined, base: number): GestationShift | null {
  const breed = clean(sireBreed)
  const s = breed && stats ? stats.get(breedKey(breed)) : null
  if (!breed || !s || s.n < SHIFT_MIN_CASES) return null
  const mean = Math.round(s.mean)
  return Math.abs(mean - base) >= SHIFT_MIN_DAYS ? { breed, days: mean - base, mean, n: s.n } : null
}

/** Hinweis zur laufenden Belegung; bei einer Belegung über einen Zeitraum keiner (Decktag unbekannt). */
export function serviceShift(
  service: { service_date: string; service_to?: string | null; sire_breed?: string | null } | null | undefined,
  stats: GestationStats | null | undefined,
  base: number,
): GestationShift | null {
  return service && !isRange(service) ? gestationShift(service.sire_breed, stats, base) : null
}

/** Termin nach der Tragzeit der Vaterrasse; `expected` = Belegung + feste Tragzeit */
export const likelyBirth = (expected: string, shift: GestationShift): string => addDays(expected, shift.days)

/** «+7 T.» / «−5 T.» (Karte, wo es eng ist) */
export const shiftShort = (shift: GestationShift): string => `${shift.days > 0 ? '+' : '−'}${Math.abs(shift.days)} T.`

/** «Vaterrasse 60: bisher Ø 290 Tage Tragzeit (4 Abkalbungen) – eher um den 14.01.2027»; `fmt` schreibt das Datum */
export function shiftText(shift: GestationShift, expected: string, fmt: (iso: string) => string): string {
  return `Vaterrasse ${shift.breed}: bisher Ø ${shift.mean} Tage Tragzeit (${shift.n} Abkalbungen) – eher um den ${fmt(likelyBirth(expected, shift))}`
}

/** Rasse je Tier aus dem Stammbaum (Schlüssel = animal_key): von Hand erfasste Belegungen tragen keine Vaterrasse,
 * der Vater steht aber meist mit Rasse im Stammbaum (aus dem Herdebuch-Import). */
export async function loadPedigreeBreeds(pg: PGlite): Promise<Map<string, string>> {
  const r = await pg.query<{ animal_key: string; breed_code: string }>("select animal_key, breed_code from pedigree where deleted_at is null and breed_code is not null and breed_code <> ''")
  return new Map(r.rows.map((p) => [p.animal_key, p.breed_code]))
}

/** Vaterrasse einer Belegung: wie gespeichert, sonst jene des Vaters im Stammbaum */
export function sireBreedOf(m: { sire_breed?: unknown; sire_key?: unknown }, pedigreeBreeds: Map<string, string>): string | null {
  return clean(m.sire_breed as string | null) ?? (m.sire_key ? clean(pedigreeBreeds.get(String(m.sire_key))) : null)
}

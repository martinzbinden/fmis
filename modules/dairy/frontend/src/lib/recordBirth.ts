import type { PGlite } from '@electric-sql/pglite'
import { upsertRow } from '../db/write'
import { animalKey, earTagProblem } from '@fmis/core/earTag'
import type { Animal } from '../types'

export type OffspringFate = 'lebend' | 'totgeboren' | 'verendet'

/** Farbliste der TVD für Schafe (Agate-Portal, Geburtsmeldung), in der Reihenfolge des Portals; Wert = Beschriftung. */
export const SHEEP_COLORS = ['andere', 'braun', 'braunweiss', 'elb', 'farbig', 'gämsfarbig', 'gescheckt', 'grau', 'schwarz', 'schwarzweiss', 'weiss'] as const
export type SheepColor = (typeof SHEEP_COLORS)[number]
/** «Farbe ist weiss, wenn nicht anders notiert»: Vorgabe bei neuen Lämmern und für Zeilen ohne Farbe. */
export const DEFAULT_SHEEP_COLOR: SheepColor = 'weiss'
/** Hinweis zum Messen der Schwanzlänge. Das Portal gibt keine Methode vor; so misst die Giessener Studie an
 * Merinolandschaf-Lämmern (Hümmelchen et al., Tierärztl Prax 2023): Lamm stehend, Schwanz auf eine Messlatte gelegt. */
export const TAIL_HINT = 'am 1. oder 2. Lebenstag am stehenden Lamm, vom After bis zur Schwanzspitze'

export interface OffspringInput {
  ear_tag: string
  sex: 'w' | 'm' | null
  fate: OffspringFate
  birth_weight_kg: number | null
  /** nur Schafe: Farbe nach TVD-Liste (SHEEP_COLORS); null = nicht erfasst */
  color?: SheepColor | null
  /** nur Schafe: Schwanzlänge in cm (eine Nachkommastelle), freiwillig */
  tail_length_cm?: number | null
  /** lebend, Ohrmarke wird später nachgetragen (Pendenz, pages/EarTagPending.tsx) */
  tag_later?: boolean
}

export interface BirthInput {
  dam: Animal
  birth_date: string
  sire: { key: string | null; ear_tag: string; name: string }
  ease: number | null
  conception_date: string | null
  parity: number | null
  notes: string | null
  offspring: OffspringInput[]
}

/** Ohrmarke so ablegen, wie sie auch beim Abgleich verglichen wird: ohne
 * Leerzeichen/Punkte, gross, mit Ländercode. Eine spätere Langform aus dem
 * Herdebuch-Export ersetzt sie über den gemeinsamen Schlüssel (lib/animalId.ts). */
export function compactEarTag(s: string): string {
  return animalKey(s) ?? s.replace(/[\s.]/g, '').toUpperCase()
}

/** Prüft die Nachkommen gegen den Bestand, bevor geschrieben wird. */
export function validateBirth(input: BirthInput, existing: Animal[]): string | null {
  if (input.offspring.length === 0) return 'Mindestens ein Nachkomme.'
  const keys = new Set<string>()
  for (const [i, o] of input.offspring.entries()) {
    const key = animalKey(o.ear_tag)
    const problem = offspringProblem(o, existing, `Nachkomme ${i + 1}`)
    if (problem) return problem
    if (!key) continue
    if (keys.has(key)) return `Ohrmarke ${o.ear_tag} doppelt erfasst.`
    keys.add(key)
  }
  return null
}

/** Ein Nachkomme für sich: Ohrmarke (oder «später»), Geschlecht, gültige und noch freie Ohrmarke. */
export function offspringProblem(o: OffspringInput, existing: Animal[], label: string): string | null {
  const key = animalKey(o.ear_tag)
  if (o.fate === 'lebend' && !key && !o.tag_later) return `${label}: Ohrmarke fehlt – eintragen oder «später» wählen.`
  // ohne Geschlecht später für Selektion und Ausmerzliste unbrauchbar
  if (o.fate === 'lebend' && !o.sex) return `${label}: Geschlecht ♀/♂ wählen.`
  if (o.tail_length_cm != null && !(o.tail_length_cm > 0 && o.tail_length_cm < 100)) return `${label}: Schwanzlänge in cm prüfen.`
  if (!o.ear_tag.trim()) return null
  const problem = earTagProblem(o.ear_tag)
  if (problem || !key) return `${label}: ${problem ?? 'Ohrmarke ungültig.'}`
  const clash = existing.find((a) => !a.deleted_at && animalKey(a.ear_tag) === key)
  if (clash) return `Ohrmarke ${o.ear_tag} gibt es schon (${clash.lauf_nr ?? clash.name ?? clash.ear_tag}).`
  return null
}

/** Schreibt Geburt, Nachkommen, neue Tiere (lebende Nachkommen) und deren
 * Stammbaum-Einträge. Die import_keys entsprechen denen des Herdebuch-
 * Imports (lib/importAdis.ts) — ein späterer Export derselben Geburt
 * ergänzt diese Zeilen, statt sie zu verdoppeln. */
export async function recordBirth(pg: PGlite, input: BirthInput): Promise<{ birthId: string; newAnimalIds: string[] }> {
  const damKey = animalKey(input.dam.ear_tag) ?? input.dam.ear_tag
  const birthKey = `${damKey}|${input.birth_date}`
  const birthId = crypto.randomUUID()
  const sireKey = input.sire.key ?? animalKey(input.sire.ear_tag)
  await upsertRow(pg, 'births', {
    id: birthId,
    dam_id: input.dam.id,
    birth_date: input.birth_date,
    parity: input.parity,
    sire_key: sireKey,
    sire_ear_tag: input.sire.ear_tag.trim() || null,
    sire_name: input.sire.name.trim() || null,
    sire_chosen: sireKey ? true : null,
    ease: input.ease,
    conception_date: input.conception_date,
    source: 'manual',
    import_key: birthKey,
    notes: input.notes,
  })

  const ensurePedigree = await pedigreeEnsurer(pg)
  await ensurePedigree(damKey, {
    ear_tag: input.dam.ear_tag,
    name: input.dam.name,
    breed_code: input.dam.breed_code,
    birth_date: input.dam.birth_date,
    sex: 'w',
  })
  if (sireKey) {
    await ensurePedigree(sireKey, { ear_tag: input.sire.ear_tag.trim() || sireKey, name: input.sire.name.trim() || null, sex: 'm' })
  }

  const newAnimalIds: string[] = []
  for (const [i, o] of input.offspring.entries()) {
    const earTag = o.ear_tag.trim() ? compactEarTag(o.ear_tag) : null
    const key = animalKey(earTag)
    await upsertRow(pg, 'birth_offspring', {
      id: crypto.randomUUID(),
      birth_id: birthId,
      ear_tag: earTag,
      animal_key: key,
      sex: o.sex,
      stillborn: o.fate === 'totgeboren',
      died_24h: o.fate === 'verendet',
      birth_weight_kg: o.birth_weight_kg,
      color: o.color ?? null,
      tail_length_cm: tailCm(o.tail_length_cm),
      import_key: `${birthKey}|${key ?? `#${i}`}`,
      died_on: null,
    })
    if (o.fate !== 'lebend' || !earTag || !key) continue
    newAnimalIds.push(await addOffspringAnimal(pg, ensurePedigree, { earTag, key, sex: o.sex, birth_date: input.birth_date, dam: input.dam, sireKey }))
  }
  return { birthId, newAnimalIds }
}

/** Schwanzlänge auf eine Nachkommastelle (wie die Spalte numeric(4,1)); leer bleibt null. */
export function tailCm(v: number | null | undefined): number | null {
  return v != null && Number.isFinite(v) && v > 0 ? Math.round(v * 10) / 10 : null
}

type EnsurePedigree = (key: string, row: Record<string, unknown>) => Promise<void>

/** Legt Stammbaum-Einträge nur an, wenn es den Schlüssel noch nicht gibt. */
export async function pedigreeEnsurer(pg: PGlite): Promise<EnsurePedigree> {
  const { rows } = await pg.query<{ id: string; animal_key: string; deleted_at: unknown }>('select id, animal_key, deleted_at from pedigree')
  const known = new Set(rows.filter((r) => r.deleted_at == null).map((r) => r.animal_key))
  // gelöscht (z.B. «Rückgängig»): denselben Eintrag wiederverwenden — animal_key ist eindeutig
  const gone = new Map(rows.filter((r) => r.deleted_at != null).map((r) => [r.animal_key, r.id]))
  return async (key, row) => {
    if (known.has(key)) return
    known.add(key)
    await upsertRow(pg, 'pedigree', {
      id: gone.get(key) ?? crypto.randomUUID(),
      deleted_at: null,
      animal_key: key,
      sire_key: null,
      dam_key: null,
      breed_code: null,
      name: null,
      birth_date: null,
      sex: null,
      source: 'manual',
      ...row,
    })
  }
}

/** Lebender Nachkomme mit Ohrmarke → Tier im Bestand und im Stammbaum. */
export async function addOffspringAnimal(
  pg: PGlite,
  ensurePedigree: EnsurePedigree,
  o: { earTag: string; key: string; sex: 'w' | 'm' | null; birth_date: string; dam: Pick<Animal, 'ear_tag' | 'breed_code'>; sireKey: string | null },
): Promise<string> {
  // Ohrmarken sind eindeutig, auch über gelöschte Tiere hinweg: wurde dasselbe
  // Lamm schon einmal erfasst und wieder gelöscht (z.B. «Rückgängig»), wird
  // dieses Tier wiederverwendet statt an der Eindeutigkeit zu scheitern.
  const { rows: gone } = await pg.query<{ id: string }>('select id from animals where ear_tag = $1 and deleted_at is not null', [o.earTag])
  const animalId = gone[0]?.id ?? crypto.randomUUID()
  await upsertRow(pg, 'animals', {
    id: animalId,
    deleted_at: null,
    ear_tag: o.earTag,
    name: null,
    breed_code: o.dam.breed_code,
    birth_date: o.birth_date,
    sex: o.sex,
    status: 'aktiv',
    entry_date: o.birth_date,
    exit_date: null,
    notes: null,
    lauf_nr: null,
  })
  await ensurePedigree(o.key, {
    ear_tag: o.earTag,
    sire_key: o.sireKey,
    dam_key: animalKey(o.dam.ear_tag) ?? o.dam.ear_tag,
    breed_code: o.dam.breed_code,
    birth_date: o.birth_date,
    sex: o.sex,
  })
  return animalId
}

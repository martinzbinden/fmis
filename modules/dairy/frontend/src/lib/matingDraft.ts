/** Entwurf der Maske «Belegung» (core/useDraft, docs/entwuerfe.md). Gesichert werden nur Eingabewerte: Tierauswahl,
 * Vater, Art, von, bis, Bemerkung und Farbe des Deckgurts. Reine Logik. */
import type { SireValue } from '../components/SireSelect'
import type { MarkerColor } from './markerColor'

export const MATING_DRAFT_VERSION = 1

export interface MatingDraft {
  ids: string[]
  sire: SireValue
  kind: 'natursprung' | 'kb'
  from: string
  to: string
  notes: string
  color: MarkerColor | null
}

/** Was ohne Eingabe in der Maske steht: Vorbelegung aus der Adresse, zuletzt eingesetzter bzw. nach dem Speichern
 * behaltener Vater, «bis» und die Farbe, die ohne Eingabe zum Vater des Entwurfs gilt. */
export interface MatingDraftBase {
  preset: readonly string[]
  sire: SireValue | null
  to: string
  color: MarkerColor | null
}

/** nur die JSON-tauglichen Teile des Vaters */
export const draftSire = (s: SireValue): SireValue => ({ key: s.key ?? null, ear_tag: s.ear_tag ?? '', name: s.name ?? '' })

const sireBlank = (s: SireValue): boolean => !s.key && !s.ear_tag.trim() && !s.name.trim()

export const sameSire = (a: SireValue, b: SireValue): boolean =>
  (a.key ?? null) === (b.key ?? null) && a.ear_tag.trim() === b.ear_tag.trim() && a.name.trim() === b.name.trim()

/**
 * Nichts eingegeben, was sich zu sichern lohnt. Als Eingabe zählen: Tiere ausser der Vorbelegung, ein anderer Vater,
 * eine Bemerkung, ein anderes «bis» und (nur bei Natursprung, nur dann wird sie gespeichert) eine andere Farbe.
 * Art und «von» allein zählen nicht. So wird aus einem Aufruf von der Tierseite (`?tier=X`) ohne Eingabe kein Entwurf.
 */
export function matingDraftEmpty(d: MatingDraft, base: MatingDraftBase): boolean {
  const sireUntouched = base.sire ? sameSire(d.sire, base.sire) : sireBlank(d.sire)
  return (
    d.ids.every((id) => base.preset.includes(id)) &&
    !d.notes.trim() &&
    d.to === base.to &&
    sireUntouched &&
    (d.kind !== 'natursprung' || d.color === base.color)
  )
}

/** Mit Vorbelegung `?tier=X` (oder `?tier=X,Y`) nur einen Entwurf laden, der alle davon enthält; sonst bleibt er liegen und
 * wird angeboten. */
export const matingDraftAccepts = (d: MatingDraft, preset: readonly string[]): boolean => preset.every((id) => d.ids.includes(id))

/** `?tier=a,b` aus der Adresse: Tiere der Vorbelegung, ohne doppelte */
export const presetIds = (tier: string | null): string[] => [...new Set((tier ?? '').split(',').map((x) => x.trim()).filter(Boolean))]

/** Ids weglassen, die es (als aktives weibliches Tier) nicht mehr gibt; Reihenfolge bleibt */
export const keepKnownIds = (ids: string[], known: { has: (id: string) => boolean }): string[] => ids.filter((id) => known.has(id))

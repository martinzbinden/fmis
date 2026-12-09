// Entwürfe der Behandlungserfassung (TreatmentForm) und des Journaleintrags (JournalForm), core/useDraft,
// docs/entwuerfe.md. Reine Logik: was als Eingabe zählt, Tierlisten vergleichen, Schlüssel je Aufrufer.
//
// Schlüssel: <moduleKey>:behandlung:<draftKey> bzw. <moduleKey>:journal:<draftKey>. Den Objekt-Teil (draftKey)
// setzt der Aufrufer: korrektur-<Eintrag>, fall-<Fall>, tier-<Tier> oder «neu» (Seite Beobachtung/Behandlung mit
// freier Tierauswahl). Ohne draftKey gibt es keinen Entwurf.

import { draftScope } from '@fmis/core/drafts'
import type { UnmarkedYoung } from './treatmentData'
import type { JournalCategory, TemplateItem } from '../types'

const PROV_PREFIX = 'o:' // wie lib/provisional.ts (dort mit DB-Abhängigkeiten, darum hier nicht importiert)

/** Version hochzählen, wenn sich TreatmentDraft ändert: alte Entwürfe werden dann verworfen. */
export const TREATMENT_DRAFT_VERSION = 1
/** Version hochzählen, wenn sich JournalDraft ändert. */
export const JOURNAL_DRAFT_VERSION = 1

export interface TreatmentDraft {
  date: string
  time: string
  diagnosis: string
  diagnosisCode: string | null
  bodySystem: string
  items: TemplateItem[]
  by: string
  supplier: string
  factor: number
  notes: string
  templateId: string | null
  favorite: { on: boolean; title: string }
  followup: { on: boolean; date: string; title: string }
  /** gewählte Tiere, sortiert: Tier-Id bzw. «o:<offspring_id>» (Jungtier ohne Ohrmarke) */
  animals: string[]
}

export interface JournalDraft {
  category: JournalCategory
  date: string
  text: string
  diagnosis: string
  diagnosisCode: string | null
  animals: string[]
}

/** Gewählte Tiere als sortierte Liste im Format des Tier-Wählers (JournalEntry): Tier-Id, Jungtier ohne Ohrmarke
 * als «o:<offspring_id>» (lib/provisional.ts). */
export function draftAnimalIds(animalIds: string[], unmarked: Pick<UnmarkedYoung, 'offspringId'>[] = []): string[] {
  return [...animalIds, ...unmarked.map((u) => `${PROV_PREFIX}${u.offspringId}`)].sort()
}

export function sameAnimals(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  const x = [...a].sort()
  const y = [...b].sort()
  return x.every((id, i) => id === y[i])
}

/**
 * Schlüssel des Entwurfs oder null (kein Entwurf): ohne draftKey nie; ohne gewähltes Tier nur bei freier Tierauswahl
 * (JournalEntry), damit dort ein Entwurf auch ohne Vorbelegung geöffnet wird.
 */
export function formDraftScope(moduleKey: string, form: 'behandlung' | 'journal', draftKey: string | undefined, animals: string[], freeSelection: boolean): string | null {
  if (!draftKey || !moduleKey) return null
  if (animals.length === 0 && !freeSelection) return null
  return draftScope(moduleKey, form, draftKey)
}

/**
 * Passt ein gespeicherter Entwurf zur aktuellen Tierauswahl? Bei freier Auswahl ohne gewähltes Tier passt jeder (die
 * Tiere kommen aus dem Entwurf); sonst nur dieselben Tiere. Andernfalls bleibt er liegen und wird angeboten.
 */
export function acceptDraftAnimals(draft: string[], current: string[], freeSelection: boolean): boolean {
  if (freeSelection && current.length === 0) return true
  return sameAnimals(draft, current)
}

const itemsJson = (items: TemplateItem[]) => JSON.stringify(items.map((i) => ({ ...i, hint: i.hint ?? null })))

/**
 * Nichts eingegeben, was sich als Entwurf lohnt? Neu (ohne `base`): Indikation/Befund, ein Präparat, Organ, Bemerkung,
 * Folgebehandlung an oder Favorit an zählen; Datum, Uhrzeit, «Behandelt durch», Abgabestelle und Faktor sind
 * Vorbelegungen. Korrektur (`base` = Werte des korrigierten Eintrags): leer, solange alles wie dort ist.
 */
export function treatmentDraftEmpty(d: TreatmentDraft, base?: TreatmentDraft | null): boolean {
  if (base) {
    return (
      d.date === base.date &&
      d.time === base.time &&
      d.diagnosis.trim() === base.diagnosis.trim() &&
      d.diagnosisCode === base.diagnosisCode &&
      d.bodySystem.trim() === base.bodySystem.trim() &&
      itemsJson(d.items) === itemsJson(base.items) &&
      d.by.trim() === base.by.trim() &&
      d.supplier.trim() === base.supplier.trim() &&
      d.factor === base.factor &&
      d.notes.trim() === base.notes.trim() &&
      !d.favorite.on &&
      !d.followup.on
    )
  }
  return !d.diagnosis.trim() && !d.diagnosisCode && !d.bodySystem.trim() && !d.notes.trim() && !d.followup.on && !d.favorite.on && !d.items.some((i) => i.medication.trim())
}

/**
 * Journal: neu leer, solange die Bemerkung die Vorgabe ist (z.B. «Schoppen») und kein Befund/Code gesetzt ist.
 * Korrektur (`base`): leer, solange alles wie im korrigierten Eintrag ist.
 */
export function journalDraftEmpty(d: JournalDraft, defaultText: string, base?: JournalDraft | null): boolean {
  if (base)
    return d.category === base.category && d.date === base.date && d.text.trim() === base.text.trim() && d.diagnosis.trim() === base.diagnosis.trim() && d.diagnosisCode === base.diagnosisCode
  return d.text.trim() === defaultText.trim() && !d.diagnosis.trim() && !d.diagnosisCode
}

/** Text der Leiste für einen liegengelassenen Entwurf: «Entwurf für Aue 12», «Entwurf für 3 Tiere». */
export function parkedDraftText(what: string, animals: string[], labelOf?: (id: string) => string | undefined): string {
  if (animals.length === 0) return `${what} ohne Tier`
  if (animals.length === 1) return `${what} für ${labelOf?.(animals[0]) ?? 'ein anderes Tier'}`
  return `${what} für ${animals.length} Tiere`
}

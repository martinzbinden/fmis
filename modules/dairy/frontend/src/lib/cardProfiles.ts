// Kartenfelder «Nach Tier» im Dashboard (pages/Board.tsx): jedes Tier bekommt nach seinem Zustand ein Profil
// (laktierend, Lamm/Kalb, Rind, galt, Bock/Stier; «Rind» nur beim Rindvieh) und die Felder dieses Profils. In Gruppen stehen oft Auen und Lämmer
// gemischt, deshalb entscheidet das Tier, nicht die Spalte. Gespeichert je Gerät (localStorage), auch in gespeicherten
// Ansichten (lib/boardViews.ts VIEW_KEYS): der Modus und je Profil nur die Abweichungen von der Vorgabe.

import { CARD_FIELDS, DEFAULT_CARD_FIELDS, type CardFieldKey } from './cardFields'
import type { BoardCard } from './board'

export type CardProfile = 'laktierend' | 'lamm' | 'rind' | 'galt' | 'bock'
export const CARD_PROFILES: CardProfile[] = ['laktierend', 'lamm', 'rind', 'galt', 'bock']

/** 'kurz' = kleine Tier-Info (components/animalInfo/CardSummary.tsx, Vorgabe), 'tier' = Felder je Profil, 'eigene' = eine
 * Auswahl für alle Karten. Export und geladene Daten richten sich auch bei 'kurz' nach den Feldern der Profile. */
export type CardMode = 'kurz' | 'tier' | 'eigene'
export const CARD_MODES: CardMode[] = ['kurz', 'tier', 'eigene']

type FieldSpecies = 'sheep' | 'cattle'

/** Profile dieser Tierart: «rind» gibt es nur beim Rindvieh. */
export const cardProfiles = (species: FieldSpecies): CardProfile[] => CARD_PROFILES.filter((p) => p !== 'rind' || species === 'cattle')

/** Reiter im Menü «Karte» */
export function profileLabel(p: CardProfile, species: FieldSpecies): string {
  const sheep = species === 'sheep'
  return { laktierend: 'Laktierende', lamm: sheep ? 'Lämmer' : 'Kälber/Jungvieh', rind: 'Rinder', galt: 'Galt', bock: sheep ? 'Böcke' : 'Stiere' }[p]
}

/** Vorgaben je Profil, Wichtigstes zuerst (angezeigt wird in der festen Reihenfolge der Karte). */
export const PROFILE_DEFAULTS: Record<CardProfile, CardFieldKey[]> = {
  laktierend: ['weighings', 'contents', 'milkCurve', 'lambing', 'milk', 'scc', 'spark'],
  lamm: ['growth', 'weight', 'choice', 'lambValue'],
  rind: ['weight', 'service', 'due', 'meat'],
  galt: ['due', 'service', 'milk', 'scc', 'spark', 'litter'],
  bock: ['zw', 'meat', 'weight'],
}

const forSpecies = (keys: readonly CardFieldKey[], species: FieldSpecies) => keys.filter((k) => CARD_FIELDS.some((f) => f.key === k && (!f.species || f.species === species)))

export const profileDefaults = (p: CardProfile, species: FieldSpecies): CardFieldKey[] => forSpecies(PROFILE_DEFAULTS[p], species)

/** Profil eines Tiers:
 * - lamm: keine Geburt (auch keine Laktation aus der Milchprüfung) und jünger als 12 Monate, beide Geschlechter
 * - bock: männlich oder kastriert ab 12 Monaten (oder Alter unbekannt)
 * - laktierend: weiblich mit Geburt bzw. Laktationsbeginn, nicht trocken
 * - rind (nur Rindvieh): weiblich, ab 12 Monaten, weder Geburt noch Laktation
 * - galt: alle übrigen (trocken, beim Schaf ab 12 Monaten ohne Geburt, fehlende Angaben) */
export function cardProfile(c: Pick<BoardCard, 'sex' | 'ageMonths' | 'lastBirth' | 'lactationStart' | 'dry'> & Partial<Pick<BoardCard, 'parity' | 'lactationNumber'>>, species: FieldSpecies): CardProfile {
  const born = !!c.lastBirth || !!c.lactationStart
  if (!born && c.ageMonths != null && c.ageMonths < 12) return 'lamm'
  if (c.sex === 'm' || c.sex === 'k') return 'bock'
  if (born && !c.dry) return 'laktierend'
  // nur mit Abkalbezahl oder Laktationsnummer aus dem Herdebuch: eine Kuh, kein Rind
  if (species === 'cattle' && !born && c.sex === 'w' && c.ageMonths != null && !c.parity && !c.lactationNumber) return 'rind'
  return 'galt'
}

// ---------- Speicherung ----------

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const browser = (): Store | null => {
  try {
    return localStorage
  } catch {
    return null
  }
}

const modeKey = (moduleKey: string) => `${moduleKey}_board_card_mode`
const profilesKey = (moduleKey: string) => `${moduleKey}_board_card_profiles`
const fieldsKey = (moduleKey: string) => `${moduleKey}_board_card_fields`
/** nur dieses Gerät, nicht in Ansichten: der Hinweis auf den neuen Kartenmodus ist erledigt */
const hintKey = (moduleKey: string) => `${moduleKey}_board_card_hint`

const read = (store: Store | null, key: string): string | null => {
  try {
    return store?.getItem(key) ?? null
  } catch {
    return null
  }
}
const write = (store: Store | null, key: string, value: string | null) => {
  try {
    if (value == null) store?.removeItem(key)
    else store?.setItem(key, value)
  } catch {
    // nur bis zum Neuladen
  }
}

/** Geltender Modus. Ein gespeicherter gilt; ohne (oder unbekannt): wer eine eigene Auswahl hat, behält sie, wer Profile
 * angepasst hat, behält «Nach Tier», sonst die Kurzfassung. Gilt genauso für ältere gespeicherte Ansichten. */
export function resolveCardMode(saved: { mode: string | null; hasFields: boolean; hasOverrides: boolean }): CardMode {
  const mode = CARD_MODES.find((m) => m === saved.mode)
  return mode ?? (saved.hasFields ? 'eigene' : saved.hasOverrides ? 'tier' : 'kurz')
}

/** Eigene Auswahl gespeichert? Die unveränderte alte Vorgabe (Milch, Zellzahl, Laktationen) zählt nicht als Wahl. */
export function hasOwnFields(raw: string | null): boolean {
  if (raw == null) return false
  try {
    const list: unknown = JSON.parse(raw)
    return !Array.isArray(list) || list.length !== DEFAULT_CARD_FIELDS.length || !DEFAULT_CARD_FIELDS.every((f) => list.includes(f))
  } catch {
    return false
  }
}

export function loadCardMode(moduleKey: string, store: Store | null = browser()): CardMode {
  return resolveCardMode({
    mode: read(store, modeKey(moduleKey)),
    hasFields: hasOwnFields(read(store, fieldsKey(moduleKey))),
    hasOverrides: Object.keys(loadProfileOverrides(moduleKey, store)).length > 0,
  })
}

export function saveCardMode(moduleKey: string, mode: CardMode, store: Store | null = browser()): void {
  write(store, modeKey(moduleKey), mode)
}

/** Einmaliger Vorschlag über den Karten: kein Modus gewählt, aber eine eigene Auswahl gespeichert, Hinweis offen. */
export function needsModeHint(moduleKey: string, store: Store | null = browser()): boolean {
  return read(store, modeKey(moduleKey)) == null && hasOwnFields(read(store, fieldsKey(moduleKey))) && read(store, hintKey(moduleKey)) !== '1'
}

/** Vorschlag beantwortet: Modus merken, Hinweis nicht mehr zeigen (auch nach dem Laden einer älteren Ansicht). */
export function answerModeHint(moduleKey: string, mode: CardMode, store: Store | null = browser()): void {
  saveCardMode(moduleKey, mode, store)
  write(store, hintKey(moduleKey), '1')
}

/** Abweichungen von der Vorgabe je Profil: dazu (`plus`) und weg (`minus`) */
export type ProfileOverrides = Partial<Record<CardProfile, { plus: CardFieldKey[]; minus: CardFieldKey[] }>>

const isField = (k: unknown): k is CardFieldKey => CARD_FIELDS.some((f) => f.key === k)

/** Robust lesen: Unbekanntes (Profile, Felder, Formen) fällt weg. */
export function parseOverrides(raw: string | null): ProfileOverrides {
  const out: ProfileOverrides = {}
  try {
    const d = JSON.parse(raw ?? 'null') as unknown
    if (!d || typeof d !== 'object' || Array.isArray(d)) return out
    for (const p of CARD_PROFILES) {
      const v = (d as Record<string, unknown>)[p]
      if (!v || typeof v !== 'object') continue
      const list = (x: unknown) => [...new Set(Array.isArray(x) ? x.filter(isField) : [])]
      const plus = list((v as Record<string, unknown>).plus)
      const minus = list((v as Record<string, unknown>).minus).filter((k) => !plus.includes(k))
      if (plus.length || minus.length) out[p] = { plus, minus }
    }
  } catch {
    // kaputt: Vorgaben
  }
  return out
}

/** Felder eines Profils: Vorgabe ohne `minus`, mit `plus` (nur Felder dieser Tierart). */
export function profileFields(p: CardProfile, species: FieldSpecies, ov: ProfileOverrides): CardFieldKey[] {
  const o = ov[p]
  const base = profileDefaults(p, species).filter((k) => !o?.minus.includes(k))
  return forSpecies([...base, ...(o?.plus ?? []).filter((k) => !base.includes(k))], species)
}

/** Neue Auswahl eines Profils als Abweichung speichern; gleich wie die Vorgabe = Eintrag weg. */
export function setProfileFields(ov: ProfileOverrides, p: CardProfile, species: FieldSpecies, fields: readonly CardFieldKey[]): ProfileOverrides {
  const def = profileDefaults(p, species)
  const chosen = forSpecies(fields, species)
  const plus = chosen.filter((k) => !def.includes(k))
  const minus = def.filter((k) => !chosen.includes(k))
  const next = { ...ov }
  if (plus.length || minus.length) next[p] = { plus, minus }
  else delete next[p]
  return next
}

export function loadProfileOverrides(moduleKey: string, store: Store | null = browser()): ProfileOverrides {
  return parseOverrides(read(store, profilesKey(moduleKey)))
}

export function saveProfileOverrides(moduleKey: string, ov: ProfileOverrides, store: Store | null = browser()): void {
  write(store, profilesKey(moduleKey), Object.keys(ov).length ? JSON.stringify(ov) : null)
}

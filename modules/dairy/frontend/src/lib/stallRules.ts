// Regeln des Stallkalenders (lib/stallCalendar.ts): ab welchem Alter oder Zeitpunkt welcher Hinweis
// kommt; dazu ab wann besamt werden soll (lib/board.ts serviceTarget): Ansicht «Trächtigkeit» im Kalender und Abfrage
// «zu besamen» im Dashboard. Auf allen Geräten gleich: Grundwert der Tierart und Abweichung je Tiergruppe (Modul tiere, lib/calcSettings.ts); je Tier gelten die
// Werte seiner Gruppe, wo bekannt, sonst der Grundwert (hooks/useCalcSet.ts).

import type { Species } from './fertility'
import { parseDeviceNumbers, type CalcSpec } from './calcSpec'

export interface StallRules {
  /** Lämmer: ab diesem Alter fragen, ob auf Eimer umgestellt wird (Tage) */
  eimerDay: number
  /** Lämmer bei der Mutter: absetzen ab diesem Alter (Tage) */
  absetzenDay: number
  /** Kälber: Milchzusatz bis zu diesem Alter, dann absetzen (Tage) */
  milchzusatzDays: number
  /** Kälber: abtränken ab diesem Alter (Tage), ca. 3,5 Monate */
  abtraenkenDays: number
  /** Tierarzt: Trächtigkeit untersuchen ab so vielen Tagen nach der Belegung */
  kontrolleFromDays: number
  /** Trockenstellen so viele Tage vor der erwarteten Geburt */
  trockenDays: number
  /** Hinweis so viele Tage vor dem Termin schon zeigen */
  lookaheadDays: number
  /** Geburt: ein bei der Erfassung gewählter Vater gilt als belegt (1 = ja, 0 = nein: nur passende Belegungen zählen) */
  vaterGewaehlt: number
  /** Rinder (noch ohne Geburt): Ziel Erstkalbealter (Monate); besamen ab diesem Alter minus Tragzeit; 0 = aus */
  erstkalbenMonate: number
  /** Kühe: besamen ab so vielen Tagen nach der Abkalbung; 0 = aus */
  besamenAbTage: number
}

export const DEFAULT_STALL_RULES: Record<Species, StallRules> = {
  sheep: { eimerDay: 10, absetzenDay: 40, milchzusatzDays: 0, abtraenkenDays: 0, kontrolleFromDays: 35, trockenDays: 56, lookaheadDays: 3, vaterGewaehlt: 1, erstkalbenMonate: 0, besamenAbTage: 0 },
  cattle: { eimerDay: 0, absetzenDay: 0, milchzusatzDays: 30, abtraenkenDays: 106, kontrolleFromDays: 40, trockenDays: 60, lookaheadDays: 3, vaterGewaehlt: 1, erstkalbenMonate: 24, besamenAbTage: 45 },
}

/** Beschriftung und Einheit der Regeln je Tierart (nur die, die für die Tierart gelten). */
export const RULE_FIELDS: Record<Species, { key: keyof StallRules; label: string }[]> = {
  sheep: [
    { key: 'eimerDay', label: 'Auf Eimer umstellen fragen ab Tag' },
    { key: 'absetzenDay', label: 'Absetzen bei der Mutter ab Tag' },
    { key: 'kontrolleFromDays', label: 'Trächtigkeit untersuchen ab Tag nach Belegung' },
    { key: 'trockenDays', label: 'Trockenstellen Tage vor der Ablammung' },
    { key: 'lookaheadDays', label: 'Hinweis Tage vorher zeigen' },
  ],
  cattle: [
    { key: 'milchzusatzDays', label: 'Milchzusatz bis Tag' },
    { key: 'abtraenkenDays', label: 'Abtränken ab Tag (3,5 Monate ≈ 106)' },
    { key: 'kontrolleFromDays', label: 'Trächtigkeit untersuchen ab Tag nach Besamung' },
    { key: 'trockenDays', label: 'Trockenstellen Tage vor der Abkalbung' },
    { key: 'lookaheadDays', label: 'Hinweis Tage vorher zeigen' },
    // Kalender «Trächtigkeit» und Dashboard «zu besamen»; für Schafe vorerst nicht angeboten
    { key: 'erstkalbenMonate', label: 'Ziel Erstkalbealter der Rinder (Monate)' },
    { key: 'besamenAbTage', label: 'Kühe besamen ab Tag nach der Abkalbung' },
  ],
}

/** Gespeicherte Werte: ganze Zahlen ab 0. */
const acceptRule = (_key: string, v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0

/** Entwurf: gerundet, unbrauchbare Felder aus `fallback`. */
export function normalizeRules(draft: StallRules, fallback: StallRules): StallRules {
  const out = { ...draft }
  for (const k of Object.keys(fallback) as (keyof StallRules)[]) {
    const v = Number(out[k])
    out[k] = Number.isFinite(v) && v >= 0 ? Math.round(v) : fallback[k]
  }
  return out
}

/** Bis 12.2026 lagen die Werte je Gerät unter diesem Schlüssel; nur noch für die einmalige Übernahme gelesen. */
export const deviceStallKey = (moduleKey: string) => `${moduleKey}_stall_rules`

export function parseDeviceStall(raw: string | null, species: Species): StallRules | null {
  return parseDeviceNumbers(raw, DEFAULT_STALL_RULES[species], (v) => v >= 0, true)
}

export const STALL_RULES_SPEC: CalcSpec<StallRules> = {
  kind: 'stallRules',
  label: 'Stall-Regeln',
  defaults: DEFAULT_STALL_RULES,
  accept: acceptRule,
  normalize: normalizeRules,
  deviceKey: deviceStallKey,
  parseDevice: parseDeviceStall,
}

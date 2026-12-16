// Ampel der Milchwägung (pages/Milchwaegung.tsx): soll dieses Tier gewogen werden? Rein, testbar.
// Die Grenzen sind die Wägeregeln der Tiergruppe (Modul tiere, lib/milkRules.ts), dieselben wie für die Liste des
// Milchwägers (lib/milkRecorderList.ts). Darum gilt: rot = Liste «nein», grün = Liste «ja» (bis die Laktationstage
// des Standardabschlusses geprüft sind; das weiss nur die Liste).
//   rot   = nicht wägen: von Hand so gesetzt, galt, oder noch saugende Lämmer vor dem Tag `fromDayNursing`
//   grün  = wägen: Laktationstag zwischen `fromDayNursing` und `lightTo` (beide eingeschlossen), ohne saugendes Lamm
//           ausserdem nicht vor `fromDay`
//   gelb  = evtl. wägen: alle anderen (zu früh ohne saugende Lämmer, später als `lightTo`, keine Ablammung bekannt)
// Die Ampel rät nur, eine Milchmenge lässt sich immer eintragen. Kühe: nur rot (galt, von Hand), sonst keine Farbe.

import type { MilkRules } from '@fmis/tiere/lib/milkRules'

export type Light = 'gruen' | 'gelb' | 'rot'

export interface MilkLight {
  light: Light
  /** Grund in einem Satzteil, z.B. «Tag 85» oder «galt» */
  reason: string
  /** von Hand auf «nicht wägen» gesetzt */
  manual: boolean
}

export interface LightInput {
  noWeigh: boolean
  dry: boolean
  /** Tage seit der letzten Ablammung am Tag der Wägung */
  day: number | null
  /** so viele Lämmer saugen noch */
  nursing: number
}

export type LightRules = Pick<MilkRules, 'fromDay' | 'fromDayNursing' | 'lightTo'>

/** `rules` null = keine Regeln nach Laktationstag (Kühe) */
export function milkLight(x: LightInput, rules: LightRules | null): MilkLight | null {
  if (x.noWeigh) return { light: 'rot', reason: 'von Hand gesetzt', manual: true }
  if (x.dry) return { light: 'rot', reason: 'galt', manual: false }
  if (!rules) return null
  if (x.day == null || x.day < 0) return { light: 'gelb', reason: 'keine Ablammung bekannt', manual: false }
  const lambs = x.nursing > 0 ? `, ${x.nursing} ${x.nursing === 1 ? 'Lamm saugt' : 'Lämmer saugen'}` : ''
  const reason = `Tag ${x.day}${lambs}`
  const from = x.nursing > 0 ? rules.fromDayNursing : Math.max(rules.fromDay, rules.fromDayNursing)
  if (x.day < from) return { light: x.nursing > 0 ? 'rot' : 'gelb', reason: `${reason}, noch vor Tag ${from}`, manual: false }
  if (x.day > rules.lightTo) return { light: 'gelb', reason: `${reason}, nach Tag ${rules.lightTo}`, manual: false }
  return { light: 'gruen', reason, manual: false }
}

export const LIGHT_WORD: Record<Light, string> = { gruen: 'wägen', gelb: 'evtl. wägen', rot: 'nicht wägen' }

export const lightText = (l: MilkLight): string => `${LIGHT_WORD[l.light][0].toUpperCase()}${LIGHT_WORD[l.light].slice(1)}: ${l.reason}`

/** Zählt der Platz als «noch zu wägen»? Rote Tiere ohne Milchmenge fehlen nicht. */
export const skipsWeighing = (kg: number | string | null | undefined, l: MilkLight | null | undefined): boolean => !(kg != null && Number(kg) > 0) && l?.light === 'rot'

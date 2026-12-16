// Ampel der Milchwägung (pages/Milchwaegung.tsx): soll dieses Tier gewogen werden? Rein, testbar.
//   rot   = nicht wägen: von Hand so gesetzt, galt, oder noch saugende Lämmer vor dem Tag `from`
//   grün  = wägen: Laktationstag zwischen `from` und `to` (beide eingeschlossen)
//   gelb  = evtl. wägen: alle anderen (zu früh ohne saugende Lämmer, später als `to`, keine Ablammung bekannt)
// Die Ampel rät nur, eine Milchmenge lässt sich immer eintragen. Kühe: nur rot (galt, von Hand), sonst keine Farbe.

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

/** `rules` null = keine Regeln nach Laktationstag (Kühe) */
export function milkLight(x: LightInput, rules: { from: number; to: number } | null): MilkLight | null {
  if (x.noWeigh) return { light: 'rot', reason: 'von Hand gesetzt', manual: true }
  if (x.dry) return { light: 'rot', reason: 'galt', manual: false }
  if (!rules) return null
  if (x.day == null || x.day < 0) return { light: 'gelb', reason: 'keine Ablammung bekannt', manual: false }
  const lambs = x.nursing > 0 ? `, ${x.nursing} ${x.nursing === 1 ? 'Lamm saugt' : 'Lämmer saugen'}` : ''
  const reason = `Tag ${x.day}${lambs}`
  if (x.day < rules.from) return { light: x.nursing > 0 ? 'rot' : 'gelb', reason: `${reason}, noch vor Tag ${rules.from}`, manual: false }
  if (x.day > rules.to) return { light: 'gelb', reason: `${reason}, nach Tag ${rules.to}`, manual: false }
  return { light: 'gruen', reason, manual: false }
}

export const LIGHT_WORD: Record<Light, string> = { gruen: 'wägen', gelb: 'evtl. wägen', rot: 'nicht wägen' }

export const lightText = (l: MilkLight): string => `${LIGHT_WORD[l.light][0].toUpperCase()}${LIGHT_WORD[l.light].slice(1)}: ${l.reason}`

/** Zählt der Platz als «noch zu wägen»? Rote Tiere ohne Milchmenge fehlen nicht. */
export const skipsWeighing = (kg: number | string | null | undefined, l: MilkLight | null | undefined): boolean => !(kg != null && Number(kg) > 0) && l?.light === 'rot'

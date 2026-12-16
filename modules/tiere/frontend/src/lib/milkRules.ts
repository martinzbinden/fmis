// Wägeregeln der Milchschafe je Tiergruppe (herd_groups.milk_rules, schema/0010). Ein Regelsatz gilt für beide:
// die Liste des Milchwägers (Modul dairy, lib/milkRecorderList.ts) und die Ampel der Milchwägung (dairy lib/milkLight.ts,
// pages/Milchwaegung.tsx). Abgeglichen über alle Geräte; null in der Spalte = Vorgaben. Tiere ohne Gruppe: Vorgaben.
//
// `fromDayNursing` ist zugleich «Ampel grün ab»: Schafe mit saugendem Lamm sind davor rot und stehen auf der Liste mit
// «nein». So gilt: Ampel rot = Liste «nein».

import type { HerdGroup } from '../types'

export interface MilkRules {
  /** ohne saugendes Lamm (abgesetzt, am Eimer, verendet): wägen ab diesem Tag nach dem Ablammen */
  fromDay: number
  /** mit saugendem Lamm: wägen ab diesem Tag nach dem Ablammen; zugleich «Ampel grün ab» */
  fromDayNursing: number
  /** Ampel grün bis zu diesem Laktationstag (danach gelb); nie kleiner als `fromDayNursing` */
  lightTo: number
  /** saugende Lämmer der gewogenen Schafe vorher entfernen und auf der Liste aufführen */
  removeLambs: boolean
  /** SMG Art. 23 b: nicht mehr wägen, wenn die letzte Prüfung so viele Laktationstage abdeckt; 0 = immer wägen */
  standardDays: number
}

export const DEFAULT_MILK_RULES: Readonly<MilkRules> = Object.freeze({ fromDay: 5, fromDayNursing: 40, lightTo: 187, removeLambs: true, standardDays: 200 })

const NUM_KEYS = ['fromDay', 'fromDayNursing', 'lightTo', 'standardDays'] as const

/** Ganze Zahlen ab 0, «grün bis» nicht vor «grün ab». */
export function normalizeMilkRules(r: MilkRules): MilkRules {
  const out = { ...r }
  for (const k of NUM_KEYS) out[k] = Number.isFinite(out[k]) && out[k] >= 0 ? Math.round(out[k]) : DEFAULT_MILK_RULES[k]
  out.removeLambs = !!out.removeLambs
  if (out.lightTo < out.fromDayNursing) out.lightTo = out.fromDayNursing
  return out
}

/** Gespeicherte Regeln (JSON) prüfen; was fehlt oder unbrauchbar ist, kommt aus den Vorgaben. */
export function parseMilkRules(raw: string | null | undefined): MilkRules {
  const out: MilkRules = { ...DEFAULT_MILK_RULES }
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<Record<keyof MilkRules, unknown>> | null
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out
    for (const k of NUM_KEYS) {
      const n = v[k]
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) out[k] = Math.round(n)
    }
    if (typeof v.removeLambs === 'boolean') out.removeLambs = v.removeLambs
  } catch {
    // Vorgaben
  }
  return normalizeMilkRules(out)
}

export const sameMilkRules = (a: MilkRules, b: MilkRules): boolean => NUM_KEYS.every((k) => a[k] === b[k]) && a.removeLambs === b.removeLambs

/** Für die Spalte: null, wenn die Regeln den Vorgaben entsprechen. */
export function serializeMilkRules(r: MilkRules): string | null {
  const n = normalizeMilkRules(r)
  if (sameMilkRules(n, DEFAULT_MILK_RULES)) return null
  return JSON.stringify({ fromDay: n.fromDay, fromDayNursing: n.fromDayNursing, lightTo: n.lightTo, removeLambs: n.removeLambs, standardDays: n.standardDays })
}

/** Regeln einer Gruppe; ohne Gruppe die Vorgaben. */
export const groupMilkRules = (g: Pick<HerdGroup, 'milk_rules'> | null | undefined): MilkRules => parseMilkRules(g?.milk_rules)

/** Kurzfassung in einem Satz, z.B. für Hinweise. */
export function milkRulesText(r: MilkRules): string {
  const end = r.standardDays > 0 ? `, bis ${r.standardDays} Tage geprüft sind` : ''
  return `wägen ab Tag ${r.fromDay}, mit saugendem Lamm ab Tag ${r.fromDayNursing}${end}; Ampel grün bis Tag ${r.lightTo}; Lämmer vorher entfernen: ${r.removeLambs ? 'ja' : 'nein'}`
}

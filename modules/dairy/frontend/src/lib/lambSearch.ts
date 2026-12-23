// Suche der Jungtiere nach Nummer: Die eigene Nummer geht vor. Genau ein Tier mit exakter Laufnummer oder mit
// Ohrmarken-Ende gleich der Eingabe ist der Treffer (Logik wie matchNumber in tiere/lib/herdModel.ts); Treffer nur
// über die Nummer der Mutter folgen darunter.

import { earTagEndsWith, shortEarTag } from '@fmis/core/earTag'
import type { Lamb } from './lambs'

const squash = (s: string) => s.toLowerCase().replace(/[.\s]/g, '')

/** Schreibweisen der Ohrmarke, in denen eine Eingabe vorkommen kann: wie gespeichert (Schafe oft in der Langform mit
 * Prüfziffer, CH113…) und wie auf der Marke (shortEarTag). */
function tagForms(earTag: string): string[] {
  return [squash(earTag), squash(shortEarTag(earTag))]
}

/** Das Tier, das mit der Eingabe gemeint ist: exakte Laufnummer, sonst Ende der Ohrmarke, jeweils nur wenn eindeutig.
 * Null: kein Tier oder mehrdeutig. */
export function ownNumberMatch<T extends Pick<Lamb, 'lauf_nr' | 'earTag'>>(lambs: T[], token: string): T | null {
  const t = token.trim().toLowerCase()
  if (!t) return null
  const exact = lambs.filter((l) => (l.lauf_nr ?? '').toLowerCase() === t)
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) return null
  const digits = squash(t)
  if (!digits) return null
  const suffix = lambs.filter((l) => earTagEndsWith(l.earTag, digits))
  return suffix.length === 1 ? suffix[0] : null
}

/** Zeigt das Tier die Eingabe in seiner eigenen Nummer (Laufnummer oder Ohrmarke)? */
export function matchesOwnNumber(l: Pick<Lamb, 'lauf_nr' | 'earTag'>, token: string): boolean {
  const d = squash(token)
  return d !== '' && [l.lauf_nr ? squash(l.lauf_nr) : null, ...(l.earTag ? tagForms(l.earTag) : [])].some((v) => v && v.includes(d))
}

/** Eindeutigen Treffer nach vorn: das Tier mit der eigenen Nummer zuerst, dann die übrigen in bisheriger Reihenfolge. */
export function ownFirst<T>(rows: T[], hit: T | null): T[] {
  return hit ? [hit, ...rows.filter((r) => r !== hit)] : rows
}

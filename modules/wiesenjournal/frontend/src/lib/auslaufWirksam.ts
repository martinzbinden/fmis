// Wirksamer Auslauf je Tag und Journal-Kategorie (reine Funktionen, getestet in auslaufWirksam.test.ts).
//
// Regel: Ab GRUPPEN_MASSGEBLICH_AB bestimmen die Tiergruppen (Modul Tiere) den Auslauf allein, sobald sie den Tag
// abdecken, d.h. mindestens eine Gruppe mit Tieren dieser Kategorie an dem Tag einen Aufenthalt (Stall oder Weide)
// oder einen Laufhofgang hat. Das Tagesjournal (daily_farm_log.laufhof_<kategorie>) gilt dann nicht mehr und ist
// nicht mehr editierbar; es bleibt die Quelle für die Zeit davor und für Tage ohne Gruppen.
//
// Wert aus den Gruppen: 'X', wenn die Mehrheit der Tiere auf der Weide ist; sonst 'L', wenn die Mehrheit Auslauf hat
// (Weide oder Laufhof, gang oder ständig); sonst '0'. Gruppen ohne Aufenthalt an dem Tag zählen nicht (ihr «kein
// Auslauf» hiesse nur «nicht erfasst») und stehen im Titel.
//
// Vor dem Stichtag geht ein Eintrag im Tagesjournal vor; die Gruppen füllen dort nur Lücken mit Auslauf (X/L), so wie
// früher das ✓/◐ im Raster. Grund: Aufenthalte, die weit zurückreichen (Stall seit Jahresbeginn), sollen die
// Einträge der Tagesmeldung aus der Zeit vor der Umstellung nicht nachträglich überschreiben.

import type { AccessInput, CategoryDay } from '@fmis/tiere/lib/outdoorAccess'
import { ACCESS_LABEL, accessIndex, categoryDay } from '@fmis/tiere/lib/outdoorAccess'
import type { AnimalCategory } from '../types'
import { addDaysIso, laufhofZeichen } from './format'

export type AuslaufZeichen = 'X' | 'L' | '0'
export type AuslaufQuelle = 'gruppen' | 'journal'

/** Ab diesem Tag sind die Tiergruppen die einzige Quelle (Tagesjournal Auslauf auf dem Betrieb bis 31.10.2026). */
export const GRUPPEN_MASSGEBLICH_AB = '2026-11-01'

export const AUSLAUF_TEXT: Record<AuslaufZeichen, string> = { X: 'Weide', L: 'Laufhof', '0': 'kein Auslauf' }

export interface WirksamerAuslauf {
  /** null = nichts erfasst */
  wert: AuslaufZeichen | null
  quelle: AuslaufQuelle
  /** Gruppen bestimmen den Tag allein: Tagesjournal ohne Wirkung, Laufhof-Feld nicht editierbar */
  massgeblich: boolean
  /** Gruppen uneinheitlich (verschiedene Werte oder Gruppen ohne Aufenthalt) */
  teilmenge: boolean
  /** Titel mit den Gruppen (nur bei quelle 'gruppen') */
  titel: string | null
  /** Wert im Tagesjournal, wie gespeichert */
  journal: AuslaufZeichen | null
}

/** Eine massgebliche Gruppe (mit Aufenthalt und Tieren der Kategorie) und ihr eigener Wert an dem Tag. */
export interface GruppeWert {
  /** herd_groups.id */
  id: string
  name: string
  /** herd_groups.color (Schlüssel der Palette des AGFF-Journals), null = automatisch */
  farbe: string | null
  /** Weide → X, Laufhof (Gang oder ständig) → L, sonst 0 */
  wert: AuslaufZeichen
  /** Tiere dieser Kategorie in der Gruppe */
  anzahl: number
}

export interface GruppenAuslauf {
  wert: AuslaufZeichen
  teilmenge: boolean
  titel: string
  /** Aufschlüsselung je massgebliche Gruppe (Reihenfolge wie die Gruppen); Gruppen ohne Aufenthalt fehlen */
  gruppen?: GruppeWert[]
}

const zeichenVon = (kind: CategoryDay['groups'][number]['kind']): AuslaufZeichen => (kind === 'weide' ? 'X' : kind ? 'L' : '0')

/** Wert aus den Gruppen; null, wenn keine Gruppe mit Tieren dieser Kategorie an dem Tag einen Aufenthalt hat. */
export function gruppenAuslauf(c: CategoryDay | undefined): GruppenAuslauf | null {
  if (!c) return null
  const mit = c.groups.filter((g) => g.located && g.animals > 0)
  if (!mit.length) return null
  const ohne = c.groups.filter((g) => !g.located && g.animals > 0)
  let total = 0
  let weide = 0
  let auslauf = 0
  for (const g of mit) {
    total += g.animals
    if (g.kind === 'weide') weide += g.animals
    if (g.kind) auslauf += g.animals
  }
  const wert: AuslaufZeichen = weide * 2 > total ? 'X' : auslauf * 2 > total ? 'L' : '0'
  const teilmenge = ohne.length > 0 || new Set(mit.map((g) => zeichenVon(g.kind))).size > 1
  const zeilen = [
    ...mit.map((g) => `${g.name} (${g.animals}): ${g.kind ? ACCESS_LABEL[g.kind] : 'kein Auslauf'}`),
    ...ohne.map((g) => `${g.name} (${g.animals}): ohne Aufenthalt, nicht gezählt`),
  ]
  // erste Zeile = Kurztext (das AGFF-Journal zeigt sie neben dem Wert): ohne Zeichen, mit den Gruppennamen (höchstens zwei)
  // genannt werden die Gruppen, die den Wert tragen (L: Laufhof oder Weide, beides zählt als Auslauf)
  const traegt = (z: AuslaufZeichen) => (wert === 'L' ? z !== '0' : z === wert)
  const namen = mit.filter((g) => traegt(zeichenVon(g.kind))).map((g) => g.name)
  const wer = namen.length > 2 ? `${namen.slice(0, 2).join(', ')} …` : namen.join(', ')
  const gruppen = mit.map((g): GruppeWert => ({ id: g.id, name: g.name, farbe: g.color ?? null, wert: zeichenVon(g.kind), anzahl: g.animals }))
  return { wert, teilmenge, titel: `${AUSLAUF_TEXT[wert]} laut ${wer}${teilmenge ? ' (Mehrheit)' : ''}\n${zeilen.join('\n')}`, gruppen }
}

/** Wirksamer Wert eines Tages: Gruppen (ab Stichtag allein massgeblich) oder Tagesjournal. */
export function wirksamerAuslauf(datum: string, c: CategoryDay | undefined, journalWert: unknown, ab: string = GRUPPEN_MASSGEBLICH_AB): WirksamerAuslauf {
  const journal = laufhofZeichen(journalWert)
  const g = gruppenAuslauf(c)
  if (g && datum >= ab) {
    const hinweis = journal && journal !== g.wert ? `\nTagesjournal: ${journal} (ohne Wirkung)` : ''
    return { wert: g.wert, quelle: 'gruppen', massgeblich: true, teilmenge: g.teilmenge, titel: g.titel + hinweis, journal }
  }
  if (journal) return { wert: journal, quelle: 'journal', massgeblich: false, teilmenge: false, titel: null, journal }
  // vor dem Stichtag: Lücke nur mit Auslauf füllen (ein «0» wäre dort meist nur «nicht erfasst»)
  if (g && g.wert !== '0') return { wert: g.wert, quelle: 'gruppen', massgeblich: false, teilmenge: g.teilmenge, titel: g.titel, journal }
  return { wert: null, quelle: 'journal', massgeblich: false, teilmenge: false, titel: null, journal }
}

/** Gruppen je Tag (bis `heute`) für Raster, Druck und Tagesmeldung: Tag → Kategorie → CategoryDay. */
export function gruppenJeTag(herd: AccessInput, von: string, bis: string, heute: string): Map<string, Map<AnimalCategory, CategoryDay>> {
  const out = new Map<string, Map<AnimalCategory, CategoryDay>>()
  const idx = accessIndex(herd)
  for (let d = von; d <= bis && d <= heute; d = addDaysIso(d, 1)) out.set(d, categoryDay(idx, herd, d))
  return out
}

/** Nur die Tage und Kategorien, die die Gruppen allein bestimmen (ab Stichtag): Tag → Kategorie → Wert und Titel. */
export function massgeblicheGruppen(herd: AccessInput, bis: string, heute: string, ab: string = GRUPPEN_MASSGEBLICH_AB): Map<string, Map<AnimalCategory, GruppenAuslauf>> {
  const out = new Map<string, Map<AnimalCategory, GruppenAuslauf>>()
  for (const [d, cats] of gruppenJeTag(herd, ab, bis, heute)) {
    const m = new Map<AnimalCategory, GruppenAuslauf>()
    for (const [k, c] of cats) {
      const g = gruppenAuslauf(c)
      if (g) m.set(k, g)
    }
    if (m.size) out.set(d, m)
  }
  return out
}

// Kälber werden nie saugen gelassen: Ein Kalb mit Ohrmarke kommt bei der Geburt und beim Nachtragen der
// Ohrmarke sofort in die Kälbergruppe, nicht in die Gruppe der Mutter (Lämmer ziehen dagegen mit der Aue,
// lib/lambToDamGroup.ts). Kälbergruppe: die zuletzt gewählte (Merker im Browser, wie bei der Geburt), sonst
// die aktive Rindergruppe, deren Name «Kälber» enthält, sonst keine — dann bleibt das Kalb ohne Gruppe.
// Planung rein, ohne Datenbank; nur der Merker liest/schreibt localStorage.

import { groupsOfSpecies, type GroupLite } from './birthGroupSuggestion'

const storageKey = (moduleKey: string) => `fmis_${moduleKey}_calf_group`

/** Zuletzt gewählte Kälbergruppe (nach der Geburt), sonst null. */
export function rememberedCalfGroupId(moduleKey: string): string | null {
  try {
    return localStorage.getItem(storageKey(moduleKey))
  } catch {
    return null
  }
}

/** Wahl merken; leer = Merker löschen (dann gilt wieder der Name «Kälber»). */
export function rememberCalfGroup(moduleKey: string, groupId: string): void {
  try {
    if (groupId) localStorage.setItem(storageKey(moduleKey), groupId)
    else localStorage.removeItem(storageKey(moduleKey))
  } catch {
    /* Merker ist nur eine Hilfe */
  }
}

/** «Kälber», «Kälbergruppe», «Kaelber 2026» … (Gross-/Kleinschreibung egal) */
export function isCalfGroupName(name: string): boolean {
  const n = name.normalize('NFC').toLocaleLowerCase('de')
  return n.includes('kälber') || n.includes('kaelber')
}

/** Kälbergruppe: die gemerkte (falls noch aktiv und eine Rindergruppe), sonst die erste aktive Rindergruppe
 * mit «Kälber» im Namen, sonst keine. */
export function pickCalfGroup<T extends GroupLite>(groups: T[], rememberedId: string | null): T | null {
  const list = groupsOfSpecies(groups, 'rinder')
  return list.find((g) => g.id === rememberedId) ?? list.find((g) => isCalfGroupName(g.name)) ?? null
}

/** Ohrmarke erfasst: Welche Kälber kommen in die Kälbergruppe? Wer schon in einer Gruppe steht (bewusst
 * platziert), bleibt dort; ohne Kälbergruppe niemand. */
export function calvesToPlace(calfGroupId: string | null, calves: readonly { animalId: string; groupId: string | null }[]): string[] {
  if (!calfGroupId) return []
  return calves.filter((c) => !c.groupId).map((c) => c.animalId)
}

/** Ein Gruppenwechsel nach der Geburt (ein moveAnimals). */
export interface BirthMove {
  groupId: string
  /** die Mutter kommt mit in diese Gruppe */
  mother: boolean
  /** Jungtiere mit Ohrmarke */
  youngIds: string[]
}

/** Rinder nach der Geburt: Kuh nach `motherTargetId` (null = bleibt; steht sie schon dort, kein Wechsel),
 * Kälber mit Ohrmarke nach `calfTargetId` (null = ohne Gruppe). Gleiches Ziel → ein Wechsel. */
export function cattleBirthMoves(input: { motherTargetId: string | null; calfTargetId: string | null; motherGroupId: string | null; offspringIds: string[] }): BirthMove[] {
  const moves: BirthMove[] = []
  const at = (groupId: string) => {
    let m = moves.find((x) => x.groupId === groupId)
    if (!m) moves.push((m = { groupId, mother: false, youngIds: [] }))
    return m
  }
  if (input.motherTargetId && input.motherTargetId !== input.motherGroupId) at(input.motherTargetId).mother = true
  if (input.calfTargetId && input.offspringIds.length > 0) at(input.calfTargetId).youngIds.push(...input.offspringIds)
  return moves
}

/** «Kuh nach «Milchkühe», Kalb nach «Kälber»» bzw. «Kuh und 2 Kälber nach «Kälber»». */
export function cattleMoveText(moves: readonly BirthMove[], groupName: (id: string) => string): string {
  return moves
    .map((m) => {
      const young = m.youngIds.length ? (m.youngIds.length === 1 ? 'Kalb' : `${m.youngIds.length} Kälber`) : ''
      const who = [m.mother ? 'Kuh' : '', young].filter(Boolean).join(' und ')
      return `${who} nach «${groupName(m.groupId)}»`
    })
    .join(', ')
}

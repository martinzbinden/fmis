// Gruppenvorschlag nach einer Geburt (components/BirthGroupSuggestion.tsx): Die Aue/Kuh ist noch
// nicht in der Melkgruppe — Vorschlag: zuletzt nach einer Geburt gewählte Gruppe, sonst die erste Melkgruppe.
// Rein, ohne Datenbank.

export interface GroupLite {
  id: string
  name: string
  /** auch 'gefluegel' (Tiergruppen schema/0007) — hier nie gewählt */
  species: 'schafe' | 'rinder' | 'gefluegel'
  milking: boolean
  active: boolean
  sort_order: number
}

/** Aktive Gruppen der Art in Anzeigereihenfolge. */
export function groupsOfSpecies<T extends GroupLite>(groups: T[], species: 'schafe' | 'rinder'): T[] {
  return groups.filter((g) => g.active && g.species === species).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de'))
}

/** Vorgeschlagene Zielgruppe: die gemerkte (falls noch aktiv und von dieser Art), sonst die erste Melkgruppe.
 * Steht die Mutter schon darin und gibt es keine Jungtiere zum Verschieben, gibt es nichts vorzuschlagen. */
export function suggestBirthGroup<T extends GroupLite>(input: {
  groups: T[]
  species: 'schafe' | 'rinder'
  rememberedId: string | null
  motherGroupId: string | null
  offspringCount: number
}): T | null {
  const list = groupsOfSpecies(input.groups, input.species)
  const pick = list.find((g) => g.id === input.rememberedId) ?? list.find((g) => g.milking) ?? null
  if (pick && pick.id === input.motherGroupId && input.offspringCount === 0) return null
  return pick
}

/** Wählbare Ziele: alle aktiven Gruppen der Art ausser der Gruppe der Mutter — ausser diese ist der Vorschlag
 * (dann kommen nur die Jungtiere dazu). */
export function birthTargets<T extends GroupLite>(groups: T[], species: 'schafe' | 'rinder', motherGroupId: string | null, suggestedId: string | null): T[] {
  return groupsOfSpecies(groups, species).filter((g) => g.id !== motherGroupId || g.id === suggestedId)
}

/** Wer wird gezügelt? Die Mutter nur, wenn sie nicht schon im Ziel steht. */
export function birthMovePlan(input: { targetId: string; motherId: string; motherGroupId: string | null; offspringIds: string[] }): { animalIds: string[]; moveMother: boolean } {
  const moveMother = input.motherGroupId !== input.targetId
  return { moveMother, animalIds: moveMother ? [input.motherId, ...input.offspringIds] : [...input.offspringIds] }
}

/** Neuester Eimer-Entscheid (Stall, Schritt «eimer») eines Lamms: true = am Eimer. */
export function isOnBucket(decisions: { decision: string; decided_on: string }[]): boolean {
  let bucket = false
  for (const d of [...decisions].sort((a, b) => a.decided_on.localeCompare(b.decided_on))) {
    if (d.decision === 'eimer') bucket = true
    else if (d.decision === 'mutter') bucket = false
  }
  return bucket
}

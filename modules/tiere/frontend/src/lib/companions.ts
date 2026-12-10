// Saugende Jungtiere ziehen bis zum Absetzen mit der Mutter um. Wer saugt, weiss das Tiermodul
// (AnimalProvider.companionsOf, Milchmodule: lib/lambs.ts); hier steht nur, wer bei einem Gruppenwechsel
// mitkommt. Rein, ohne Datenbank — lib/herds.ts schreibt die Begleiter im selben Schritt wie die Mutter.
//
// Regeln: Ein Jungtier kommt mit, wenn es am Stichtag in der bisherigen Gruppe der Mutter oder in gar keiner
// Gruppe steht. Steht es bewusst woanders, bleibt es dort. Steht es schon in der Zielgruppe, bleibt es darin
// (beim Neu-Zusammenstellen einer Gruppe fällt es also nicht hinaus). Wird es im selben Schritt eigens
// zugeteilt oder bewusst abgewählt (`exclude`), gilt das. Verlässt die Mutter nur ihre Gruppe (ohne Ziel),
// gibt es keinen Wechsel und damit keine Begleiter — dafür ruft niemand diese Planung auf.

import type { HerdSpecies } from '@fmis/core/animals'
import { activeAt } from './herdModel'
import type { HerdMember } from '../types'

export interface CompanionMove<T> {
  animal: T
  damId: string
  toGroupId: string
}

export interface CompanionPlan<T> {
  /** kommen mit ihrer Mutter in deren Zielgruppe */
  move: CompanionMove<T>[]
  /** stehen schon in der Zielgruppe der Mutter und bleiben dort */
  stay: CompanionMove<T>[]
}

export function planCompanions<T extends { id: string }>(input: {
  members: readonly Pick<HerdMember, 'animal_id' | 'group_id' | 'from_date' | 'to_date' | 'deleted_at'>[]
  /** Tiere, die in eine Gruppe kommen (die Mütter unter ihnen nehmen ihre Jungtiere mit) */
  moves: readonly { animalId: string; toGroupId: string }[]
  /** Begleiter je Muttertier (saugende Jungtiere, AnimalProvider.companionsOf) */
  companions: ReadonlyMap<string, readonly T[]>
  date: string
  /** werden nicht als Begleiter bewegt (eigene Zuteilung im selben Schritt, bewusst abgewählt) */
  exclude?: Iterable<string>
}): CompanionPlan<T> {
  const groupAt = (id: string) => input.members.find((m) => m.animal_id === id && activeAt(m, input.date))?.group_id ?? null
  const fixed = new Set([...input.moves.map((m) => m.animalId), ...(input.exclude ?? [])])
  const done = new Set<string>()
  const plan: CompanionPlan<T> = { move: [], stay: [] }
  for (const { animalId: damId, toGroupId } of input.moves) {
    const young = input.companions.get(damId)
    if (!young?.length) continue
    const damGroup = groupAt(damId)
    for (const animal of young) {
      if (fixed.has(animal.id) || done.has(animal.id)) continue
      done.add(animal.id)
      const own = groupAt(animal.id)
      if (own === toGroupId) plan.stay.push({ animal, damId, toGroupId })
      else if (own == null || own === damGroup) plan.move.push({ animal, damId, toGroupId })
    }
  }
  return plan
}

/** «2 Lämmer», «1 Kalb», «2 Lämmer und 1 Kalb» (mit `dative`: «2 Lämmern»); leer ohne Tiere. */
export function youngText(animals: readonly { species: HerdSpecies }[], dative = false): string {
  const sheep = animals.filter((a) => a.species === 'schafe').length
  const cattle = animals.length - sheep
  const n = dative ? 'n' : ''
  return [sheep ? `${sheep} ${sheep === 1 ? 'Lamm' : `Lämmer${n}`}` : null, cattle ? `${cattle} ${cattle === 1 ? 'Kalb' : `Kälber${n}`}` : null].filter(Boolean).join(' und ')
}

/** Anhang für Rückmeldungen: « und 2 Lämmer» (leer ohne Begleiter). */
export const andYoung = (animals: readonly { species: HerdSpecies }[]) => (animals.length ? ` und ${youngText(animals)}` : '')

/** Anhang für Rückmeldungen: « samt 2 Lämmern» (leer ohne Begleiter). */
export const withYoung = (animals: readonly { species: HerdSpecies }[]) => (animals.length ? ` samt ${youngText(animals, true)}` : '')

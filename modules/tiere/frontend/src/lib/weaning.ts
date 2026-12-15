// Absetzen beim Zügeln vorschlagen: Kommen saugende Jungtiere ohne ihre Mutter in eine Absetzgruppe
// (herd_groups.wean_on_entry, z.B. Lämmerbucht), bietet der Dialog das Absetzen an (components/WeanOffer.tsx).
// Wer noch bei der Mutter ist, weiss das Tiermodul (AnimalProvider.nursingOf), es schreibt auch (wean).

import { animalProvider, type AnimalRef } from '@fmis/core/animals'
import type { HerdGroup, HerdMember } from '../types'
import { activeAt } from './herdModel'

export interface WeanMove {
  animal: AnimalRef
  toGroup: Pick<HerdGroup, 'id' | 'name' | 'wean_on_entry'>
}

/** Welche der gezügelten Tiere sollen abgesetzt werden? `dams`: nicht abgesetztes Jungtier → Muttertier.
 * Wer schon in der Gruppe steht oder mit der Mutter hineinkommt (bzw. bei ihr darin steht), bleibt weg. */
export function planWean(input: {
  moves: readonly WeanMove[]
  dams: ReadonlyMap<string, string>
  members: readonly Pick<HerdMember, 'animal_id' | 'group_id' | 'from_date' | 'to_date' | 'deleted_at'>[]
  date: string
}): WeanMove[] {
  const target = new Map(input.moves.map((m) => [m.animal.id, m.toGroup.id]))
  const now = (id: string) => input.members.find((m) => m.animal_id === id && activeAt(m, input.date))?.group_id ?? null
  return input.moves.filter(({ animal, toGroup }) => {
    const dam = input.dams.get(animal.id)
    if (!toGroup.wean_on_entry || !dam) return false
    if (now(animal.id) === toGroup.id) return false
    return (target.get(dam) ?? now(dam)) !== toGroup.id
  })
}

const byModule = (animals: readonly AnimalRef[]) => {
  const m = new Map<string, string[]>()
  for (const a of animals) m.set(a.moduleKey, [...(m.get(a.moduleKey) ?? []), a.id])
  return m
}

/** Nicht abgesetzte Jungtiere unter `animals` am Tag `date` → Muttertier. Bei einem Fehler: keine. */
export async function loadNursing(animals: readonly AnimalRef[], date: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const [key, ids] of byModule(animals)) {
    const found = await animalProvider(key)?.nursingOf?.(ids, date).catch(() => new Map<string, string>())
    for (const [id, dam] of found ?? []) out.set(id, dam)
  }
  return out
}

/** Absetzen ab `date` schreiben, nach dem Gruppenwechsel (eigene Ablage der Tiermodule, eigene Transaktion). */
export async function weanMoved(plan: readonly WeanMove[], date: string): Promise<void> {
  const groups = new Map<string, WeanMove[]>()
  for (const m of plan) groups.set(m.toGroup.id, [...(groups.get(m.toGroup.id) ?? []), m])
  for (const list of groups.values()) {
    for (const [key, ids] of byModule(list.map((m) => m.animal))) await animalProvider(key)?.wean?.(ids, date, list[0].toGroup.name)
  }
}

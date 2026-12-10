// Nach «Ohrmarke nachtragen»: Das neue Tier kommt in die Gruppe der Mutter, sofern es noch in keiner steht
// und nicht am Eimer ist (Stall-Entscheid «eimer» vor der Ohrmarke, am Nachkommen). Läuft NACH der Transaktion
// der Ohrmarke (Herden sind eine andere Ablage): ein Fehler hier lässt die Ohrmarke bestehen und zeigt nur einen Hinweis.
// Kälber saugen nie: sie kommen stattdessen in die Kälbergruppe (lib/calfGroup.ts), siehe placeTaggedYoung.

import type { PGlite } from '@electric-sql/pglite'
import { animalProvider, refreshHerdData } from '@fmis/core/animals'
import { errorText, notifyError } from '@fmis/core/toast'
import { loadHerdData, memberAt, moveAnimals, type HerdData } from '@fmis/tiere/lib/herds'
import { isoDate, localTodayIso } from './format'
import { isOnBucket } from './birthGroupSuggestion'
import { calvesToPlace, pickCalfGroup, rememberedCalfGroupId } from './calfGroup'
import { speciesOf } from './species'

export interface LambForGroup {
  animalId: string
  damId: string
  /** Nachkomme (birth_offspring.id), für den Eimer-Entscheid */
  offspringId: string | null
}

/** Nach dem Erfassen der Ohrmarke: Lämmer in die Gruppe der Mutter, Kälber in die Kälbergruppe.
 * Je Tier der Gruppenname, in die es gekommen ist. Wirft nie. */
export function placeTaggedYoung(db: PGlite, moduleKey: string, young: LambForGroup[]): Promise<Map<string, string>> {
  return speciesOf(moduleKey) === 'sheep' ? placeLambsInDamGroup(db, moduleKey, young) : placeCalvesInCalfGroup(moduleKey, young)
}

/** Kälber ohne Gruppe in die Kälbergruppe (gemerkte Wahl, sonst «Kälber» im Namen); ohne Kälbergruppe bleiben sie
 * ohne Gruppe. Wirft nie. */
async function placeCalvesInCalfGroup(moduleKey: string, calves: LambForGroup[]): Promise<Map<string, string>> {
  const placed = new Map<string, string>()
  if (calves.length === 0) return placed
  const date = localTodayIso()
  let herd: HerdData
  let refs: Awaited<ReturnType<NonNullable<ReturnType<typeof animalProvider>>['listAnimals']>>
  try {
    await refreshHerdData().catch(() => false)
    ;[herd, refs] = await Promise.all([loadHerdData(), animalProvider(moduleKey)?.listAnimals() ?? Promise.resolve([])])
  } catch {
    return placed
  }
  const group = pickCalfGroup(herd.groups, rememberedCalfGroupId(moduleKey))
  const ids = calvesToPlace(group?.id ?? null, calves.map((c) => ({ animalId: c.animalId, groupId: memberAt(herd, c.animalId, date)?.group_id ?? null })))
  const animals = refs.filter((r) => ids.includes(r.id))
  if (!group || animals.length === 0) return placed
  try {
    await moveAnimals(herd, { toGroup: group, fromGroup: null, date, animals, counts: {}, dryOff: false })
    for (const a of animals) placed.set(a.id, group.name)
  } catch (e) {
    notifyError(`Ohrmarke gespeichert, aber die Kälbergruppe konnte nicht gesetzt werden: ${errorText(e)}`)
  }
  return placed
}

/** Je Tier der Gruppenname, in die es gekommen ist. Wirft nie. */
export async function placeLambsInDamGroup(db: PGlite, moduleKey: string, lambs: LambForGroup[]): Promise<Map<string, string>> {
  const placed = new Map<string, string>()
  if (lambs.length === 0) return placed
  let herd: HerdData
  let refs: Awaited<ReturnType<NonNullable<ReturnType<typeof animalProvider>>['listAnimals']>>
  const date = localTodayIso()
  const todo: { lamb: LambForGroup; groupId: string }[] = []
  try {
    await refreshHerdData().catch(() => false)
    ;[herd, refs] = await Promise.all([loadHerdData(), animalProvider(moduleKey)?.listAnimals() ?? Promise.resolve([])])
    for (const lamb of lambs) {
      const damMember = memberAt(herd, lamb.damId, date)
      const group = damMember && herd.groups.find((x) => x.id === damMember.group_id && x.active)
      if (!group || memberAt(herd, lamb.animalId, date)) continue
      if (lamb.offspringId) {
        const { rows } = await db.query<{ decision: string; decided_on: unknown }>(
          "select decision, decided_on from stall_decisions where deleted_at is null and step = 'eimer' and offspring_id = $1",
          [lamb.offspringId],
        )
        if (isOnBucket(rows.map((r) => ({ decision: r.decision, decided_on: isoDate(r.decided_on) ?? '' })))) continue
      }
      todo.push({ lamb, groupId: group.id })
    }
  } catch {
    return placed // kein Tiere-Modul oder Herden nicht lesbar: still nichts tun
  }
  const byGroup = new Map<string, string[]>()
  for (const t of todo) byGroup.set(t.groupId, [...(byGroup.get(t.groupId) ?? []), t.lamb.animalId])
  for (const [groupId, ids] of byGroup) {
    const group = herd.groups.find((x) => x.id === groupId)!
    const animals = refs.filter((r) => ids.includes(r.id))
    if (animals.length === 0) continue
    try {
      await moveAnimals(herd, { toGroup: group, fromGroup: null, date, animals, counts: {}, dryOff: false })
      for (const a of animals) placed.set(a.id, group.name)
    } catch (e) {
      notifyError(`Ohrmarke gespeichert, aber die Gruppe der Mutter konnte nicht gesetzt werden: ${errorText(e)}`)
    }
  }
  return placed
}

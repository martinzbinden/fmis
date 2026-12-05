// Verwandtschaft für Tier-Info und Tierdetail: Nachkommen eines Tiers (als Mutter über die eigenen Geburten, als
// Vater über `births.sire_key` und den Stammbaum) und Geschwister aus demselben Wurf. Reine Funktionen auf den
// schon geladenen Daten (lib/herdContext.ts, components/PedigreeTree.tsx loadPedigreeData).

import { animalKey } from '@fmis/core/earTag'
import { youngLabels, type DamYoung } from './provisional'

/** Tier im Bestand (auch abgegangene), wie es für Anzeige und Link nötig ist. */
export interface HerdAnimalRef {
  id: string
  ear_tag: string
  lauf_nr: string | null
  name: string | null
  status: string
  sex?: 'w' | 'm' | null
  birth_date?: string | null
}

export interface RelBirth {
  id: string
  dam_id: string
  birth_date: string
  sire_key: string | null
  sire_ear_tag: string | null
  sire_name?: string | null
  offspring: { id: string; ear_tag: string | null; sex: 'w' | 'm' | null; stillborn: boolean; died_24h: boolean; died_on: string | null }[]
}

export interface RelPedigree {
  animal_key: string
  ear_tag: string
  sire_key: string | null
  dam_key: string | null
  name: string | null
  birth_date: string | null
}

export interface Descendant {
  /** eindeutig in der Liste (React key) */
  id: string
  birthId: string | null
  /** birth_offspring.id (Jungtier aus einer erfassten Geburt) */
  offspringId: string | null
  damId: string | null
  birthDate: string | null
  sex: 'w' | 'm' | null
  earTag: string | null
  /** animalKey der Ohrmarke (Stammbaum, Bestand) */
  key: string | null
  name: string | null
  /** Tier im Bestand, null = nicht (mehr) da oder ohne Ohrmarke */
  herd: HerdAnimalRef | null
  /** totgeboren, in 24 h oder vor dem Markieren verendet */
  dead: boolean
}

/** animalKey → Tier im Bestand. */
export function herdByKeyOf<T extends HerdAnimalRef>(animals: Iterable<T>): Map<string, T> {
  const m = new Map<string, T>()
  for (const a of animals) {
    const k = animalKey(a.ear_tag)
    if (k) m.set(k, a)
  }
  return m
}

function fromOffspring(b: RelBirth, o: RelBirth['offspring'][number], herdByKey: Map<string, HerdAnimalRef>): Descendant {
  const key = animalKey(o.ear_tag)
  const herd = key ? (herdByKey.get(key) ?? null) : null
  return {
    id: `o:${o.id}`,
    birthId: b.id,
    offspringId: o.id,
    damId: b.dam_id,
    birthDate: b.birth_date,
    sex: o.sex ?? herd?.sex ?? null,
    earTag: o.ear_tag,
    key,
    name: herd?.name ?? null,
    herd,
    dead: o.stillborn || o.died_24h || o.died_on != null,
  }
}

/** Alle Nachkommen eines Tiers, neueste Geburt zuerst (im Wurf in erfasster Reihenfolge). Quellen: eigene Geburten
 * (Mutter), Geburten mit diesem Vater, Stammbaum (Herdebuch: auch Nachkommen ohne erfasste Geburt). */
export function descendantsOf({
  animalId,
  key,
  births,
  pedigree,
  herdByKey,
}: {
  animalId: string
  key: string | null
  births: Iterable<RelBirth>
  pedigree: Iterable<RelPedigree>
  herdByKey: Map<string, HerdAnimalRef>
}): Descendant[] {
  const out: Descendant[] = []
  const seen = new Set<string>()
  for (const b of births) {
    const mine = b.dam_id === animalId || (!!key && (b.sire_key === key || animalKey(b.sire_ear_tag) === key))
    if (!mine) continue
    for (const o of b.offspring) {
      const d = fromOffspring(b, o, herdByKey)
      if (d.key) {
        if (seen.has(d.key)) continue
        seen.add(d.key)
      }
      out.push(d)
    }
  }
  if (key) {
    for (const p of pedigree) {
      if (p.sire_key !== key && p.dam_key !== key) continue
      if (seen.has(p.animal_key)) continue
      seen.add(p.animal_key)
      const herd = herdByKey.get(p.animal_key) ?? null
      out.push({
        id: `p:${p.animal_key}`,
        birthId: null,
        offspringId: null,
        damId: null,
        birthDate: p.birth_date ?? herd?.birth_date ?? null,
        sex: herd?.sex ?? null,
        earTag: herd?.ear_tag ?? p.ear_tag,
        key: p.animal_key,
        name: herd?.name ?? p.name,
        herd,
        dead: false,
      })
    }
  }
  // stabil: gleiche Geburt bleibt in der Wurf-Reihenfolge
  return out
    .map((d, i) => ({ d, i }))
    .sort((x, y) => (y.d.birthDate ?? '').localeCompare(x.d.birthDate ?? '') || x.i - y.i)
    .map((x) => x.d)
}

/** Geburt, aus der das Tier stammt (über die Ohrmarke im Wurf), und seine Wurfgeschwister. */
export function litterOf(key: string | null, births: Iterable<RelBirth>, herdByKey: Map<string, HerdAnimalRef>): { birth: RelBirth; siblings: Descendant[] } | null {
  if (!key) return null
  for (const b of births) {
    if (!b.offspring.some((o) => animalKey(o.ear_tag) === key)) continue
    return { birth: b, siblings: b.offspring.filter((o) => animalKey(o.ear_tag) !== key).map((o) => fromOffspring(b, o, herdByKey)) }
  }
  return null
}

/** Provisorische Nummer («Mutter-Laufnummer–Nummer im Wurf», lib/provisional.ts youngLabels) aller Jungtiere, nach
 * Mutter gruppiert. `damLabel` = Laufnummer, sonst kurze Ohrmarke der Mutter. */
export function provisionalNumbers(young: (DamYoung & { dam_id: string })[], damLabel: (damId: string) => string | null): Map<string, string> {
  const byDam = new Map<string, DamYoung[]>()
  for (const y of young) byDam.set(y.dam_id, [...(byDam.get(y.dam_id) ?? []), y])
  const out = new Map<string, string>()
  for (const [damId, list] of byDam) for (const [id, l] of youngLabels(list, damLabel(damId))) out.set(id, l.nr)
  return out
}

/** Die neuesten `n` zeigen, Rest erst nach «alle anzeigen» (für ein, zwei weitere lohnt sich kein Knopf). */
export function visibleDescendants<T>(list: T[], expanded: boolean, n = 8): { shown: T[]; hidden: number } {
  if (expanded || list.length <= n + 2) return { shown: list, hidden: 0 }
  return { shown: list.slice(0, n), hidden: list.length - n }
}

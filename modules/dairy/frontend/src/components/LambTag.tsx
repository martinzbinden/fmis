import AnimalTag from '@fmis/core/AnimalTag'
import type { Lamb } from '../lib/lambs'
import { tierInfoPath } from '../lib/animalLinks'

/** Tier einer Mutter, wie sie die Seiten der Jungtiere aus der Tabelle animals laden. */
export interface DamRef {
  id: string
  lauf_nr: string | null
  ear_tag: string
  name: string | null
}

/** Jungtier einer Liste: Laufnummer, TVD-Nummer (Link zur Tier-Info, wenn es im Bestand ist) und Name; ohne Ohrmarke
 * steht `title` (provisorische Nummer, Meldezeitpunkt) als Text. */
export function LambTag({ lamb, title, moduleKey, name = true, link = true, className = '' }: { lamb: Pick<Lamb, 'earTag' | 'lauf_nr' | 'name' | 'animalId'>; title: string; moduleKey: string; name?: boolean; /** false in Zeilen, die selbst ein Knopf sind (kein Link im Knopf) */ link?: boolean; className?: string }) {
  if (!lamb.earTag) return <span className={className}>{title}</span>
  return <AnimalTag animal={{ ear_tag: lamb.earTag, lauf_nr: lamb.lauf_nr, name: lamb.name }} to={link && lamb.animalId ? tierInfoPath(moduleKey, lamb.animalId) : null} name={name} className={className} />
}

/** Mutter eines Jungtiers, verlinkt auf ihre Tier-Info; unbekannt oder nicht mehr im Bestand: Hinweis. */
export function DamTag({ damId, dams, moduleKey, className = '' }: { damId: string | null; dams: Map<string, DamRef> | undefined; moduleKey: string; className?: string }) {
  const dam = damId ? dams?.get(damId) : undefined
  if (!dam) return <span className={className}>{damId ? '?' : 'unbekannt'}</span>
  return <AnimalTag animal={dam} to={tierInfoPath(moduleKey, dam.id)} className={className} />
}

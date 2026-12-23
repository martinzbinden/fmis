import { Link } from 'react-router-dom'
import { useAnimalGroup } from '../hooks/useAnimalGroup'
import { groupViewPath } from '../lib/groupViews'

/** Sprung vom Einzeltier in seine Tiergruppe: wechselt in den Punkt «Gruppen» (zuletzt benutzte Ansicht, Karten oder
 * Vergleich), die Gruppe steht dort im Blick und das Tier ist hervorgehoben. */
export default function GroupJump({ moduleKey, animalId, compact = false, className = '' }: { moduleKey: string; animalId: string; /** Marke in einer Zeile mit anderen (Tier-Info); Tippziel trotzdem 44 px */ compact?: boolean; className?: string }) {
  const group = useAnimalGroup(animalId)
  if (!group) return null
  if (compact)
    return (
      <Link to={groupViewPath(moduleKey, group.id, animalId)} aria-label={`Gruppe «${group.name}» öffnen`} className={`relative inline-flex h-7 max-w-[60%] items-center gap-1 rounded-full bg-white px-2.5 text-xs font-semibold text-brand-800 before:absolute before:-inset-y-2 before:inset-x-0 active:bg-brand-50 ${className}`}>
        <span className="truncate">{group.name}</span>
        <span aria-hidden>›</span>
      </Link>
    )
  return (
    <Link to={groupViewPath(moduleKey, group.id, animalId)} className={`inline-flex min-h-11 items-center gap-1 rounded-lg border-2 border-brand-700 px-3 text-sm font-semibold text-brand-700 active:bg-brand-50 ${className}`} title={`In die Gruppe «${group.name}» wechseln (zuletzt benutzte Ansicht)`}>
      <span aria-hidden>📊</span> Gruppe «{group.name}» →
    </Link>
  )
}

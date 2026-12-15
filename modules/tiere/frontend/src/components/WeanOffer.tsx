import { useEffect, useMemo, useState } from 'react'
import type { AnimalRef } from '@fmis/core/animals'
import { animalText } from '@fmis/core/earTag'
import type { HerdMember } from '../types'
import { youngText } from '../lib/companions'
import { fmtDate } from '../lib/format'
import { loadNursing, planWean, weanMoved, type WeanMove } from '../lib/weaning'

/** Vorschlag «absetzen» für einen Gruppenwechsel (lib/weaning.ts): angehakt, sobald es etwas vorzuschlagen gibt.
 * `save` nach dem Wechsel aufrufen, im selben undoAction, damit «Rückgängig» beides zurücknimmt. */
export function useWeanOffer(members: readonly HerdMember[], moves: readonly WeanMove[], date: string) {
  const [dams, setDams] = useState<ReadonlyMap<string, string>>(new Map())
  const [on, setOn] = useState(true)
  const relevant = moves.filter((m) => m.toGroup.wean_on_entry)
  const key = relevant.map((m) => m.animal.id).join(',')
  useEffect(() => {
    let live = true
    if (!key) setDams(new Map())
    else void loadNursing(relevant.map((m) => m.animal), date).then((m) => live && setDams(m))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, date])
  const plan = useMemo(() => planWean({ moves, dams, members, date }), [moves, dams, members, date])
  return { plan, on, setOn, date, save: () => (on && plan.length ? weanMoved(plan, date) : Promise.resolve()) }
}

export default function WeanOffer({ offer }: { offer: ReturnType<typeof useWeanOffer> }) {
  if (offer.plan.length === 0) return null
  const young: AnimalRef[] = offer.plan.map((m) => m.animal)
  return (
    <label className="flex items-start gap-2 rounded bg-sky-50 p-2 text-sm text-gray-900">
      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={offer.on} onChange={(e) => offer.setOn(e.target.checked)} />
      <span>
        <b>{youngText(young)} absetzen</b> ab {fmtDate(offer.date)}: {young.map((a) => animalText(a)).join(', ')}
      </span>
    </label>
  )
}

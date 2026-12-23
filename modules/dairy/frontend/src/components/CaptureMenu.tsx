// «＋ Erfassen» beim Einzeltier (Tier-Info): Menü mit den Erfassungen, die für dieses Tier in Frage kommen
// (lib/captureEntries.ts, dieselbe Liste wie in der Suche über alles). Gewicht und CH-TAX beim Rindvieh öffnen den
// Dialog gleich hier.

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '../hooks/useQuery'
import { localTodayIso } from '../lib/format'
import { loadLambs } from '../lib/lambs'
import type { Animal } from '../types'
import AppIcon from '@fmis/core/AppIcon'
import { captureEntries, lambFacts } from '../lib/captureEntries'
import { ChTaxDialog, WeightDialog } from './CarcassSection'

/** Aufklappbares Menü (Kacheln) für das gewählte Tier; der Knopf dazu steht in der Knopfzeile der Tier-Info
 * (components/animalInfo/Bars.tsx). */
export default function CaptureMenu({ moduleKey, animal }: { moduleKey: string; animal: Animal }) {
  const sheep = moduleKey === 'dairy_schafe'
  const [dialog, setDialog] = useState<'gewicht' | 'chtax' | null>(null)
  // Jungtier (bis 1 Jahr) oder Mutter mit saugenden Jungtieren: erst mit dem Menü laden
  const { data: lambs } = useQuery((pg) => loadLambs(pg, localTodayIso()), [])
  const { lamb, nursing } = lambFacts(lambs, animal.id)
  const entries = captureEntries(animal, sheep, lamb, nursing)
  const tile = 'flex min-h-12 items-center gap-2 rounded-lg border-2 border-gray-300 bg-white px-2.5 text-left text-sm font-medium text-gray-900 active:bg-gray-50'

  return (
    <>
      <nav aria-label="Erfassen für dieses Tier" className="grid w-full grid-cols-2 gap-1.5">
        {entries.map((e) =>
          e.to ? (
            <Link key={e.key} to={`/${moduleKey}/${e.to}`} className={tile}>
              <AppIcon icon={e.icon} size={24} />
              <span className="min-w-0">{e.label}</span>
            </Link>
          ) : (
            <button key={e.key} type="button" onClick={() => setDialog(e.dialog ?? null)} className={tile}>
              <AppIcon icon={e.icon} size={24} />
              <span className="min-w-0">{e.label}</span>
            </button>
          ),
        )}
      </nav>
      {dialog === 'gewicht' && <WeightDialog animalId={animal.id} onClose={() => setDialog(null)} />}
      {dialog === 'chtax' && <ChTaxDialog animalId={animal.id} current={null} onClose={() => setDialog(null)} />}
    </>
  )
}

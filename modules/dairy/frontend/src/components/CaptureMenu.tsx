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

/** Knopf + aufklappbares Menü (Kacheln) für das gewählte Tier. */
export default function CaptureMenu({ moduleKey, animal, open, onToggle }: { moduleKey: string; animal: Animal; open: boolean; onToggle: () => void }) {
  const sheep = moduleKey === 'dairy_schafe'
  const [dialog, setDialog] = useState<'gewicht' | 'chtax' | null>(null)
  // Jungtier (bis 1 Jahr) oder Mutter mit saugenden Jungtieren: erst beim Öffnen laden
  const { data: lambs } = useQuery((pg) => (open ? loadLambs(pg, localTodayIso()) : Promise.resolve(null)), [open])
  const { lamb, nursing } = lambFacts(lambs, animal.id)
  const entries = captureEntries(animal, sheep, lamb, nursing)
  const tile = 'flex min-h-12 items-center gap-2 rounded-lg border-2 border-gray-300 bg-white px-2.5 text-left text-sm font-medium text-gray-900 active:bg-gray-50'

  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`min-h-11 flex-1 rounded-lg border-2 font-semibold ${open ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-700 bg-white text-brand-800'}`}
      >
        ＋ Erfassen
      </button>
      {open && (
        <nav aria-label="Erfassen für dieses Tier" className="order-last grid w-full grid-cols-2 gap-1.5">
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
      )}
      {dialog === 'gewicht' && <WeightDialog animalId={animal.id} onClose={() => setDialog(null)} />}
      {dialog === 'chtax' && <ChTaxDialog animalId={animal.id} current={null} onClose={() => setDialog(null)} />}
    </>
  )
}

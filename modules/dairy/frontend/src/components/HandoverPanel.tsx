import { useEffect, useMemo, useState } from 'react'
// mit Sync des Moduls Betrieb: Übergaben anderer Geräte kommen auch hier an
import { subscribeDataChanged } from '@fmis/betrieb/db/write'
import { loadOpenCountForAnimal, type HandoverTarget } from '@fmis/betrieb/lib/handover'
import ShiftHandover from '@fmis/betrieb/components/ShiftHandover'
import { animalText } from '@fmis/core/earTag'
import AnimalPicker from './AnimalPicker'
import { useQuery } from '../hooks/useQuery'
import { asPickerAnimal, isProvisional, loadProvisionalYoung, offspringIdOf } from '../lib/provisional'
import type { Animal } from '../types'

/** Tierart dieses Moduls wie im Dienstplan (duty_types.animal). */
export const dutyAnimal = (sheep: boolean) => (sheep ? 'Schafe' : 'Kühe')

/** Übergabe im Stall: die Schicht des Standorts dieser Tierart (components/ShiftHandover.tsx im Modul Betrieb),
 * neue Punkte mit Tieren und Jungtieren ohne Ohrmarke (provisorische Nummer). */
export default function HandoverPanel({ moduleKey, sheep }: { moduleKey: string; sheep: boolean }) {
  // Tiere und Jungtiere ohne Ohrmarke für den Wähler
  const { data: pick } = useQuery(async (pg) => {
    const [animals, young] = await Promise.all([
      pg.query<Animal>("select * from animals where deleted_at is null and status = 'aktiv' order by lauf_nr nulls last, ear_tag").then((r) => r.rows),
      loadProvisionalYoung(pg),
    ])
    return { animals, young }
  })
  const pickerAnimals = useMemo(() => (pick ? [...pick.animals, ...pick.young.map(asPickerAnimal)] : []), [pick])

  const toTargets = (ids: string[]): HandoverTarget[] =>
    ids.flatMap((id): HandoverTarget[] => {
      if (isProvisional(id)) {
        const y = pick?.young.find((x) => x.offspringId === offspringIdOf(id))
        return [{ kind: 'jungtier', module: moduleKey, id: offspringIdOf(id), label: y?.nr ?? '?' }]
      }
      const a = pick?.animals.find((x) => x.id === id)
      return a ? [{ kind: 'tier', module: moduleKey, id: a.id, label: animalText(a) }] : []
    })
  const idsOf = (ts: HandoverTarget[]) => ts.map((t) => (t.kind === 'jungtier' ? `o:${t.id}` : 'id' in t ? t.id : '')).filter(Boolean)

  return (
    <ShiftHandover
      preferAnimal={dutyAnimal(sheep)}
      renderTargets={(targets, setTargets) => (
        <div>
          <div className="mb-1 text-gray-600">Tiere (auch Jungtiere ohne Ohrmarke: Nummer der Mutter tippen)</div>
          <AnimalPicker animals={pickerAnimals} selected={idsOf(targets)} onChange={(ids) => setTargets(toTargets(ids))} multiple readerModule={moduleKey} />
        </div>
      )}
    />
  )
}

/** Anzahl offener Übergabe-Punkte in der aktuellen Schicht der Standorte dieser Tierart (Karte auf «Heute»). */
export function useHandoverOpen(sheep: boolean, today: string): number {
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    const load = async () => {
      try {
        const open = await loadOpenCountForAnimal(dutyAnimal(sheep))
        if (live) setN(open)
      } catch {
        if (live) setN(0)
      }
    }
    void load()
    const off = subscribeDataChanged(() => void load())
    // um 12 Uhr wechselt die Schicht: einmal pro Viertelstunde nachzählen
    const timer = setInterval(() => void load(), 15 * 60_000)
    return () => {
      live = false
      off()
      clearInterval(timer)
    }
  }, [sheep, today])
  return n
}

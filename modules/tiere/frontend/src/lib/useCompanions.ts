// Vorschau in Dialogen: saugende Jungtiere je Muttertier (lib/herds.ts loadCompanions), damit vor dem Speichern
// sichtbar ist, wer mit der Mutter mitzieht (lib/companions.ts planCompanions, lib/groupScan.ts planSave).

import { useEffect, useState } from 'react'
import type { AnimalRef } from '@fmis/core/animals'
import { loadCompanions } from './herds'

const NONE: ReadonlyMap<string, AnimalRef[]> = new Map()

/** Begleiter je Muttertier unter `animals` am Tag `date`; bis geladen (und bei einem Fehler) leer. Für eine
 * Auswahl, die sich oft ändert, lieber einmal alle Tiere in Frage übergeben. */
export function useCompanions(animals: readonly AnimalRef[] | null | undefined, date: string): ReadonlyMap<string, AnimalRef[]> {
  const [map, setMap] = useState<ReadonlyMap<string, AnimalRef[]>>(NONE)
  const key = (animals ?? []).map((a) => a.id).join(',')
  useEffect(() => {
    if (!animals?.length) {
      setMap(NONE)
      return
    }
    let live = true
    void loadCompanions(animals, date)
      .then((m) => live && setMap(m))
      .catch(() => live && setMap(NONE))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, date])
  return map
}

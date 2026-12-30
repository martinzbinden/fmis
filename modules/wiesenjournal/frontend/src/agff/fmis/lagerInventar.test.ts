// Abgleich mit dem Server: backend/app/lager_bestand.py baut lagerUebersicht für die Buchhaltung nach (docs/inventar-export.md).
// Beide Seiten rechnen dieselbe Datei. Schlägt es hier nach einem Rückimport fehl, hat die AGFF die Rechnung geändert: den
// Python-Teil nachführen, nicht nur die Sollwerte.
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { lagerUebersicht } from '../lib/lager'
import { memoryDb } from '../test/helpers'
import { vonFmis } from './abbildung'

const daten = JSON.parse(readFileSync(new URL('../../../../backend/app/testdaten/lager_inventar.json', import.meta.url), 'utf8'))

it('Bestand je Lagerort wie im Inventar-Export des Servers', async () => {
  const s = await memoryDb()
  for (const t of ['lagerorte', 'futtermittel', 'usage_entries', 'stock_entnahmen'] as const)
    for (const r of daten[t]) {
      const z = vonFmis(t, r)
      if (z) s.put(t, z as never)
    }
  const ist = Object.fromEntries(lagerUebersicht(s).map((b) => [b.ort.id, b.bestand_kg_ts]))
  expect(Object.keys(ist).sort()).toEqual(Object.keys(daten.soll_ohne_stichtag).sort())
  for (const [id, kg] of Object.entries<number>(daten.soll_ohne_stichtag)) expect(ist[id], id).toBeCloseTo(kg, 6)
})

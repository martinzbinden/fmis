// Ein Satz Rechenwerte (lib/calcSpec.ts) je Tier: eingebaute Vorgaben ← Grundwert der Tierart ← Abweichung der
// Tiergruppe (Modul tiere, lib/calcSettings.ts). Gilt auf allen Geräten. Ohne Leserecht auf die Tiergruppen (oder nicht
// lesbar): Vorgaben. Übernimmt einmal die Werte, die bis 12.2026 nur auf diesem Gerät galten (useDeviceAdoption).
// Die Quellen (`calc`) liest die Seite einmal mit useHerdCalc und gibt sie allen Sätzen der Seite.

import { useMemo } from 'react'
import { calcResolver, type CalcFieldsOf, type CalcResolver } from '@fmis/tiere/lib/calcSettings'
import { useDeviceAdoption, type DeviceAdoption } from '@fmis/tiere/hooks/useDeviceAdoption'
import type { HerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import type { HerdSpecies } from '@fmis/tiere/types'
import type { Species } from '../lib/fertility'
import type { CalcSpec } from '../lib/calcSpec'

export const herdSpeciesOf = (species: Species): HerdSpecies => (species === 'sheep' ? 'schafe' : 'rinder')

export interface CalcSet<T> extends CalcResolver<T> {
  /** Werte für ein Tier über seine heutige Gruppe (nur mit useHerdCalc({ members: true }), sonst Grundwert) */
  forAnimal: (animalId: string | null | undefined) => T
  calc: HerdCalc
}

/** Rein: Auflösung aus den gelesenen Quellen. `baseOnly`: überall der Grundwert. */
export function calcSetOf<T extends CalcFieldsOf<T>>(spec: CalcSpec<T>, species: Species, calc: HerdCalc): CalcSet<T> {
  const r = calcResolver(spec.kind, spec.defaults[species], herdSpeciesOf(species), calc.status === 'ok' ? calc.source : null, spec.accept)
  if (spec.baseOnly) return { base: r.base, forGroup: () => r.base, ownFields: () => ({}), forAnimal: () => r.base, calc }
  return { ...r, forAnimal: (id) => r.forGroup(id ? calc.groupToday?.get(id) : null), calc }
}

export function useCalcSet<T extends CalcFieldsOf<T>>(spec: CalcSpec<T>, moduleKey: string, species: Species, calc: HerdCalc): CalcSet<T> {
  const adoption = useMemo<DeviceAdoption<T>>(
    () => ({
      deviceKey: spec.deviceKey(moduleKey, species),
      kind: spec.kind,
      label: spec.label,
      species: herdSpeciesOf(species),
      defaults: spec.defaults[species],
      parse: (raw) => spec.parseDevice(raw, species),
    }),
    [spec, moduleKey, species],
  )
  useDeviceAdoption(adoption, calc.status === 'ok')
  return useMemo(() => calcSetOf(spec, species, calc), [spec, species, calc])
}

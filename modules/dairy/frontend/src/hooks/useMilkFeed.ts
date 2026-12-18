// «Milch gegen Futter» je Tier: eingebaute Vorgaben ← Grundwert der Tierart ← Abweichung der Tiergruppe (Modul tiere,
// lib/calcSettings.ts). Gilt auf allen Geräten. Ohne Leserecht auf die Tiergruppen (oder nicht lesbar): Vorgaben.
// Übernimmt einmal die Werte, die bis 12.2026 nur auf diesem Gerät galten (lib/calcSettings.ts deviceAdoption).

import { useEffect, useMemo } from 'react'
import { useHasPermission } from '@fmis/core/AuthContext'
import { allSyncClients, syncModuleNow } from '@fmis/core/sync'
import { errorText, notifyError } from '@fmis/core/toast'
import { calcResolver, deviceAdoption, type CalcResolver } from '@fmis/tiere/lib/calcSettings'
import { loadSpeciesSettings, saveSpeciesCalc } from '@fmis/tiere/lib/herds'
import { useHerdCalc, type HerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import type { HerdSpecies } from '@fmis/tiere/types'
import type { Species } from '../lib/fertility'
import { acceptMilkFeed, DEFAULT_MILK_FEED, deviceMilkFeedKey, MILK_FEED_KIND, parseDeviceMilkFeed, type MilkFeedSettings } from '../lib/milkFeed'

export const herdSpeciesOf = (species: Species): HerdSpecies => (species === 'sheep' ? 'schafe' : 'rinder')

export interface MilkFeedSource extends CalcResolver<MilkFeedSettings> {
  /** Werte für ein Tier über seine heutige Gruppe (nur mit `members`, sonst Grundwert) */
  forAnimal: (animalId: string | null | undefined) => MilkFeedSettings
  calc: HerdCalc
}

export function milkFeedResolver(species: Species, calc: Pick<HerdCalc, 'status' | 'source'>): CalcResolver<MilkFeedSettings> {
  return calcResolver(MILK_FEED_KIND, DEFAULT_MILK_FEED[species], herdSpeciesOf(species), calc.status === 'ok' ? calc.source : null, acceptMilkFeed)
}

export function useMilkFeed(moduleKey: string, species: Species, opts: { members?: boolean } = {}): MilkFeedSource {
  const calc = useHerdCalc({ members: opts.members })
  const canWrite = useHasPermission('tiere:herden:write')
  useAdoptDeviceValues(moduleKey, species, calc.status === 'ok', canWrite)
  return useMemo(() => {
    const r = milkFeedResolver(species, calc)
    return { ...r, forAnimal: (id) => r.forGroup(id ? calc.groupToday?.get(id) : null), calc }
  }, [species, calc])
}

const doneKey = (moduleKey: string) => `${moduleKey}_milk_feed_settings_uebernommen`
/** je Sitzung höchstens ein Versuch je Modul: nie in einer Schleife */
const tried = new Set<string>()

function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Abgleich der Ablage Tiere eben erfolgreich? Sonst nicht entscheiden: ein anderes Gerät könnte den Grundwert schon
 * gesetzt haben, der hier noch fehlt. */
async function tiereSynced(): Promise<boolean> {
  try {
    await syncModuleNow('tiere')
  } catch {
    return false
  }
  const c = allSyncClients().find((x) => x.getStats().moduleKey === 'tiere')
  return !!c && c.getStats().lastOkAt != null && c.getSyncStatus() !== 'error'
}

function useAdoptDeviceValues(moduleKey: string, species: Species, loaded: boolean, canWrite: boolean) {
  useEffect(() => {
    if (!loaded || !canWrite || tried.has(moduleKey)) return
    if (readStore(doneKey(moduleKey))) return
    const device = parseDeviceMilkFeed(readStore(deviceMilkFeedKey(moduleKey)), species)
    if (!device) return
    tried.add(moduleKey)
    void (async () => {
      if (!(await tiereSynced())) return
      const base = await loadSpeciesSettings()
      const herdSpecies = herdSpeciesOf(species)
      const d = deviceAdoption({ loaded: true, done: false, canWrite, kind: MILK_FEED_KIND, baseRaw: base.get(herdSpecies), device, defaults: DEFAULT_MILK_FEED[species] })
      if (d.write) await saveSpeciesCalc(herdSpecies, MILK_FEED_KIND, d.write, 'Milch gegen Futter: Werte dieses Geräts übernommen')
      if (d.done) {
        try {
          localStorage.setItem(doneKey(moduleKey), new Date().toISOString())
        } catch {
          // nächste Sitzung: Grundwert ist dann gesetzt, es bleibt bei «erledigt»
        }
      }
    })().catch((e) => notifyError(`Milch gegen Futter: Werte dieses Geräts nicht übernommen (${errorText(e)})`))
  }, [moduleKey, species, loaded, canWrite])
}

// Einmalige Übernahme von Rechenwerten, die bis 12.2026 nur auf einem Gerät galten (localStorage), als Grundwert der
// Tierart (lib/calcSettings.ts deviceAdoption). Gemeinsam für alle Sätze: je kind ein alter Schlüssel und ein Parser.
// Sicherungen: nur nach erfolgreichem Abgleich der Ablage Tiere, höchstens ein Versuch je Sitzung und alter Schlüssel,
// nur wenn der Grundwert dieses kind noch fehlt, nur mit Schreibrecht. Der alte Schlüssel bleibt stehen; erledigt wird
// mit `<alter Schlüssel>_uebernommen` vermerkt. Die Übernahmen laufen nacheinander (eine Warteschlange für alle), damit
// sich zwei kinds beim Schreiben derselben Zeile species_settings nicht überschreiben (saveSpeciesCalc liest frisch).

import { useEffect } from 'react'
import { useHasPermission } from '@fmis/core/AuthContext'
import { allSyncClients, syncModuleNow } from '@fmis/core/sync'
import { errorText, notifyError } from '@fmis/core/toast'
import { deviceAdoption, serialQueue, type CalcFieldsOf } from '../lib/calcSettings'
import { loadSpeciesSettings, saveSpeciesCalc } from '../lib/herds'
import type { HerdSpecies } from '../types'

export interface DeviceAdoption<T> {
  /** alter Schlüssel im localStorage */
  deviceKey: string
  kind: string
  /** Name des Satzes, z.B. «Milch gegen Futter» */
  label: string
  species: HerdSpecies
  defaults: T
  /** Werte aus dem alten Schlüssel; null = keine oder unlesbar */
  parse: (raw: string | null) => T | null
}

export const adoptedKey = (deviceKey: string) => `${deviceKey}_uebernommen`

const queue = serialQueue()
/** je Sitzung höchstens ein Versuch je alter Schlüssel: nie in einer Schleife */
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

async function adopt<T extends CalcFieldsOf<T>>(a: DeviceAdoption<T>, device: T): Promise<void> {
  if (!(await tiereSynced())) return
  const base = await loadSpeciesSettings()
  const d = deviceAdoption({ loaded: true, done: false, canWrite: true, kind: a.kind, baseRaw: base.get(a.species), device, defaults: a.defaults })
  if (d.write) await saveSpeciesCalc(a.species, a.kind, d.write as Record<string, unknown>, `${a.label}: Werte dieses Geräts übernommen`)
  if (d.done) {
    try {
      localStorage.setItem(adoptedKey(a.deviceKey), new Date().toISOString())
    } catch {
      // nächste Sitzung: Grundwert ist dann gesetzt, es bleibt bei «erledigt»
    }
  }
}

/** `a` muss gleich bleiben (useMemo), sonst wird bei jedem Zeichnen neu geprüft. `loaded`: Rechenwerte gelesen. */
export function useDeviceAdoption<T extends CalcFieldsOf<T>>(a: DeviceAdoption<T> | null, loaded: boolean): void {
  const canWrite = useHasPermission('tiere:herden:write')
  useEffect(() => {
    if (!a || !loaded || !canWrite || tried.has(a.deviceKey)) return
    if (readStore(adoptedKey(a.deviceKey))) return
    const device = a.parse(readStore(a.deviceKey))
    if (!device) return
    tried.add(a.deviceKey)
    queue(() => adopt(a, device)).catch((e) => notifyError(`${a.label}: Werte dieses Geräts nicht übernommen (${errorText(e)})`))
  }, [a, loaded, canWrite])
}

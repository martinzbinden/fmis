// Schwellen der Ausmerzliste: auf allen Geräten gleich, Grundwert der Tierart und Abweichung je Tiergruppe (Modul tiere,
// lib/calcSettings.ts); je Tier gelten die Werte seiner Gruppe, sonst der Grundwert (hooks/useCalcSet.ts).

import { DEFAULT_THRESHOLDS, type CullingThresholds } from './culling'
import type { Species } from './fertility'
import { normalizeWith, parseDeviceNumbers, type CalcSpec } from './calcSpec'

/** Gespeicherte Werte: endliche Zahlen (wie bisher im Gerät, auch negative). */
const acceptThreshold = (_key: string, v: unknown): boolean => typeof v === 'number' && Number.isFinite(v)

/** Bis 12.2026 lagen die Werte je Gerät unter diesem Schlüssel; nur noch für die einmalige Übernahme gelesen. */
export const deviceCullingKey = (moduleKey: string) => `${moduleKey}_culling_thresholds`

export function parseDeviceCulling(raw: string | null, species: Species): CullingThresholds | null {
  return parseDeviceNumbers(raw, DEFAULT_THRESHOLDS[species], () => true)
}

export const CULLING_SPEC: CalcSpec<CullingThresholds> = {
  kind: 'cullingThresholds',
  label: 'Schwellen der Ausmerzliste',
  defaults: DEFAULT_THRESHOLDS,
  accept: acceptThreshold,
  normalize: normalizeWith<CullingThresholds>(acceptThreshold),
  deviceKey: deviceCullingKey,
  parseDevice: parseDeviceCulling,
}

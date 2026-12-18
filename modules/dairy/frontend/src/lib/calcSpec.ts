// Beschreibung eines Satzes Rechenwerte des Moduls (Modul tiere, lib/calcSettings.ts): kind, Vorgaben je Tierart,
// Prüfung gespeicherter Werte und der alte Schlüssel im Gerät (bis 12.2026), aus dem die Werte einmal übernommen werden.
// Aufgelöst je Tier mit hooks/useCalcSet.ts, bearbeitet mit components/CalcPanel.tsx. Rein, ohne React.

import type { CalcAccept, CalcFieldsOf } from '@fmis/tiere/lib/calcSettings'
import type { Species } from './fertility'

export interface CalcSpec<T extends CalcFieldsOf<T>> {
  kind: string
  /** Name des Satzes (Titel, «Rückgängig») */
  label: string
  defaults: Record<Species, T>
  accept?: CalcAccept<T>
  /** Entwurf aus dem Editor bereinigen; unbrauchbare Felder aus `fallback` */
  normalize?: (draft: T, fallback: T) => T
  /** Hinweis zu einem unbrauchbaren Entwurf (✓ gesperrt) */
  invalid?: (draft: T) => string | null
  /** nur der Grundwert der Tierart (z.B. Zuchtziel), keine Abweichung je Gruppe */
  baseOnly?: boolean
  /** alter Schlüssel im Gerät (nur noch für die Übernahme gelesen) */
  deviceKey: (moduleKey: string, species: Species) => string
  /** Werte des Geräts aus dem alten Schlüssel; null = keine oder unlesbar */
  parseDevice: (raw: string | null, species: Species) => T | null
}

/** Endliche Zahl ab 0 (`min`), wie die alten Lader im Gerät es verlangten. */
export const acceptNumberFrom =
  (min: number, strict = false) =>
  (_key: string, v: unknown): boolean =>
    typeof v === 'number' && Number.isFinite(v) && (strict ? v > min : v >= min)

/** Entwurf: Felder, die `accept` nicht nimmt (leer, negativ), kommen aus `fallback`. */
export function normalizeWith<T extends CalcFieldsOf<T>>(accept: CalcAccept<T>) {
  return (draft: T, fallback: T): T => {
    const out = { ...draft }
    for (const k of Object.keys(fallback) as (keyof T & string)[]) if (!accept(k, out[k])) out[k] = fallback[k]
    return out
  }
}

/** Alter Gerätewert als JSON-Objekt; null = keiner oder unlesbar. */
export function parseDeviceObject(raw: string | null): Record<string, unknown> | null {
  if (raw == null) return null
  try {
    const v = JSON.parse(raw) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Alter Gerätewert mit nur Zahlenfeldern: jedes Feld, das als Zahl `ok` ist, ersetzt die Vorgabe (wie die alten Lader:
 * Text «3» gilt als 3). */
export function parseDeviceNumbers<T extends Record<keyof T, number>>(raw: string | null, defaults: T, ok: (v: number) => boolean, round = false): T | null {
  const v = parseDeviceObject(raw)
  if (!v) return null
  const out = { ...defaults }
  for (const k of Object.keys(out) as (keyof T & string)[]) {
    const n = Number(v[k])
    if (v[k] != null && Number.isFinite(n) && ok(n)) (out as Record<string, number>)[k] = round ? Math.round(n) : n
  }
  return out
}

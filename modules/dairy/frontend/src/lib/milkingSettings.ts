// Einstellungen der Milchwägung (Profil-Menü → Einstellungen, pages/Milchwaegung.tsx): Schrittweite der Knöpfe + und −, Sprung beim
// Gedrückthalten, Plätze je Bank, Hervorheben. Je Gerät gemerkt (localStorage). Die Grenzen der Ampel sind Wägeregeln je
// Tiergruppe (Modul tiere, lib/milkRules.ts), auf allen Geräten gleich; ältere Werte lightFrom/lightTo hier gelten nicht mehr.

import { useSyncExternalStore } from 'react'
import type { Species } from './fertility'

export interface MilkingSettings {
  /** kg je Antippen von + oder − */
  step: number
  /** kg je Wiederholung beim Gedrückthalten */
  holdStep: number
  /** Plätze je Bank */
  capacity: number
  /** Merklisten, deren Tiere in der Tabelle hervorgehoben werden (IDs; leer = keine) */
  highlightLists: string[]
}

export type MilkingNumKey = 'step' | 'holdStep' | 'capacity'
const NUM_KEYS: MilkingNumKey[] = ['step', 'holdStep', 'capacity']
/** ganze Zahlen */
export const INT_KEYS: MilkingNumKey[] = ['capacity']

export const DEFAULT_MILKING: Record<Species, MilkingSettings> = {
  sheep: { step: 0.1, holdStep: 0.2, capacity: 12, highlightLists: [] },
  cattle: { step: 0.1, holdStep: 1, capacity: 12, highlightLists: [] },
}

const listeners = new Set<() => void>()
const cache = new Map<string, MilkingSettings>()
const key = (moduleKey: string) => `${moduleKey}_milking_settings`

export function readMilkingSettings(moduleKey: string, species: Species): MilkingSettings {
  const hit = cache.get(moduleKey)
  if (hit) return hit
  const out: MilkingSettings = { ...DEFAULT_MILKING[species], highlightLists: [] }
  try {
    const raw = JSON.parse(localStorage.getItem(key(moduleKey)) ?? 'null') as Partial<Record<keyof MilkingSettings, unknown>> | null
    if (raw) {
      for (const k of NUM_KEYS) {
        const v = Number(raw[k])
        if (raw[k] != null && Number.isFinite(v) && v > 0) out[k] = k === 'capacity' ? Math.min(60, Math.round(v)) : INT_KEYS.includes(k) ? Math.round(v) : v
      }
      if (Array.isArray(raw.highlightLists)) out.highlightLists = raw.highlightLists.filter((x): x is string => typeof x === 'string')
    }
  } catch {
    // Vorgaben
  }
  cache.set(moduleKey, out)
  return out
}

export function saveMilkingSettings(moduleKey: string, s: MilkingSettings): void {
  cache.set(moduleKey, s)
  try {
    localStorage.setItem(key(moduleKey), JSON.stringify(s))
  } catch {
    // nur bis zum Neuladen
  }
  listeners.forEach((l) => l())
}

export function useMilkingSettings(moduleKey: string, species: Species): MilkingSettings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => readMilkingSettings(moduleKey, species),
  )
}

/** Auf 0.01 kg runden (Gleitkomma). */
export const roundKg = (v: number) => Math.round(v * 100) / 100

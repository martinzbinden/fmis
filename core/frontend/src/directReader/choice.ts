// Weg zum Ohrmarken-Lesegerät, je Gerät (Handy, PC) gewählt: über den Server im Hofnetz (Vorgabe) oder direkt über
// Bluetooth bzw. das Hilfsprogramm auf demselben Gerät (connection.ts). Auswahl: TagReaderWayDialog.tsx.

import { useSyncExternalStore } from 'react'

export type ReaderWay = 'server' | 'bluetooth' | 'wlan'
/** Wege ohne Server */
export type DirectWay = Exclude<ReaderWay, 'server'>

export const WAY_LABEL: Record<ReaderWay, string> = { server: 'Hofnetz', bluetooth: 'Bluetooth', wlan: 'WLAN direkt' }

const KEY = 'fmis_reader_way'
const listeners = new Set<() => void>()
/** nur wenn der Browser nichts speichern lässt: gilt bis zum Neuladen */
let unsaved: ReaderWay | null = null

const isWay = (v: unknown): v is ReaderWay => v === 'server' || v === 'bluetooth' || v === 'wlan'

export function getReaderWay(): ReaderWay {
  if (unsaved) return unsaved
  try {
    const v = localStorage.getItem(KEY)
    return isWay(v) ? v : 'server'
  } catch {
    return 'server'
  }
}

export function setReaderWay(way: ReaderWay): void {
  try {
    if (way === 'server') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, way)
    unsaved = null
  } catch {
    unsaved = way
  }
  listeners.forEach((l) => l())
}

export function subscribeReaderWay(cb: () => void): () => void {
  listeners.add(cb)
  // in einem anderen Tab geändert
  if (typeof window !== 'undefined') window.addEventListener?.('storage', cb)
  return () => {
    listeners.delete(cb)
    if (typeof window !== 'undefined') window.removeEventListener?.('storage', cb)
  }
}

export function useReaderWay(): ReaderWay {
  return useSyncExternalStore(subscribeReaderWay, getReaderWay)
}

/** Kann dieser Browser Bluetooth-Seriell (Web Serial)? Ob das Gerät wirklich Bluetooth hat, zeigt erst das Verbinden. */
export function bluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator
}

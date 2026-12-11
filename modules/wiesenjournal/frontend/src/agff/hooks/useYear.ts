import { useCallback, useSyncExternalStore } from 'react'
import { JAHR_KEY, lokal } from '../lib/speicher'

// Gewählte Saison (Jahr) — pro Gerät gemerkt, für alle Seiten gleich.
const KEY = JAHR_KEY
const listeners = new Set<() => void>()

function read(): number {
  try {
    const v = Number(lokal.getItem(KEY))
    if (v > 2000 && v < 2100) return v
  } catch {
    // ohne localStorage: laufendes Jahr
  }
  return new Date().getFullYear()
}

export function useYear(): [number, (y: number) => void] {
  const year = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    read,
    read,
  )
  const set = useCallback((y: number) => {
    try {
      lokal.setItem(KEY, String(y))
    } catch {
      // nur für diese Sitzung
    }
    listeners.forEach((l) => l())
  }, [])
  return [year, set]
}

// Breiter Bildschirm (ab 1024 px, Tailwind «lg»): Parzellen links, Steckbrief rechts (Skizze B6). Folgt dem Fenster.
import { useEffect, useState } from 'react'

export const BREIT = '(min-width: 1024px)'

const passt = (q: string) => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches

export function useBreit(q = BREIT): boolean {
  const [breit, setBreit] = useState(() => passt(q))
  useEffect(() => {
    const m = window.matchMedia?.(q)
    if (!m) return
    const neu = () => setBreit(m.matches)
    neu()
    m.addEventListener('change', neu)
    return () => m.removeEventListener('change', neu)
  }, [q])
  return breit
}

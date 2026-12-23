import { useEffect, useRef, useState, type RefObject } from 'react'

/** Breite des Elements in px: Grafiken zeichnen damit 1:1 in Pixeln, die Schrift wird nie skaliert. */
export function useWidth<T extends HTMLElement>(initial: number): [RefObject<T>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(initial)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const x = Math.round(el.getBoundingClientRect().width)
      if (x > 0) setW(x)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

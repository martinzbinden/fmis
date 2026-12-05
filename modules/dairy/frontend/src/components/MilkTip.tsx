import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Kleine Sprechblase per Antippen (title-Attribute zeigen am Handy nichts). Verschwindet beim Tippen daneben, Scrollen
 * oder mit Esc. Die Blase liegt fixiert über der Seite, damit scrollende Tabellen sie nicht abschneiden. */
export default function MilkTip({ text, children, className = '' }: { text: string; children: ReactNode; className?: string }) {
  const btn = useRef<HTMLButtonElement>(null)
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null)

  useEffect(() => {
    if (!pos) return
    const close = () => setPos(null)
    const down = (e: PointerEvent) => {
      if (btn.current?.contains(e.target as Node)) return // der Knopf schaltet selbst um
      close()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('pointerdown', down, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      document.removeEventListener('keydown', key)
    }
  }, [pos])

  function toggle() {
    if (pos) return setPos(null)
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const W = 256
    const left = Math.max(8, Math.min(r.left + r.width / 2 - W / 2, window.innerWidth - W - 8))
    // unterhalb, bei wenig Platz darüber
    setPos(r.bottom + 90 > window.innerHeight ? { left, bottom: window.innerHeight - r.top + 4 } : { left, top: r.bottom + 4 })
  }

  return (
    <>
      <button type="button" ref={btn} onClick={toggle} aria-label={text} aria-expanded={!!pos} className={className}>
        {children}
      </button>
      {pos && (
        <span role="tooltip" style={{ position: 'fixed', left: pos.left, top: pos.top, bottom: pos.bottom, width: 256 }} className="z-50 rounded-lg bg-gray-900 px-3 py-2 text-sm text-white shadow-lg">
          {text}
        </span>
      )}
    </>
  )
}

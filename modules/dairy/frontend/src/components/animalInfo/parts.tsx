import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import ChartTip from '@fmis/core/ChartTip'
import type { IndexInfo, Tone } from '../../lib/animalSummary'
import { TREND_ARROW } from '../../lib/lactationTrend'

/** Grösse der Bausteine: 'full' = Tier-Info, 'card' = kleinere Fassung für die Gruppenkarten */
export type BlockSize = 'full' | 'card'

export const TONE_TEXT: Record<Tone, string> = { good: 'text-green-700', bad: 'text-red-700', info: 'text-sky-800', unsure: 'text-gray-700', neutral: 'text-gray-900' }

/** Weisser Abschnitt der Zusammenfassung */
export function Block({ children, label, className = '' }: { children: ReactNode; label: string; className?: string }) {
  return (
    <section aria-label={label} className={`min-w-0 rounded-lg bg-white px-3 py-1.5 shadow-sm ${className}`}>
      {children}
    </section>
  )
}

/** Aufgeklappter Abschnitt unter einer Leiste: rückt ins Bild, auch wenn sein Inhalt erst kurz danach geladen ist. */
export function Panel({ id, children }: { id: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const show = () => el.scrollIntoView({ block: 'nearest' })
    show()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(show)
    ro.observe(el)
    const stop = () => ro.disconnect()
    const t = window.setTimeout(stop, 1200)
    // wer selbst scrollt oder tippt, behält die Stelle
    window.addEventListener('pointerdown', stop, { once: true })
    window.addEventListener('wheel', stop, { once: true, passive: true })
    return () => {
      stop()
      window.clearTimeout(t)
      window.removeEventListener('pointerdown', stop)
      window.removeEventListener('wheel', stop)
    }
  }, [])
  return (
    // Abstand unten: das feste Fussmenü verdeckt sonst das Ende
    <div ref={ref} id={id} className="scroll-mb-24 scroll-mt-16 space-y-1.5">
      {children}
    </div>
  )
}

/** Link auf einen Abschnitt der Tierseite (Tippziel 44 px) */
export function MoreLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700">
      {children} ›
    </Link>
  )
}

export const TREND_CLASS = { steigend: 'text-green-700', stabil: 'text-gray-600', fallend: 'text-red-700' } as const

/** «Index 108 ↗»; Antippen zeigt Index Zellzahl, Vergleich mit Gleichaltrigen und Tendenz */
export function IndexChip({ index }: { index: IndexInfo }) {
  return (
    <ChartTip data={index.tip} className="relative inline-flex shrink-0 items-baseline gap-1 text-sm text-gray-600 before:absolute before:-inset-2">
      Index <b className={`text-lg leading-tight tabular-nums ${TONE_TEXT[index.tone]}`}>{index.value ?? '–'}</b>
      {index.trend && (
        <span aria-hidden className={`text-lg font-bold leading-none ${TREND_CLASS[index.trend]}`}>
          {TREND_ARROW[index.trend]}
          {'\uFE0E'}
        </span>
      )}
    </ChartTip>
  )
}

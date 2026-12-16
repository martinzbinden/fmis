import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { chartTipLabel, placeTip, type ChartTipData } from './chartTip'

export type { ChartTipData, ChartTipRow } from './chartTip'

/** Minigrafik mit Info-Tafel: Titel und die wichtigsten Zahlen als Zeilen «Bezeichnung – Wert».
 * Maus: beim Überfahren, weg beim Verlassen. Finger: Antippen öffnet und schliesst, Antippen daneben, Scrollen oder Esc
 * schliesst; der Tipp geht nicht an umgebende Elemente weiter (Karte klappt nicht auf). Tastatur: fokussierbar.
 * Die Tafel liegt per Portal fixiert über allem (auch Dialogen) und immer ganz im Bild.
 * `hoverOnly`: nur Maus-Überfahren, kein eigener Knopf; Tipp und Tastatur gehören dem umgebenden Element (dessen
 * Beschriftung sollte dann die Zahlen nennen, siehe `chartTipLabel`). */
export default function ChartTip({ data, children, className = '', hoverOnly = false }: { data: ChartTipData; children: ReactNode; className?: string; hoverOnly?: boolean }) {
  const anchor = useRef<HTMLElement | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const pointer = useRef<string | null>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const id = useId()
  const label = chartTipLabel(data)

  useLayoutEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    const a = anchor.current?.getBoundingClientRect()
    const p = panel.current
    if (!a || !p) return
    setPos(placeTip(a, { width: p.offsetWidth, height: p.offsetHeight }, { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight }))
  }, [open, label])

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const down = (e: PointerEvent) => {
      if (anchor.current?.contains(e.target as Node)) return // der Knopf schaltet selbst um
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
  }, [open])

  const tip = open
    ? createPortal(
        <div
          ref={panel}
          id={id}
          role="tooltip"
          style={{ position: 'fixed', left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
          className="pointer-events-none z-[2100] w-max max-w-[min(18rem,calc(100vw-16px))] rounded-lg bg-gray-900 px-3 py-2 text-sm text-white shadow-lg"
        >
          <div className="mb-1 font-semibold">{data.title}</div>
          {data.rows.length > 0 && (
            <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5">
              {data.rows.map((r, i) => (
                <div key={i} className="contents">
                  <dt className="text-gray-300">{r.label}</dt>
                  <dd className="text-right font-semibold tabular-nums">{r.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {data.note && <p className="mt-1 text-xs text-gray-300">{data.note}</p>}
        </div>,
        document.body,
      )
    : null

  const hover = {
    onPointerEnter: (e: React.PointerEvent) => e.pointerType === 'mouse' && setOpen(true),
    onPointerLeave: (e: React.PointerEvent) => e.pointerType === 'mouse' && setOpen(false),
  }

  if (hoverOnly)
    return (
      // title="": kein Browser-Tooltip umgebender Elemente über der Grafik
      <span ref={anchor} title="" className={className} {...hover}>
        {children}
        {tip}
      </span>
    )

  return (
    <button
      ref={(el) => {
        anchor.current = el
      }}
      type="button"
      title=""
      aria-label={label}
      aria-expanded={open}
      className={`cursor-help ${className}`}
      {...hover}
      onPointerDown={(e) => {
        pointer.current = e.pointerType
      }}
      onClick={(e) => {
        // nicht an die Karte oder die Zeile weitergeben (aufklappen, Zeile öffnen)
        e.stopPropagation()
        const mouse = pointer.current === 'mouse'
        pointer.current = null
        setOpen((o) => (mouse ? true : !o))
      }}
      onFocus={(e) => {
        let keyboard = false
        try {
          keyboard = e.currentTarget.matches(':focus-visible')
        } catch {
          // ältere Browser: nur per Tipp/Maus
        }
        if (keyboard) setOpen(true)
      }}
      onBlur={() => setOpen(false)}
    >
      {children}
      {tip}
    </button>
  )
}

// Blatt von unten über einer bildschirmfüllenden Karte (Handy) und seine Bausteine: Abschnitt, Auswahl, Zeile mit
// Häkchen, Knopf. Das Blatt ist nicht modal: die Karte darüber bleibt sichtbar, verschiebbar und folgt jeder Änderung.

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { currentPanel } from '../headerPanel'

/** Nur ein Blatt aufs Mal: ein neues schliesst das offene. */
const SHEET_EVENT = 'fmis-map-sheet'

/** Schliessen mit ✕, Escape oder Antippen der Karte (Ziehen und die Knöpfe der Karte schliessen nicht). */
export default function MapSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const titleId = useId()
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    box.current?.focus({ preventScroll: true })
    const token = {}
    window.dispatchEvent(new CustomEvent(SHEET_EVENT, { detail: token }))
    const onOther = (e: Event) => {
      if ((e as CustomEvent).detail !== token) close.current()
    }
    const onKey = (e: KeyboardEvent) => {
      // ein Dialog oder Seitenfenster darüber zuerst
      if (e.key !== 'Escape' || e.defaultPrevented || currentPanel() != null || document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      close.current()
    }
    let down: { x: number; y: number } | null = null
    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY }
    }
    // vor Leaflet abfangen, sonst öffnet derselbe Tipp die Parzelle darunter
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element | null
      if (!t?.closest?.('.leaflet-container') || t.closest('.leaflet-control')) return
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) return
      e.stopPropagation()
      e.preventDefault()
      close.current()
    }
    window.addEventListener(SHEET_EVENT, onOther)
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener(SHEET_EVENT, onOther)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('click', onClick, true)
      // Fokus zurück zum Knopf, ausser ein anderes Blatt oder ein Dialog hat ihn übernommen
      if (previous && document.contains(previous) && !document.activeElement?.closest('[role="dialog"]')) previous.focus({ preventScroll: true })
    }
  }, [])

  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      tabIndex={-1}
      className="map-sheet fixed inset-x-0 bottom-0 z-[1800] mx-auto flex max-w-xl flex-col rounded-t-2xl bg-white shadow-[0_-4px_24px_rgba(0,0,0,0.3)] outline-none"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b py-1 pl-4 pr-1">
        <h2 id={titleId} className="min-w-0 truncate text-lg font-bold text-gray-800">
          {title}
        </h2>
        <button type="button" onClick={onClose} aria-label={`${title} schliessen`} className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-2xl leading-none text-gray-600 active:bg-gray-100">
          ✕
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3">{children}</div>
    </div>
  )
}

export function MapSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-gray-600">{title}</h3>
      {children}
    </section>
  )
}

/** Eine von mehreren Möglichkeiten; ein Tipp wählt, die Karte folgt sofort. */
export function MapChoice<T extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-2 gap-2">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={`min-h-12 rounded-xl border-2 px-3 py-1.5 text-base font-medium leading-tight ${value === key ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-800 active:bg-gray-100'}`}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

/** Liste von MapToggle-Zeilen */
export function MapRows({ children }: { children: ReactNode }) {
  return <div className="divide-y rounded-xl border border-gray-300">{children}</div>
}

/** Zeile mit Häkchen: Name, bei Bedarf ein kurzer Satz; die ganze Zeile ist antippbar. */
export function MapToggle({ checked, onChange, label, hint, children }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: ReactNode; /** Zusatz, solange eingeschaltet */ children?: ReactNode }) {
  return (
    <div>
      <label className="flex min-h-12 w-full cursor-pointer select-none items-center gap-3 px-3 py-2 active:bg-gray-50">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-6 w-6 shrink-0 accent-brand-700" />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-medium leading-tight text-gray-900">{label}</span>
          {hint && <span className="mt-0.5 block text-sm leading-snug text-gray-600">{hint}</span>}
        </span>
      </label>
      {checked && children && <div className="px-3 pb-3">{children}</div>}
    </div>
  )
}

/** Klassen für Knöpfe und Links im Blatt (volle Breite, 48 px) */
export const mapSheetButton = 'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-3 py-2 text-center text-base font-medium text-gray-800 active:bg-gray-100 disabled:opacity-50'

/** Abschnitt «Hintergrund»: Kartenbild und Sprung auf den ganzen Betrieb (schliesst das Blatt, damit man ihn sieht). */
export function MapBackground<T extends string>({ layers, value, onChange, onShowAll }: { layers: Record<T, { label: string }>; value: T; onChange: (v: T) => void; onShowAll?: () => void }) {
  return (
    <MapSection title="Hintergrund">
      <MapChoice label="Hintergrund" value={value} onChange={onChange} options={(Object.keys(layers) as T[]).map((k) => [k, layers[k].label] as const)} />
      {onShowAll && (
        <button type="button" onClick={onShowAll} className={mapSheetButton}>
          Gesamtbetrieb zeigen
        </button>
      )}
    </MapSection>
  )
}

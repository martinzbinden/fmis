import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

export interface ExportChoice {
  key: string
  label: string
  onSelect: () => Promise<void> | void
}

/** Geteilter Knopf: links der häufigste Export, rechts ▾ mit weiteren. Das Menü klappt im Fluss darunter auf (nicht
 * schwebend), damit es in einem Dialog am Handy nicht abgeschnitten wird. Schliesst bei Auswahl, Tipp daneben und
 * Esc (ohne den Dialog darum zu schliessen). Während eines Exports sind beide Teile gesperrt. Fehler meldet der Aufrufer. */
export default function ExportSplitButton({
  label,
  onPrimary,
  choices,
  disabled = false,
  busyLabel = 'erstellt …',
  menuLabel = 'Weitere Exporte',
}: {
  label: ReactNode
  onPrimary: () => Promise<void> | void
  choices: ExportChoice[]
  disabled?: boolean
  busyLabel?: string
  menuLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const arrow = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const off = disabled || busy

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    // Esc in der Einfangphase: schliesst nur das Menü, nicht den Dialog darum
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      setOpen(false)
      arrow.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc, true)
    if (window.matchMedia?.('(pointer: fine)').matches) root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc, true)
    }
  }, [open])

  async function run(fn: () => Promise<void> | void) {
    setOpen(false)
    setBusy(true)
    try {
      await fn()
    } catch {
      // die Meldung zeigt der Aufrufer
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!open || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])]
    if (items.length === 0) return
    e.preventDefault()
    const i = items.indexOf(document.activeElement as HTMLElement)
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length
    items[next].focus()
  }

  return (
    <div ref={root} onKeyDown={onKeyDown}>
      <div className="flex">
        <button type="button" onClick={() => void run(onPrimary)} disabled={off} aria-busy={busy} className="min-h-12 min-w-0 flex-1 rounded-l-lg bg-brand-700 px-3 font-semibold text-white disabled:opacity-50">
          {busy ? busyLabel : label}
        </button>
        <button
          ref={arrow}
          type="button"
          onClick={() => setOpen((o) => !o)}
          disabled={off}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          aria-label={menuLabel}
          title={menuLabel}
          className={`grid min-h-12 w-12 shrink-0 place-items-center rounded-r-lg border-l border-white/40 text-lg font-semibold text-white disabled:opacity-50 ${open ? 'bg-brand-900' : 'bg-brand-700'}`}
        >
          <span aria-hidden>▾</span>
        </button>
      </div>
      {open && (
        <div id={menuId} role="menu" aria-label={menuLabel} className="mt-1 overflow-hidden rounded-lg border-2 border-gray-300 bg-white py-1 shadow-md">
          {choices.map((c) => (
            <button
              key={c.key}
              type="button"
              role="menuitem"
              onClick={() => void run(c.onSelect)}
              className="flex min-h-12 w-full items-center px-3 text-left text-sm text-gray-900 outline-none focus-visible:bg-gray-100 active:bg-gray-100"
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

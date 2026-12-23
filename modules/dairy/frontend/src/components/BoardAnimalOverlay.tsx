import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import AnimalTag from '@fmis/core/AnimalTag'
import { useHerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import type { BoardCard } from '../lib/board'
import { infoLinkTarget, type Neighbors } from '../lib/boardNeighbors'
import { fmtAge, localTodayIso } from '../lib/format'
import { speciesOf } from '../lib/species'
import AnimalSheet from './animalInfo/AnimalSheet'
import { useInfoData } from './animalInfo/useInfoData'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const ICON = 'grid h-11 w-11 shrink-0 place-items-center rounded-lg text-2xl leading-none text-gray-800 active:bg-gray-200 disabled:opacity-30'

/** Tier-Info bildschirmgross über dem Dashboard (Karte angetippt). Das Dashboard bleibt dahinter, wie es ist. Bleibt nach
 * dem ersten Öffnen eingehängt (`animalId` null = geschlossen), damit die Daten nicht jedes Mal neu geladen werden.
 * Liegt über Kopfzeile und Fussmenü (z-20) und unter den Dialogen (Kern-Modal z-2000, im Blatt geöffnet darum davor). */
export default function BoardAnimalOverlay({
  moduleKey,
  animalId,
  card,
  columnTitle,
  neighbors,
  draftTo,
  details,
  linkTo,
  onShow,
  onClose,
  onGroupChanged,
}: {
  moduleKey: string
  animalId: string | null
  /** Karte des Tiers (nicht für abgegangene): Kopf, bis die Daten da sind */
  card: BoardCard | undefined
  columnTitle: string | null
  neighbors: Neighbors
  /** Entwurf im Dashboard: Name der Zielgruppe */
  draftTo: string | null
  /** weitere Werte der Karte, die nicht im Blatt stehen (components/CardDetails.tsx) */
  details: ReactNode
  /** Adresse des Blatts mit einem anderen Tier */
  linkTo: (animalId: string) => string
  onShow: (animalId: string) => void
  onClose: () => void
  onGroupChanged: () => void
}) {
  const species = speciesOf(moduleKey)
  const open = animalId != null
  const data = useInfoData(moduleKey, species, open)
  const calc = useHerdCalc({ members: true })
  const box = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  // etwas eingegeben: ein Tipp daneben schliesst nicht mehr (wie Kern-Modal)
  const edited = useRef(false)

  // Seite dahinter nicht scrollen, Fokus ins Blatt und danach zurück auf die Karte
  const last = useRef(animalId)
  if (animalId) last.current = animalId
  useEffect(() => {
    if (!open) return
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const from = document.activeElement
    box.current?.focus({ preventScroll: true })
    return () => {
      document.body.style.overflow = overflow
      const cards = [...document.querySelectorAll<HTMLElement>('[data-card]')].filter((c) => c.dataset.card === last.current)
      const own = cards.find((c) => c.contains(from)) ?? cards[0]
      const target = own?.querySelector<HTMLElement>('[data-open-info]') ?? (from instanceof HTMLElement && from.isConnected ? from : null)
      target?.focus({ preventScroll: true })
    }
  }, [open])
  // anderes Tier: oben beginnen
  useLayoutEffect(() => {
    edited.current = false
    if (scroll.current) scroll.current.scrollTop = 0
    // der angetippte Link oder Knopf kann mit dem alten Blatt verschwunden sein
    if (animalId && box.current && !box.current.contains(document.activeElement)) box.current.focus({ preventScroll: true })
  }, [animalId])

  if (!animalId) return null

  const ctx = data?.context.get(animalId)
  const { position, total, prev, next } = neighbors

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      // offene Info-Tafel (ChartTip) schliesst sich zuerst selbst
      if (document.querySelector('[role="tooltip"]')) return
      e.stopPropagation()
      onClose()
    } else if (e.key === 'Tab' && box.current) {
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null)
      const active = document.activeElement
      if (!items.length) return
      if (e.shiftKey && (active === items[0] || active === box.current)) {
        e.preventDefault()
        items[items.length - 1].focus()
      } else if (!e.shiftKey && active === items[items.length - 1]) {
        e.preventDefault()
        items[0].focus()
      }
    }
  }

  // Links zu Verwandten (Mutter, Lämmer) wechseln das Tier im Blatt, ohne neuen Verlaufseintrag
  function onLink(e: MouseEvent) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null
    const id = a && infoLinkTarget(a.href, window.location.href)
    if (!id) return
    e.preventDefault()
    e.stopPropagation()
    onShow(id)
  }

  return (
    // !m-0: der Abstand der Seite (space-y) verschöbe die Fläche
    <div
      className="fixed inset-0 z-[1500] !m-0 flex justify-center bg-black/40 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !edited.current) onClose()
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={`Tier-Info${columnTitle ? `, ${columnTitle}` : ''}`}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onInput={() => (edited.current = true)}
        onClickCapture={onLink}
        // feste Höhe am PC: ‹ › bleiben beim Blättern an derselben Stelle
        className="flex h-full w-full flex-col overflow-hidden bg-gray-100 pt-[env(safe-area-inset-top,0px)] outline-none sm:h-[min(100%,54rem)] sm:max-w-lg sm:rounded-xl sm:shadow-2xl"
      >
        <div className="flex shrink-0 items-center gap-1 border-b border-gray-300 bg-white px-1.5 py-1">
          <button type="button" onClick={onClose} aria-label="Zurück zu den Karten" title="Schliessen (Esc)" className={ICON}>
            ←
          </button>
          <p className="min-w-0 flex-1 text-sm font-semibold leading-tight text-gray-800" aria-live="polite">
            {columnTitle && <span className="block truncate">{columnTitle}</span>}
            {position != null && (
              <span className="block text-xs font-normal tabular-nums text-gray-600">
                {position} / {total}
              </span>
            )}
          </p>
          {(position != null || prev || next) && (
            <>
              <button type="button" onClick={() => prev && onShow(prev)} disabled={!prev} aria-label="Vorheriges Tier der Spalte" className={ICON}>
                ‹
              </button>
              <button type="button" onClick={() => next && onShow(next)} disabled={!next} aria-label="Nächstes Tier der Spalte" className={ICON}>
                ›
              </button>
            </>
          )}
        </div>
        <div ref={scroll} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain px-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-1.5">
          {draftTo && (
            <p className="rounded-lg border-2 border-dashed border-amber-500 bg-amber-100 px-3 py-1 text-sm font-medium text-amber-950">
              → {draftTo} (Entwurf) <span className="font-normal">im Dashboard geplant, noch nicht gespeichert</span>
            </p>
          )}
          {data && ctx ? (
            <AnimalSheet key={animalId} moduleKey={moduleKey} ctx={ctx} data={data} calc={calc} infoLink={linkTo} onGroupChanged={onGroupChanged} />
          ) : (
            <>
              {card && (
                <header className="flex items-center justify-between gap-2 rounded-lg bg-gray-900 px-3 py-2 text-white">
                  <h1 className="min-w-0 text-xl font-bold leading-tight">
                    <AnimalTag animal={{ lauf_nr: card.laufNr, ear_tag: card.earTag, name: card.name }} />
                  </h1>
                  <span className="shrink-0 text-xs tabular-nums text-gray-100">{fmtAge(card.birthDate, localTodayIso())}</span>
                </header>
              )}
              <p role="status" className="py-6 text-center text-gray-600">
                {data ? 'Dieses Tier ist nicht im Bestand.' : 'Lädt…'}
              </p>
            </>
          )}
          {details && <MoreValues key={`mehr-${animalId}`}>{details}</MoreValues>}
        </div>
      </div>
    </div>
  )
}

/** Weitere Werte der Karte, zugeklappt unter der Tier-Info */
function MoreValues({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const reveal = useCallback((el: HTMLDivElement | null) => el?.scrollIntoView({ block: 'nearest' }), [])
  return (
    <section className="rounded-lg bg-white shadow-sm">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-11 w-full items-center justify-between px-3 text-left text-sm font-medium text-gray-800">
        Geldbilanz, Empfehlung, Kennzahlen <span aria-hidden>{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div ref={reveal} className="px-3 pb-2 text-sm">
          {children}
        </div>
      )}
    </section>
  )
}

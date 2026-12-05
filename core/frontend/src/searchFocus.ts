// Suchfelder am Handy: sobald ein Suchfeld aktiv ist, steht es ganz oben am Bildschirm, und die Treffer
// nutzen den Platz zwischen Feld und Bildschirmtastatur (wie die Suche in den Android-Einstellungen).
// - Suchfelder mit Trefferliste (Suche über alles, Tierauswahl, SearchPick): SearchOverlay.tsx (Vollbild, Höhe =
//   sichtbarer Bereich über der Tastatur).
// - Filter, bei denen die Treffer die Seite selbst sind: scrollFieldToTop() (Feld unter die Kopfzeile scrollen).
// - fillHeight()/useFillHeight(): eine Liste füllt die Höhe bis zum festen Fussbereich.
// Am PC (breit, feiner Zeiger) bleibt alles wie bisher. Die reinen Teile sind in searchFocus.test.ts geprüft.

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { FOOTER_SLOT_ID } from './FooterBar'

/** Unter dieser Fensterbreite (px) gilt «Handy» (entspricht Tailwind `md`). */
export const PHONE_MAX_WIDTH = 768

/** Soll das Suchfeld bei Fokus nach oben? Schmales Fenster oder Touch-Bedienung (grober Zeiger). */
export function overlayWanted(env: { width: number; coarse: boolean }): boolean {
  return env.width < PHONE_MAX_WIDTH || env.coarse
}

export function overlayWantedNow(): boolean {
  if (typeof window === 'undefined') return false
  return overlayWanted({ width: window.innerWidth, coarse: !!window.matchMedia?.('(pointer: coarse)').matches })
}

/** Lage und Höhe des Vollbild-Suchfensters: genau der sichtbare Bereich (über der Tastatur). `offsetTop` fängt iOS ab,
 * wo die Tastatur die Seite verschiebt statt zu verkleinern. */
export function overlayBox(vv: { height: number; offsetTop: number } | null | undefined, innerHeight: number): { top: number; height: number } {
  const height = vv && vv.height > 0 ? vv.height : innerHeight
  return { top: Math.max(0, Math.round(vv?.offsetTop ?? 0)), height: Math.max(0, Math.round(height)) }
}

/** Ist das ein Texteingabefeld (das die Tastatur öffnet)? Knöpfe und Kontrollkästchen daneben zählen nicht. */
export function isTextEntry(el: { tagName?: string; type?: string } | null | undefined): boolean {
  if (!el?.tagName) return false
  const tag = el.tagName.toLowerCase()
  if (tag === 'textarea') return true
  if (tag !== 'input') return false
  return !['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'range', 'color', 'image', 'hidden'].includes((el.type ?? 'text').toLowerCase())
}

/** Höhe einer Liste von ihrer Oberkante bis zur Grenze (Fussbereich bzw. Unterkante des sichtbaren Bereichs). */
export function fillHeight({ top, limit, gap = 8, min = 160 }: { top: number; limit: number; gap?: number; min?: number }): number {
  return Math.max(min, Math.floor(limit - top - gap))
}

/** Um wie viele Pixel muss die Seite scrollen, damit die Oberkante des Felds unter der Kopfzeile steht? */
export function scrollDelta(fieldTop: number, headerBottom: number, gap = 8): number {
  return Math.round(fieldTop - Math.max(0, headerBottom) - gap)
}

function headerBottom(): number {
  const h = document.querySelector<HTMLElement>('[data-app-header]')
  return Math.max(0, Math.round(h?.getBoundingClientRect().bottom ?? 0))
}

/** Filterfeld, dessen Treffer die Seite selbst sind: beim Fokus (nur Handy) unter die Kopfzeile scrollen. Die
 * Tastatur verkleinert den sichtbaren Bereich erst nach dem Fokus; darum einmal gleich und einmal nach dem
 * ersten Grössenwechsel (höchstens 700 ms) nachführen. Als `onFocus` am Feld oder am Umschlag verwenden. */
export function scrollFieldToTop(el: Element | null | undefined): void {
  if (!el || typeof window === 'undefined' || !overlayWantedNow()) return
  const run = () => {
    const d = scrollDelta(el.getBoundingClientRect().top, headerBottom())
    if (Math.abs(d) > 2) window.scrollBy({ top: d, behavior: 'auto' })
  }
  run()
  const vv = window.visualViewport
  if (!vv) return
  const again = () => {
    vv.removeEventListener('resize', again)
    clearTimeout(timer)
    const a = document.activeElement
    if (document.contains(el) && a && (a === el || el.contains(a))) run()
  }
  const timer = setTimeout(() => vv.removeEventListener('resize', again), 700)
  vv.addEventListener('resize', again)
}

/** `onFocus` für Filterfelder: `<input onFocus={filterFocus} …/>` (Fokus auf Knöpfe wird ignoriert). */
export function filterFocus(e: { target: EventTarget | null; currentTarget: EventTarget | null }): void {
  const t = e.target as HTMLElement | null
  if (isTextEntry(t as { tagName?: string; type?: string } | null)) scrollFieldToTop(t)
}

export interface SearchOverlayControl {
  active: boolean
  /** Feld wurde aktiv: Vollbild, falls Handy */
  activate: () => void
  /** zurück zur normalen Ansicht (✕, Esc, Treffer gewählt) */
  close: () => void
}

export function useSearchOverlay(): SearchOverlayControl {
  const [active, setActive] = useState(false)
  const activate = useCallback(() => {
    if (overlayWantedNow()) setActive(true)
  }, [])
  const close = useCallback(() => setActive(false), [])
  return { active, activate, close }
}

/** Sichtbarer Bereich (visualViewport) solange `enabled`: folgt Tastatur und Verschiebung. */
export function useVisualViewportBox(enabled: boolean): { top: number; height: number } {
  const read = () => overlayBox(window.visualViewport, window.innerHeight)
  const [box, setBox] = useState(() => (typeof window === 'undefined' ? { top: 0, height: 0 } : read()))
  useLayoutEffect(() => {
    if (!enabled) return
    const update = () => setBox((b) => {
      const n = read()
      return n.top === b.top && n.height === b.height ? b : n
    })
    update()
    const vv = window.visualViewport
    vv?.addEventListener('resize', update)
    vv?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      vv?.removeEventListener('resize', update)
      vv?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [enabled])
  return box
}

/** Höhe für eine Liste, die den Rest der Anzeige füllt (bis zum festen Fussbereich bzw. zur Tastatur). `undefined`,
 * solange nicht `enabled` oder noch nicht gemessen. Das Element, dessen Oberkante zählt, bekommt die zurückgegebene `ref`. */
export function useFillHeight(enabled: boolean): { ref: (el: HTMLElement | null) => void; height: number | undefined } {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [height, setHeight] = useState<number | undefined>(undefined)
  const ref = useCallback((n: HTMLElement | null) => setEl(n), [])
  const last = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    if (!enabled || !el) {
      last.current = undefined
      setHeight(undefined)
      return
    }
    const measure = () => {
      const footer = document.getElementById(FOOTER_SLOT_ID)?.parentElement
      const vv = window.visualViewport
      const view = (vv ? vv.height + vv.offsetTop : 0) || window.innerHeight
      const limit = Math.min(view, footer ? footer.getBoundingClientRect().top : view)
      const h = fillHeight({ top: el.getBoundingClientRect().top, limit })
      if (h !== last.current) {
        last.current = h
        setHeight(h)
      }
    }
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, { passive: true })
    window.visualViewport?.addEventListener('resize', measure)
    const bar = document.getElementById(FOOTER_SLOT_ID)?.parentElement
    const ro = bar && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    if (bar) ro?.observe(bar)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure)
      window.visualViewport?.removeEventListener('resize', measure)
      ro?.disconnect()
    }
  }, [enabled, el])
  return { ref, height }
}

import { useEffect, type RefObject } from 'react'

/** Nötige Scroll-Verschiebung, damit der Block bei `offset` px unter dem oberen
 * Rand steht; `null`, wenn er schon (fast) dort ist oder zu weit weg liegt. */
export function snapDelta(top: number, offset: number, threshold: number): number | null {
  const delta = top - offset
  const abs = Math.abs(delta)
  return abs > 2 && abs <= threshold ? delta : null
}

// Eingabefelder ohne Bildschirmtastatur stören das Einrasten nicht
const NO_KEYBOARD = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden'])

function typingFocused(): boolean {
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  if (el.isContentEditable) return true
  if (el instanceof HTMLInputElement) return !NO_KEYBOARD.has(el.type)
  return el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
}

/** Ereignis an core/Layout.tsx: Kopfzeile ausblenden, sie würde den eingerasteten Block verdecken (Einrasten nach oben
 * oder ein Nachrücken des Inhalts sieht sonst wie Hinaufscrollen aus und blendet sie ein). */
export const HIDE_HEADER_EVENT = 'fmis:hide-header'

/** Rastet einen Block sanft am oberen Rand ein, wenn ein Scrollvorgang knapp
 * daneben endet. Ersatz für CSS scroll-snap, das die Seite von weit her
 * zurückzieht: hier nur innerhalb von `threshold` px. */
export function useSoftSnap(
  ref: RefObject<HTMLElement | null>,
  opts: { offset?: number; threshold?: number; enabled?: boolean; hideHeader?: boolean } = {},
): void {
  const { offset = 4, threshold = 64, enabled = true, hideHeader = false } = opts

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return
    const hasScrollEnd = 'onscrollend' in window
    let touching = false // Finger auf dem Schirm
    let pressed = false // Maus/Stift gedrückt (z.B. Bildlaufleiste)
    let pending = false // Scrollende während Berührung, nach dem Loslassen prüfen
    let own = false // eigenes Nachrücken läuft, dessen Ende nicht erneut prüfen
    let quiet: ReturnType<typeof setTimeout> | undefined
    let ownTimer: ReturnType<typeof setTimeout> | undefined

    const aligned = () => {
      const el = ref.current
      if (hideHeader && el && Math.abs(el.getBoundingClientRect().top - offset) <= 2) window.dispatchEvent(new Event(HIDE_HEADER_EVENT))
    }
    const check = () => {
      clearTimeout(quiet)
      quiet = undefined
      if (touching || pressed) {
        pending = true
        return
      }
      pending = false
      if (own) {
        own = false
        clearTimeout(ownTimer)
        aligned()
        return
      }
      aligned()
      if (typingFocused()) return
      const el = ref.current
      if (!el) return
      const delta = snapDelta(el.getBoundingClientRect().top, offset, threshold)
      if (delta == null) return
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
      own = true
      // Falls sich nichts bewegt (Seitenende), kommt kein Scrollende: Sperre lösen
      clearTimeout(ownTimer)
      ownTimer = setTimeout(() => (own = false), 1000)
      window.scrollBy({ top: delta, behavior: reduced ? 'auto' : 'smooth' })
    }
    const scheduleCheck = () => {
      clearTimeout(quiet)
      quiet = setTimeout(check, 150)
    }

    const onScroll = () => {
      // mit scrollend: laufender Vorgang, ein angesetzter Nachlauf-Check entfällt
      if (hasScrollEnd) clearTimeout(quiet)
      else scheduleCheck()
    }
    const onTouchStart = () => {
      touching = true
    }
    const onTouchEnd = (e: TouchEvent) => {
      touching = e.touches.length > 0
      if (!touching && pending) scheduleCheck()
    }
    // Touch-Zeiger übernimmt der Browser beim Scrollen (pointercancel): dafür gelten die Touch-Ereignisse
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') pressed = true
    }
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      pressed = false
      if (pending) scheduleCheck()
    }

    // Inhalt darüber wächst oder schrumpft (z.B. Meldungen): der Block verschiebt sich ohne Scrollen, also nachprüfen
    const resize = typeof ResizeObserver === 'undefined' || !ref.current?.parentElement ? null : new ResizeObserver(scheduleCheck)
    if (resize) resize.observe(ref.current!.parentElement!)

    const passive: AddEventListenerOptions = { passive: true }
    window.addEventListener('scroll', onScroll, passive)
    if (hasScrollEnd) window.addEventListener('scrollend', check, passive)
    window.addEventListener('touchstart', onTouchStart, passive)
    window.addEventListener('touchend', onTouchEnd, passive)
    window.addEventListener('touchcancel', onTouchEnd, passive)
    window.addEventListener('pointerdown', onPointerDown, passive)
    window.addEventListener('pointerup', onPointerUp, passive)
    window.addEventListener('pointercancel', onPointerUp, passive)
    return () => {
      clearTimeout(quiet)
      clearTimeout(ownTimer)
      resize?.disconnect()
      window.removeEventListener('scroll', onScroll)
      if (hasScrollEnd) window.removeEventListener('scrollend', check)
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', onTouchEnd)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
  }, [ref, offset, threshold, enabled, hideHeader])
}

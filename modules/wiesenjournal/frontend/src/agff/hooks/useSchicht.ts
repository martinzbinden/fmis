// Vollbild-Schicht über der Seite (Karte zum Wählen, seit 0.55): Eintrag im Verlauf, «Zurück» des Browsers und Escape schliessen nur
// die Schicht; Fokus geht hinein und danach zurück. Wie KartenSchicht und das Bearbeiten des Grundrisses.
import { useCallback, useEffect, useRef } from 'react'

export function useSchicht(onClose: () => void, onEscape?: () => boolean) {
  const wurzel = useRef<HTMLDivElement>(null)
  const danach = useRef<(() => void) | null>(null)
  const schliesst = useRef(false)
  const zu = useRef(onClose)
  zu.current = onClose
  const esc = useRef(onEscape)
  esc.current = onEscape

  const fertig = useCallback(() => {
    const d = danach.current
    danach.current = null
    if (d) d()
    else zu.current()
  }, [])

  useEffect(() => {
    try {
      history.pushState({ ...(history.state ?? {}), kartenWahl: true }, '')
    } catch {
      // ohne Verlaufseintrag: Zurück verlässt dann die Seite, die Schicht lässt sich trotzdem schliessen
    }
    const vorher = document.activeElement instanceof HTMLElement ? document.activeElement : null
    wurzel.current?.focus({ preventScroll: true })
    const pop = () => fertig()
    const taste = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      if (esc.current?.()) return
      schliessen()
    }
    window.addEventListener('popstate', pop)
    document.addEventListener('keydown', taste, true)
    return () => {
      window.removeEventListener('popstate', pop)
      document.removeEventListener('keydown', taste, true)
      if (vorher && document.contains(vorher)) vorher.focus({ preventScroll: true })
    }
    // einmal beim Öffnen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Schliessen wie «Zurück»; `nachher` läuft statt `onClose`, sobald die Schicht zu ist (z. B. das Ergebnis übergeben) */
  function schliessen(nachher?: () => void) {
    if (schliesst.current) return
    schliesst.current = true
    danach.current = nachher ?? null
    if (history.state?.kartenWahl) history.back()
    else fertig()
  }

  return { wurzel, schliessen }
}

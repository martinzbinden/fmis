import { useEffect, type ReactNode } from 'react'
import { isTextEntry, useVisualViewportBox, type SearchOverlayControl } from './searchFocus'

/** Suchfeld mit Trefferliste, das am Handy beim Antippen ganz nach oben geht (wie die Suche in den Android-
 * Einstellungen): Vollbild über dem sichtbaren Bereich, links «←», darunter die Treffer bis zur Tastatur.
 *
 * Das Eingabefeld bleibt dabei dasselbe Element (nur die Klassen des Umschlags wechseln, es gibt kein Portal und
 * keinen Neuaufbau): Fokus, Tastatur und Cursor bleiben. Am PC (breit, feiner Zeiger) ändert sich nichts.
 *
 * - `control`: aus `useSearchOverlay()`; wer ein Ergebnis wählt, ruft `control.close()`.
 * - `field`: das Feld (ggf. mit Knöpfen daneben); das Eingabefeld sollte `min-w-0 flex-1` haben.
 * - `children`: die Treffer; im Vollbild scrollen sie unter dem Feld.
 * - `className`: Klassen des Umschlags in der normalen Ansicht; `bodyClassName`: Klassen der Trefferfläche (beide Ansichten).
 * Aktiviert wird beim Fokus bzw. Antippen eines Textfelds im `field`. Eine Lesung des Lesegeräts fasst das Feld nicht an
 * und öffnet darum nichts. Esc und «←» schliessen. Kopf- und Fusszeile der App sind im Vollbild ausgeblendet
 * (index.css), damit nichts über dem Feld liegt. */
export default function SearchOverlay({
  control,
  field,
  children,
  className = '',
  bodyClassName = '',
  label = 'Suche',
}: {
  control: SearchOverlayControl
  field: ReactNode
  children?: ReactNode
  className?: string
  bodyClassName?: string
  label?: string
}) {
  const { active, activate, close } = control
  const box = useVisualViewportBox(active)

  // Seite dahinter nicht scrollen, Kopf-/Fusszeile ausblenden
  useEffect(() => {
    if (!active) return
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.setAttribute('data-search-overlay', '')
    return () => {
      document.body.style.overflow = overflow
      document.documentElement.removeAttribute('data-search-overlay')
    }
  }, [active])

  // «←» und Esc: Tastatur weg und zurück zur normalen Ansicht
  const leave = () => {
    const a = document.activeElement
    if (a instanceof HTMLElement && a.tagName !== 'BODY') a.blur()
    close()
  }

  const onField = (e: { target: EventTarget }) => {
    if (isTextEntry(e.target as { tagName?: string; type?: string })) activate()
  }

  return (
    <div
      className={active ? 'fixed inset-x-0 z-[2200] flex flex-col overflow-hidden bg-gray-50 pt-[env(safe-area-inset-top,0px)]' : className}
      style={active ? { top: box.top, height: box.height } : undefined}
      role={active ? 'dialog' : undefined}
      aria-label={active ? label : undefined}
      onKeyDown={(e) => {
        if (active && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          leave()
        }
      }}
    >
      <div className={active ? 'flex shrink-0 items-start gap-2 border-b bg-white p-2' : ''} onFocus={onField} onClick={onField}>
        {field}
        {active && (
          <button type="button" onClick={leave} aria-label={`${label} schliessen`} title="Schliessen (Esc)" className="order-first grid h-12 w-11 shrink-0 place-items-center rounded-full text-2xl text-gray-700 active:bg-gray-100">
            ←
          </button>
        )}
      </div>
      <div className={`${active ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]' : ''} ${bodyClassName}`}>{children}</div>
    </div>
  )
}

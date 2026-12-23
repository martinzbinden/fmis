// Umschlag um eine Leaflet-Karte, gemeinsam für Wiesenjournal und Kulturen.
//
// Am Handy (usePhoneMap) füllt die Karte den Bildschirm zwischen Kopfzeile und Menü, die Seite scrollt nicht. Alles
// Einstellbare liegt hinter dem Knopf «Ebenen» (Blatt von unten, MapSheet.tsx), rechts schweben Ebenen, Standort und
// Vollbild, unten höchstens zwei Knöpfe für die Hauptaufgaben. Hinweise stehen in einer Zeile über der Karte und
// verdecken nichts. Ab sm bleibt alles wie bisher: Leiste, darunter die Karte mit fester Höhe.
//
// Die Karte (children) steht in beiden Ansichten an derselben Stelle im Baum: beim Drehen oder Verkleinern des Fensters
// wird Leaflet nicht neu aufgebaut, nur neu vermessen.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import SearchOverlay from '../SearchOverlay'
import MapSheet from './MapSheet'
import { useMapPage, usePhoneMapHeight, type MapShellState } from './useMapShell'

export default function MapShell({
  shell,
  toolbar,
  sheet,
  changes,
  buttons,
  notices,
  actions,
  bottom,
  overlay,
  children,
}: {
  shell: MapShellState
  /** Leiste über der Karte (nur PC/Tablet) */
  toolbar: ReactNode
  /** Inhalt des Blatts «Ebenen» (nur Handy); `close` für einmalige Aktionen, deren Ergebnis man auf der Karte sehen will */
  sheet: (close: () => void) => ReactNode
  /** Zahl am Knopf «Ebenen»: so viele Einstellungen weichen vom Standard ab */
  changes: number
  /** weitere MapButton rechts, z.B. Suche (nur Handy) */
  buttons?: ReactNode
  /** Hinweise: am Handy MapNotice über der Karte, am PC unter der Karte */
  notices?: ReactNode
  /** Hauptaufgaben unten über der Karte (nur Handy): MapActions */
  actions?: ReactNode
  /** Leiste zur Karte (Wiedergabe): am PC unter der Karte, am Handy unten über der Karte anstelle von `actions` */
  bottom?: ReactNode
  /** über der Karte, z.B. «Karte bedienen» (nur PC/Tablet) */
  overlay?: ReactNode
  /** <MapContainer ref={shell.mapRef} style={MAP_FILL}> */
  children: ReactNode
}) {
  const { phone, wrapperRef, mapRef, isFullscreen } = shell
  const box = useRef<HTMLDivElement>(null)
  const stack = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useMapPage(phone)
  const height = usePhoneMapHeight(phone && !isFullscreen, wrapperRef)
  const online = useOnline()
  const [offlineRead, setOfflineRead] = useState(false)
  useEffect(() => {
    if (online) setOfflineRead(false)
  }, [online])

  useEffect(() => {
    if (!phone) setOpen(false)
  }, [phone])

  // Leaflet misst nur beim Aufbau: nach jeder Grössenänderung (Drehen, Vollbild, Hinweiszeile) neu vermessen, sonst
  // bleiben Teile grau. Dazu die Höhe der Knöpfe unten, damit Legende und Quellenangabe darüber stehen (map.css).
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const update = () => {
      el.style.setProperty('--map-box-h', `${el.clientHeight}px`)
      el.style.setProperty('--map-bottom', `${stack.current?.offsetHeight ?? 0}px`)
      mapRef.current?.invalidateSize({ debounceMoveend: true })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    if (stack.current) ro.observe(stack.current)
    return () => ro.disconnect()
  }, [phone, mapRef])

  const locateNotice = shell.locateError && (
    <MapNotice tone="error" onClose={shell.clearLocateError}>
      {shell.locateError}
    </MapNotice>
  )

  return (
    <div
      ref={wrapperRef}
      className={
        phone
          ? `flex flex-col bg-white ${isFullscreen ? 'fixed inset-0 z-30 pt-[env(safe-area-inset-top,0px)]' : ''}`
          : `overflow-hidden rounded-lg bg-white shadow-sm ${isFullscreen ? 'flex flex-col' : ''}`
      }
      // bis zur ersten Messung ungefähr richtig
      style={phone && !isFullscreen ? { height: height ?? 'calc(100dvh - var(--app-header-h, 57px) - 4rem)' } : undefined}
    >
      {phone ? (
        <div className="max-h-[40%] shrink-0 divide-y overflow-y-auto" aria-live="polite">
          {!online && !offlineRead && <MapNotice onClose={() => setOfflineRead(true)}>Kein Netz: Kartenbild und Düngungskarte können fehlen, deine Daten sind da.</MapNotice>}
          {locateNotice}
          {notices}
        </div>
      ) : (
        <>
          {toolbar}
          {locateNotice}
        </>
      )}
      {/* isolate: Leaflets eigene Ebenen (bis 1000) bleiben unter Kopfzeile und Menüs */}
      <div ref={box} data-map-phone={phone ? '' : undefined} className={phone ? 'relative isolate min-h-0 flex-1' : `relative ${isFullscreen ? 'min-h-0 flex-1' : 'h-[480px]'}`}>
        {children}
        {phone ? (
          <>
            <div className="absolute right-2 top-2 z-[1001] flex flex-col gap-2 landscape:flex-row-reverse">
              <MapButton label="Ebenen" icon="ebenen" badge={changes} expanded={open} onClick={() => setOpen((v) => !v)} />
              {buttons}
              <MapButton label="Standort" title="Mein Standort" icon="standort" busy={shell.locating} onClick={shell.locate} />
              <MapButton label={isFullscreen ? 'Zurück' : 'Vollbild'} title={isFullscreen ? 'Vollbild verlassen' : 'Vollbild'} icon={isFullscreen ? 'verkleinern' : 'vollbild'} onClick={shell.toggleFullscreen} />
            </div>
            <div ref={stack} className={`pointer-events-none absolute inset-x-0 bottom-0 z-[1001] [&>*]:pointer-events-auto ${isFullscreen ? 'pb-[env(safe-area-inset-bottom,0px)]' : ''}`}>
              {bottom || actions}
            </div>
          </>
        ) : (
          overlay
        )}
      </div>
      {phone ? (
        open && (
          <MapSheet title="Ebenen" onClose={() => setOpen(false)}>
            {sheet(() => setOpen(false))}
          </MapSheet>
        )
      ) : (
        <>
          {bottom}
          {notices}
        </>
      )}
    </div>
  )
}

/** Stil des <MapContainer>: die Höhe gibt der Umschlag vor (react-leaflet liest `style` nur beim Aufbau). */
export const MAP_FILL = { height: '100%', width: '100%' } as const

function useOnline(): boolean {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false)
  useEffect(() => {
    const on = () => setOnline(navigator.onLine !== false)
    window.addEventListener('online', on)
    window.addEventListener('offline', on)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', on)
    }
  }, [])
  return online
}

const ICON = {
  ebenen: 'M12 3 3 8l9 5 9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5',
  standort: 'M12 2v4M12 18v4M2 12h4M18 12h4M6 12a6 6 0 1 0 12 0 6 6 0 1 0-12 0M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  vollbild: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  verkleinern: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
  suche: 'M4.5 10.5a6 6 0 1 0 12 0 6 6 0 1 0-12 0M15 15l5.5 5.5',
  liste: 'M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01',
} as const

/** Schwebender Knopf über der Karte, 48 × 48 px, Symbol mit kurzer Beschriftung. */
export function MapButton({
  label,
  title,
  icon,
  onClick,
  badge = 0,
  expanded,
  busy = false,
}: {
  label: string
  title?: string
  icon: keyof typeof ICON
  onClick: () => void
  badge?: number
  /** öffnet ein Blatt bzw. eine Liste */
  expanded?: boolean
  busy?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${title ?? label}${badge > 0 ? ` (${badge} geändert)` : ''}`}
      title={title ?? label}
      aria-haspopup={expanded != null ? 'dialog' : undefined}
      aria-expanded={expanded}
      aria-busy={busy || undefined}
      className={`relative flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl shadow-md ring-1 ring-black/15 ${expanded ? 'bg-brand-700 text-white' : 'bg-white text-gray-800 active:bg-gray-100'}`}
    >
      <svg aria-hidden viewBox="0 0 24 24" className={`h-6 w-6 ${busy ? 'animate-pulse text-blue-600' : ''}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={ICON[icon]} />
      </svg>
      <span aria-hidden className="text-[0.625rem] font-semibold leading-none">
        {label}
      </span>
      {badge > 0 && (
        <span aria-hidden className="absolute -left-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-red-700 px-1 text-xs font-bold text-white ring-2 ring-white">
          {badge}
        </span>
      )}
    </button>
  )
}

const NOTICE = { info: 'bg-gray-100 text-gray-800', warn: 'bg-amber-50 text-amber-900', error: 'bg-red-50 text-red-900' } as const

/** Hinweiszeile zur Karte, z.B. «Kein GPS-Empfang»; rechts Knöpfe (mapNoticeButton) und/oder ✕. */
export function MapNotice({ tone = 'info', children, action, onClose, closeLabel = 'Hinweis schliessen' }: { tone?: keyof typeof NOTICE; children: ReactNode; action?: ReactNode; onClose?: () => void; closeLabel?: string }) {
  return (
    <div role={tone === 'error' ? 'alert' : undefined} className={`flex min-h-10 items-center gap-2 py-0.5 pl-3 text-sm font-medium leading-snug ${NOTICE[tone]} ${onClose ? 'pr-0' : 'pr-2'}`}>
      <span className="min-w-0 flex-1 py-1">{children}</span>
      {action}
      {onClose && (
        <button type="button" onClick={onClose} aria-label={closeLabel} title={closeLabel} className="grid h-12 w-12 shrink-0 place-items-center text-xl active:bg-black/5">
          ✕
        </button>
      )}
    </div>
  )
}

export const mapNoticeButton = 'inline-flex min-h-12 shrink-0 items-center justify-center rounded-lg px-3 text-sm font-semibold'

/** Hauptaufgaben unten über der Karte: höchstens zwei Knöpfe (mapAction) nebeneinander, darüber bei Bedarf eine Zeile. */
export function MapActions({ status, children }: { status?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-xl space-y-2 p-2">
      {status}
      {children && <div className="grid auto-cols-fr grid-flow-col gap-2">{children}</div>}
    </div>
  )
}

/** Klassen eines Aufgaben-Knopfs; die Farbe (bg-…, text-…) kommt dazu. */
export const mapAction = 'flex min-h-12 min-w-0 items-center justify-center rounded-xl px-2 py-1 text-center text-base font-semibold leading-tight shadow-md ring-1 ring-black/15 disabled:opacity-60'

/** Liste bzw. Suche über dem ganzen Bildschirm; «←» und Escape führen zurück zur Karte. Mit Suchfeld in `field`
 * (`focusField`) steht der Cursor gleich darin, die Treffer füllen den Platz bis zur Tastatur. */
export function MapListOverlay({ label, field, focusField = false, onClose, children }: { label: string; field: ReactNode; focusField?: boolean; onClose: () => void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  // gleich beim Aufbau, noch im Tipp: sonst öffnet das iPhone die Tastatur nicht
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    root.current?.querySelector<HTMLElement>(focusField ? 'input' : 'button')?.focus({ preventScroll: true })
    return () => {
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true })
    }
    // nur beim Öffnen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div ref={root}>
      <SearchOverlay control={{ active: true, activate: () => undefined, close: onClose }} label={label} field={field}>
        {children}
      </SearchOverlay>
    </div>
  )
}

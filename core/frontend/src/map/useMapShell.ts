// Zustand einer Karte in MapShell.tsx: Vollbild, «Mein Standort» mit Fehlermeldung, Bezüge auf Umschlag und Karte.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type L from 'leaflet'
import { fillHeight } from '../searchFocus'
import { locateErrorText } from './mapPhone'

export interface MapShellState {
  /** Karte füllt den Bildschirm (Handy), sonst Leiste und feste Höhe wie am PC */
  phone: boolean
  wrapperRef: RefObject<HTMLDivElement>
  /** als `ref` an <MapContainer> */
  mapRef: RefObject<L.Map>
  isFullscreen: boolean
  toggleFullscreen: () => void
  /** auf den eigenen Standort zoomen (blauer Punkt: LocateControl) */
  locate: () => void
  locating: boolean
  locateError: string | null
  clearLocateError: () => void
}

export function useMapShell(phone: boolean): MapShellState {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map>(null)
  const [isFullscreen, setFullscreen] = useState(false)
  const [locating, setLocating] = useState(false)
  const [locateError, setLocateError] = useState<string | null>(null)
  const stopLocate = useRef<(() => void) | null>(null)

  // Am PC wird der Umschlag der Karte zum Vollbild. Am Handy deckt die Karte selbst alles ab (auch auf dem iPhone, das
  // kein Vollbild für Seiten kennt), dazu geht wenn möglich die ganze Seite ins Vollbild: so bleiben Dialoge und
  // Meldungen, die ausserhalb der Karte liegen, sichtbar.
  useEffect(() => {
    const onChange = () => {
      const el = document.fullscreenElement
      setFullscreen(el != null && (el === wrapperRef.current || (phone && el === document.documentElement)))
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      // Seite verlassen oder Ansicht gewechselt
      if (phone && document.fullscreenElement === document.documentElement) void document.exitFullscreen()
      setFullscreen(false)
    }
  }, [phone])

  const toggleFullscreen = useCallback(() => {
    if (phone) {
      setFullscreen(!isFullscreen)
      if (isFullscreen) {
        if (document.fullscreenElement) void document.exitFullscreen()
      } else void document.documentElement.requestFullscreen?.()?.catch(() => undefined)
    } else if (document.fullscreenElement) void document.exitFullscreen()
    else void wrapperRef.current?.requestFullscreen()
  }, [phone, isFullscreen])

  const locate = useCallback(() => {
    const map = mapRef.current
    if (!map) return
    stopLocate.current?.()
    const found = () => stop()
    const failed = (e: L.ErrorEvent) => {
      stop()
      setLocateError(locateErrorText(e.code))
    }
    const stop = () => {
      map.off('locationfound', found)
      map.off('locationerror', failed)
      stopLocate.current = null
      setLocating(false)
    }
    stopLocate.current = stop
    setLocateError(null)
    setLocating(true)
    map.on('locationfound', found)
    map.on('locationerror', failed)
    map.locate({ setView: true, maxZoom: 18, enableHighAccuracy: true })
  }, [])

  const clearLocateError = useCallback(() => setLocateError(null), [])

  return { phone, wrapperRef, mapRef, isFullscreen, toggleFullscreen, locate, locating, locateError, clearLocateError }
}

/** Seite steht fest, solange eine Karte den Bildschirm füllt (map.css, data-map-page). */
export function useMapPage(enabled: boolean): void {
  useLayoutEffect(() => {
    if (!enabled) return
    const root = document.documentElement
    root.setAttribute('data-map-page', '')
    window.scrollTo(0, 0)
    return () => root.removeAttribute('data-map-page')
  }, [enabled])
}

/** Höhe von der Oberkante des Umschlags bis zum Menü unten; folgt Drehen, Adressleiste und Leisten über dem Menü
 * («Gespeichert … Rückgängig»). */
export function usePhoneMapHeight(enabled: boolean, wrapperRef: RefObject<HTMLElement>): number | undefined {
  const [height, setHeight] = useState<number | undefined>(undefined)
  useLayoutEffect(() => {
    if (!enabled) {
      setHeight(undefined)
      return
    }
    const footer = document.querySelector<HTMLElement>('[data-app-footer]')
    const measure = () => {
      const el = wrapperRef.current
      if (!el) return
      const limit = footer ? footer.getBoundingClientRect().top : window.innerHeight
      setHeight(fillHeight({ top: el.getBoundingClientRect().top + window.scrollY, limit, gap: 0, min: 200 }))
    }
    measure()
    window.addEventListener('resize', measure)
    // Kopfzeile, Balken darunter (Anmeldung läuft ab, Gerätefreigabe) und Leisten über dem Menü
    const ro = new ResizeObserver(measure)
    for (const el of [document.querySelector('[data-app-header]'), document.querySelector('main'), footer]) if (el) ro.observe(el)
    return () => {
      window.removeEventListener('resize', measure)
      ro.disconnect()
    }
  }, [enabled, wrapperRef])
  return height
}

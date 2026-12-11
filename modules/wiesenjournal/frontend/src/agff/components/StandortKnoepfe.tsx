// GPS-Knopf («Zur Parzelle am Standort») und Karten-Knopf («Karte einblenden»): nur Symbole, im App-Kopf und in der Titelzeile
// der Masken mit Parzellenwahl. Der Standort bleibt auf dem Gerät (lib/standort.ts), nichts davon wird gespeichert oder gesendet.
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from '../fmis/router'
import { db } from '../db/db'
import { useYear } from '../hooks/useYear'
import { kartenOeffnen } from '../lib/kartenSchicht'
import { aktuellePosition } from '../lib/standort'
import { parzelleAmStandort, UMKREIS_M } from '../lib/standortParzelle'
import { parzelleAnfragen } from '../lib/zurParzelle'
import type { Parcel } from '../types'

type Farbe = 'kopf' | 'hell'
const KNOPF: Record<Farbe, string> = {
  kopf: 'text-white active:bg-white/25 disabled:opacity-80 sm:hover:bg-white/15',
  hell: 'text-gray-700 ring-1 ring-gray-300 active:bg-gray-100 disabled:opacity-80 sm:hover:bg-gray-50',
}
// am Handy 44 × 44 px; mit Maus (ab sm) genügen 36 px, der Kopf ist bei 1280 px knapp
const GRUNDFORM = 'grid h-11 w-11 shrink-0 place-items-center rounded-full sm:h-9 sm:w-9'

function GpsSymbol({ dreht }: { dreht: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden className={dreht ? 'animate-spin' : undefined}>
      <circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="2.6" fill="currentColor" />
      <path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function KartenSymbol() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
      <path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z" />
      <path d="M9 4v13.5M15 6.5V20" />
    </svg>
  )
}

export function KartenKnopf({ farbe = 'kopf' }: { farbe?: Farbe }) {
  return (
    <button type="button" className={`${GRUNDFORM} ${KNOPF[farbe]}`} aria-label="Karte einblenden" title="Karte einblenden" data-testid="karten-knopf" onClick={kartenOeffnen}>
      <KartenSymbol />
    </button>
  )
}

const meter = (m: number) => (m === 0 ? 'hier' : m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${m} m`)

/**
 * GPS-Knopf. `parcels` wird erst beim Tippen gelesen; `onWahl` bekommt die Parzelle am Standort (oder die im kleinen Blatt
 * angetippte). Meldungen verschwinden von selbst.
 */
export function GpsKnopf({ parcels, onWahl, farbe = 'kopf' }: { parcels: () => Parcel[]; onWahl: (p: Parcel) => void; farbe?: Farbe }) {
  const [sucht, setSucht] = useState(false)
  const [meldung, setMeldung] = useState<{ text: string; nr: number } | null>(null)
  const [blatt, setBlatt] = useState<{ p: Parcel; m: number }[] | null>(null)
  const nr = useRef(0)
  const lebt = useRef(true)
  useEffect(() => {
    lebt.current = true
    return () => {
      lebt.current = false
    }
  }, [])
  useEffect(() => {
    if (!meldung) return
    const t = setTimeout(() => setMeldung((m) => (m?.nr === meldung.nr ? null : m)), 6000)
    return () => clearTimeout(t)
  }, [meldung])

  const tippen = useCallback(async () => {
    if (sucht) return
    setSucht(true)
    setMeldung(null)
    try {
      const fix = await aktuellePosition(5000)
      if (!lebt.current) return
      const r = parzelleAmStandort(parcels(), fix.lat, fix.lng)
      if (r.art === 'drin') onWahl(r.parcel)
      else if (r.art === 'naehe') setBlatt(r.liste.map((x) => ({ p: x.parcel, m: x.m })))
      else if (r.art === 'ohneUmriss') setMeldung({ text: 'Die Parzellen haben noch keinen Umriss, darum weiss die App nicht, wo du stehst.', nr: ++nr.current })
      else
        setMeldung({
          text: r.naechste
            ? `Keine Parzelle in der Nähe. Die nächste ist «${r.naechste.parcel.name}» (${meter(r.naechste.m)} entfernt).`
            : 'Keine Parzelle in der Nähe.',
          nr: ++nr.current,
        })
    } catch (e) {
      if (lebt.current) setMeldung({ text: e instanceof Error ? e.message : 'Standort nicht verfügbar.', nr: ++nr.current })
    } finally {
      if (lebt.current) setSucht(false)
    }
  }, [sucht, parcels, onWahl])

  return (
    <>
      <button
        type="button"
        className={`${GRUNDFORM} ${KNOPF[farbe]}`}
        aria-label="Zur Parzelle am Standort"
        title="Zur Parzelle am Standort"
        aria-busy={sucht}
        disabled={sucht}
        data-testid="gps-knopf"
        onClick={() => void tippen()}
      >
        <GpsSymbol dreht={sucht} />
      </button>
      {meldung &&
        createPortal(
          <div role="status" data-testid="gps-meldung" className="fixed inset-x-3 top-[calc(var(--kopf-hoehe,56px)+0.5rem)] z-[2600] mx-auto max-w-md rounded-lg bg-gray-900 px-4 py-3 text-sm text-white shadow-xl">
            {meldung.text}
          </div>,
          document.body,
        )}
      {blatt &&
        createPortal(
          <NaheBlatt
            liste={blatt}
            onZu={() => setBlatt(null)}
            onWahl={(p) => {
              setBlatt(null)
              onWahl(p)
            }}
          />,
          document.body,
        )}
    </>
  )
}

/** Kleines Blatt von unten: die nächsten Parzellen im Umkreis, je Zeile mindestens 48 px. */
function NaheBlatt({ liste, onZu, onWahl }: { liste: { p: Parcel; m: number }[]; onZu: () => void; onWahl: (p: Parcel) => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const vorher = document.activeElement instanceof HTMLElement ? document.activeElement : null
    box.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onZu()
    }
    document.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('keydown', esc, true)
      if (vorher && document.contains(vorher)) vorher.focus({ preventScroll: true })
    }
  }, [onZu])
  return (
    <div className="fixed inset-0 z-[2600] flex items-end justify-center bg-black/40" onClick={onZu} data-testid="gps-naehe-hintergrund">
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label="Parzellen in der Nähe"
        data-testid="gps-naehe"
        className="w-full max-w-lg rounded-t-2xl bg-white p-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="px-1 pb-2 text-sm font-semibold text-gray-800">
          Du stehst in keiner Parzelle. In der Nähe (bis {UMKREIS_M} m):
        </p>
        <ul className="divide-y rounded-lg ring-1 ring-gray-200">
          {liste.map(({ p, m }) => (
            <li key={p.id}>
              <button type="button" className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-base active:bg-brand-50" data-wahl={p.name} onClick={() => onWahl(p)}>
                <span className="min-w-0 flex-1 font-medium text-gray-800">{p.name}</span>
                <span className="shrink-0 text-sm text-gray-600">{meter(m)}</span>
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn mt-2 min-h-11 w-full text-sm" onClick={onZu}>
          Schliessen
        </button>
      </div>
    </div>
  )
}

/** Parzelle in der Übersicht zeigen (Zeile hervorheben, Kürzelleiste für heute): wechselt bei Bedarf die Seite. */
export function useParzelleZeigen() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  return useCallback(
    (p: Parcel) => {
      if (pathname !== '/raster') navigate('/raster')
      parzelleAnfragen(p.id)
    },
    [navigate, pathname],
  )
}

/** Beide Knöpfe im App-Kopf. */
export function KopfKnoepfe() {
  const [year] = useYear()
  const zeigen = useParzelleZeigen()
  const parcels = useCallback(() => {
    try {
      return db().rows('parcels').filter((p) => p.season_year === year)
    } catch {
      return []
    }
  }, [year])
  return (
    <div className="flex items-center" data-testid="kopf-knoepfe">
      <GpsKnopf parcels={parcels} onWahl={zeigen} />
      <KartenKnopf />
    </div>
  )
}

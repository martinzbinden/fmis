// «Aus dem Luftbild …» (seit 0.55): Vollbild-Schicht mit dem Luftbild von swisstopo und einem Rechteck, das man verschiebt, an den
// Ecken vergrössert und dreht. Alles in echten Metern (LV95, lib/luftbild.ts). «Übernehmen» zeichnet den Ausschnitt gerade gestellt
// und gibt Grösse, Lage und Bild zurück; der Plan kommt dann ins Bearbeiten. Die Kacheln kommen von swisstopo wie in der
// übrigen Karte (kein Hinweis oder Zustimmung vorher, wie dort); nichts wird hochgeladen.
//
// Bedienung: Rechteck ziehen = verschieben; Eckgriffe = Grösse (die Gegenecke bleibt); Drehgriff über der Oberkante = drehen; dazu
// Zahlenfelder (Breite, Tiefe, Drehung) und ein Schieber. Die Griffe haben 44 × 44 px Tippfläche; die Karte wandert nicht mit, wenn
// man einen Griff zieht (die Zeichnung liegt neben der Karte, nur die Griffe fangen Berührungen). Zwei Finger auf dem Rechteck
// zoomen die Karte.
import { useEffect, useMemo, useRef, useState } from 'react'
import { MapContainer, TileLayer, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { db } from '../db/db'
import { useSchicht } from '../hooks/useSchicht'
import { FLAECHE_MAX_M, FLAECHE_MIN_M, LUFTBILD_HINWEIS, VORGABE_FLAECHE, gradNormal, zeileZuGross, type LuftbildUebernahme } from '../lib/lagerPlan'
import { lagerLatLng } from '../lib/lager'
import { eckenLv95, mitteLatLng, rechteckBei, rechteckDrehen, rechteckEcke, rechteckMasse, rechteckVerschieben, zoomFuerRechteck, betriebsMitte, type LuftRechteck } from '../lib/luftbild'
import { luftbildZeichnen } from '../lib/luftbildBild'
import { lv95ToWgs84, wgs84ToLv95 } from '../lib/lv95'
import { SWISSTOPO_ATTRIBUTION, swisstopoUrl } from '../lib/swisstopo'
import type { Lagerort } from '../types'
import { NumFeld, fmtM } from './NumFeld'

export interface LuftbildAuswahl extends LuftbildUebernahme {
  /** Meldung, wenn das Bild fehlt (offline); sonst null */
  meldung: string | null
  /** der Lagerort hatte keinen Standort: beim Speichern bekommt er den Mittelpunkt */
  ohneStandort: boolean
}

type Geste =
  | { typ: 'move' | 'dreh'; start: LuftRechteck; p0: [number, number] }
  | { typ: 'ecke'; ecke: 0 | 1 | 2 | 3; start: LuftRechteck; p0: [number, number] }
  | { typ: 'pinch'; d0: number; z0: number }
  | { typ: 'nichts' }

function KarteMelden({ onMap }: { onMap: (m: L.Map) => void }) {
  const map = useMap()
  useEffect(() => onMap(map), [map, onMap])
  return null
}

const SCHRITT_ZOOM = 0.5

export default function LuftbildWahl({
  ort,
  start,
  breite,
  tiefe,
  anzahlElemente,
  onFertig,
  onClose,
}: {
  ort: Pick<Lagerort, 'geometry' | 'photo'> | null
  /** frühere Lage (aus dem Plan), sonst Mitte des Standorts */
  start: LuftRechteck | null
  breite: number
  tiefe: number
  anzahlElemente: number
  onFertig: (r: LuftbildAuswahl) => void
  onClose: () => void
}) {
  const standort = useMemo(() => (ort ? lagerLatLng(ort) : null), [ort])
  const betrieb = useMemo(() => (standort ? null : betriebsMitte(db().rows('parcels').filter((p) => p.base_geometry))), [standort])
  const quelle: 'standort' | 'betrieb' | 'keine' = standort ? 'standort' : betrieb ? 'betrieb' : 'keine'
  const mitte0: [number, number] = start ? mitteLatLng(start) : (standort ?? betrieb ?? [46.95, 7.44])
  const [r, setR] = useState<LuftRechteck>(() => start ?? rechteckBei(mitte0[0], mitte0[1], breite || VORGABE_FLAECHE.breite_m, tiefe || VORGABE_FLAECHE.tiefe_m))
  const rRef = useRef(r)
  rRef.current = r
  const [map, setMap] = useState<L.Map | null>(null)
  const [, setTick] = useState(0)
  const [frage, setFrage] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const geste = useRef<Geste>({ typ: 'nichts' })
  const zeiger = useRef(new Map<number, { x: number; y: number }>())
  const { wurzel, schliessen } = useSchicht(onClose, () => {
    if (frage) {
      setFrage(false)
      return true
    }
    return false
  })

  // ---------- Karte: Grösse, Ansicht, Neuzeichnen ----------

  function zeigen(m: L.Map, rr: LuftRechteck, animiert = false) {
    const [lat, lng] = mitteLatLng(rr)
    const g = m.getSize()
    m.setView([lat, lng], zoomFuerRechteck(lat, rr, g.x, g.y), { animate: animiert })
  }
  useEffect(() => {
    if (!map) return
    map.attributionControl.setPrefix(false) // «© swisstopo» bleibt, der Leaflet-Link (zu kleine Tippfläche) entfällt
    const t = setTimeout(() => {
      map.invalidateSize()
      if (quelle === 'keine' && !start) map.setView(mitte0, 8, { animate: false })
      else if (quelle === 'betrieb' && !start) map.setView(mitte0, 17, { animate: false })
      else zeigen(map, rRef.current)
      setTick((x) => x + 1)
    }, 120)
    const neu = () => setTick((x) => x + 1)
    map.on('move zoom resize viewreset', neu)
    return () => {
      clearTimeout(t)
      map.off('move zoom resize viewreset', neu)
    }
    // nur beim Öffnen einpassen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map])

  const bildschirm = (e: number, n: number) => {
    const [lng, lat] = lv95ToWgs84([e, n])
    const p = map!.latLngToContainerPoint([lat, lng])
    return { x: p.x, y: p.y }
  }
  const clientZuContainer = (x: number, y: number) => map!.mouseEventToContainerPoint({ clientX: x, clientY: y } as MouseEvent)
  const enVon = (x: number, y: number): [number, number] => {
    const ll = map!.containerPointToLatLng(clientZuContainer(x, y))
    return wgs84ToLv95([ll.lng, ll.lat])
  }

  // Mausrad über dem Rechteck zoomt die Karte (die Zeichnung fängt dort die Ereignisse ab)
  useEffect(() => {
    const el = svgRef.current
    if (!el || !map) return
    const rad = (e: WheelEvent) => {
      e.preventDefault()
      map.setZoomAround(clientZuContainer(e.clientX, e.clientY), map.getZoom() + (e.deltaY < 0 ? SCHRITT_ZOOM : -SCHRITT_ZOOM), { animate: false })
    }
    el.addEventListener('wheel', rad, { passive: false })
    return () => el.removeEventListener('wheel', rad)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map])

  // ---------- Zeiger ----------

  function runter(ev: React.PointerEvent<SVGSVGElement>) {
    if (!map || (ev.button !== 0 && ev.pointerType === 'mouse')) return
    const ziel = (ev.target as Element).closest('[data-luft]') as SVGElement | null
    if (!ziel) return
    zeiger.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY })
    try {
      ;(ev.target as Element).setPointerCapture(ev.pointerId)
    } catch {
      // egal
    }
    if (zeiger.current.size === 2) {
      const [a, b] = [...zeiger.current.values()]
      geste.current = { typ: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: map.getZoom() }
      return
    }
    if (zeiger.current.size > 2) return
    const art = ziel.dataset.luft!
    const p0 = enVon(ev.clientX, ev.clientY)
    const start = rRef.current
    geste.current = art === 'koerper' ? { typ: 'move', start, p0 } : art === 'dreh' ? { typ: 'dreh', start, p0 } : { typ: 'ecke', ecke: Number(art) as 0 | 1 | 2 | 3, start, p0 }
    ev.preventDefault()
  }
  function bewegt(ev: React.PointerEvent<SVGSVGElement>) {
    if (!map || !zeiger.current.has(ev.pointerId)) return
    zeiger.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY })
    const ge = geste.current
    if (ge.typ === 'pinch' && zeiger.current.size >= 2) {
      const [a, b] = [...zeiger.current.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1
      map.setZoomAround(clientZuContainer((a.x + b.x) / 2, (a.y + b.y) / 2), ge.z0 + Math.log2(d / ge.d0), { animate: false })
      return
    }
    if (ge.typ === 'nichts' || ge.typ === 'pinch') return
    const [e, n] = enVon(ev.clientX, ev.clientY)
    if (ge.typ === 'move') setR(rechteckVerschieben(ge.start, e - ge.p0[0], n - ge.p0[1]))
    else if (ge.typ === 'ecke') setR(rechteckEcke(ge.start, ge.ecke, e, n))
    else setR(rechteckDrehen(ge.start, e, n))
  }
  function hoch(ev: React.PointerEvent<SVGSVGElement>) {
    zeiger.current.delete(ev.pointerId)
    try {
      ;(ev.target as Element).releasePointerCapture(ev.pointerId)
    } catch {
      // egal
    }
    if (geste.current.typ === 'pinch' && zeiger.current.size >= 2) return
    geste.current = { typ: 'nichts' }
  }

  // ---------- Übernehmen ----------

  async function uebernehmen() {
    setFehler(null)
    setFrage(false)
    const rr = rRef.current
    setBusy('Luftbild wird geladen …')
    const res = await luftbildZeichnen(rr, (a, von) => setBusy(`Luftbild wird geladen … ${a} von ${von} Kacheln`))
    let bild = res.bild
    let meldung = res.meldung
    if (bild && ort) {
      const gross = zeileZuGross({ ...ort, plan: { bild } })
      if (gross) {
        bild = null
        meldung = gross
      }
    }
    setBusy(null)
    const ergebnis: LuftbildAuswahl = {
      breite_m: rr.b,
      tiefe_m: rr.t,
      lage: { e: rr.e, n: rr.n, drehung_grad: gradNormal(rr.grad) },
      bild,
      meldung,
      ohneStandort: !!ort && !standort,
    }
    schliessen(() => onFertig(ergebnis))
  }
  function weiter() {
    if (anzahlElemente > 0) setFrage(true)
    else void uebernehmen()
  }

  // ---------- Darstellung ----------

  let zeichnung: React.ReactNode = null
  if (map) {
    const ecken = eckenLv95(r).map(([e, n]) => bildschirm(e, n))
    const mitte = bildschirm(r.e, r.n)
    const oben = { x: (ecken[0].x + ecken[1].x) / 2, y: (ecken[0].y + ecken[1].y) / 2 }
    const dx = oben.x - mitte.x
    const dy = oben.y - mitte.y
    const l = Math.hypot(dx, dy) || 1
    const dreh = { x: oben.x + (dx / l) * 40, y: oben.y + (dy / l) * 40 }
    const punkte = ecken.map((p) => `${p.x},${p.y}`).join(' ')
    const griff = (art: string, p: { x: number; y: number }, label: string) => (
      <g key={art} data-luft={art} data-testid={art === 'dreh' ? 'luft-griff-dreh' : `luft-griff-${art}`} style={{ pointerEvents: 'all', cursor: art === 'dreh' ? 'grab' : 'nwse-resize', touchAction: 'none' }}>
        <title>{label}</title>
        <rect x={p.x - 22} y={p.y - 22} width={44} height={44} fill="transparent" />
        <circle cx={p.x} cy={p.y} r={art === 'dreh' ? 11 : 9} fill={art === 'dreh' ? '#f59e0b' : '#1d4ed8'} stroke="#fff" strokeWidth={3} pointerEvents="none" />
      </g>
    )
    zeichnung = (
      <svg
        ref={svgRef}
        className="absolute inset-0 z-[1100] h-full w-full"
        style={{ pointerEvents: 'none', touchAction: 'none' }}
        onPointerDown={runter}
        onPointerMove={bewegt}
        onPointerUp={hoch}
        onPointerCancel={hoch}
        aria-hidden="true"
        data-testid="luft-rechteck"
        data-b={r.b}
        data-t={r.t}
        data-grad={r.grad}
        data-e={r.e}
        data-n={r.n}
      >
        <polygon points={punkte} fill="#f59e0b" fillOpacity={0.12} stroke="#fff" strokeWidth={5} strokeLinejoin="round" style={{ pointerEvents: 'none' }} />
        <polygon data-luft="koerper" data-testid="luft-koerper" points={punkte} fill="#f59e0b" fillOpacity={0.01} stroke="#b45309" strokeWidth={2.5} strokeLinejoin="round" style={{ pointerEvents: 'all', cursor: 'move', touchAction: 'none' }} />
        <line x1={oben.x} y1={oben.y} x2={dreh.x} y2={dreh.y} stroke="#fff" strokeWidth={4} style={{ pointerEvents: 'none' }} />
        <line x1={oben.x} y1={oben.y} x2={dreh.x} y2={dreh.y} stroke="#b45309" strokeWidth={2} style={{ pointerEvents: 'none' }} />
        {griff('dreh', dreh, 'Drehen')}
        {ecken.map((p, i) => griff(String(i), p, 'Grösse ändern'))}
      </svg>
    )
  }

  const knopf = 'btn h-11 w-11 bg-white/95 p-0 text-xl'
  return (
    <div ref={wurzel} role="dialog" aria-modal="true" aria-label="Fläche aus dem Luftbild" tabIndex={-1} data-testid="luft-schicht" className="fixed inset-0 z-[3200] !m-0 flex h-[100dvh] flex-col bg-white outline-none">
      <div className="flex items-center gap-2 border-b bg-white px-2 pb-2 pt-[calc(env(safe-area-inset-top,0px)+0.5rem)]">
        <button type="button" className="btn min-h-12 shrink-0 px-3 text-base" onClick={() => schliessen()} disabled={!!busy} data-testid="luft-zurueck">
          ✕ Zurück
        </button>
        <h2 className="min-w-0 flex-1 text-base font-semibold leading-tight text-gray-800">Fläche aus dem Luftbild</h2>
      </div>
      <div className="relative min-h-[200px] flex-1 overflow-hidden bg-gray-200" data-testid="luft-karte">
        <MapContainer center={mitte0} zoom={quelle === 'keine' && !start ? 8 : 18} maxZoom={22} zoomSnap={0.25} className="h-full w-full" attributionControl zoomControl={false}>
          <TileLayer url={swisstopoUrl('swissimage')} maxZoom={22} maxNativeZoom={20} attribution={SWISSTOPO_ATTRIBUTION} crossOrigin="anonymous" />
          <KarteMelden onMap={setMap} />
        </MapContainer>
        {zeichnung}
        <div className="absolute right-2 top-2 z-[1200] flex flex-col gap-1.5">
          <button type="button" className={knopf} aria-label="Karte vergrössern" onClick={() => map?.setZoom(map.getZoom() + 1)} data-testid="luft-zoom-plus">
            ＋
          </button>
          <button type="button" className={knopf} aria-label="Karte verkleinern" onClick={() => map?.setZoom(map.getZoom() - 1)} data-testid="luft-zoom-minus">
            −
          </button>
          <button type="button" className={knopf} aria-label="Zum Rechteck zoomen" title="Zum Rechteck zoomen" onClick={() => map && zeigen(map, r)} data-testid="luft-zeigen">
            ⤢
          </button>
          <button
            type="button"
            className={knopf}
            aria-label="Rechteck in die Kartenmitte setzen"
            title="Rechteck in die Kartenmitte setzen"
            onClick={() => {
              if (!map) return
              const c = map.getCenter()
              const [e, n] = wgs84ToLv95([c.lng, c.lat])
              const neu = { ...r, e, n }
              setR(neu)
              if (map.getZoom() < 16) zeigen(map, neu)
            }}
            data-testid="luft-mitte"
          >
            ◎
          </button>
        </div>
      </div>
      <div className="max-h-[46dvh] shrink-0 space-y-2 overflow-y-auto border-t bg-white px-3 pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+0.5rem)] text-sm" data-testid="luft-blatt">
        {frage ? (
          <div className="space-y-2" role="alertdialog" aria-label="Elemente behalten?" data-testid="luft-frage">
            <p className="text-base font-semibold text-gray-900">Der Plan hat schon {anzahlElemente} {anzahlElemente === 1 ? 'Element' : 'Elemente'}.</p>
            <p className="text-gray-700">Sie bleiben erhalten, ihre Lage zählt weiter von der linken oberen Ecke. Was ausserhalb der neuen Fläche läge, wird in die Fläche geschoben.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary min-h-12 px-4 text-base" autoFocus onClick={() => void uebernehmen()} data-testid="luft-ja">
                Ja, übernehmen
              </button>
              <button type="button" className="btn min-h-12 px-4 text-base" onClick={() => setFrage(false)} data-testid="luft-nein">
                Zurück zur Karte
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <NumFeld label="Breite (m)" wert={r.b} min={FLAECHE_MIN_M} max={FLAECHE_MAX_M} onWert={(v) => setR((p) => rechteckMasse(p, v, p.t))} />
              <NumFeld label="Tiefe (m)" wert={r.t} min={FLAECHE_MIN_M} max={FLAECHE_MAX_M} onWert={(v) => setR((p) => rechteckMasse(p, p.b, v))} />
              <NumFeld label="Drehung (°)" wert={r.grad} min={0} max={360} onWert={(v) => setR((p) => ({ ...p, grad: gradNormal(v) }))} />
            </div>
            <input type="range" min={0} max={359} step={1} className="block h-11 w-full" aria-label="Drehung mit Schieber" value={Math.round(r.grad) % 360} onChange={(e) => setR((p) => ({ ...p, grad: Number(e.target.value) }))} data-testid="luft-schieber" />
            <p className="text-gray-700" data-testid="luft-status" role="status">
              Rechteck {fmtM(r.b)} × {fmtM(r.t)} m, gedreht um {fmtM(r.grad)}° (im Uhrzeigersinn, ab Gitternord).
            </p>
            {quelle === 'keine' && !start && <p className="rounded bg-amber-50 p-2 text-amber-900">Kein Standort und keine Parzellen: Karte auf die Stelle schieben, dann ◎ tippen.</p>}
            {ort && !standort && <p className="text-gray-700">Der Lagerort hat noch keinen Standort: beim Speichern des Plans wird der Mittelpunkt des Rechtecks zum Standort.</p>}
            <p className="text-gray-600">
              Ziehen verschiebt das Rechteck, die blauen Punkte ändern die Grösse, der orange Punkt dreht. {LUFTBILD_HINWEIS} Die Kacheln kommen von swisstopo, wie in der übrigen Karte; es wird nichts hochgeladen.
            </p>
            {fehler && (
              <p role="alert" className="rounded bg-red-50 p-2 text-red-900">
                {fehler}
              </p>
            )}
            {busy && (
              <p role="status" className="rounded bg-gray-100 p-2 text-gray-800" data-testid="luft-busy">
                {busy}
              </p>
            )}
            <button type="button" className="btn-primary min-h-12 px-5 text-base" disabled={!!busy} onClick={weiter} data-testid="luft-uebernehmen">
              Übernehmen
            </button>
          </>
        )}
      </div>
    </div>
  )
}

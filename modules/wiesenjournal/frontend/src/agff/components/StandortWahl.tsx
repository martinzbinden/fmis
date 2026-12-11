// «Standort auf der Karte setzen» (seit 0.55): Vollbild-Karte, ein Tipp setzt den Punkt, «Übernehmen» gibt ihn zurück. Ergänzt
// «Standort übernehmen» per GPS im Lagerort-Dialog (das fehlte in 0.53). Dieselben Kacheln wie die übrige Karte, nichts wird hochgeladen.
import { useEffect, useMemo, useState } from 'react'
import { CircleMarker, useMap, useMapEvents } from 'react-leaflet'
import { db } from '../db/db'
import { useSchicht } from '../hooks/useSchicht'
import { betriebsMitte } from '../lib/luftbild'
import MapBase from './MapBase'

function Tipp({ onTipp }: { onTipp: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onTipp(e.latlng.lat, e.latlng.lng) })
  return null
}

function Gross() {
  const map = useMap()
  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 120)
    return () => clearTimeout(t)
  }, [map])
  return null
}

export default function StandortWahl({ start, onFertig, onClose }: { start: [number, number] | null; onFertig: (lat: number, lng: number) => void; onClose: () => void }) {
  const [punkt, setPunkt] = useState<[number, number] | null>(start)
  const betrieb = useMemo(() => betriebsMitte(db().rows('parcels').filter((p) => p.base_geometry)), [])
  const mitte: [number, number] = start ?? betrieb ?? [46.95, 7.44]
  const zoom = start ? 18 : betrieb ? 17 : 8
  const { wurzel, schliessen } = useSchicht(onClose)
  return (
    <div ref={wurzel} role="dialog" aria-modal="true" aria-label="Standort auf der Karte setzen" tabIndex={-1} data-testid="standort-wahl" className="fixed inset-0 z-[3200] !m-0 flex h-[100dvh] flex-col bg-white outline-none">
      <div className="flex items-center gap-2 border-b bg-white px-2 pb-2 pt-[calc(env(safe-area-inset-top,0px)+0.5rem)]">
        <button type="button" className="btn min-h-12 shrink-0 px-3 text-base" onClick={() => schliessen()} data-testid="standort-wahl-zurueck">
          ✕ Zurück
        </button>
        <p className="min-w-0 flex-1 text-sm text-gray-700" aria-live="polite" data-testid="standort-wahl-hinweis">
          {punkt ? `Punkt gesetzt: ${punkt[0].toFixed(5)}, ${punkt[1].toFixed(5)}. Erneut tippen verschiebt ihn.` : 'Auf die Karte tippen, um den Standort zu setzen.'}
        </p>
      </div>
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0">
          <MapBase className="h-full !rounded-none" center={mitte} zoom={zoom}>
            <Gross />
            <Tipp onTipp={(lat, lng) => setPunkt([lat, lng])} />
            {punkt && <CircleMarker center={punkt} radius={9} pathOptions={{ color: '#fff', weight: 3, fillColor: '#dc2626', fillOpacity: 1 }} interactive={false} />}
          </MapBase>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 border-t bg-white px-3 pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+0.5rem)]">
        <button type="button" className="btn-primary min-h-12 px-5 text-base" disabled={!punkt} onClick={() => punkt && schliessen(() => onFertig(punkt[0], punkt[1]))} data-testid="standort-wahl-ok">
          Übernehmen
        </button>
        <button type="button" className="btn min-h-12 px-5 text-base" onClick={() => schliessen()}>
          Abbrechen
        </button>
      </div>
    </div>
  )
}

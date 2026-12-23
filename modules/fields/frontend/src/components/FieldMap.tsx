import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { MapContainer, TileLayer, GeoJSON, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import LocateControl from '@fmis/core/LocateControl'
import { countChanges, fitPadding } from '@fmis/core/map/mapPhone'
import MapShell, { MAP_FILL } from '@fmis/core/map/MapShell'
import { MapBackground } from '@fmis/core/map/MapSheet'
import { useMapShell } from '@fmis/core/map/useMapShell'
import { MapTouchButton, MapTouchLock, useMapTouchLock } from './MapTouchLock'
import { BACKGROUND_LAYERS as ALL_BACKGROUNDS, swisstopoUrl } from '@fmis/core/swisstopo'
import type { FieldDeclaration } from '../types'
import { fmtArea } from '../lib/format'
import { colorForKultur } from '../lib/kulturColor'

// Einzelbäume/Hochstammfeldobstbäume (Kronendurchmesser ca. 3m) liegen im
// Raumdatenexport uneinheitlich vor: teils als Punkt-Geometrie (Layer
// lnf_nutzung_punkt, z.B. "Einheimische standortgerechte Einzelbäume und
// Alleen"), teils als winzige Polygon-Fläche, die die Baumkrone umreisst
// (z.B. "Hochstammfeldobstbäume", area_a rundet auf 0.00). Beide Formen
// überdecken bei normaler Betriebsübersicht die ganze Karte, wenn sie
// als fixe Marker/Flächen dargestellt werden — deshalb werden sie erst
// ab diesem Zoom-Level überhaupt gerendert.
const MIN_ZOOM_FOR_TREES = 17
// Flächen unter diesem Wert (in Aren) gelten als Einzelbaum-Fläche statt
// echter Kulturfläche — deutlich kleiner als die kleinsten realen
// Feldsplitter (die liegen typischerweise bei 0.02a und mehr).
const TREE_SCALE_AREA_A = 0.01

// swisstopo-WMTS: gemeinsam in core/frontend/src/swisstopo.ts. Die Kulturen-
// Karte zeigt weiterhin nur Pixelkarte und Luftbild.
const BACKGROUND_LAYERS = {
  pixelkarte: { ...ALL_BACKGROUNDS.pixelkarte, label: 'Pixelkarte' },
  swissimage: ALL_BACKGROUNDS.swissimage,
} as const
type BackgroundKey = keyof typeof BACKGROUND_LAYERS

interface Feature {
  type: 'Feature'
  properties: { declarationId: string }
  geometry: { type: string; coordinates: unknown }
}

/**
 * Zoomt/zentriert die Karte auf die aktuell sichtbaren Parzellen — oder,
 * falls über die Fruchtfolge-Ansicht eine bestimmte Parzelle angesprungen
 * wurde (focusLineageId), enger auf nur deren Feature(s), mit offenem
 * Popup. Ist die Ziel-Parzelle im aktuellen Jahr/Filter nicht vorhanden,
 * fällt es auf alle sichtbaren Features zurück.
 */
function FitToFeatures({
  features,
  focusFeatureIds,
  popupsRef,
  openPopupIdRef,
  phone,
}: {
  features: Feature[]
  focusFeatureIds: Set<string> | null
  popupsRef: React.MutableRefObject<Map<string, L.Layer>>
  openPopupIdRef: React.MutableRefObject<string | null>
  phone: boolean
}) {
  const map = useMap()
  useEffect(() => {
    if (features.length === 0) return
    const focused =
      focusFeatureIds && focusFeatureIds.size > 0
        ? features.filter((f) => focusFeatureIds.has(f.properties.declarationId))
        : []
    const target = focused.length > 0 ? focused : features
    const bounds = L.geoJSON(target as never).getBounds()
    if (bounds.isValid()) {
      map.fitBounds(bounds, { ...fitPadding(phone), maxZoom: focused.length > 0 ? 18 : undefined })
    }
    if (focused.length > 0) {
      // Auch merken, nicht nur öffnen: der Zoom auf die Parzelle baut die
      // GeoJSON-Ebene meist neu auf (Einzelbäume), dort wird es wieder geöffnet.
      const id = focused[0].properties.declarationId
      openPopupIdRef.current = id
      popupsRef.current.get(id)?.openPopup?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [features, focusFeatureIds, map])
  return null
}

/** Am Handy rückt die Karte das Popup zwischen die schwebenden Knöpfe links, rechts und unten. */
function popupOptions(phone: boolean): L.PopupOptions {
  return phone ? { maxWidth: 230, autoPanPaddingTopLeft: [64, 12], autoPanPaddingBottomRight: [64, 80] } : {}
}

/** Meldet Zoom-Änderungen nach aussen (für die Einzelbaum-Sichtbarkeit). */
function TrackZoom({ onZoom }: { onZoom: (zoom: number) => void }) {
  const map = useMapEvents({ zoomend: () => onZoom(map.getZoom()) })
  return null
}

/** Was die Seite am Handy über der Karte und im Blatt «Ebenen» dazugibt (pages/Fields.tsx); gilt auch für PlanningMap */
export interface PhoneMapSlots {
  /** Blatt, zuoberst: Deklaration oder Planung */
  top: ReactNode
  /** Blatt, nach dem Hintergrund: Filter, Legende, seltene Funktionen */
  rest: (close: () => void) => ReactNode
  /** so viele Einstellungen der Seite weichen vom Standard ab */
  changes: number
  /** Knopf rechts: Suche bzw. Liste */
  buttons: ReactNode
  notices: ReactNode
  /** Knöpfe unten: Parzellen auswählen */
  actions: ReactNode
}

export default function FieldMap({
  phone,
  slots,
  declarations,
  farmNameById,
  focusLineageId,
  focusNonce = 0,
  selectionMode = false,
  selectedIds,
  onToggleSelect,
  onOpenDetails,
}: {
  /** Karte füllt den Bildschirm (Handy, core/map/mapPhone.ts) */
  phone: boolean
  slots: PhoneMapSlots
  declarations: FieldDeclaration[]
  farmNameById: Map<string, string>
  focusLineageId?: string | null
  /** hochzählen, um dieselbe Parzelle nochmals anzuspringen */
  focusNonce?: number
  /** Auswahl-Modus: Klick auf eine Parzelle togglet ihre Auswahl statt das Info-Popup zu öffnen. */
  selectionMode?: boolean
  selectedIds?: Set<string>
  onToggleSelect?: (declarationId: string) => void
  /** Knopf «Details» im Popup */
  onOpenDetails?: (declarationId: string) => void
}) {
  const [background, setBackground] = useState<BackgroundKey>('pixelkarte')
  const shell = useMapShell(phone)
  const { mapRef } = shell
  const phoneRef = useRef(phone)
  phoneRef.current = phone
  // Tablet: Karte erst nach «Karte bedienen» ziehen (sonst lässt sich die Seite nicht scrollen). Am Handy füllt die
  // Karte den Bildschirm, dort gibt es nichts zu scrollen.
  const lockOff = phone || shell.isFullscreen
  const touchLock = useMapTouchLock(lockOff)
  const [zoom, setZoom] = useState(13)
  const byId = useMemo(() => new Map(declarations.map((d) => [d.id, d])), [declarations])
  const popupsRef = useRef(new Map<string, L.Layer>())
  const layersRef = useRef(new Map<string, { layer: L.Layer; popupHtml: string }>())
  // Parzelle mit gerade offenem Popup. Die GeoJSON-Ebene wird bei jeder
  // Änderung der sichtbaren Features neu aufgebaut (key, z.B. beim
  // Überschreiten von MIN_ZOOM_FOR_TREES), was offene Popups schliesst —
  // über diesen Ref wird es auf der neuen Ebene wieder geöffnet.
  const openPopupIdRef = useRef<string | null>(null)

  // Aktuelle Werte per Ref verfügbar halten, damit die einmal in
  // onEachFeature registrierten Leaflet-Click-Handler (kein Re-Mount bei
  // jedem Render) nicht auf veralteten Closures hängen bleiben.
  const selectionModeRef = useRef(selectionMode)
  useEffect(() => {
    selectionModeRef.current = selectionMode
  }, [selectionMode])
  const onToggleSelectRef = useRef(onToggleSelect)
  useEffect(() => {
    onToggleSelectRef.current = onToggleSelect
  }, [onToggleSelect])
  const onOpenDetailsRef = useRef(onOpenDetails)
  useEffect(() => {
    onOpenDetailsRef.current = onOpenDetails
  }, [onOpenDetails])

  const features = useMemo<Feature[]>(
    () =>
      declarations
        .filter((d) => d.geometry)
        .map((d) => ({
          type: 'Feature',
          properties: { declarationId: d.id },
          geometry: JSON.parse(d.geometry!),
        })),
    [declarations],
  )

  // Einzelbäume (Punkt-Geometrien oder winzige Krondurchmesser-Polygone,
  // siehe TREE_SCALE_AREA_A) erst ab MIN_ZOOM_FOR_TREES anzeigen — echte
  // Kulturflächen sind davon nicht betroffen.
  const visibleFeatures = useMemo(
    () =>
      features.filter((f) => {
        if (zoom >= MIN_ZOOM_FOR_TREES) return true
        if (f.geometry.type === 'Point') return false
        const areaA = byId.get(f.properties.declarationId)?.area_a
        return areaA == null || areaA >= TREE_SCALE_AREA_A
      }),
    [features, zoom, byId],
  )

  const focusFeatureIds = useMemo(() => {
    if (!focusLineageId) return null
    const ids = declarations.filter((d) => d.lineage_id === focusLineageId).map((d) => d.id)
    return ids.length > 0 ? new Set(ids) : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [declarations, focusLineageId, focusNonce])

  // Popups im Auswahl-Modus deaktivieren (kein Aufpoppen beim Klicken zum
  // Auswählen) und beim Verlassen wieder herstellen.
  useEffect(() => {
    for (const { layer, popupHtml } of layersRef.current.values()) {
      if (selectionMode) layer.unbindPopup()
      else layer.bindPopup(popupHtml, popupOptions(phoneRef.current))
    }
  }, [selectionMode])

  // Ausgewählte Parzellen visuell hervorheben.
  useEffect(() => {
    for (const [id, { layer }] of layersRef.current.entries()) {
      if (!(layer instanceof L.Path)) continue
      const decl = byId.get(id)
      const isSelected = selectedIds?.has(id) ?? false
      layer.setStyle({
        color: decl ? colorForKultur(decl.kultur_code) : '#666',
        weight: isSelected ? 4 : 1,
        fillOpacity: isSelected ? 0.65 : 0.45,
        dashArray: isSelected ? '6 4' : undefined,
      })
    }
  }, [selectedIds, byId])

  function zoomToAll() {
    if (features.length === 0) return
    const bounds = L.geoJSON(features as never).getBounds()
    if (bounds.isValid()) mapRef.current?.fitBounds(bounds, fitPadding(phoneRef.current))
  }

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2 border-b p-2 text-xs">
      {(Object.entries(BACKGROUND_LAYERS) as [BackgroundKey, (typeof BACKGROUND_LAYERS)[BackgroundKey]][]).map(
        ([key, cfg]) => (
          <button
            key={key}
            type="button"
            onClick={() => setBackground(key)}
            className={`rounded px-2 py-1 font-medium ${
              background === key ? 'bg-brand-700 text-white' : 'bg-gray-100 text-gray-600'
            }`}
          >
            {cfg.label}
          </button>
        ),
      )}
      <button
        type="button"
        onClick={zoomToAll}
        title="Auf Gesamtbetrieb zoomen"
        className="rounded bg-gray-100 px-2 py-1 font-medium text-gray-600"
      >
        Gesamtbetrieb
      </button>
      <button
        type="button"
        onClick={shell.locate}
        title="Auf meinen Standort zoomen"
        className="rounded bg-gray-100 px-2 py-1 font-medium text-gray-600"
      >
        📍 Mein Standort
      </button>
      <button
        type="button"
        onClick={shell.toggleFullscreen}
        aria-label={shell.isFullscreen ? 'Vollbild verlassen' : 'Vollbild'}
        className="ml-auto min-h-10 min-w-10 rounded bg-gray-100 px-2 py-1 font-medium text-gray-600"
      >
        {shell.isFullscreen ? '⤡' : '⤢'}
      </button>
    </div>
  )

  const sheet = (close: () => void) => (
    <>
      {slots.top}
      <MapBackground
        layers={BACKGROUND_LAYERS}
        value={background}
        onChange={setBackground}
        onShowAll={() => {
          zoomToAll()
          close()
        }}
      />
      {slots.rest(close)}
    </>
  )

  return (
    <MapShell
      shell={shell}
      toolbar={toolbar}
      sheet={sheet}
      changes={countChanges({ background }, { background: 'pixelkarte' as BackgroundKey }) + slots.changes}
      buttons={slots.buttons}
      notices={phone && slots.notices}
      actions={slots.actions}
      overlay={<MapTouchButton lock={touchLock} isFullscreen={lockOff} />}
    >
      <MapContainer
        ref={mapRef}
        center={[46.92, 7.6]}
        zoom={13}
        style={MAP_FILL}
      >
        <TileLayer
          key={background}
          url={swisstopoUrl(BACKGROUND_LAYERS[background].wmtsLayer)}
          maxZoom={BACKGROUND_LAYERS[background].maxZoom}
          attribution="&copy; swisstopo"
        />
        <TrackZoom onZoom={setZoom} />
        <LocateControl />
        <MapTouchLock locked={touchLock.locked} />
        {visibleFeatures.length > 0 && (
          <GeoJSON
            key={visibleFeatures.map((f) => f.properties.declarationId).join(',')}
            data={{ type: 'FeatureCollection', features: visibleFeatures } as never}
            style={(feature) => {
              const decl = byId.get((feature?.properties as { declarationId: string }).declarationId)
              return { color: decl ? colorForKultur(decl.kultur_code) : '#666', weight: 1, fillOpacity: 0.45 }
            }}
            pointToLayer={(feature, latlng) => {
              const decl = byId.get((feature.properties as { declarationId: string }).declarationId)
              // Realer Radius (Meter) statt fixer Pixelgrösse — Kreis
              // skaliert damit organisch mit dem Zoom (~3m Kronendurchmesser).
              return L.circle(latlng, {
                radius: 1.5,
                color: decl ? colorForKultur(decl.kultur_code) : '#666',
                fillOpacity: 0.7,
              })
            }}
            onEachFeature={(feature, layer) => {
              const decl = byId.get((feature.properties as { declarationId: string }).declarationId)
              if (!decl) return
              popupsRef.current.set(decl.id, layer)
              const popupHtml =
                `<strong>${decl.flurname ?? decl.kultur_name_de ?? decl.kultur_code}</strong><br/>` +
                `${decl.kultur_name_de ?? decl.kultur_code} (${decl.kultur_code})<br/>` +
                `${fmtArea(decl.area_a)}<br/>` +
                `${farmNameById.get(decl.farm_id) ?? ''}` +
                (onOpenDetailsRef.current
                  ? '<br/><button type="button" data-details class="mt-1.5 min-h-9 rounded-lg bg-brand-700 px-3 font-semibold text-white touch:min-h-12 touch:px-5">Details</button>'
                  : '')
              layersRef.current.set(decl.id, { layer, popupHtml })
              if (!selectionModeRef.current) layer.bindPopup(popupHtml, popupOptions(phoneRef.current))
              layer.on('click', () => {
                if (selectionModeRef.current) onToggleSelectRef.current?.(decl.id)
              })
              layer.on('popupopen', (e: L.PopupEvent) => {
                openPopupIdRef.current = decl.id
                const btn = e.popup.getElement()?.querySelector<HTMLButtonElement>('[data-details]')
                if (btn)
                  btn.onclick = () => {
                    // Der Dialog liegt ausserhalb der Karte: im Vollbild der Karte (PC) nicht zu sehen
                    if (document.fullscreenElement && document.fullscreenElement !== document.documentElement) void document.exitFullscreen()
                    mapRef.current?.closePopup()
                    onOpenDetailsRef.current?.(decl.id)
                  }
              })
              layer.on('popupclose', () => {
                // Beim Neuaufbau ist die Ebene schon von der Karte entfernt,
                // wenn Leaflet das Popup schliesst — dann offen merken.
                if (mapRef.current?.hasLayer(layer) && openPopupIdRef.current === decl.id) {
                  openPopupIdRef.current = null
                }
              })
              if (openPopupIdRef.current === decl.id) layer.once('add', () => layer.openPopup())
            }}
          />
        )}
        <FitToFeatures
          features={features}
          focusFeatureIds={focusFeatureIds}
          popupsRef={popupsRef}
          openPopupIdRef={openPopupIdRef}
          phone={phone}
        />
      </MapContainer>
    </MapShell>
  )
}

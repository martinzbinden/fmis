import { useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useHasPermission } from '@fmis/core/AuthContext'
import { DbProvider } from '@fmis/core/DbContext'
import SidePanel from '@fmis/core/SidePanel'
import { useOpenPanel } from '@fmis/core/headerPanel'
import { getDb } from '../db/pglite'
import StartTrackDialog from './StartTrackDialog'
import TrackMap, { type MapOther } from './TrackMap'
import { gpsQuality, TONE, useNow } from './TrackingBadge'
import { fmt1 } from './DriveAssist'
import { startSession, stopSession, useTrackingSession } from '../lib/trackingSession'
import { ageText, setSharing, useLiveFleet, useSharing, type FleetMarker } from '../lib/liveShare'
import { durationText, headingText, openTrackingFull, TRACKING_PANEL, trackingSummary } from '../lib/trackingView'
import { getActivePlan } from '../lib/workPlan'
import type { StartTrackDetails } from '../lib/tracking'

const SEASON = new Date().getFullYear()
const timeOf = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' }) : null)

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-white p-2">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="truncate font-semibold tabular-nums text-gray-800">{value}</dd>
    </div>
  )
}

/** Inhalt des Seitenfensters: GPS dieses Geräts, laufende Aufzeichnung mit Start/Stopp, Karte und «Unterwegs». */
function TrackingPanelBody() {
  const s = useTrackingSession()
  const now = useNow(1000)
  const navigate = useNavigate()
  const canTrack = useHasPermission('betrieb:tracking:write')
  const canRead = useHasPermission('betrieb:tracking:read')
  const sharing = useSharing()
  const fleet = useLiveFleet(canRead)
  const [starting, setStarting] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const t = s.track
  const sum = trackingSummary(s.points, s.fix, t?.started_at ?? null, now)
  const q = gpsQuality(s.fix?.accuracyM, s.fix?.timestamp, now)

  const start = (d: StartTrackDetails) => {
    setStarting(false)
    setDone(null)
    startSession(SEASON, d)
  }
  const stop = async () => {
    if (!confirm('Aufzeichnung beenden?')) return
    const ended = await stopSession()
    if (ended && getActivePlan()) {
      navigate('/betrieb/arbeitsplan?abschluss=1')
      return
    }
    setDone(ended ? `Spur «${ended.work_type ?? ended.label ?? 'Aufzeichnung'}» gespeichert.` : null)
  }

  const others = useMemo<MapOther[]>(() => fleet.markers.map((m) => ({ id: m.device_id, lat: m.lat, lng: m.lng, label: m.machine ?? 'Maschine', sub: ageText(m.ageS), headingDeg: m.heading_deg, stale: m.stale })), [fleet.markers])
  const position = s.fix ? { lat: s.fix.lat, lng: s.fix.lng, accuracyM: s.fix.accuracyM } : null
  const live = t ? [{ id: t.id, points: s.points, widthM: null, color: '#7c3aed' }] : []
  const showMap = !!position || live.some((x) => x.points.length > 1) || others.length > 0

  return (
    <div className="space-y-4">
      <section aria-labelledby="tracking-geraet" className="space-y-2">
        <h3 id="tracking-geraet" className="text-sm font-semibold text-gray-700">
          Dieses Gerät
        </h3>
        {!s.checked ? (
          <p className="text-sm text-gray-500">Prüfe unterbrochene Aufzeichnung…</p>
        ) : t ? (
          <div className="space-y-2 rounded-xl border bg-gray-50 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-semibold text-gray-800">
                  <span aria-hidden className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" />
                  <span className="truncate">{t.work_type ?? t.label ?? 'Aufzeichnung'}</span>
                </div>
                <div className="truncate text-xs text-gray-500">
                  {t.machine ?? 'ohne Gerät'}
                  {t.operator ? ` · ${t.operator}` : ''} · seit {timeOf(t.started_at)}
                </div>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[q.tone]}`}>{q.label}</span>
            </div>
            <dl className="grid grid-cols-2 gap-1.5 text-sm sm:grid-cols-3">
              <Fact label="Dauer" value={durationText(sum.durationMs)} />
              <Fact label="Strecke" value={`${fmt1(sum.distanceM / 1000)} km`} />
              <Fact label="Punkte" value={`${s.points.length}${s.rejected ? ` (${s.rejected} verworfen)` : ''}`} />
              <Fact label="Tempo" value={sum.speedMs != null ? `${fmt1(sum.speedMs * 3.6)} km/h` : '–'} />
              <Fact label="Kurs" value={sum.headingDeg != null ? headingText(sum.headingDeg) : '–'} />
              <Fact label="Letzte Position" value={sum.fixAgeS != null ? ageText(sum.fixAgeS) : '–'} />
            </dl>
            {s.gpsError && <p className="text-xs text-red-700">GPS: {s.gpsError}</p>}
            {s.notice && <p className="rounded bg-sky-50 p-1.5 text-xs text-sky-900">{s.notice.text}</p>}
            <label className="flex items-start gap-2 text-xs text-gray-700">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={sharing} onChange={(e) => setSharing(e.target.checked)} />
              <span>
                {sharing ? '📡 Position wird geteilt' : 'Position wird nicht geteilt'}: andere sehen am PC, wo diese Maschine gerade ist (nur während der
                Aufzeichnung, nur die letzte Position).
              </span>
            </label>
            {canTrack && (
              <button type="button" onClick={() => void stop()} className="min-h-11 w-full rounded-lg bg-red-600 px-3 font-semibold text-white">
                ⏹ Aufzeichnung beenden
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2 rounded-xl border bg-gray-50 p-3 text-sm">
            <p className="text-gray-600">Auf diesem Gerät läuft keine Aufzeichnung. GPS ist nur während einer Aufzeichnung an.</p>
            {done && <p className="rounded bg-emerald-50 p-1.5 text-xs text-emerald-900">{done}</p>}
            {canTrack && (
              <button type="button" onClick={() => setStarting(true)} className="min-h-11 w-full rounded-lg bg-purple-600 px-3 font-semibold text-white">
                ▶ Aufzeichnung starten
              </button>
            )}
          </div>
        )}
      </section>

      {showMap && (
        <TrackMap className="h-56 w-full overflow-hidden rounded-xl border" fields={[]} tracks={live} position={position} follow={!!position} others={others} />
      )}

      {canRead && (
        <section aria-labelledby="tracking-unterwegs" className="space-y-2">
          <h3 id="tracking-unterwegs" className="text-sm font-semibold text-gray-700">
            Unterwegs
          </h3>
          {fleet.error && <p className="text-xs text-amber-800">Keine Verbindung: die Liste ist nicht aktuell.</p>}
          {!fleet.loaded && !fleet.error ? (
            <p className="text-sm text-gray-500">Lädt…</p>
          ) : fleet.markers.length === 0 ? (
            <p className="text-sm text-gray-500">Gerade zeichnet keine andere Maschine auf.</p>
          ) : (
            <ul className="divide-y rounded-xl border bg-white">
              {fleet.markers.map((m) => (
                <FleetRow key={m.device_id} m={m} />
              ))}
            </ul>
          )}
          <p className="text-xs text-gray-500">Maschinen mit laufender Aufzeichnung, deren Gerät die Position teilt. Blass: älter als 2 min, nach 10 min weg.</p>
        </section>
      )}

      {/* Datenbank des Moduls erst für den Start-Dialog (liest die Maschinen) */}
      {starting && (
        <DbProvider getDb={getDb}>
          <StartTrackDialog onClose={() => setStarting(false)} onStart={start} />
        </DbProvider>
      )}
    </div>
  )
}

function FleetRow({ m }: { m: FleetMarker }) {
  return (
    <li className={`flex items-start justify-between gap-2 p-2.5 text-sm ${m.stale ? 'text-gray-400' : 'text-gray-800'}`}>
      <div className="min-w-0">
        <div className="truncate font-semibold">🚜 {m.machine ?? 'Maschine'}</div>
        <div className="truncate text-xs">
          {[m.work_type, m.operator, m.started_at ? `seit ${timeOf(m.started_at)}` : null].filter(Boolean).join(' · ')}
        </div>
      </div>
      <span className={`shrink-0 text-xs tabular-nums ${m.stale ? '' : 'text-gray-600'}`}>{ageText(m.ageS)}</span>
    </li>
  )
}

/** Seitenfenster «Tracking» am PC (core/SidePanel, gleiches Muster wie Status, Verlauf usw.). Öffnet über das Symbol
 * auf der Übersicht, den Punkt «Tracking» im Menü des Moduls Betrieb oder das Badge einer laufenden Aufzeichnung;
 * «Vollbild» führt in die grosse Ansicht (pages/Tracking.tsx). */
export default function TrackingPanel() {
  const canTrack = useHasPermission('betrieb:tracking:write')
  const canRead = useHasPermission('betrieb:tracking:read')
  const open = useOpenPanel() === TRACKING_PANEL
  const navigate = useNavigate()
  const location = useLocation()
  if (!canTrack && !canRead) return null
  return (
    <SidePanel
      panel={TRACKING_PANEL}
      title="Tracking"
      rememberScroll
      actions={
        <button
          type="button"
          onClick={() => openTrackingFull(navigate, location.pathname + location.search)}
          className="flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-semibold text-brand-700 active:bg-gray-100"
          aria-label="Tracking als Vollbild öffnen"
          title="Vollbild: Fahrhilfe, Karte, Spuren, Gerät"
        >
          <span aria-hidden>⛶</span> Vollbild
        </button>
      }
    >
      {open && <TrackingPanelBody />}
    </SidePanel>
  )
}

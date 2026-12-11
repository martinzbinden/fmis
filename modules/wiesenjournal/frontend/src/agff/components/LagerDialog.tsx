// Lagerort anlegen und ändern (seit 0.53): Name, Art, Standort per GPS, Foto, Notiz, «nicht mehr in Gebrauch».
// Standort und Foto wie bei der Unkraut-Meldung (GeoJSON-Punkt, verkleinertes Foto als Daten-URL in der Zeile).
// Seit 0.55 auch «Auf der Karte setzen» (StandortWahl, ein Tipp setzt den Punkt).
import { useState } from 'react'
import Modal from './Modal'
import StandortWahl from './StandortWahl'
import { db } from '../db/db'
import { downscalePhoto } from '../lib/photo'
import { aktuellePosition } from '../lib/standort'
import { LAGER_ARTEN, LAGER_ART_LABEL, lagerBetroffen, lagerLatLng, lagerLoeschen, lagerPunkt, lagerSpeichern } from '../lib/lager'
import type { LagerArt, Lagerort } from '../types'

/** Fotos der Lagerorte: längste Seite 960 px, JPEG 70 % (rund 60–200 kB; die Cloud nimmt höchstens 4 MB je Zeile) */
export const LAGER_FOTO = { max: 960, qualitaet: 0.7 }

export default function LagerDialog({ ort, onClose, onGespeichert, onGeloescht }: { ort?: Lagerort | null; onClose: () => void; onGespeichert?: (id: string) => void; onGeloescht?: () => void }) {
  const [name, setName] = useState(ort?.name ?? '')
  const [art, setArt] = useState<LagerArt>(ort?.art ?? 'heustock')
  const [punkt, setPunkt] = useState<{ geometry: string; genauigkeit: number | null } | null>(ort?.geometry ? { geometry: ort.geometry, genauigkeit: ort.accuracy_m } : null)
  const [foto, setFoto] = useState<string | null>(ort?.photo ?? null)
  const [notiz, setNotiz] = useState(ort?.notes ?? '')
  const [aktiv, setAktiv] = useState(ort?.aktiv ?? true)
  const [gpsBusy, setGpsBusy] = useState(false)
  const [kartenWahl, setKartenWahl] = useState(false)
  const [fotoBusy, setFotoBusy] = useState(false)
  const [meldung, setMeldung] = useState<string | null>(null)
  const ok = name.trim().length > 0 && !fotoBusy
  const ll = punkt ? lagerLatLng({ geometry: punkt.geometry }) : null

  async function standort() {
    setGpsBusy(true)
    setMeldung(null)
    try {
      const p = await aktuellePosition()
      setPunkt({ geometry: lagerPunkt(p.lat, p.lng), genauigkeit: p.genauigkeit })
    } catch (e) {
      setMeldung(e instanceof Error ? e.message : String(e))
    } finally {
      setGpsBusy(false)
    }
  }

  function speichern() {
    if (!ok) return
    try {
      const id = lagerSpeichern(db(), { id: ort?.id, name, art, geometry: punkt?.geometry ?? null, accuracy_m: punkt?.genauigkeit ?? null, photo: foto, aktiv, notes: notiz })
      onGespeichert?.(id)
      onClose()
    } catch (e) {
      setMeldung(e instanceof Error ? e.message : String(e))
    }
  }

  function loeschen() {
    if (!ort) return
    const n = lagerBetroffen(db(), ort.id)
    const folgen =
      n.schnitte || n.entnahmen
        ? `\n\n${n.schnitte} Schnitt(e) und ${n.entnahmen} Entnahme(n) zeigen auf diesen Ort. Sie verlieren nur die Zuordnung zum Lager; Mengen und Gewichte bleiben.`
        : ''
    if (!confirm(`Lagerort «${ort.name}» löschen?${folgen}`)) return
    lagerLoeschen(db(), ort.id)
    onGeloescht?.()
    onClose()
  }

  return (
    <Modal title={ort ? 'Lagerort ändern' : 'Lagerort'} onClose={onClose} onSubmit={ok ? speichern : undefined}>
      <div className="space-y-3 text-sm" data-testid="lager-maske">
        {kartenWahl && (
          <StandortWahl
            start={ll}
            onFertig={(lat, lng) => {
              setKartenWahl(false)
              setPunkt({ geometry: lagerPunkt(lat, lng), genauigkeit: null })
              setMeldung(null)
            }}
            onClose={() => setKartenWahl(false)}
          />
        )}
        <label className="block">
          <span className="mb-1 block font-medium text-gray-700">Name</span>
          <input className="inp h-11 w-full text-base" aria-label="Name des Lagerorts" placeholder="z. B. Heustock Nord" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div>
          <span className="mb-1 block font-medium text-gray-700">Art</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Art des Lagerorts">
            {LAGER_ARTEN.map((a) => (
              <button key={a} type="button" aria-pressed={a === art} className={`chip ${a === art ? 'chip-on' : 'chip-off'} min-h-11 px-4 text-sm`} onClick={() => setArt(a)}>
                {LAGER_ART_LABEL[a]}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="mb-1 block font-medium text-gray-700">Standort</span>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn min-h-11" disabled={gpsBusy} onClick={() => void standort()} data-testid="lager-standort">
              {gpsBusy ? '📍 Standort wird bestimmt …' : '📍 Standort übernehmen'}
            </button>
            <button type="button" className="btn min-h-11" onClick={() => setKartenWahl(true)} data-testid="lager-standort-karte">
              🗺️ Auf der Karte setzen
            </button>
            {punkt && (
              <button type="button" className="min-h-11 px-2 text-red-800 underline" onClick={() => setPunkt(null)}>
                Standort entfernen
              </button>
            )}
          </div>
          <p className="mt-1 text-sm text-gray-700" role="status" data-testid="lager-standort-text">
            {ll ? `${ll[0].toFixed(5)}, ${ll[1].toFixed(5)}${punkt?.genauigkeit != null ? ` · ±${Math.round(punkt.genauigkeit)} m` : ''}` : 'Kein Standort. Am Ort stehen und «Standort übernehmen» tippen oder «Auf der Karte setzen».'}
          </p>
          {meldung && <p className="mt-1 rounded bg-amber-50 p-2 text-sm text-amber-900">{meldung}</p>}
        </div>
        <div>
          <span className="mb-1 block font-medium text-gray-700">Foto</span>
          {foto ? (
            <div className="flex items-start gap-3">
              <img src={foto} alt="Foto des Lagerorts" className="h-24 w-32 rounded object-cover" data-testid="lager-foto" />
              <button type="button" className="min-h-11 px-2 text-red-800 underline" onClick={() => setFoto(null)}>
                Foto entfernen
              </button>
            </div>
          ) : (
            <label className="btn inline-flex min-h-11 cursor-pointer items-center">
              {fotoBusy ? 'Foto wird verkleinert …' : '📷 Foto aufnehmen oder wählen'}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={fotoBusy}
                className="sr-only"
                aria-label="Foto des Lagerorts wählen"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (!f) return
                  setFotoBusy(true)
                  setMeldung(null)
                  try {
                    setFoto(await downscalePhoto(f, LAGER_FOTO.max, LAGER_FOTO.qualitaet))
                  } catch (x) {
                    setMeldung(x instanceof Error ? x.message : String(x))
                  } finally {
                    setFotoBusy(false)
                  }
                }}
              />
            </label>
          )}
        </div>
        <label className="block">
          <span className="mb-1 block font-medium text-gray-700">Notiz</span>
          <input className="inp h-11 w-full text-base" aria-label="Notiz zum Lagerort" value={notiz} onChange={(e) => setNotiz(e.target.value)} />
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="h-5 w-5" checked={!aktiv} onChange={(e) => setAktiv(!e.target.checked)} />
          nicht mehr in Gebrauch
        </label>
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
          {ort && (
            <button type="button" className="btn mr-auto min-h-11 text-red-800" onClick={loeschen} data-testid="lager-loeschen">
              Löschen
            </button>
          )}
          <button type="button" className="btn min-h-11" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn-primary min-h-11" disabled={!ok} onClick={speichern} data-testid="lager-speichern">
            Speichern
          </button>
        </div>
      </div>
    </Modal>
  )
}

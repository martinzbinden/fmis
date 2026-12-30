// FMIS: Inventur eines Lagerorts erfassen, dazu die bisherigen mit Stift und Löschen (Rechnung: inventur.ts).
import { useState } from 'react'
import { errorText } from '@fmis/core/toast'
import { softDeleteRow, upsertRow } from '../../db/write'
import Modal from '../components/Modal'
import { db } from '../db/db'
import { fmtDate, fmtNum, todayIso } from '../lib/format'
import type { Lagerort } from '../types'
import {
  artVorschlag, ballenZurWahl, EINGABE_LABEL, eingabeVorschlag, INVENTUR_ART_LABEL, INVENTUR_ARTEN, inventurStichtag, messungKgTs, messungText, raumgewichtVorgabe,
  silageDichte, STUFEN_LOSE, TS_LAGERHEU, TS_VORGABE, zahlLesen, type Inventur, type InventurArt, type InventurEingabe,
} from './inventur'

const feld = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))
const inp = 'inp h-12 text-base sm:min-h-12'
const chip = (an: boolean) => `chip ${an ? 'chip-on' : 'chip-off'} min-h-12 px-4 text-base sm:min-h-12 sm:text-base`

/** Neu öffnen (key) für jede bearbeitete Inventur: Die Felder starten dann mit ihren Werten. */
function Formular({ ort, alle, alt, onFertig, onAbbrechen }: { ort: Lagerort; alle: Inventur[]; alt: Inventur | null; onFertig: (text: string) => void; onAbbrechen: () => void }) {
  const letzte = alle[0] ?? null
  const [datum, setDatum] = useState(alt?.datum ?? inventurStichtag(todayIso()))
  const [art, setArt] = useState<InventurArt>(alt?.art ?? letzte?.art ?? artVorschlag(ort.art))
  const [eingabe, setEingabe] = useState<InventurEingabe>(alt?.eingabe ?? letzte?.eingabe ?? eingabeVorschlag(ort.art))
  const [menge, setMenge] = useState(feld(alt?.menge))
  // null = nicht angefasst: Es gilt der Richtwert zur gewählten Futterart
  const [tsText, setTsText] = useState<string | null>(alt?.ts_pct != null ? feld(alt.ts_pct) : null)
  const [ballenText, setBallenText] = useState<string | null>(alt?.kg_je_ballen != null ? feld(alt.kg_je_ballen) : null)
  const [raumText, setRaumText] = useState<string | null>(alt?.raumgewicht != null ? feld(alt.raumgewicht) : null)
  const [notiz, setNotiz] = useState(alt?.notes ?? '')
  const [fehler, setFehler] = useState<string | null>(null)
  const [laeuft, setLaeuft] = useState(false)

  const silage = art === 'silage'
  const mitTs = eingabe === 'm3' || eingabe === 'ballen' || (eingabe === 'kg_ts' && silage)
  const ts = tsText ?? feld(TS_VORGABE[art])
  const tsZahl = zahlLesen(ts)
  const tsRechnen = tsZahl != null && tsZahl > 0 && tsZahl <= 100 ? tsZahl : TS_VORGABE[art]
  const ballen = ballenZurWahl(db(), art, tsRechnen)
  // eine eigene Ballenart ohne TS-Gehalt kann Heu oder Silage sein: anbieten, aber nicht vorbelegen
  const jeBallen = ballenText ?? feld((ballen.find((b) => b.ts_pct != null) ?? ballen[0])?.kg)
  const raum = raumText ?? feld(raumgewichtVorgabe(art, ort.art, tsRechnen))
  const messung = {
    eingabe,
    menge: zahlLesen(menge),
    kg_je_ballen: eingabe === 'ballen' ? zahlLesen(jeBallen) : null,
    raumgewicht: eingabe === 'm3' ? zahlLesen(raum) : null,
    ts_pct: mitTs ? tsZahl : null,
  }
  const tsFalsch = mitTs && (tsZahl == null || tsZahl <= 0 || tsZahl > 100)
  const kgTs = tsFalsch ? null : messungKgTs(messung)
  const letzterTag = `${todayIso().slice(0, 4)}-12-31`
  const datumFalsch = !/^\d{4}-\d{2}-\d{2}$/.test(datum) || datum > letzterTag
  const doppelt = alle.some((i) => i.id !== alt?.id && i.datum === datum && i.art === art)
  const ok = kgTs != null && !datumFalsch && !doppelt && !laeuft

  function artWaehlen(a: InventurArt) {
    // Richtwerte der anderen Futterart passen nicht mehr
    if ((a === 'silage') !== silage) {
      setTsText(null)
      setBallenText(null)
      setRaumText(null)
      if (a === 'silage' && eingabe === 'dt_heu') setEingabe(eingabeVorschlag(ort.art))
    }
    setArt(a)
  }

  async function speichern() {
    if (!ok) return
    setLaeuft(true)
    try {
      await upsertRow('lager_inventuren', { id: alt?.id ?? crypto.randomUUID(), lagerort_id: ort.id, datum, art, kg_ts: kgTs, ...messung, notes: notiz.trim() || null, deleted_at: null })
      onFertig(`Inventur vom ${fmtDate(datum)} gespeichert`)
    } catch (e) {
      setFehler(`Speichern fehlgeschlagen: ${errorText(e)}`)
      setLaeuft(false)
    }
  }

  return (
    <form
      className="space-y-4"
      data-testid="inventur-maske"
      onSubmit={(e) => {
        e.preventDefault()
        void speichern()
      }}
    >
      {alt && <p className="font-semibold text-gray-900">Inventur vom {fmtDate(alt.datum)} ändern</p>}
      <label className="block">
        <span className="mb-1 block font-medium text-gray-700">Stichtag</span>
        <input type="date" className={inp} value={datum} max={letzterTag} onChange={(e) => setDatum(e.target.value)} data-testid="inventur-datum" />
        {datumFalsch && <span className="mt-1 block text-red-800">Bitte einen Tag bis {fmtDate(letzterTag)} wählen.</span>}
      </label>
      <fieldset>
        <legend className="mb-1 font-medium text-gray-700">Was liegt da?</legend>
        <div className="flex flex-wrap gap-2">
          {INVENTUR_ARTEN.map((a) => (
            <button key={a} type="button" aria-pressed={a === art} className={chip(a === art)} onClick={() => artWaehlen(a)}>
              {INVENTUR_ART_LABEL[a]}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1 font-medium text-gray-700">Wie gemessen?</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(EINGABE_LABEL) as InventurEingabe[])
            .filter((x) => !(silage && x === 'dt_heu'))
            .map((x) => (
              <button key={x} type="button" aria-pressed={x === eingabe} className={chip(x === eingabe)} onClick={() => setEingabe(x)}>
                {EINGABE_LABEL[x]}
              </button>
            ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="mb-1 block font-medium text-gray-700">{eingabe === 'ballen' ? 'Anzahl Ballen' : `Menge (${EINGABE_LABEL[eingabe]})`}</span>
          <input className={`${inp} w-32`} inputMode="decimal" autoComplete="off" value={menge} onChange={(e) => setMenge(e.target.value)} data-testid="inventur-menge" />
        </label>
        {eingabe === 'm3' && (
          <label className="block">
            <span className="mb-1 block font-medium text-gray-700">kg FS je m³</span>
            <input className={`${inp} w-28`} inputMode="decimal" autoComplete="off" value={raum} onChange={(e) => setRaumText(e.target.value)} data-testid="inventur-raumgewicht" />
          </label>
        )}
        {eingabe === 'ballen' && (
          <label className="block">
            <span className="mb-1 block font-medium text-gray-700">kg FS je Ballen</span>
            <input className={`${inp} w-28`} inputMode="decimal" autoComplete="off" value={jeBallen} onChange={(e) => setBallenText(e.target.value)} data-testid="inventur-kg-ballen" />
          </label>
        )}
        {mitTs && (
          <label className="block">
            <span className="mb-1 block font-medium text-gray-700">TS (%)</span>
            <input className={`${inp} w-24`} inputMode="decimal" autoComplete="off" aria-invalid={tsFalsch || undefined} value={ts} onChange={(e) => setTsText(e.target.value)} data-testid="inventur-ts" />
          </label>
        )}
      </div>
      {eingabe === 'm3' && !silage && (
        <div className="space-y-2 text-gray-700">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Richtwert Raumgewicht">
            {STUFEN_LOSE.map((x) => (
              <button key={x.id} type="button" aria-pressed={zahlLesen(raum) === x.fs_kg_m3} className={chip(zahlLesen(raum) === x.fs_kg_m3)} onClick={() => setRaumText(String(x.fs_kg_m3))}>
                {x.name} {x.fs_kg_m3}
              </button>
            ))}
          </div>
          <p>
            Richtwerte für loses Heu aus DryWatch (AGFF); bei {TS_LAGERHEU} % TS sind das {STUFEN_LOSE.map((x) => fmtNum((x.fs_kg_m3 * TS_LAGERHEU) / 100, 0)).join(', ')} kg TS/m³. Hohe Stöcke
            liegen unten dichter. Zum Vergleich: Wiesenheu lose 70 kg/m³ (LfULG Sachsen 2014).
          </p>
        </div>
      )}
      {eingabe === 'm3' && silage && <p className="text-gray-700">Vorgabe {silageDichte(ort.art)} kg TS/m³, eine Annahme ohne belegte Quelle. Eigene Werte gehen vor.</p>}
      {eingabe === 'ballen' && (
        <div className="space-y-2 text-gray-700">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Gewicht aus einer Ballenart">
            {ballen.map((b) => (
              <button key={b.art} type="button" aria-pressed={zahlLesen(jeBallen) === b.kg} className={chip(zahlLesen(jeBallen) === b.kg)} onClick={() => setBallenText(String(b.kg))}>
                {b.name} {b.kg} kg
              </button>
            ))}
          </div>
          <p>Ballengewichte sind Richtwerte (top agrar, Agroscope Transfer 91, LfULG Sachsen) oder deine Ballenarten der Weideleistung. Besser ein paar Ballen wägen.</p>
        </div>
      )}
      {eingabe === 'dt_heu' && <p className="text-gray-700">Lagertrockenes Heu mit {TS_LAGERHEU} % TS.</p>}
      <label className="block">
        <span className="mb-1 block font-medium text-gray-700">Notiz</span>
        <input className={`${inp} w-full`} value={notiz} onChange={(e) => setNotiz(e.target.value)} placeholder="z. B. Masse des Stocks" data-testid="inventur-notiz" />
      </label>
      <p className="rounded-lg bg-gray-100 p-3 text-base font-semibold text-gray-900" data-testid="inventur-vorschau">
        {kgTs != null ? `= ${fmtNum(kgTs, 0)} kg TS${silage ? '' : ` (${fmtNum(kgTs / TS_LAGERHEU, 1)} dt Lagerheu)`}` : 'Menge eingeben; ein leeres Lager mit 0.'}
      </p>
      {doppelt && menge.trim() !== '' && (
        <p className="text-red-800" role="alert">
          Für {fmtDate(datum)} ist «{INVENTUR_ART_LABEL[art]}» schon erfasst. Bitte unten mit dem Stift ändern.
        </p>
      )}
      {fehler && (
        <p className="text-red-800" role="alert">
          {fehler}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" className="btn min-h-12 px-4 text-base sm:min-h-12" onClick={onAbbrechen}>
          Abbrechen
        </button>
        <button type="submit" className="btn-primary min-h-12 px-5 text-base sm:min-h-12" disabled={!ok} data-testid="inventur-speichern">
          Speichern
        </button>
      </div>
    </form>
  )
}

export default function InventurDialog({ ort, inventuren, onClose, onFertig }: { ort: Lagerort; inventuren: Inventur[]; onClose: () => void; onFertig: (text: string) => void }) {
  const [alt, setAlt] = useState<Inventur | null>(null)
  const alle = inventuren.filter((i) => i.lagerort_id === ort.id).sort((a, b) => (a.datum !== b.datum ? (a.datum < b.datum ? 1 : -1) : INVENTUR_ARTEN.indexOf(a.art) - INVENTUR_ARTEN.indexOf(b.art)))

  async function loeschen(i: Inventur) {
    if (!confirm(`Inventur vom ${fmtDate(i.datum)} (${INVENTUR_ART_LABEL[i.art]}) löschen?`)) return
    try {
      await softDeleteRow('lager_inventuren', i.id)
      onFertig(`Inventur vom ${fmtDate(i.datum)} gelöscht`)
    } catch (e) {
      alert(`Löschen fehlgeschlagen: ${errorText(e)}`)
    }
  }

  return (
    <Modal title={`Inventur «${ort.name}»`} onClose={onClose}>
      <div className="space-y-4 text-sm" data-testid="inventur-dialog">
        {!alt && <p className="text-gray-700">Gemessener oder geschätzter Bestand. Er ersetzt alles bis und mit Stichtag; danach zählen Schnitte und Entnahmen wieder dazu.</p>}
        <Formular key={alt?.id ?? 'neu'} ort={ort} alle={alle} alt={alt} onFertig={onFertig} onAbbrechen={alt ? () => setAlt(null) : onClose} />
        {!alt && alle.length > 0 && (
          <section aria-label="Bisherige Inventuren" className="border-t pt-3">
            <h3 className="mb-1 text-base font-semibold text-gray-800">Bisherige Inventuren</h3>
            <ul className="divide-y rounded-lg ring-1 ring-gray-200">
              {alle.map((i) => (
                <li key={i.id} className="flex items-center gap-2 py-1.5 pl-3 pr-1" data-inventur={i.datum}>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-gray-900">
                      {fmtDate(i.datum)} · {fmtNum(i.kg_ts, 0)} kg TS
                    </span>
                    <span className="block break-words text-gray-700">{[INVENTUR_ART_LABEL[i.art], messungText(i, (v) => fmtNum(v)), i.notes].filter(Boolean).join(' · ')}</span>
                  </span>
                  <button type="button" className="grid h-12 w-12 shrink-0 place-items-center rounded-lg text-xl text-gray-700 active:bg-gray-100" aria-label={`Inventur vom ${fmtDate(i.datum)} ändern`} onClick={() => setAlt(i)}>
                    ✎
                  </button>
                  <button type="button" className="grid h-12 w-12 shrink-0 place-items-center rounded-lg text-xl text-red-800 active:bg-red-50" aria-label={`Inventur vom ${fmtDate(i.datum)} löschen`} onClick={() => void loeschen(i)}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  )
}

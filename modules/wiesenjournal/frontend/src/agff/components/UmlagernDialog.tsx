// Umlagern und Pressen (seit 0.58): Futter aus einem Lagerort (und Behälter) in einen anderen bringen, optional zu Ballen pressen.
// Speichern über lib/lagerUmlagern.ts; hat der Zielort einen Grundriss, entstehen die Ballen dort als Elemente.
import { useMemo, useState } from 'react'
import Modal from './Modal'
import { db } from '../db/db'
import { fmtNum, todayIso } from '../lib/format'
import { ballenAuswahl } from '../lib/weideBallen'
import { nz } from './NumFeld'
import { PLAN_TYP_LABEL, RUNDBALLEN_D_KEY, VORGABE_MASSE, rundballenDurchmesser } from '../lib/lagerPlan'
import { datumKurz, planSchichten, schichtKontext, schichtName } from '../lib/lagerSchichten'
import { chargeVorschlag, STAPEL_VORGABE, umlagernSpeichern, type UmlagernErgebnis } from '../lib/lagerUmlagern'
import { type LagerBestand } from '../lib/lager'
import type { Lagerort } from '../types'

const zahl = (v: string): number | null => {
  const t = v.trim()
  if (!t) return null
  const n = nz(t)
  return Number.isFinite(n) && n > 0 ? n : null
}
const feld = (v: number) => String(v).replace('.', ',')

export default function UmlagernDialog({ b, orte, onClose, onFertig }: { b: LagerBestand; orte: Lagerort[]; onClose: () => void; onFertig: (r: UmlagernErgebnis, ziel: string | null) => void }) {
  const o = b.ort
  const kontext = useMemo(() => schichtKontext(db(), b), [b])
  const behaelter = useMemo(() => planSchichten(o.plan, kontext).rechnungen, [o.plan, kontext])
  const [datum, setDatum] = useState(todayIso())
  const [element, setElement] = useState<string>(behaelter.length === 1 ? behaelter[0].id : '')
  const rechnung = behaelter.find((r) => r.id === element) ?? null
  const kandidaten = useMemo(() => {
    if (rechnung) return rechnung.zeilen.filter((z) => z.bekannt).map((z) => ({ id: z.schnitt, text: `${schichtName(z)}${z.datum ? ` vom ${datumKurz(z.datum)}` : ''}`, leer: z.status === 'abgetragen', ts: z.ts_pct }))
    return b.schnitte.map((x) => ({ id: x.usage_id, text: `${x.parzelle} vom ${datumKurz(x.datum)}`, leer: false, ts: kontext.info.get(x.usage_id)?.ts_pct ?? null }))
  }, [rechnung, b.schnitte, kontext])
  const [gewaehlt, setGewaehlt] = useState<string[]>(() => {
    const v = rechnung ? chargeVorschlag(rechnung) : null
    return v ? [v] : []
  })
  const [ziel, setZiel] = useState('')
  const [pressen, setPressen] = useState(true)
  const [art, setArt] = useState<'rund' | 'quader'>('rund')
  const [anzahl, setAnzahl] = useState('')
  const [durchm, setDurchm] = useState(() => feld(rundballenDurchmesser(db().getSetting<unknown>(RUNDBALLEN_D_KEY, null))))
  const [laenge, setLaenge] = useState(feld(VORGABE_MASSE.quaderballen.b))
  const [breite, setBreite] = useState(feld(VORGABE_MASSE.quaderballen.t))
  const [kgBallen, setKgBallen] = useState('')
  const [kg, setKg] = useState('')
  const [bezug, setBezug] = useState<'fs' | 'ts'>('fs')
  const [tsText, setTsText] = useState('')
  const [notiz, setNotiz] = useState('')
  const [fehler, setFehler] = useState<string | null>(null)

  const waehleElement = (id: string) => {
    setElement(id)
    const r = behaelter.find((x) => x.id === id)
    const v = r ? chargeVorschlag(r) : null
    setGewaehlt(v ? [v] : [])
  }
  const tsVon = gewaehlt.map((id) => kandidaten.find((k) => k.id === id)?.ts ?? null).find((t) => t != null) ?? null
  // Richtwert für das Ballengewicht aus dem Katalog (Heu ab 70 % TS), wie im Ballenrechner
  const richtwert = useMemo(() => {
    const ts = zahl(tsText) ?? tsVon
    const w = ballenAuswahl(db(), ts).find((x) => x.bestimmt === 'richtwert' && x.name.startsWith(art === 'rund' ? 'Rundballen' : 'Quaderballen'))
    return w ?? null
  }, [art, tsText, tsVon])
  const n = zahl(anzahl)
  const je = zahl(kgBallen)
  const mitJe = pressen && n != null && je != null
  const kgGes = mitJe ? n! * je! : zahl(kg)
  const effBezug: 'fs' | 'ts' = mitJe ? 'fs' : bezug
  const tsEff = zahl(tsText) ?? tsVon
  const kgTs = kgGes == null ? null : effBezug === 'ts' ? kgGes : tsEff != null ? (kgGes * tsEff) / 100 : null
  const ok = gewaehlt.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(datum) && (!pressen || (n != null && Number.isInteger(n)))
  const zielOrt = orte.find((x) => x.id === ziel) ?? null

  function speichern() {
    if (!ok) return
    try {
      const mitBallen = pressen && n != null
      const r = umlagernSpeichern(db(), {
        datum,
        quelle_ort: o.id,
        quelle_element: element || null,
        chargen: gewaehlt,
        ziel_ort: ziel || null,
        kg: kgGes,
        bezug: effBezug,
        ts_pct: effBezug === 'fs' ? zahl(tsText) : null,
        ballen: mitBallen
          ? { anzahl: n!, art, ...(art === 'rund' ? { durchmesser_m: zahl(durchm) ?? undefined } : { laenge_m: zahl(laenge) ?? undefined, breite_m: zahl(breite) ?? undefined }), ...(je != null ? { kg_je_ballen: je } : {}) }
          : null,
        notiz,
      })
      onFertig(r, zielOrt?.name ?? null)
      onClose()
    } catch (e) {
      setFehler(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <Modal title={`Umlagern oder pressen aus «${o.name}»`} onClose={onClose} onSubmit={ok ? speichern : undefined} wide>
      <div className="space-y-3 text-sm" data-testid="umlagern-maske">
        <p className="text-gray-700">
          Futter aus diesem Lager an einen anderen Ort bringen, zum Beispiel aus einer Box zu Rundballen pressen. Das ist keine Verfütterung: der Bestand sinkt hier und steigt am Zielort, die Auswertung der Fütterung zählt es nicht.
        </p>
        <label className="block">
          <span className="mb-1 block font-medium text-gray-700">Datum</span>
          <input type="date" className="inp h-11 text-base" aria-label="Datum der Umlagerung" value={datum} onChange={(e) => setDatum(e.target.value)} data-testid="umlagern-datum" />
        </label>
        {behaelter.length > 0 && (
          <label className="block">
            <span className="mb-1 block font-medium text-gray-700">Aus welchem Behälter?</span>
            <select className="inp h-11 w-full text-base" aria-label="Behälter" value={element} onChange={(e) => waehleElement(e.target.value)} data-testid="umlagern-behaelter">
              <option value="">– kein bestimmter Behälter –</option>
              {behaelter.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name || PLAN_TYP_LABEL[r.typ]} (Entnahme {r.entnahme === 'oben' ? 'oben' : r.entnahme === 'unten' ? 'unten' : 'Stirn'})
                </option>
              ))}
            </select>
          </label>
        )}
        <fieldset className="space-y-1">
          <legend className="mb-1 font-medium text-gray-700">Ursprungscharge (Schnitt){rechnung ? ` – Vorschlag nach Entnahmeseite: ${rechnung.entnahme === 'oben' ? 'oberste' : rechnung.entnahme === 'unten' ? 'unterste' : 'vorderste'} Schicht` : ''}</legend>
          {kandidaten.length === 0 ? (
            <p className="text-amber-900">In diesem Lagerort ist kein Schnitt eingelagert. Beim Schnitt unter «Ernte» → «Angaben» den Lagerort wählen.</p>
          ) : (
            kandidaten.map((k) => (
              <label key={k.id} className="flex min-h-11 items-center gap-2" data-charge={k.id}>
                <input type="checkbox" className="h-5 w-5" checked={gewaehlt.includes(k.id)} onChange={(e) => setGewaehlt(e.target.checked ? [...gewaehlt, k.id] : gewaehlt.filter((x) => x !== k.id))} />
                <span className={k.leer ? 'text-gray-500 line-through' : ''}>
                  {k.text}
                  {k.leer ? ' (schon ganz abgetragen)' : ''}
                </span>
              </label>
            ))
          )}
          {gewaehlt.length > 1 && <p className="text-gray-600">Bei mehreren Chargen wird die Menge gleichmässig aufgeteilt (Annahme, zu prüfen).</p>}
        </fieldset>
        <label className="block">
          <span className="mb-1 block font-medium text-gray-700">Wohin?</span>
          <select className="inp h-11 w-full text-base" aria-label="Zielort" value={ziel} onChange={(e) => setZiel(e.target.value)} data-testid="umlagern-ziel">
            <option value="">– keinem Lagerort zuordnen –</option>
            {orte
              .filter((x) => x.id !== o.id && x.aktiv)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                  {x.plan ? ' (mit Grundriss)' : ''}
                </option>
              ))}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="h-5 w-5" checked={pressen} onChange={(e) => setPressen(e.target.checked)} data-testid="umlagern-pressen" />
          Zu Ballen gepresst
        </label>
        {pressen && (
          <div className="space-y-2 rounded-lg p-2 ring-1 ring-gray-300" data-testid="umlagern-ballen">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ballenart">
              {(['rund', 'quader'] as const).map((a) => (
                <button key={a} type="button" aria-pressed={a === art} className={`chip ${a === art ? 'chip-on' : 'chip-off'} min-h-11 px-4 text-sm`} onClick={() => setArt(a)}>
                  {a === 'rund' ? 'Rundballen' : 'Quaderballen'}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="block">
                <span className="mb-1 block font-medium text-gray-700">Anzahl Ballen</span>
                <input className="inp h-11 w-24 text-base" inputMode="numeric" aria-label="Anzahl Ballen" value={anzahl} onChange={(e) => setAnzahl(e.target.value)} data-testid="umlagern-anzahl" />
              </label>
              {art === 'rund' ? (
                <label className="block">
                  <span className="mb-1 block font-medium text-gray-700">Durchmesser (m)</span>
                  <input className="inp h-11 w-24 text-base" inputMode="decimal" aria-label="Durchmesser in Metern" value={durchm} onChange={(e) => setDurchm(e.target.value)} />
                </label>
              ) : (
                <>
                  <label className="block">
                    <span className="mb-1 block font-medium text-gray-700">Länge (m)</span>
                    <input className="inp h-11 w-24 text-base" inputMode="decimal" aria-label="Länge in Metern" value={laenge} onChange={(e) => setLaenge(e.target.value)} />
                  </label>
                  <label className="block">
                    <span className="mb-1 block font-medium text-gray-700">Breite (m)</span>
                    <input className="inp h-11 w-24 text-base" inputMode="decimal" aria-label="Breite in Metern" value={breite} onChange={(e) => setBreite(e.target.value)} />
                  </label>
                </>
              )}
              <label className="block">
                <span className="mb-1 block font-medium text-gray-700">kg je Ballen (frisch)</span>
                <input className="inp h-11 w-28 text-base" inputMode="decimal" aria-label="kg je Ballen" placeholder={richtwert ? String(richtwert.gewicht_kg) : ''} value={kgBallen} onChange={(e) => setKgBallen(e.target.value)} data-testid="umlagern-kg-ballen" />
              </label>
            </div>
            {richtwert && (
              <p className="text-gray-600">
                Richtwert {richtwert.name}: {richtwert.gewicht_kg} kg bei {richtwert.ts_pct ?? '–'} % TS (Annahme, zu prüfen; besser ein paar Ballen wägen).{' '}
                <button type="button" className="min-h-11 px-1 text-brand-800 underline" onClick={() => setKgBallen(String(richtwert.gewicht_kg))}>
                  übernehmen
                </button>
              </p>
            )}
            {zielOrt?.plan ? (
              <p className="text-gray-700">Im Grundriss von «{zielOrt.name}» werden die Ballen eingezeichnet (bis {STAPEL_VORGABE} übereinander, Annahme), danach im Plan verschiebbar.</p>
            ) : zielOrt ? (
              <p className="text-gray-700">«{zielOrt.name}» hat keinen Grundriss: die Ballen sind dem Ort zugeordnet, aber nicht eingezeichnet.</p>
            ) : null}
          </div>
        )}
        {!mitJe && (
          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="mb-1 block font-medium text-gray-700">Menge (kg)</span>
              <input className="inp h-11 w-28 text-base" inputMode="decimal" aria-label="Menge in kg" value={kg} onChange={(e) => setKg(e.target.value)} data-testid="umlagern-kg" />
            </label>
            <div className="flex gap-1.5" role="group" aria-label="Bezug der Menge">
              {(['fs', 'ts'] as const).map((x) => (
                <button key={x} type="button" aria-pressed={x === bezug} className={`chip ${x === bezug ? 'chip-on' : 'chip-off'} min-h-11 px-4 text-sm`} onClick={() => setBezug(x)}>
                  {x === 'fs' ? 'frisch (FS)' : 'Trockensubstanz (TS)'}
                </button>
              ))}
            </div>
          </div>
        )}
        {effBezug === 'fs' && (
          <label className="block">
            <span className="mb-1 block font-medium text-gray-700">TS-Gehalt (%)</span>
            <input className="inp h-11 w-28 text-base" inputMode="decimal" aria-label="TS-Gehalt in Prozent" placeholder={tsVon != null ? String(tsVon) : ''} value={tsText} onChange={(e) => setTsText(e.target.value)} data-testid="umlagern-ts" />
            <span className="mt-1 block text-gray-600">Leer = TS des Ursprungsschnitts{tsVon != null ? ` (${fmtNum(tsVon, 0)} %)` : ' (keiner erfasst: ohne TS wird nicht gerechnet)'}.</span>
          </label>
        )}
        <p className="font-medium text-gray-900" data-testid="umlagern-vorschau">
          {kgTs != null ? `≈ ${fmtNum(kgTs / 100, 1)} dt TS werden aus «${o.name}» abgezogen${zielOrt ? ` und bei «${zielOrt.name}» gezählt` : ''}.` : 'Ohne Menge und TS lässt sich der Bestand nicht anpassen; die Umlagerung wird trotzdem festgehalten.'}
        </p>
        <label className="block">
          <span className="mb-1 block font-medium text-gray-700">Notiz</span>
          <input className="inp h-11 w-full text-base" aria-label="Notiz zur Umlagerung" value={notiz} onChange={(e) => setNotiz(e.target.value)} />
        </label>
        {fehler && (
          <p className="text-red-800" role="alert">
            {fehler}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
          <button type="button" className="btn min-h-11" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn-primary min-h-11" disabled={!ok} onClick={speichern} data-testid="umlagern-speichern">
            Speichern
          </button>
        </div>
      </div>
    </Modal>
  )
}

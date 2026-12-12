// Heubelüftung einer Box (seit 0.57): Angaben zu Rost und Lüfter bearbeiten (im Blatt der Box im Grundriss-Editor) und lesen
// (Einzelheiten des Lagerorts), dazu der Knopf «In DryWatch öffnen». Rechnen und Adresse: lib/belueftung.ts, Liste: lib/heuluefter.ts.
import { useEffect, useMemo, useState } from 'react'
import {
  BAU_LABEL, KITTL_QUELLE, ROST_MAX_CM, belueftungText, drywatchAdresse, drywatchBasis, belueftungRueckwegAdresse, rostEffektiv, rostHoeheKittl,
  type BelueftungBau, type LagerBelueftung,
} from '../lib/belueftung'
import { LUEFTER_QUELLE, luefterKennzahlen, luefterListeLaden, luefterName, luefterSuchen, type Luefter } from '../lib/heuluefter'
import { elementBelueftung, rund2, type LagerPlan, type LagerPlanElement } from '../lib/lagerPlan'
import type { SchichtZeile } from '../lib/lagerSchichten'
import { NumFeld, fmtM, nz } from './NumFeld'

const flaecheVon = (el: Pick<LagerPlanElement, 'b' | 't'>) => rund2(el.b * el.t)

/** Zahlenfeld, leer erlaubt (= keine Angabe) */
function OptZahl({ label, wert, max, onWert, testid }: { label: string; wert: number | null; max: number; onWert: (v: number | null) => void; testid?: string }) {
  const [text, setText] = useState(wert == null ? '' : fmtM(wert))
  const [fokus, setFokus] = useState(false)
  useEffect(() => {
    if (!fokus) setText(wert == null ? '' : fmtM(wert))
  }, [wert, fokus])
  const ok = text.trim() === '' || (Number.isFinite(nz(text)) && nz(text) > 0 && nz(text) <= max)
  return (
    <label className="block">
      <span className="mb-0.5 block text-sm font-medium text-gray-700">{label}</span>
      <input
        className={`inp h-11 w-24 text-base ${ok ? '' : 'border-red-700'}`}
        inputMode="decimal"
        aria-label={label}
        aria-invalid={!ok}
        value={text}
        data-testid={testid}
        onFocus={() => setFokus(true)}
        onBlur={() => setFokus(false)}
        onChange={(e) => {
          setText(e.target.value)
          if (e.target.value.trim() === '') onWert(null)
          else if (Number.isFinite(nz(e.target.value)) && nz(e.target.value) > 0 && nz(e.target.value) <= max) onWert(nz(e.target.value))
        }}
      />
    </label>
  )
}

/** Auswahl aus der Bundesliste FAT 607: Suche nach Hersteller, Modell oder Handelsname */
function LuefterWahl({ onWahl }: { onWahl: (l: Luefter) => void }) {
  const [liste, setListe] = useState<Luefter[] | null>(null)
  const [fehler, setFehler] = useState(false)
  const [suche, setSuche] = useState('')
  useEffect(() => {
    let aktiv = true
    luefterListeLaden().then((l) => aktiv && setListe(l), () => aktiv && setFehler(true))
    return () => {
      aktiv = false
    }
  }, [])
  const treffer = useMemo(() => (liste ? luefterSuchen(liste, suche) : []), [liste, suche])
  return (
    <div className="space-y-1" data-testid="luefter-wahl">
      <label className="block">
        <span className="mb-0.5 block text-sm font-medium text-gray-700">Lüfter suchen (Hersteller, Modell oder Handelsname)</span>
        <input className="inp h-11 w-full text-base" aria-label="Lüfter suchen" value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="z. B. Lanker BL 19" data-testid="luefter-suche" />
      </label>
      {fehler && <p className="text-red-800" role="alert">Die Lüfterliste liess sich nicht laden.</p>}
      {!liste && !fehler && <p className="text-gray-600">Liste wird geladen …</p>}
      {liste && !suche.trim() && <p className="text-gray-600">{liste.length} Lüfter in der Liste. Quelle: {LUEFTER_QUELLE}.</p>}
      {liste && suche.trim() && treffer.length === 0 && <p className="text-gray-700">Kein Lüfter gefunden.</p>}
      {treffer.length > 0 && (
        <ul className="max-h-56 divide-y overflow-y-auto rounded-lg ring-1 ring-gray-300" aria-label="Treffer" data-testid="luefter-treffer">
          {treffer.map((l) => (
            <li key={`${l.hersteller}~${l.modell}`}>
              <button type="button" className="block min-h-11 w-full px-2 py-1 text-left hover:bg-gray-50" onClick={() => onWahl(l)} data-testid="luefter-treffer-el">
                <b>{luefterName(l)}</b>
                <span className="block text-gray-700">{luefterKennzahlen(l)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Bearbeiten der Belüftungsangaben einer Box; `mit` ändert den Plan über den Verlauf des Editors */
export function BelueftungEditor({ el, mit }: { el: LagerPlanElement; mit: (f: (p: LagerPlan, id: string) => LagerPlan, key?: string) => void }) {
  const b = el.belueftung ?? null
  const flaeche = flaecheVon(el)
  const [suche, setSuche] = useState(false)
  const [eigenModus, setEigenModus] = useState(!!b?.lf_eigen)
  const set = (f: (alt: LagerBelueftung) => LagerBelueftung, key?: string) => mit((p, id) => elementBelueftung(p, id, f(p.elemente.find((e) => e.id === id)?.belueftung ?? {})), key)
  if (!b) {
    return (
      <section className="space-y-1 rounded-lg p-2 ring-1 ring-gray-300" aria-label="Heubelüftung" data-testid="belueftung-editor">
        <h4 className="font-semibold text-gray-900">Heubelüftung</h4>
        <p className="text-gray-600">Rost und Lüfter dieser Box hinterlegen; DryWatch rechnet damit.</p>
        <button type="button" className="btn min-h-11 px-3" onClick={() => set(() => ({ rost_auto: true }))} data-testid="belueftung-anlegen">
          Belüftung hinterlegen
        </button>
      </section>
    )
  }
  const rost = rostEffektiv(b, flaeche)
  const eigenRost = !(b.rost_auto || b.rost_cm == null)
  const ohneLf = (a: LagerBelueftung): LagerBelueftung => {
    const { lf: _l, lf_eigen: _e, ...rest } = a
    void _l
    void _e
    return rest
  }
  return (
    <section className="space-y-2 rounded-lg p-2 ring-1 ring-gray-300" aria-label="Heubelüftung" data-testid="belueftung-editor">
      <div className="flex items-center gap-2">
        <h4 className="min-w-0 flex-1 font-semibold text-gray-900">Heubelüftung</h4>
        <button type="button" className="btn min-h-11 px-3 text-red-800" onClick={() => mit((p, id) => elementBelueftung(p, id, null))} data-testid="belueftung-entfernen">
          Angaben entfernen
        </button>
      </div>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium text-gray-700">Rosthöhe</legend>
        <div className="flex flex-wrap items-end gap-2">
          <button type="button" className={`btn min-h-11 px-3 ${eigenRost ? '' : 'border-brand-700 bg-brand-100 font-semibold'}`} aria-pressed={!eigenRost} onClick={() => set((a) => ({ ...a, rost_auto: true }))} data-testid="rost-kittl">
            {eigenRost ? '' : '✓ '}Nach Kittl: <b data-testid="rost-kittl-wert">{rostHoeheKittl(flaeche)} cm</b>
          </button>
          <button
            type="button"
            className={`btn min-h-11 px-3 ${eigenRost ? 'border-brand-700 bg-brand-100 font-semibold' : ''}`}
            aria-pressed={eigenRost}
            onClick={() => set((a) => {
              const { rost_auto: _r, ...rest } = a
              void _r
              return { ...rest, rost_cm: a.rost_cm ?? rostHoeheKittl(flaeche) }
            })}
            data-testid="rost-eigen"
          >
            {eigenRost ? '✓ ' : ''}Eigene Höhe
          </button>
          {eigenRost && <NumFeld label="Rosthöhe (cm)" wert={b.rost_cm ?? rost.cm} min={1} max={ROST_MAX_CM} onWert={(v) => set((a) => ({ ...a, rost_cm: v }), `rost-${el.id}`)} />}
        </div>
        <p className="text-gray-700">Stockfläche {fmtM(flaeche)} m²; es gilt {rost.kittl ? 'der Vorschlag nach Kittl' : 'deine Höhe'}: <b>{fmtM(rost.cm)} cm</b>.</p>
        <p className="text-gray-600">Vorschlag nach {KITTL_QUELLE} (linear zwischen den Stützstellen, Annahme, zu prüfen); überschreibbar.</p>
      </fieldset>
      <label className="block">
        <span className="mb-0.5 block text-sm font-medium text-gray-700">Bauart</span>
        <select
          className="inp h-11 w-full text-base"
          aria-label="Bauart der Belüftung"
          value={b.bau ?? ''}
          onChange={(e) => set((a) => {
            const { bau: _b, ...rest } = a
            void _b
            return e.target.value ? { ...rest, bau: e.target.value as BelueftungBau } : rest
          })}
        >
          <option value="">nicht angegeben</option>
          {(Object.keys(BAU_LABEL) as BelueftungBau[]).map((k) => (
            <option key={k} value={k}>
              {BAU_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="space-y-1" data-testid="belueftung-luefter">
        <legend className="text-sm font-medium text-gray-700">Lüfter</legend>
        {b.lf && (
          <p data-testid="luefter-gewaehlt">
            <b>{b.lf.hersteller}{b.lf.handelsname ? ` ${b.lf.handelsname}` : ''}</b> (Nr. {b.lf.modell}){b.lf.kw != null ? `, ${fmtM(b.lf.kw)} kW` : ''}
          </p>
        )}
        {!b.lf && !b.lf_eigen && <p className="text-gray-600">Noch kein Lüfter gewählt.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn min-h-11 px-3" aria-pressed={suche && !eigenModus} onClick={() => { setSuche(!suche); setEigenModus(false) }} data-testid="luefter-liste-oeffnen">
            Aus der Bundesliste wählen
          </button>
          <button type="button" className="btn min-h-11 px-3" aria-pressed={eigenModus} onClick={() => { setEigenModus(!eigenModus); setSuche(false) }} data-testid="luefter-eigen-oeffnen">
            Eigener Lüfter
          </button>
          {(b.lf || b.lf_eigen) && (
            <button type="button" className="btn min-h-11 px-3 text-red-800" onClick={() => { set(ohneLf); setEigenModus(false) }} data-testid="luefter-weg">
              Lüfter entfernen
            </button>
          )}
        </div>
        {suche && !eigenModus && (
          <LuefterWahl
            onWahl={(l) => {
              set((a) => ({ ...ohneLf(a), lf: { hersteller: l.hersteller, modell: l.modell, ...(l.handelsname ? { handelsname: l.handelsname } : {}), ...(l.kw != null ? { kw: l.kw } : {}) } }))
              setSuche(false)
            }}
          />
        )}
        {eigenModus && <EigenerLuefter b={b} onAendern={(e) => set((a) => ({ ...ohneLf(a), ...(e ? { lf_eigen: e } : {}) }), `lf-${el.id}`)} />}
        <p className="text-gray-600">Liste: {LUEFTER_QUELLE}. Die Liste wird erst geladen, wenn du sie öffnest.</p>
      </fieldset>
      <label className="block">
        <span className="mb-0.5 block text-sm font-medium text-gray-700">Notiz (freiwillig)</span>
        <input
          className="inp h-11 w-full text-base"
          aria-label="Notiz zur Belüftung"
          maxLength={200}
          value={b.notiz ?? ''}
          onChange={(e) => set((a) => {
            const { notiz: _n, ...rest } = a
            void _n
            return e.target.value.trim() ? { ...rest, notiz: e.target.value } : rest
          }, `notiz-${el.id}`)}
        />
      </label>
    </section>
  )
}

/** Eigener Lüfter: Felder bleiben lokal, der Plan bekommt sie, sobald ein Name da ist */
function EigenerLuefter({ b, onAendern }: { b: LagerBelueftung; onAendern: (e: { name: string; kw?: number; q_m3s?: number; p_mbar?: number } | null) => void }) {
  const [name, setName] = useState(b.lf_eigen?.name ?? '')
  const [kw, setKw] = useState<number | null>(b.lf_eigen?.kw ?? null)
  const [q, setQ] = useState<number | null>(b.lf_eigen?.q_m3s ?? null)
  const [p, setP] = useState<number | null>(b.lf_eigen?.p_mbar ?? null)
  const push = (n: string, k: number | null, qq: number | null, pp: number | null) =>
    onAendern(n.trim() ? { name: n.trim(), ...(k != null ? { kw: k } : {}), ...(qq != null ? { q_m3s: qq } : {}), ...(pp != null ? { p_mbar: pp } : {}) } : null)
  return (
    <div className="space-y-1" data-testid="luefter-eigen">
      <label className="block">
        <span className="mb-0.5 block text-sm font-medium text-gray-700">Name des Lüfters</span>
        <input className="inp h-11 w-full text-base" aria-label="Name des eigenen Lüfters" maxLength={60} value={name} onChange={(e) => { setName(e.target.value); push(e.target.value, kw, q, p) }} data-testid="luefter-eigen-name" />
      </label>
      <div className="flex flex-wrap gap-3">
        <OptZahl label="Leistung (kW)" wert={kw} max={500} onWert={(v) => { setKw(v); push(name, v, q, p) }} testid="luefter-eigen-kw" />
        <OptZahl label="Luftmenge (m³/s)" wert={q} max={100} onWert={(v) => { setQ(v); push(name, kw, v, p) }} testid="luefter-eigen-q" />
        <OptZahl label="Druck (mbar)" wert={p} max={50} onWert={(v) => { setP(v); push(name, kw, q, v) }} testid="luefter-eigen-p" />
      </div>
      <p className="text-gray-600">Luftmenge und Druck im Betriebspunkt (siehe Typenschild oder Kennlinie des Lüfters). Ohne Namen wird nichts gespeichert.</p>
    </div>
  )
}

/** Lesen: knappe Zeile und Knopf «In DryWatch öffnen» (nur wenn DryWatch eingerichtet und nicht im Offline-Paket) */
export function BelueftungAnsicht({ ortId, ortName, el, schichten }: { ortId: string; ortName: string; el: LagerPlanElement; schichten?: readonly SchichtZeile[] }) {
  const b = el.belueftung
  if (!b || el.typ !== 'box') return null
  const basis = drywatchBasis()
  const href = basis ? drywatchAdresse({ basis, zurueck: belueftungRueckwegAdresse(), ortId, ortName, el, schichten }) : null
  return (
    <div className="mt-0.5 space-y-1" data-testid="belueftung-ansicht" data-behaelter={el.name ?? ''}>
      <p className="text-gray-800" data-testid="belueftung-text">
        {belueftungText(b, flaecheVon(el))}
        {b.notiz ? <span className="text-gray-600"> · {b.notiz}</span> : null}
      </p>
      {href && (
        <>
          <a href={href} target="_blank" rel="noopener" className="btn inline-flex min-h-11 items-center px-3" data-testid="drywatch-oeffnen">
            In DryWatch öffnen
          </a>
          <p className="text-sm text-gray-600">Übergeben werden nur Fläche, Rost, Lüfter und die Schichten (Kennung, Dicke, TS, Datum) in der Adresse. In DryWatch wird erst nach deiner Bestätigung gespeichert.</p>
        </>
      )}
    </div>
  )
}

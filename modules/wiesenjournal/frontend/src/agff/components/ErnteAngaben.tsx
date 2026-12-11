// Ernte-Angaben eines Schnitts (seit 0.40): Gewicht je Einheit (auch aus einer Ballenart), TS bei der Ernte, geerntete Fläche,
// Stadium, botanischer Typ, Bodentrocknung und Futterwerte je kg TS. Ergebnis (kg TS, dt TS, kg TS je ha) sofort sichtbar.
import { Link } from '../fmis/router'
import { useMemo, useState } from 'react'
import { db } from '../db/db'
import { useQuery } from '../hooks/useQuery'
import LagerDialog from './LagerDialog'
import { lagerorteListe, lagerVerteilung } from '../lib/lager'
import { chargeLagerung, chargeText } from '../lib/lagerHerkunft'
import { fmtNum, YIELD_UNIT_LABEL } from '../lib/format'
import { feld, zahl } from '../lib/weideEinrichten'
import { ballenAuswahl, gewichtBeiTs } from '../lib/weideBallen'
import { bodentrocknungAbzug, BODENTROCKNUNG_FAKTOR, EINHEIT_MIT_GEWICHT, ERNTE_LEER, ernteRechnen, FUTTERWERT_LABEL, FUTTERWERTE } from '../lib/ernte'
import { aufwuchsFuer, PRATUM_LABEL, qualitaetLink, qualitaetRef, qualitaetVerfuegbar } from '../lib/qualitaet'
import { belueftungWerte, ernteBelueftungBereinigen } from '../lib/belueftung'
import type { ErnteAngaben, LagerAnteil, YieldUnit } from '../types'

/** Der Schnitt, zu dem die Angaben gehören (für «Qualität schätzen»); id null = noch nicht gespeichert */
export interface SchnittBezug {
  parcel_id: string
  parzelle: string
  datum: string
  usage_type: string
  id: string | null
}

type Text = Record<Exclude<keyof ErnteAngaben, 'lager' | 'belueftung'>, string>
const ZAHLEN: (keyof Text)[] = ['kg_je_einheit', 'ts_pct', 'flaeche_a', 'stadium', ...FUTTERWERTE]

const alsText = (e: ErnteAngaben | null): Text => {
  const x = { ...ERNTE_LEER, ...(e ?? {}) }
  return Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'lager' && k !== 'belueftung').map(([k, v]) => [k, typeof v === 'number' ? feld(v) : v == null ? '' : String(v)])) as Text
}

/** leer (nichts eingetragen) → null */
function alsAngaben(t: Text, alt: ErnteAngaben | null): ErnteAngaben | null {
  const e: ErnteAngaben = { ...ERNTE_LEER, ...(alt ?? {}) }
  for (const k of ZAHLEN) (e as unknown as Record<string, number | null>)[k] = zahl(t[k])
  e.botanik = t.botanik.trim() || null
  e.bodentrocknung = t.bodentrocknung === 'true' ? true : t.bodentrocknung === 'false' ? false : null
  e.ballenart = t.ballenart || null
  if (!e.lager?.length) delete e.lager
  if (!e.belueftung?.length) delete e.belueftung
  const etwas = ZAHLEN.some((k) => e[k] != null) || e.botanik || e.bodentrocknung != null || !!e.lager?.length || !!e.belueftung?.length
  return etwas ? e : null
}

export default function ErnteAngabenEditor({
  wert,
  menge,
  einheit,
  parzelleA,
  onChange,
  schnitt,
}: {
  wert: ErnteAngaben | null
  menge: number | null
  einheit: YieldUnit | null
  parzelleA: number | null
  onChange: (e: ErnteAngaben | null) => void
  schnitt?: SchnittBezug
}) {
  const [t, setT] = useState<Text>(() => alsText(wert))
  // Herkunft der Futterwerte: von Hand geändert → «eigen»
  // (zusammen mit dem Lager, das nicht als Text eingegeben wird)
  const [herkunft, setHerkunft] = useState<Pick<ErnteAngaben, 'werte_quelle' | 'werte_ref' | 'lager' | 'belueftung'>>({ werte_quelle: wert?.werte_quelle ?? null, werte_ref: wert?.werte_ref ?? null, lager: wert?.lager, belueftung: wert?.belueftung })
  const setLager = (l: LagerAnteil[]) => {
    const h = { ...herkunft, lager: l }
    setHerkunft(h)
    onChange(alsAngaben(t, { ...ERNTE_LEER, ...(wert ?? {}), ...h }))
  }
  const belueftungWeg = (ref: string) => {
    const h = { ...herkunft, belueftung: (herkunft.belueftung ?? []).filter((b) => b.ref !== ref) }
    setHerkunft(h)
    onChange(alsAngaben(t, { ...ERNTE_LEER, ...(wert ?? {}), ...h }))
  }
  const set = (teil: Partial<Text>) => {
    const neu = { ...t, ...teil }
    const h = Object.keys(teil).some((k) => (FUTTERWERTE as readonly string[]).includes(k)) ? { ...herkunft, werte_quelle: 'eigen' as const, werte_ref: null } : herkunft
    setT(neu)
    setHerkunft(h)
    onChange(alsAngaben(neu, { ...ERNTE_LEER, ...(wert ?? {}), ...h }))
  }
  const angaben = alsAngaben(t, { ...ERNTE_LEER, ...(wert ?? {}), ...herkunft })
  const r = ernteRechnen({ yield_amount: menge, yield_unit: einheit, ernte: angaben }, parzelleA)
  const ballen = useMemo(() => (einheit === 'rb' ? ballenAuswahl(db(), zahl(t.ts_pct)) : []), [einheit, t.ts_pct])
  const nz = (k: keyof Text, label: string, breite = 'w-20', einheitText?: string) => (
    <label className="flex items-center gap-1">
      <span>{label}</span>
      <input className={`inp ${breite} text-right`} inputMode="decimal" aria-label={label} value={t[k]} onChange={(e) => set({ [k]: e.target.value })} />
      {einheitText && <span className="text-gray-500">{einheitText}</span>}
    </label>
  )
  return (
    <div className="space-y-2 text-xs text-gray-700" data-testid="ernte-angaben">
      <div className="flex flex-wrap items-center gap-3">
        {einheit && EINHEIT_MIT_GEWICHT.has(einheit) && nz('kg_je_einheit', 'kg je Einheit', 'w-20', 'kg FS')}
        {einheit !== 'dt_ts' && nz('ts_pct', 'TS bei der Ernte', 'w-16', '%')}
        {nz('flaeche_a', 'geerntete Fläche', 'w-20', parzelleA ? `a (leer = ${feld(parzelleA)} a)` : 'a')}
      </div>
      {einheit === 'rb' && ballen.length > 0 && (
        <label className="flex flex-wrap items-center gap-1">
          Gewicht aus Ballenart
          <select
            className="inp"
            aria-label="Ballenart"
            value={t.ballenart}
            onChange={(e) => {
              const b = ballen.find((x) => x.art === e.target.value)
              set({ ballenart: e.target.value, ...(b ? { kg_je_einheit: feld(Math.round(gewichtBeiTs(b.gewicht_kg, b.ts_pct, zahl(t.ts_pct)))) } : {}) })
            }}
          >
            <option value="">–</option>
            {ballen.map((b) => (
              <option key={b.art} value={b.art}>
                {b.name} ({b.gewicht_kg} kg{b.bestimmt === 'richtwert' ? ', Richtwert, zu prüfen' : ''})
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {nz('stadium', 'Stadium', 'w-14')}
        <label className="flex items-center gap-1">
          Botanik
          <input className="inp w-16" aria-label="botanischer Typ" placeholder="G, GR, ER …" value={t.botanik} onChange={(e) => set({ botanik: e.target.value })} />
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={t.bodentrocknung === 'true'} onChange={(e) => set({ bodentrocknung: e.target.checked ? 'true' : '' })} />
          Bodentrocknung
        </label>
      </div>
      <fieldset className="flex flex-wrap items-center gap-3">
        <legend className="mb-1">Futterwert je kg TS</legend>
        {FUTTERWERTE.map((k) => nz(k, FUTTERWERT_LABEL[k].kurz, 'w-16', FUTTERWERT_LABEL[k].einheit))}
      </fieldset>
      {t.bodentrocknung === 'true' && (t.nel_mj || t.apde_g) && (
        <button
          type="button"
          className="inline-flex min-h-6 items-center text-brand-800 underline"
          onClick={() => {
            const e = bodentrocknungAbzug(alsAngaben(t, wert) ?? ERNTE_LEER)
            set({ nel_mj: feld(e.nel_mj), apde_g: feld(e.apde_g) })
          }}
        >
          Abzug Bodentrocknung (NEL × {BODENTROCKNUNG_FAKTOR.nel_mj}, APDE × {BODENTROCKNUNG_FAKTOR.apde_g}; wie im Excel, zu prüfen)
        </button>
      )}
      <LagerAbschnitt lager={herkunft.lager ?? []} onChange={setLager} menge={menge} einheit={einheit} angaben={angaben} />
      {schnitt?.id && <ChargeHeute id={schnitt.id} />}
      {(herkunft.belueftung?.length ?? 0) > 0 && (
        <section className="space-y-1 rounded bg-gray-50 p-1" aria-label="Belüftung" data-testid="ernte-belueftung">
          <h4 className="font-semibold text-gray-800">Belüftung (aus DryWatch, nur Anzeige)</h4>
          <ul className="space-y-1">
            {ernteBelueftungBereinigen(herkunft.belueftung).map((b) => (
              <li key={b.ref || 'ohne'} className="flex flex-wrap items-start gap-2">
                <span className="min-w-0 flex-1 break-words">
                  {b.lager ? <b>{b.lager}: </b> : null}
                  {belueftungWerte(b).join(' · ')}
                  {b.hinweis ? ` · «${b.hinweis}»` : ''}
                  <span className="block text-gray-500">Stand {b.stand.replace('T', ' ')}, Quelle {b.quelle === 'drywatch-ha' ? 'DryWatch (Home Assistant)' : 'DryWatch'}</span>
                </span>
                <button type="button" className="inline-flex min-h-11 items-center px-2 text-red-800 underline" onClick={() => belueftungWeg(b.ref)} data-testid="belueftung-entfernen">
                  Entfernen
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {herkunft.werte_quelle === 'pratum' && <p className="text-gray-500">{PRATUM_LABEL}{herkunft.werte_ref ? ` (${herkunft.werte_ref})` : ''}.</p>}
      {herkunft.werte_quelle === 'futterwert' && <p className="text-gray-500">Futterwerte aus der Futterwert-App{herkunft.werte_ref ? ` (${herkunft.werte_ref})` : ''}.</p>}
      {schnitt && qualitaetVerfuegbar() && <QualitaetBlock schnitt={schnitt} stadium={zahl(t.stadium)} botanik={t.botanik} />}
      <p className="rounded bg-gray-50 p-1" data-testid="ernte-ergebnis">
        {r.kg_ts != null ? (
          <>
            <strong>{fmtNum(r.kg_ts, 0)} kg TS</strong> = {fmtNum(r.kg_ts / 100, 1)} dt TS
            {r.kg_ts_ha != null && <> · {fmtNum(r.kg_ts_ha, 0)} kg TS je ha</>}
          </>
        ) : r.fehlt === 'gewicht' ? (
          'Für kg TS fehlt das Gewicht je Einheit.'
        ) : r.fehlt === 'ts' ? (
          'Für kg TS fehlt der TS-Gehalt.'
        ) : (
          'Für kg TS fehlen Menge und Einheit.'
        )}
      </p>
    </div>
  )
}

/** Block «Qualität schätzen»: zwei Links in einem neuen Tab; die Werte stehen nur im Hash der Adresse */
function QualitaetBlock({ schnitt, stadium, botanik }: { schnitt: SchnittBezug; stadium: number | null; botanik: string }) {
  const e = {
    bez: schnitt.parzelle,
    datum: schnitt.datum,
    usage_type: schnitt.usage_type,
    aufwuchs: aufwuchsFuer(db(), schnitt.parcel_id, schnitt.datum, schnitt.id),
    stadium,
    botanik,
    ref: schnitt.id ? qualitaetRef('s', schnitt.id) : qualitaetRef('p', schnitt.parcel_id),
  }
  const knopf = 'btn inline-flex min-h-11 items-center justify-center text-center text-sm'
  return (
    <fieldset className="space-y-2 rounded border border-brand-800/30 p-2 text-sm text-gray-700" data-testid="qualitaet-block">
      <legend className="px-1 font-semibold text-gray-800">Qualität schätzen</legend>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <a className={knopf} href={qualitaetLink('pratum', e)} target="_blank" rel="noopener" data-testid="qualitaet-pratum">
          Prognose mit Pratum ↗
        </a>
        <a className={knopf} href={qualitaetLink('futter', e)} target="_blank" rel="noopener" data-testid="qualitaet-futter">
          Fertiges Futter beurteilen (Futter-App) ↗
        </a>
      </div>
      <p className="text-sm text-gray-600">
        Pratum: stehendes Futter vor oder während der Ernte (Bestand, Stadium, Feldbedingungen, Konservierbarkeit). Futter-App: fertiges Futter
        (Sensorik, Gärqualität, Labor). Übergeben werden Parzellenname, Datum, Futterart, Stadium und botanischer Typ, nur im Browser, nichts geht an einen Server.
        In der anderen App am Schluss «Ins Wiesenjournal übernehmen» wählen.
        {!schnitt.id && ' Der Schnitt ist noch nicht gespeichert; der Bezug geht an die Parzelle.'}
      </p>
    </fieldset>
  )
}

type Zeile = { ort: string; menge: string }
const NEUER_ORT = '__neu'

/**
 * Abschnitt «Eingelagert in» (seit 0.53): ein oder mehrere Lagerorte mit Menge in der Einheit des Schnitts. Ein Ort ohne Menge
 * heisst «der ganze Schnitt». Ohne Lagerorte nur ein Link zur Seite «Lager».
 */
function LagerAbschnitt({ lager, onChange, menge, einheit, angaben }: { lager: LagerAnteil[]; onChange: (l: LagerAnteil[]) => void; menge: number | null; einheit: YieldUnit | null; angaben: ErnteAngaben | null }) {
  const { data: orte } = useQuery((s) => lagerorteListe(s), [])
  const [zeilen, setZeilen] = useState<Zeile[]>(() => lager.map((a) => ({ ort: a.ort, menge: a.menge != null ? feld(a.menge) : '' })))
  const [neuFuer, setNeuFuer] = useState<number | null>(null)
  const raus = (z: Zeile[]) => z.filter((x) => x.ort).map<LagerAnteil>((x) => ({ ort: x.ort, menge: zahl(x.menge) }))
  const setz = (z: Zeile[]) => {
    setZeilen(z)
    onChange(raus(z))
  }
  const aendern = (i: number, teil: Partial<Zeile>) => setz(zeilen.map((x, j) => (j === i ? { ...x, ...teil } : x)))
  if (orte.length === 0 && zeilen.length === 0)
    return (
      <p className="text-gray-700" data-testid="lager-abschnitt">
        Eingelagert in: noch keine Lagerorte.{' '}
        <Link to="/lager" className="inline-flex min-h-11 items-center text-brand-800 underline">
          Lagerorte anlegen
        </Link>
      </p>
    )
  const v = lagerVerteilung({ yield_amount: menge, yield_unit: einheit, ernte: angaben })
  const einheitText = einheit ? (YIELD_UNIT_LABEL[einheit] ?? einheit) : ''
  const viele = zeilen.length > 1
  return (
    <fieldset className="space-y-2 rounded border border-gray-300 p-2" data-testid="lager-abschnitt">
      <legend className="px-1 text-sm font-semibold text-gray-800">Eingelagert in</legend>
      {zeilen.length === 0 && (
        <button type="button" className="btn min-h-11 text-sm" onClick={() => setz([{ ort: '', menge: '' }])} data-testid="lager-erster-ort">
          ＋ Lagerort wählen
        </button>
      )}
      {zeilen.map((x, i) => {
        const kg = x.ort ? v.anteile.find((y) => y.ort === x.ort)?.kg_ts : null
        return (
          <div key={i} className="space-y-1" data-lager-zeile={i}>
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="inp min-h-11 min-w-0 flex-1 text-sm"
                aria-label={`Lagerort ${i + 1}`}
                value={x.ort}
                onChange={(e) => (e.target.value === NEUER_ORT ? setNeuFuer(i) : aendern(i, { ort: e.target.value }))}
              >
                <option value="">– Lagerort wählen –</option>
                {orte
                  .filter((o) => o.aktiv || o.id === x.ort)
                  .map((o) => (
                    <option key={o.id} value={o.id} disabled={zeilen.some((y, j) => j !== i && y.ort === o.id)}>
                      {o.name}
                    </option>
                  ))}
                <option value={NEUER_ORT}>Neuer Lagerort …</option>
              </select>
              <input
                className="inp min-h-11 w-24 text-right text-sm"
                inputMode="decimal"
                aria-label={`Menge am Lagerort ${i + 1}`}
                placeholder={viele ? 'Menge' : 'ganz'}
                value={x.menge}
                onChange={(e) => aendern(i, { menge: e.target.value })}
              />
              <span className="text-sm text-gray-700">{einheitText}</span>
              <button type="button" className="grid h-11 w-11 place-items-center rounded-full text-xl text-gray-600 active:bg-gray-100" aria-label={`Lagerort ${i + 1} entfernen`} onClick={() => setz(zeilen.filter((_, j) => j !== i))}>
                ×
              </button>
            </div>
            {kg != null && <p className="text-sm text-gray-700">= {fmtNum(kg, 0)} kg TS</p>}
          </div>
        )
      })}
      {zeilen.length > 0 && <p className="text-sm text-gray-600">{viele ? 'Menge je Ort in der Einheit des Ertrags.' : 'Ohne Menge: der ganze Schnitt liegt hier.'}</p>}
      {zeilen.length > 0 && (
        <button type="button" className="btn min-h-11 text-sm" onClick={() => setz([...zeilen, { ort: '', menge: '' }])} data-testid="lager-weiterer-ort">
          ＋ weiterer Ort
        </button>
      )}
      {v.zu_viel && (
        <p className="text-sm text-amber-900" role="status" data-testid="lager-zu-viel">
          ⚠️ Verteilt sind {fmtNum(v.summe_menge)} {einheitText}, geerntet wurden {fmtNum(v.ertrag)} {einheitText}. Menge prüfen.
        </p>
      )}
      {neuFuer != null && <LagerDialog onClose={() => setNeuFuer(null)} onGespeichert={(id) => aendern(neuFuer, { ort: id })} />}
    </fieldset>
  )
}

/** Wo liegt die Charge heute (seit 0.58)? Lagerort, Behälter und Schicht; was umgelagert oder gepresst wurde, mit Datum und Ziel. */
function ChargeHeute({ id }: { id: string }) {
  const { data } = useQuery((s) => chargeLagerung(s, id), [id])
  if (!data.length) return null
  return (
    <section className="space-y-1 rounded bg-gray-50 p-2" aria-label="Wo die Charge liegt" data-testid="charge-heute">
      <h4 className="font-semibold text-gray-800">Wo liegt die Charge heute?</h4>
      <ul className="space-y-1">
        {data.map((z) => (
          <li key={z.ort_id} data-charge-ort={z.ort}>
            {chargeText(z)}
          </li>
        ))}
      </ul>
    </section>
  )
}

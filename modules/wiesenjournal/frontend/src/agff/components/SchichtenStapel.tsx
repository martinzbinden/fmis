// Futterschichten eines Behälters (seit 0.56): Schichtenstapel als SVG (Höhe massstäblich zur Dicke), Liste mit Werten als Text,
// «Als Nächstes» und «Wie gerechnet?». Der Siloschlauch liegt waagrecht (links hinten = zuerst gefüllt). Farbe = Schnittfarbe wie im
// Plan, nie allein: Nummer im Kästchen und Text. Rechnen: lib/lagerSchichten.ts. Das Bearbeiten (Reihenfolge, Dicke, Entnahme,
// Dichte) steckt in SchichtenEditor.
import { useEffect, useState } from 'react'
import { PRATUM_LABEL } from '../lib/qualitaet'
import { PLAN_TYP_LABEL, schnittFarbe, type LagerPlanElement, type LagerPlan } from '../lib/lagerPlan'
import {
  DICHTE_QUELLE, DICHTE_STUFEN, DICHTE_SILAGE, SCHICHTEN_KENNWERTE, TS_ANNAHME_PCT, entnahmeText, entnahmenFuer, entnahmeVon, fmt2, naechsteText, schichtName, datumKurz,
  type SchichtenRechnung, type SchichtZeile,
} from '../lib/lagerSchichten'
import { elementDichte, elementDichteTyp, elementEntnahme, schichtDickeSetzen, schichtVerschieben, elementSchichtenSetzen, elementSchichten } from '../lib/lagerPlan'
import type { LagerDichteTyp, LagerEntnahme } from '../types'
import { fmtM, nz } from './NumFeld'
import { Nummer } from './LagerGrundriss'

const farbeVon = (z: SchichtZeile, nummern: Map<string, number>) => schnittFarbe(nummern.has(z.schnitt) ? nummern.get(z.schnitt)! : -1)
const nrVon = (z: SchichtZeile, nummern: Map<string, number>) => (nummern.has(z.schnitt) ? String(nummern.get(z.schnitt)! + 1) : '–')
/** «2,1 t» ab 1000 kg, sonst «850 kg» */
const kgText = (kg: number) => (kg >= 1000 ? `${(kg / 1000).toFixed(1).replace('.', ',')} t` : `${Math.round(kg)} kg`)
const zahl = (v: number | null, d = 2) => (v == null ? '–' : v.toFixed(d).replace('.', ','))

/** SVG des Stapels: senkrecht (Box, Silos, Fahrsilo) oder waagrecht (Siloschlauch) */
export function SchichtenSvg({ r, nummern, titel }: { r: SchichtenRechnung; nummern: Map<string, number>; titel: string }) {
  const bekannte = r.zeilen.filter((z) => z.dicke_m != null)
  const total = Math.max(r.grenze_m ?? 0, r.gesamt_m, 0.01)
  const aria = `Schichtenstapel ${titel}: ${r.zeilen.map((z, i) => `${i + 1}. ${schichtName(z)}${z.dicke_m != null ? `, ${fmt2(z.dicke_m)} m` : ''}`).join('; ')}`
  const pfeil = (x: number, y: number, dir: 'ab' | 'auf' | 'rechts' | 'links') => {
    const p = { ab: `${x - 7},${y - 12} ${x + 7},${y - 12} ${x},${y}`, auf: `${x - 7},${y + 12} ${x + 7},${y + 12} ${x},${y}`, rechts: `${x - 12},${y - 7} ${x - 12},${y + 7} ${x},${y}`, links: `${x + 12},${y - 7} ${x + 12},${y + 7} ${x},${y}` }[dir]
    return <polygon points={p} fill="#111827" />
  }
  if (r.laengs) {
    const W = 360
    const x0 = 24
    const bw = W - 2 * x0
    const sc = bw / total
    const H = 100
    const y0 = 34
    const h = 34
    let x = x0
    const segs = r.zeilen.map((z) => {
      const l = (z.dicke_m ?? 0) * sc
      const s = { z, x, l }
      x += l
      return s
    })
    return (
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-md" role="img" aria-label={aria} data-testid="schichten-svg">
        <rect x={x0} y={y0} width={r.grenze_m != null ? r.grenze_m * sc : bw} height={h} rx={h / 2} fill="none" stroke="#6b7280" strokeDasharray="4 3" />
        {segs.map(({ z, x: sx, l }) => {
          if (z.dicke_m == null) return null
          const restL = (z.rest_m ?? z.dicke_m) * sc
          const abg = z.status !== 'voll'
          // Entnahme oben = am rechten (zuletzt gefüllten) Ende: der Rest bleibt links in der Schicht; unten: rechts
          const restX = r.entnahme === 'unten' ? sx + l - restL : sx
          return (
            <g key={z.schnitt} data-schicht={z.schnitt} data-status={z.status}>
              <rect x={sx} y={y0} width={l} height={h} fill={farbeVon(z, nummern)} opacity={abg ? 0.25 : 1} stroke="#374151" strokeWidth={abg ? 1 : 0.8} strokeDasharray={abg ? '3 2' : undefined} />
              {abg && z.status === 'angebrochen' && <rect x={restX} y={y0} width={restL} height={h} fill={farbeVon(z, nummern)} stroke="#374151" strokeWidth={0.8} />}
              {l >= 14 && (
                <text x={sx + l / 2} y={y0 + h / 2 + 5} textAnchor="middle" fontSize={14} fontWeight={700} fill="#111827">
                  {nrVon(z, nummern)}
                </text>
              )}
            </g>
          )
        })}
        <text x={x0} y={y0 + h + 20} fontSize={14} fill="#374151">
          hinten (zuerst gefüllt)
        </text>
        <text x={W - x0} y={y0 + h + 20} fontSize={14} fill="#374151" textAnchor="end">
          vorn (zuletzt gefüllt)
        </text>
        {r.entnahme === 'oben' ? pfeil(W - x0 + 2, y0 + h / 2, 'links') : pfeil(x0 - 2, y0 + h / 2, 'rechts')}
        <text x={r.entnahme === 'oben' ? W - x0 : x0} y={y0 - 12} fontSize={14} fontWeight={600} fill="#111827" textAnchor={r.entnahme === 'oben' ? 'end' : 'start'}>
          Entnahme
        </text>
      </svg>
    )
  }
  const W = 160
  const top = 36
  const bot = 36
  const sh = 220
  const sc = sh / total
  const H = top + sh + bot
  const x0 = 34
  const bw = 78
  const base = top + sh
  let y = base
  const segs = r.zeilen.map((z) => {
    const hh = (z.dicke_m ?? 0) * sc
    y -= hh
    return { z, y, hh }
  })
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="shrink-0" role="img" aria-label={aria} data-testid="schichten-svg">
      {r.grenze_m != null && <rect x={x0 - 2} y={base - r.grenze_m * sc} width={bw + 4} height={r.grenze_m * sc} fill="none" stroke="#6b7280" strokeDasharray="4 3" />}
      {segs.map(({ z, y: sy, hh }) => {
        if (z.dicke_m == null) return null
        const restH = (z.rest_m ?? z.dicke_m) * sc
        const abg = z.status !== 'voll'
        // Entnahme oben: der Rest bleibt unten in der Schicht; unten: oben
        const restY = r.entnahme === 'unten' ? sy : sy + hh - restH
        return (
          <g key={z.schnitt} data-schicht={z.schnitt} data-status={z.status}>
            <rect x={x0} y={sy} width={bw} height={hh} fill={farbeVon(z, nummern)} opacity={abg ? 0.25 : 1} stroke="#374151" strokeWidth={abg ? 1 : 0.8} strokeDasharray={abg ? '3 2' : undefined} />
            {abg && z.status === 'angebrochen' && <rect x={x0} y={restY} width={bw} height={restH} fill={farbeVon(z, nummern)} stroke="#374151" strokeWidth={0.8} />}
            {hh >= 15 && (
              <text x={x0 + bw / 2} y={sy + hh / 2 + 5} textAnchor="middle" fontSize={14} fontWeight={700} fill="#111827">
                {nrVon(z, nummern)}
              </text>
            )}
          </g>
        )
      })}
      {r.entnahme === 'oben' && (
        <>
          {pfeil(x0 + bw / 2, top - 2, 'ab')}
          <text x={x0 + bw / 2} y={15} fontSize={14} fontWeight={600} fill="#111827" textAnchor="middle">
            Entnahme
          </text>
        </>
      )}
      {r.entnahme === 'unten' && (
        <>
          {pfeil(x0 + bw / 2, base + 2, 'auf')}
          <text x={x0 + bw / 2} y={H - 4} fontSize={14} fontWeight={600} fill="#111827" textAnchor="middle">
            Entnahme
          </text>
        </>
      )}
      {r.entnahme === 'stirn' && (
        <>
          {pfeil(x0 - 2, top + sh / 2, 'rechts')}
          <text x={x0 + bw / 2} y={15} fontSize={14} fontWeight={600} fill="#111827" textAnchor="middle">
            Anschnitt
          </text>
        </>
      )}
      {r.grenze_m != null && (
        <text x={x0 + bw + 6} y={base - r.grenze_m * sc + 14} fontSize={14} fill="#374151">
          {fmtM(r.grenze_m)} m
        </text>
      )}
      {bekannte.length === 0 && (
        <text x={W / 2} y={H / 2} fontSize={14} textAnchor="middle" fill="#6b7280">
          keine Dicke
        </text>
      )}
    </svg>
  )
}

const werteText = (z: SchichtZeile) => (
  <>
    NEL {z.nel != null ? zahl(z.nel, 2) : '–'} MJ · RP {z.rp != null ? zahl(z.rp, 0) : '–'} g
    {z.prognose && <span className="ml-1 rounded bg-sky-100 px-1 text-sky-900">{PRATUM_LABEL}</span>}
  </>
)

const dickeText = (z: SchichtZeile, laengs: boolean) =>
  z.dicke_m == null ? 'Dicke fehlt' : `${laengs ? 'Länge' : 'Dicke'} ${fmt2(z.dicke_m)} m ${z.eigen ? '(eigen)' : '(geschätzt)'}`

function Gerechnet({ r, el }: { r: SchichtenRechnung; el: Pick<LagerPlanElement, 'dichte_kg_ts_m3'> }) {
  const eigen = r.zeilen.find((z) => z.dichte != null)
  return (
    <details className="text-sm text-gray-700" data-testid="schichten-gerechnet">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-gray-800">Wie gerechnet?</summary>
      <ul className="list-disc space-y-1 pl-5">
        {SCHICHTEN_KENNWERTE.map((t) => (
          <li key={t}>{t}</li>
        ))}
        <li>
          Fläche dieses Behälters {fmt2(r.flaeche_m2)} m²{eigen?.dichte != null ? `, Dichte ${zahl(eigen.dichte, 0)} kg TS/m³` : ''}
          {el.dichte_kg_ts_m3 ? ' (eigene Dichte)' : ''}.
        </li>
        <li>
          <span className="rounded bg-amber-100 px-1 text-amber-900">Annahme, zu prüfen</span> Alle Dichten und die Richtung beim Siloschlauch sind Annahmen. Eine eigene Dicke ersetzt die Schätzung.
        </li>
      </ul>
    </details>
  )
}

/** Lesen: Stapel, Liste, «Als Nächstes», Hinweise */
export function SchichtenAnsicht({ r, el, nummern, titel, belueftung, onLeereEntfernen }: { r: SchichtenRechnung; el: LagerPlanElement; nummern: Map<string, number>; titel: string; belueftung?: Map<string, string>; onLeereEntfernen?: (z: SchichtZeile) => void }) {
  const text = naechsteText(r, PRATUM_LABEL)
  // Anzeige von oben nach unten bzw. von vorn nach hinten: zuletzt gefüllt zuerst
  const anzeige = [...r.zeilen].reverse()
  return (
    <section className="space-y-2 rounded-lg p-2 ring-1 ring-gray-300" aria-label={`Futterschichten ${titel}`} data-testid="schichten" data-behaelter={titel}>
      <h4 className="font-semibold text-gray-900">
        Futterschichten {titel}{' '}
        <span className="font-normal text-gray-700">
          · Entnahme {entnahmeText(r.typ, r.entnahme)}
        </span>
      </h4>
      <div className={r.laengs ? 'space-y-2' : 'flex gap-3'}>
        <SchichtenSvg r={r} nummern={nummern} titel={titel} />
        <ol className="min-w-0 flex-1 space-y-1" aria-label="Schichten von oben nach unten" data-testid="schichten-liste">
          {anzeige.map((z) => (
            <li key={z.schnitt} className={`flex min-h-8 items-start gap-2 ${z.status === 'abgetragen' ? 'text-gray-500 line-through' : ''}`} data-schicht-zeile={z.schnitt} data-status={z.status}>
              <Nummer index={nummern.has(z.schnitt) ? nummern.get(z.schnitt)! : -1} text={nrVon(z, nummern)} />
              <span className="min-w-0 break-words">
                <b>{schichtName(z)}</b>
                {z.datum ? ` · ${datumKurz(z.datum)}` : ''}
                <br />
                {dickeText(z, r.laengs)}
                {z.status === 'angebrochen' && z.rest_m != null ? ` · Rest ≈ ${fmt2(z.rest_m)} m` : ''}
                {z.status === 'abgetragen' ? ' · abgetragen (leer)' : ''}
                {z.umgelagert_kg_ts > 0 && (
                  <span data-testid="schicht-umgelagert">
                    {' '}
                    · {kgText(z.umgelagert_kg_ts)} TS umgelagert
                  </span>
                )}
                {z.allg_kg_ts > 0 && ` · ${kgText(z.allg_kg_ts)} TS entnommen`}
                {z.status === 'abgetragen' && onLeereEntfernen && (
                  <button type="button" className="btn ml-2 min-h-11 px-3 text-sm no-underline" aria-label={`Leere Schicht ${schichtName(z)} entfernen`} onClick={() => onLeereEntfernen(z)} data-testid="schicht-leer-entfernen">
                    Schicht entfernen
                  </button>
                )}
                <br />
                <span className="no-underline">{werteText(z)}</span>
                {belueftung?.get(z.schnitt) && (
                  <>
                    <br />
                    <span className="no-underline" data-testid="schicht-belueftet">
                      {belueftung.get(z.schnitt)}
                    </span>
                  </>
                )}
              </span>
            </li>
          ))}
        </ol>
      </div>
      {text && (
        <p className="text-base font-semibold text-gray-900" data-testid="schichten-naechste">
          {text}
        </p>
      )}
      <p className="text-gray-700" data-testid="schichten-summe">
        Zusammen {fmt2(r.gesamt_m)} m {r.laengs ? 'lang' : 'dick'}
        {r.grenze_m != null ? `, ${r.laengs ? 'Länge' : 'Höhe'} des Behälters ${fmt2(r.grenze_m)} m` : ''}.
        {r.abgetragen && r.stirn_rest == null && ` Nach den Entnahmen bleiben ${fmt2(r.rest_m)} m.`}
        {r.stirn_rest != null && ` Nach den Entnahmen sind noch rund ${Math.round(r.stirn_rest * 100)} % des Anschnitts übrig (Mischung bleibt gleich).`}
      </p>
      {r.hinweise.map((h) => (
        <p key={h} className="text-amber-900" data-testid="schichten-hinweis">
          ⚠️ {h}
        </p>
      ))}
      <Gerechnet r={r} el={el} />
    </section>
  )
}

/** Zahlenfeld mit Vorschlag: leer = Schätzung (Platzhalter), Zahl = eigene Dicke */
function DickeFeld({ wert, vorschlag, label, onWert, max = 200, testid = 'schicht-dicke', breit = false }: { wert: number | null; vorschlag: number | null; label: string; onWert: (v: number | null) => void; max?: number; testid?: string; breit?: boolean }) {
  const [text, setText] = useState(wert == null ? '' : fmtM(wert))
  const [fokus, setFokus] = useState(false)
  useEffect(() => {
    if (!fokus) setText(wert == null ? '' : fmtM(wert))
  }, [wert, fokus])
  const gueltig = text.trim() === '' || (Number.isFinite(nz(text)) && nz(text) > 0 && nz(text) <= max)
  return (
    <input
      className={`inp h-11 ${breit ? 'w-28' : 'w-24'} text-base ${gueltig ? '' : 'border-red-700'}`}
      inputMode="decimal"
      aria-label={label}
      aria-invalid={!gueltig}
      placeholder={vorschlag != null ? fmtM(vorschlag) : testid === 'plan-dichte' ? 'Vorgabe' : '–'}
      value={text}
      onFocus={() => setFokus(true)}
      onBlur={() => setFokus(false)}
      onChange={(e) => {
        setText(e.target.value)
        if (e.target.value.trim() === '') onWert(null)
        else if (Number.isFinite(nz(e.target.value)) && nz(e.target.value) > 0 && nz(e.target.value) <= max) onWert(nz(e.target.value))
      }}
      data-testid={testid}
    />
  )
}

/** Bearbeiten der Schichten eines Behälters: Reihenfolge, Dicke, Entnahme, Dichte. `mit` ändert den Plan über den Verlauf des Editors. */
export function SchichtenEditor({
  el, r, nummern, schnitteWahl, datumVon, mit,
}: {
  el: LagerPlanElement
  r: SchichtenRechnung
  nummern: Map<string, number>
  /** alle am Lagerort eingelagerten Schnitte (für «Schicht hinzufügen») */
  schnitteWahl: { id: string; text: string }[]
  datumVon: (id: string) => string | null
  mit: (f: (p: LagerPlan, id: string) => LagerPlan, key?: string) => void
}) {
  const schichten = elementSchichten(el)
  const dabei = new Set(schichten.map((q) => q.schnitt))
  const frei = schnitteWahl.filter((x) => !dabei.has(x.id))
  const laengs = r.laengs
  const anzeige = [...r.zeilen].reverse()
  const oben = laengs ? 'später gefüllt (weiter vorn)' : 'höher'
  const unten = laengs ? 'früher gefüllt (weiter hinten)' : 'tiefer'
  const entn = entnahmeVon(el)
  const typ = el.dichte_typ ?? 'loose_m'
  const hatDuerr = r.zeilen.some((z) => z.dichte_herkunft === 'stufe')
  return (
    <fieldset className="min-w-0 space-y-2" data-testid="plan-schichten">
      <legend className="mb-0.5 block text-sm font-medium text-gray-700">Futterschichten (Füllreihenfolge, oben zuletzt gefüllt)</legend>
      <label className="block">
        <span className="mb-0.5 block text-sm font-medium text-gray-700">Entnahme</span>
        <select className="inp h-11 w-full text-base" aria-label="Entnahme" value={entn} onChange={(e) => mit((p, id) => elementEntnahme(p, id, e.target.value as LagerEntnahme), `ent-${el.id}`)} data-testid="plan-entnahme">
          {entnahmenFuer(el.typ).map((w) => (
            <option key={w} value={w}>
              {entnahmeText(el.typ, w)}
            </option>
          ))}
        </select>
      </label>
      {schichten.length === 0 && <p className="text-gray-600">Noch keine Schicht. Unten die Schnitte hinzufügen; die Reihenfolge ergibt sich aus dem Datum und lässt sich ändern.</p>}
      <ol className="space-y-1" aria-label="Schichten von oben nach unten">
        {anzeige.map((z) => {
          const i = schichten.findIndex((q) => q.schnitt === z.schnitt)
          const name = `${schichtName(z)}${z.datum ? ` vom ${datumKurz(z.datum)}` : ''}`
          return (
            <li key={z.schnitt} className="space-y-1 rounded-lg p-1 ring-1 ring-gray-200" data-schicht-edit={z.schnitt}>
              <div className="flex flex-wrap items-center gap-2">
                <Nummer index={nummern.has(z.schnitt) ? nummern.get(z.schnitt)! : -1} text={nrVon(z, nummern)} />
                <span className="min-w-0 flex-1 break-words font-medium">{name}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn h-11 w-11 px-0 text-lg" aria-label={`${name} ${oben}`} disabled={i >= schichten.length - 1} onClick={() => mit((p, id) => schichtVerschieben(p, id, z.schnitt, 1))} data-testid="schicht-hoch">
                  {laengs ? '▶' : '▲'}
                </button>
                <button type="button" className="btn h-11 w-11 px-0 text-lg" aria-label={`${name} ${unten}`} disabled={i <= 0} onClick={() => mit((p, id) => schichtVerschieben(p, id, z.schnitt, -1))} data-testid="schicht-runter">
                  {laengs ? '◀' : '▼'}
                </button>
                <DickeFeld
                  label={`${laengs ? 'Länge' : 'Dicke'} in m, ${name}`}
                  wert={z.eigen ? z.dicke_m : null}
                  vorschlag={z.geschaetzt_m}
                  onWert={(v) => mit((p, id) => schichtDickeSetzen(p, id, z.schnitt, v), `dk-${el.id}-${z.schnitt}`)}
                />
                <span className="text-gray-700">m {z.eigen ? '(eigen)' : z.geschaetzt_m != null ? '(geschätzt)' : '(fehlt)'}</span>
                {z.eigen && (
                  <button type="button" className="btn min-h-11 px-3" onClick={() => mit((p, id) => schichtDickeSetzen(p, id, z.schnitt, null))} data-testid="schicht-schaetzung">
                    zurück auf Schätzung
                  </button>
                )}
                <button
                  type="button"
                  className="btn min-h-11 px-3 text-red-800"
                  aria-label={`${name} aus dem Behälter nehmen`}
                  onClick={() => mit((p, id) => elementSchichtenSetzen(p, id, schichten.filter((q) => q.schnitt !== z.schnitt)))}
                >
                  entfernen
                </button>
              </div>
            </li>
          )
        })}
      </ol>
      {frei.length > 0 && (
        <div className="space-y-1" data-testid="schichten-frei">
          <p className="text-sm font-medium text-gray-700">Schicht hinzufügen (zuoberst bzw. vorn)</p>
          {frei.map((x) => (
            <button
              key={x.id}
              type="button"
              className="btn mr-2 min-h-11 px-3"
              onClick={() => mit((p, id) => elementSchichtenSetzen(p, id, [...schichten, { schnitt: x.id }]))}
              data-testid="schicht-dazu"
            >
              ＋ {x.text}
            </button>
          ))}
        </div>
      )}
      {schichten.length > 1 && (
        <button
          type="button"
          className="btn min-h-11 px-3"
          onClick={() => mit((p, id) => {
            const e = p.elemente.find((q) => q.id === id)
            if (!e) return p
            const l = elementSchichten(e)
              .map((q, k) => ({ q, k, d: datumVon(q.schnitt) }))
              .sort((a, b) => (a.d == null && b.d == null ? a.k - b.k : a.d == null ? 1 : b.d == null ? -1 : a.d < b.d ? -1 : a.d > b.d ? 1 : a.k - b.k))
            return elementSchichtenSetzen(p, id, l.map((x) => x.q))
          })}
          data-testid="schichten-datum"
        >
          Nach Datum ordnen
        </button>
      )}
      {r.zeilen.length > 0 && (
        <div className={laengs ? 'space-y-1' : ''} data-testid="schichten-vorschau">
          <SchichtenSvg r={r} nummern={nummern} titel={el.name ?? PLAN_TYP_LABEL[el.typ]} />
          {naechsteText(r, PRATUM_LABEL) && <p className="text-base font-semibold text-gray-900" data-testid="schichten-naechste">{naechsteText(r, PRATUM_LABEL)}</p>}
          {r.hinweise.map((h) => (
            <p key={h} className="text-amber-900">⚠️ {h}</p>
          ))}
          <Gerechnet r={r} el={el} />
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        {hatDuerr && (
          <label className="block">
            <span className="mb-0.5 block text-sm font-medium text-gray-700">Lagerungsdichte Dürrfutter</span>
            <select className="inp h-11 text-base" aria-label="Lagerungsdichte Dürrfutter" value={typ} onChange={(e) => mit((p, id) => elementDichteTyp(p, id, e.target.value as LagerDichteTyp), `dt-${el.id}`)} data-testid="plan-dichte-typ">
              {DICHTE_STUFEN.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.fs_kg_m3} kg FS/m³)
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block">
          <span className="mb-0.5 block text-sm font-medium text-gray-700">Eigene Dichte (kg TS/m³)</span>
          <DickeFeld
            label="Eigene Dichte in kg TS je m³"
            wert={el.dichte_kg_ts_m3 ?? null}
            vorschlag={null}
            max={1000}
            breit
            testid="plan-dichte"
            onWert={(v) => mit((p, id) => elementDichte(p, id, v), `di-${el.id}`)}
          />
        </label>
      </div>
      <p className="text-gray-600">
        Dichte ohne eigene Eingabe: Dürrfutter Frischdichte der Stufe × TS (Quelle {DICHTE_QUELLE}; ohne TS beim Schnitt {TS_ANNAHME_PCT} %); Silage {DICHTE_SILAGE[el.typ]} kg TS/m³. <b>Annahme, zu prüfen.</b>
      </p>
    </fieldset>
  )
}

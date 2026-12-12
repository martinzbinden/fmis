// Abschnitt «Grundriss» in den Einzelheiten eines Lagerorts (seit 0.54): Leseansicht mit Zählung und Legende, «Grundriss anlegen»,
// «Grundriss bearbeiten». Das Bearbeiten ist eine eigene Schicht (LagerPlanBearbeiten), die die Seite verwaltet.
import { useMemo, useState } from 'react'
import { db } from '../db/db'
import { fmtDate } from '../lib/format'
import { FLAECHE_MAX_M, FLAECHE_MIN_M, LUFTBILD_HINWEIS, LUFTBILD_VERMERK, PLAN_TYP_LABEL, VORGABE_FLAECHE, ballenAbgleich, hatLuftbild, planAusLuftbild, planNeu, planSchnitte, planZaehlen, schnittReihenfolge, volumenText, zaehlText, type LagerPlan, type PlanSchnitt } from '../lib/lagerPlan'
import LuftbildWahl, { type LuftbildAuswahl } from './LuftbildWahl'
import { LAGER_ART_LABEL, type LagerBestand } from '../lib/lager'
import { PAD, PlanSvg, lageVon, useGroesse, ANSICHT_EINGEPASST } from './LagerPlanSvg'
import { schnittFarbe, lagerPlanSpeichern } from '../lib/lagerPlan'
import { leereSchichtEntfernen } from '../lib/lagerUmlagern'
import { ART_ZU_BEHAELTER, ENTNAHME_VORGABE, anlageVorgabe, entnahmeText, entnahmenFuer, planFuerSchichten, planSchichten, schichtKontext } from '../lib/lagerSchichten'
import type { LagerEntnahme, LagerPlanElement } from '../types'
import { ballenDetail } from '../lib/lagerHerkunft'
import { SchichtenAnsicht } from './SchichtenStapel'
import { BelueftungAnsicht } from './BelueftungBox'
import { belueftungKurz, belueftungRef } from '../lib/belueftung'
import { istRund } from '../lib/lagerPlan'

export const schnittBeschriftung = (x: PlanSchnitt | undefined): string | null => (x ? `${fmtDate(x.datum)} · ${x.parzelle}` : null)

/** Nummer-Kästchen in der Farbe des Schnitts (Legende) */
export function Nummer({ index, text }: { index: number; text?: string }) {
  return (
    <span className="inline-grid h-6 min-w-6 shrink-0 place-items-center rounded border border-gray-600 px-1 text-sm font-bold text-gray-900" style={{ background: schnittFarbe(index) }} aria-hidden="true">
      {text ?? (index >= 0 ? index + 1 : '')}
    </span>
  )
}

/** Plan in Leseansicht, auf die Breite eingepasst */
export function PlanLese({ plan, nummern, schnitte, titel, bildAn = true, detail }: { plan: LagerPlan; nummern: Map<string, number>; schnitte: PlanSchnitt[]; titel: string; bildAn?: boolean; detail?: (e: LagerPlanElement) => string | null }) {
  const [ref, g] = useGroesse<HTMLDivElement>()
  const w = g.w
  const s = w > 0 ? Math.max(1, (w - PAD.l - PAD.r) / plan.breite_m) : 1
  const h = Math.round(plan.tiefe_m * s + PAD.t + PAD.b)
  const lage = lageVon(w, h, plan, ANSICHT_EINGEPASST)
  const text = useMemo(() => new Map(schnitte.map((x) => [x.id, schnittBeschriftung(x) ?? ''])), [schnitte])
  return (
    <div ref={ref} className="w-full overflow-hidden rounded-lg bg-white ring-1 ring-gray-300" data-testid="plan-lese">
      {w > 0 && <PlanSvg plan={plan} bildAn={bildAn} nummern={nummern} w={w} h={h} lage={lage} schnittText={(id) => text.get(id) ?? null} detail={detail} titel={`Grundriss ${titel}, ${zaehlText(planZaehlen(plan))}`} />}
    </div>
  )
}

/** Vermerk unter jedem Plan mit Luftbild von swisstopo */
export function LuftbildVermerk() {
  return (
    <p className="text-gray-700" data-testid="plan-luftbild-vermerk">
      <b>{LUFTBILD_VERMERK}.</b> {LUFTBILD_HINWEIS}
    </p>
  )
}

export default function LagerGrundriss({ b, onBearbeiten }: { b: LagerBestand; onBearbeiten: (plan: LagerPlan, meldung?: string | null) => void }) {
  const o = b.ort
  const plan = o.plan ?? null
  const [anlegen, setAnlegen] = useState(false)
  const [breite, setBreite] = useState(String(VORGABE_FLAECHE.breite_m))
  const [tiefe, setTiefe] = useState(String(VORGABE_FLAECHE.tiefe_m))
  const [luft, setLuft] = useState(false)
  const [bildAn, setBildAn] = useState(true)
  const schnitte = useMemo(() => planSchnitte(db(), b), [b])
  const nummern = useMemo(() => new Map(schnittReihenfolge(plan, schnitte).map((id, i) => [id, i])), [plan, schnitte])
  const z = planZaehlen(plan)
  const kontext = useMemo(() => schichtKontext(db(), b), [b])
  const sch = useMemo(() => planSchichten(plan, kontext), [plan, kontext])
  const [erfassen, setErfassen] = useState(false)
  const hinweise = ballenAbgleich(plan, schnitte)
  const zahl = (v: string) => Number(v.replace(',', '.'))
  function ausLuftbild(r: LuftbildAuswahl) {
    setLuft(false)
    const { plan: neu } = planAusLuftbild(null, r)
    const teile = [r.meldung, r.ohneStandort ? 'Der Lagerort hat noch keinen Standort: beim Speichern des Plans wird der Mittelpunkt des Rechtecks zum Standort.' : null].filter(Boolean)
    onBearbeiten(neu, teile.length ? teile.join(' ') : null)
  }
  const maße = zahl(breite) >= FLAECHE_MIN_M && zahl(breite) <= FLAECHE_MAX_M && zahl(tiefe) >= FLAECHE_MIN_M && zahl(tiefe) <= FLAECHE_MAX_M

  const luftbild = luft ? (
    <LuftbildWahl
      ort={o}
      start={null}
      breite={zahl(breite) >= FLAECHE_MIN_M && zahl(breite) <= FLAECHE_MAX_M ? zahl(breite) : VORGABE_FLAECHE.breite_m}
      tiefe={zahl(tiefe) >= FLAECHE_MIN_M && zahl(tiefe) <= FLAECHE_MAX_M ? zahl(tiefe) : VORGABE_FLAECHE.tiefe_m}
      anzahlElemente={0}
      onFertig={ausLuftbild}
      onClose={() => setLuft(false)}
    />
  ) : null

  if (!plan) {
    return (
      <section aria-label="Grundriss" data-testid="grundriss">
        {luftbild}
        <h3 className="mb-1 font-semibold text-gray-800">Grundriss</h3>
        {ART_ZU_BEHAELTER[o.art] && !anlegen && (
          <SchichtenErfassen b={b} schnitte={schnitte} offen={erfassen} onOffen={setErfassen} />
        )}
        {!anlegen && !erfassen ? (
          <div className="space-y-1">
            <p className="text-gray-600">Freiwillig: zeichne Boxen, Rund- und Quaderballen auf einen Plan und ordne sie den Schnitten zu.</p>
            <button type="button" className="btn min-h-11" onClick={() => setAnlegen(true)} data-testid="plan-anlegen">
              Grundriss anlegen
            </button>
          </div>
        ) : erfassen ? null : (
          <div className="space-y-2 rounded-lg p-2 ring-1 ring-gray-300" data-testid="plan-anlegen-maske">
            <p className="text-gray-700">Grundfläche des Lagers in Metern (später änderbar):</p>
            <div className="flex flex-wrap items-end gap-3">
              <label className="block">
                <span className="mb-1 block font-medium text-gray-700">Breite (m)</span>
                <input className="inp h-11 w-28 text-base" inputMode="decimal" aria-label="Breite in Metern" value={breite} onChange={(e) => setBreite(e.target.value)} />
              </label>
              <label className="block">
                <span className="mb-1 block font-medium text-gray-700">Tiefe (m)</span>
                <input className="inp h-11 w-28 text-base" inputMode="decimal" aria-label="Tiefe in Metern" value={tiefe} onChange={(e) => setTiefe(e.target.value)} />
              </label>
            </div>
            {!maße && <p className="text-amber-900">Breite und Tiefe: zwischen {FLAECHE_MIN_M} und {FLAECHE_MAX_M} m.</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary min-h-11" disabled={!maße} onClick={() => onBearbeiten(planNeu(zahl(breite), zahl(tiefe)))} data-testid="plan-anlegen-los">
                Anlegen und zeichnen
              </button>
              <button type="button" className="btn min-h-11" disabled={!maße} onClick={() => setLuft(true)} data-testid="plan-aus-luftbild">
                🛰️ Aus dem Luftbild …
              </button>
              <button type="button" className="btn min-h-11" onClick={() => setAnlegen(false)}>
                Abbrechen
              </button>
            </div>
          </div>
        )}
      </section>
    )
  }

  const jeSchnitt = z.jeSchnitt
  // Ballen aus Umlagerungen (seit 0.58): je Entnahme und Charge eine Zeile mit Herkunft
  const gepresst: { key: string; anzahl: number; typ: string; text: string }[] = []
  for (const e of plan.elemente) {
    if (!e.aus_entnahme) continue
    const key = `${e.aus_entnahme}|${e.schnitt ?? ''}|${e.typ}`
    const alt = gepresst.find((g) => g.key === key)
    if (alt) alt.anzahl += e.lagen
    else gepresst.push({ key, anzahl: e.lagen, typ: e.typ, text: ballenDetail(db(), e) ?? 'Herkunft nicht mehr vorhanden' })
  }
  const luftbildVermerk = <LuftbildVermerk />
  return (
    <section aria-label="Grundriss" data-testid="grundriss" className="space-y-2">
      <h3 className="font-semibold text-gray-800">Grundriss</h3>
      <PlanLese plan={plan} nummern={nummern} schnitte={schnitte} titel={o.name} bildAn={bildAn} detail={(e) => ballenDetail(db(), e)} />
      {hatLuftbild(plan) && (
        <>
          <button type="button" className="btn min-h-11" aria-pressed={bildAn} onClick={() => setBildAn(!bildAn)} data-testid="plan-luftbild-schalter">
            Luftbild ein/aus
          </button>
          {luftbildVermerk}
        </>
      )}
      <p className="text-base font-semibold text-gray-900" data-testid="plan-zaehlung">
        {zaehlText(z)}
        {z.boxNamen.length > 0 && <span className="text-sm font-normal text-gray-700"> ({z.boxNamen.join(', ')})</span>}
      </p>
      {z.behaelter.length > 0 && (
        <ul className="space-y-0.5 text-gray-800" aria-label="Behälter" data-testid="plan-behaelter">
          {z.behaelter.map((q) => (
            <li key={q.id} data-behaelter={q.name}>
              <b>{q.name}</b> ({PLAN_TYP_LABEL[q.typ]})
              {q.volumen_m3 != null ? `: ${volumenText(q.volumen_m3)}` : q.typ === 'siloschlauch' ? '' : ': Höhe fehlt, kein Volumen'}
              {(() => {
                const el = plan.elemente.find((x) => x.id === q.id)
                return el?.belueftung ? <BelueftungAnsicht ortId={o.id} ortName={o.name} el={el} schichten={sch.rechnungen.find((r) => r.id === el.id)?.zeilen} /> : null
              })()}
            </li>
          ))}
          {z.volumen_m3 > 0 && z.behaelter.filter((q) => q.volumen_m3 != null).length > 1 && <li className="text-gray-700">Zusammen {volumenText(z.volumen_m3)}</li>}
          <li className="text-sm text-gray-600">Volumen = nur Geometrie (Grundfläche × Höhe, beim Siloschlauch Querschnitt × Länge). Die Dicke der Futterschichten rechnet mit einer Dichte (Annahme, zu prüfen).</li>
        </ul>
      )}
      {sch.rechnungen.length > 0 && (
        <div className="space-y-2" data-testid="schichten-bereich">
          {sch.rechnungen.map((r) => {
            const el = plan.elemente.find((q) => q.id === r.id)
            const ref = el?.typ === 'box' ? belueftungRef(o.id, el.id) : null
            const bel = new Map<string, string>()
            for (const z of r.zeilen) {
              const e = kontext.info.get(z.schnitt)?.belueftung?.find((x) => x.ref === ref)
              if (e && ref) bel.set(z.schnitt, belueftungKurz(e))
            }
            return el ? (
              <SchichtenAnsicht
                key={r.id}
                r={r}
                el={el}
                nummern={nummern}
                titel={el.name ?? PLAN_TYP_LABEL[el.typ]}
                belueftung={bel}
                onLeereEntfernen={(z) => {
                  if (!confirm(`Die Schicht «${z.parzelle ?? ''} ${z.datum ?? ''}» ist ganz abgetragen. Aus «${el.name ?? PLAN_TYP_LABEL[el.typ]}» entfernen?\n\nDie Entnahmen bleiben gespeichert, die übrigen Schichten ändern sich nicht.`)) return
                  lagerPlanSpeichern(db(), o.id, leereSchichtEntfernen(plan, el.id, z.schnitt, z.allg_kg_ts))
                }}
              />
            ) : null
          })}
          {sch.entnahmen_nicht_zuordenbar && (
            <p className="text-amber-900" data-testid="schichten-mehrere">
              ⚠️ Dieser Lagerort hat mehrere Behälter mit Schichten: die Entnahmen lassen sich keinem Behälter zuordnen, gezeigt werden die vollen Stapel.
            </p>
          )}
          {sch.eindeutig && b.entnahmen.length > 0 && <p className="text-gray-700">Die Entnahmen dieses Lagerorts ({b.entnahmen.length}) sind von den Schichten abgezogen.</p>}
        </div>
      )}
      {jeSchnitt.length > 0 && (
        <ul className="space-y-1" aria-label="Legende der Schnitte" data-testid="plan-legende">
          {jeSchnitt.map((x) => {
            const idx = x.schnitt != null && nummern.has(x.schnitt) ? nummern.get(x.schnitt)! : -1
            const sz = x.schnitt ? schnitte.find((q) => q.id === x.schnitt) : undefined
            return (
              <li key={x.schnitt ?? 'ohne'} className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-0.5" data-plan-schnitt={x.schnitt ?? ''}>
                <Nummer index={idx} text={idx >= 0 ? undefined : '–'} />
                <span className="min-w-0 break-words font-medium">{x.schnitt == null ? 'ohne Schnitt' : sz ? (schnittBeschriftung(sz) as string) : 'Schnitt nicht mehr eingelagert'}</span>
                <span className="text-gray-700">{zaehlText(x)}</span>
              </li>
            )
          })}
        </ul>
      )}
      {gepresst.length > 0 && (
        <ul className="space-y-0.5 text-gray-800" aria-label="Gepresste Ballen" data-testid="plan-gepresst">
          {gepresst.map((g) => (
            <li key={g.key}>
              {g.anzahl} {g.typ === 'rundballen' ? 'Rundballen' : 'Quaderballen'}: {g.text}
            </li>
          ))}
        </ul>
      )}
      <p className="text-gray-700">
        Rund mit Kern = Rundballen, Rechteck mit Bändern = Quaderballen, gestrichelt = Box, Kreis mit Kreuz = Hochsilo, Kreis mit Doppelwand = Betonsilo, Kapsel mit Ringen = Siloschlauch, dicke Längswände = Fahrsilo. Nummer = Schnitt (Streifen bei mehreren), «×2» = zwei Ballen übereinander.
      </p>
      {hinweise.length > 0 && (
        <ul className="space-y-0.5 text-gray-700" data-testid="plan-hinweis">
          {hinweise.map((h) => (
            <li key={h}>ℹ️ {h}</li>
          ))}
        </ul>
      )}
      <button type="button" className="btn min-h-11" onClick={() => onBearbeiten(plan)} data-testid="plan-bearbeiten">
        Grundriss bearbeiten
      </button>
    </section>
  )
}

/** «Schichten erfassen» für einen Lagerort ohne Grundriss: Masse und Entnahme erfragen, einen Plan mit einem Behälter anlegen */
function SchichtenErfassen({ b, schnitte, offen, onOffen }: { b: LagerBestand; schnitte: PlanSchnitt[]; offen: boolean; onOffen: (v: boolean) => void }) {
  const o = b.ort
  const typ = ART_ZU_BEHAELTER[o.art]!
  const v = anlageVorgabe(typ)
  const rund = istRund(typ)
  const schlauch = typ === 'siloschlauch'
  const [mb, setMb] = useState(String(v.b).replace('.', ','))
  const [mt, setMt] = useState(String(v.t).replace('.', ','))
  const [mh, setMh] = useState(v.hoehe_m != null ? String(v.hoehe_m).replace('.', ',') : '')
  const [ent, setEnt] = useState<LagerEntnahme>(ENTNAHME_VORGABE[typ])
  const [fehler, setFehler] = useState<string | null>(null)
  const zahl = (t: string) => Number(t.replace(',', '.'))
  const bLabel = rund ? 'Durchmesser (m)' : schlauch ? 'Länge (m)' : 'Länge (m)'
  const tLabel = schlauch ? 'Durchmesser (m)' : 'Breite (m)'
  const sortiert = [...schnitte].sort((a, c) => (a.datum < c.datum ? -1 : a.datum > c.datum ? 1 : 0)).map((x) => x.id)
  function anlegen() {
    const plan = planFuerSchichten(typ, { b: zahl(mb), t: rund ? zahl(mb) : zahl(mt), hoehe_m: mh.trim() ? zahl(mh) : null, entnahme: ent, schnitte: sortiert, name: o.name })
    if (!plan) {
      setFehler('Die Masse passen nicht: jedes Mass zwischen 0,3 und 200 m, die Höhe über 0 bis 100 m.')
      return
    }
    const r = lagerPlanSpeichern(db(), o.id, plan)
    if (!r.ok) setFehler(r.meldung)
    else onOffen(false)
  }
  if (!offen) {
    return (
      <div className="mb-2 space-y-1" data-testid="schichten-erfassen">
        <p className="text-gray-600">Für {LAGER_ART_LABEL[o.art]}: die Futterschichten (Reihenfolge der Qualitäten, Dicke) erfassen, ohne einen Grundriss zu zeichnen.</p>
        <button type="button" className="btn-primary min-h-11" onClick={() => onOffen(true)} data-testid="schichten-erfassen-los">
          Schichten erfassen
        </button>
      </div>
    )
  }
  return (
    <div className="mb-2 space-y-2 rounded-lg p-2 ring-1 ring-gray-300" data-testid="schichten-erfassen-maske">
      <p className="font-medium text-gray-800">Masse und Entnahme von «{o.name}» (als Grundriss mit einem {PLAN_TYP_LABEL[typ]} gespeichert)</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="mb-1 block font-medium text-gray-700">{bLabel}</span>
          <input className="inp h-11 w-28 text-base" inputMode="decimal" aria-label={bLabel} value={mb} onChange={(e) => setMb(e.target.value)} />
        </label>
        {!rund && (
          <label className="block">
            <span className="mb-1 block font-medium text-gray-700">{tLabel}</span>
            <input className="inp h-11 w-28 text-base" inputMode="decimal" aria-label={tLabel} value={mt} onChange={(e) => setMt(e.target.value)} />
          </label>
        )}
        {!schlauch && (
          <label className="block">
            <span className="mb-1 block font-medium text-gray-700">Höhe (m)</span>
            <input className="inp h-11 w-28 text-base" inputMode="decimal" aria-label="Höhe (m)" value={mh} onChange={(e) => setMh(e.target.value)} />
          </label>
        )}
      </div>
      <label className="block">
        <span className="mb-1 block font-medium text-gray-700">Entnahme</span>
        <select className="inp h-11 w-full text-base" aria-label="Entnahme" value={ent} onChange={(e) => setEnt(e.target.value as LagerEntnahme)}>
          {entnahmenFuer(typ).map((w) => (
            <option key={w} value={w}>
              {entnahmeText(typ, w)}
            </option>
          ))}
        </select>
      </label>
      <p className="text-gray-600">
        Die Vorgabemasse sind eine Annahme, bitte die echten Masse eintragen. Die Schnitte dieses Lagerorts ({schnitte.length}) kommen nach Datum in den Behälter, die Reihenfolge lässt sich danach ändern.
      </p>
      {fehler && (
        <p className="text-red-800" role="alert">
          {fehler}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary min-h-11" onClick={anlegen} data-testid="schichten-erfassen-speichern">
          Schichten anlegen
        </button>
        <button type="button" className="btn min-h-11" onClick={() => onOffen(false)}>
          Abbrechen
        </button>
      </div>
    </div>
  )
}

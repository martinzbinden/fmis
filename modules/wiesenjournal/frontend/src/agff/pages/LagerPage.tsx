// Lager (seit 0.53): Lagerorte für Futter als Karten (Foto, Art, Bestand in dt TS, eingelagert, entnommen, Ø NEL, Schnitte,
// Hinweise); Tippen zeigt die eingelagerten Schnitte und die Entnahmen. Rechnen: lib/lager.ts. Grundrisse folgen später.
import { useMemo, useState } from 'react'
import { useQuery } from '../hooks/useQuery'
import { db } from '../db/db'
import Modal from '../components/Modal'
import LagerDialog from '../components/LagerDialog'
import LagerGrundriss from '../components/LagerGrundriss'
import LagerPlanBearbeiten from '../components/LagerPlanBearbeiten'
import UmlagernDialog from '../components/UmlagernDialog'
import { umlagerMenge } from '../lib/lagerHerkunft'
import { umlagerungLoeschen, type UmlagernErgebnis } from '../lib/lagerUmlagern'
import { RUNDBALLEN_D_KEY, RUNDBALLEN_D_MAX, RUNDBALLEN_D_MIN, VORGABE_MASSE, planSchnitte, rundballenDurchmesser, type LagerPlan } from '../lib/lagerPlan'
import { useEinstellung, useEntwurf } from '../hooks/useEinstellung'
import { naechsteKurz, planSchichten, schichtKontext } from '../lib/lagerSchichten'
import { RueckgaengigToast } from '../components/KuerzelLeiste'
import { fmtDate, fmtNum, todayIso, YIELD_UNIT_LABEL } from '../lib/format'
import { LAGER_ART_LABEL, LAGER_KENNWERTE, lagerLatLng, lagerLeerSetzen, lagerLeerZuruecksetzen, lagerUebersicht, type LagerBestand } from '../lib/lager'

const dt = (kg: number) => fmtNum(kg / 100, 1)

function Karte({ b, onWahl }: { b: LagerBestand; onWahl: () => void }) {
  const o = b.ort
  const naechste = useMemo(() => planSchichten(o.plan, schichtKontext(db(), b)).rechnungen.filter((r) => r.zeilen.length > 0).slice(0, 3), [b, o.plan])
  return (
    <li className={`card ${o.aktiv ? '' : 'opacity-75'}`} data-lagerort={o.name}>
      <button type="button" className="flex min-h-11 w-full min-w-0 items-start gap-3 p-3 text-left" onClick={onWahl} aria-label={`Lagerort ${o.name}, Einzelheiten`}>
        {o.photo ? <img src={o.photo} alt="" className="h-16 w-20 shrink-0 rounded object-cover" /> : <span className="grid h-16 w-20 shrink-0 place-items-center rounded bg-gray-100 text-2xl" aria-hidden="true">🏚️</span>}
        <span className="min-w-0 flex-1 space-y-1">
          <span className="block break-words font-semibold text-gray-800">
            {o.name}
            {!o.aktiv && <span className="ml-1 text-sm font-normal text-gray-600">(nicht mehr in Gebrauch)</span>}
          </span>
          <span className="block text-sm text-gray-600">
            {LAGER_ART_LABEL[o.art]}
            {lagerLatLng(o) ? ' · 📍 Standort' : ''}
            {o.plan ? ' · 📐 Grundriss' : ''}
            {o.leer_seit ? ` · leer seit ${fmtDate(o.leer_seit)}` : ''}
          </span>
          <span className={`block text-lg font-semibold ${b.bestand_kg_ts < 0 ? 'text-red-800' : 'text-gray-900'}`} data-testid="lager-bestand">
            {dt(b.bestand_kg_ts)} <span className="text-sm font-normal">dt TS Bestand</span>
          </span>
          <span className="flex flex-wrap gap-x-3 text-sm text-gray-700">
            <span className="whitespace-nowrap">eingelagert {dt(b.eingelagert_kg_ts)} dt</span>
            <span className="whitespace-nowrap">entnommen {dt(b.entnommen_kg_ts)} dt</span>
            {b.umgelagert_aus_kg_ts > 0 && <span className="whitespace-nowrap">umgelagert −{dt(b.umgelagert_aus_kg_ts)} dt</span>}
            {b.umgelagert_ein_kg_ts > 0 && <span className="whitespace-nowrap">umgelagert +{dt(b.umgelagert_ein_kg_ts)} dt</span>}
            <span className="whitespace-nowrap">Ø NEL {b.mittel.nel_mj != null ? `${fmtNum(b.mittel.nel_mj, 2)} MJ` : '–'}</span>
            <span className="whitespace-nowrap">
              {b.schnitte.length} {b.schnitte.length === 1 ? 'Schnitt' : 'Schnitte'}
            </span>
          </span>
          {naechste.map((r) => (
            <span key={r.id} className="block text-sm font-medium text-gray-900" data-testid="lager-naechste">
              {naechste.length > 1 && r.name ? `${r.name}: ` : ''}
              {naechsteKurz(r)}
            </span>
          ))}
        </span>
      </button>
      {b.hinweise.length > 0 && (
        <ul className="space-y-0.5 border-t px-3 py-2 text-sm text-amber-900" data-testid="lager-hinweise">
          {b.hinweise.map((h) => (
            <li key={h}>⚠️ {h}</li>
          ))}
        </ul>
      )}
    </li>
  )
}

function Einzelheiten({ b, onClose, onBearbeiten, onLeer, onPlan, onUmlagern, onUmlagerungWeg }: { b: LagerBestand; onClose: () => void; onBearbeiten: () => void; onLeer: () => void; onPlan: (p: LagerPlan, meldung?: string | null) => void; onUmlagern: () => void; onUmlagerungWeg: (id: string) => void }) {
  const o = b.ort
  const ll = lagerLatLng(o)
  return (
    <Modal title={o.name} onClose={onClose} wide>
      <div className="space-y-3 text-sm" data-testid="lager-einzelheiten">
        {o.photo && <img src={o.photo} alt={`Foto von ${o.name}`} className="max-h-48 w-full rounded object-cover" />}
        <p className="text-gray-700">
          {LAGER_ART_LABEL[o.art]}
          {ll ? ` · ${ll[0].toFixed(5)}, ${ll[1].toFixed(5)}${o.accuracy_m != null ? ` (±${Math.round(o.accuracy_m)} m)` : ''}` : ' · ohne Standort'}
          {o.leer_seit ? ` · leer seit ${fmtDate(o.leer_seit)}; gezählt wird ab da` : ''}
        </p>
        {o.notes && <p className="italic text-gray-700">{o.notes}</p>}
        <p className="text-base font-semibold" data-testid="lager-einzel-bestand">
          Bestand {dt(b.bestand_kg_ts)} dt TS <span className="text-sm font-normal text-gray-700">= {dt(b.eingelagert_kg_ts)} eingelagert
            {b.umgelagert_ein_kg_ts > 0 ? ` + ${dt(b.umgelagert_ein_kg_ts)} umgelagert hierher` : ''} − {dt(b.entnommen_kg_ts)} entnommen
            {b.umgelagert_aus_kg_ts > 0 ? ` − ${dt(b.umgelagert_aus_kg_ts)} umgelagert weg` : ''}
          </span>
        </p>
        {b.hinweise.map((h) => (
          <p key={h} className="text-amber-900">
            ⚠️ {h}
          </p>
        ))}
        <LagerGrundriss b={b} onBearbeiten={onPlan} />
        <section aria-label="Eingelagerte Schnitte">
          <h3 className="mb-1 font-semibold text-gray-800">Eingelagerte Schnitte</h3>
          {b.schnitte.length === 0 ? (
            <p className="text-gray-600">Keine. Beim Schnitt unter «Ernte» → «Angaben» → «Eingelagert in» wählen.</p>
          ) : (
            <ul className="divide-y rounded-lg ring-1 ring-gray-200">
              {b.schnitte.map((x) => (
                <li key={x.usage_id} className="flex min-h-11 flex-wrap items-center gap-x-2 px-2 py-1.5" data-lager-schnitt={x.datum}>
                  <span className="text-gray-600">{fmtDate(x.datum)}</span>
                  <span className="min-w-0 break-words font-medium">{x.parzelle}</span>
                  <span className="text-gray-700">{x.menge != null ? `${fmtNum(x.menge)} ${YIELD_UNIT_LABEL[x.einheit ?? ''] ?? ''}` : 'ganzer Schnitt'}</span>
                  {x.prognose && <span className="rounded bg-sky-100 px-1 text-sky-900">Prognose</span>}
                  <span className="ml-auto font-semibold">{x.kg_ts != null ? `${fmtNum(x.kg_ts, 0)} kg TS` : <span className="text-amber-900">ohne Gewicht</span>}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-label="Entnahmen">
          <h3 className="mb-1 font-semibold text-gray-800">Entnahmen</h3>
          {b.entnahmen.length === 0 ? (
            <p className="text-gray-600">Keine. Bei «Weideleistung» → «Entnahme aus dem Lager» den Ort wählen.</p>
          ) : (
            <ul className="divide-y rounded-lg ring-1 ring-gray-200">
              {b.entnahmen.map((x) => (
                <li key={x.id} className="flex min-h-11 flex-wrap items-center gap-x-2 px-2 py-1.5">
                  <span className="text-gray-600">bis {fmtDate(x.bis)}</span>
                  <span className="text-gray-700">
                    {x.kg != null ? fmtNum(x.kg, 0) : '–'} kg {x.bezug === 'ts' ? 'TS' : 'FS'}
                  </span>
                  <span className="ml-auto font-semibold">{x.kg_ts != null ? `${fmtNum(x.kg_ts, 0)} kg TS` : <span className="text-amber-900">ohne Gewicht</span>}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        {(b.umlagerungen_aus.length > 0 || b.umlagerungen_ein.length > 0) && (
          <section aria-label="Umlagerungen" data-testid="lager-umlagerungen">
            <h3 className="mb-1 font-semibold text-gray-800">Umgelagert und gepresst</h3>
            <ul className="divide-y rounded-lg ring-1 ring-gray-200">
              {[...b.umlagerungen_aus.map((x) => ({ x, aus: true })), ...b.umlagerungen_ein.map((x) => ({ x, aus: false }))]
                .sort((p, q) => (p.x.bis < q.x.bis ? -1 : 1))
                .map(({ x, aus }) => (
                  <li key={`${aus ? 'a' : 'e'}${x.id}`} className="flex min-h-11 flex-wrap items-center gap-x-2 px-2 py-1.5" data-umlagerung={x.id}>
                    <span className="text-gray-600">{fmtDate(x.bis)}</span>
                    <span className="min-w-0 break-words">
                      {aus ? `weg nach ${x.anderer_name ?? 'keinem Lagerort'}` : `hierher aus ${x.anderer_name ?? '?'}`}
                      {umlagerMenge(x.ballen, x.kg) ? ` · ${umlagerMenge(x.ballen, x.kg)}${x.ballen ? ' gepresst' : ''}` : ''}
                    </span>
                    <span className="ml-auto font-semibold">{x.kg_ts != null ? `${aus ? '−' : '+'}${fmtNum(x.kg_ts, 0)} kg TS` : <span className="text-amber-900">ohne Gewicht</span>}</span>
                    {aus && (
                      <button type="button" className="btn min-h-11 px-3 text-red-800" aria-label={`Umlagerung vom ${fmtDate(x.bis)} löschen`} onClick={() => onUmlagerungWeg(x.id)} data-testid="umlagerung-loeschen">
                        löschen
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          </section>
        )}
        <p className="text-gray-700" data-testid="lager-mittel">
          Ø Futterwert des Eingelagerten (nach kg TS): NEL {b.mittel.nel_mj != null ? fmtNum(b.mittel.nel_mj, 2) : '–'} MJ · APDE {b.mittel.apde_g != null ? fmtNum(b.mittel.apde_g, 0) : '–'} g · APDN{' '}
          {b.mittel.apdn_g != null ? fmtNum(b.mittel.apdn_g, 0) : '–'} g · RP {b.mittel.rp_g != null ? fmtNum(b.mittel.rp_g, 0) : '–'} g · RF {b.mittel.rf_g != null ? fmtNum(b.mittel.rf_g, 0) : '–'} g je kg TS
        </p>
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
          <button type="button" className="btn mr-auto min-h-11" onClick={onLeer} data-testid="lager-leer">
            Lager ist leer
          </button>
          <button type="button" className="btn min-h-11" onClick={onUmlagern} data-testid="lager-umlagern">
            Umlagern / pressen
          </button>
          <button type="button" className="btn min-h-11" onClick={onBearbeiten} data-testid="lager-bearbeiten">
            Bearbeiten
          </button>
          <button type="button" className="btn-primary min-h-11" onClick={onClose}>
            Schliessen
          </button>
        </div>
      </div>
    </Modal>
  )
}

const komma = (v: number) => String(v).replace('.', ',')
const dLesen = (t: string): number | null => {
  const v = Number(t.trim().replace(',', '.'))
  return t.trim() && Number.isFinite(v) && v >= RUNDBALLEN_D_MIN && v <= RUNDBALLEN_D_MAX ? Math.round(v * 100) / 100 : null
}

/** Vorgaben des Betriebs fürs Lager (seit 0.61): Rundballen-Durchmesser für neue Ballen im Grundriss und beim Pressen */
function Vorgaben() {
  const [gespeichert, speichern] = useEinstellung<number | null>(RUNDBALLEN_D_KEY, null)
  const d = rundballenDurchmesser(gespeichert)
  const [text, setText] = useEntwurf(d, komma, dLesen)
  const ungueltig = text.trim() !== '' && dLesen(text) == null
  return (
    <div className="card space-y-1 px-4 py-3 text-sm text-gray-700" data-testid="lager-vorgaben">
      <div className="font-medium text-gray-800">Vorgaben des Betriebs</div>
      <label className="flex flex-wrap items-center gap-2">
        Rundballen-Durchmesser
        <input
          className="inp h-11 w-20 text-center text-base"
          inputMode="decimal"
          aria-label="Rundballen-Durchmesser in Metern"
          aria-invalid={ungueltig || undefined}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            const v = dLesen(e.target.value)
            if (v != null) speichern(v)
          }}
          data-testid="lager-rundballen-d"
        />
        m
      </label>
      <p className={`text-sm ${ungueltig ? 'text-red-700' : 'text-gray-600'}`}>
        {ungueltig
          ? `Bitte ${RUNDBALLEN_D_MIN.toFixed(1).replace('.', ',')} bis ${RUNDBALLEN_D_MAX.toFixed(1).replace('.', ',')} m eingeben.`
          : `Gilt für neue Rundballen im Grundriss und beim Pressen; vorhandene Ballen behalten ihr Mass. Ohne Angabe ${komma(VORGABE_MASSE.rundballen.b)} m.`}
      </p>
    </div>
  )
}

export default function LagerPage() {
  const { data } = useQuery((s) => lagerUebersicht(s), [])
  const [neu, setNeu] = useState(false)
  const [wahl, setWahl] = useState<string | null>(null)
  const [bearbeiten, setBearbeiten] = useState<string | null>(null)
  const [planEdit, setPlanEdit] = useState<{ ortId: string; plan: LagerPlan; meldung?: string | null } | null>(null)
  const [umlagern, setUmlagern] = useState<string | null>(null)
  const [toast, setToast] = useState<{ text: string; zurueck: () => void } | null>(null)
  const gewaehlt = data.find((b) => b.ort.id === wahl) ?? null
  const dran = data.find((b) => b.ort.id === bearbeiten)?.ort ?? null
  const planBest = planEdit ? (data.find((b) => b.ort.id === planEdit.ortId) ?? null) : null

  function umlagerungFertig(r: UmlagernErgebnis, ziel: string | null) {
    const teile = [`Umlagerung gespeichert${ziel ? ` (nach ${ziel})` : ''}`]
    if (r.ballen_angelegt) teile.push(`${r.ballen_angelegt} Ballen im Grundriss eingezeichnet`)
    if (r.ballen_ohne_platz) teile.push(`${r.ballen_ohne_platz} Ballen ohne Platz im Plan`)
    if (r.meldung) teile.push(r.meldung)
    setToast({ text: teile.join('; '), zurueck: () => umlagerungLoeschen(db(), r.id) })
  }

  function umlagerungWeg(id: string) {
    if (!confirm('Umlagerung löschen?\n\nDie Mengen kommen an den alten Ort zurück. Ballen, die sie im Grundriss des Zielorts angelegt hat, werden dort auch entfernt.')) return
    const n = umlagerungLoeschen(db(), id)
    setToast({ text: `Umlagerung gelöscht${n ? `, ${n} Ballen aus dem Plan entfernt` : ''}`, zurueck: () => db().put('stock_entnahmen', { id, deleted_at: null }) })
  }

  function leer(b: LagerBestand) {
    const heute = todayIso()
    if (!confirm(`«${b.ort.name}» ist leer?\n\nGezählt werden danach nur Schnitte und Entnahmen nach dem ${fmtDate(heute)}. Früheres bleibt gespeichert; «Rückgängig» stellt den alten Stand wieder her.`)) return
    const alt = lagerLeerSetzen(db(), b.ort.id, heute)
    setWahl(null)
    setToast({ text: `${b.ort.name}: leer seit heute`, zurueck: () => lagerLeerZuruecksetzen(db(), b.ort.id, alt) })
  }

  return (
    <div className="mx-auto max-w-5xl space-y-3 p-3" data-testid="lager">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-gray-800">Lager</h1>
        <button type="button" className="btn-primary ml-auto min-h-11" onClick={() => setNeu(true)} data-testid="lager-neu">
          ＋ Lagerort
        </button>
      </div>
      {data.length === 0 ? (
        <p className="card p-3 text-sm text-gray-700" data-testid="lager-leer-zustand">
          Noch keine Lagerorte. Lege Heustock, Silo oder Ballenlager an; beim Schnitt (Ernte → Angaben) wählst du dann, wo er liegt, und bei der Entnahme, woher das Futter kam.
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2" aria-label="Lagerorte">
          {data.map((b) => (
            <Karte key={b.ort.id} b={b} onWahl={() => setWahl(b.ort.id)} />
          ))}
        </ul>
      )}
      <Vorgaben />
      <details className="card p-3 text-sm text-gray-700">
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-gray-800 sm:min-h-6">Wie gerechnet?</summary>
        <ul className="mt-2 space-y-1">
          {LAGER_KENNWERTE.map((k) => (
            <li key={k.text}>
              {k.text} <span className="text-gray-600">– {k.quelle}</span>
              {k.zuPruefen && <span className="ml-1 rounded bg-amber-100 px-1 text-amber-900">zu prüfen: {k.zuPruefen}</span>}
            </li>
          ))}
        </ul>
      </details>
      {neu && <LagerDialog onClose={() => setNeu(false)} />}
      {gewaehlt && !bearbeiten && <Einzelheiten b={gewaehlt} onClose={() => setWahl(null)} onBearbeiten={() => setBearbeiten(gewaehlt.ort.id)} onLeer={() => leer(gewaehlt)} onPlan={(plan, meldung) => setPlanEdit({ ortId: gewaehlt.ort.id, plan, meldung })} onUmlagern={() => setUmlagern(gewaehlt.ort.id)} onUmlagerungWeg={umlagerungWeg} />}
      {umlagern && data.find((x) => x.ort.id === umlagern) && <UmlagernDialog b={data.find((x) => x.ort.id === umlagern)!} orte={data.map((x) => x.ort)} onClose={() => setUmlagern(null)} onFertig={umlagerungFertig} />}
      {planEdit && planBest && <LagerPlanBearbeiten ort={planBest.ort} start={planEdit.plan} startMeldung={planEdit.meldung ?? null} schnitte={planSchnitte(db(), planBest)} kontext={schichtKontext(db(), planBest)} onClose={() => setPlanEdit(null)} />}
      {bearbeiten && dran && <LagerDialog ort={dran} onClose={() => setBearbeiten(null)} onGeloescht={() => setWahl(null)} />}
      {toast && (
        <RueckgaengigToast
          text={toast.text}
          onRueckgaengig={() => {
            toast.zurueck()
            setToast(null)
          }}
          onWeg={() => setToast(null)}
        />
      )}
    </div>
  )
}

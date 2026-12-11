// «Weidewoche abschliessen» (Konzept 4.2): Hinweis auf «Heute» und Dialog. Der Dialog trägt vor, was das Journal weiss
// (Weidetage, Kühe, Fläche, Ration, Vorwoche), fragt das Nötigste (Milch, neue Gehalte) und zeigt das Ergebnis sofort,
// mit Hinweisen statt stiller Fehler.
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from '../../fmis/router'
import Modal from '../Modal'
import { db } from '../../db/db'
import { useQuery } from '../../hooks/useQuery'
import { fmtDate, fmtNum } from '../../lib/format'
import { feld, gleicheRation, postenLesen, rationSpeichern, zahl } from '../../lib/weideEinrichten'
import { rationAm, saisonLesen, wocheVon, type Hinweis } from '../../lib/weideleistung'
import { herbometerLesen } from '../../lib/weideZuwachs'
import { beweideteParzellen, entwurfRechnen, faelligeWochen, kumuliertMit, kumuliertMjMit, wocheAbschliessen, wochenEntwurf, wuchshoeheSpeichern } from '../../lib/weideWoche'
import { regenSumme, REGEN_KEY, type RegenSpeicher } from '../../lib/regen'
import { TIERARTEN } from '../../lib/weideleistung-kennwerte'
import type { RationPosten, WeideWoche } from '../../types'
import RationEditor from './RationEditor'

const spanne = (bis: string) => `${fmtDate(wocheVon(bis)).replace(/\d{4}$/, '')}–${fmtDate(bis)}`

/** Karte auf «Heute»: welche Woche abzuschliessen ist (öffnet den Dialog) */
export function WeideWocheHinweis({ heute, onToast }: { heute: string; onToast: (text: string, rueck: () => void) => void }) {
  const { data: f } = useQuery((s) => faelligeWochen(s, heute), [heute])
  const [offen, setOffen] = useState<string | null>(null)
  if (!f) return null
  const haupt = f.aktuell ?? f.verpasst[0]
  const weitere = f.aktuell ? f.verpasst : f.verpasst.slice(1)
  return (
    <section className="card border-l-4 border-brand-600 p-3 text-sm" aria-label="Weidewoche abschliessen" data-testid="weidewoche-hinweis">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-gray-800">📈 Weidewoche {spanne(haupt)}</span>
          <span className="block text-xs text-gray-600">
            {TIERARTEN[saisonLesen(db(), f.jahr).tierart ?? 'milchkuehe'].milch ? 'Milch und Änderungen eintragen' : 'Tiere und Änderungen bestätigen'}, ca. 5 Minuten – der Rest
            kommt aus dem Journal.
          </span>
        </span>
        <button type="button" className="btn-primary" onClick={() => setOffen(haupt)} data-testid="weidewoche-oeffnen">
          Abschliessen …
        </button>
      </div>
      {weitere.length > 0 && (
        <p className="mt-1 text-xs text-gray-600">
          Auch offen:{' '}
          {weitere.map((b, i) => (
            <span key={b}>
              {i > 0 && ', '}
              <button type="button" className="inline-flex min-h-6 items-center text-brand-800 underline" onClick={() => setOffen(b)}>
                Woche {spanne(b)} nachtragen
              </button>
            </span>
          ))}
        </p>
      )}
      {offen && <WeideWocheDialog jahr={f.jahr} bis={offen} onClose={() => setOffen(null)} onFertig={onToast} />}
    </section>
  )
}

function Zeile({ titel, children, wert }: { titel: string; wert?: ReactNode; children?: ReactNode }) {
  return (
    <div className="border-t py-2 first:border-t-0">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="w-36 shrink-0 text-xs font-medium text-gray-700">{titel}</span>
        <span className="min-w-0 flex-1 text-sm text-gray-800">{wert}</span>
      </div>
      {children}
    </div>
  )
}

function Zahl({ wert, onWert, label, breite = 'w-20', hervor = false }: { wert: number | null; onWert: (v: number | null) => void; label: string; breite?: string; hervor?: boolean }) {
  const [t, setT] = useState(feld(wert))
  return (
    <input
      className={`inp ${breite} text-right ${hervor ? 'border-amber-600 bg-amber-50' : ''}`}
      inputMode="decimal"
      aria-label={label}
      value={t}
      onChange={(e) => {
        setT(e.target.value)
        onWert(zahl(e.target.value))
      }}
    />
  )
}

const prozent = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v * 100)} %`)

export function WeideWocheDialog({ jahr, bis, onClose, onFertig }: { jahr: number; bis: string; onClose: () => void; onFertig?: (text: string, rueck: () => void) => void }) {
  const s = db()
  const start = useMemo(() => wochenEntwurf(s, jahr, bis), [s, jahr, bis])
  const [w, setW] = useState<WeideWoche>(start.woche)
  const set = (teil: Partial<WeideWoche>) => setW((x) => ({ ...x, ...teil }))
  const z = saisonLesen(s, jahr)
  const art = TIERARTEN[z.tierart ?? 'milchkuehe']
  const { data: ration } = useQuery((st) => {
    const r = rationAm(st, saisonLesen(st, jahr), bis)
    const futter = new Map(st.rows('futtermittel', true).map((f) => [f.id, f.name]))
    const posten = postenLesen(r)
    return { posten, text: posten.map((p) => `${feld(p.kg_fs)} kg ${futter.get(p.futtermittel_id) ?? '?'}`).join(', ') || 'keine Stallration', version: st.version }
  }, [jahr, bis])
  const [rationNeu, setRationNeu] = useState<{ ab: string; posten: RationPosten[] } | null>(null)
  const [hoehen, setHoehen] = useState<Record<string, number | null>>({})
  const [mehr, setMehr] = useState(false)
  const parzellen = useMemo(() => beweideteParzellen(s, jahr, bis), [s, jahr, bis])
  // Herbometer in Klicks (seit 0.39): Eingabe in Klicks, gespeichert werden Klicks und cm
  const hoeheEinheit = z.messart === 'herbometer' && herbometerLesen(s).je === 'klick' ? 'Klicks' : 'cm'
  const regen = useMemo(() => {
    const speicher = s.getSetting<RegenSpeicher>(REGEN_KEY, {})
    const hand = new Map(s.rows('daily_farm_log').map((l) => [l.entry_date, l.niederschlag_mm]))
    return regenSumme(speicher, bis, 7, (iso) => hand.get(iso))
  }, [s, bis])
  // Ergebnis neu bei jeder Eingabe und wenn sich die Ration ändert
  const r = useMemo(() => entwurfRechnen(s, jahr, w), [s, jahr, w, ration.version])
  const kum = r.ergebnis.ecm_ha_woche_kuehe != null ? kumuliertMit(s, jahr, w, r.ergebnis) : null
  const kumMj = r.ergebnis.mj_ha_woche != null ? kumuliertMjMit(s, jahr, w, r.ergebnis) : null
  const ok = new Set<string>(JSON.parse(w.hinweise_ok || '[]'))
  const stimmt = (h: Hinweis) => set({ hinweise_ok: JSON.stringify([...ok, h.code]) })
  const fehlt = r.ergebnis.fehlend
  const gehalteAlt = start.gehalteWochen >= 4 && w.fett_pct === start.woche.fett_pct && w.eiweiss_pct === start.woche.eiweiss_pct

  const abschliessen = () => {
    const rueck = wocheAbschliessen(s, w)
    const hIds = wuchshoeheSpeichern(
      s,
      jahr,
      bis,
      Object.entries(hoehen).flatMap(([parcel_id, cm]) => (cm && cm > 0 ? [{ parcel_id, cm }] : [])),
    )
    onFertig?.(`Weidewoche ${spanne(bis)} abgeschlossen: ${prozent(r.ergebnis.weideanteil)} von der Weide`, () => {
      rueck()
      for (const id of hIds) s.softDelete('usage_entries', id)
    })
    onClose()
  }

  return (
    <Modal title={`Weidewoche ${spanne(bis)}`} onClose={onClose} wide dirty={w.milch_kg != null}>
      <div className="space-y-3 text-sm" data-testid="weidewoche">
        <section aria-label="Aus dem Journal">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-600">{start.direkt ? 'Direkt eintragen' : 'Aus dem Journal – stimmt das?'}</h3>
          {start.direkt && (
            <p className="mb-1 text-xs text-gray-600" data-testid="woche-direkt">
              Für diese Woche gibt es keine Herden-Aufenthalte der Weidegruppe: Weidetage und Weidefläche bitte direkt eintragen.
            </p>
          )}
          <Zeile
            titel="Weidetage"
            wert={
              start.direkt ? (
                <>
                  <Zahl wert={w.weidetage} onWert={(v) => set({ weidetage: v != null ? Math.max(0, Math.min(7, Math.round(v))) : 0 })} label="Weidetage der Woche" breite="w-14" /> von 7
                </>
              ) : (
                `${w.weidetage} von 7`
              )
            }
          >
            <label className="mt-1 flex items-center gap-1 text-xs text-gray-600">
              Weidestunden je Tag
              <Zahl wert={w.weidestunden} onWert={(v) => set({ weidestunden: v })} label="Weidestunden je Tag" breite="w-16" />
              <span className="text-gray-500">(leer = ganztags)</span>
            </label>
          </Zeile>
          <Zeile
            titel={art.label}
            wert={<Zahl wert={w.kuehe} onWert={(v) => set({ kuehe: v })} label={art.milch && art.kategorie === 'kuehe' ? 'Zahl der laktierenden Kühe' : `Zahl der ${art.tiere}`} breite="w-16" />}
          />
          <Zeile titel="Weidefläche" wert={<><Zahl wert={w.flaeche_a != null ? w.flaeche_a / 100 : null} onWert={(v) => set({ flaeche_a: v != null ? Math.round(v * 10000) / 100 : null })} label="Weidefläche in ha" /> ha</>}>
            {(start.flaeche.abgezogen.length > 0 || start.flaeche.dazu.length > 0) && (
              <p className="mt-1 text-xs text-gray-600" data-testid="flaeche-hinweis">
                {start.flaeche.abgezogen.length > 0 && `Wegen Schnitt abgezogen: ${start.flaeche.abgezogen.map((p) => p.name).join(', ')}. `}
                {start.flaeche.dazu.length > 0 && `Neu beweidet, dazugenommen: ${start.flaeche.dazu.map((p) => p.name).join(', ')}.`}
              </p>
            )}
          </Zeile>
          <Zeile titel="Stallration je Kuh" wert={<span data-testid="woche-ration">{ration.text}</span>}>
            {rationNeu ? (
              <div className="mt-2 space-y-2 rounded border border-gray-300 p-2">
                <label className="flex flex-wrap items-center gap-2 text-xs text-gray-700">
                  Neue Ration gilt ab
                  <input type="date" className="inp" value={rationNeu.ab} min={wocheVon(bis)} onChange={(e) => e.target.value && setRationNeu({ ...rationNeu, ab: e.target.value })} />
                </label>
                <RationEditor
                  posten={rationNeu.posten}
                  onChange={(posten) => setRationNeu({ ...rationNeu, posten })}
                  jahr={jahr}
                  bis={bis}
                  tiere={w.kuehe}
                  bedarf={r.ergebnis.bedarf != null && w.kuehe ? { mj: r.ergebnis.bedarf / w.kuehe, bis } : null}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={gleicheRation(ration.posten, rationNeu.posten)}
                    onClick={() => {
                      rationSpeichern(s, rationNeu.ab, rationNeu.posten)
                      setRationNeu(null)
                    }}
                  >
                    Ration speichern
                  </button>
                  <button type="button" className="btn" onClick={() => setRationNeu(null)}>
                    Abbrechen
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="btn mt-1 text-xs" onClick={() => setRationNeu({ ab: wocheVon(bis), posten: ration.posten })}>
                Ration geändert …
              </button>
            )}
          </Zeile>
          <Zeile titel="Niederschlag" wert={regen.fehlen >= 7 ? 'noch kein Wert' : `${fmtNum(regen.mm)} mm${regen.fehlen ? ` (${regen.fehlen} Tage ohne Wert)` : ''}`} />
        </section>

        {art.milch && (
        <section aria-label="Milch der Woche" className="rounded-lg bg-brand-50 p-2">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-700">Milch der Woche</h3>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">
              Abgeliefert
              <Zahl wert={w.milch_kg} onWert={(v) => set({ milch_kg: v })} label="Abgelieferte Milch kg" breite="w-24" hervor={w.milch_kg == null} /> kg
            </label>
            <label className="flex items-center gap-1">
              in
              <Zahl wert={w.milch_tage} onWert={(v) => set({ milch_tage: v })} label="Tage der Abrechnung" breite="w-14" /> Tagen
            </label>
          </div>
          <p className="mt-1 text-xs text-gray-600">Aus der Milchabrechnung oder den Lieferscheinen: Summe der Abholungen und die Tage, die sie abdecken.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">
              Fett
              <Zahl wert={w.fett_pct} onWert={(v) => set({ fett_pct: v })} label="Fett %" breite="w-16" hervor={w.fett_pct == null || gehalteAlt} /> %
            </label>
            <label className="flex items-center gap-1">
              Eiweiss
              <Zahl wert={w.eiweiss_pct} onWert={(v) => set({ eiweiss_pct: v })} label="Eiweiss %" breite="w-16" hervor={w.eiweiss_pct == null || gehalteAlt} /> %
            </label>
          </div>
          {gehalteAlt && <p className="mt-1 text-xs text-amber-800">Gehalte seit {start.gehalteWochen} Wochen gleich – liegt eine neue Milchprüfung vor?</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">
              Kälbermilch
              <Zahl wert={w.kaelbermilch_kg_tag} onWert={(v) => set({ kaelbermilch_kg_tag: v ?? 0 })} label="Kälbermilch kg je Tag" breite="w-16" /> kg/Tag
            </label>
            <label className="flex items-center gap-1">
              Haushalt
              <Zahl wert={w.hausmilch_kg_tag} onWert={(v) => set({ hausmilch_kg_tag: v ?? 0 })} label="Haushaltsmilch kg je Tag" breite="w-16" /> kg/Tag
            </label>
          </div>
          <button type="button" className="mt-1 inline-flex min-h-6 items-center text-xs text-brand-800 underline" onClick={() => setMehr((m) => !m)}>
            {mehr ? 'weniger' : 'Laktose, Harnstoff, Zellzahl …'}
          </button>
          {mehr && (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-700">
              <label className="flex items-center gap-1">
                Laktose <Zahl wert={w.laktose_pct} onWert={(v) => set({ laktose_pct: v })} label="Laktose %" breite="w-16" /> % <span className="text-gray-600">(leer = 4,8)</span>
              </label>
              <label className="flex items-center gap-1">
                Harnstoff <Zahl wert={w.harnstoff_mg_dl} onWert={(v) => set({ harnstoff_mg_dl: v })} label="Harnstoff mg/dl" breite="w-16" /> mg/dl
              </label>
              <label className="flex items-center gap-1">
                Zellzahl <Zahl wert={w.zellzahl} onWert={(v) => set({ zellzahl: v })} label="Zellzahl Tausend je ml" breite="w-16" /> Tsd./ml
              </label>
              <label className="flex items-center gap-1">
                Laktationstage <Zahl wert={w.laktationstage} onWert={(v) => set({ laktationstage: v })} label="Laktationstage" breite="w-16" />
              </label>
            </div>
          )}
        </section>
        )}

        {parzellen.length > 0 && (
          <section aria-label="Wuchshöhe">
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-600">Wuchshöhe (freiwillig)</h3>
            <div className="flex flex-wrap gap-3">
              {parzellen.map((p) => (
                <label key={p.id} className="flex items-center gap-1 text-xs text-gray-700">
                  {p.name}
                  <Zahl wert={hoehen[p.id] ?? null} onWert={(v) => setHoehen((h) => ({ ...h, [p.id]: v }))} label={`Wuchshöhe ${p.name} ${hoeheEinheit}`} breite="w-14" /> {hoeheEinheit}
                </label>
              ))}
            </div>
            <p className="mt-1 text-xs text-gray-500">{z.messart ? `Messart: ${z.messart === 'herbometer' ? 'Herbometer' : z.messart === 'zollstock' ? 'Zollstock' : 'geschätzt'}` : 'Messart in der Einrichtung wählen'}</p>
          </section>
        )}

        <section aria-label="Ergebnis" className="rounded-lg border border-gray-300 p-2" data-testid="woche-ergebnis">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-600">Ergebnis</h3>
          {fehlt.length > 0 ? (
            <p className="text-xs text-gray-600">
              Es fehlt noch: {fehlt.map((f) => (f === 'milch' ? 'Milch' : f === 'gehalte' ? 'Fett und Eiweiss' : `Zahl der ${art.tiere}`)).join(', ')}.
            </p>
          ) : (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
              <Kz titel="Weideanteil" wert={prozent(r.ergebnis.weideanteil)} />
              {art.milch ? (
                <>
                  <Kz titel={`${art.einheit === 'kg ECM' ? 'ECM' : 'Milch'} je Tier und Tag`} wert={`${fmtNum(r.ergebnis.ecm_kuh)} kg`} />
                  <Kz titel="Milch aus Weide je ha und Tag" wert={r.ergebnis.ecm_ha_tag_kuehe != null ? `${fmtNum(r.ergebnis.ecm_ha_tag_kuehe)} ${art.einheit}` : '–'} />
                  <Kz titel="seit Weidebeginn" wert={kum != null ? `${fmtNum(kum, 0)} ${art.einheit}/ha` : '–'} />
                </>
              ) : (
                <>
                  <Kz titel="Energie aus Weide je ha und Tag" wert={r.ergebnis.mj_ha_tag != null ? `${fmtNum(r.ergebnis.mj_ha_tag, 0)} MJ NEL` : '–'} />
                  <Kz titel="seit Weidebeginn" wert={kumMj != null ? `${fmtNum(kumMj / 1000, 1)} GJ NEL/ha` : '–'} />
                </>
              )}
            </dl>
          )}
          {r.hinweise.length > 0 && (
            <ul className="mt-2 space-y-1" data-testid="woche-hinweise">
              {r.hinweise.map((h) => (
                <li key={h.code} className={`flex flex-wrap items-start gap-2 rounded p-1.5 text-xs ${h.art === 'warnung' ? 'bg-amber-50 text-amber-900' : 'bg-gray-50 text-gray-700'}`} data-hinweis={h.code}>
                  <span className="min-w-0 flex-1">
                    {h.art === 'warnung' ? '⚠️ ' : 'ℹ️ '}
                    {h.text}
                  </span>
                  {h.code === 'kuehe-herde' && (
                    <Link to="/herden" className="inline-flex min-h-6 items-center underline">
                      Herden
                    </Link>
                  )}
                  <button type="button" className="inline-flex min-h-6 items-center underline" onClick={() => stimmt(h)}>
                    stimmt so
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" disabled={fehlt.length > 0} onClick={abschliessen} data-testid="weidewoche-abschliessen">
            Weidewoche abschliessen
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Später
          </button>
        </div>
        <p className="text-xs text-gray-500">Die Grenzen der Hinweise sind Vorschläge, zu prüfen.</p>
      </div>
    </Modal>
  )
}

function Kz({ titel, wert }: { titel: string; wert: string }) {
  return (
    <div>
      <dt className="text-xs text-gray-600">{titel}</dt>
      <dd className="font-semibold text-gray-900">{wert}</dd>
    </div>
  )
}

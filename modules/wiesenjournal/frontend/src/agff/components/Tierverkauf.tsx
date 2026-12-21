// Tierverkauf (seit 0.49): Maske zum Erfassen und Ändern, Liste der Verkäufe eines Jahres. Verwendet auf «Herden» und
// «Weideleistung». Rechnen: lib/tierverkauf.ts.
import { useState } from 'react'
import { Link } from '../fmis/router'
import Modal from './Modal'
import { Schritte } from './Masken'
import { db } from '../db/db'
import { fmtDate, fmtNum, todayIso } from '../lib/format'
import { feld, zahl } from '../lib/weideEinrichten'
import { AUSBEUTE_RICHTWERT, sgJeTier, sgZeile, VERKAUF_KATEGORIEN, VERKAUF_LABEL, verkaufSpeichern } from '../lib/tierverkauf'
import type { Herde, Tierverkauf, VerkaufKategorie } from '../types'

/** Verkauf erfassen (`verkauf` leer) oder ändern. `herde`: vorgewählte Herde; `herden`: Auswahl, wenn keine feste Herde. */
export function VerkaufDialog({ verkauf, herde, herden, jahr, onClose }: { verkauf?: Tierverkauf; herde?: Herde | null; herden: Herde[]; jahr: number; onClose: () => void }) {
  const heute = todayIso()
  const [datum, setDatum] = useState(verkauf?.datum ?? (heute.startsWith(String(jahr)) ? heute : `${jahr}-12-31`))
  const [herdeId, setHerdeId] = useState<string>(
    // beim Ändern bleibt «ohne Herde» (auch bei gelöschter Herde) erhalten, es wird nicht still die erste Herde gesetzt
    verkauf ? (herden.some((h) => h.id === verkauf.herde_id) ? (verkauf.herde_id as string) : '') : (herde?.id ?? herden[0]?.id ?? ''),
  )
  const [kategorie, setKategorie] = useState<VerkaufKategorie>(verkauf?.kategorie ?? 'jungtier')
  const [anzahl, setAnzahl] = useState<number | null>(verkauf?.anzahl ?? 1)
  const [art, setArt] = useState<'sg' | 'lg'>(verkauf?.gewicht_art ?? 'sg')
  const [gewicht, setGewicht] = useState(feld(verkauf?.gewicht_kg ?? null))
  const [ausbeute, setAusbeute] = useState(feld(verkauf?.ausbeute_pct ?? null))
  const [erloes, setErloes] = useState(feld(verkauf?.erloes_chf ?? null))
  const [notes, setNotes] = useState(verkauf?.notes ?? '')
  const [fertig, setFertig] = useState<string | null>(null)

  const zeile = {
    anzahl,
    gewicht_kg: zahl(gewicht),
    gewicht_art: art,
    ausbeute_pct: art === 'lg' ? zahl(ausbeute) : null,
    kategorie,
  }
  const je = sgJeTier(zeile)
  const total = sgZeile(zeile)
  const ok = !!datum && (anzahl ?? 0) > 0 && je != null
  const herdeFest = herde ?? herden.find((h) => h.id === herdeId) ?? null

  function speichern() {
    if (!ok) return
    verkaufSpeichern(db(), {
      id: verkauf?.id,
      datum,
      herde_id: herdeId || null,
      kategorie,
      anzahl,
      gewicht_kg: zeile.gewicht_kg,
      gewicht_art: art,
      ausbeute_pct: zeile.ausbeute_pct,
      erloes_chf: zahl(erloes),
      notes: notes.trim() || null,
    })
    if (verkauf) onClose()
    else setFertig(`${anzahl} × ${VERKAUF_LABEL[kategorie]}, ${fmtNum(total, 0)} kg Schlachtgewicht gespeichert.`)
  }

  if (fertig)
    return (
      <Modal title="Tierverkauf" onClose={onClose}>
        <div className="space-y-3 text-sm" data-testid="verkauf-fertig" role="status">
          <p className="text-gray-800">{fertig}</p>
          <p className="text-gray-700">
            Die Herdengrösse ändert der Verkauf nicht von selbst. Anzahl der Herde bei Bedarf anpassen:{' '}
            <Link
              className="inline-flex min-h-11 items-center text-brand-800 underline"
              to={herdeFest ? `/herden#herde-${herdeFest.id}` : '/herden'}
              onClick={() => {
                onClose()
                setTimeout(() => document.getElementById(herdeFest ? `herde-${herdeFest.id}` : 'herden-liste')?.scrollIntoView?.({ block: 'center' }), 50)
              }}
            >
              {herdeFest ? `zur Herde «${herdeFest.name}»` : 'zu den Herden'}
            </Link>
          </p>
          <button type="button" className="btn-primary" onClick={onClose}>
            Schliessen
          </button>
        </div>
      </Modal>
    )

  return (
    <Modal title={verkauf ? 'Tierverkauf ändern' : 'Tierverkauf'} onClose={onClose} onSubmit={ok ? speichern : undefined}>
      <div className="space-y-3 text-sm" data-testid="verkauf-maske">
        <label className="block">
          <span className="mb-1 block font-medium text-gray-700">Datum</span>
          <input type="date" className="inp h-11 text-base" aria-label="Verkaufsdatum" value={datum} onChange={(e) => e.target.value && setDatum(e.target.value)} />
        </label>
        {!herde && herden.length > 0 && (
          <label className="block">
            <span className="mb-1 block font-medium text-gray-700">Herde</span>
            <select className="inp w-full text-base" aria-label="Herde des Verkaufs" value={herdeId} onChange={(e) => setHerdeId(e.target.value)}>
              {verkauf && <option value="">ohne Herde</option>}
              {herden.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div>
          <span className="mb-1 block font-medium text-gray-700">Kategorie</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kategorie">
            {VERKAUF_KATEGORIEN.map((k) => (
              <button key={k} type="button" aria-pressed={k === kategorie} className={`chip ${k === kategorie ? 'chip-on' : 'chip-off'} min-h-11 px-4 text-sm`} onClick={() => setKategorie(k)}>
                {VERKAUF_LABEL[k]}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="mb-1 block font-medium text-gray-700">Anzahl Tiere</span>
          <Schritte wert={anzahl} onWert={setAnzahl} label="Anzahl verkaufte Tiere" min={1} />
        </div>
        <div>
          <span className="mb-1 block font-medium text-gray-700">Gewicht je Tier</span>
          <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Art des Gewichts">
            {(['sg', 'lg'] as const).map((a) => (
              <button key={a} type="button" aria-pressed={a === art} className={`chip ${a === art ? 'chip-on' : 'chip-off'} min-h-11 px-4 text-sm`} onClick={() => setArt(a)}>
                {a === 'sg' ? 'Schlachtgewicht' : 'Lebendgewicht'}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input className="inp h-11 w-28 text-base" inputMode="decimal" aria-label={art === 'sg' ? 'Schlachtgewicht je Tier in kg' : 'Lebendgewicht je Tier in kg'} placeholder="kg" value={gewicht} onChange={(e) => setGewicht(e.target.value)} />
            <span className="text-gray-700">kg je Tier</span>
          </div>
          {art === 'lg' && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-gray-700">Ausbeute</span>
              <input className="inp h-11 w-20 text-base" inputMode="decimal" aria-label="Ausbeute in Prozent" placeholder={String(AUSBEUTE_RICHTWERT[kategorie])} value={ausbeute} onChange={(e) => setAusbeute(e.target.value)} />
              <span className="text-gray-700">%</span>
              <span className="w-full text-xs text-gray-600">Leer = Annahme {AUSBEUTE_RICHTWERT[kategorie]} % ({VERKAUF_LABEL[kategorie]}, zu prüfen)</span>
            </div>
          )}
          <p className="mt-2 text-gray-800" role="status" data-testid="verkauf-sg">
            {je != null ? (
              <>
                {art === 'lg' && (
                  <>
                    = {fmtNum(je, 1)} kg Schlachtgewicht je Tier
                    <br />
                  </>
                )}
                <strong>{fmtNum(total, 0)} kg Schlachtgewicht</strong> zusammen
              </>
            ) : (
              <span className="text-gray-600">Gewicht eintragen.</span>
            )}
          </p>
        </div>
        <label className="block">
          <span className="mb-1 block font-medium text-gray-700">Erlös in CHF (freiwillig, Total)</span>
          <input className="inp h-11 w-36 text-base" inputMode="decimal" aria-label="Erlös in CHF" value={erloes} onChange={(e) => setErloes(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block font-medium text-gray-700">Notiz</span>
          <input className="inp w-full text-base" aria-label="Notiz zum Verkauf" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
          {verkauf && (
            <button
              type="button"
              className="btn mr-auto text-red-800"
              onClick={() => {
                if (confirm(`Verkauf vom ${fmtDate(verkauf.datum)} (${VERKAUF_LABEL[verkauf.kategorie]}) löschen?`)) {
                  db().softDelete('tierverkaeufe', verkauf.id)
                  onClose()
                }
              }}
            >
              Löschen
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn-primary" disabled={!ok} onClick={speichern} data-testid="verkauf-speichern">
            Speichern
          </button>
        </div>
      </div>
    </Modal>
  )
}

/** Verkäufe als antippbare Zeilen: Datum, Kategorie, Anzahl, kg SG je Tier, Total kg SG */
export function VerkaufListe({ zeilen, onWahl }: { zeilen: Tierverkauf[]; onWahl: (v: Tierverkauf) => void }) {
  return (
    <ul className="divide-y rounded-lg ring-1 ring-gray-200" data-testid="verkaufsliste">
      {zeilen.map((v) => {
        const je = sgJeTier(v)
        return (
          <li key={v.id}>
            <button type="button" className="flex min-h-11 w-full flex-wrap items-center gap-x-2 px-2 py-1.5 text-left text-sm text-gray-800 active:bg-gray-100" onClick={() => onWahl(v)} aria-label={`Verkauf ${fmtDate(v.datum)} ändern`}>
              <span className="shrink-0 text-gray-600">{fmtDate(v.datum)}</span>
              <span className="font-medium">
                {v.anzahl ?? '?'} × {VERKAUF_LABEL[v.kategorie]}
              </span>
              <span className="text-gray-700">
                {je != null ? `${fmtNum(je, 0)} kg SG${v.gewicht_art === 'lg' ? ' (aus LG)' : ''}` : 'ohne Gewicht'}
              </span>
              <span className="ml-auto font-semibold">{fmtNum(sgZeile(v), 0)} kg SG</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

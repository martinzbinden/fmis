// Ballenrechner (seit 0.37): rechnet aus Ballen je Woche oder Tag, Tierzahl und Ballengewicht die kg Frischsubstanz je Tier
// und Tag eines Grundfutter-Postens und übernimmt sie in die Ration. Richtwerte für das Gewicht sind «zu prüfen»; eigene
// Ballenarten (gewogen oder geschätzt) lassen sich anlegen, ändern und wieder verwenden.
import { useState } from 'react'
import { db } from '../../db/db'
import { useQuery } from '../../hooks/useQuery'
import { fmtDate, fmtNum } from '../../lib/format'
import { feld, zahl } from '../../lib/weideEinrichten'
import { ballenAuswahl, ballenartSpeichern, gewichtBeiTs, kgJeTierUndTag, postenMjJeKg, weideanteilAenderung, type BallenWahl } from '../../lib/weideBallen'
import { BALLEN_UNSICHERHEIT } from '../../lib/weideleistung-kennwerte'
import type { Ballenart, BallenHerkunft, Futtermittel, RationPosten } from '../../types'

export interface BallenKontext {
  /** Vorschlag für die Tierzahl */
  tiere: number | null
  /** Bedarf je Tier und Tag (MJ NEL) der Woche, für den Hinweis zur Unsicherheit */
  bedarf: { mj: number; bis: string } | null
}

const BESTIMMT_LABEL: Record<BallenWahl['bestimmt'], string> = { richtwert: 'Richtwert, zu prüfen', gewogen: 'gewogen', geschaetzt: 'geschätzt' }

export default function BallenRechner({
  posten,
  futter,
  kontext,
  onUebernehmen,
  onAbbrechen,
}: {
  posten: RationPosten
  futter: Futtermittel
  kontext: BallenKontext
  onUebernehmen: (p: RationPosten) => void
  onAbbrechen: () => void
}) {
  const { data: auswahl } = useQuery((s) => ballenAuswahl(s, futter.ts_pct), [futter.ts_pct])
  const alt = posten.ballen ?? null
  const [artId, setArtId] = useState<string | null>(alt?.art ?? null)
  const art = auswahl.find((a) => a.art === artId) ?? null
  const [tsText, setTsText] = useState(feld(posten.ts_pct ?? futter.ts_pct))
  const ts = zahl(tsText)
  const tsOk = ts != null && ts > 0 && ts <= 100
  // Gewicht: aus der Ballenart (nach TS umgerechnet), von Hand überschreibbar
  const [gewichtHand, setGewichtHand] = useState<string | null>(alt ? feld(Math.round(alt.kg_ballen)) : null)
  const gewichtArt = art ? Math.round(gewichtBeiTs(art.gewicht_kg, art.ts_pct, tsOk ? ts : null)) : null
  const gewicht = gewichtHand != null ? zahl(gewichtHand) : gewichtArt
  const [anzahlText, setAnzahlText] = useState(feld(alt?.anzahl ?? null))
  const [je, setJe] = useState<'tag' | 'woche'>(alt?.je ?? 'woche')
  const [tiereText, setTiereText] = useState(feld(alt?.tiere ?? kontext.tiere))
  const [eigen, setEigen] = useState<null | 'neu' | Ballenart>(null)

  const kg = kgJeTierUndTag(zahl(anzahlText), je, zahl(tiereText), gewicht)
  const mjKg = postenMjJeKg({ ts_pct: tsOk ? ts : null }, futter)
  const delta = kg != null ? weideanteilAenderung(kg, mjKg, kontext.bedarf?.mj ?? null) : null
  const ok = kg != null && tsOk && art != null

  const waehlen = (a: BallenWahl) => {
    setArtId(a.art)
    setGewichtHand(null)
  }
  const uebernehmen = () => {
    if (!ok || !art || kg == null || gewicht == null) return
    const ballen: BallenHerkunft = { art: art.art, name: art.name, anzahl: zahl(anzahlText) as number, je, tiere: zahl(tiereText) as number, kg_ballen: gewicht }
    onUebernehmen({
      futtermittel_id: posten.futtermittel_id,
      kg_fs: Math.round(kg * 100) / 100,
      // eigener TS-Gehalt nur, wenn er vom Futtermittel abweicht
      ...(tsOk && ts !== futter.ts_pct ? { ts_pct: ts } : {}),
      ballen,
    })
  }

  return (
    <div className="mt-1 w-full space-y-2 rounded border border-brand-200 bg-brand-50 p-2 text-xs text-gray-700" data-testid="ballen-rechner">
      <div className="font-semibold text-gray-800">Aus Ballen berechnen: {futter.name}</div>
      <div>
        <div className="mb-1 text-gray-600">Ballenart</div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Ballenart">
          {auswahl.map((a) => (
            <button key={a.art} type="button" aria-pressed={a.art === artId} className={`chip ${a.art === artId ? 'chip-on' : 'chip-off'}`} onClick={() => waehlen(a)}>
              {a.name}
              {a.bestimmt === 'richtwert' ? ' *' : ''}
            </button>
          ))}
          <button type="button" className="chip chip-off" onClick={() => setEigen('neu')}>
            ＋ eigene Ballenart
          </button>
        </div>
        <p className="mt-1 text-gray-500">* Richtwert, zu prüfen – ein paar Ballen wägen und als eigene Ballenart speichern ist genauer.</p>
      </div>
      {eigen && (
        <EigeneBallenart
          art={eigen === 'neu' ? null : eigen}
          tsVorschlag={tsOk ? ts : futter.ts_pct}
          onFertig={(id) => {
            setEigen(null)
            if (id) {
              setArtId(id)
              setGewichtHand(null)
            }
          }}
        />
      )}
      {art && (
        <p data-testid="ballen-art-info">
          <b>{art.name}</b>
          {art.groesse ? ` (${art.groesse})` : ''}: {fmtNum(art.gewicht_kg, 0)} kg{art.ts_pct != null ? ` bei ${fmtNum(art.ts_pct, 0)} % TS` : ''} ·{' '}
          <span className={art.bestimmt === 'richtwert' ? 'rounded bg-amber-100 px-1 text-amber-900' : ''} data-testid={art.bestimmt === 'richtwert' ? 'zu-pruefen' : undefined}>
            {BESTIMMT_LABEL[art.bestimmt]}
          </span>
          {art.quelle && <span className="block text-gray-500">Quelle: {art.quelle}</span>}
          {art.zuPruefen && <span className="block text-amber-900">zu prüfen: {art.zuPruefen}</span>}
          {art.bestimmt !== 'richtwert' && (
            <button
              type="button"
              className="ml-1 inline-flex min-h-6 items-center underline"
              onClick={() => setEigen(db().rows('ballenarten').find((b) => b.id === art.art) ?? null)}
            >
              ändern
            </button>
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <label className="flex items-center gap-1">
          TS
          <input
            className="inp w-16 text-right"
            inputMode="decimal"
            aria-label="TS-Gehalt der Ballen in Prozent"
            value={tsText}
            onChange={(e) => {
              setTsText(e.target.value)
              setGewichtHand(null)
            }}
          />
          %
        </label>
        <span className="text-gray-500">{ts === futter.ts_pct ? 'vom Futtermittel' : `Futtermittel: ${fmtNum(futter.ts_pct)} % – gilt nur für diesen Posten`}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <label className="flex items-center gap-1">
          Gewicht je Ballen
          <input className="inp w-20 text-right" inputMode="decimal" aria-label="Gewicht je Ballen in kg" value={gewichtHand ?? feld(gewichtArt)} onChange={(e) => setGewichtHand(e.target.value)} />
          kg
        </label>
        {art?.ts_pct != null && tsOk && ts !== art.ts_pct && gewichtHand == null && (
          <span className="text-gray-500">bei {fmtNum(ts)} % TS umgerechnet (gleiche Trockenmasse, {fmtNum((art.gewicht_kg * art.ts_pct) / 100, 0)} kg TS)</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input className="inp w-16 text-right" inputMode="decimal" aria-label="Anzahl Ballen" value={anzahlText} onChange={(e) => setAnzahlText(e.target.value)} />
        Ballen je
        <select className="inp" aria-label="Ballen je Tag oder Woche" value={je} onChange={(e) => setJe(e.target.value as 'tag' | 'woche')}>
          <option value="woche">Woche</option>
          <option value="tag">Tag</option>
        </select>
        für
        <input className="inp w-16 text-right" inputMode="decimal" aria-label="Anzahl Tiere" value={tiereText} onChange={(e) => setTiereText(e.target.value)} />
        Tiere
      </div>
      <div data-testid="ballen-ergebnis">
        {kg != null ? (
          <>
            = <b>{fmtNum(kg, 2)} kg</b> je Tier und Tag{tsOk ? ` (${fmtNum((kg * (ts as number)) / 100, 2)} kg TS)` : ''}
          </>
        ) : (
          <span className="text-gray-500">Ballenart, Anzahl und Tiere angeben.</span>
        )}
      </div>
      {kg != null && (
        <p className="rounded bg-white p-1.5 text-gray-700" data-testid="ballen-unsicherheit">
          ±{Math.round(BALLEN_UNSICHERHEIT * 100)} % Ballengewicht = ±{fmtNum(kg * BALLEN_UNSICHERHEIT, 2)} kg je Tier und Tag
          {mjKg != null && ` = ±${fmtNum(kg * BALLEN_UNSICHERHEIT * mjKg, 1)} MJ NEL`}
          {delta != null && kontext.bedarf ? (
            <>
              {' '}
              → Weideanteil der Woche <b>±{fmtNum(delta * 100, 1)} Prozentpunkte</b> (Bedarf {fmtNum(kontext.bedarf.mj, 0)} MJ NEL je Tier, Woche bis {fmtDate(kontext.bedarf.bis)})
            </>
          ) : (
            '. Die Wirkung auf den Weideanteil zeigt der Rechner, sobald eine Woche abgeschlossen ist.'
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={!ok} onClick={uebernehmen} data-testid="ballen-uebernehmen">
          Übernehmen
        </button>
        <button type="button" className="btn" onClick={onAbbrechen}>
          Abbrechen
        </button>
      </div>
    </div>
  )
}

/** Eigene Ballenart anlegen oder ändern (auch auf der Seite unter «Ballenarten») */
export function EigeneBallenart({ art, tsVorschlag, onFertig }: { art: Ballenart | null; tsVorschlag?: number | null; onFertig: (id: string | null) => void }) {
  const [name, setName] = useState(art?.name ?? '')
  const [gewicht, setGewicht] = useState(feld(art?.gewicht_kg ?? null))
  const [bestimmt, setBestimmt] = useState<Ballenart['bestimmt']>(art?.bestimmt ?? 'gewogen')
  const [ts, setTs] = useState(feld(art ? art.ts_pct : null))
  const g = zahl(gewicht)
  const t = zahl(ts)
  const ok = name.trim().length > 0 && g != null && g > 0 && g < 3000 && (t == null || (t > 0 && t <= 100))
  return (
    <div className="space-y-2 rounded border border-gray-300 bg-white p-2 text-xs" data-testid="ballenart-eigen">
      <label className="block text-gray-600">
        Name
        <input className="inp mt-1 block w-full" aria-label="Name der Ballenart" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Rundballen Lohnpresse" />
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-gray-600">
          Gewicht je Ballen
          <span className="mt-1 flex items-center gap-1">
            <input className="inp w-20 text-right" inputMode="decimal" aria-label="Gewicht der Ballenart in kg" value={gewicht} onChange={(e) => setGewicht(e.target.value)} /> kg
          </span>
        </label>
        <label className="text-gray-600">
          bei TS (freiwillig)
          <span className="mt-1 flex items-center gap-1">
            <input className="inp w-16 text-right" inputMode="decimal" aria-label="TS-Bezug der Ballenart in Prozent" value={ts} onChange={(e) => setTs(e.target.value)} placeholder={tsVorschlag != null ? feld(tsVorschlag) : ''} /> %
          </span>
        </label>
      </div>
      <p className="text-gray-500">Mit TS rechnet der Rechner bei anderem TS-Gehalt mit gleicher Trockenmasse je Ballen um; leer = Gewicht gilt so.</p>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Gewicht bestimmt">
        {(['gewogen', 'geschaetzt'] as const).map((b) => (
          <button key={b} type="button" aria-pressed={b === bestimmt} className={`chip ${b === bestimmt ? 'chip-on' : 'chip-off'}`} onClick={() => setBestimmt(b)}>
            {b === 'gewogen' ? 'gewogen' : 'geschätzt'}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={!ok}
          onClick={() => onFertig(ballenartSpeichern(db(), { id: art?.id, name, gewicht_kg: g as number, ts_pct: t, bestimmt }))}
          data-testid="ballenart-speichern"
        >
          Speichern
        </button>
        <button type="button" className="btn" onClick={() => onFertig(null)}>
          Abbrechen
        </button>
      </div>
    </div>
  )
}

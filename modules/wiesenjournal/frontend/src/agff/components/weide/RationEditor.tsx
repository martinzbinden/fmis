// Stallration je Kuh und Tag bearbeiten (Assistent Schritt 5, Wochenkarte «Ration geändert»). Futtermittel aus der eigenen
// Liste, aus der Grundliste (Agroscope-Tabellen, Richtwerte) oder neu mit eigenen Werten.
import { useState } from 'react'
import { db } from '../../db/db'
import { useQuery } from '../../hooks/useQuery'
import { feld, futterAusKatalog, futterNeu, futtermittelListe, zahl } from '../../lib/weideEinrichten'
import { ballenText, bedarfJeTierLetzteWoche, postenMjJeKg, tiereVorschlag } from '../../lib/weideBallen'
import { FUTTER_GRUPPE_LABEL, FUTTER_KATALOG } from '../../lib/weideleistung-kennwerte'
import type { FutterGruppe, RationPosten } from '../../types'
import BallenRechner, { type BallenKontext } from './BallenRechner'

const GRUPPEN: FutterGruppe[] = ['grund', 'saft', 'kraft']

/**
 * @param jahr Saison (für den Ballenrechner: Tierzahl und Bedarf der letzten Woche als Vorschlag)
 * @param bedarf Bedarf je Tier der Woche, die gerade bearbeitet wird (geht vor der letzten abgeschlossenen Woche)
 */
export default function RationEditor({
  posten,
  onChange,
  jahr,
  bis = null,
  bedarf = null,
  tiere = null,
}: {
  posten: RationPosten[]
  onChange: (p: RationPosten[]) => void
  jahr?: number
  bis?: string | null
  bedarf?: BallenKontext['bedarf']
  tiere?: number | null
}) {
  const { data: futter } = useQuery((s) => futtermittelListe(s), [])
  const { data: kontextStore } = useQuery(
    (s) => (jahr == null ? { tiere: null, bedarf: null } : { tiere: tiereVorschlag(s, jahr), bedarf: bedarfJeTierLetzteWoche(s, jahr, bis) }),
    [jahr, bis],
  )
  const kontext: BallenKontext = { tiere: tiere ?? kontextStore.tiere, bedarf: bedarf ?? kontextStore.bedarf }
  const [waehlen, setWaehlen] = useState(false)
  const [eigen, setEigen] = useState(false)
  const [rechner, setRechner] = useState<string | null>(null)
  const byId = new Map(futter.map((f) => [f.id, f]))
  const [texte, setTexte] = useState<Record<string, string>>({})

  const dazu = (id: string) => {
    if (!posten.some((p) => p.futtermittel_id === id)) onChange([...posten, { futtermittel_id: id, kg_fs: 0 }])
    setWaehlen(false)
    setEigen(false)
  }
  let mj = 0
  const fehlen: string[] = []
  for (const p of posten) {
    const f = byId.get(p.futtermittel_id)
    const m = postenMjJeKg(p, f)
    if (m == null) fehlen.push(f?.name ?? '?')
    else mj += m * p.kg_fs
  }
  const vorhanden = new Set(posten.map((p) => p.futtermittel_id))
  // Einträge der Grundliste, die schon in der eigenen Liste stehen, erscheinen dort
  const katalogFrei = FUTTER_KATALOG.filter((k) => !futter.some((f) => f.name === k.name && f.quelle_ref === k.quelle_ref))

  return (
    <div className="space-y-2" data-testid="ration-editor">
      {posten.length === 0 && <p className="text-xs text-gray-600">Noch nichts in der Ration: dann kommt rechnerisch alles von der Weide.</p>}
      <ul className="space-y-1">
        {posten.map((p, i) => {
          const f = byId.get(p.futtermittel_id)
          const t = texte[p.futtermittel_id] ?? feld(p.kg_fs || null)
          const mj = postenMjJeKg(p, f)
          return (
            <li key={p.futtermittel_id} className="flex flex-wrap items-center gap-2 text-sm" data-futter={f?.name}>
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-gray-800">{f?.name ?? 'unbekannt'}</span>
                <span className="block text-xs text-gray-500">
                  {f ? FUTTER_GRUPPE_LABEL[f.gruppe] : ''}
                  {f && mj != null ? ` · ${feld(Math.round(mj * 100) / 100)} MJ NEL je kg Futter` : ' · TS oder NEL fehlt'}
                  {p.ts_pct != null && ` · TS ${feld(p.ts_pct)} % (eigener Wert)`}
                </span>
                {p.ballen && (
                  <span className="block text-xs text-gray-600" data-testid="ration-ballen">
                    aus Ballen: {ballenText(p.ballen)}
                  </span>
                )}
              </span>
              <label className="flex items-center gap-1 text-xs text-gray-600">
                <input
                  className="inp w-20 text-right"
                  inputMode="decimal"
                  aria-label={`${f?.name ?? 'Futter'} kg je Kuh und Tag`}
                  value={t}
                  onChange={(e) => {
                    setTexte((x) => ({ ...x, [p.futtermittel_id]: e.target.value }))
                    const v = zahl(e.target.value)
                    // von Hand geändert: die kg stammen nicht mehr aus Ballen
                    onChange(posten.map((q, k) => (k === i ? { ...q, kg_fs: v != null && v >= 0 ? v : 0, ballen: null } : q)))
                  }}
                />
                kg/Kuh/Tag
              </label>
              {f?.gruppe === 'grund' && rechner !== p.futtermittel_id && (
                <button type="button" className="btn px-2 text-xs" aria-label={`${f.name} aus Ballen berechnen`} onClick={() => setRechner(p.futtermittel_id)}>
                  aus Ballen …
                </button>
              )}
              <button type="button" className="btn px-2 text-xs" aria-label={`${f?.name ?? 'Futter'} entfernen`} onClick={() => onChange(posten.filter((_, k) => k !== i))}>
                ✕
              </button>
              {f && rechner === p.futtermittel_id && (
                <BallenRechner
                  posten={p}
                  futter={f}
                  kontext={kontext}
                  onAbbrechen={() => setRechner(null)}
                  onUebernehmen={(neu) => {
                    setTexte((x) => ({ ...x, [p.futtermittel_id]: feld(neu.kg_fs) }))
                    onChange(posten.map((q, k) => (k === i ? neu : q)))
                    setRechner(null)
                  }}
                />
              )}
            </li>
          )
        })}
      </ul>
      {posten.length > 0 && (
        <p className="text-xs text-gray-700" data-testid="ration-summe">
          Stallfutter: <b>{feld(Math.round(mj * 10) / 10)} MJ NEL</b> je Kuh und Tag
          {fehlen.length > 0 && <span className="text-amber-800"> · ohne {fehlen.join(', ')} (Werte fehlen, unter «Futtermittel» nachtragen)</span>}
        </p>
      )}
      {!waehlen ? (
        <button type="button" className="btn" onClick={() => setWaehlen(true)} data-testid="ration-dazu">
          ＋ Futtermittel
        </button>
      ) : (
        <div className="rounded border border-gray-300 p-2" data-testid="futter-wahl">
          {futter.filter((f) => !vorhanden.has(f.id)).length > 0 && (
            <>
              <div className="mb-1 text-xs font-medium text-gray-700">Eigene Liste</div>
              <div className="mb-2 flex flex-wrap gap-1">
                {futter
                  .filter((f) => !vorhanden.has(f.id))
                  .map((f) => (
                    <button key={f.id} type="button" className="chip chip-off" onClick={() => dazu(f.id)}>
                      {f.name}
                    </button>
                  ))}
              </div>
            </>
          )}
          {GRUPPEN.map((g) => {
            const l = katalogFrei.filter((k) => k.gruppe === g)
            if (!l.length) return null
            return (
              <div key={g} className="mb-2">
                <div className="mb-1 text-xs font-medium text-gray-700">{FUTTER_GRUPPE_LABEL[g]} (Grundliste)</div>
                <div className="flex flex-wrap gap-1">
                  {l.map((k) => (
                    <button key={k.key} type="button" className="chip chip-off" title={k.quelle_ref} onClick={() => dazu(futterAusKatalog(db(), k.key))}>
                      {k.name}
                      {k.zuPruefen ? ' *' : ''}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
          <p className="mb-2 text-xs text-gray-500">* Richtwert oder Annahme – zu prüfen, eigenen Wert unter «Futtermittel» eintragen.</p>
          {eigen ? (
            <EigenesFutter onFertig={dazu} onAbbrechen={() => setEigen(false)} />
          ) : (
            <div className="flex gap-2">
              <button type="button" className="btn" onClick={() => setEigen(true)}>
                Eigenes Futtermittel …
              </button>
              <button type="button" className="btn" onClick={() => setWaehlen(false)}>
                Schliessen
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Neues Futtermittel mit eigenen Werten (Analyse, Etikett) */
export function EigenesFutter({ onFertig, onAbbrechen }: { onFertig: (id: string) => void; onAbbrechen: () => void }) {
  const [name, setName] = useState('')
  const [gruppe, setGruppe] = useState<FutterGruppe>('kraft')
  const [ts, setTs] = useState('88')
  const [nel, setNel] = useState('')
  const [etikett, setEtikett] = useState(true)
  const tsV = zahl(ts)
  const nelV = zahl(nel)
  const nelTs = nelV != null && tsV ? (etikett ? nelV / (tsV / 100) : nelV) : null
  const ok = name.trim().length > 0 && tsV != null && tsV > 0 && tsV <= 100 && nelTs != null && nelTs > 0 && nelTs < 12
  return (
    <div className="space-y-2 text-sm" data-testid="futter-eigen">
      <label className="block text-xs text-gray-600">
        Name
        <input className="inp mt-1 block w-full" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Futtergruppe">
        {GRUPPEN.map((g) => (
          <button key={g} type="button" aria-pressed={g === gruppe} className={`chip ${g === gruppe ? 'chip-on' : 'chip-off'}`} onClick={() => setGruppe(g)}>
            {FUTTER_GRUPPE_LABEL[g]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-gray-600">
          TS %
          <input className="inp mt-1 block w-20 text-right" inputMode="decimal" value={ts} onChange={(e) => setTs(e.target.value)} />
        </label>
        <label className="text-xs text-gray-600">
          MJ NEL {etikett ? 'je kg Futter' : 'je kg TS'}
          <input className="inp mt-1 block w-24 text-right" inputMode="decimal" value={nel} onChange={(e) => setNel(e.target.value)} />
        </label>
        <label className="flex items-center gap-1 text-xs text-gray-600">
          <input type="checkbox" checked={etikett} onChange={(e) => setEtikett(e.target.checked)} />
          Wert vom Etikett (wie geliefert)
        </label>
      </div>
      {nelTs != null && etikett && <p className="text-xs text-gray-500">= {feld(Math.round(nelTs * 100) / 100)} MJ NEL je kg TS</p>}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={!ok}
          onClick={() => onFertig(futterNeu(db(), { name, gruppe, ts_pct: tsV, nel_mj: nelTs != null ? Math.round(nelTs * 100) / 100 : null, quelle: etikett ? 'etikett' : 'eigen' }))}
        >
          Übernehmen
        </button>
        <button type="button" className="btn" onClick={onAbbrechen}>
          Abbrechen
        </button>
      </div>
    </div>
  )
}

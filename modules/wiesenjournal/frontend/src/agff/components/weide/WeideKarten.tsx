// Karten der Seite «Weideleistung»: Futtermittel, übrige Herden auf der Kuhweide, «Wie gerechnet?».
import { useState } from 'react'
import { db } from '../../db/db'
import { useQuery } from '../../hooks/useQuery'
import { ANIMAL_CATEGORY_LABEL } from '../../lib/format'
import { feld, futtermittelListe, zahl } from '../../lib/weideEinrichten'
import { bedarfUebrige, saisonLesen } from '../../lib/weideleistung'
import { BEDARF_UEBRIGE, FUTTER_GRUPPE_LABEL, FUTTER_QUELLE_LABEL, GRENZEN_ZU_PRUEFEN, KENNWERTE, type Kennwert } from '../../lib/weideleistung-kennwerte'
import type { Ballenart, Futtermittel, FutterGruppe } from '../../types'
import { EigenesFutter } from './RationEditor'
import { EigeneBallenart } from './BallenRechner'
import { ballenartenListe } from '../../lib/weideBallen'
import { BALLEN_KATALOG } from '../../lib/weideleistung-kennwerte'
import { fmtNum } from '../../lib/format'

/** Feld, das beim Verlassen speichert (Komma erlaubt); leer = null */
function ZahlFeld({ wert, onWert, label, breite = 'w-20', min = 0, max = 100000 }: { wert: number | null; onWert: (v: number | null) => void; label: string; breite?: string; min?: number; max?: number }) {
  const [t, setT] = useState<string | null>(null)
  return (
    <input
      className={`inp ${breite} text-right`}
      inputMode="decimal"
      aria-label={label}
      value={t ?? feld(wert)}
      onChange={(e) => setT(e.target.value)}
      onBlur={() => {
        if (t == null) return
        const v = zahl(t)
        if (v == null || (v >= min && v <= max)) onWert(v)
        setT(null)
      }}
    />
  )
}

const zuPruefen = (f: Futtermittel) => f.quelle === 'richtwert' || f.nel_mj == null || f.ts_pct == null || (f.notes ?? '').startsWith('zu prüfen')

export function FuttermittelKarte() {
  const { data: liste } = useQuery((s) => futtermittelListe(s), [])
  const [neu, setNeu] = useState(false)
  const upd = (f: Futtermittel, teil: Partial<Futtermittel>) => db().put('futtermittel', { id: f.id, ...teil })
  return (
    <section className="card space-y-2 p-3 text-sm" data-testid="futtermittel" aria-label="Futtermittel">
      <h2 className="font-semibold text-gray-800">Futtermittel</h2>
      <p className="text-xs text-gray-600">
        Gehalte je kg Trockensubstanz (TS). Grundfutter aus den Agroscope-Tabellen passt für den Anfang. Mit eigenen Analysen oder den Werten vom Etikett wird
        die Rechnung genauer.
      </p>
      {liste.length === 0 && <p className="text-xs text-gray-500">Noch keine Futtermittel – sie kommen mit der Stallration dazu.</p>}
      <ul className="divide-y">
        {liste.map((f) => (
          <li key={f.id} className="space-y-1 py-2" data-futtermittel={f.name}>
            <div className="flex flex-wrap items-center gap-2">
              <input className="inp min-w-0 flex-1 font-medium" aria-label="Name" defaultValue={f.name} onBlur={(e) => e.target.value.trim() && e.target.value !== f.name && upd(f, { name: e.target.value.trim() })} />
              <select className="inp" aria-label="Futtergruppe" value={f.gruppe} onChange={(e) => upd(f, { gruppe: e.target.value as FutterGruppe })}>
                {(['grund', 'saft', 'kraft'] as FutterGruppe[]).map((g) => (
                  <option key={g} value={g}>
                    {FUTTER_GRUPPE_LABEL[g]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="inline-flex min-h-6 items-center text-xs text-red-700 underline"
                onClick={() => confirm(`«${f.name}» löschen? Rationen, die es enthalten, rechnen ohne dieses Futter.`) && db().softDelete('futtermittel', f.id)}
              >
                löschen
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
              <label className="flex items-center gap-1">
                TS <ZahlFeld wert={f.ts_pct} onWert={(v) => upd(f, { ts_pct: v })} label={`${f.name} TS %`} breite="w-16" max={100} /> %
              </label>
              <label className="flex items-center gap-1">
                NEL <ZahlFeld wert={f.nel_mj} onWert={(v) => upd(f, { nel_mj: v, quelle: f.quelle === 'agroscope' || f.quelle === 'richtwert' ? 'eigen' : f.quelle, notes: null })} label={`${f.name} MJ NEL je kg TS`} breite="w-16" max={12} /> MJ/kg TS
              </label>
              <label className="flex items-center gap-1">
                RP <ZahlFeld wert={f.rp_g} onWert={(v) => upd(f, { rp_g: v })} label={`${f.name} g RP je kg TS`} breite="w-16" max={1000} /> g/kg TS
              </label>
            </div>
            <div className="text-xs text-gray-500">
              {FUTTER_QUELLE_LABEL[f.quelle]}
              {f.quelle_ref && f.quelle !== 'richtwert' ? ` · ${f.quelle_ref}` : ''}
              {zuPruefen(f) && (
                <span className="ml-1 rounded bg-amber-100 px-1 text-amber-900" data-testid="zu-pruefen">
                  {f.nel_mj == null || f.ts_pct == null ? 'Werte fehlen' : (f.notes?.replace(/^zu prüfen: /, 'zu prüfen: ') ?? 'zu prüfen')}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      {neu ? (
        <EigenesFutter onFertig={() => setNeu(false)} onAbbrechen={() => setNeu(false)} />
      ) : (
        <button type="button" className="btn" onClick={() => setNeu(true)}>
          ＋ Eigenes Futtermittel
        </button>
      )}
    </section>
  )
}

/** Ballenarten für den Ballenrechner (seit 0.37): Richtwerte mit Quelle («zu prüfen») und eigene, gewogen oder geschätzt */
export function BallenartenKarte() {
  const { data: eigene } = useQuery((s) => ballenartenListe(s), [])
  const [bearbeiten, setBearbeiten] = useState<null | 'neu' | Ballenart>(null)
  return (
    <section className="card space-y-2 p-3 text-sm" data-testid="ballenarten" aria-label="Ballenarten">
      <h2 className="font-semibold text-gray-800">Ballenarten</h2>
      <p className="text-xs text-gray-600">
        Für den Rechner «aus Ballen» bei einem Grundfutter der Ration. Die Ration bleibt in kg je Tier und Tag; die Ballen sind nur ein Umrechner. Ein paar Ballen
        wägen und als eigene Ballenart speichern ist genauer als jeder Richtwert.
      </p>
      {eigene.length > 0 && (
        <ul className="divide-y">
          {eigene.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-2 py-1.5 text-xs" data-ballenart={b.name}>
              <span className="min-w-0 flex-1">
                <span className="font-medium text-gray-800">{b.name}</span>: {fmtNum(b.gewicht_kg, 0)} kg{b.ts_pct != null ? ` bei ${fmtNum(b.ts_pct, 0)} % TS` : ''} ·{' '}
                {b.bestimmt === 'gewogen' ? 'gewogen' : 'geschätzt'}
              </span>
              <button type="button" className="inline-flex min-h-6 items-center underline" onClick={() => setBearbeiten(b)}>
                ändern
              </button>
              <button
                type="button"
                className="inline-flex min-h-6 items-center text-red-700 underline"
                onClick={() => confirm(`Ballenart «${b.name}» löschen? Rationen behalten ihre kg.`) && db().softDelete('ballenarten', b.id)}
              >
                löschen
              </button>
            </li>
          ))}
        </ul>
      )}
      {bearbeiten ? (
        <EigeneBallenart art={bearbeiten === 'neu' ? null : bearbeiten} onFertig={() => setBearbeiten(null)} />
      ) : (
        <button type="button" className="btn" onClick={() => setBearbeiten('neu')}>
          ＋ Eigene Ballenart
        </button>
      )}
      <details className="text-xs text-gray-700">
        <summary className="min-h-6 cursor-pointer">Richtwerte ({BALLEN_KATALOG.length})</summary>
        <ul className="mt-1 space-y-1.5">
          {BALLEN_KATALOG.map((k) => (
            <li key={k.key}>
              <b>{k.name}</b> ({k.groesse}): {k.gewicht_kg} kg bei {k.ts_pct} % TS <span className="text-gray-500">– {k.quelle}</span>
              <span className="ml-1 rounded bg-amber-100 px-1 text-amber-900" data-testid="zu-pruefen">
                Richtwert, zu prüfen: {k.zuPruefen}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}

export function UebrigeHerdenKarte({ jahr }: { jahr: number }) {
  const { data: herden } = useQuery(
    (s) => {
      const kuh = new Set(saisonLesen(s, jahr).herden)
      return s.rows('herden').filter((h) => !kuh.has(h.id) && h.kategorie !== 'legehennen' && h.aktiv)
    },
    [jahr],
  )
  if (!herden.length) return null
  return (
    <section className="card space-y-2 p-3 text-sm" data-testid="uebrige-herden" aria-label="Übrige Herden">
      <h2 className="font-semibold text-gray-800">Übrige Herden auf der Weidefläche</h2>
      <p className="text-xs text-gray-600">
        Weiden andere Herden auf derselben Weidefläche, zählen sie bei «alle Tiere» mit, mit einem Richtwert je Tier. Erhalten sie im Stall zusätzlich Futter, den Anteil
        eintragen.
      </p>
      <ul className="divide-y">
        {herden.map((h) => {
          const r = BEDARF_UEBRIGE[h.kategorie]
          return (
            <li key={h.id} className="space-y-1 py-2" data-herde={h.name}>
              <div className="font-medium text-gray-800">
                {h.name} <span className="text-xs font-normal text-gray-500">({ANIMAL_CATEGORY_LABEL[h.kategorie]}, {h.anzahl ?? '?'} Tiere)</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                <label className="flex items-center gap-1">
                  Bedarf <ZahlFeld wert={h.bedarf_mj ?? null} onWert={(v) => db().put('herden', { id: h.id, bedarf_mj: v })} label={`${h.name} MJ NEL je Tier und Tag`} breite="w-16" max={300} /> MJ NEL/Tier/Tag
                </label>
                <label className="flex items-center gap-1">
                  Stallfutter <ZahlFeld wert={h.stallanteil_pct ?? 0} onWert={(v) => db().put('herden', { id: h.id, stallanteil_pct: v ?? 0 })} label={`${h.name} Anteil Stallfutter %`} breite="w-14" max={100} /> %
                </label>
              </div>
              <div className="text-xs text-gray-500">
                {h.bedarf_mj == null ? 'Richtwert' : 'Eigener Wert; Richtwert'}: {r.mj} MJ – {r.text} ({r.quelle})
                {r.zuPruefen && <span className="ml-1 rounded bg-amber-100 px-1 text-amber-900">zu prüfen: {r.zuPruefen}</span>}
                {h.bedarf_mj != null && ` · gerechnet mit ${feld(bedarfUebrige(h))} MJ`}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Kennwerte mit Quelle; «zu prüfen» hervorgehoben (Auftrag: sichtbar lassen) */
export function WieGerechnet({ zusatz, extra = [] }: { zusatz?: string[]; extra?: Kennwert[] }) {
  return (
    <details className="card p-3 text-sm" data-testid="wie-gerechnet">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-gray-800 sm:min-h-6">Wie gerechnet?</summary>
      {zusatz && zusatz.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-gray-700">
          {zusatz.map((z) => (
            <li key={z}>{z}</li>
          ))}
        </ul>
      )}
      <ul className="mt-2 space-y-1.5 text-xs text-gray-700">
        {[...extra, ...KENNWERTE].map((k) => (
          <li key={k.text}>
            {k.text} <span className="text-gray-500">– {k.quelle}</span>
            {k.zuPruefen && (
              <span className="ml-1 rounded bg-amber-100 px-1 text-amber-900" data-testid="zu-pruefen">
                zu prüfen: {k.zuPruefen}
              </span>
            )}
          </li>
        ))}
        <li>
          {GRENZEN_ZU_PRUEFEN}
        </li>
      </ul>
      <p className="mt-2 text-xs text-gray-500">
        Methode und Quellen im Detail: Konzept «Weideleistung» (Grünes Buch von Agroscope, Kapitel 2, 6, 7, 11; LWK NRW). Die Daten bleiben auf diesem Gerät bzw.
        in der eigenen Cloud.
      </p>
    </details>
  )
}

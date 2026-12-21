// Brix, Entnahme aus dem Lager und Herdenstruktur an der Milchkontrolle (seit 0.42, nach Grangeneuve): je eine Karte mit
// einfacher Erfassung, Grafik und Tabelle (zugleich Tabellenansicht der Grafik), CSV. Rechnung in lib/weideKontrollen.ts.
import { useState } from 'react'
import Modal from '../Modal'
import { db } from '../../db/db'
import { useQuery } from '../../hooks/useQuery'
import { fmtDate, fmtNum, todayIso } from '../../lib/format'
import { feld, zahl } from '../../lib/weideEinrichten'
import { BRIX_PROBEN, brixAusFeldern, brixFelder, brixJahr, brixSpeichern, kontrollenCsv, milchkontrollenAnzeige, stockJahr, stockRechnen, type BrixZeile } from '../../lib/weideKontrollen'
import { DEFAULTS } from '../../db/seed'
import { lagerorteListe } from '../../lib/lager'
import type { Milchkontrolle, StockEntnahme } from '../../types'
import WeideGrafik, { SERIE } from './WeideGrafik'

const kurz = (iso: string) => `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}.`

function csvLaden(jahr: number, was: 'brix' | 'stock' | 'herde', name: string) {
  const blob = new Blob(['﻿' + kontrollenCsv(db(), jahr, was)], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${name}-${jahr}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function Kopf({ titel, children }: { titel: string; children: React.ReactNode }) {
  return (
    <div className="mb-1 flex flex-wrap items-center gap-2">
      <h2 className="font-semibold text-gray-800">{titel}</h2>
      <div className="ml-auto flex flex-wrap gap-2 print:hidden">{children}</div>
    </div>
  )
}

function Zahl({ label, wert, setWert, breit }: { label: string; wert: string; setWert: (v: string) => void; breit?: boolean }) {
  return (
    <label className="block text-xs text-gray-600">
      {label}
      <input className={`inp mt-1 block ${breit ? 'w-full' : 'w-24'}`} inputMode="decimal" aria-label={label} value={wert} onChange={(e) => setWert(e.target.value)} />
    </label>
  )
}

export default function WeideKontrollen({ jahr }: { jahr: number }) {
  return (
    <>
      <BrixKarte jahr={jahr} />
      <StockKarte jahr={jahr} />
      <HerdenstrukturKarte jahr={jahr} />
    </>
  )
}

// ---------- Brix ----------

function BrixKarte({ jahr }: { jahr: number }) {
  const { data: l } = useQuery((s) => brixJahr(s, jahr), [jahr])
  const [maske, setMaske] = useState<{ datum: string; z: BrixZeile | null } | null>(null)
  const neu = () => {
    const heute = todayIso()
    setMaske({ datum: heute.startsWith(`${jahr}-`) ? heute : `${jahr}-05-01`, z: null })
  }
  return (
    <section className="card overflow-x-auto p-3 text-sm" aria-label="Brix im Gras" data-testid="brix" tabIndex={0}>
      <Kopf titel={`Brix im Gras ${jahr}`}>
        <button type="button" className="btn" onClick={neu} data-testid="brix-neu">
          ＋ Brix
        </button>
        {l.length > 0 && (
          <button type="button" className="btn" onClick={() => csvLaden(jahr, 'brix', 'weide-brix')} data-testid="csv-brix">
            CSV Brix
          </button>
        )}
      </Kopf>
      {!l.length ? (
        <p className="text-xs text-gray-500">Zuckergehalt im Gras (°Brix), je Tag bis {BRIX_PROBEN} Proben morgens und abends.</p>
      ) : (
        <>
          <WeideGrafik
            testid="g-brix"
            titel="Brix"
            einheit="°Brix, Mittel der Proben"
            x={l.map((z) => kurz(z.datum))}
            reihen={[
              { name: 'morgens', farbe: SERIE[0], werte: l.map((z) => z.morgen) },
              { name: 'abends', farbe: SERIE[1], werte: l.map((z) => z.abend) },
            ]}
          />
          <table className="mt-2 w-full min-w-[30rem] text-xs">
            <thead>
              <tr className="border-b text-left text-gray-600">
                <th className="py-1 pr-2 font-medium">Tag</th>
                <th className="py-1 pr-2 font-medium">morgens</th>
                <th className="py-1 pr-2 font-medium">abends</th>
                <th className="py-1 pr-2 text-right font-medium">Tagesmittel</th>
                <th className="py-1 pr-2 text-right font-medium">Regen</th>
                <th className="py-1 print:hidden">
                  <span className="sr-only">Aktion</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {l.map((z) => (
                <tr key={z.datum} className="border-b last:border-b-0" data-brix={z.datum}>
                  <td className="py-1 pr-2">{fmtDate(z.datum)}</td>
                  <td className="py-1 pr-2">{z.morgen != null ? `${fmtNum(z.morgen)} (${z.proben.morgen.map((x) => fmtNum(x)).join(' / ')})` : '–'}</td>
                  <td className="py-1 pr-2">{z.abend != null ? `${fmtNum(z.abend)} (${z.proben.abend.map((x) => fmtNum(x)).join(' / ')})` : '–'}</td>
                  <td className="py-1 pr-2 text-right font-medium">{fmtNum(z.tag)}</td>
                  <td className="py-1 pr-2 text-right">{z.niederschlag_mm != null ? `${fmtNum(z.niederschlag_mm)} mm` : ''}</td>
                  <td className="py-1 text-right print:hidden">
                    <button type="button" className="inline-flex min-h-6 items-center text-brand-800 underline" onClick={() => setMaske({ datum: z.datum, z })} aria-label={`Brix ${fmtDate(z.datum)} bearbeiten`}>
                      bearbeiten
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {maske && <BrixMaske start={maske} onClose={() => setMaske(null)} />}
    </section>
  )
}

function BrixMaske({ start, onClose }: { start: { datum: string; z: BrixZeile | null }; onClose: () => void }) {
  const felder = brixFelder(start.z?.proben)
  const [datum, setDatum] = useState(start.datum)
  const [m, setM] = useState(felder.morgen)
  const [a, setA] = useState(felder.abend)
  const speichern = () => {
    if (start.z && start.z.datum !== datum) brixSpeichern(db(), start.z.datum, null)
    brixSpeichern(db(), datum, brixAusFeldern(m, a))
    onClose()
  }
  const reihe = (titel: string, l: string[], set: (l: string[]) => void) => (
    <div className="flex flex-wrap items-end gap-2">
      <span className="w-16 pb-2 text-xs text-gray-600">{titel}</span>
      {l.map((v, i) => (
        <Zahl key={i} label={`Brix ${titel} ${i + 1}`} wert={v} setWert={(x) => set(l.map((y, j) => (j === i ? x : y)))} />
      ))}
    </div>
  )
  return (
    <Modal title="Brix im Gras" onClose={onClose} onSubmit={datum ? speichern : undefined}>
      <div className="space-y-2 text-sm" data-testid="brix-maske">
        <label className="block text-xs text-gray-600">
          Tag
          <input type="date" className="inp mt-1 block" aria-label="Tag der Brix-Messung" value={datum} onChange={(e) => setDatum(e.target.value)} />
        </label>
        {reihe('morgens', m, setM)}
        {reihe('abends', a, setA)}
        <p className="text-xs text-gray-500">°Brix je Probe (0–40); leere Felder zählen nicht. Alles leer und speichern löscht die Messung.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" disabled={!datum} onClick={speichern} data-testid="brix-speichern">
            Speichern
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ---------- Entnahme aus dem Lager ----------

function StockKarte({ jahr }: { jahr: number }) {
  const { data } = useQuery((s) => ({ l: stockJahr(s, jahr), futter: s.rows('futtermittel').filter((f) => f.aktiv && f.gruppe !== 'kraft') }), [jahr])
  const [maske, setMaske] = useState<StockEntnahme | null>(null)
  const neu = () => {
    const heute = todayIso()
    setMaske({ ...(DEFAULTS.stock_entnahmen as unknown as StockEntnahme), id: crypto.randomUUID(), bis: heute.startsWith(`${jahr}-`) ? heute : `${jahr}-04-30` })
  }
  const { l } = data
  const mit = l.filter((z) => z.r.kg_ts_kuh_tag != null)
  return (
    <section className="card overflow-x-auto p-3 text-sm" aria-label="Entnahme aus dem Lager" data-testid="stock" tabIndex={0}>
      <Kopf titel={`Entnahme aus dem Lager ${jahr}`}>
        <button type="button" className="btn" onClick={neu} data-testid="stock-neu">
          ＋ Entnahme
        </button>
        {l.length > 0 && (
          <button type="button" className="btn" onClick={() => csvLaden(jahr, 'stock', 'weide-lager')} data-testid="csv-stock">
            CSV Lager
          </button>
        )}
      </Kopf>
      {!l.length ? (
        <p className="text-xs text-gray-500">
          Statt der Ration: was in einer Woche aus dem Lager kam (kg). Ergibt kg TS je Kuh und Tag und vergleicht mit der Stallration.
        </p>
      ) : (
        <>
          {mit.length > 0 && (
            <WeideGrafik
              testid="g-stock"
              titel="Entnahme und Ration"
              einheit="kg TS je Kuh und Tag"
              x={mit.map((z) => kurz(z.e.bis))}
              balken
              reihen={[
                { name: 'aus dem Lager', farbe: SERIE[0], werte: mit.map((z) => z.r.kg_ts_kuh_tag) },
                { name: 'laut Ration', farbe: SERIE[1], werte: mit.map((z) => z.r.ration_kg_ts) },
              ]}
            />
          )}
          <table className="mt-2 w-full min-w-[36rem] text-xs">
            <thead>
              <tr className="border-b text-left text-gray-600">
                <th className="py-1 pr-2 font-medium">Zeitraum</th>
                <th className="py-1 pr-2 font-medium">Futter</th>
                <th className="py-1 pr-2 text-right font-medium">kg</th>
                <th className="py-1 pr-2 text-right font-medium">Kühe</th>
                <th className="py-1 pr-2 text-right font-medium">kg TS/Kuh/Tag</th>
                <th className="py-1 pr-2 text-right font-medium">Ration</th>
                <th className="py-1 pr-2 font-medium">Hinweis</th>
                <th className="py-1 print:hidden">
                  <span className="sr-only">Aktion</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {l.map(({ e, name, lager, r }) => (
                <tr key={e.id} className="border-b align-top last:border-b-0" data-stock={e.bis}>
                  <td className="py-1 pr-2">
                    {kurz(r.von)}–{kurz(e.bis)}
                  </td>
                  <td className="py-1 pr-2">
                    {name}
                    {lager && <span className="block text-gray-600" data-testid="stock-lager">aus {lager}</span>}
                  </td>
                  <td className="py-1 pr-2 text-right">
                    {e.kg != null ? fmtNum(e.kg, 0) : '–'} {e.bezug === 'ts' ? 'TS' : 'FS'}
                  </td>
                  <td className="py-1 pr-2 text-right" title={r.kuehe_quelle === 'woche' ? 'aus der Weidewoche' : r.kuehe_quelle === 'herde' ? 'aus der Herde' : undefined}>
                    {r.kuehe ?? '–'}
                    {r.kuehe_quelle && r.kuehe_quelle !== 'eingetragen' ? '*' : ''}
                  </td>
                  <td className="py-1 pr-2 text-right font-medium">{r.kg_ts_kuh_tag != null ? fmtNum(r.kg_ts_kuh_tag, 2) : r.fehlt === 'ts' ? 'TS fehlt' : '–'}</td>
                  <td className="py-1 pr-2 text-right" title={r.ration_text}>
                    {r.ration_kg_ts != null ? fmtNum(r.ration_kg_ts, 2) : '–'}
                  </td>
                  <td className={`py-1 pr-2 ${r.hinweis && r.abweichung_pct != null ? 'text-amber-900' : 'text-gray-600'}`}>
                    {r.hinweis ? `${r.abweichung_pct != null ? '⚠️ ' : ''}${r.hinweis}` : ''}
                  </td>
                  <td className="py-1 text-right print:hidden">
                    <button type="button" className="inline-flex min-h-6 items-center text-brand-800 underline" onClick={() => setMaske(e)} aria-label={`Entnahme bis ${fmtDate(e.bis)} bearbeiten`}>
                      bearbeiten
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-gray-500">* Kühe aus der Weidewoche oder der Herde. Ration: dasselbe Futtermittel, sonst alles Grundfutter der Stallration.</p>
        </>
      )}
      {maske && <StockMaske start={maske} futter={data.futter} onClose={() => setMaske(null)} />}
    </section>
  )
}

function StockMaske({ start, futter, onClose }: { start: StockEntnahme; futter: { id: string; name: string; ts_pct: number | null }[]; onClose: () => void }) {
  const { data: lagerorte } = useQuery((s) => lagerorteListe(s), [])
  const [e, setE] = useState({ ...start, kg_t: feld(start.kg), ts_t: feld(start.ts_pct), kuehe_t: feld(start.kuehe), tage_t: String(start.tage) })
  const zeile = (): StockEntnahme => ({ ...start, bis: e.bis, tage: Math.max(1, Math.round(zahl(e.tage_t) ?? 7)), futtermittel_id: e.futtermittel_id, kg: zahl(e.kg_t), bezug: e.bezug, ts_pct: zahl(e.ts_t), kuehe: zahl(e.kuehe_t), lagerort_id: e.lagerort_id ?? null })
  const r = stockRechnen(db(), zeile())
  const ok = !!e.bis && zahl(e.kg_t) != null
  const speichern = () => {
    const z = zeile()
    db().put('stock_entnahmen', { id: z.id, bis: z.bis, tage: z.tage, futtermittel_id: z.futtermittel_id, kg: z.kg, bezug: z.bezug, ts_pct: z.ts_pct, kuehe: z.kuehe, lagerort_id: z.lagerort_id ?? null })
    onClose()
  }
  const da = !!db().get('stock_entnahmen', start.id)
  return (
    <Modal title="Entnahme aus dem Lager" onClose={onClose} onSubmit={ok ? speichern : undefined}>
      <div className="space-y-2 text-sm" data-testid="stock-maske">
        <div className="flex flex-wrap gap-2">
          <label className="block text-xs text-gray-600">
            bis (letzter Tag)
            <input type="date" className="inp mt-1 block" aria-label="Entnahme bis" value={e.bis} onChange={(x) => setE({ ...e, bis: x.target.value })} />
          </label>
          <Zahl label="Tage" wert={e.tage_t} setWert={(v) => setE({ ...e, tage_t: v })} />
        </div>
        <label className="block text-xs text-gray-600">
          Futter
          <select className="inp mt-1 block w-full" aria-label="Futter aus dem Lager" value={e.futtermittel_id ?? ''} onChange={(x) => setE({ ...e, futtermittel_id: x.target.value || null })}>
            <option value="">Grundfutter (allgemein)</option>
            {futter.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
                {f.ts_pct != null ? ` (${fmtNum(f.ts_pct)} % TS)` : ''}
              </option>
            ))}
          </select>
        </label>
        {lagerorte.length > 0 && (
          <label className="block text-xs text-gray-600">
            aus Lager (freiwillig)
            <select className="inp mt-1 block min-h-11 w-full text-sm" aria-label="aus Lager" value={e.lagerort_id ?? ''} onChange={(x) => setE({ ...e, lagerort_id: x.target.value || null })}>
              <option value="">keinem Lagerort zugeordnet</option>
              {lagerorte
                .filter((o) => o.aktiv || o.id === e.lagerort_id)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          <Zahl label="kg entnommen" wert={e.kg_t} setWert={(v) => setE({ ...e, kg_t: v })} />
          <label className="block text-xs text-gray-600">
            gewogen als
            <select className="inp mt-1 block" aria-label="kg als" value={e.bezug} onChange={(x) => setE({ ...e, bezug: x.target.value as 'fs' | 'ts' })}>
              <option value="fs">Frischsubstanz</option>
              <option value="ts">Trockensubstanz</option>
            </select>
          </label>
          {e.bezug === 'fs' && <Zahl label="TS %" wert={e.ts_t} setWert={(v) => setE({ ...e, ts_t: v })} />}
          <Zahl label="Kühe" wert={e.kuehe_t} setWert={(v) => setE({ ...e, kuehe_t: v })} />
        </div>
        <p className="text-xs text-gray-600" data-testid="stock-ergebnis" role="status">
          {r.kg_ts_kuh_tag != null
            ? `${fmtNum(r.kg_ts_kuh_tag, 2)} kg TS je Kuh und Tag (${r.kuehe} Kühe${r.kuehe_quelle === 'woche' ? ' aus der Weidewoche' : r.kuehe_quelle === 'herde' ? ' aus der Herde' : ''}, ${zeile().tage} Tage)${r.ration_kg_ts != null ? `; ${r.ration_text}: ${fmtNum(r.ration_kg_ts, 2)} kg` : ''}`
            : r.fehlt === 'ts'
              ? 'TS-Gehalt fehlt (beim Futtermittel oder hier eintragen).'
              : r.fehlt === 'kuehe'
                ? 'Anzahl Kühe fehlt.'
                : 'kg eintragen.'}
          {r.hinweis && r.abweichung_pct != null && <span className="block text-amber-900">⚠️ {r.hinweis}</span>}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" disabled={!ok} onClick={speichern} data-testid="stock-speichern">
            Speichern
          </button>
          {da && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                db().softDelete('stock_entnahmen', start.id)
                onClose()
              }}
            >
              Löschen
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ---------- Herdenstruktur ----------

const MK_FELDER: [keyof Milchkontrolle, string][] = [
  ['kuehe', 'Kühe gemolken'],
  ['laktationstage', 'Ø Laktationstage'],
  ['milch_kg_kuh', 'kg Milch je Kuh'],
  ['kuehe_unter60', 'unter 60 Tage'],
  ['kuehe_60_200', '60–200 Tage'],
  ['kuehe_ueber200', 'über 200 Tage'],
  ['erstlaktierende', 'Erstlaktierende'],
  ['mehrlaktierende', 'Mehrlaktierende'],
]

function HerdenstrukturKarte({ jahr }: { jahr: number }) {
  const { data } = useQuery((s) => milchkontrollenAnzeige(s, jahr), [jahr])
  const [maske, setMaske] = useState<Milchkontrolle | null>(null)
  const neu = () => {
    const heute = todayIso()
    setMaske({ ...(DEFAULTS.milchkontrollen as unknown as Milchkontrolle), id: crypto.randomUUID(), datum: heute.startsWith(`${jahr}-`) ? heute : `${jahr}-05-01` })
  }
  const { zeilen, r2 } = data
  const pct = (v: number | null) => (v == null ? '–' : `${fmtNum(v, 0)} %`)
  return (
    <section className="card overflow-x-auto p-3 text-sm" aria-label="Herdenstruktur" data-testid="herdenstruktur" tabIndex={0}>
      <Kopf titel={`Herdenstruktur an der Milchkontrolle ${jahr}`}>
        <button type="button" className="btn" onClick={neu} data-testid="mk-neu">
          ＋ Milchkontrolle
        </button>
        {zeilen.length > 0 && (
          <button type="button" className="btn" onClick={() => csvLaden(data.jahr, 'herde', 'weide-herdenstruktur')} data-testid="csv-herde">
            CSV Herde
          </button>
        )}
      </Kopf>
      {!zeilen.length ? (
        <p className="text-xs text-gray-500">Je Milchkontrolle: Ø Laktationstage, Milch je Kuh, Kühe nach Laktationsstadium, Erst- und Mehrlaktierende.</p>
      ) : (
        <>
          {data.jahr !== jahr && (
            <p className="mb-1 text-xs text-gray-600" data-testid="herde-frueher">
              Für {jahr} keine Kontrollen eingetragen; gezeigt sind die letzten aus {data.jahr}.
            </p>
          )}
          <WeideGrafik
            testid="g-herde"
            titel="Milch je Kuh an der Milchkontrolle"
            einheit="kg je Kuh und Tag"
            x={zeilen.map((z) => kurz(z.m.datum))}
            reihen={[{ name: 'Milch je Kuh', farbe: SERIE[0], werte: zeilen.map((z) => z.m.milch_kg_kuh) }]}
          />
          <p className="mt-1 text-xs text-gray-600" data-testid="herde-r2">
            {r2 != null ? `Bestimmtheitsmass R² Laktationstage ↔ Milch je Kuh: ${fmtNum(r2, 2)} (${zeilen.filter((z) => z.m.laktationstage != null && z.m.milch_kg_kuh != null).length} Kontrollen).` : 'R² ab drei Kontrollen mit Laktationstagen und Milch.'}
          </p>
          <table className="mt-2 w-full min-w-[36rem] text-xs">
            <thead>
              <tr className="border-b text-left text-gray-600">
                <th className="py-1 pr-2 font-medium">Kontrolle</th>
                <th className="py-1 pr-2 text-right font-medium">Kühe</th>
                <th className="py-1 pr-2 text-right font-medium">Ø Lakt.-Tage</th>
                <th className="py-1 pr-2 text-right font-medium">kg Milch/Kuh</th>
                <th className="py-1 pr-2 text-right font-medium">&lt;60 T.</th>
                <th className="py-1 pr-2 text-right font-medium">60–200 T.</th>
                <th className="py-1 pr-2 text-right font-medium">&gt;200 T.</th>
                <th className="py-1 pr-2 text-right font-medium">Erstlakt.</th>
                <th className="py-1 print:hidden">
                  <span className="sr-only">Aktion</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {zeilen.map(({ m, h }) => (
                <tr key={m.id} className="border-b align-top last:border-b-0" data-mk={m.datum}>
                  <td className="py-1 pr-2">
                    {fmtDate(m.datum)}
                    {h.hinweis && <span className="block text-amber-900">⚠️ {h.hinweis}</span>}
                  </td>
                  <td className="py-1 pr-2 text-right">{m.kuehe ?? '–'}</td>
                  <td className="py-1 pr-2 text-right">{m.laktationstage != null ? fmtNum(m.laktationstage, 0) : '–'}</td>
                  <td className="py-1 pr-2 text-right font-medium">{m.milch_kg_kuh != null ? fmtNum(m.milch_kg_kuh) : '–'}</td>
                  <td className="py-1 pr-2 text-right">{pct(h.pct_unter60)}</td>
                  <td className="py-1 pr-2 text-right">{pct(h.pct_60_200)}</td>
                  <td className="py-1 pr-2 text-right">{pct(h.pct_ueber200)}</td>
                  <td className="py-1 pr-2 text-right">{pct(h.pct_erst)}</td>
                  <td className="py-1 text-right print:hidden">
                    <button type="button" className="inline-flex min-h-6 items-center text-brand-800 underline" onClick={() => setMaske(m)} aria-label={`Milchkontrolle ${fmtDate(m.datum)} bearbeiten`}>
                      bearbeiten
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {maske && <MilchkontrolleMaske start={maske} onClose={() => setMaske(null)} />}
    </section>
  )
}

function MilchkontrolleMaske({ start, onClose }: { start: Milchkontrolle; onClose: () => void }) {
  const [datum, setDatum] = useState(start.datum)
  const [w, setW] = useState<Record<string, string>>(Object.fromEntries(MK_FELDER.map(([k]) => [k, feld(start[k] as number | null)])))
  const da = !!db().get('milchkontrollen', start.id)
  const speichern = () => {
    db().put('milchkontrollen', { id: start.id, datum, ...Object.fromEntries(MK_FELDER.map(([k]) => [k, zahl(w[k])])) })
    onClose()
  }
  return (
    <Modal title="Milchkontrolle" onClose={onClose} onSubmit={datum ? speichern : undefined}>
      <div className="space-y-2 text-sm" data-testid="mk-maske">
        <label className="block text-xs text-gray-600">
          Tag der Kontrolle
          <input type="date" className="inp mt-1 block" aria-label="Tag der Milchkontrolle" value={datum} onChange={(e) => setDatum(e.target.value)} />
        </label>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {MK_FELDER.map(([k, label]) => (
            <Zahl key={k} label={label} breit wert={w[k]} setWert={(v) => setW({ ...w, [k]: v })} />
          ))}
        </div>
        <p className="text-xs text-gray-500">Aus dem Bericht der Milchkontrolle; leere Felder bleiben leer.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" disabled={!datum} onClick={speichern} data-testid="mk-speichern">
            Speichern
          </button>
          {da && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                db().softDelete('milchkontrollen', start.id)
                onClose()
              }}
            >
              Löschen
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </div>
    </Modal>
  )
}

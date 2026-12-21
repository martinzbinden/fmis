// Jahresvergleich (seit 0.60): Kennzahlen der Weidesaisons über mehrere Jahre, aus den Journal-Daten gerechnet
// (lib/jahresvergleich.ts). Kacheln der gewählten Saison mit Vergleich zum Mittel der Vorjahre, kleine Diagramme je Kennzahl,
// Wochenkurven, Tabelle mit CSV. Beim Demobetrieb Oberaargau zusätzlich die Werte aus den Aufzeichnungen des Betriebs.
import { useEffect, useMemo, useState } from 'react'
import { Link } from '../fmis/router'
import { db } from '../db/db'
import { useQuery } from '../hooks/useQuery'
import { fmtNum, todayIso } from '../lib/format'
import { JahresBalken, WochenKurve } from '../components/weide/JahresGrafiken'
import {
  alleJahre,
  einzelsaisonHinweis,
  jahresvergleichCsv,
  KENNZAHLEN,
  KURVEN,
  vergleich,
  wochenKurven,
  type JahresWerte,
  type KennzahlDef,
  type KurveKey,
} from '../lib/jahresvergleich'
import { EXCEL_VERGLEICH, mitZusatz, zusatzGespeichert, zusatzLaden, ZUSATZ_QUELLE, type Zusatz } from '../lib/demoZusatz'

const zahl = (v: number | null | undefined, stellen: number) => (v == null ? '–' : fmtNum(v, stellen))

function Kachel({ d, jahre, jahr }: { d: KennzahlDef; jahre: JahresWerte[]; jahr: number }) {
  const j = jahre.find((x) => x.jahr === jahr)
  const v = vergleich(jahre, jahr, d.key)
  const ergaenzt = !!j?.ergaenzt[d.key]
  const ausExcel = d.key === 'niederschlag' && j?.niederschlag_quelle === 'zusatz'
  const vorz = (x: number) => (x > 0 ? '+' : x < 0 ? '−' : '') + zahl(Math.abs(x), d.stellen)
  return (
    <div className="card flex flex-col gap-0.5 p-3" data-testid="jv-kachel" data-kennzahl={d.key}>
      <div className="text-xs text-gray-600">{d.label}</div>
      <div className="text-xl font-semibold leading-tight text-gray-900">
        {zahl(v.wert, d.stellen)}
        {v.wert != null && <span className="ml-1 text-xs font-normal text-gray-600">{d.einheit}</span>}
      </div>
      <div className="text-xs text-gray-700" data-vergleich={v.art}>
        {v.art === 'ok' && v.richtung && (
          <>
            <span className="font-semibold">
              {v.richtung === 'hoch' ? '▲ ' : v.richtung === 'tief' ? '▼ ' : '≈ '}
              {v.richtung === 'gleich' ? 'wie' : vorz(v.diff as number)}
            </span>{' '}
            {v.richtung === 'gleich' ? '' : 'gegenüber '}
            {v.richtung === 'gleich' ? 'das ' : ''}Mittel {v.von === v.bis ? v.von : `${v.von}–${v.bis}`} ({zahl(v.mittel, d.stellen)})
          </>
        )}
        {v.art === 'laufend_summe' && 'Saison läuft: Summe erst am Ende vergleichbar'}
        {v.art === 'keine_vorjahre' && 'kein Vorjahr zum Vergleichen'}
        {v.art === 'ohne_wert' && 'keine Angabe in dieser Saison'}
      </div>
      {(ergaenzt || ausExcel) && (
        <div className="text-xs text-amber-900">
          <span className="rounded bg-amber-100 px-1" title={ausExcel ? 'Wert aus dem Excel des Betriebs' : 'enthält ergänzte (erfundene) Angaben'}>
            {ausExcel ? 'aus Excel des Betriebs' : 'ergänzt, erfunden'}
          </span>
        </div>
      )}
    </div>
  )
}

export default function JahresvergleichPage() {
  const heute = todayIso()
  const { data: jahreJournal } = useQuery((s) => alleJahre(s, heute), [heute])
  const { data: zusatz } = useQuery((s) => zusatzGespeichert(s), [])
  useEffect(() => {
    void zusatzLaden(db())
  }, [])
  const jahre = useMemo(() => mitZusatz(jahreJournal, zusatz), [jahreJournal, zusatz])
  const neuestes = jahre.length ? jahre[jahre.length - 1].jahr : null
  const [wahl, setWahl] = useState<number | null>(null)
  const jahr = wahl != null && jahre.some((j) => j.jahr === wahl) ? wahl : neuestes
  const [kurve, setKurve] = useState<KurveKey>('weideanteil')
  const kd = KURVEN.find((k) => k.key === kurve)!
  const { data: kurven } = useQuery((s) => wochenKurven(s, jahre.map((j) => j.jahr), kurve), [jahre.map((j) => j.jahr).join(','), kurve, jahreJournal])
  const hinweis = einzelsaisonHinweis(jahre)

  function csv() {
    const blob = new Blob(['﻿' + jahresvergleichCsv(jahre)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'jahresvergleich.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  if (jahr == null) {
    return (
      <div className="mx-auto max-w-2xl space-y-3 p-3" data-testid="jahresvergleich-seite">
        <h1 className="text-xl font-bold text-gray-800">Jahresvergleich</h1>
        <p className="card p-3 text-sm text-gray-700" data-testid="jv-hinweis">
          {hinweis}
        </p>
        <Link to="/weideleistung" className="btn inline-flex">
          Zur Weideleistung
        </Link>
      </div>
    )
  }

  const achse = jahre.map((j) => j.jahr)
  const gewaehlt = jahre.find((j) => j.jahr === jahr)!
  const andere = (kurven ?? []).filter((k) => k.jahr !== jahr)
  const eigene = (kurven ?? []).find((k) => k.jahr === jahr)

  return (
    <div className="mx-auto max-w-5xl space-y-3 p-3" data-testid="jahresvergleich-seite">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-gray-800">Jahresvergleich</h1>
        <label className="ml-auto flex items-center gap-2 text-sm text-gray-700 print:hidden">
          Saison
          <select className="inp" aria-label="Saison des Vergleichs" data-testid="jv-saison" value={jahr} onChange={(e) => setWahl(Number(e.target.value))}>
            {[...jahre].reverse().map((j) => (
              <option key={j.jahr} value={j.jahr}>
                {j.jahr}
                {j.laufend ? ' (läuft)' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-xs text-gray-600">
        {jahre.length} {jahre.length === 1 ? 'Saison' : 'Saisons'} ({achse[0]}–{achse[achse.length - 1]}), gerechnet aus den abgeschlossenen Weidewochen des Journals.{' '}
        <Link to="/weideleistung" className="underline">
          Weideleistung
        </Link>
      </p>
      {hinweis && (
        <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900" role="status" data-testid="jv-hinweis">
          {hinweis}
        </p>
      )}
      {gewaehlt.laufend && (
        <p className="rounded-lg bg-gray-100 p-2 text-xs text-gray-700" data-testid="jv-laufend">
          Die Saison {jahr} läuft noch. Summen (Weidetage, Milch aus Weide, Niederschlag …) gelten bis heute und werden nicht mit ganzen Vorjahren verglichen; Mittelwerte schon.
        </p>
      )}

      <section aria-label={`Kennzahlen ${jahr}`} data-testid="jv-kacheln">
        <h2 className="mb-1 text-sm font-semibold text-gray-800">
          Saison {jahr}
          {gewaehlt.laufend ? ' (läuft)' : ''} im Vergleich mit dem Mittel der Vorjahre
        </h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {KENNZAHLEN.map((d) => (
            <Kachel key={d.key} d={d} jahre={jahre} jahr={jahr} />
          ))}
        </div>
        <p className="mt-1 text-xs text-gray-600">▲ höher, ▼ tiefer als das Mittel der früheren abgeschlossenen Saisons, ≈ gleich (nach Rundung). Eine Wertung ist das nicht: ob mehr besser ist, hängt vom Betrieb ab.</p>
      </section>

      <section aria-label="Verlauf über die Jahre" data-testid="jv-diagramme">
        <h2 className="mb-1 text-sm font-semibold text-gray-800">Verlauf über die Jahre</h2>
        <p className="mb-1 text-xs text-gray-600">
          Dunkelblau: Saison {jahr} (fette Jahreszahl). Gestrichelter Rand mit «läuft»: laufende Saison. Schraffiert: enthält ergänzte (erfundene) Angaben. Tippen auf einen Balken wählt die Saison.
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {KENNZAHLEN.map((d) => {
            const v = vergleich(jahre, jahr, d.key)
            return (
              <JahresBalken
                key={d.key}
                testid={`jv-diagramm-${d.key}`}
                titel={d.label}
                einheit={d.einheit}
                stellen={d.stellen}
                achse={achse}
                gewaehlt={jahr}
                onWahl={setWahl}
                mittel={v.art === 'ok' && v.mittel != null ? { wert: v.mittel, von: v.von as number, bis: v.bis as number } : null}
                jahre={jahre.map((j) => ({ jahr: j.jahr, wert: j.werte[d.key], laufend: j.laufend, ergaenzt: !!j.ergaenzt[d.key] }))}
              />
            )
          })}
        </div>
      </section>

      <section aria-label="Wochenkurven" className="space-y-1" data-testid="jv-kurven">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-gray-800">Verlauf in der Saison {jahr}</h2>
          <label className="ml-auto flex items-center gap-2 text-sm text-gray-700">
            Kennzahl
            <select className="inp" aria-label="Kennzahl der Wochenkurve" value={kurve} onChange={(e) => setKurve(e.target.value as KurveKey)}>
              {KURVEN.map((k) => (
                <option key={k.key} value={k.key}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {eigene ? (
          <WochenKurve
            testid="jv-wochenkurve"
            titel={kd.label}
            einheit={kd.einheit}
            stellen={kd.stellen}
            gewaehlt={{ jahr, werte: eigene.werte, laufend: gewaehlt.laufend }}
            andere={andere.map((a) => ({ jahr: a.jahr, werte: a.werte }))}
          />
        ) : (
          <p className="card p-3 text-xs text-gray-600">Keine Wochen in dieser Saison.</p>
        )}
        {andere.length === 0 && <p className="text-xs text-gray-600">Mit der zweiten Saison erscheinen hier die anderen Jahre als graues Band.</p>}
      </section>

      <ZusatzAbschnitt zusatz={zusatz} jahre={jahre} jahr={jahr} />

      <section className="card space-y-2 p-3" aria-label="Tabelle" data-testid="jv-tabelle-karte">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-gray-800">Alle Werte</h2>
          <button type="button" className="btn ml-auto print:hidden" onClick={csv} data-testid="jv-csv">
            CSV herunterladen
          </button>
        </div>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tabelle aller Werte, seitlich wischen">
          <table className="w-full min-w-[56rem] text-xs" data-testid="jv-tabelle">
            <thead>
              <tr className="border-b text-left text-gray-600">
                <th className="sticky left-0 bg-white py-1 pr-2 font-medium">Saison</th>
                {KENNZAHLEN.map((d) => (
                  <th key={d.key} className="py-1 pr-2 text-right align-bottom font-medium">
                    {d.label}
                    <div className="font-normal text-gray-500">{d.einheit}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...jahre].reverse().map((j) => (
                <tr key={j.jahr} className={`border-b last:border-b-0 ${j.jahr === jahr ? 'bg-blue-50' : ''}`} data-jahr={j.jahr}>
                  <th className={`sticky left-0 py-1 pr-2 text-left font-medium ${j.jahr === jahr ? 'bg-blue-50' : 'bg-white'}`}>
                    {j.jahr}
                    {j.laufend && <span className="ml-1 font-normal text-gray-600">läuft</span>}
                  </th>
                  {KENNZAHLEN.map((d) => (
                    <td key={d.key} className="py-1 pr-2 text-right">
                      {zahl(j.werte[d.key], d.stellen)}
                      {j.ergaenzt[d.key] && j.werte[d.key] != null && <span title="enthält ergänzte (erfundene) Angaben"> *</span>}
                      {d.key === 'niederschlag' && j.niederschlag_quelle === 'zusatz' && <span title="aus dem Excel des Betriebs"> †</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-gray-600">
          Saisons: abgeschlossene Weidewochen. Ein Strich heisst: im Journal nicht erfasst.
          {jahre.some((j) => Object.values(j.ergaenzt).some(Boolean)) && ' * enthält ergänzte (erfundene) Angaben.'}
          {jahre.some((j) => j.niederschlag_quelle === 'zusatz') && ' † Niederschlag aus dem Excel des Betriebs.'}
        </p>
      </section>

      <details className="card p-3 text-sm" data-testid="jv-erklaerung">
        <summary className="cursor-pointer font-semibold text-gray-800">Was bedeuten die Zahlen?</summary>
        <dl className="mt-2 space-y-1.5 text-xs text-gray-700">
          {KENNZAHLEN.map((d) => (
            <div key={d.key}>
              <dt className="inline font-semibold text-gray-800">{d.label}: </dt>
              <dd className="inline">{d.erklaerung}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-gray-600">
          Quellen: Weideanteil, Milch aus Weide und Weideleistung rechnen mit der Anteilsmethode und den Kennwerten von Agroscope (Fütterungsempfehlungen Wiederkäuer, Tab. 7.1 und 7.9), ECM nach der Formel
          der Milchleistung; Einzelheiten und Annahmen unter «Wie gerechnet?» in der{' '}
          <Link to="/weideleistung" className="underline">
            Weideleistung
          </Link>
          . Niederschlag: eigene Erfassung, sonst MeteoSchweiz (1-km-Gitter) über graswachstum.ch. Das Mittel der Vorjahre zählt nur abgeschlossene Saisons.
        </p>
      </details>
    </div>
  )
}

/** Nur beim Demobetrieb Oberaargau: was die Aufzeichnungen des Betriebs zusätzlich kennen */
function ZusatzAbschnitt({ zusatz, jahre, jahr }: { zusatz: Zusatz | null; jahre: JahresWerte[]; jahr: number }) {
  if (!zusatz) return null
  const achse = jahre.map((j) => j.jahr)
  const zj = new Map(zusatz.jahre.map((z) => [z.jahr, z]))
  const laufend = new Map(jahre.map((j) => [j.jahr, j.laufend]))
  const grossJahre = achse.filter((a) => zj.has(a))
  const reihen = [
    { key: 'fett', titel: 'Milchfett', einheit: '%', stellen: 2, wert: (a: number) => zj.get(a)?.fett_pct ?? null },
    { key: 'eiweiss', titel: 'Milcheiweiss', einheit: '%', stellen: 2, wert: (a: number) => zj.get(a)?.eiweiss_pct ?? null },
    { key: 'zellzahl', titel: 'Zellzahl', einheit: '1000 je ml', stellen: 0, wert: (a: number) => zj.get(a)?.zellzahl ?? null },
    { key: 'harnstoff', titel: 'Harnstoff', einheit: 'mg/dl', stellen: 0, wert: (a: number) => zj.get(a)?.harnstoff ?? null },
  ]
  return (
    <section className="space-y-2" aria-label="Werte aus den Aufzeichnungen des Betriebs" data-testid="jv-zusatz">
      <div>
        <h2 className="text-sm font-semibold text-gray-800">Werte aus den Aufzeichnungen des Betriebs</h2>
        <p className="text-xs text-gray-600">
          Das Journal speichert diese Jahreswerte nicht; sie stammen aus dem Excel-Weidetagebuch des Demobetriebs. {ZUSATZ_QUELLE}.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {reihen.map((r) => (
          <JahresBalken
            key={r.key}
            testid={`jv-zusatz-${r.key}`}
            titel={r.titel}
            einheit={r.einheit}
            stellen={r.stellen}
            achse={grossJahre}
            gewaehlt={jahr}
            mittel={null}
            jahre={grossJahre.map((a) => ({ jahr: a, wert: r.wert(a), laufend: !!laufend.get(a), ergaenzt: false }))}
          />
        ))}
      </div>
      <div className="card space-y-1 p-3" data-testid="jv-excel-vergleich">
        <h3 className="text-sm font-semibold text-gray-800">Journal-Rechnung und Excel des Betriebs</h3>
        <p className="text-xs text-gray-600">
          Das Journal rechnet die Weidewochen mit der Anteilsmethode neu; das Excel hat eigene Formeln. Kleine Abweichungen sind normal.
        </p>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Vergleich Journal und Excel, seitlich wischen">
          <table className="w-full min-w-[46rem] text-xs">
            <thead>
              <tr className="border-b text-left text-gray-600">
                <th className="sticky left-0 bg-white py-1 pr-2 font-medium">Saison</th>
                {EXCEL_VERGLEICH.map((z) => (
                  <th key={z.label} colSpan={2} className="py-1 pr-2 text-right font-medium">
                    {z.label} ({z.einheit})
                  </th>
                ))}
              </tr>
              <tr className="border-b text-right text-gray-500">
                <th className="sticky left-0 bg-white" />
                {EXCEL_VERGLEICH.map((z) => (
                  <th key={z.label} colSpan={2} className="pr-2 font-normal">
                    <span className="inline-block w-16">Journal</span>
                    <span className="inline-block w-16">Excel</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...jahre].reverse().map((j) => {
                const x = zj.get(j.jahr)
                return (
                  <tr key={j.jahr} className="border-b last:border-b-0">
                    <th className="sticky left-0 bg-white py-1 pr-2 text-left font-medium">{j.jahr}</th>
                    {EXCEL_VERGLEICH.map((z) => (
                      <td key={z.label} colSpan={2} className="py-1 pr-2 text-right">
                        <span className="inline-block w-16">{zahl(z.journal(j), z.stellen)}</span>
                        <span className="inline-block w-16 text-gray-600">{x ? zahl(z.excel(x), z.stellen) : '–'}</span>
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-gray-600">Weideleistung: das Journal rechnet in kg ECM je ha, das Excel in kg Milch je ha; beide seit Weidebeginn aufsummiert.</p>
      </div>
    </section>
  )
}

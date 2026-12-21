// «Alte Jahre aus Excel übernehmen» (Etappe 6): Datei im Browser lesen, Vorschau je Jahr (alte Rechnung der Datei neben
// der neuen), Jahre wählen, übernehmen. Die Datei verlässt das Gerät nicht.
import { useState } from 'react'
import { db } from '../../db/db'
import { fmtDate, fmtNum } from '../../lib/format'
import { excelAuswerten, importAnwenden, importVorschau, type ImportErgebnis, type ImportJahr, type ImportVorschau } from '../../lib/weideImport'
import { xlsxLesen } from '../../lib/xlsx'

export default function WeideImportKarte() {
  const [offen, setOffen] = useState(false)
  const [jahre, setJahre] = useState<{ j: ImportJahr; v: ImportVorschau }[] | null>(null)
  const [wahl, setWahl] = useState<Set<number>>(new Set())
  const [fehler, setFehler] = useState<string | null>(null)
  const [fertig, setFertig] = useState<ImportErgebnis[] | null>(null)
  const [busy, setBusy] = useState(false)

  const lesen = async (f: File) => {
    setFehler(null)
    setFertig(null)
    setBusy(true)
    try {
      const j = excelAuswerten(await xlsxLesen(f))
      if (!j.length) throw new Error('In der Datei wurden keine Wochen gefunden (erwartet: Blatt mit Zeile «Datum» oder Jahresblätter mit «Anzahl melkende Kühe»).')
      const mitV = j.map((x) => ({ j: x, v: importVorschau(db(), x) }))
      setJahre(mitV)
      setWahl(new Set(mitV.filter((x) => x.v.schon_da < x.v.wochen).map((x) => x.j.jahr)))
    } catch (e) {
      setFehler(e instanceof Error ? e.message : String(e))
      setJahre(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card space-y-2 p-3 text-sm" aria-label="Alte Jahre aus Excel" data-testid="weide-import">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-gray-800">Alte Jahre aus Excel übernehmen</h2>
        {!offen && (
          <button type="button" className="btn ml-auto" onClick={() => setOffen(true)}>
            Datei wählen …
          </button>
        )}
      </div>
      {offen && (
        <>
          <p className="text-xs text-gray-600">
            Für Betriebe, die ihr Weidemonitoring bisher in einer Excel-Vorlage geführt haben (wöchentlich Tankmilch, Gehalte, Weidegrösse, Stallfütterung). Die
            Datei wird nur in diesem Browser gelesen. Übernommen werden die Eingaben; gerechnet wird neu mit den Kennwerten von Agroscope. Vorhandene Wochen
            bleiben unverändert.
          </p>
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="Excel-Datei wählen" disabled={busy} onChange={(e) => e.target.files?.[0] && void lesen(e.target.files[0])} className="block text-sm" />
          {fehler && (
            <p className="rounded bg-amber-50 p-2 text-xs text-amber-900" role="alert">
              {fehler}
            </p>
          )}
          {jahre && (
            <div className="overflow-x-auto" tabIndex={0}>
              <table className="w-full min-w-[32rem] text-xs" data-testid="import-vorschau">
                <thead>
                  <tr className="border-b text-left text-gray-600">
                    <th className="py-1 pr-2 font-medium">
                      <span className="sr-only">übernehmen</span>
                    </th>
                    <th className="py-1 pr-2 font-medium">Jahr</th>
                    <th className="py-1 pr-2 text-right font-medium">Wochen</th>
                    <th className="py-1 pr-2 font-medium">Zeitraum</th>
                    <th className="py-1 pr-2 text-right font-medium">Datei: kg/ha Kühe</th>
                    <th className="py-1 text-right font-medium">neu: kg ECM/ha</th>
                  </tr>
                </thead>
                <tbody>
                  {jahre.map(({ j, v }) => (
                    <tr key={j.jahr} className="border-b align-top last:border-b-0" data-jahr={j.jahr}>
                      <td className="py-1 pr-2">
                        <label className="inline-flex min-h-6 min-w-6 items-center justify-center">
                        <input
                          type="checkbox"
                          aria-label={`${j.jahr} übernehmen`}
                          checked={wahl.has(j.jahr)}
                          disabled={v.schon_da >= v.wochen}
                          onChange={(e) =>
                            setWahl((w) => {
                              const n = new Set(w)
                              if (e.target.checked) n.add(j.jahr)
                              else n.delete(j.jahr)
                              return n
                            })
                          }
                        />
                        </label>
                      </td>
                      <td className="py-1 pr-2 font-medium">
                        {j.jahr}
                        <span className="block font-normal text-gray-500">
                          Blatt «{j.blatt}»{j.aufbau === 'alt' ? ', älterer Aufbau' : ''}
                        </span>
                      </td>
                      <td className="py-1 pr-2 text-right">
                        {v.wochen}
                        {v.schon_da > 0 && <span className="block text-gray-500">{v.schon_da} schon da</span>}
                      </td>
                      <td className="py-1 pr-2">
                        {fmtDate(v.von)}–{fmtDate(v.bis)}
                      </td>
                      <td className="py-1 pr-2 text-right">{v.alt_kuehe != null ? fmtNum(v.alt_kuehe, 0) : '–'}</td>
                      <td className="py-1 text-right">{fmtNum(v.neu_kuehe, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-gray-600">
                <li>
                  «Datei» ist die Summe, die die Vorlage selbst rechnet (deutsche Kennwerte, ohne Weidezuschlag). «neu» rechnet die Anteilsmethode mit den Werten von Agroscope; die
                  Unterschiede sind gewollt.
                </li>
                {[...new Set(jahre.flatMap((x) => x.j.hinweise))].map((h) => (
                  <li key={h}>{h}</li>
                ))}
                <li>Übrige Tiere (Rinder, Trockensteher …) werden nicht übernommen; Futtermittel aus der Datei sind als «zu prüfen» markiert.</li>
              </ul>
            </div>
          )}
          {jahre && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-primary"
                disabled={!wahl.size}
                data-testid="import-uebernehmen"
                onClick={() => {
                  const r = jahre.filter((x) => wahl.has(x.j.jahr)).map((x) => importAnwenden(db(), x.j))
                  setFertig(r)
                  setJahre(null)
                }}
              >
                {wahl.size} {wahl.size === 1 ? 'Jahr' : 'Jahre'} übernehmen
              </button>
              <button type="button" className="btn" onClick={() => setJahre(null)}>
                Abbrechen
              </button>
            </div>
          )}
          {fertig && (
            <p className="rounded bg-emerald-50 p-2 text-xs text-emerald-900" role="status" data-testid="import-fertig">
              Übernommen:{' '}
              {fertig
                .map((r) => `${r.jahr}: ${r.uebernommen} Wochen${r.uebersprungen ? ` (${r.uebersprungen} schon da)` : ''}${r.rationenAusgelassen ? ', Ration nicht übernommen (eigene Rationen vorhanden)' : ''}`)
                .join(' · ')}
              . Die Jahre stehen oben in der Saisonauswahl.
            </p>
          )}
        </>
      )}
    </section>
  )
}

import { createPortal } from 'react-dom'
import { localTodayIso } from '@fmis/core/dates'
import type { YearCheck } from '../lib/rotationRules'
import type { RotationReport } from '../lib/rotationReport'

// Nur beim Drucken sichtbar (window.print()); die übrige Seite wird ausgeblendet.
// Muster: modules/dairy/frontend/src/pages/TreatmentJournal.tsx
const PRINT_CSS = `
#ff-print { display: none; }
@media print {
  @page { size: A4 landscape; margin: 10mm; }
  html, body { background: #fff !important; }
  body > *:not(#ff-print) { display: none !important; }
  #ff-print { display: block; font-family: Helvetica, Arial, sans-serif; font-size: 8pt; color: #000; }
  #ff-print section + section { break-before: page; }
  #ff-print h1 { font-size: 14pt; margin: 0 0 1mm; }
  #ff-print h2 { font-size: 10pt; margin: 4mm 0 1mm; }
  #ff-print .meta { margin-bottom: 3mm; color: #333; }
  #ff-print table { width: 100%; border-collapse: collapse; }
  #ff-print th { text-align: left; font-weight: bold; border-bottom: 0.4mm solid #000; padding: 0.8mm; vertical-align: bottom; }
  #ff-print td { border-bottom: 0.2mm solid #999; padding: 0.8mm; vertical-align: top; }
  #ff-print td.num { text-align: right; white-space: nowrap; }
  #ff-print th.sel, #ff-print td.sel { background: #eee; }
  #ff-print tr { break-inside: avoid; }
  #ff-print .bad { font-weight: bold; }
  #ff-print ul { margin: 0; padding-left: 4mm; }
}`

const ha = (x: number) => x.toLocaleString('de-CH', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const area = (a: number | null) => (a == null ? '' : a.toLocaleString('de-CH', { maximumFractionDigits: 2 }))

function OelnSummary({ year, check }: { year: number; check: YearCheck | undefined }) {
  if (!check) return <p>{year}: keine Ackerfläche erfasst.</p>
  return (
    <div>
      <p>
        {ha(check.openHa)} ha offene Ackerfläche · {ha(check.arableHa)} ha Ackerfläche · {check.cultures} {check.cultures === 1 ? 'Kultur' : 'Kulturen'}
        {check.applies ? (
          <>
            {' '}
            · <span className={check.v2Ok ? '' : 'bad'}>Variante 2 (Kulturen und Anteile): {check.v2Ok ? 'eingehalten' : 'prüfen'}</span> ·{' '}
            <span className={check.v1Ok ? '' : 'bad'}>Variante 1 (Anbaupausen): {check.v1Ok ? 'eingehalten' : `${check.v1Hints.length} nicht eingehalten`}</span>
          </>
        ) : (
          ' · unter 3 ha offener Ackerfläche: Regeln gelten nicht'
        )}
      </p>
      {check.shares.length > 0 && (
        <ul>
          {check.shares.map((s) => (
            <li key={s.rule.group} className={s.ok || !check.applies ? '' : 'bad'}>
              {s.rule.label}: {s.pct} % (max. {s.maxPct} %)
            </li>
          ))}
          {check.applies && !check.culturesOk && <li className="bad">weniger als 4 Kulturen</li>}
        </ul>
      )}
    </div>
  )
}

/** Druckansicht des Fruchtfolgerapports: je Betrieb Titel, Stand, Tabelle (Querformat) und ÖLN-Zusammenfassung des Jahres. */
export default function RotationPrint({
  report,
  checks,
  filterLabel,
}: {
  report: RotationReport
  /** ÖLN-Prüfung des gewählten Jahres je Betrieb (farm_id) */
  checks: Map<string, YearCheck | undefined>
  /** abweichender Filter der Seite, sonst null */
  filterLabel: string | null
}) {
  const stand = new Date(`${localTodayIso()}T00:00:00`).toLocaleDateString('de-CH')
  return (
    <>
      <style>{PRINT_CSS}</style>
      {createPortal(
        <div id="ff-print">
          {report.farms.map((f) => (
            <section key={f.farm_id}>
              <h1>Fruchtfolgerapport {report.year}</h1>
              <div className="meta">
                Betrieb: {f.name} · Stand: {stand} · Hauptkultur je Jahr, ZF = Zwischenfutter, (Plan) = geplant
                {filterLabel ? ` · ${filterLabel}` : ''}
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Flurname</th>
                    <th>Fläche (a)</th>
                    {report.years.map((y) => (
                      <th key={y} className={y === report.year ? 'sel' : ''}>
                        {y}
                      </th>
                    ))}
                    <th>Hinweise</th>
                  </tr>
                </thead>
                <tbody>
                  {f.rows.map((r) => (
                    <tr key={r.lineage_id}>
                      <td>{r.flurname}</td>
                      <td className="num">{area(r.area_a)}</td>
                      {r.cells.map((c, i) => (
                        <td key={report.years[i]} className={report.years[i] === report.year ? 'sel' : ''}>
                          {c}
                        </td>
                      ))}
                      <td>
                        {r.hints.map((h) => (
                          <div key={h}>{h}</div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h2>ÖLN-Fruchtfolge {report.year} (KIP-Richtlinien)</h2>
              <OelnSummary year={report.year} check={checks.get(f.farm_id)} />
            </section>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}

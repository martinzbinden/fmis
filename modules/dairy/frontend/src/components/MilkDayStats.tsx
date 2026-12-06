import { milkDayStats, milkHistogram } from '../lib/milkStats'

const fmt = (n: number, digits: number) =>
  n.toLocaleString('de-CH', { minimumFractionDigits: digits, maximumFractionDigits: digits })

// Zeichenfläche der Balken in px
const PLOT_H = 96

/** Laufende Statistik der Wägung des Tages: Kennzahlen und Histogramm der
 * Milchmengen. Für das Handy gebaut: alle Zahlen stehen da, kein Hover. */
export default function MilkDayStats({
  kgs,
  singular,
  plural,
}: {
  kgs: (number | string | null | undefined)[]
  singular: string
  plural: string
}) {
  const s = milkDayStats(kgs)
  const weighedVals = kgs.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0)
  const bins = s.weighed >= 2 ? milkHistogram(weighedVals) : []
  const maxCount = Math.max(1, ...bins.map((b) => b.count))
  // Volle Beschriftung «1.0–1.5» nur, wenn sie bei 327 px Breite Platz hat
  // (ca. 6.5 px je Zeichen bei 11 px), sonst nur die untere Grenze
  const longest = Math.max(0, ...bins.map((b) => b.label.length))
  const shortLabels = bins.length * longest > 42

  return (
    <section className="rounded-lg bg-white p-3 shadow-sm" aria-label="Stand der Wägung">
      <h2 className="text-sm font-semibold text-gray-700">Stand der Wägung</h2>
      <dl className="mt-2 grid grid-cols-3 gap-2">
        <Figure value={fmt(s.weighed, 0)} label={`${s.weighed === 1 ? singular : plural} gewogen, von ${fmt(s.slots, 0)}`} />
        <Figure value={s.avgKg == null ? '–' : `Ø ${fmt(s.avgKg, 2)}`} label={`kg je ${singular}`} />
        <Figure value={s.weighed === 0 ? '–' : fmt(s.totalKg, 1)} label="kg zusammen" />
      </dl>

      {bins.length > 0 && (
        <figure className="mt-3 min-w-0">
          <figcaption className="mb-1 text-xs font-semibold text-gray-600">Milchmenge je Tier (kg)</figcaption>
          <div aria-hidden>
            {/* Anzahl über dem Balken, Balken auf der Grundlinie */}
            <div className="flex items-end gap-0.5 border-b border-gray-300" style={{ height: PLOT_H + 16 }}>
              {bins.map((b) => (
                <div key={b.from} className="flex min-w-0 flex-1 flex-col items-center justify-end">
                  {b.count > 0 && <span className="text-xs leading-4 tabular-nums text-gray-700">{b.count}</span>}
                  <div
                    className="w-full rounded-t bg-brand-600"
                    style={{ height: Math.round((b.count / maxCount) * PLOT_H) }}
                  />
                </div>
              ))}
            </div>
            <div className="mt-0.5 flex gap-0.5">
              {bins.map((b) => (
                <span
                  key={b.from}
                  className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-center text-[11px] tabular-nums text-gray-500"
                >
                  {shortLabels ? b.label.split('–')[0] : b.label}
                </span>
              ))}
            </div>
          </div>
          {/* Tabelle für Screenreader */}
          <table className="sr-only">
            <thead>
              <tr>
                <th>Milchmenge (kg)</th>
                <th>Anzahl {plural}</th>
              </tr>
            </thead>
            <tbody>
              {bins.map((b) => (
                <tr key={b.from}>
                  <th>{b.label}</th>
                  <td>{b.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </figure>
      )}
    </section>
  )
}

function Figure({ value, label }: { value: string; label: string }) {
  return (
    // dt vor dd (gültiges HTML), Zahl dennoch oben
    <div className="flex min-w-0 flex-col-reverse">
      <dt className="text-xs leading-tight text-gray-500">{label}</dt>
      <dd className="whitespace-nowrap text-2xl font-bold tabular-nums text-gray-900">{value}</dd>
    </div>
  )
}

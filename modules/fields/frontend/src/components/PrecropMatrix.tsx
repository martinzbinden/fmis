import {
  PRECROP_COLS,
  PRECROP_FOOTNOTES,
  PRECROP_INFO,
  PRECROP_RISKS,
  PRECROP_ROWS,
  PRECROP_SOURCE,
  PRECROP_VALUES,
  precropCell,
} from '../lib/precropValues'

const CELL = 18
const HATCH = 'linear-gradient(to bottom left, transparent calc(50% - 0.6px), #111 calc(50% - 0.6px), #111 calc(50% + 0.6px), transparent calc(50% + 0.6px))'

/** Kontrollansicht der Vorfruchtwerte im Raster des AGRIDEA-Merkblatts (Zeilen = Folgekultur,
 * Spalten = Vorfrucht), zum Nebeneinanderlegen mit dem PDF. */
export default function PrecropMatrix() {
  // Gruppenköpfe der Spalten (Weizen: Winter/Sommer …)
  const colGroups: { group: string; span: number }[] = []
  for (const c of PRECROP_COLS) {
    const last = colGroups[colGroups.length - 1]
    if (last && last.group === c.group) last.span++
    else colGroups.push({ group: c.group, span: 1 })
  }
  const rowSpan = (i: number) => {
    const g = PRECROP_ROWS[i].group
    if (i > 0 && PRECROP_ROWS[i - 1].group === g) return 0
    let n = 1
    while (PRECROP_ROWS[i + n]?.group === g) n++
    return n
  }
  const textColor = (v: string) => (v === 'ungeeignet' || v === 'grau' || v === 'sehr_gut' ? '#fff' : '#111')

  return (
    <div className="space-y-2 text-xs">
      <p className="text-gray-600">
        {PRECROP_SOURCE.publisher}, {PRECROP_SOURCE.stand} —{' '}
        <a href={PRECROP_SOURCE.url} target="_blank" rel="noopener noreferrer" className="text-brand-700 underline">
          PDF ↗
        </a>
        . Zeilen = Folgekultur, Spalten = Vorfrucht. Empfehlung, keine ÖLN-Regel.
      </p>
      <div className="overflow-x-auto">
        <table className="border-collapse" style={{ fontSize: 10 }}>
          <thead>
            <tr>
              <th colSpan={2} rowSpan={2} className="border border-gray-400 bg-gray-100 p-1 text-left align-bottom font-semibold">
                <span className="block text-right font-normal">Vorfrucht →</span>
                Folgekultur ↓
              </th>
              {colGroups.map((g) => (
                <th key={g.group} colSpan={g.span} className="border border-gray-400 bg-gray-100 px-0.5 font-semibold" style={g.span === 1 ? { writingMode: 'vertical-rl', transform: 'rotate(180deg)', height: 110 } : undefined} rowSpan={g.span === 1 ? 2 : 1}>
                  {g.group.toUpperCase()}
                </th>
              ))}
            </tr>
            <tr>
              {PRECROP_COLS.filter((c) => colGroups.find((g) => g.group === c.group)!.span > 1).map((c) => (
                <th key={c.id} className="border border-gray-400 bg-gray-50 font-normal" style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', height: 70, width: CELL }}>
                  {c.sub}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PRECROP_ROWS.map((r, i) => {
              const span = rowSpan(i)
              return (
                <tr key={r.id}>
                  {span > 0 && (
                    <th rowSpan={span} className="whitespace-nowrap border border-gray-400 bg-gray-100 px-1 text-left font-semibold">
                      {r.group.toUpperCase()}
                    </th>
                  )}
                  <th className="whitespace-nowrap border border-gray-400 bg-gray-50 px-1 text-left font-normal">{r.sub}</th>
                  {PRECROP_COLS.map((c) => {
                    const cell = precropCell(r.id, c.id)
                    const info = PRECROP_INFO.get(cell.value)!
                    return (
                      <td
                        key={c.id}
                        title={`${r.group} ${r.sub} nach ${c.group} ${c.sub}: ${info.label}${cell.early ? ', Ansaat nur bei frühzeitiger Ernte der Vorfrucht' : ''}${cell.mark ? ` (${cell.mark})` : ''}`}
                        className="border border-gray-700 p-0 text-center leading-none"
                        style={{
                          width: CELL,
                          minWidth: CELL,
                          height: CELL,
                          backgroundColor: info.color,
                          backgroundImage: cell.early ? HATCH : undefined,
                          color: textColor(cell.value),
                          fontSize: 8,
                        }}
                      >
                        {cell.mark}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-gray-700">
        {PRECROP_VALUES.map((v) => (
          <span key={v.value} className="flex items-center gap-1">
            <span className="inline-block h-3 w-3 border border-gray-500" style={{ backgroundColor: v.color }} />
            {v.label}
          </span>
        ))}
        <span className="flex items-center gap-1">
          <span className="inline-block h-3 w-3 border border-gray-500" style={{ backgroundImage: HATCH }} />
          Ansaat nur bei frühzeitiger Ernte der Vorfrucht
        </span>
      </div>
      <p className="text-gray-600">
        * vor Sommerkulturen Zwischenkultur empfohlen · § auf der Diagonalen: minimale Anbaupause (Jahre Pause/Zyklus, z.B. 1/3 = 1
        Jahr Pause in 3 Jahren) ·{' '}
        {Object.entries(PRECROP_FOOTNOTES)
          .map(([k, t]) => `${k} ${t}`)
          .join(' · ')}
      </p>
      <details>
        <summary className="min-h-11 cursor-pointer py-3 font-semibold text-gray-700">Krankheiten, Schädlinge, Bemerkungen</summary>
        <dl className="space-y-1">
          {Object.entries(PRECROP_RISKS).map(([group, r]) => (
            <div key={group}>
              <dt className="font-semibold text-gray-800">{group}</dt>
              <dd className="text-gray-600">{[r.krankheiten, r.schaedlinge, r.bemerkung].filter(Boolean).join(' · ')}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  )
}

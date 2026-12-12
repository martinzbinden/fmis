import { useMemo } from 'react'
import { buildCurve, lastSegment, layoutCurve, type CurveLayout } from '../lib/lambCurve'
import { gainLevel, LEVEL_COLOR, type GainLimits } from '../lib/lambGainLimits'
import type { Lamb } from '../lib/lambs'

type CurveLamb = Pick<Lamb, 'birthDate' | 'birthWeight' | 'weights' | 'birthEstimate'>

const fmt = (kg: number) => String(Math.round(kg * 10) / 10).replace('.', ',')

/** Gewichtsverlauf eines Jungtiers (SVG): Geburt und Wägungen, je Abschnitt in Ampelfarbe nach der Tageszunahme.
 * `compact`: kleine Fassung für die Zeile (nur Linie, letzte Zunahme). `preview`: noch nicht gespeicherte Wägung. */
export default function LambCurve({
  lamb,
  limits,
  preview,
  compact = false,
  className = '',
}: {
  lamb: CurveLamb
  limits: GainLimits
  preview?: { date: string; kg: number } | null
  compact?: boolean
  className?: string
}) {
  const curve = useMemo(() => buildCurve(lamb, preview), [lamb, preview])
  const W = compact ? 120 : 360
  const H = compact ? 40 : 150
  const box = compact ? { width: W, height: H, padL: 4, padR: 4, padT: 5, padB: 5 } : { width: W, height: H, padL: 30, padR: 12, padT: 14, padB: 30, weekLabelGap: 24, ageLabelGap: 30 }
  const L: CurveLayout = useMemo(() => layoutCurve(curve, box), [curve, box.width, box.height]) // eslint-disable-line react-hooks/exhaustive-deps
  const last = lastSegment(curve)

  const summary =
    curve.segments.length === 0
      ? 'Verlauf: noch keine Zunahme berechenbar'
      : `Verlauf: ${curve.segments.map((s) => `${s.estimated ? '≈ ' : ''}${s.gain} g/Tag`).join(', ')}`

  if (curve.points.length < 2) {
    return compact ? (
      <span className={`flex h-10 items-center text-xs text-gray-500 ${className}`}>kein Verlauf</span>
    ) : (
      <p className={`text-xs text-gray-600 ${className}`}>Noch kein Verlauf: erst Geburtsgewicht oder eine zweite Wägung nötig.</p>
    )
  }

  if (compact) {
    return (
      <span className={`inline-flex items-center gap-1.5 ${className}`}>
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={summary} className="shrink-0">
          {L.segs.map((s, i) => {
            const c = LEVEL_COLOR[gainLevel(s.gain, limits)]
            return <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={c} strokeWidth={2.5} strokeLinecap="round" strokeDasharray={s.preview ? '4 3' : undefined} opacity={s.estimated ? 0.55 : 1} />
          })}
          {L.pts.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={2.5} fill={p.kind === 'geburt' && p.estimated ? '#fff' : '#374151'} stroke="#374151" strokeWidth={1} />
          ))}
        </svg>
        {last && (
          <span className="text-xs font-semibold" style={{ color: LEVEL_COLOR[gainLevel(last.gain, limits)] }}>
            {last.estimated ? '≈ ' : ''}
            {last.gain}
          </span>
        )}
      </span>
    )
  }

  const bottom = H - box.padB
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={`h-auto w-full ${className}`} role="img" aria-label={summary}>
      <title>{summary}</title>
      {/* Kalenderwochen: schwaches Raster an jedem Montag */}
      {L.weeks.map((w) => (
        <g key={w.date}>
          <line x1={w.x} y1={box.padT} x2={w.x} y2={bottom} stroke="#e5e7eb" strokeWidth={1} />
          {w.label && (
            <text x={w.x} y={bottom + 10} textAnchor="middle" fontSize={8} fill="#9ca3af">
              KW{w.kw}
            </text>
          )}
        </g>
      ))}
      <line x1={box.padL} y1={bottom} x2={W - box.padR} y2={bottom} stroke="#d1d5db" strokeWidth={1} />
      {/* Alter in Tagen */}
      {L.ages.map((a) => (
        <text key={a.day} x={a.x} y={bottom + 22} textAnchor="middle" fontSize={9} fill="#4b5563">
          {a.day} T
        </text>
      ))}
      <text x={box.padL} y={bottom + 22} textAnchor="middle" fontSize={9} fill="#4b5563">
        0
      </text>
      {/* Gewichtsachse: oberer und unterer Wert */}
      <text x={box.padL - 4} y={box.padT + 3} textAnchor="end" fontSize={9} fill="#6b7280">
        {Math.round(L.maxKg)}
      </text>
      <text x={box.padL - 4} y={bottom} textAnchor="end" fontSize={9} fill="#6b7280">
        {Math.round(L.minKg)} kg
      </text>
      {L.segs.map((s, i) => {
        const lvl = gainLevel(s.gain, limits)
        const c = LEVEL_COLOR[lvl]
        const wide = Math.abs(s.x2 - s.x1) >= 34
        return (
          <g key={i} opacity={s.estimated ? 0.6 : 1}>
            <title>{`${s.estimated ? '≈ ' : ''}${s.gain} g/Tag über ${s.days} ${s.days === 1 ? 'Tag' : 'Tage'}${s.estimated ? ' (vom geschätzten Geburtsgewicht)' : ''}${s.preview ? ' (noch nicht gespeichert)' : ''}`}</title>
            <line x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={c} strokeWidth={3} strokeLinecap="round" strokeDasharray={s.preview ? '6 4' : undefined} />
            {wide && (
              <text x={(s.x1 + s.x2) / 2} y={Math.min(s.y1, s.y2) - 5} textAnchor="middle" fontSize={10} fontWeight={700} fill={c}>
                {s.estimated ? '≈' : ''}
                {s.gain}
              </text>
            )}
          </g>
        )
      })}
      {L.pts.map((p, i) => (
        <g key={i}>
          <title>{`${p.kind === 'geburt' ? 'Geburt' : p.kind === 'vorschau' ? 'neue Wägung' : 'Wägung'} ${p.date.slice(8, 10)}.${p.date.slice(5, 7)}.: ${fmt(p.kg)} kg${p.kind === 'geburt' && p.estimated ? ' (geschätzt)' : ''}`}</title>
          <circle
            cx={p.x}
            cy={p.y}
            r={p.kind === 'geburt' ? 4.5 : 4}
            fill={p.kind === 'vorschau' || (p.kind === 'geburt' && p.estimated) ? '#fff' : '#1f2937'}
            stroke="#1f2937"
            strokeWidth={1.5}
            strokeDasharray={p.kind === 'vorschau' ? '2 2' : undefined}
          />
          <text x={p.x} y={p.y + 14 < bottom ? p.y + 14 : p.y - 8} textAnchor="middle" fontSize={9} fill="#374151">
            {fmt(p.kg)}
          </text>
        </g>
      ))}
    </svg>
  )
}

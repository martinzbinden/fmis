import { useWidth } from '../hooks/useWidth'
import type { MilkCurvePoint } from '../lib/cardInfo'
import { milkCurveLayout } from '../lib/milkCurve'

const BLUE = '#0369a1'

/** «Milch dieser Laktation»: kg je Tag über die Laktationstage. Volle Punkte = Milchprüfung (Tagesmilch), hohle =
 * Milchwägung × Melkungen pro Tag. Linie erst ab zwei Punkten. Info (Zahlen) gibt der umgebende ChartTip.
 * `size='card'`: Minigrafik der Karten. `size='full'` (Tier-Info): ganze Breite, unten die Laktationstage, links kg. */
export default function MilkCurveSpark({
  points,
  width = 120,
  height,
  size = 'card',
  untilDay = null,
}: {
  points: MilkCurvePoint[]
  /** nur 'card' */
  width?: number
  height?: number
  size?: 'card' | 'full'
  /** heutiger Laktationstag: bis dorthin reicht die Achse (nur 'full') */
  untilDay?: number | null
}) {
  if (points.length === 0) return null
  return size === 'full' ? <FullCurve points={points} height={height ?? 84} untilDay={untilDay} /> : <CardCurve points={points} width={width} height={height ?? 32} />
}

function CardCurve({ points, width, height }: { points: MilkCurvePoint[]; width: number; height: number }) {
  const pad = 3
  const maxDim = Math.max(30, ...points.map((p) => p.dim))
  const maxKg = Math.max(...points.map((p) => p.kg)) * 1.1 || 1
  const x = (d: number) => pad + (Math.max(0, d) / maxDim) * (width - 2 * pad)
  const y = (kg: number) => height - pad - (kg / maxKg) * (height - 2 * pad)
  return (
    <svg aria-hidden width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block shrink-0 overflow-visible">
      <line x1={pad} x2={width - pad} y1={height - pad} y2={height - pad} stroke="#d1d5db" strokeWidth={1} />
      {points.length > 1 && <polyline points={points.map((p) => `${x(p.dim)},${y(p.kg)}`).join(' ')} fill="none" stroke={BLUE} strokeWidth={1.5} strokeLinejoin="round" />}
      {points.map((p) => (
        <circle key={p.date} cx={x(p.dim)} cy={y(p.kg)} r={2.4} fill={p.official ? BLUE : '#fff'} stroke={BLUE} strokeWidth={1.2} />
      ))}
    </svg>
  )
}

function FullCurve({ points, height, untilDay }: { points: MilkCurvePoint[]; height: number; untilDay: number | null }) {
  const [ref, width] = useWidth<HTMLSpanElement>(330)
  const l = milkCurveLayout(points, { width, height, untilDay })
  return (
    <span ref={ref} className="block w-full">
      <svg aria-hidden width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block max-w-full overflow-visible" fontSize={11} fill="#4b5563">
        {l.levels.map((v) => (
          <g key={v.kg}>
            <line x1={l.left} x2={l.right} y1={v.y} y2={v.y} stroke="#e5e7eb" strokeWidth={1} />
            <text x={l.left - 4} y={v.y + 4} textAnchor="end">
              {v.kg}
            </text>
          </g>
        ))}
        <line x1={l.left} x2={l.right} y1={l.bottom} y2={l.bottom} stroke="#9ca3af" strokeWidth={1} />
        {l.days.map((d) => (
          <g key={d.day}>
            <line x1={d.x} x2={d.x} y1={l.bottom} y2={l.bottom + 3} stroke="#9ca3af" strokeWidth={1} />
            <text x={d.x} y={height - 2} textAnchor={d.day === 0 ? 'start' : d.x > width - 16 ? 'end' : 'middle'}>
              {d.day === 0 ? 'Tag 0' : d.day}
            </text>
          </g>
        ))}
        {l.pts.length > 1 && <polyline points={l.pts.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={BLUE} strokeWidth={2} strokeLinejoin="round" />}
        {l.pts.map((p) => (
          <circle key={p.date} cx={p.x} cy={p.y} r={3.5} fill={p.official ? BLUE : '#fff'} stroke={BLUE} strokeWidth={1.8} />
        ))}
      </svg>
    </span>
  )
}

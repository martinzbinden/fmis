import type { MilkCurvePoint } from '../lib/cardInfo'

/** Minigrafik «Milch dieser Laktation»: kg je Tag über die Laktationstage. Volle Punkte = Milchprüfung (Tagesmilch),
 * hohle = Milchwägung × Melkungen pro Tag. Linie erst ab zwei Punkten. Info (Zahlen) gibt der umgebende ChartTip. */
export default function MilkCurveSpark({ points, width = 120, height = 32 }: { points: MilkCurvePoint[]; width?: number; height?: number }) {
  if (points.length === 0) return null
  const pad = 3
  const maxDim = Math.max(30, ...points.map((p) => p.dim))
  const maxKg = Math.max(...points.map((p) => p.kg)) * 1.1 || 1
  const x = (d: number) => pad + (Math.max(0, d) / maxDim) * (width - 2 * pad)
  const y = (kg: number) => height - pad - (kg / maxKg) * (height - 2 * pad)
  return (
    <svg aria-hidden width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block shrink-0 overflow-visible">
      <line x1={pad} x2={width - pad} y1={height - pad} y2={height - pad} stroke="#d1d5db" strokeWidth={1} />
      {points.length > 1 && <polyline points={points.map((p) => `${x(p.dim)},${y(p.kg)}`).join(' ')} fill="none" stroke="#0369a1" strokeWidth={1.5} strokeLinejoin="round" />}
      {points.map((p) => (
        <circle key={p.date} cx={x(p.dim)} cy={y(p.kg)} r={2.4} fill={p.official ? '#0369a1' : '#fff'} stroke="#0369a1" strokeWidth={1.2} />
      ))}
    </svg>
  )
}

import { useMemo } from 'react'
import { useWidth } from '../hooks/useWidth'
import { buildCurve, lastSegment, layoutCurve, type CurveLayout } from '../lib/lambCurve'
import { gainLevel, LEVEL_COLOR, type GainLimits } from '../lib/lambGainLimits'
import type { Lamb } from '../lib/lambs'

type CurveLamb = Pick<Lamb, 'birthDate' | 'birthWeight' | 'weights' | 'birthEstimate'>

const fmt = (kg: number) => String(Math.round(kg * 10) / 10).replace('.', ',')

/** Gewichtsverlauf eines Jungtiers (SVG): Geburt und Wägungen, je Abschnitt in Ampelfarbe nach der Tageszunahme.
 * `compact`: kleine Fassung für die Zeile (nur Linie, optional letzte Zunahme). `preview`: noch nicht gespeicherte
 * Wägung. Die grosse Fassung misst ihre Breite und zeichnet in Pixeln: Schrift 11 px, nie skaliert. */
export default function LambCurve({
  lamb,
  limits,
  preview,
  compact = false,
  showGain = true,
  height = 130,
  color,
  className = '',
}: {
  lamb: CurveLamb
  limits: GainLimits
  preview?: { date: string; kg: number } | null
  compact?: boolean
  /** kleine Fassung: letzte Zunahme als Zahl daneben */
  showGain?: boolean
  /** Höhe in px (kleine Fassung höchstens 40) */
  height?: number
  /** grosse Fassung: eine Farbe statt der Ampel (ausgewachsene Tiere, die Ampel gilt für Jungtiere) */
  color?: string
  className?: string
}) {
  const curve = useMemo(() => buildCurve(lamb, preview), [lamb, preview])
  const [ref, measured] = useWidth<HTMLSpanElement>(340)
  const W = compact ? 120 : measured
  const H = compact ? Math.min(40, height) : height
  const box = compact ? { width: W, height: H, padL: 4, padR: 4, padT: 5, padB: 5 } : { width: W, height: H, padL: 16, padR: 16, padT: 16, padB: 30, weekLabelGap: 34, ageLabelGap: 38 }
  const L: CurveLayout = useMemo(() => layoutCurve(curve, box), [curve, box.width, box.height]) // eslint-disable-line react-hooks/exhaustive-deps
  const last = lastSegment(curve)

  const summary =
    curve.segments.length === 0
      ? 'Verlauf: noch keine Zunahme berechenbar'
      : `Verlauf: ${curve.segments.map((s) => `${s.estimated ? '≈ ' : ''}${s.gain} g/Tag`).join(', ')}`

  if (curve.points.length === 0) {
    return compact ? (
      <span className={`flex h-10 items-center text-xs text-gray-500 ${className}`}>kein Verlauf</span>
    ) : (
      <p className={`text-xs text-gray-600 ${className}`}>Noch kein Verlauf: kein Geburtsgewicht (auch keine Schätzung) und keine Wägung bekannt.</p>
    )
  }

  if (compact) {
    return (
      <span className={`inline-flex items-center gap-1.5 ${className}`}>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" role="img" aria-label={summary} className="min-w-0 flex-1" style={{ maxWidth: W }}>
          {L.segs.map((s, i) => {
            const c = LEVEL_COLOR[gainLevel(s.gain, limits)]
            return <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={c} strokeWidth={2.5} strokeLinecap="round" strokeDasharray={s.preview ? '4 3' : undefined} opacity={s.estimated ? 0.55 : 1} vectorEffect="non-scaling-stroke" />
          })}
        </svg>
        {showGain && last && (
          <span className="text-xs font-semibold" style={{ color: LEVEL_COLOR[gainLevel(last.gain, limits)] }}>
            {last.estimated ? '≈ ' : ''}
            {last.gain}
          </span>
        )}
      </span>
    )
  }

  const bottom = H - box.padB
  // lange Verläufe (Rinder): nur die beschrifteten Wochen, sonst wird das Raster zur Fläche
  // Gewichte beschriften, ohne dass sich Zahlen überdecken: von rechts her, die neuste Wägung geht vor
  const labelled = new Set<number>()
  let nextX = Infinity
  for (let i = L.pts.length - 1; i >= 0; i--) {
    if (nextX - L.pts[i].x < 28) continue
    labelled.add(i)
    nextX = L.pts[i].x
  }
  const weeks = L.weeks.length > 40 ? L.weeks.filter((w) => w.label) : L.weeks
  return (
    <span ref={ref} className={`block w-full ${className}`}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={summary} fontFamily="system-ui, sans-serif">
        <title>{summary}</title>
        {/* Kalenderwochen: schwaches Raster an jedem Montag */}
        {weeks.map((w) => (
          <g key={w.date}>
            <line x1={w.x} y1={box.padT} x2={w.x} y2={bottom} stroke="#e5e7eb" strokeWidth={1} />
            {w.label && (
              <text x={w.x} y={bottom + 12} textAnchor="middle" fontSize={11} fill="#6b7280">
                KW{w.kw}
              </text>
            )}
          </g>
        ))}
        <line x1={box.padL} y1={bottom} x2={W - box.padR} y2={bottom} stroke="#d1d5db" strokeWidth={1} />
        {/* Alter in Tagen */}
        <text x={box.padL} y={bottom + 25} textAnchor="start" fontSize={11} fill="#374151">
          0 T
        </text>
        {L.ages.map((a) => (
          <text key={a.day} x={a.x} y={bottom + 25} textAnchor="middle" fontSize={11} fill="#374151">
            {a.day} T
          </text>
        ))}
        {L.segs.map((s, i) => {
          const c = color ?? LEVEL_COLOR[gainLevel(s.gain, limits)]
          const wide = Math.abs(s.x2 - s.x1) >= 40
          return (
            <g key={i} opacity={s.estimated ? 0.65 : 1}>
              <title>{`${s.estimated ? '≈ ' : ''}${s.gain} g/Tag über ${s.days} ${s.days === 1 ? 'Tag' : 'Tage'}${s.estimated ? ' (vom geschätzten Geburtsgewicht)' : ''}${s.preview ? ' (noch nicht gespeichert)' : ''}`}</title>
              <line x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={c} strokeWidth={3} strokeLinecap="round" strokeDasharray={s.preview ? '6 4' : undefined} />
              {wide && (
                <text x={(s.x1 + s.x2) / 2} y={Math.min(s.y1, s.y2) - 7} textAnchor="middle" fontSize={11.5} fontWeight={700} fill={c} stroke="#fff" strokeWidth={3} paintOrder="stroke">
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
            {labelled.has(i) && (
              <text x={p.x} y={p.y + 15 < bottom - 1 ? p.y + 15 : p.y - 8} textAnchor={p.x < box.padL + 10 ? 'start' : 'middle'} fontSize={11} fill="#111827" stroke="#fff" strokeWidth={3} paintOrder="stroke">
                {fmt(p.kg)}
              </text>
            )}
          </g>
        ))}
      </svg>
    </span>
  )
}

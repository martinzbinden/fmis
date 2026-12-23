import ChartTip from '@fmis/core/ChartTip'
import { useWidth } from '../../hooks/useWidth'
import type { Headline } from '../../lib/animalSummary'
import { layoutTimeline, zoneTip, type ReproMark, type ReproTone } from '../../lib/reproTimeline'
import { Block, TONE_TEXT, type BlockSize } from './parts'

const COLOR: Record<ReproTone, string> = { neutral: '#374151', good: '#15803d', bad: '#b91c1c', unsure: '#6b7280', info: '#0369a1' }

/** Fortpflanzung: oben der Stand (Termin oder «besamen ab»), darunter die Zeitachse. */
export default function ReproBlock({ headline, marks, big = false, size = 'full' }: { headline: Headline | null; marks: ReproMark[]; /** galte Tiere: Termin gross */ big?: boolean; size?: BlockSize }) {
  if (!headline && marks.length === 0) return null
  return (
    <Block label="Fortpflanzung">
      {headline && (
        <p className="flex items-baseline justify-between gap-2">
          <b className={`${big ? 'text-2xl' : 'text-sm'} leading-tight tabular-nums ${TONE_TEXT[headline.tone]}`}>{headline.text}</b>
          {headline.sub && <span className={`${big ? 'text-base' : 'text-xs'} tabular-nums text-gray-700`}>{headline.sub}</span>}
        </p>
      )}
      {marks.length > 0 && <Timeline marks={marks} size={size} />}
    </Block>
  )
}

function Timeline({ marks, size }: { marks: ReproMark[]; size: BlockSize }) {
  const [ref, width] = useWidth<HTMLDivElement>(327)
  const labels = size === 'full'
  const H = labels ? 56 : 20
  const y = H / 2
  const { points, zones } = layoutTimeline(marks, width)
  const today = points.find((p) => p.item.kind === 'heute')
  const first = points[0].x
  const last = points[points.length - 1].x
  return (
    <div ref={ref} className="relative w-full" style={{ height: H }}>
      <svg aria-hidden width={width} height={H} viewBox={`0 0 ${width} ${H}`} className="absolute inset-0 max-w-full overflow-visible" fontSize={11}>
        <line x1={first} x2={today ? Math.max(first, today.x) : last} y1={y} y2={y} stroke="#6b7280" strokeWidth={2} />
        {today && last > today.x && <line x1={today.x} x2={last} y1={y} y2={y} stroke="#9ca3af" strokeWidth={2} strokeDasharray="4 3" />}
        {points.map((p) => (
          <Mark key={p.item.key} mark={p.item} x={p.x} y={y} />
        ))}
        {labels &&
          points.map(
            (p) =>
              p.textX != null && (
                <g key={p.item.key} textAnchor="middle" className="tabular-nums">
                  <text x={p.textX} y={12} fontWeight={600} fill={COLOR[p.item.tone]}>
                    {p.item.label}
                  </text>
                  <text x={p.textX} y={H - 3} fill="#4b5563">
                    {p.item.sub}
                  </text>
                </g>
              ),
          )}
      </svg>
      {zones.map((z) => (
        <span key={z.items[0].key} className="absolute inset-y-0" style={{ left: z.left, width: z.width }}>
          <ChartTip data={zoneTip(z.items)} className="block h-full w-full">
            {null}
          </ChartTip>
        </span>
      ))}
    </div>
  )
}

/** Form nach Art, nicht nur Farbe: ● Geburt, ♥ Belegung, ✓ ✕ ? Untersuchung, | heute, ◆ Termin, ◇ besamen ab */
function Mark({ mark: m, x, y }: { mark: ReproMark; x: number; y: number }) {
  const c = COLOR[m.tone]
  if (m.kind === 'heute') return <line x1={x} x2={x} y1={y - 9} y2={y + 9} stroke={c} strokeWidth={2.5} strokeLinecap="round" />
  if (m.kind === 'geburt') return <circle cx={x} cy={y} r={5} fill={c} />
  if (m.kind === 'termin' || m.kind === 'besamen')
    return <path d={`M${x} ${y - 7.5}L${x + 7.5} ${y}L${x} ${y + 7.5}L${x - 7.5} ${y}Z`} fill={m.kind === 'termin' ? c : '#fff'} stroke={c} strokeWidth={2} />
  if (m.kind === 'belegung')
    return <path d={`M${x} ${y + 6.5}C${x - 11} ${y - 1} ${x - 5} ${y - 9} ${x} ${y - 3.5}C${x + 5} ${y - 9} ${x + 11} ${y - 1} ${x} ${y + 6.5}Z`} fill="#be123c" stroke="#fff" strokeWidth={1} />
  return (
    <g>
      <circle cx={x} cy={y} r={7.5} fill={c} stroke="#fff" strokeWidth={1} />
      <text x={x} y={y + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="#fff">
        {m.tone === 'good' ? '✓' : m.tone === 'bad' ? '✕' : '?'}
      </text>
    </g>
  )
}

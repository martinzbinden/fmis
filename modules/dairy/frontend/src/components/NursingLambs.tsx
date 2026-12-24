import { litterText, type LitterInfo, type YoungState } from '../lib/milkRowInfo'

/** Ein kleines Lamm (Wolle, dunkles Gesicht, vier Beine) für ein Junges (Milchwägung und Karten). */
function LambIcon({ className = '', weaned = false, width = 30 }: { className?: string; weaned?: boolean; width?: number }) {
  return (
    <svg viewBox="0 0 26 20" width={width} height={Math.round((width * 23) / 30)} aria-hidden className={className}>
      <g className={weaned ? 'fill-none stroke-sky-700' : 'fill-white stroke-gray-500'} strokeWidth="1.2">
        <circle cx="8" cy="8" r="4.4" />
        <circle cx="12.5" cy="6.6" r="4.4" />
        <circle cx="12" cy="10.5" r="4.2" />
        <circle cx="7.6" cy="11.2" r="3.6" />
      </g>
      <g className={weaned ? 'stroke-sky-700' : 'stroke-gray-700'} strokeWidth="1.6" strokeLinecap="round">
        <path d="M7 14.5v3.7M11 15v3.2M14 15v3.2M17 14v4.2" />
      </g>
      <ellipse cx="20" cy="8.6" rx="3.6" ry="3" className={weaned ? 'fill-sky-700' : 'fill-gray-700'} />
      <path d="M18.6 6.2 16.6 4.4M21.6 6 23.4 4.2" className={weaned ? 'stroke-sky-700' : 'stroke-gray-700'} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="21" cy="8" r=".7" className="fill-white" />
      {weaned && <path d="m3 3 2.4 2.6L10 .8" className="stroke-green-700" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />}
    </svg>
  )
}

const YOUNG_LOOK: Record<YoungState, string> = { saugt: '', eimer: 'opacity-30', weg: 'opacity-30', tot: 'opacity-30' }

/** Der letzte Wurf in einer Tabellenzeile (Milchwägung): je Junges ein Lamm, kräftig = saugt noch, blass = abgesetzt
 * (oder am Eimer), blass und rot durchgestrichen = tot. */
export function LitterLambs({ litter, sheep, width = 17, maxWidth }: { litter: LitterInfo; sheep: boolean; width?: number; maxWidth?: number }) {
  const W = width
  const n = litter.young.length
  // höchstens so breit wie sechs Säulen darüber: grosse Würfe rücken zusammen
  const shift = n > 1 ? Math.min(0, ((maxWidth ?? Math.round(W * 3.9)) - W * n) / (n - 1)) : 0
  return (
    <span role="img" aria-label={litterText(litter, sheep)} className="flex items-center">
      {litter.young.map((y, i) => (
        <span key={i} className="relative inline-block" style={i > 0 ? { marginLeft: shift } : undefined}>
          <LambIcon width={W} className={YOUNG_LOOK[y]} />
          {y === 'tot' && (
            <svg viewBox="0 0 26 20" width={W} height={Math.round((W * 23) / 30)} aria-hidden className="absolute inset-0">
              <path d="M4 18 22 2" className="stroke-red-600" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          )}
        </span>
      ))}
    </span>
  )
}

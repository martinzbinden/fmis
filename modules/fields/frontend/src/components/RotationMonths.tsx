import { useEffect, useMemo, useRef } from 'react'
import { colorForKultur } from '../lib/kulturColor'
import { monthBars, todayPos, windowMonths, WINDOW_MONTHS, type MonthBar } from '../lib/cropCalendar'
import { PRECROP_INFO, type PrecropValue } from '../lib/precropValues'
import type { FieldDeclaration, FieldLineageSummary } from '../types'

const MONTH_W = 40
const LANE_H = 34
const MIN_ROW_H = 44
const LABEL_W = 'w-[136px] sm:w-[190px]'
const UNKNOWN_COLOR = '#9ca3af'
// schraffiert = Annahme (Saat/Ernte nicht erfasst)
const HATCH = 'repeating-linear-gradient(135deg, rgba(255,255,255,0.45) 0 4px, transparent 4px 9px)'

const fmt = (iso: string | null) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('de-CH') : '')

function periodText(b: MonthBar<FieldDeclaration>): string {
  const { start_date: s, end_date: e } = b.decl
  if (b.exact) return `Saat ${fmt(s)}, Ernte ${fmt(e)}`
  if (b.partial) return s ? `Saat ${fmt(s)}, Ernte nicht erfasst (üblicher Zeitraum angenommen)` : `Ernte ${fmt(e)}, Saat nicht erfasst (üblicher Zeitraum angenommen)`
  if (!b.known) return 'Kultur nicht zugeordnet: ganzes Jahr angenommen, Saat/Ernte nicht erfasst'
  return 'üblicher Zeitraum (Annahme), Saat/Ernte nicht erfasst'
}

/**
 * Monatsansicht der Fruchtfolge für ein Jahr: August des Vorjahres bis Dezember,
 * je Parzelle ein Balken je Deklaration des Jahres von Saat bis Ernte
 * (lib/cropCalendar.ts). Voll gefärbt = Saat und Ernte erfasst, schraffiert =
 * üblicher Zeitraum als Annahme, grau = Kultur nicht zugeordnet, gestrichelt = geplant.
 */
export default function RotationMonths({
  year,
  lineages,
  declarationsByLineage,
  onOpenDetails,
  hints,
  precrop,
  selected,
  onToggle,
}: {
  year: number
  lineages: FieldLineageSummary[]
  declarationsByLineage: Map<string, FieldDeclaration[]>
  onOpenDetails: (lineage: FieldLineageSummary) => void
  /** Anbaupausen-Hinweise je `${lineage_id}|${jahr}` */
  hints?: Map<string, string[]>
  /** schlechte Vorfruchtwerte je `${lineage_id}|${jahr}` */
  precrop?: Map<string, { value: PrecropValue; text: string }>
  selected?: Set<string>
  onToggle?: (lineageId: string) => void
}) {
  const months = useMemo(() => windowMonths(year), [year])
  const today = todayPos(year)
  const trackWidth = WINDOW_MONTHS * MONTH_W
  const yearStart = 5 * MONTH_W

  // beim Jahreswechsel: «heute» bzw. den Jahresanfang ins Bild holen
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const visible = el.clientWidth - 190
    el.scrollLeft = today != null ? Math.max(0, today * MONTH_W - visible / 2) : 0
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year])

  if (lineages.length === 0) return <p className="text-center text-gray-500">Keine Parzellen.</p>

  const grid = `repeating-linear-gradient(to right, #f3f4f6 0, #f3f4f6 1px, transparent 1px, transparent ${MONTH_W}px)`

  return (
    <div ref={scroller} className="overflow-x-auto rounded-lg bg-white shadow-sm">
      <div className="w-max min-w-full">
        <div className="flex border-b">
          <div className={`sticky left-0 z-10 flex shrink-0 items-end bg-white p-2 text-xs font-medium text-gray-500 ${LABEL_W}`}>Parzelle</div>
          <div className="relative shrink-0" style={{ width: trackWidth }}>
            <div className="flex text-[11px] font-semibold text-gray-500">
              <div className="px-1 pt-1" style={{ width: yearStart }}>
                {year - 1}
              </div>
              <div className="border-l-2 border-gray-400 px-1 pt-1 text-gray-700">{year}</div>
            </div>
            <div className="grid" style={{ gridTemplateColumns: `repeat(${WINDOW_MONTHS}, ${MONTH_W}px)` }}>
              {months.map((m, i) => (
                <div key={`${m.y}-${m.month}`} className={`py-1 text-center text-[11px] text-gray-500 ${i === 5 ? 'border-l-2 border-gray-400' : ''}`}>
                  {m.label}
                </div>
              ))}
            </div>
          </div>
        </div>

        {lineages.map((lineage) => {
          const name = lineage.flurname ?? lineage.kultur_name_de ?? lineage.kultur_code
          const bars = monthBars(year, declarationsByLineage.get(lineage.lineage_id) ?? [])
          const lanes = Math.max(1, ...bars.map((b) => b.lane + 1))
          const rowH = Math.max(MIN_ROW_H, lanes * LANE_H + 6)
          const top0 = (rowH - lanes * LANE_H) / 2
          const warn = hints?.get(`${lineage.lineage_id}|${year}`) ?? []
          const pc = precrop?.get(`${lineage.lineage_id}|${year}`)
          return (
            <div key={lineage.lineage_id} className="flex border-b last:border-0">
              <div className={`sticky left-0 z-10 flex shrink-0 items-center bg-white text-xs font-medium text-gray-800 ${LABEL_W}`}>
                {onToggle && (
                  <label className="grid min-h-11 w-11 shrink-0 cursor-pointer place-items-center">
                    <input
                      type="checkbox"
                      checked={selected?.has(lineage.lineage_id) ?? false}
                      onChange={() => onToggle(lineage.lineage_id)}
                      className="h-4 w-4"
                      aria-label={`${name} zum Planen auswählen`}
                    />
                  </label>
                )}
                <button
                  type="button"
                  onClick={() => onOpenDetails(lineage)}
                  title={`${name}: Details, Saat und Ernte`}
                  className={`min-h-11 min-w-0 flex-1 truncate pr-2 text-left active:bg-gray-100 ${onToggle ? '' : 'pl-2'}`}
                >
                  {name}
                </button>
              </div>
              <div className="relative shrink-0" style={{ width: trackWidth, height: rowH, backgroundImage: grid }}>
                <div className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-gray-400" style={{ left: yearStart - 1 }} />
                {today != null && <div className="pointer-events-none absolute bottom-0 top-0 z-[3] w-0.5 bg-red-500/70" style={{ left: today * MONTH_W }} />}
                {bars.map((b) => {
                  const d = b.decl
                  const planned = d.source === 'plan'
                  const color = b.known ? colorForKultur(d.kultur_code) : UNKNOWN_COLOR
                  const w = !b.zf ? warn : []
                  const label = `${d.kultur_name_de ?? d.kultur_code}${d.sorte ? ' · ' + d.sorte : ''}`
                  const title = `${b.zf ? 'Zwischenfutter: ' : ''}${label} (${d.jahr}${planned ? ', geplant' : ''})\n${periodText(b)}${w.length ? `\n⚠ ${w.join('\n⚠ ')}` : ''}${!b.zf && pc ? `\n${pc.text}` : ''}`
                  const left = b.start * MONTH_W
                  const top = top0 + b.lane * LANE_H + 3
                  return (
                    <div key={d.id}>
                      <button
                        type="button"
                        onClick={() => onOpenDetails(lineage)}
                        title={title}
                        aria-label={title}
                        className={`absolute z-[2] overflow-hidden rounded-sm px-1.5 text-left ${w.length ? 'ring-2 ring-amber-400 ring-offset-1' : ''} ${planned ? 'border-2 border-dashed border-white/80' : ''}`}
                        style={{
                          left: left + 1,
                          width: Math.max(6, (b.end - b.start) * MONTH_W - 2),
                          top,
                          height: LANE_H - 6,
                          backgroundColor: color,
                          backgroundImage: b.exact ? undefined : HATCH,
                          opacity: planned ? 0.75 : b.exact ? 1 : 0.85,
                        }}
                      >
                        <span className="block truncate text-[11px] font-semibold leading-[26px] text-white [text-shadow:0_0_2px_rgba(0,0,0,0.5)]">
                          {w.length > 0 && '⚠ '}
                          {b.zf && 'ZF '}
                          {d.kultur_name_de ?? d.kultur_code}
                        </span>
                      </button>
                      {!b.zf && pc && (
                        <span
                          role="img"
                          aria-label={pc.text}
                          title={pc.text}
                          className="absolute z-[4] h-2.5 w-2.5 rounded-full border border-white shadow"
                          style={{ left: left - 3, top: top - 4, backgroundColor: PRECROP_INFO.get(pc.value)?.color }}
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

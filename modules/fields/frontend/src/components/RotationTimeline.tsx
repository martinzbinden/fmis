import { useEffect, useMemo, useRef } from 'react'
import { colorForKultur } from '../lib/kulturColor'
import { PRECROP_INFO, type PrecropValue } from '../lib/precropValues'
import type { FieldDeclaration, FieldLineageSummary } from '../types'

const YEAR_COL_WIDTH = 110
const LABEL_COL_WIDTH = 190
const ROW_HEIGHT = 32

interface Props {
  lineages: FieldLineageSummary[]
  declarationsByLineage: Map<string, FieldDeclaration[]>
  onFocusMap: (lineage: FieldLineageSummary) => void
  onOpenDetails: (lineage: FieldLineageSummary) => void
  /** Anbaupausen-Hinweise je `${lineage_id}|${jahr}` (lib/rotationRules.ts) */
  hints?: Map<string, string[]>
  /** schlechte Vorfruchtwerte je `${lineage_id}|${jahr}` (lib/precropValues.ts), als Punkt markiert */
  precrop?: Map<string, { value: PrecropValue; text: string }>
  /** Auswahl zum gemeinsamen Planen; ohne = keine Kästchen */
  selected?: Set<string>
  onToggle?: (lineageId: string) => void
  /** gewähltes Jahr der Seite: Spalte dezent hervorgehoben */
  selectedYear?: number | null
  /** Klick auf eine Jahreskopfzelle wählt das Jahr */
  onSelectYear?: (jahr: number) => void
  /** deklarierte Jahre (Import aus GELAN): 🔒 in der Kopfzeile */
  lockedYears?: Set<number>
}

interface Run {
  key: string
  startIdx: number
  length: number
  decl: FieldDeclaration
}

/** Gleiche Kultur (+ Sorte) zweier Deklarationen — Grundlage fürs Zusammenziehen. */
function sameCrop(a: FieldDeclaration, b: FieldDeclaration): boolean {
  return a.kultur_code === b.kultur_code && (a.kultur_name_de ?? null) === (b.kultur_name_de ?? null) && (a.sorte ?? null) === (b.sorte ?? null)
}

/**
 * Zerlegt die Deklarationen einer Parzelle in "Lanes" (Position 1, 2, ...
 * pro Jahr — Position 2+ ist i.d.R. Zwischenfutter) und fasst innerhalb
 * jeder Lane aufeinanderfolgende Jahre mit identischer Kultur (+Sorte) zu
 * einem Balken zusammen, der nur einmal beschriftet wird.
 */
function computeLanes(decls: FieldDeclaration[], years: number[]): Run[][] {
  const byYear = new Map<number, FieldDeclaration[]>()
  for (const d of decls) {
    const list = byYear.get(d.jahr) ?? []
    list.push(d)
    byYear.set(d.jahr, list)
  }
  for (const list of byYear.values()) list.sort((a, b) => a.sequence_in_year - b.sequence_in_year)

  const laneCount = Math.max(0, ...[...byYear.values()].map((l) => l.length))
  const lanes: Run[][] = []
  for (let lane = 0; lane < laneCount; lane++) {
    const runs: Run[] = []
    let current: Run | null = null
    years.forEach((y, idx) => {
      const decl = byYear.get(y)?.[lane]
      if (decl && current && sameCrop(current.decl, decl)) {
        current.length++
      } else {
        if (current) runs.push(current)
        current = decl ? { key: decl.id, startIdx: idx, length: 1, decl } : null
      }
    })
    if (current) runs.push(current)
    lanes.push(runs)
  }
  return lanes
}

/**
 * Fruchtfolge als Zeitstrahl: eine Zeile pro Parzelle, ein Balken pro
 * Kultur-Deklaration, beschriftet mit Kultur (und Sorte, falls bekannt).
 * Bleibt eine Kultur über mehrere Jahre identisch, wird ein einziger
 * durchgehender Balken gezeichnet statt einer pro Jahr. Solange keine
 * Kulturmassnahmen (Saat-/Erntedatum) erfasst sind, füllt jede Deklaration
 * ihr ganzes Jahr — sobald start_date/end_date gesetzt sind (siehe
 * schema/0003_dates.sql), werden die Balken automatisch auf den echten
 * Zeitraum verkürzt.
 */
export default function RotationTimeline({
  lineages,
  declarationsByLineage,
  onFocusMap,
  onOpenDetails,
  hints,
  precrop,
  selected,
  onToggle,
  selectedYear,
  onSelectYear,
  lockedYears,
}: Props) {
  const years = useMemo(() => {
    let min = Infinity
    let max = -Infinity
    for (const decls of declarationsByLineage.values()) {
      for (const d of decls) {
        if (d.jahr < min) min = d.jahr
        if (d.jahr > max) max = d.jahr
      }
    }
    if (!Number.isFinite(min)) return []
    const result: number[] = []
    for (let y = min; y <= max; y++) result.push(y)
    return result
  }, [declarationsByLineage])

  // beim Öffnen ans rechte Ende: die aktuellen Jahre sollen sichtbar sein (einmal, danach scrollt man selbst)
  const scroller = useRef<HTMLDivElement>(null)
  const scrolled = useRef(false)
  const hasContent = years.length > 0 && lineages.length > 0
  useEffect(() => {
    const el = scroller.current
    if (!hasContent || scrolled.current || !el) return
    scrolled.current = true
    el.scrollLeft = el.scrollWidth
  }, [hasContent])
  // gewähltes Jahr ins Bild holen, falls es ausserhalb liegt
  const selIdx = selectedYear != null ? years.indexOf(selectedYear) : -1
  useEffect(() => {
    const el = scroller.current
    if (!el || selIdx < 0) return
    const left = selIdx * YEAR_COL_WIDTH
    const visible = el.clientWidth - LABEL_COL_WIDTH
    if (left < el.scrollLeft) el.scrollLeft = left
    else if (left + YEAR_COL_WIDTH > el.scrollLeft + visible) el.scrollLeft = left + YEAR_COL_WIDTH - visible
  }, [selIdx])

  if (!hasContent) {
    return <p className="text-center text-gray-500">Keine Daten für den Zeitstrahl.</p>
  }

  const trackWidth = years.length * YEAR_COL_WIDTH
  // «Heute»-Linie: Lage im laufenden Jahr
  const now = new Date()
  const nowIdx = years.indexOf(now.getFullYear())
  const startOfYear = new Date(now.getFullYear(), 0, 1).getTime()
  const yearFraction = (now.getTime() - startOfYear) / (new Date(now.getFullYear() + 1, 0, 1).getTime() - startOfYear)
  const todayLeft = nowIdx >= 0 ? (nowIdx + yearFraction) * YEAR_COL_WIDTH : null
  const runHints = (lineageId: string, run: Run) => {
    const out = new Set<string>()
    for (let i = 0; i < run.length; i++) for (const h of hints?.get(`${lineageId}|${run.decl.jahr + i}`) ?? []) out.add(h)
    return [...out]
  }

  return (
    <div ref={scroller} className="overflow-x-auto rounded-lg bg-white shadow-sm">
      <div style={{ minWidth: LABEL_COL_WIDTH + trackWidth }}>
        <div className="flex border-b">
          <div
            className="sticky left-0 z-10 shrink-0 bg-white p-2 text-xs font-medium text-gray-500"
            style={{ width: LABEL_COL_WIDTH }}
          >
            Parzelle
          </div>
          <div className="grid flex-1" style={{ gridTemplateColumns: `repeat(${years.length}, ${YEAR_COL_WIDTH}px)` }}>
            {years.map((y) => {
              const sel = y === selectedYear
              const lock = lockedYears?.has(y) && (
                <span className="ml-0.5" title="deklariert, Import aus GELAN" aria-label="deklariert, Import aus GELAN">
                  🔒
                </span>
              )
              return onSelectYear ? (
                <button
                  key={y}
                  type="button"
                  onClick={() => onSelectYear(y)}
                  aria-pressed={sel}
                  className={`min-h-11 p-2 text-center text-xs ${sel ? 'bg-brand-50 font-semibold text-brand-800' : 'font-medium text-gray-500 active:bg-gray-100'}`}
                >
                  {y}
                  {lock}
                </button>
              ) : (
                <div key={y} className={`p-2 text-center text-xs ${sel ? 'bg-brand-50 font-semibold text-brand-800' : 'font-medium text-gray-500'}`}>
                  {y}
                  {lock}
                </div>
              )
            })}
          </div>
        </div>

        {lineages.map((lineage) => {
          const decls = declarationsByLineage.get(lineage.lineage_id) ?? []
          const lanes = computeLanes(decls, years)
          const rowHeight = Math.max(1, lanes.length) * ROW_HEIGHT

          return (
            <div key={lineage.lineage_id} className="flex border-b last:border-0">
              <div
                className="sticky left-0 z-10 flex shrink-0 items-center gap-1 bg-white p-2 text-xs font-medium text-gray-800 touch:gap-0 touch:py-0 touch:pl-0 touch:pr-1"
                style={{ width: LABEL_COL_WIDTH }}
                title={lineage.flurname ?? undefined}
              >
                {onToggle && (
                  <label className="flex shrink-0 cursor-pointer items-center touch:min-w-11 touch:justify-center">
                    <input
                      type="checkbox"
                      checked={selected?.has(lineage.lineage_id) ?? false}
                      onChange={() => onToggle(lineage.lineage_id)}
                      className="h-4 w-4 shrink-0"
                      aria-label={`${lineage.flurname ?? lineage.kultur_name_de ?? lineage.kultur_code} zum Planen auswählen`}
                    />
                  </label>
                )}
                {/* Name öffnet die Details; am Touch-Gerät ersetzt er das ☰, sonst wären die Flächen zu klein */}
                <button type="button" onClick={() => onOpenDetails(lineage)} className="min-w-0 flex-1 truncate text-left touch:pl-2">
                  {lineage.flurname ?? lineage.kultur_name_de ?? lineage.kultur_code}
                </button>
                <button
                  type="button"
                  onClick={() => onFocusMap(lineage)}
                  title="Auf Karte zeigen"
                  aria-label="Auf Karte zeigen"
                  className="rounded p-1 text-sm leading-none active:bg-gray-100 touch:min-w-12 touch:text-lg"
                >
                  🌐
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDetails(lineage)}
                  title="Details"
                  aria-label="Details"
                  className="rounded p-1 text-sm leading-none text-gray-500 active:bg-gray-100 touch:hidden"
                >
                  ☰
                </button>
              </div>
              <div
                className="relative flex-1"
                style={{
                  minHeight: rowHeight,
                  backgroundImage: `repeating-linear-gradient(to right, #f3f4f6 0, #f3f4f6 1px, transparent 1px, transparent ${YEAR_COL_WIDTH}px)`,
                }}
              >
                {selIdx >= 0 && (
                  <div className="pointer-events-none absolute bottom-0 top-0 bg-brand-50" style={{ left: selIdx * YEAR_COL_WIDTH, width: YEAR_COL_WIDTH }} />
                )}
                {todayLeft != null && (
                  <div className="pointer-events-none absolute bottom-0 top-0 z-[1] w-0.5 bg-red-500/70" style={{ left: todayLeft }} />
                )}
                {years.map((y, idx) => {
                  const p = precrop?.get(`${lineage.lineage_id}|${y}`)
                  if (!p) return null
                  // Empfehlung, kein ÖLN-Verstoss: kleiner Punkt oben rechts im Jahr
                  return (
                    <span
                      key={`vf${y}`}
                      role="img"
                      aria-label={p.text}
                      title={p.text}
                      className="absolute z-[2] h-2.5 w-2.5 rounded-full border border-white shadow"
                      style={{ left: (idx + 1) * YEAR_COL_WIDTH - 12, top: 1, backgroundColor: PRECROP_INFO.get(p.value)?.color }}
                    />
                  )
                })}
                {lanes.map((runs, laneIdx) =>
                  runs.map((run) => {
                    const warn = laneIdx === 0 ? runHints(lineage.lineage_id, run) : []
                    const planned = run.decl.source === 'plan'
                    return (
                    <div
                      key={run.key}
                      className={`absolute overflow-hidden rounded-sm px-1.5 py-0.5 ${warn.length ? 'ring-2 ring-amber-400 ring-offset-1' : ''} ${planned ? 'border-2 border-dashed border-white/80' : ''}`}
                      style={{
                        left: run.startIdx * YEAR_COL_WIDTH + 2,
                        width: run.length * YEAR_COL_WIDTH - 4,
                        top: laneIdx * ROW_HEIGHT + 2,
                        height: ROW_HEIGHT - 4,
                        backgroundColor: colorForKultur(run.decl.kultur_code),
                        opacity: planned ? 0.75 : 1,
                      }}
                      title={`${run.decl.kultur_name_de ?? run.decl.kultur_code}${run.decl.sorte ? ' · ' + run.decl.sorte : ''} (${run.decl.jahr}${run.length > 1 ? `–${run.decl.jahr + run.length - 1}` : ''}${planned ? ', geplant' : ''})${warn.length ? `\n⚠ ${warn.join('\n⚠ ')}` : ''}`}
                    >
                      <div className="truncate text-[11px] font-semibold leading-tight text-white">
                        {warn.length > 0 && '⚠ '}
                        {run.decl.kultur_name_de ?? run.decl.kultur_code}
                      </div>
                      {run.decl.sorte && (
                        <div className="truncate text-[10px] leading-tight text-white/80">{run.decl.sorte}</div>
                      )}
                    </div>
                    )
                  }),
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

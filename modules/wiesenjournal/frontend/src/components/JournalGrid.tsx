import type { AnimalCategory, DailyFarmLog, FertilizationEntry, Parcel, UsageEntry } from '../types'
import type { CategoryDay } from '@fmis/tiere/lib/outdoorAccess'
import { wirksamerAuslauf } from '../lib/auslaufWirksam'
import { PARCEL_CATEGORY_COLOR, todayIso, usageDescription, usageLegend } from '../lib/format'
import type { SortField, SortState } from '../lib/parcelSort'
import type { ParcelSummary } from '../lib/parcelSummary'
import ParcelHeaderSort from './ParcelHeaderSort'
import { SUMMARY_TOTAL_WIDTH, SummaryHeaderCells, SummaryRowCells } from './ParcelSummaryColumns'
import { useSelectedParcel } from '../hooks/useSelectedParcel'

export const LABEL_COL_WIDTH = 220
const ROW_HEIGHT = 46
const FARM_ROW_HEIGHT = 26

export interface DayIndex<T> {
  [parcelId: string]: { [date: string]: T[] }
}

// Obere Zeile der Zelle: Legenden-Buchstaben aller Nutzungen des Tages
// (wie im Papierjournal, z.B. "XW" = Kühe und Schafe, "x" = Tagweide Kühe).
function usageBadge(entries: UsageEntry[]): string | null {
  if (entries.length === 0) return null
  return entries.map(usageLegend).join('')
}

// Kürzel des Betriebs vor dem Parzellennamen (zwei Betriebe, eine Liste).
function farmPrefix(p: Parcel): string {
  return p.farm_name ? p.farm_name.slice(0, 1).toUpperCase() + ' · ' : ''
}

function shortDay(iso: string): { dow: string; dom: string; isFirstOfMonth: boolean } {
  const d = new Date(iso + 'T00:00:00')
  return {
    dow: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d.getDay()],
    dom: String(d.getDate()),
    isFirstOfMonth: d.getDate() === 1,
  }
}

function monthLabel(iso: string): string {
  const d = new Date(iso + 'T00:00:00')
  return d.toLocaleDateString('de-CH', { month: 'short' })
}

/** Tag der angetippten Zelle (data-tag). Ein Klick-Handler je Zeile statt eines Knopfs je Zelle: das Raster einer
 * Saison hätte sonst Zehntausende Knöpfe (Parzellen × 365 Tage) und baut am Handy spürbar langsam auf. */
function cellDate(e: React.MouseEvent): string | null {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-tag]')
  return el && e.currentTarget.contains(el) ? (el.dataset.tag ?? null) : null
}

function isWeekend(iso: string): boolean {
  const dow = new Date(iso + 'T00:00:00').getDay()
  return dow === 0 || dow === 6
}

interface Props {
  parcels: Parcel[]
  days: string[]
  usageByDay: DayIndex<UsageEntry>
  fertByDay: DayIndex<FertilizationEntry>
  dailyLogByDate: Record<string, DailyFarmLog>
  /** Auslauf je Kategorie aus den Herdengruppen (lib/outdoorAccess.ts) */
  herdAccessByDate?: Record<string, Map<AnimalCategory, CategoryDay>>
  onCellClick: (parcel: Parcel, date: string) => void
  onFarmCellClick: (date: string) => void
  onOpenParcelSheet: (parcel: Parcel) => void
  onFocusMap: (parcel: Parcel) => void
  cellWidth?: number
  scrollRef?: (node: HTMLDivElement | null) => void
  stickyTop?: number
  sort: SortState
  onSort: (field: SortField) => void
  showSummary?: boolean
  summary?: Record<string, ParcelSummary>
}

export default function JournalGrid({
  parcels,
  days,
  usageByDay,
  fertByDay,
  dailyLogByDate,
  herdAccessByDate = {},
  onCellClick,
  onFarmCellClick,
  onOpenParcelSheet,
  onFocusMap,
  cellWidth = 34,
  scrollRef,
  stickyTop = 0,
  sort,
  onSort,
  showSummary = false,
  summary,
}: Props) {
  const CELL_WIDTH = cellWidth
  const trackWidth = days.length * CELL_WIDTH
  const today = todayIso()
  // Markierung bleibt bestehen, bis die Zeile wieder abgewählt wird — auch
  // über einen Abstecher zur Karte (Globus) und zurück, siehe
  // hooks/useSelectedParcel.ts.
  const { selectedId, toggle: toggleSelected, select: selectParcel } = useSelectedParcel()

  return (
    <div
      ref={scrollRef}
      className="tipp-dicht overflow-auto rounded-lg bg-white shadow-sm"
      style={{ maxHeight: `calc(100vh - ${stickyTop + 170}px)`, scrollSnapType: 'x proximity' }}
    >
      <div style={{ minWidth: LABEL_COL_WIDTH + trackWidth + (showSummary ? SUMMARY_TOTAL_WIDTH : 0) }}>
        {/* Monats-/Tages-Header — sticky innerhalb DIESES Containers: der
            Container scrollt selbst in beide Richtungen (fixe Höhe), ein
            sticky relativ zur Seite ginge nicht, weil overflow-x:auto den
            Container unweigerlich zum nächsten Sticky-Bezugspunkt macht,
            auch für "top" (am 2026-09-30 so herausgefunden: top blieb als
            reiner Versatz hängen statt beim Scrollen zu greifen). */}
        <div className="sticky top-0 z-30 flex border-b bg-white">
          <div className="sticky left-0 z-20 flex shrink-0 items-center bg-white px-1.5 py-2" style={{ width: LABEL_COL_WIDTH }}>
            <ParcelHeaderSort sort={sort} onSort={onSort} />
          </div>
          <div className="flex">
            {days.map((d) => {
              const { dow, dom, isFirstOfMonth } = shortDay(d)
              return (
                <div
                  key={d}
                  className={`shrink-0 pt-1 text-center text-[10px] leading-tight text-gray-500 ${
                    isFirstOfMonth ? 'border-l-2 border-gray-300' : 'border-l border-gray-100'
                  } ${d === today ? 'bg-yellow-300/70 font-bold text-gray-700' : isWeekend(d) ? 'bg-gray-100' : ''}`}
                  style={{ width: CELL_WIDTH, scrollSnapAlign: isFirstOfMonth ? 'start' : undefined }}
                >
                  {isFirstOfMonth && <div className="font-semibold text-gray-600">{monthLabel(d)}</div>}
                  <div>{dow}</div>
                  <div>{dom}</div>
                </div>
              )
            })}
          </div>
          {showSummary && <SummaryHeaderCells />}
        </div>

        {/* Parzellen-Zeilen */}
        {parcels.map((p) => {
          const isSelected = selectedId === p.id
          return (
          <div key={p.id} className={`flex border-b ${isSelected ? 'bg-teal-50' : p.category === 'acker' ? 'bg-amber-50/40' : ''}`}>
            <div
              className={`sticky left-0 z-10 flex shrink-0 cursor-pointer items-center gap-1 p-2 text-xs font-medium text-gray-800 hover:bg-brand-50/60 active:bg-brand-50 ${
                isSelected ? 'bg-teal-100 ring-2 ring-inset ring-teal-500' : p.category === 'acker' ? 'bg-amber-50' : 'bg-white'
              }`}
              style={{ width: LABEL_COL_WIDTH, height: ROW_HEIGHT }}
              onClick={() => {
                toggleSelected(p.id)
                onOpenParcelSheet(p)
              }}
              title="Parzellenblatt öffnen (Nutzungen, Düngungen) · markiert die Zeile"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: PARCEL_CATEGORY_COLOR[p.category] ?? '#6b7280' }}
                title={p.kultur_name_de ?? p.category}
              />
              <span className="min-w-0 flex-1 truncate" title={`${p.name}${p.kultur_name_de ? ' · ' + p.kultur_name_de : ''}`}>
                <span className="text-gray-500">{farmPrefix(p)}</span>
                {p.name}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  selectParcel(p.id)
                  onFocusMap(p)
                }}
                title="Auf Karte zeigen"
                aria-label="Auf Karte zeigen"
                className="rounded p-1 text-sm leading-none active:bg-gray-100 touch:-my-2 touch:min-w-11 touch:self-stretch touch:text-lg"
              >
                🌐
              </button>
              <span className="rounded p-1 text-sm leading-none text-gray-500" aria-hidden="true">
                📋
              </span>
            </div>
            <div
              className="flex cursor-pointer"
              onClick={(e) => {
                const d = cellDate(e)
                if (d) onCellClick(p, d)
              }}
            >
              {days.map((d) => {
                const usage = usageByDay[p.id]?.[d] ?? []
                const fert = fertByDay[p.id]?.[d] ?? []
                const badge = usageBadge(usage)
                const title = [
                  ...usage.map(usageDescription),
                  ...fert.map((f) => `${f.duengung_code}${f.amount != null ? ` ${f.amount} ${f.unit}` : ''}`),
                ].join('\n')
                const { isFirstOfMonth } = shortDay(d)
                const cls = `flex shrink-0 flex-col items-center justify-center overflow-hidden hover:bg-brand-50 ${
                  isFirstOfMonth ? 'border-l-2 border-gray-300' : 'border-l border-gray-100'
                } ${d === today ? 'bg-yellow-200/60' : isWeekend(d) ? 'bg-gray-50' : ''}`
                const style = { width: CELL_WIDTH, height: ROW_HEIGHT }
                // Leere Zelle: kein eigener Knopf (Klick geht über die Zeile, siehe cellDate)
                if (!badge && fert.length === 0) return <div key={d} data-tag={d} className={cls} style={style} />
                return (
                  <button key={d} type="button" data-tag={d} title={title || undefined} aria-label={`${p.name}, ${d}: ${title}`} className={cls} style={style}>
                    {badge && (
                      <span className={`font-bold leading-tight text-brand-700 ${badge.length > 2 ? 'text-[10px]' : 'text-[11px]'}`}>
                        {badge}
                      </span>
                    )}
                    {fert.length > 0 && (
                      <span className="mt-0.5 max-w-full truncate text-[8px] font-semibold leading-tight text-amber-700">
                        {fert.map((f) => (f.amount != null ? `${f.duengung_code} ${f.amount}` : f.duengung_code)).join(' ')}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
            {showSummary && <SummaryRowCells summary={summary?.[p.id]} height={ROW_HEIGHT} tinted={p.category === 'acker'} />}
          </div>
          )
        })}

        {/* Betriebsweite Tagesmeldung */}
        {(
          [
            { key: 'laufhof_kuehe', label: 'Laufhof Kühe' },
            { key: 'laufhof_rinder', label: 'Laufhof Rinder' },
            { key: 'laufhof_kaelber', label: 'Laufhof Kälber' },
            { key: 'laufhof_galtkuehe', label: 'Laufhof Galtkühe' },
            { key: 'laufhof_schafe', label: 'Laufhof Schafe' },
            { key: 'laufhof_legehennen', label: 'Laufhof Legehennen' },
            { key: 'wetter_code', label: 'Wetter' },
            { key: 'niederschlag_mm', label: 'Niederschlag' },
            { key: 'mond_phase', label: 'Mond' },
          ] as const
        ).map((row) => (
          <div key={row.key} className="flex border-b bg-gray-50/50">
            <div
              className="sticky left-0 z-10 flex shrink-0 items-center bg-gray-50 p-2 text-[11px] font-medium text-gray-600"
              style={{ width: LABEL_COL_WIDTH, height: FARM_ROW_HEIGHT }}
            >
              {row.label}
            </div>
            <div
              className="flex cursor-pointer"
              onClick={(e) => {
                const d = cellDate(e)
                if (d) onFarmCellClick(d)
              }}
            >
              {days.map((d) => {
                const log = dailyLogByDate[d]
                let content: string | null = null
                // Laufhof: wirksamer Wert aus Tiergruppen oder Tagesjournal (lib/auslaufWirksam.ts)
                const auslauf = row.key.startsWith('laufhof_')
                  ? wirksamerAuslauf(d, herdAccessByDate[d]?.get(row.key.slice(8) as AnimalCategory), log?.[row.key as keyof DailyFarmLog])
                  : null
                if (auslauf) content = auslauf.wert
                else if (log) {
                  const v = log[row.key as keyof DailyFarmLog]
                  if (v != null) content = String(v)
                }
                const ausGruppen = auslauf?.quelle === 'gruppen'
                // Automatisch vom (künftigen) Geodatenserver übernommene
                // Werte kursiv andeuten — lokale Eingabe (Standard) bleibt
                // normal; siehe DailyLogEditor.tsx.
                const fromGeodata = (row.key === 'wetter_code' || row.key === 'niederschlag_mm') && log?.wetter_quelle === 'geodaten'
                const cls = `shrink-0 border-l border-gray-100 text-center text-[10px] ${ausGruppen ? `italic ${auslauf?.teilmenge ? 'text-amber-700' : 'text-gray-500'}` : 'text-gray-600'} hover:bg-brand-50 ${fromGeodata ? 'italic text-sky-700' : ''}`
                const style = { width: CELL_WIDTH, height: FARM_ROW_HEIGHT }
                // Leere Zelle: kein eigener Knopf (Klick geht über die Zeile)
                if (content == null || content === '') return <div key={d} data-tag={d} className={cls} style={style} />
                return (
                  <button
                    key={d}
                    type="button"
                    data-tag={d}
                    title={fromGeodata ? 'Automatisch vom Geodatenserver' : ausGruppen ? (auslauf?.titel ?? undefined) : undefined}
                    className={cls}
                    style={style}
                  >
                    {content}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

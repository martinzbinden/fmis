import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import { useQuery } from '../hooks/useQuery'
import { softDeleteRow, upsertRow } from '../db/write'
import { useHasPermission } from '@fmis/core/AuthContext'
import { fmtArea, num } from '../lib/format'
import { classifyKultur, isGeholz, KULTUR_CATEGORY_LABEL, type KulturCategory } from '../lib/kulturCategory'
import RotationTimeline from '../components/RotationTimeline'
import RotationMonths from '../components/RotationMonths'
import RotationPrint from '../components/RotationPrint'
import Modal from '../components/Modal'
import OelnCheck from '../components/OelnCheck'
import PlanDialog, { type CropOption } from '../components/PlanDialog'
import PrecropMatrix from '../components/PrecropMatrix'
import { checkYear, FRUCHTFOLGE_QUELLEN, parcelHints, type MainCrop, type PauseHint } from '../lib/rotationRules'
import { isPrecropWarning, PRECROP_INFO, precropNotes, type PrecropNote, type PrecropValue } from '../lib/precropValues'
import { declarationYears, effectiveDeclarations, isSupersededPlan, lockedYears, lockKey, pickYear } from '../lib/rotationYears'
import { reportCsv, rotationReport } from '../lib/rotationReport'
import { CSV_TYPE, downloadFile } from '@fmis/core/download'
import type { FieldDeclaration, FieldLineageSummary } from '../types'
import NumberInput from '@fmis/core/NumberInput'
import { errorText, notifyError } from '@fmis/core/toast'
import { undoAction } from '@fmis/core/undo'
import PageTitle from '@fmis/core/PageTitle'

const FILTERS: ('alle' | KulturCategory)[] = ['alle', 'acker', 'futter']
const FILTER_LABEL: Record<'alle' | KulturCategory, string> = {
  alle: 'Alle',
  acker: KULTUR_CATEGORY_LABEL.acker,
  futter: KULTUR_CATEGORY_LABEL.futter,
  andere: KULTUR_CATEGORY_LABEL.andere,
}

const SOURCE_LABEL: Record<FieldDeclaration['source'], string> = {
  import: 'Import',
  plan: 'Geplant',
}

async function loadLineages(pg: PGlite): Promise<FieldLineageSummary[]> {
  const { rows } = await pg.query<FieldLineageSummary>(
    `select * from v_field_lineage_summary order by flurname nulls last, kultur_name_de`,
  )
  return rows
}

// pglite liefert date-Spalten als Date (UTC-Mitternacht): hier einheitlich YYYY-MM-DD
const isoDate = (v: unknown): string | null => (v == null || v === '' ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))

async function loadDeclarations(pg: PGlite): Promise<FieldDeclaration[]> {
  const { rows } = await pg.query<FieldDeclaration>(
    `select * from field_declarations where deleted_at is null order by jahr desc, sequence_in_year`,
  )
  return rows.map((r) => ({ ...r, area_a: num(r.area_a), start_date: isoDate(r.start_date), end_date: isoDate(r.end_date) }))
}

/** Parzelle unter dem Filter sichtbar? Standard: alle Kategorien, ohne Gehölze. */
function passesFilter(l: FieldLineageSummary, filter: 'alle' | KulturCategory, showGeholz: boolean): boolean {
  if (filter !== 'alle' && classifyKultur(l.kultur_code) !== filter) return false
  if (!showGeholz && isGeholz(l.kultur_code)) return false
  return true
}

const fmtDay = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('de-CH') : '')


async function loadFarms(pg: PGlite): Promise<Map<string, string>> {
  const { rows } = await pg.query<{ id: string; name: string }>('select id, name from farms where deleted_at is null')
  return new Map(rows.map((r) => [r.id, r.name]))
}

export default function Rotation() {
  // Kultur planen schreibt — ohne Recht (Rolle Mitarbeit) nur ansehen
  const canWrite = useHasPermission('fields:fields:write')
  const navigate = useNavigate()
  const { data: lineages } = useQuery(loadLineages)
  const { data: allDeclarations, refresh } = useQuery(loadDeclarations)
  const { data: farmNames } = useQuery(loadFarms)
  const [params, setParams] = useSearchParams()
  const setParam = (key: string, value: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value == null) next.delete(key)
        else next.set(key, value)
        return next
      },
      { replace: true },
    )
  const view = params.get('ansicht') === 'monate' ? 'monate' : 'jahre'
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [planning, setPlanning] = useState(false)
  const [filter, setFilter] = useState<'alle' | KulturCategory>('alle')
  const [showGeholz, setShowGeholz] = useState(false)
  const [detailsLineage, setDetailsLineage] = useState<FieldLineageSummary | null>(null)
  const [editingPlan, setEditingPlan] = useState<FieldDeclaration | null>(null)
  const [showMatrix, setShowMatrix] = useState(false)
  const [editingDates, setEditingDates] = useState<string | null>(null)

  // Deklarierte Jahre (Import aus GELAN) je Betrieb: Planungen darin sind überholt und zählen
  // nirgends mehr (lib/rotationYears.ts) — zentral hier weggefiltert, vor allen Auswertungen
  const locked = useMemo(() => lockedYears(allDeclarations ?? []), [allDeclarations])
  const declarations = useMemo(() => (allDeclarations ? effectiveDeclarations(allDeclarations, locked) : undefined), [allDeclarations, locked])

  const groupByLineage = (rows: FieldDeclaration[] | undefined) => {
    const map = new Map<string, FieldDeclaration[]>()
    for (const d of rows ?? []) {
      const list = map.get(d.lineage_id) ?? []
      list.push(d)
      map.set(d.lineage_id, list)
    }
    return map
  }
  const byLineage = useMemo(() => groupByLineage(declarations), [declarations])
  // fürs Detailfenster: auch überholte Planungen (zum Löschen)
  const byLineageAll = useMemo(() => groupByLineage(allDeclarations), [allDeclarations])

  // gewähltes Jahr (?jahr=), Vorgabe laufendes Jahr bzw. jüngstes mit Daten
  const years = useMemo(() => declarationYears(declarations ?? []), [declarations])
  const year = pickYear(years, params.get('jahr'))
  const selectYear = (y: number) => setParam('jahr', String(y))
  // Jahre, die für alle Betriebe mit Daten im Jahr deklariert sind: 🔒 im Zeitstrahl
  const lockedHeader = useMemo(() => {
    const farmsByYear = new Map<number, Set<string>>()
    for (const d of declarations ?? []) farmsByYear.set(d.jahr, (farmsByYear.get(d.jahr) ?? new Set()).add(d.farm_id))
    return new Set([...farmsByYear].filter(([y, fs]) => [...fs].every((f) => locked.has(lockKey(f, y)))).map(([y]) => y))
  }, [declarations, locked])

  // Filtert nach der Kultur der jüngsten Deklaration je Parzelle (die
  // v_field_lineage_summary-Zeile selbst) — eine Parzelle kann über die
  // Jahre zwischen Acker- und Futternutzung wechseln, "Alle" zeigt
  // trotzdem immer die volle Historie inkl. früherer Nutzungsarten.
  // Gehölze (Obst-/Nussbäume, Hecken, Wald) sind standardmässig ausgeblendet,
  // da sie nicht rotieren und den Zeitstrahl sonst zumüllen — eigener
  // Umschalter, unabhängig vom Acker-/Futterfläche-Filter.
  const filteredLineages = useMemo(() => (lineages ?? []).filter((l) => passesFilter(l, filter, showGeholz)), [lineages, filter, showGeholz])
  // Gehölze ausgeblendet ist der Standard; gezählt werden Parzellen, die erst der abweichende Filter ausblendet
  const filterActive = filter !== 'alle' || showGeholz
  const hiddenByFilter = useMemo(
    () => (lineages ?? []).filter((l) => passesFilter(l, 'alle', false) && !passesFilter(l, filter, showGeholz)).length,
    [lineages, filter, showGeholz],
  )

  // ÖLN-Fruchtfolge nach KIP (lib/rotationRules.ts): je Betrieb und Jahr Variante 2, je Parzelle
  // die Anbaupausen (Variante 1); dazu Vorfruchtwerte nach AGRIDEA (lib/precropValues.ts)
  const mainCrops = useMemo<MainCrop[]>(() => (declarations ?? []).map((d) => ({ ...d })), [declarations])
  const pauseHints = useMemo(() => parcelHints(mainCrops), [mainCrops])
  const oeln = useMemo(() => {
    // ÖLN gilt je Betrieb; Zeilen ohne bekannten Betrieb (alter Stand auf dem Gerät) zählen nicht
    const farmIds = [...new Set(mainCrops.map((c) => c.farm_id))].filter((id) => farmNames?.has(id))
    return farmIds
      .map((id) => {
        const crops = mainCrops.filter((c) => c.farm_id === id)
        const years = [...new Set(crops.map((c) => c.jahr))].sort((a, b) => b - a)
        return { id, name: farmNames?.get(id) ?? '', checks: years.map((y) => checkYear(y, crops, pauseHints)).filter((c) => c.arableHa > 0) }
      })
      .filter((f) => f.checks.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name, 'de'))
  }, [mainCrops, farmNames, pauseHints])
  const plannedYears = useMemo(() => new Set((declarations ?? []).filter((d) => d.source === 'plan').map((d) => lockKey(d.farm_id, d.jahr))), [declarations])
  const hints = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const h of pauseHints) {
      const k = `${h.lineage_id}|${h.jahr}`
      m.set(k, [...(m.get(k) ?? []), h.text])
    }
    return m
  }, [pauseHints])
  const precropAll = useMemo(() => precropNotes(mainCrops), [mainCrops])
  const precrop = useMemo(() => {
    const m = new Map<string, { value: PrecropValue; text: string }>()
    for (const n of precropAll) if (isPrecropWarning(n.result)) m.set(`${n.lineage_id}|${n.jahr}`, { value: n.result.value!, text: n.text })
    return m
  }, [precropAll])
  const parcelName = useMemo(() => {
    const names = new Map((lineages ?? []).map((l) => [l.lineage_id, l.flurname ?? l.kultur_name_de ?? l.kultur_code]))
    return (id: string) => names.get(id) ?? 'Parzelle'
  }, [lineages])
  const toggle = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  // Fruchtfolgerapport (CSV und Druck) zum gewählten Jahr, nach dem Filter der Seite
  const report = useMemo(
    () =>
      year == null || !declarations
        ? null
        : rotationReport({ year, lineages: filteredLineages, declarations, farmNames: farmNames ?? new Map(), pauseHints, precrop: precropAll }),
    [year, filteredLineages, declarations, farmNames, pauseHints, precropAll],
  )
  const exportCsv = () => {
    if (report) downloadFile(`fruchtfolge-${report.year}.csv`, reportCsv(report), CSV_TYPE)
  }

  // Kultur-Auswahl wächst organisch mit jedem Import — kein separates
  // Katalog-Schema nötig (siehe Plan).
  const cropOptions = useMemo<CropOption[]>(() => {
    const map = new Map<string, string>()
    for (const d of declarations ?? []) {
      if (!map.has(d.kultur_code)) map.set(d.kultur_code, d.kultur_name_de ?? d.kultur_code)
    }
    return [...map.entries()].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name))
  }, [declarations])

  if (lineages && lineages.length === 0) {
    return (
      <div className="p-6 text-center text-gray-500">
        Noch keine Parzellen — zuerst unter "Karte" Raumdaten importieren.
      </div>
    )
  }

  const detailsRows = detailsLineage ? (byLineageAll.get(detailsLineage.lineage_id) ?? []) : []
  const yearIdx = year != null ? years.indexOf(year) : -1
  const btn = 'min-h-11 rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-700 shadow-sm active:bg-gray-50 disabled:opacity-40'

  return (
    <div className="mx-auto max-w-3xl space-y-3 p-4 pb-24">
      <PageTitle icon="fruchtfolge">Fruchtfolge</PageTitle>

      {year != null && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg bg-white shadow-sm">
            <button
              type="button"
              onClick={() => selectYear(years[yearIdx - 1])}
              disabled={yearIdx <= 0}
              className="min-h-11 min-w-11 rounded-l-lg text-xl text-gray-700 active:bg-gray-100 disabled:opacity-30"
              aria-label="Jahr zurück"
            >
              ‹
            </button>
            <select
              value={year}
              onChange={(e) => selectYear(Number(e.target.value))}
              className="min-h-11 bg-transparent px-1 text-base font-semibold text-gray-800"
              aria-label="Jahr"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                  {lockedHeader.has(y) ? ' 🔒' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => selectYear(years[yearIdx + 1])}
              disabled={yearIdx < 0 || yearIdx >= years.length - 1}
              className="min-h-11 min-w-11 rounded-r-lg text-xl text-gray-700 active:bg-gray-100 disabled:opacity-30"
              aria-label="Jahr vor"
            >
              ›
            </button>
          </div>
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={exportCsv} disabled={!report || report.farms.length === 0} className={btn} title="Fruchtfolgerapport als CSV (Excel)">
              Rapport CSV
            </button>
            <button type="button" onClick={() => window.print()} disabled={!report || report.farms.length === 0} className={btn} title="Fruchtfolgerapport drucken oder als PDF speichern">
              Rapport drucken
            </button>
          </div>
        </div>
      )}
      {report && (
        <RotationPrint
          report={report}
          checks={new Map(oeln.map((f) => [f.id, f.checks.find((c) => c.jahr === report.year)]))}
          filterLabel={filterActive ? `Filter: ${FILTER_LABEL[filter]}${showGeholz ? ', mit Gehölzen' : ''}` : null}
        />
      )}

      <details className="rounded-lg bg-white text-sm shadow-sm">
        <summary className="min-h-11 cursor-pointer select-none px-3 py-3 text-gray-700">
          <span className="font-semibold">Grundlagen</span>
          <span className="ml-2 text-xs text-gray-500">KIP-Richtlinien ÖLN, AGRIDEA-Fruchtfolgewerte (PDF)</span>
        </summary>
        <ul className="border-t px-3 py-1">
          {FRUCHTFOLGE_QUELLEN.map((q) => (
            <li key={q.url}>
              <a href={q.url} target="_blank" rel="noopener noreferrer" className="flex min-h-11 flex-col justify-center py-1 text-brand-700">
                <span className="underline">{q.title} ↗</span>
                <span className="text-xs text-gray-500">
                  {q.publisher}, {q.stand}
                </span>
              </a>
            </li>
          ))}
        </ul>
      </details>

      <OelnCheck farms={oeln} year={year} plannedYears={plannedYears} lockedYears={locked} parcelName={parcelName} />

      <details className="rounded-lg bg-white shadow-sm" onToggle={(e) => setShowMatrix((e.target as HTMLDetailsElement).open)}>
        <summary className="min-h-11 cursor-pointer select-none px-3 py-3 text-sm font-semibold text-gray-700">Vorfruchtwerte (Tabelle)</summary>
        {showMatrix && (
          <div className="border-t px-3 py-2">
            <PrecropMatrix />
          </div>
        )}
      </details>

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${
              filter === f ? 'bg-brand-700 text-white' : 'bg-white text-gray-600 shadow-sm'
            }`}
          >
            {FILTER_LABEL[f]}
          </button>
        ))}
        <label className="ml-1 flex items-center gap-1.5 text-sm text-gray-600">
          <input
            type="checkbox"
            checked={showGeholz}
            onChange={(e) => setShowGeholz(e.target.checked)}
          />
          Gehölze (Obst, Hecken, Wald)
        </label>
        <span className="ml-auto text-xs">
          {filterActive ? (
            <span className="text-gray-700">
              Filter aktiv
              {hiddenByFilter > 0 && ` · ${hiddenByFilter} ${hiddenByFilter === 1 ? 'Parzelle' : 'Parzellen'} ausgeblendet`}
              {' · '}
              <button
                type="button"
                onClick={() => {
                  setFilter('alle')
                  setShowGeholz(false)
                }}
                className="min-h-11 font-medium text-brand-700 underline"
              >
                zurücksetzen
              </button>
            </span>
          ) : (
            <span className="text-gray-400">Filter inaktiv</span>
          )}
        </span>
      </div>

      {filteredLineages.length === 0 ? (
        <p className="text-center text-gray-500">Keine Parzellen für diesen Filter.</p>
      ) : (
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-gray-500">Zeitstrahl</h2>
              <div className="inline-flex rounded-lg bg-gray-200 p-0.5" role="tablist" aria-label="Ansicht">
                {(['jahre', 'monate'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    role="tab"
                    aria-selected={view === v}
                    onClick={() => setParam('ansicht', v === 'monate' ? 'monate' : null)}
                    className={`min-h-11 rounded-md px-3 text-sm font-medium ${view === v ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600'}`}
                  >
                    {v === 'jahre' ? 'Jahre' : 'Monate'}
                  </button>
                ))}
              </div>
            </div>
            <span className="text-xs text-gray-500">
              <span className="text-red-600">|</span> heute ·{' '}
              {view === 'monate' && (
                <>
                  voll = Saat/Ernte erfasst · schraffiert = üblicher Zeitraum (Annahme) ·{' '}
                </>
              )}
              gestrichelt = geplant · <span className="text-amber-700">⚠</span> Anbaupause ·{' '}
              <span className="inline-block h-2 w-2 rounded-full bg-[#f89a97] align-middle" /> Vorfrucht schlecht
              {view === 'jahre' && <> · 🔒 deklariert</>}
            </span>
          </div>
          {canWrite && (
            <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] z-20 mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-white/95 p-2 text-sm shadow-sm">
              {selected.size === 0 ? (
                <span className="text-gray-500">Parzellen ankreuzen, um gemeinsam zu planen.</span>
              ) : (
                <>
                  <button type="button" onClick={() => setPlanning(true)} className="min-h-11 rounded-lg bg-brand-700 px-3 font-semibold text-white">
                    {selected.size} {selected.size === 1 ? 'Parzelle' : 'Parzellen'} planen…
                  </button>
                  <button type="button" onClick={() => setSelected(new Set())} className="min-h-11 px-2 text-gray-600">
                    Auswahl aufheben
                  </button>
                </>
              )}
            </div>
          )}
          {view === 'monate' && year != null ? (
            <RotationMonths
              year={year}
              lineages={filteredLineages}
              declarationsByLineage={byLineage}
              hints={hints}
              precrop={precrop}
              selected={canWrite ? selected : undefined}
              onToggle={canWrite ? toggle : undefined}
              onOpenDetails={(lineage) => setDetailsLineage(lineage)}
            />
          ) : (
            <RotationTimeline
              lineages={filteredLineages}
              declarationsByLineage={byLineage}
              hints={hints}
              precrop={precrop}
              selected={canWrite ? selected : undefined}
              onToggle={canWrite ? toggle : undefined}
              selectedYear={year}
              onSelectYear={selectYear}
              lockedYears={lockedHeader}
              onFocusMap={(lineage) =>
                navigate('/fields', { state: { focusLineageId: lineage.lineage_id, focusJahr: lineage.latest_jahr } })
              }
              onOpenDetails={(lineage) => setDetailsLineage(lineage)}
            />
          )}
        </div>
      )}

      {planning && (
        <PlanDialog
          lineages={(lineages ?? []).filter((l) => selected.has(l.lineage_id))}
          byLineage={byLineage}
          allCrops={mainCrops}
          cropOptions={cropOptions}
          locked={locked}
          onClose={(saved) => {
            setPlanning(false)
            if (saved) setSelected(new Set())
          }}
        />
      )}

      {detailsLineage && editingPlan && (
        <PlanDialog
          lineages={[detailsLineage]}
          byLineage={byLineage}
          allCrops={mainCrops}
          cropOptions={cropOptions}
          initial={editingPlan}
          locked={locked}
          onClose={() => setEditingPlan(null)}
        />
      )}

      {detailsLineage && !editingPlan && (
        <Modal
          title={detailsLineage.flurname ?? detailsLineage.kultur_name_de ?? detailsLineage.kultur_code}
          onClose={() => {
            setDetailsLineage(null)
            setEditingDates(null)
          }}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="py-1 pr-2 font-medium">Jahr</th>
                  <th className="py-1 pr-2 font-medium">Kultur</th>
                  <th className="py-1 pr-2 font-medium">Sorte</th>
                  <th className="py-1 pr-2 font-medium">Fläche</th>
                  <th className="py-1 font-medium">Quelle</th>
                </tr>
              </thead>
              <tbody>
                {detailsRows.map((r) => (
                  <DeclarationRow
                    key={r.id}
                    row={r}
                    superseded={isSupersededPlan(r, locked)}
                    canWrite={canWrite}
                    editing={editingDates === r.id}
                    onEditDates={(on) => setEditingDates(on ? r.id : null)}
                    onEditPlan={() => setEditingPlan(r)}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <ParcelNotes
            pause={pauseHints.filter((h) => h.lineage_id === detailsLineage.lineage_id)}
            precrop={precropAll.filter((n) => n.lineage_id === detailsLineage.lineage_id)}
          />
          {canWrite && (
            <PlanForm
              lineage={detailsLineage}
              latestDeclaration={detailsRows[0]}
              existingYears={detailsRows.map((r) => r.jahr)}
              cropOptions={cropOptions}
              isLocked={(y) => locked.has(lockKey(detailsLineage.farm_id, y))}
              onPlanned={refresh}
            />
          )}
        </Modal>
      )}
    </div>
  )
}

const ICON_BTN = 'grid h-11 w-11 shrink-0 place-items-center rounded-lg border-2 text-lg font-bold'

/** Zeile im Detailfenster: Kultur mit Saat/Ernte, Stift für Saat/Ernte (auch Import-Zeilen), bei Planungen
 * Ändern und Löschen. Überholte Planungen (Jahr deklariert) lassen sich nur noch löschen. */
function DeclarationRow({
  row: r,
  superseded,
  canWrite,
  editing,
  onEditDates,
  onEditPlan,
}: {
  row: FieldDeclaration
  superseded: boolean
  canWrite: boolean
  editing: boolean
  onEditDates: (on: boolean) => void
  onEditPlan: () => void
}) {
  const name = r.kultur_name_de ?? r.kultur_code
  const dates = r.start_date || r.end_date ? `Saat ${fmtDay(r.start_date) || '–'} · Ernte ${fmtDay(r.end_date) || '–'}` : null
  return (
    <>
      <tr className="border-t">
        <td className="py-1 pr-2 text-gray-600">
          {r.jahr}
          {r.sequence_in_year > 1 ? ` (${r.sequence_in_year}.)` : ''}
        </td>
        <td className="py-1 pr-2 text-gray-800">
          <span className={superseded ? 'text-gray-400 line-through' : ''}>{name}</span>
          {dates && <span className="block text-xs text-gray-500">{dates}</span>}
        </td>
        <td className="py-1 pr-2 text-gray-600">{r.sorte ?? '–'}</td>
        <td className="py-1 pr-2 text-gray-600">{fmtArea(r.area_a)}</td>
        <td className="whitespace-nowrap py-1 text-gray-500">
          {superseded ? (
            <span className="text-amber-800" title="Jahr deklariert (Import aus GELAN): der Import gilt, diese Planung zählt nicht mehr">
              🔒 überholt
            </span>
          ) : (
            SOURCE_LABEL[r.source]
          )}
          {canWrite && !superseded && !editing && (
            <button
              type="button"
              onClick={() => onEditDates(true)}
              className="ml-1 inline-grid min-h-11 min-w-11 place-items-center rounded-lg text-base active:bg-gray-100"
              aria-label={`Saat und Ernte ${r.jahr} erfassen`}
              title="Saat und Ernte erfassen"
            >
              ✏️
            </button>
          )}
          {canWrite && r.source === 'plan' && !superseded && (
            <button type="button" onClick={onEditPlan} className="ml-1 min-h-11 rounded-lg border border-gray-300 px-2 text-xs text-gray-700 touch:ml-2" aria-label={`Planung ${r.jahr} ändern`}>
              Ändern
            </button>
          )}
          {canWrite && r.source === 'plan' && (
            <button
              type="button"
              onClick={() =>
                void undoAction(`Planung gelöscht: ${name} ${r.jahr}`, () => softDeleteRow('field_declarations', r.id)).catch((e) => notifyError(errorText(e)))
              }
              className="ml-1 inline-grid min-h-11 min-w-11 place-items-center rounded-lg text-lg text-red-700 active:bg-red-50 touch:ml-4"
              aria-label={`Planung ${r.jahr} löschen`}
            >
              ×
            </button>
          )}
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={5} className="pb-2">
            <DatesEditor row={r} onDone={() => onEditDates(false)} />
          </td>
        </tr>
      )}
    </>
  )
}

/** Saat und Ernte einer Deklaration erfassen (start_date/end_date); ✕ verwirft, ✓ speichert. */
function DatesEditor({ row, onDone }: { row: FieldDeclaration; onDone: () => void }) {
  const [start, setStart] = useState(row.start_date ?? '')
  const [end, setEnd] = useState(row.end_date ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    if (start && end && end < start) {
      setError('Ernte liegt vor der Saat.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await undoAction(`Saat/Ernte: ${row.kultur_name_de ?? row.kultur_code} ${row.jahr}`, () =>
        upsertRow('field_declarations', { id: row.id, start_date: start || null, end_date: end || null }),
      )
      onDone()
    } catch (e) {
      setError(errorText(e, 'Speichern fehlgeschlagen'))
    } finally {
      setBusy(false)
    }
  }
  const input = 'mt-1 min-h-11 w-full rounded border border-gray-300 px-2 text-base'
  return (
    <div className="rounded-lg bg-gray-50 p-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[8.5rem] flex-1 text-xs text-gray-600">
          Saat
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className={input} />
        </label>
        <label className="min-w-[8.5rem] flex-1 text-xs text-gray-600">
          Ernte
          <input type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} className={input} />
        </label>
        <div className="flex gap-1 touch:gap-2">
          <button type="button" onClick={onDone} className={`${ICON_BTN} border-gray-400 text-gray-700`} aria-label="Abbrechen" title="Abbrechen">
            ✕
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void save()}
            className={`${ICON_BTN} border-brand-700 bg-brand-700 text-white disabled:opacity-50`}
            aria-label="Speichern"
            title="Speichern"
          >
            ✓
          </button>
        </div>
      </div>
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  )
}

/** Hinweise zu einer Parzelle: Anbaupausen (KIP Variante 1) und Vorfruchtwerte (AGRIDEA) je Jahr. */
function ParcelNotes({ pause, precrop }: { pause: PauseHint[]; precrop: PrecropNote[] }) {
  const years = [...new Set([...pause.map((h) => h.jahr), ...precrop.map((n) => n.jahr)])].sort((a, b) => b - a)
  if (years.length === 0) return null
  return (
    <div className="mt-3 space-y-1 text-xs">
      <div className="font-semibold text-gray-700">Fruchtfolge-Hinweise</div>
      {years.map((y) => (
        <div key={y} className="flex gap-2">
          <span className="w-10 shrink-0 text-gray-500">{y}</span>
          <span className="min-w-0 flex-1 space-y-0.5">
            {pause
              .filter((h) => h.jahr === y)
              .map((h) => (
                <span key={h.text} className="block text-amber-800">
                  ⚠ {h.text}
                </span>
              ))}
            {precrop
              .filter((n) => n.jahr === y)
              .map((n) => (
                <span key={n.text} className="flex items-start gap-1.5 text-gray-700">
                  <span className="mt-0.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-gray-300" style={{ backgroundColor: n.result.value ? PRECROP_INFO.get(n.result.value)?.color : 'transparent' }} aria-hidden />
                  {n.text}
                </span>
              ))}
          </span>
        </div>
      ))}
    </div>
  )
}

function PlanForm({
  lineage,
  latestDeclaration,
  existingYears,
  cropOptions,
  isLocked,
  onPlanned,
}: {
  lineage: FieldLineageSummary
  latestDeclaration: FieldDeclaration | undefined
  existingYears: number[]
  cropOptions: CropOption[]
  /** Jahr für den Betrieb deklariert (Import aus GELAN): nicht planbar */
  isLocked: (jahr: number) => boolean
  onPlanned: () => void
}) {
  const suggestedYear = (existingYears.length > 0 ? Math.max(...existingYears) : new Date().getFullYear()) + 1
  const [show, setShow] = useState(false)
  const [year, setYear] = useState(String(suggestedYear))
  const [kulturCode, setKulturCode] = useState('')
  const [customName, setCustomName] = useState('')
  const [sorte, setSorte] = useState('')
  const [zwischenfutter, setZwischenfutter] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const yearNum = Number(year)
    if (!Number.isInteger(yearNum)) {
      setError('Bitte ein gültiges Jahr angeben.')
      return
    }
    // der Hinweis beim Jahr sagt es schon, der Knopf ist dann gesperrt
    if (isLocked(yearNum)) return
    const isCustom = kulturCode === '__custom__'
    const name = isCustom ? customName.trim() : cropOptions.find((o) => o.code === kulturCode)?.name
    const code = isCustom ? customName.trim() : kulturCode
    if (!code) {
      setError('Bitte eine Kultur wählen oder eingeben.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const sameYear = existingYears.filter((y) => y === yearNum).length
      await upsertRow('field_declarations', {
        id: crypto.randomUUID(),
        farm_id: lineage.farm_id,
        lineage_id: lineage.lineage_id,
        management_unit_external_id: latestDeclaration?.management_unit_external_id ?? null,
        external_kultur_id: null,
        jahr: yearNum,
        sequence_in_year: zwischenfutter ? sameYear + 1 : 1,
        kultur_code: code,
        kultur_name_de: name ?? code,
        kultur_name_fr: null,
        flurname: latestDeclaration?.flurname ?? lineage.flurname ?? null,
        area_a: latestDeclaration?.area_a ?? null,
        baeume: null,
        geometry: latestDeclaration?.geometry ?? null,
        sorte: sorte.trim() || null,
        source: 'plan',
      })
      setShow(false)
      setKulturCode('')
      setCustomName('')
      setSorte('')
      setZwischenfutter(false)
      onPlanned()
    } catch (err) {
      setError(errorText(err, 'Planen fehlgeschlagen'))
    } finally {
      setBusy(false)
    }
  }

  if (!show) {
    return (
      <button
        type="button"
        onClick={() => setShow(true)}
        className="mt-3 rounded-lg border border-brand-700 px-3 py-1.5 text-sm font-medium text-brand-700"
      >
        + Für ein Jahr planen
      </button>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="mt-3 space-y-2 rounded-lg border border-gray-200 p-3">
      <div className="flex gap-2">
        <label className="flex-1 text-sm">
          Jahr
          <NumberInput
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="mt-1 w-full rounded border border-gray-300 p-2"
          />
          {isLocked(Number(year)) && <span className="mt-1 block text-xs text-amber-800">🔒 {year} ist deklariert – Planung nicht mehr möglich.</span>}
        </label>
        <label className="flex items-end gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={zwischenfutter}
            onChange={(e) => setZwischenfutter(e.target.checked)}
          />
          Zwischenfutter
        </label>
      </div>
      <label className="block text-sm">
        Kultur
        <select
          value={kulturCode}
          onChange={(e) => setKulturCode(e.target.value)}
          className="mt-1 w-full rounded border border-gray-300 p-2"
        >
          <option value="" disabled>
            Kultur wählen…
          </option>
          {cropOptions.map((o) => (
            <option key={o.code} value={o.code}>
              {o.name}
            </option>
          ))}
          <option value="__custom__">— eigene Eingabe —</option>
        </select>
      </label>
      {kulturCode === '__custom__' && (
        <input
          type="text"
          placeholder="Kulturname"
          value={customName}
          onChange={(e) => setCustomName(e.target.value)}
          className="w-full rounded border border-gray-300 p-2 text-sm"
        />
      )}
      <label className="block text-sm">
        Sorte (optional)
        <input
          type="text"
          placeholder="z.B. Runal"
          value={sorte}
          onChange={(e) => setSorte(e.target.value)}
          className="mt-1 w-full rounded border border-gray-300 p-2 text-sm"
        />
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy || isLocked(Number(year))}
          className="rounded-lg bg-brand-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Speichere…' : 'Planen'}
        </button>
        <button type="button" onClick={() => setShow(false)} className="px-3 py-1.5 text-sm text-gray-500">
          Abbrechen
        </button>
      </div>
    </form>
  )
}

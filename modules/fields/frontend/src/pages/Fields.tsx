import QueryInput, { QueryChips } from '@fmis/core/query/QueryInput'
import { openImport } from '@fmis/core/importModal'
import { useListQuery } from '@fmis/core/query/useListQuery'
import { DECLARATION_EXAMPLES, DECLARATION_QUERY_FIELDS, declarationTexts } from '../lib/declarationQuery'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import { useQuery } from '../hooks/useQuery'
import { useHasPermission } from '@fmis/core/AuthContext'
import {
  copyToPlan,
  createPlanParcel,
  saveNewVersion,
  deletePlanParcel,
  createLayer,
  deleteLayer,
  copyYearAsLayer,
} from '../lib/planLayer'
import FieldMap, { type PhoneMapSlots } from '../components/FieldMap'
import PlanningMap from '../components/PlanningMap'
import PlanAttributeTable from '../components/PlanAttributeTable'
import Modal from '../components/Modal'
import PlanParcelDetails from '../components/PlanParcelDetails'
import FieldDetails from '../components/FieldDetails'
import { fmtArea, num } from '../lib/format'
import { colorForKultur } from '../lib/kulturColor'
import type { Farm, FieldDeclaration, PlanLayer, PlanParcel } from '../types'
import NumberInput from '@fmis/core/NumberInput'
import { errorText } from '@fmis/core/toast'
import PageTitle from '@fmis/core/PageTitle'
import { countChanges, usePhoneMap } from '@fmis/core/map/mapPhone'
import { mapAction, MapActions, MapButton, MapListOverlay, MapNotice, mapNoticeButton } from '@fmis/core/map/MapShell'
import { MapChoice, mapSheetButton, MapSection } from '@fmis/core/map/MapSheet'

async function loadFarms(pg: PGlite): Promise<Farm[]> {
  const { rows } = await pg.query<Farm>('select * from farms where deleted_at is null order by name')
  return rows
}

async function loadDeclarations(pg: PGlite): Promise<FieldDeclaration[]> {
  const { rows } = await pg.query<FieldDeclaration>(
    `select * from field_declarations where deleted_at is null order by jahr desc, flurname`,
  )
  return rows.map((r) => ({ ...r, area_a: num(r.area_a) }))
}

async function loadPlanLayers(pg: PGlite): Promise<PlanLayer[]> {
  const { rows } = await pg.query<PlanLayer>(
    `select * from plan_layers where deleted_at is null order by updated_at desc`,
  )
  return rows
}

async function loadPlanParcels(pg: PGlite, layerId: string | null): Promise<PlanParcel[]> {
  if (!layerId) return []
  const { rows } = await pg.query<PlanParcel>(
    `select * from v_plan_parcels_current where layer_id = $1 order by flurname nulls last`,
    [layerId],
  )
  return rows.map((r) => ({ ...r, area_a: num(r.area_a) }))
}

export default function Fields() {
  const location = useLocation()
  // Handy: die Karte füllt den Bildschirm, alles Übrige steht darüber oder im Blatt «Ebenen» (core/map/MapShell.tsx)
  const phone = usePhoneMap()
  // Handy: Suche mit Trefferliste (Import) bzw. Tabelle der Parzellen (Planung) über dem ganzen Bildschirm
  const [listOpen, setListOpen] = useState(false)
  const [focusNonce, setFocusNonce] = useState(0)
  const { data: farms } = useQuery(loadFarms)
  const { data: declarations, refresh } = useQuery(loadDeclarations)
  const { data: planLayers, refresh: refreshPlanLayers } = useQuery(loadPlanLayers)
  const [year, setYear] = useState<number | null>(null)
  const [focusLineageId, setFocusLineageId] = useState<string | null>(null)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [copying, setCopying] = useState(false)
  const [layerMode, setLayerMode] = useState<'import' | 'planung'>('import')
  // Planung und «In Planungs-Layer kopieren» schreiben — ohne Recht nur ansehen
  const canWrite = useHasPermission('fields:fields:write')
  const [detailsPlanId, setDetailsPlanId] = useState<string | null>(null)
  const [detailsDeclId, setDetailsDeclId] = useState<string | null>(null)
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null)
  const [showNewLayerForm, setShowNewLayerForm] = useState(false)
  const [focusPlanId, setFocusPlanId] = useState<string | null>(null)
  const [planSelectionMode, setPlanSelectionMode] = useState(false)
  const [planSelectedIds, setPlanSelectedIds] = useState<Set<string>>(new Set())
  const [showBulkEditForm, setShowBulkEditForm] = useState(false)

  const { data: planParcels, refresh: refreshPlanParcels } = useQuery(
    (pg) => loadPlanParcels(pg, selectedLayerId),
    [selectedLayerId],
  )

  // Ersten verfügbaren Layer automatisch wählen (Muster wie beim Jahr
  // unten) — verwaist die Auswahl, falls der aktuelle Layer gelöscht wurde.
  useEffect(() => {
    if (!planLayers) return
    if (selectedLayerId != null && planLayers.some((l) => l.id === selectedLayerId)) return
    setSelectedLayerId(planLayers[0]?.id ?? null)
  }, [planLayers, selectedLayerId])

  // Kultur-Auswahl für den Planungs-Layer — wächst organisch mit jedem
  // Import, gleiches Muster wie pages/Rotation.tsx.
  const cropOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const d of declarations ?? []) {
      if (!map.has(d.kultur_code)) map.set(d.kultur_code, d.kultur_name_de ?? d.kultur_code)
    }
    return [...map.entries()].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name))
  }, [declarations])

  const farmNameById = useMemo(() => new Map((farms ?? []).map((f) => [f.id, f.name])), [farms])

  const years = useMemo(() => {
    const set = new Set((declarations ?? []).map((d) => d.jahr))
    return [...set].sort((a, b) => b - a)
  }, [declarations])

  useEffect(() => {
    if (year == null && years.length > 0) setYear(years[0])
  }, [years, year])

  // Von der Fruchtfolge-Ansicht per Weltkarte-Icon hierher gesprungen
  // (siehe pages/Rotation.tsx) — einmalig übernehmen, damit ein späterer
  // erneuter Besuch der Seite (z.B. über die Nav) nicht wieder fokussiert.
  const consumedFocusRef = useRef(false)
  useEffect(() => {
    if (consumedFocusRef.current) return
    const state = location.state as { focusLineageId?: string; focusJahr?: number } | null
    if (state?.focusLineageId) {
      consumedFocusRef.current = true
      setFocusLineageId(state.focusLineageId)
      if (state.focusJahr != null) setYear(state.focusJahr)
    }
  }, [location.state])

  const yearDeclarations = useMemo(() => (declarations ?? []).filter((d) => year == null || d.jahr === year), [declarations, year])
  const queryCtx = useMemo(() => ({ farmName: (id: string) => (farms ?? []).find((f) => f.id === id)?.name }), [farms])
  const q = useListQuery({ storage: 'fields_declarations', fields: DECLARATION_QUERY_FIELDS, ctx: queryCtx, texts: declarationTexts, defaultSort: 'standard', validSorts: ['standard'] })
  const filtered = useMemo(() => yearDeclarations.filter((d) => q.match(d)), [yearDeclarations, q])

  const detailsDecl = detailsDeclId ? (declarations ?? []).find((d) => d.id === detailsDeclId) : undefined

  const legend = useMemo(() => {
    const seen = new Map<string, string>()
    for (const d of filtered) {
      if (!seen.has(d.kultur_code)) seen.set(d.kultur_code, d.kultur_name_de ?? d.kultur_code)
    }
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [filtered])

  function toggleSelectionMode() {
    setSelectionMode((v) => !v)
    setSelectedIds(new Set())
  }

  function toggleSelect(declarationId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(declarationId)) next.delete(declarationId)
      else next.add(declarationId)
      return next
    })
  }

  async function copySelectedToPlan() {
    const selected = filtered.filter((d) => selectedIds.has(d.id))
    if (selected.length === 0 || !selectedLayerId) return
    setCopying(true)
    try {
      for (const decl of selected) {
        await copyToPlan(decl, selectedLayerId)
      }
      setSelectedIds(new Set())
      setSelectionMode(false)
    } finally {
      setCopying(false)
    }
  }

  async function handlePlanCreated(geometry: string) {
    const farmId = farms?.[0]?.id
    if (!farmId || !selectedLayerId) return
    const planId = await createPlanParcel(
      {
        farm_id: farmId,
        jahr: year ?? new Date().getFullYear(),
        kultur_code: null,
        kultur_name_de: null,
        kultur_name_fr: null,
        sorte: null,
        flurname: null,
        area_a: null,
        geometry,
        notes: null,
      },
      selectedLayerId,
    )
    setDetailsPlanId(planId)
  }

  function togglePlanSelectionMode() {
    setPlanSelectionMode((v) => !v)
    setPlanSelectedIds(new Set())
  }

  function togglePlanSelect(planId: string) {
    setPlanSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(planId)) next.delete(planId)
      else next.add(planId)
      return next
    })
  }

  async function bulkDeleteSelectedPlan() {
    for (const planId of planSelectedIds) {
      await deletePlanParcel(planId)
    }
    setPlanSelectedIds(new Set())
    setPlanSelectionMode(false)
  }

  async function handleLayerDeleted() {
    if (!selectedLayerId) return
    if (!window.confirm('Diesen Planungslayer löschen? Die Parzellen bleiben in der Historie erhalten.')) return
    await deleteLayer(selectedLayerId)
    setSelectedLayerId(null)
  }

  const searchField = (inputClassName: string) => (
    <QueryInput
      fields={DECLARATION_QUERY_FIELDS}
      value={q.text}
      onChange={q.setText}
      inputClassName={inputClassName}
      choices={{ kultur: [...new Set(yearDeclarations.map((d) => d.kultur_name_de).filter((x): x is string => !!x))], flurname: [...new Set(yearDeclarations.map((d) => d.flurname).filter((x): x is string => !!x))], betrieb: (farms ?? []).map((f) => f.name) }}
      examples={DECLARATION_EXAMPLES}
      placeholder="Suchen: Flurname, Kultur oder Fläche > 2"
      intro="Im Suchfeld findest du Parzellen nach Flurname, Kultur, Sorte oder Betrieb."
    />
  )

  // --- Handy: Inhalt von Blatt, Hinweisen und Knöpfen über der Karte ---

  /** Parzelle aus der Trefferliste: auf der Karte zeigen (Popup mit «Details»); ohne Fläche gleich die Details */
  function showOnMap(d: FieldDeclaration) {
    setListOpen(false)
    if (!d.geometry) {
      setDetailsDeclId(d.id)
      return
    }
    setFocusLineageId(d.lineage_id)
    setFocusNonce((n) => n + 1)
  }

  const modeChoice = canWrite && (
    <MapSection title="Ansicht">
      <MapChoice
        label="Ansicht"
        value={layerMode}
        onChange={setLayerMode}
        options={[
          ['import', 'Import (nur ansehen)'],
          ['planung', 'Planung'],
        ]}
      />
    </MapSection>
  )

  const importSlots: PhoneMapSlots = {
    changes: countChanges({ year: year ?? years[0] }, { year: years[0] }),
    top: modeChoice,
    rest: () => (
      <>
        {years.length > 0 && (
          <MapSection title="Filter">
            <label className="flex items-center justify-between gap-3">
              <span className="text-base font-medium text-gray-900">Jahr</span>
              <select value={year ?? ''} onChange={(e) => setYear(Number(e.target.value))} className="min-h-12 w-32 rounded border border-gray-300 px-3 text-base">
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-sm text-gray-600">
              {filtered.length}
              {q.text ? ` von ${yearDeclarations.length}` : ''} Parzellen · {fmtArea(filtered.reduce((sum, d) => sum + (d.area_a ?? 0), 0))}
            </p>
          </MapSection>
        )}
        {legend.length > 0 && (
          <MapSection title="Legende">
            <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm text-gray-800">
              {legend.map(([code, name]) => (
                <li key={code} className="flex items-center gap-2">
                  <span className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ backgroundColor: colorForKultur(code) }} />
                  <span className="min-w-0 break-words leading-tight">{name}</span>
                </li>
              ))}
            </ul>
          </MapSection>
        )}
        <MapSection title="Weiteres">
          <button type="button" onClick={openImport} className={mapSheetButton}>
            📥 Raumdaten importieren
          </button>
          <p className="text-sm text-gray-600">GELAN «Raumdatenexport Bewirtschafter» (ZIP), auf der zentralen Upload-Seite.</p>
        </MapSection>
      </>
    ),
    buttons: years.length > 0 && <MapButton label="Suche" title="Parzelle suchen" icon="suche" badge={q.text ? 1 : 0} expanded={listOpen} onClick={() => setListOpen(true)} />,
    notices: (
      <>
        {farms && farms.length === 0 && (
          <MapNotice
            tone="warn"
            action={
              <button type="button" onClick={openImport} className={`${mapNoticeButton} border border-amber-700`}>
                Importieren
              </button>
            }
          >
            Noch keine Betriebe: zuerst Raumdaten importieren.
          </MapNotice>
        )}
        {q.text && (
          <MapNotice tone={filtered.length === 0 ? 'warn' : 'info'} onClose={() => q.setText('')} closeLabel="Suche löschen">
            «{q.text}»: {filtered.length === 0 ? 'keine Parzelle gefunden' : `${filtered.length} von ${yearDeclarations.length} Parzellen`}
          </MapNotice>
        )}
      </>
    ),
    actions: canWrite && years.length > 0 && (
      <MapActions status={selectionMode && <SelectionStatus count={selectedIds.size} onEnd={toggleSelectionMode} />}>
        {selectionMode ? (
          <button type="button" onClick={copySelectedToPlan} disabled={selectedIds.size === 0 || copying || !selectedLayerId} className={`${mapAction} bg-brand-700 text-white`}>
            {copying ? 'Kopiere…' : selectedLayerId ? 'In Planungs-Layer kopieren' : 'Zuerst einen Planungs-Layer anlegen'}
          </button>
        ) : (
          <button type="button" onClick={toggleSelectionMode} className={`${mapAction} bg-white text-gray-900`}>
            Parzellen auswählen
          </button>
        )}
      </MapActions>
    ),
  }

  const layerName = (planLayers ?? []).find((l) => l.id === selectedLayerId)?.name
  const planSelecting = planSelectionMode || planSelectedIds.size > 0
  const planSlots: PhoneMapSlots = {
    changes: 0,
    top: modeChoice,
    rest: (close) => (
      <>
        <MapSection title="Planungs-Layer">
          {(planLayers ?? []).length > 0 && (
            <select aria-label="Planungs-Layer" value={selectedLayerId ?? ''} onChange={(e) => setSelectedLayerId(e.target.value || null)} className="min-h-12 w-full rounded border border-gray-300 px-3 text-base">
              {(planLayers ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => {
              close()
              setShowNewLayerForm(true)
            }}
            className={mapSheetButton}
          >
            + Neuer Layer
          </button>
        </MapSection>
        {selectedLayerId && (
          <MapSection title="Weiteres">
            <p className="text-sm text-gray-600">
              Zeichnen: Fünfeck links antippen, dann die Eckpunkte. Stützpunkte verschieben: Stift links. Jede Änderung legt eine neue
              Version an, zu finden in den Details der Parzelle.
            </p>
            <button type="button" onClick={handleLayerDeleted} className={`${mapSheetButton} !mt-6 !border-red-300 !text-red-700`}>
              Layer löschen
            </button>
          </MapSection>
        )}
      </>
    ),
    buttons: selectedLayerId && (
      <MapButton
        label="Liste"
        title="Parzellen als Liste"
        icon="liste"
        expanded={listOpen}
        onClick={() => {
          // damit 🌐 dieselbe Parzelle nochmals anspringen kann
          setFocusPlanId(null)
          setListOpen(true)
        }}
      />
    ),
    notices: planLayers && (
      <MapNotice
        tone={selectedLayerId ? 'info' : 'warn'}
        action={
          !selectedLayerId && (
            <button type="button" onClick={() => setShowNewLayerForm(true)} className={`${mapNoticeButton} border border-amber-700`}>
              + Neuer Layer
            </button>
          )
        }
      >
        {selectedLayerId ? `Planung: ${layerName ?? ''}` : 'Noch kein Planungslayer.'}
      </MapNotice>
    ),
    actions: selectedLayerId && (planParcels?.length ?? 0) > 0 && (
      <MapActions
        status={
          planSelecting && (
            <SelectionStatus
              count={planSelectedIds.size}
              onEnd={() => {
                setPlanSelectionMode(false)
                setPlanSelectedIds(new Set())
              }}
            />
          )
        }
      >
        {planSelecting ? (
          <>
            <button
              type="button"
              disabled={planSelectedIds.size === 0}
              onClick={() => {
                if (window.confirm(`${planSelectedIds.size} ausgewählte Parzellen löschen?`)) void bulkDeleteSelectedPlan()
              }}
              className={`${mapAction} mr-4 bg-white text-red-700`}
            >
              Löschen
            </button>
            <button type="button" disabled={planSelectedIds.size === 0} onClick={() => setShowBulkEditForm(true)} className={`${mapAction} bg-brand-700 text-white`}>
              Bearbeiten
            </button>
          </>
        ) : (
          <button type="button" onClick={togglePlanSelectionMode} className={`${mapAction} bg-white text-gray-900`}>
            Parzellen auswählen
          </button>
        )}
      </MapActions>
    ),
  }

  return (
    <div className={phone ? '' : 'mx-auto max-w-3xl space-y-4 p-4 pb-24'}>
      {!phone && <PageTitle icon="karte">Karte</PageTitle>}

      {!phone && canWrite && (
      <div className="flex gap-2">
        {(['import', 'planung'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setLayerMode(m)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${
              layerMode === m ? 'bg-brand-700 text-white' : 'bg-white text-gray-600 shadow-sm'
            }`}
          >
            {m === 'import' ? 'Import (schreibgeschützt)' : 'Planung'}
          </button>
        ))}
      </div>
      )}

      {layerMode === 'import' && (
      <>
      {!phone && (
      <>
      <button type="button" onClick={openImport} className="block w-full rounded-lg bg-white p-4 text-left text-sm shadow-sm active:bg-gray-50">
        <span className="font-semibold text-brand-700">📥 Raumdaten importieren</span>
        <span className="block text-xs text-gray-500">
          GELAN «Raumdatenexport Bewirtschafter» (ZIP, beide Betriebe zusammen möglich) — auf der zentralen Upload-Seite.
        </span>
      </button>

      {farms && farms.length === 0 && (
        <p className="text-center text-gray-500">Noch keine Betriebe — zuerst Raumdaten importieren.</p>
      )}

      {years.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm text-gray-600" htmlFor="year">
            Jahr
          </label>
          <select
            id="year"
            value={year ?? ''}
            onChange={(e) => setYear(Number(e.target.value))}
            className="rounded border border-gray-300 px-3 py-2 text-sm"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          {searchField('w-72 max-w-[60vw]')}
          <span className="text-xs text-gray-500">
            {filtered.length}{q.text ? ` von ${yearDeclarations.length}` : ''} Parzellen · {fmtArea(filtered.reduce((sum, d) => sum + (d.area_a ?? 0), 0))}
          </span>
          {canWrite && (
          <button
            type="button"
            onClick={toggleSelectionMode}
            className={`ml-auto rounded-lg px-3 py-1.5 text-sm font-medium ${
              selectionMode ? 'bg-brand-700 text-white' : 'border border-gray-300 text-gray-600'
            }`}
          >
            {selectionMode ? 'Auswahl beenden' : 'Parzellen auswählen'}
          </button>
          )}
        </div>
      )}

      <QueryChips parsed={q.parsed} />

      {selectionMode && (
        <div className="flex items-center justify-between rounded-lg bg-brand-50 p-3 text-sm text-brand-900">
          <span>{selectedIds.size} ausgewählt</span>
          <button
            type="button"
            onClick={copySelectedToPlan}
            disabled={selectedIds.size === 0 || copying}
            className="rounded-lg bg-brand-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            {copying ? 'Kopiere…' : 'In Planungs-Layer kopieren'}
          </button>
        </div>
      )}

      </>
      )}

      {(phone || filtered.length > 0) && (
        <>
          <FieldMap
            phone={phone}
            slots={importSlots}
            declarations={filtered}
            farmNameById={farmNameById}
            focusLineageId={focusLineageId}
            focusNonce={focusNonce}
            selectionMode={selectionMode}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelect}
            onOpenDetails={setDetailsDeclId}
          />
          {!phone && (
          <div className="flex flex-wrap gap-x-3 gap-y-1 rounded-lg bg-white p-3 text-xs shadow-sm">
            {legend.map(([code, name]) => (
              <span key={code} className="flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: colorForKultur(code) }}
                />
                {name}
              </span>
            ))}
          </div>
          )}
        </>
      )}
      </>
      )}

      {canWrite && layerMode === 'planung' && (
        <>
          {!phone && (
          <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-sm text-gray-600" htmlFor="layer">
              Layer
            </label>
            <select
              id="layer"
              value={selectedLayerId ?? ''}
              onChange={(e) => setSelectedLayerId(e.target.value || null)}
              className="rounded border border-gray-300 px-3 py-2 text-sm"
            >
              {(planLayers ?? []).length === 0 && <option value="">Kein Layer</option>}
              {(planLayers ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowNewLayerForm((v) => !v)}
              className="rounded-lg border border-brand-700 px-3 py-1.5 text-sm font-medium text-brand-700"
            >
              + Neuer Layer
            </button>
            {selectedLayerId && (
              <button
                type="button"
                onClick={handleLayerDeleted}
                title="Layer löschen"
                className="rounded-lg border border-red-300 px-2 py-1.5 text-sm text-red-700 touch:mx-2 touch:min-w-12"
              >
                🗑
              </button>
            )}
            {selectedLayerId && (planParcels?.length ?? 0) > 0 && (
              <button
                type="button"
                onClick={togglePlanSelectionMode}
                className={`ml-auto rounded-lg px-3 py-1.5 text-sm font-medium ${
                  planSelectionMode ? 'bg-brand-700 text-white' : 'border border-gray-300 text-gray-600'
                }`}
              >
                {planSelectionMode ? 'Auswahl beenden' : 'Parzellen auswählen'}
              </button>
            )}
          </div>

          {showNewLayerForm && (
            <NewLayerForm
              years={years}
              declarations={declarations ?? []}
              onCancel={() => setShowNewLayerForm(false)}
              onCreated={(layerId) => {
                setSelectedLayerId(layerId)
                setShowNewLayerForm(false)
                refreshPlanLayers()
              }}
            />
          )}

          {planSelectedIds.size > 0 && (
            <div className="flex items-center justify-between rounded-lg bg-brand-50 p-3 text-sm text-brand-900">
              <span>{planSelectedIds.size} ausgewählt</span>
              <div className="flex gap-2 touch:gap-4">
                <button
                  type="button"
                  onClick={() => setShowBulkEditForm(true)}
                  className="rounded-lg border border-brand-700 px-3 py-1.5 text-sm font-medium text-brand-700"
                >
                  Bearbeiten
                </button>
                <button
                  type="button"
                  onClick={bulkDeleteSelectedPlan}
                  className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white"
                >
                  Löschen
                </button>
              </div>
            </div>
          )}

          </>
          )}

          {phone || selectedLayerId ? (
            <>
              {!phone && (
              <p className="text-xs text-gray-500">
                Zeichnen (Polygon-Symbol rechts oben), Stützpunkte verschieben oder löschen — jede Änderung
                legt automatisch eine neue Version an, siehe Versionsverlauf in den Details einer Parzelle.
              </p>
              )}
              <PlanningMap
                phone={phone}
                slots={planSlots}
                drawing={!!selectedLayerId}
                planParcels={planParcels ?? []}
                onCreated={handlePlanCreated}
                onEdited={(planId, geometry) => void saveNewVersion(planId, { geometry })}
                onDeleted={(planId) => void deletePlanParcel(planId)}
                onSelect={(planId) => setDetailsPlanId(planId)}
                selectionMode={planSelectionMode}
                selectedIds={planSelectedIds}
                onToggleSelect={togglePlanSelect}
                focusPlanId={focusPlanId}
              />
              {!phone && (
              <PlanAttributeTable
                planParcels={planParcels ?? []}
                cropOptions={cropOptions}
                selectedIds={planSelectedIds}
                onToggleSelect={togglePlanSelect}
                onFocusMap={setFocusPlanId}
                onOpenDetails={setDetailsPlanId}
                onChanged={refreshPlanParcels}
              />
              )}
            </>
          ) : (
            <p className="text-center text-gray-500">Noch kein Planungslayer — "+ Neuer Layer" anlegen.</p>
          )}
        </>
      )}

      {phone && listOpen && layerMode === 'import' && (
        <MapListOverlay label="Parzellen suchen" focusField onClose={() => setListOpen(false)} field={searchField('w-[calc(100vw-8rem)]')}>
          <QueryChips parsed={q.parsed} />
          <p className="py-2 text-sm text-gray-600">
            {filtered.length}
            {q.text ? ` von ${yearDeclarations.length}` : ''} Parzellen {year}
            {selectionMode ? ' · antippen wählt aus' : ' · antippen zeigt sie auf der Karte'}
          </p>
          <ParcelHits declarations={filtered} selectedIds={selectionMode ? selectedIds : null} onPick={(d) => (selectionMode ? toggleSelect(d.id) : showOnMap(d))} />
        </MapListOverlay>
      )}

      {phone && listOpen && layerMode === 'planung' && (
        <MapListOverlay label="Parzellen der Planung" onClose={() => setListOpen(false)} field={<h2 className="flex min-h-12 min-w-0 flex-1 items-center text-lg font-bold text-gray-800">{layerName ?? 'Parzellen'}</h2>}>
          <PlanAttributeTable
            planParcels={planParcels ?? []}
            cropOptions={cropOptions}
            selectedIds={planSelectedIds}
            onToggleSelect={togglePlanSelect}
            onFocusMap={(planId) => {
              setFocusPlanId(planId)
              setListOpen(false)
            }}
            onOpenDetails={(planId) => {
              setDetailsPlanId(planId)
              setListOpen(false)
            }}
            onChanged={refreshPlanParcels}
          />
        </MapListOverlay>
      )}

      {phone && showNewLayerForm && (
        <Modal title="Neuer Planungs-Layer" onClose={() => setShowNewLayerForm(false)}>
          <NewLayerForm
            years={years}
            declarations={declarations ?? []}
            onCancel={() => setShowNewLayerForm(false)}
            onCreated={(layerId) => {
              setSelectedLayerId(layerId)
              setShowNewLayerForm(false)
              refreshPlanLayers()
            }}
          />
        </Modal>
      )}

      {detailsDecl && (
        <Modal title={detailsDecl.flurname || detailsDecl.kultur_name_de || 'Parzelle'} onClose={() => setDetailsDeclId(null)}>
          <FieldDetails decl={detailsDecl} farmName={farmNameById.get(detailsDecl.farm_id)} />
        </Modal>
      )}

      {detailsPlanId && (
        <Modal title="Planungsparzelle" onClose={() => setDetailsPlanId(null)}>
          <PlanParcelDetails
            planId={detailsPlanId}
            farms={farms ?? []}
            cropOptions={cropOptions}
            onClose={() => setDetailsPlanId(null)}
            onChanged={refreshPlanParcels}
          />
        </Modal>
      )}

      {showBulkEditForm && (
        <Modal title={`${planSelectedIds.size} Parzellen bearbeiten`} onClose={() => setShowBulkEditForm(false)}>
          <PlanBulkEditForm
            planIds={[...planSelectedIds]}
            cropOptions={cropOptions}
            onClose={() => setShowBulkEditForm(false)}
            onApplied={() => {
              setPlanSelectedIds(new Set())
              setPlanSelectionMode(false)
              setShowBulkEditForm(false)
              refreshPlanParcels()
            }}
          />
        </Modal>
      )}
    </div>
  )
}

/** Zeile über den Knöpfen unten (Handy), solange Parzellen ausgewählt werden */
function SelectionStatus({ count, onEnd }: { count: number; onEnd: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl bg-white pl-3 text-base shadow-md ring-1 ring-black/15">
      <span className="min-w-0 py-1 leading-tight text-gray-900" aria-live="polite">
        {count === 0 ? 'Parzellen auf der Karte antippen' : `${count} ausgewählt`}
      </span>
      <button type="button" onClick={onEnd} className="min-h-12 shrink-0 rounded-xl px-3 font-semibold text-brand-700 active:bg-gray-100">
        ✕ beenden
      </button>
    </div>
  )
}

/** Trefferliste der Suche (Handy), nach Flurname */
function ParcelHits({ declarations, selectedIds, onPick }: { declarations: FieldDeclaration[]; /** Auswahl-Modus, sonst null */ selectedIds: Set<string> | null; onPick: (d: FieldDeclaration) => void }) {
  const sorted = useMemo(() => [...declarations].sort((a, b) => (a.flurname ?? '\uffff').localeCompare(b.flurname ?? '\uffff')), [declarations])
  if (sorted.length === 0) return <p className="py-6 text-center text-gray-600">Keine Parzelle gefunden.</p>
  return (
    <ul className="divide-y rounded-xl border border-gray-300 bg-white">
      {sorted.map((d) => (
        <li key={d.id}>
          <button type="button" onClick={() => onPick(d)} aria-pressed={selectedIds ? selectedIds.has(d.id) : undefined} className={`flex min-h-14 w-full items-center gap-3 px-3 py-1.5 text-left active:bg-gray-100 ${selectedIds?.has(d.id) ? 'bg-brand-50' : ''}`}>
            <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-sm font-bold text-white" style={{ backgroundColor: colorForKultur(d.kultur_code) }}>
              {selectedIds?.has(d.id) ? '✓' : ''}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-medium text-gray-900">{d.flurname ?? d.kultur_name_de ?? d.kultur_code}</span>
              <span className="block truncate text-sm text-gray-600">{d.kultur_name_de ?? d.kultur_code}</span>
            </span>
            <span className="shrink-0 text-sm tabular-nums text-gray-700">{fmtArea(d.area_a)}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function NewLayerForm({
  years,
  declarations,
  onCreated,
  onCancel,
}: {
  years: number[]
  declarations: FieldDeclaration[]
  onCreated: (layerId: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState('')
  const [mode, setMode] = useState<'empty' | 'copyYear'>('empty')
  const [copyYear, setCopyYear] = useState(years[0] ?? new Date().getFullYear())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setError('Bitte einen Namen angeben.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const layerId =
        mode === 'copyYear'
          ? await copyYearAsLayer(
              trimmed,
              declarations.filter((d) => d.jahr === copyYear),
            )
          : await createLayer(trimmed)
      onCreated(layerId)
    } catch (err) {
      setError(errorText(err, 'Anlegen fehlgeschlagen'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
      <label className="block text-sm">
        Name
        <input
          type="text"
          placeholder="z.B. Szenario Biodiversität 2027"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mt-1 w-full rounded border border-gray-300 p-2"
        />
      </label>
      <div className="space-y-1 text-sm">
        <label className="flex items-center gap-1.5">
          <input type="radio" checked={mode === 'empty'} onChange={() => setMode('empty')} />
          Leer beginnen
        </label>
        <label className="flex items-center gap-1.5">
          <input
            type="radio"
            checked={mode === 'copyYear'}
            onChange={() => setMode('copyYear')}
            disabled={years.length === 0}
          />
          Jahr als Ausgangslage kopieren
          {mode === 'copyYear' && (
            <select
              value={copyYear}
              onChange={(e) => setCopyYear(Number(e.target.value))}
              className="ml-1 rounded border border-gray-300 px-2 py-1"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          )}
        </label>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-brand-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Lege an…' : 'Anlegen'}
        </button>
        <button type="button" onClick={onCancel} className="px-3 py-1.5 text-sm text-gray-500">
          Abbrechen
        </button>
      </div>
    </form>
  )
}

interface BulkChanges {
  kultur_code?: string | null
  kultur_name_de?: string | null
  jahr?: number
  sorte?: string | null
}

function PlanBulkEditForm({
  planIds,
  cropOptions,
  onClose,
  onApplied,
}: {
  planIds: string[]
  cropOptions: { code: string; name: string }[]
  onClose: () => void
  onApplied: () => void
}) {
  const [applyKultur, setApplyKultur] = useState(false)
  const [kulturCode, setKulturCode] = useState('')
  const [customName, setCustomName] = useState('')
  const [applyJahr, setApplyJahr] = useState(false)
  const [jahr, setJahr] = useState(String(new Date().getFullYear()))
  const [applySorte, setApplySorte] = useState(false)
  const [sorte, setSorte] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const changes: BulkChanges = {}
    if (applyKultur) {
      const isCustom = kulturCode === '__custom__'
      const code = isCustom ? customName.trim() : kulturCode
      const name = isCustom ? customName.trim() : cropOptions.find((o) => o.code === kulturCode)?.name
      if (!code) {
        setError('Bitte eine Kultur wählen oder eingeben.')
        return
      }
      changes.kultur_code = code
      changes.kultur_name_de = name ?? code
    }
    if (applyJahr) {
      const yearNum = Number(jahr)
      if (!Number.isInteger(yearNum)) {
        setError('Bitte ein gültiges Jahr angeben.')
        return
      }
      changes.jahr = yearNum
    }
    if (applySorte) {
      changes.sorte = sorte.trim() || null
    }
    if (Object.keys(changes).length === 0) {
      setError('Bitte mindestens ein Feld zum Ändern aktivieren.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      for (const planId of planIds) {
        await saveNewVersion(planId, changes)
      }
      onApplied()
    } catch (err) {
      setError(errorText(err, 'Anwenden fehlgeschlagen'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <p className="text-sm text-gray-500">Wird auf {planIds.length} ausgewählte Parzellen angewendet.</p>
      <div className="flex items-start gap-2">
        <label className="touch:mt-5 touch:min-w-12 touch:justify-center">
          <input
            type="checkbox"
            checked={applyKultur}
            onChange={(e) => setApplyKultur(e.target.checked)}
            className="mt-3 touch:mt-0"
            aria-label="Kultur ändern"
          />
        </label>
        <label className="flex-1 text-sm">
          Kultur
          <select
            value={kulturCode}
            onChange={(e) => setKulturCode(e.target.value)}
            disabled={!applyKultur}
            className="mt-1 w-full rounded border border-gray-300 p-2 disabled:bg-gray-100"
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
          {applyKultur && kulturCode === '__custom__' && (
            <input
              type="text"
              placeholder="Kulturname"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              className="mt-1 w-full rounded border border-gray-300 p-2 text-sm"
            />
          )}
        </label>
      </div>
      <div className="flex items-center gap-2">
        <label className="touch:mt-5 touch:min-w-12 touch:justify-center">
          <input type="checkbox" checked={applyJahr} onChange={(e) => setApplyJahr(e.target.checked)} aria-label="Jahr ändern" />
        </label>
        <label className="flex-1 text-sm">
          Jahr
          <NumberInput
            value={jahr}
            onChange={(e) => setJahr(e.target.value)}
            disabled={!applyJahr}
            className="mt-1 w-full rounded border border-gray-300 p-2 disabled:bg-gray-100"
          />
        </label>
      </div>
      <div className="flex items-center gap-2">
        <label className="touch:mt-5 touch:min-w-12 touch:justify-center">
          <input type="checkbox" checked={applySorte} onChange={(e) => setApplySorte(e.target.checked)} aria-label="Sorte ändern" />
        </label>
        <label className="flex-1 text-sm">
          Sorte
          <input
            type="text"
            value={sorte}
            onChange={(e) => setSorte(e.target.value)}
            disabled={!applySorte}
            className="mt-1 w-full rounded border border-gray-300 p-2 disabled:bg-gray-100"
          />
        </label>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-brand-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Wende an…' : 'Übernehmen'}
        </button>
        <button type="button" onClick={onClose} className="px-3 py-1.5 text-sm text-gray-500">
          Abbrechen
        </button>
      </div>
    </form>
  )
}

import { Link, useSearchParams } from 'react-router-dom'
import { useMemo, useState } from 'react'
import type { PGlite } from '@electric-sql/pglite'
import { useQuery } from '../hooks/useQuery'
import { fmtDate, fmtKg, fmtPct, isoDate, num } from '../lib/format'
import { lactationDayAt } from '../lib/lactationDay'
import YogurtPlanner from '../components/YogurtPlanner'
import { loadRun } from '../lib/yogurtBatch'
import { speciesTerms } from '../lib/species'
import type { AnimalMilkCurrent } from '../types'
import LactationView from '../components/LactationView'
import { animalText } from '@fmis/core/earTag'
import AnimalTag from '@fmis/core/AnimalTag'
import { tierInfoPath } from '../lib/animalLinks'
import PageTitle from '@fmis/core/PageTitle'

type SortKey =
  | 'name'
  | 'test_date'
  | 'dim'
  | 'milk_kg'
  | 'fat_kg'
  | 'protein_kg'
  | 'fat_protein_kg'
  | 'ecm_kg'
  | 'protein_pct'

// pglite liefert numeric-Spalten als string (siehe lib/format.ts) — hier auf
// echte number normalisieren, damit Sortierung und die Joghurt-Auswahl
// (Addition/Division) nicht versehentlich auf Strings arbeiten (Verkettung
// statt Summe). Fett-/Eiweiss-Werte bleiben null bei Wägungen ohne
// Laboranalyse (has_analysis = false, siehe schema/0004).
//
// analysedOnly: statt der neuesten Wägung die neueste MIT Laboranalyse pro
// Tier (View v_animal_milk_current_analysed) — der Filter lässt also kein
// Tier verschwinden, sondern zeigt dessen letzte vollständige Wägung.
type MilkRow = AnimalMilkCurrent & { lauf_nr: string | null }

function loadCurrentMilk(analysedOnly: boolean) {
  const view = analysedOnly ? 'v_animal_milk_current_analysed' : 'v_animal_milk_current'
  return async (pg: PGlite): Promise<MilkRow[]> => {
    // Abkalbedatum der Wägung: aus der Wägung selbst, sonst aus der letzten
    // Laktation vor dem Wägungstag (Herdebuch-Abschlüsse).
    const { rows } = await pg.query<MilkRow>(
      `select v.*, (select a.lauf_nr from animals a where a.id = v.animal_id) as lauf_nr,
         coalesce(mt.calving_date, lc.calving_date) as calving_date,
         coalesce(mt.lactation_number, lc.lactation_number) as lactation_number
       from ${view} v
       left join lateral (
         select t.calving_date, t.lactation_number from milk_tests t
         where t.animal_id = v.animal_id and t.test_date = v.test_date and t.deleted_at is null
         order by t.updated_at desc limit 1
       ) mt on true
       left join lateral (
         select l.calving_date, l.lactation_number from lactations l
         where l.animal_id = v.animal_id and l.deleted_at is null and l.calving_date <= v.test_date
         order by l.calving_date desc limit 1
       ) lc on true
       where v.status = 'aktiv' order by v.protein_pct desc nulls last`,
    )
    return rows.map((r) => ({
      ...r,
      test_date: isoDate(r.test_date) ?? r.test_date,
      calving_date: isoDate(r.calving_date),
      lactation_number: num(r.lactation_number),
      dim: lactationDayAt(isoDate(r.calving_date), isoDate(r.test_date)),
      milk_kg: num(r.milk_kg) ?? 0,
      fat_pct: num(r.fat_pct),
      protein_pct: num(r.protein_pct),
      fat_kg: num(r.fat_kg),
      protein_kg: num(r.protein_kg),
      fat_protein_kg: num(r.fat_protein_kg),
      ecm_kg: num(r.ecm_kg),
      has_analysis: Boolean(r.has_analysis),
    }))
  }
}

/** Leistung der ganzen Herde oder, verlinkt von Tier und Gruppe, nur
 * bestimmter Tiere: ?tier=<id> oder ?tiere=<id,id,…>&gruppe=<Name>. */
export default function Milk({ moduleKey }: { moduleKey: string }) {
  const terms = speciesTerms(moduleKey)
  const [params, setParams] = useSearchParams()
  const single = params.get('tier')
  const idList = single ?? params.get('tiere') ?? ''
  const only = useMemo(() => {
    const ids = idList.split(',').filter(Boolean)
    return ids.length ? new Set(ids) : null
  }, [idList])
  const { data: singleLabel } = useQuery(
    async (pg) => {
      if (!single) return null
      const { rows } = await pg.query<{ lauf_nr: string | null; name: string | null; ear_tag: string }>('select lauf_nr, name, ear_tag from animals where id = $1', [single])
      return rows[0] ? animalText(rows[0]) : null
    },
    [single],
  )
  const onlyName = single ? (singleLabel ?? terms.singular) : params.get('gruppe')
  const [analysedOnly, setAnalysedOnly] = useState(false)
  const { data, loading } = useQuery(loadCurrentMilk(analysedOnly), [analysedOnly])
  const cows = useMemo(() => (data ?? []).filter((c) => !only || only.has(c.animal_id)), [data, only])
  const [sortKey, setSortKey] = useState<SortKey>('protein_pct')
  // Zwei Tabs: Laktationsleistung (Abschlüsse) und letzte Milchwägung.
  // Der Reiter steht in ?ansicht= (damit «Zurück» ihn behält); ?ansicht=joghurt (Menü, Verlauf) oder ein
  // laufender Joghurt-Vorgang öffnet gleich den Joghurt
  type Tab = 'laktation' | 'waegung' | 'joghurt'
  const ansicht = params.get('ansicht')
  const [runAtStart] = useState(() => moduleKey === 'dairy' && !!loadRun())
  const tab: Tab =
    ansicht === 'waegung' || ansicht === 'laktation'
      ? ansicht
      : moduleKey === 'dairy' && (ansicht === 'joghurt' || (!ansicht && runAtStart))
        ? 'joghurt'
        : 'laktation'
  const setTab = (t: Tab) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        next.set('ansicht', t)
        return next
      },
      { replace: true },
    )
  // Joghurt-Auswahl nur für Milchkühe — Nebengeleise, deshalb eingeklappt
  // unter "Benutzerdefinierte Filter und Aktionen".
  const showYogurt = moduleKey === 'dairy'
  const [sortDesc, setSortDesc] = useState(true)

  const sorted = useMemo(() => {
    const copy = [...cows]
    copy.sort((a, b) => {
      const av = sortKey === 'name' ? (a.name ?? a.ear_tag) : a[sortKey]
      const bv = sortKey === 'name' ? (b.name ?? b.ear_tag) : b[sortKey]
      // Wägungen ohne Laboranalyse (null) immer ans Ende, egal welche Richtung.
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      const cmp = av < bv ? -1 : av > bv ? 1 : 0
      return sortDesc ? -cmp : cmp
    })
    return copy
  }, [cows, sortKey, sortDesc])

  function handleSort(key: SortKey) {
    if (key === sortKey) setSortDesc((d) => !d)
    else {
      setSortKey(key)
      setSortDesc(true)
    }
  }

  const withoutAnalysis = cows.filter((c) => !c.has_analysis).length

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 pb-24">
      <div className="flex items-baseline justify-between gap-2">
        <PageTitle icon="milch">Leistung{onlyName ? ` · ${onlyName}` : ''}</PageTitle>
        <Link to="../pruefbericht" relative="path" className="inline-flex min-h-11 items-center text-sm text-brand-700">
          Prüfbericht →
        </Link>
      </div>

      {only && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-sm shadow-sm">
          <span className="text-gray-700">
            Nur {single ? 'dieses Tier' : `${only.size} ${only.size === 1 ? 'Tier' : 'Tiere'}${onlyName ? ` aus «${onlyName}»` : ''}`}, verglichen mit der ganzen Herde
          </span>
          <Link to="." className="inline-flex min-h-11 items-center font-medium text-brand-700">
            Alle Tiere zeigen
          </Link>
        </div>
      )}

      <div className="flex gap-1 border-b">
        {(
          [
            ['laktation', 'Laktationsleistung'],
            ['waegung', 'Letzte Milchwägung'],
            ...(showYogurt ? ([['joghurt', 'Joghurt']] as const) : []),
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`-mb-px min-h-11 border-b-2 px-3 py-2 text-sm font-medium ${
              tab === key ? 'border-brand-600 text-brand-800' : 'border-transparent text-gray-500'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'joghurt' && showYogurt && <YogurtPlanner moduleKey={moduleKey} />}

      {tab === 'waegung' && loading && !data && <p className="text-center text-gray-500">Lädt…</p>}
      {tab === 'waegung' && data && cows.length === 0 && !analysedOnly && (
        <p className="text-center text-gray-500">
          {only ? 'Keine aktuellen Milchtests für diese Auswahl.' : <>Keine aktuellen Milchtests. {terms.importHint}</>}
        </p>
      )}

      {tab === 'waegung' && (cows.length > 0 || analysedOnly) && (
        <>
          <details className="rounded-lg bg-white shadow-sm">
          <summary className="cursor-pointer select-none px-4 py-2 text-sm font-semibold text-gray-700">
            Benutzerdefinierte Filter und Aktionen
          </summary>
          <div className="space-y-3 border-t px-4 py-3">
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={analysedOnly}
              onChange={(e) => setAnalysedOnly(e.target.checked)}
              className="h-4 w-4"
            />
            Nur Wägungen mit Laboranalyse (Fett/Eiweiss)
            {!analysedOnly && withoutAnalysis > 0 && (
              <span className="text-xs text-gray-500">
                — {withoutAnalysis} {withoutAnalysis === 1 ? 'Tier' : 'Tiere'} aktuell ohne Analyse
              </span>
            )}
          </label>
          </div>
          </details>
          {analysedOnly && cows.length === 0 && (
            <p className="text-center text-gray-500">Keine Wägungen mit Laboranalyse vorhanden.</p>
          )}

          <div className="overflow-x-auto rounded-lg bg-white shadow-sm">
            <table className="w-full min-w-[840px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-gray-500">
                  <Th label={terms.singular} active={sortKey === 'name'} onClick={() => handleSort('name')} />
                  <Th
                    label="Testdatum"
                    active={sortKey === 'test_date'}
                    onClick={() => handleSort('test_date')}
                  />
                  <Th label="Lakt.-Tag" active={sortKey === 'dim'} onClick={() => handleSort('dim')} />
                  <Th label="Milch" active={sortKey === 'milk_kg'} onClick={() => handleSort('milk_kg')} />
                  <Th
                    label="kg Fett"
                    active={sortKey === 'fat_kg'}
                    onClick={() => handleSort('fat_kg')}
                    emphasize
                  />
                  <Th
                    label="kg Eiweiss"
                    active={sortKey === 'protein_kg'}
                    onClick={() => handleSort('protein_kg')}
                    emphasize
                  />
                  <Th
                    label="kg F+E"
                    active={sortKey === 'fat_protein_kg'}
                    onClick={() => handleSort('fat_protein_kg')}
                    emphasize
                  />
                  <Th
                    label="kg ECM"
                    active={sortKey === 'ecm_kg'}
                    onClick={() => handleSort('ecm_kg')}
                    emphasize
                  />
                  <Th
                    label="% Eiweiss"
                    active={sortKey === 'protein_pct'}
                    onClick={() => handleSort('protein_pct')}
                  />
                </tr>
              </thead>
              <tbody>
                {sorted.map((c) => (
                  <tr
                    key={c.animal_id}
                    className="border-b last:border-0"
                  >
                    <td className="px-3 py-2 font-medium text-gray-800">
                      <AnimalTag animal={c} to={tierInfoPath(moduleKey, c.animal_id)} className="max-w-[14rem]" />
                    </td>
                    <td className="px-3 py-2 text-gray-600">
                      {fmtDate(c.test_date)}
                      {!c.has_analysis && (
                        <span
                          className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800"
                          title="Wägung ohne Laboranalyse — nur Milchmenge bekannt"
                        >
                          ohne Analyse
                        </span>
                      )}
                    </td>
                    <td
                      className="whitespace-nowrap px-3 py-2 tabular-nums text-gray-600"
                      title={
                        c.dim != null
                          ? `Tag ${c.dim} der ${c.lactation_number ? `${c.lactation_number}. ` : ''}Laktation am Wägungstag (${terms.calving} am ${fmtDate(c.calving_date)})`
                          : `${terms.calving}sdatum unbekannt`
                      }
                    >
                      {c.dim != null ? c.dim : '–'}
                      {c.dim != null && c.lactation_number ? <span className="ml-1 text-xs text-gray-500">L{c.lactation_number}</span> : null}
                    </td>
                    <td className="px-3 py-2 text-gray-600">{fmtKg(c.milk_kg)}</td>
                    <td className="px-3 py-2 font-semibold text-gray-800">{fmtKg(c.fat_kg)}</td>
                    <td className="px-3 py-2 font-semibold text-gray-800">{fmtKg(c.protein_kg)}</td>
                    <td className="px-3 py-2 font-semibold text-gray-800">{fmtKg(c.fat_protein_kg)}</td>
                    <td className="px-3 py-2 font-semibold text-gray-800">{fmtKg(c.ecm_kg)}</td>
                    <td className="px-3 py-2 text-gray-600">{fmtPct(c.protein_pct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'laktation' && <LactationView moduleKey={moduleKey} only={only} />}
    </div>
  )
}

function Th({
  label,
  active,
  onClick,
  emphasize,
}: {
  label: string
  active: boolean
  onClick: () => void
  emphasize?: boolean
}) {
  return (
    <th
      onClick={onClick}
      className={`cursor-pointer select-none px-3 py-2 font-medium active:bg-gray-100 ${
        active ? 'text-brand-700' : ''
      } ${emphasize ? 'font-semibold' : ''}`}
    >
      {label}
      {active ? ' ▾' : ''}
    </th>
  )
}

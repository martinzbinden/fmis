import { isDrySql } from '../lib/dryOff'
import { openImport } from '@fmis/core/importModal'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import { useQuery } from '../hooks/useQuery'
import { fmtDate } from '../lib/format'
import AnimalTable, { type AnimalRow } from '../components/AnimalTable'
import QueryInput, { QueryChips } from '@fmis/core/query/QueryInput'
import SortMenu from '@fmis/core/query/SortMenu'
import { QUERY_SORT_KEY, useListQuery } from '@fmis/core/query/useListQuery'
import { ANIMAL_EXAMPLES, ANIMAL_QUERY_FIELDS, animalTexts, type AnimalQueryContext } from '../lib/animalQuery'
import { animalKey, animalText } from '@fmis/core/earTag'
import AnimalTag from '@fmis/core/AnimalTag'
import { tierInfoPath } from '../lib/animalLinks'
import { loadInbreeding } from '../lib/pedigreeData'
import { ANIMAL_SORTS, loadAnimalFacts, sortAnimals, sortDate, sortLabel, type AnimalSort } from '../lib/animalSort'
import { speciesOf } from '../lib/species'
import { localTodayIso } from '../lib/format'
import { loadNursingDams } from '../lib/lambs'
import { ActionChips, ActionPanel, eligibleFor, type ListAction } from '../components/ListActions'
import PageTitle from '@fmis/core/PageTitle'

async function loadAnimals(pg: PGlite): Promise<AnimalRow[]> {
  const { rows } = await pg.query<AnimalRow>(`
    select a.*,
      (select count(*) from milk_tests mt where mt.animal_id = a.id and mt.deleted_at is null) as milk_test_count,
      (select count(*) from animal_journal j where j.animal_id = a.id and j.deleted_at is null) as journal_count,
      (select j.text from animal_journal j where j.animal_id = a.id and j.deleted_at is null
        order by j.entry_date desc, j.updated_at desc limit 1) as last_journal,
      ${isDrySql('a')} as dry
    from animals a
    where a.deleted_at is null
    order by a.status, a.lauf_nr nulls last, a.ear_tag
  `)
  const inbreeding = await loadInbreeding(pg)
  return rows.map((r) => ({
    ...r,
    milk_test_count: Number(r.milk_test_count),
    journal_count: Number(r.journal_count),
    inbreeding: inbreeding.inbreeding(animalKey(r.ear_tag) ?? r.ear_tag),
    dry: Boolean(r.dry),
  }))
}

type ViewMode = 'cards' | 'list'

function loadView(key: string): ViewMode {
  try {
    return localStorage.getItem(key) === 'list' ? 'list' : 'cards'
  } catch {
    return 'cards'
  }
}

function loadSort(key: string): AnimalSort {
  try {
    const v = localStorage.getItem(key) as AnimalSort | null
    return v && ANIMAL_SORTS.includes(v) ? v : 'nr'
  } catch {
    return 'nr'
  }
}

export default function Animals({ moduleKey }: { moduleKey: string }) {
  const species = speciesOf(moduleKey)
  const { data, loading } = useQuery(loadAnimals)
  const { data: facts } = useQuery(loadAnimalFacts)
  const viewKey = `${moduleKey}_animals_view`
  const [view, setView] = useState<ViewMode>(() => loadView(viewKey))
  // Sortierung: ?sort=… (Link aus der Tierauswahl) vor der gemerkten
  const [params] = useSearchParams()
  const { data: nursingData } = useQuery((pg) => loadNursingDams(pg, localTodayIso()))
  const nursing = useMemo(() => nursingData ?? new Map<string, number>(), [nursingData])
  const [nursingOnly, setNursingOnly] = useState(false)
  // Aktion gewählt: Auswahlliste mit nur den Tieren, für die sie in Frage kommt
  const [action, setAction] = useState<ListAction | ''>('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const allAnimals = data ?? []
  // Ein Filterfeld über alle Spalten — gilt für Karten und Liste.
  const queryCtx = useMemo<AnimalQueryContext>(() => ({ today: localTodayIso(), facts, nursing }), [facts, nursing])
  const q = useListQuery({ storage: `${moduleKey}_animals`, fields: ANIMAL_QUERY_FIELDS, ctx: queryCtx, texts: animalTexts, defaultSort: 'nr', validSorts: ANIMAL_SORTS })
  const sort = q.sortKey
  // ?sort=… einmal übernehmen
  const sortParam = params.get('sort')
  useEffect(() => {
    if (sortParam && (ANIMAL_SORTS as string[]).includes(sortParam)) q.setSort(sortParam)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortParam])
  const animals = useMemo(() => {
    const list = allAnimals.filter((a) => q.match(a) && (!nursingOnly || nursing.has(a.id)) && eligibleFor(action, a, nursing))
    return q.queryCompare && sort === QUERY_SORT_KEY ? [...list].sort(q.queryCompare) : sortAnimals(list, facts, sort as AnimalSort)
  }, [allAnimals, q, facts, sort, nursingOnly, nursing, action])
  const chosen = animals.filter((a) => selected.has(a.id)).map((a) => a.id)
  const allChosen = animals.length > 0 && chosen.length === animals.length
  const sortWord = ({ nr: '', geburt: species === 'sheep' ? 'abgelammt' : 'abgekalbt', jung: 'geboren', behandelt: 'behandelt' } as Record<string, string>)[sort] ?? ''

  function changeView(v: ViewMode) {
    setView(v)
    try {
      localStorage.setItem(viewKey, v)
    } catch {
      // nur bis zum Reload
    }
  }

  return (
    <div className={`mx-auto space-y-6 p-4 pb-24 ${view === 'list' ? 'max-w-5xl' : 'max-w-2xl'}`}>
      <PageTitle icon="tierliste">Tiere</PageTitle>

      <div className="flex gap-2">
        <Link to="../tierinfo" relative="path" className="min-w-0 flex-1 rounded-lg bg-white p-3 text-sm shadow-sm active:bg-gray-50">
          <span className="font-semibold text-brand-700">🔎 Tier-Info</span>
          <span className="block text-xs text-gray-500">Nummer tippen oder lesen</span>
        </Link>
        <Link to="../merklisten" relative="path" className="min-w-0 flex-1 rounded-lg bg-white p-3 text-sm shadow-sm active:bg-gray-50">
          <span className="font-semibold text-brand-700">🔖 Merklisten</span>
          <span className="block text-xs text-gray-500">z.B. Ausmerzen prüfen</span>
        </Link>
        {/* Tiergruppen (Stall, Weide, Schlachtgruppe …) führt das Modul «Tiere» */}
        <Link to="/tiere" className="min-w-0 flex-1 rounded-lg bg-white p-3 text-sm shadow-sm active:bg-gray-50">
          <span className="font-semibold text-brand-700">{species === 'sheep' ? '🐑' : '🐄'} Tiergruppen</span>
          <span className="block text-xs text-gray-500">Stall, Weide, Gruppen</span>
        </Link>
      </div>

      {loading && !data && <p className="text-center text-gray-500">Lädt…</p>}
      {data && allAnimals.length === 0 && (
        <p className="text-center text-gray-500">Noch keine Tiere importiert.</p>
      )}

      {allAnimals.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <QueryInput
            fields={ANIMAL_QUERY_FIELDS}
            value={q.text}
            onChange={q.setText}
            choices={{ rasse: [...new Set(allAnimals.map((a) => a.breed_code).filter((b): b is string => !!b))] }}
            examples={ANIMAL_EXAMPLES}
            placeholder="Suchen: Name, Ohrmarke oder Alter > 6 J"
            intro="Im Suchfeld findest du Tiere nach Name, Nummer, Ohrmarke, Rasse oder Status."
          />
          <SortMenu
            options={ANIMAL_SORTS.map((k) => ({ key: k, label: sortLabel(k, species) }))}
            value={sort}
            onChange={q.setSort}
            autoLabel={q.suggestion?.label ?? null}
            autoOn={q.autoOn}
            onAutoChange={q.setAutoOn}
            flash={q.flash}
          />
          <span className="text-xs text-gray-500">
            {animals.length}
            {q.text ? ` von ${allAnimals.length}` : ''}
          </span>
          <div className="flex overflow-hidden rounded-lg border border-gray-300 text-sm">
            {(
              [
                ['cards', 'Karten'],
                ['list', 'Liste'],
              ] as [ViewMode, string][]
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => changeView(v)}
                className={`min-h-11 px-3 ${view === v ? 'bg-brand-700 text-white' : 'text-gray-600'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <QueryChips parsed={q.parsed} />

      {allAnimals.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setNursingOnly((v) => !v)}
              className={`min-h-11 rounded-full border px-3 text-sm ${nursingOnly ? 'border-brand-700 bg-brand-700 font-semibold text-white' : 'border-gray-300 bg-white text-gray-800'}`}
            >
              🍼 mit {species === 'sheep' ? 'Lämmern' : 'Kälbern'} ({nursing.size})
            </button>
            <Link to="../laemmer" relative="path" className="flex min-h-11 items-center rounded-full border border-gray-300 bg-white px-3 text-sm text-gray-800">
              {species === 'sheep' ? 'Lämmerliste' : 'Kälberliste'} →
            </Link>
          </div>
          <div className="text-xs font-medium text-gray-600">Aktion für mehrere Tiere</div>
          <ActionChips value={action} onChange={(a) => setAction(a)} moduleKey={moduleKey} />
        </div>
      )}

      {action && (
        <section className="rounded-lg bg-white shadow-sm">
          <label className="flex min-h-12 items-center gap-3 border-b px-3 text-sm text-gray-700">
            <input type="checkbox" checked={allChosen} onChange={() => setSelected(allChosen ? new Set() : new Set(animals.map((a) => a.id)))} className="h-5 w-5" />
            {animals.length} in Frage
            {chosen.length > 0 && <b className="ml-auto text-brand-800">{chosen.length} gewählt</b>}
          </label>
          <ul className="divide-y">
            {animals.map((a) => (
              <li key={a.id} className={selected.has(a.id) ? 'bg-brand-50' : ''}>
                <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2">
                  <input
                    type="checkbox"
                    checked={selected.has(a.id)}
                    onChange={() =>
                      setSelected((s) => {
                        const n = new Set(s)
                        if (n.has(a.id)) n.delete(a.id)
                        else n.add(a.id)
                        return n
                      })
                    }
                    className="h-5 w-5 shrink-0"
                  />
                  <span className="min-w-0 flex-1">
                    <AnimalTag animal={a} />
                    {nursing.has(a.id) && <span className="ml-2 text-sm text-sky-900">🍼 {nursing.get(a.id)}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
      {action && (
        <section className="sticky bottom-16 z-[15] rounded-lg border border-brand-200 bg-white p-3 shadow-lg">
          <ActionPanel moduleKey={moduleKey} action={action} ids={chosen} onDone={() => setSelected(new Set())} />
        </section>
      )}

      {!action && view === 'list' && allAnimals.length > 0 && <AnimalTable animals={animals} moduleKey={moduleKey} storageKey={`${moduleKey}_animals_columns`} />}

      {view === 'cards' && animals.length === 0 && allAnimals.length > 0 && (
        <p className="text-center text-gray-500">Keine Treffer.</p>
      )}
      <ul className={`space-y-2 ${view === 'list' || action ? 'hidden' : ''}`}>
        {animals.map((a) => (
          <li key={a.id} className="relative rounded-lg bg-white p-3 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              {/* überdeckter Link aufs Tierdetail (ganze Karte); die TVD-Nummer liegt als eigener Link darüber */}
              <Link to={a.id} aria-label={`${animalText(a)} – Tierdetail`} className="after:absolute after:inset-0" />
              <div className="-my-2 flex min-h-12 min-w-0 flex-1 items-center font-semibold text-gray-800">
                <AnimalTag animal={a} to={tierInfoPath(moduleKey, a.id)} />
              </div>
              <span className="flex shrink-0 gap-1">
                {nursing.has(a.id) && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-900" title="saugende Lämmer">🍼 {nursing.get(a.id)}</span>}
                {a.dry && a.status === 'aktiv' && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">trocken</span>}
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                    a.status === 'aktiv' ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-600'
                  }`}
                >
                  {a.status}
                </span>
              </span>
            </div>
            <div className="mt-1 text-xs text-gray-500">
              {a.breed_code ? `${a.breed_code} · ` : ''}geb. {fmtDate(a.birth_date)}
            </div>
            {sort !== 'nr' && sort !== 'jung' && sort !== QUERY_SORT_KEY && (
              <div className="mt-1 text-sm font-medium text-gray-800">
                {sortDate(a, facts, sort as AnimalSort) ? `${sortWord} ${fmtDate(sortDate(a, facts, sort as AnimalSort))}` : `nie ${sortWord}`}
              </div>
            )}
            <div className="mt-1 text-xs text-gray-500">
              {a.milk_test_count} Milchwägungen
              {a.journal_count > 0 ? ` · ${a.journal_count} Journaleinträge` : ''}
            </div>
            {a.last_journal && <div className="mt-1 text-xs text-gray-600">📝 {a.last_journal}</div>}
          </li>
        ))}
      </ul>

      <button type="button" onClick={openImport} className="mt-6 block w-full rounded-lg bg-white p-4 text-left text-sm shadow-sm active:bg-gray-50">
        <span className="font-semibold text-brand-700">📥 Daten importieren</span>
        <span className="block text-xs text-gray-500">
          Herdebuch-Export, TVD-Tierbestand{moduleKey === 'dairy' ? '' : ', SMG-Leistungsausweise'} — auf der zentralen Upload-Seite, die
          Dateien werden der richtigen Herde automatisch zugeordnet.
        </span>
      </button>
    </div>
  )
}

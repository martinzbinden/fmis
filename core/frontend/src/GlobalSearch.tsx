import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import SidePanel from './SidePanel'
import { closePanel, openPanel, useOpenPanel } from './headerPanel'
import type { ModuleDescriptor } from './ModuleDescriptor'
import { animalProviders } from './animals'
import { readDigits, useTagReader } from './tagReader'
import TagReaderButton from './TagReaderButton'
import {
  browseFunctions,
  clearSearchCache,
  filterScope,
  moduleOfPath,
  readRecent,
  recordRecent,
  searchAll,
  SEARCH_GROUPS,
  SEARCH_SCOPES,
  startCaptures,
  type SearchAction,
  type SearchGroup,
  type SearchHit,
  type SearchScope,
} from './search'
import AppIcon from './AppIcon'
import AnimalTag from './AnimalTag'
import SearchOverlay from './SearchOverlay'
import { useSearchOverlay } from './searchFocus'
import {
  expandSearchGroup,
  hasResultsFor,
  resetSearch,
  searchHasDraft,
  setSearchQuery,
  setSearchResults,
  setSearchScope,
  updateSearchCaptures,
  useSearchState,
} from './searchState'
import { DraftDot, panelDomId } from './SidePanel'

export const openSearch = () => openPanel('suche')

/** Lupe in der Kopfzeile (öffnet die Suche über alles). Ein Punkt zeigt eine verlassene Suche mit Begriff. */
export function SearchButton({ className = '' }: { className?: string }) {
  const open = useOpenPanel() === 'suche'
  const draft = searchHasDraft(useSearchState())
  const label = draft && !open ? 'Suchen – angefangene Suche' : 'Suchen: Tiere, Erfassungen, Funktionen, Gruppen …'
  return (
    <button
      type="button"
      onClick={() => (open ? closePanel('suche') : openSearch())}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? panelDomId('suche') : undefined}
      data-panel-button="suche"
      aria-label={label}
      title={draft && !open ? 'Suchen (angefangen)' : 'Suchen'}
      className={`relative grid min-h-12 min-w-10 place-items-center rounded-full text-xl active:bg-gray-100 sm:min-w-12 ${open ? 'bg-gray-200' : ''} ${className}`}
    >
      <AppIcon icon="suche" size={30} />
      {draft && !open && <DraftDot />}
    </button>
  )
}

/** Grosses Suchfeld (z.B. auf der Übersicht): sieht aus wie ein Feld, öffnet die Suche. */
export function SearchField() {
  return (
    <button
      type="button"
      onClick={openSearch}
      className="flex min-h-14 w-full items-center gap-3 rounded-xl border-2 border-gray-300 bg-white px-4 text-left text-base text-gray-500 shadow-sm active:bg-gray-50"
    >
      <AppIcon icon="suche" size={30} />
      Suchen: Tier, Erfassung, Funktion, Gruppe …
    </button>
  )
}

const SHOWN = 5

/** Hinweis ohne Suchbegriff je Bereich (Tiere, Gruppen … liefern erst mit Begriff etwas) */
const EMPTY_HINT: Partial<Record<SearchScope, string>> = {
  tiere: 'Nummer, Name oder Geburtsdatum tippen – oder mit dem Lesegerät lesen.',
  gruppen: 'Namen einer Tiergruppe oder Merkliste tippen.',
  flaechen: 'Namen oder Nummer einer Parzelle tippen.',
  maschinen: 'Namen einer Maschine tippen.',
  personen: 'Namen einer Person tippen.',
  bau: 'Namen eines Bauprojekts tippen.',
}

/** Suche über den ganzen Betrieb als Seitenfenster (einmal in der App, frontend/src/App.tsx). Geschlossen ist der
 * Inhalt abgebaut; Begriff, Bereich und Treffer bleiben in searchState.ts und stehen beim Öffnen wieder da. */
export default function GlobalSearch({ modules }: { modules: ModuleDescriptor[] }) {
  const open = useOpenPanel() === 'suche'
  return (
    <SidePanel panel="suche" title="Suchen" wide rememberScroll>
      {open && <SearchBody modules={modules} />}
    </SidePanel>
  )
}

function SearchBody({ modules }: { modules: ModuleDescriptor[] }) {
  // Zustand ausserhalb des Fensters (searchState.ts): bleibt beim Schliessen und Wechseln erhalten
  const { q, scope, groups, expanded, captures } = useSearchState()
  const setQ = setSearchQuery
  const setCaptures = updateSearchCaptures
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  // Handy: Suchfeld im Vollbild ganz oben, Treffer bis zur Tastatur (SearchOverlay.tsx)
  const overlay = useSearchOverlay()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const here = moduleOfPath(pathname)

  // frische Tierlisten bei jedem Öffnen
  useEffect(() => {
    clearSearchCache()
    input.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const term = q
    // Treffer für diesen Begriff liegen schon vor (Fenster wieder geöffnet): stehen lassen, wie verlassen
    if (hasResultsFor(term)) return
    if (!term.trim()) {
      setSearchResults(term, [])
      return
    }
    let stale = false
    setBusy(true)
    const t = setTimeout(() => {
      void searchAll(modules, term, here)
        .then((g) => !stale && setSearchResults(term, g))
        .finally(() => !stale && setBusy(false))
    }, 120)
    return () => {
      stale = true
      clearTimeout(t)
    }
    // `here` nur beim Suchen lesen: ein Seitenwechsel bei geschlossenem Fenster sucht nicht neu
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, modules])

  const shownGroups = useMemo(() => filterScope(groups, scope), [groups, scope])

  const loadCaptures = (h: SearchHit) => {
    setCaptures((m) => new Map(m).set(h.key, null))
    void Promise.resolve()
      .then(() => h.captures!())
      .catch(() => [] as SearchAction[])
      .then((list) => setCaptures((m) => (m.has(h.key) ? new Map(m).set(h.key, list) : m)))
  }
  const toggleCaptures = (h: SearchHit) => {
    if (!h.captures) return
    if (!captures.has(h.key)) return loadCaptures(h)
    setCaptures((m) => {
      const next = new Map(m)
      next.delete(h.key)
      return next
    })
  }
  // genau ein Tier gefunden: seine Erfassungen gleich aufklappen (neue Treffer klappen alles zu)
  const tierHits = shownGroups.find((g) => g.group === 'tiere')?.hits
  const singleHit = tierHits?.length === 1 && tierHits[0].captures ? tierHits[0] : null
  // beim Wiederöffnen (gleiche Treffer wie beim Verlassen) nichts zurücksetzen
  const capturesFor = useRef({ key: singleHit?.key, groups })
  useEffect(() => {
    if (capturesFor.current.key === singleHit?.key && capturesFor.current.groups === groups) return
    capturesFor.current = { key: singleHit?.key, groups }
    setCaptures(() => new Map())
    if (singleHit) loadCaptures(singleHit)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [singleHit?.key, groups])

  // Lesegerät des aktuellen Tiermoduls (sonst des ersten)
  const readerModule = useMemo(() => {
    const keys = animalProviders().map(([k]) => k)
    return keys.includes(here) ? here : (keys[0] ?? '')
  }, [here])
  const reader = useTagReader({
    moduleKey: readerModule,
    onRead: (read) => {
      setQ(readDigits(read))
      return `gelesen: ${read.earTag}`
    },
  })

  // Treffer gewählt = Suche abgeschlossen: beim nächsten Öffnen leer
  const go = (hit: Pick<SearchHit, 'to' | 'title' | 'icon'>, to = hit.to) => {
    recordRecent({ path: to, title: hit.title, icon: hit.icon })
    closePanel('suche')
    resetSearch()
    navigate(to)
  }
  const recent = useMemo(() => readRecent(), [])
  const tiles = useMemo(() => startCaptures(modules, pathname, recent), [modules, pathname, recent])
  const browse = useMemo(() => (scope === 'erfassen' || scope === 'funktionen' ? browseFunctions(modules, scope, here) : []), [modules, scope, here])
  const first = shownGroups[0]?.hits[0]
  const term = q.trim()
  const pickScope = (s: SearchScope) => {
    setSearchScope(s)
    input.current?.focus({ preventScroll: true })
  }

  return (
    <SearchOverlay
      control={overlay}
      label="Suche"
      className="space-y-3"
      bodyClassName="space-y-3"
      field={
      <form
        className="min-w-0 flex-1"
        onSubmit={(e) => {
          e.preventDefault()
          if (first) go(first)
        }}
      >
        <input
          ref={input}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          inputMode="text"
          enterKeyHint="go"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="Tier, Erfassung, Funktion, Gruppe …"
          aria-label="Suchbegriff"
          className="min-h-14 w-full min-w-0 rounded-xl border-2 border-gray-300 px-4 text-lg"
        />
      </form>
      }
    >
      <TagReaderButton reader={reader} />

      {/* Bereich: eine Zeile, seitlich scrollbar */}
      <div role="group" aria-label="Bereich" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {SEARCH_SCOPES.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => pickScope(s.key)}
            aria-pressed={scope === s.key}
            className={`min-h-11 shrink-0 whitespace-nowrap rounded-full border-2 px-4 text-sm font-semibold ${
              scope === s.key ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-800 active:bg-gray-100'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {!term ? (
        scope === 'alles' ? (
          <>
            {tiles.length > 0 && (
              <section>
                <h3 className="mb-1 text-sm font-semibold text-gray-600">Erfassen</h3>
                <ul className="grid grid-cols-2 gap-2">
                  {tiles.map((h) => (
                    <li key={h.key}>
                      <Link
                        to={h.to}
                        onClick={(e) => {
                          e.preventDefault()
                          go(h)
                        }}
                        className="flex min-h-14 items-center gap-2 rounded-xl bg-white px-3 py-1 shadow-sm active:bg-gray-50"
                      >
                        <AppIcon icon={h.icon ?? 'erfassen'} size={30} />
                        <span className="min-w-0 leading-tight">
                          <span className="line-clamp-2 text-sm font-semibold text-gray-800">{h.title}</span>
                          {tiles.some((t) => t.subtitle !== h.subtitle) && <span className="block truncate text-xs text-gray-600">{h.subtitle}</span>}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <button type="button" onClick={() => pickScope('erfassen')} className="mt-1 min-h-12 w-full rounded-lg text-sm font-semibold text-brand-700 active:bg-gray-100">
                  alle Erfassungen
                </button>
              </section>
            )}
            {recent.length > 0 && (
              <section>
                <h3 className="mb-1 text-sm font-semibold text-gray-600">Zuletzt geöffnet</h3>
                <ul className="grid grid-cols-2 gap-2">
                  {recent.slice(0, 8).map((r) => (
                    <li key={r.path}>
                      <Link
                        to={r.path}
                        onClick={(e) => {
                          e.preventDefault()
                          closePanel('suche')
                          resetSearch()
                          navigate(r.path)
                        }}
                        className="flex min-h-14 items-center gap-2 rounded-xl bg-white px-3 py-1 shadow-sm active:bg-gray-50"
                      >
                        <AppIcon icon={r.icon ?? 'mehr'} size={30} />
                        <span className="min-w-0 leading-tight">
                          <span className="block truncate text-sm font-semibold text-gray-800">{r.title}</span>
                          {r.sub && <span className="block truncate text-xs text-gray-600">{r.sub}</span>}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        ) : browse.length > 0 ? (
          browse.map((g) => (
            <section key={g.moduleKey}>
              <h3 className="mb-1 flex items-baseline justify-between text-sm font-semibold text-gray-600">
                {g.title} <span className="font-normal">{g.hits.length}</span>
              </h3>
              <HitList hits={g.hits} go={go} captures={captures} onCaptures={toggleCaptures} hideSubtitle />
            </section>
          ))
        ) : (
          <p className="text-base text-gray-600">{EMPTY_HINT[scope] ?? 'Suchbegriff tippen.'}</p>
        )
      ) : shownGroups.length === 0 ? (
        <div className="space-y-2">
          <p className="text-base text-gray-600">{busy ? 'Suche …' : `Nichts gefunden für «${term}»${scope !== 'alles' ? ' in diesem Bereich' : ''}.`}</p>
          {!busy && scope !== 'alles' && (
            <button type="button" onClick={() => pickScope('alles')} className="min-h-12 rounded-lg border-2 border-brand-700 bg-white px-4 text-sm font-semibold text-brand-800 active:bg-gray-100">
              in allem suchen
            </button>
          )}
        </div>
      ) : (
        shownGroups.map(({ group, hits }) => {
          const all = expanded.has(group)
          const shown = all ? hits : hits.slice(0, SHOWN)
          return (
            <section key={group}>
              <h3 className="mb-1 flex items-baseline justify-between text-sm font-semibold text-gray-600">
                {SEARCH_GROUPS[group]} <span className="font-normal">{hits.length}</span>
              </h3>
              <HitList hits={shown} go={go} captures={captures} onCaptures={toggleCaptures} />
              {hits.length > SHOWN && (
                <button
                  type="button"
                  onClick={() => expandSearchGroup(group)}
                  className={`mt-1 min-h-12 w-full rounded-lg text-sm font-semibold text-brand-700 active:bg-gray-100 ${all ? 'hidden' : ''}`}
                >
                  alle {hits.length} zeigen
                </button>
              )}
            </section>
          )
        })
      )}
    </SearchOverlay>
  )
}

/** Trefferliste: Zeile = Link; Tier-Treffer mit eigenem Knopf «＋ Erfassen» daneben (nicht verschachtelt). */
function HitList({
  hits,
  go,
  captures,
  onCaptures,
  hideSubtitle = false,
}: {
  hits: SearchHit[]
  go: (hit: Pick<SearchHit, 'to' | 'title' | 'icon'>) => void
  captures: ReadonlyMap<string, SearchAction[] | null>
  onCaptures: (h: SearchHit) => void
  hideSubtitle?: boolean
}) {
  return (
    <ul className="divide-y rounded-xl bg-white shadow-sm">
      {hits.map((h) => {
        const open = captures.has(h.key)
        const list = captures.get(h.key)
        return (
          <li key={h.key}>
            <div className="flex items-center">
              <Link
                to={h.to}
                onClick={(e) => {
                  e.preventDefault()
                  go(h)
                }}
                className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 py-2 active:bg-gray-50"
              >
                <AppIcon icon={h.icon ?? 'mehr'} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold text-gray-900">{h.animal ? <AnimalTag animal={h.animal} /> : h.title}</span>
                  {h.subtitle && !hideSubtitle && <span className="block truncate text-sm text-gray-600">{h.subtitle}</span>}
                </span>
              </Link>
              {h.captures && (
                <button
                  type="button"
                  onClick={() => onCaptures(h)}
                  aria-expanded={open}
                  aria-label={`Erfassen für ${h.title}`}
                  className={`mr-2 min-h-12 shrink-0 whitespace-nowrap rounded-lg border-2 border-brand-700 px-3 text-sm font-semibold ${open ? 'bg-brand-700 text-white' : 'bg-white text-brand-800 active:bg-gray-100'}`}
                >
                  ＋ Erfassen
                </button>
              )}
            </div>
            {open && (
              <nav aria-label={`Erfassen für ${h.title}`} className="grid grid-cols-2 gap-1.5 px-3 pb-3">
                {list == null ? (
                  <p className="col-span-2 text-sm text-gray-600">lädt …</p>
                ) : list.length === 0 ? (
                  <p className="col-span-2 text-sm text-gray-600">Keine Erfassungen für dieses Tier.</p>
                ) : (
                  list.map((a, i) => (
                    <Link
                      key={`${i}:${a.to}`}
                      to={a.to}
                      onClick={(e) => {
                        e.preventDefault()
                        go({ title: `${a.label}: ${h.title}`, icon: a.icon, to: a.to })
                      }}
                      className="flex min-h-12 items-center gap-2 rounded-lg border-2 border-gray-300 bg-white px-2.5 text-left text-sm font-medium text-gray-900 active:bg-gray-50"
                    >
                      <AppIcon icon={a.icon} size={24} />
                      <span className="min-w-0">{a.label}</span>
                    </Link>
                  ))
                )}
              </nav>
            )}
            {/* Direktknöpfe (Treffer ohne Erfassungsliste, z.B. aus anderen Modulen) */}
            {!h.captures && h.actions && h.actions.length > 0 && (
              <div className="flex flex-wrap gap-2 px-3 pb-2 pl-12">
                {h.actions.map((a) => (
                  <Link
                    key={a.to}
                    to={a.to}
                    onClick={(e) => {
                      e.preventDefault()
                      go({ title: `${a.label}: ${h.title}`, icon: a.icon, to: a.to })
                    }}
                    className="flex min-h-12 items-center gap-1.5 rounded-lg border border-gray-300 px-3 text-sm font-semibold text-gray-800 active:bg-gray-100"
                  >
                    <AppIcon icon={a.icon} size={24} />
                    {a.label}
                  </Link>
                ))}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

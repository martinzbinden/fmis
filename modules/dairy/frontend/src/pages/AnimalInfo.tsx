import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { shortEarTag } from '@fmis/core/earTag'
import AnimalOption from '@fmis/core/AnimalOption'
import { matchRead, useTagReader } from '@fmis/core/tagReader'
import TagReaderButton, { TagReaderFetchButtons, TagReaderPanel, TagReaderToggle, TagReaderWayButton } from '@fmis/core/TagReaderButton'
import SearchOverlay from '@fmis/core/SearchOverlay'
import { useFillHeight, useSearchOverlay } from '@fmis/core/searchFocus'
import { nameAndBirthMatch, parseAnimalQuery } from '@fmis/core/animalQuery'
import { useHerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { useQuery } from '../hooks/useQuery'
import { useSelectionSettings } from '../hooks/useSelectionSettings'
import AnimalSheet, { nameOf } from '../components/animalInfo/AnimalSheet'
import { loadInfo } from '../components/animalInfo/data'
import { AnimalListPanel } from '../components/AnimalPicker'
import { tierInfoPath } from '../lib/animalLinks'
import { matchAnimals, uniqueMatch } from '../lib/pregnancy'
import { speciesOf } from '../lib/species'

/** Tier-Info: Nummer tippen oder lesen → das Wichtigste zum Tier auf einen Blick, auf einem Handy-Bildschirm ohne Scrollen
 * (components/animalInfo/AnimalSheet.tsx). Ist ein Tier gewählt, bleibt von der Suche nur eine Zeile mit Knöpfen.
 * `embedded`: im Blatt des Kalenders (pages/Stall.tsx), `onClose` schliesst es. */
export default function AnimalInfo({ moduleKey, embedded = false, onClose }: { moduleKey: string; embedded?: boolean; onClose?: () => void }) {
  const species = speciesOf(moduleKey)
  // Gewichtung der Zuchtauswahl (Grundwert der Tierart): erst rechnen, wenn gelesen
  const selection = useSelectionSettings(moduleKey, species)
  const { data } = useQuery((pg) => (selection.ready ? loadInfo(pg, species, selection.settings) : Promise.resolve(undefined)), [species, selection.ready, selection.settings])
  // Rechenwerte (Schwellen, Ampel, «besamen ab»): Werte der heutigen Gruppe des Tiers, sonst Grundwert der Tierart
  const calc = useHerdCalc({ members: true })
  const [query, setQuery] = useState('')
  // gewähltes Tier in der Adresse (?tier=): nach einer Kachel und «Zurück» wieder da
  const [params, setParams] = useSearchParams()
  const id = params.get('tier')
  const setId = (animalId: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        next.set('tier', animalId)
        next.delete('erfassen')
        return next
      },
      { replace: true },
    )
  // Link zur Tier-Info eines anderen Tiers (Eltern, Nachkommen): eingebettet (Stall) nur ?tier= wechseln, damit das
  // Blatt offen bleibt; sonst die Tier-Info-Seite (neuer Verlaufseintrag, «Zurück» führt zum vorigen Tier)
  const infoLink = (animalId: string) => {
    if (!embedded) return tierInfoPath(moduleKey, animalId)
    const next = new URLSearchParams(params)
    next.set('tier', animalId)
    next.delete('erfassen')
    return `?${next.toString()}`
  }
  const root = useRef<HTMLDivElement>(null)
  const lastId = useRef(id)
  useEffect(() => {
    // nach einem Link zu einem verwandten Tier oben beginnen; eingebettet scrollt das Blatt des Stalls (Elternelement)
    if (lastId.current && id && lastId.current !== id) {
      if (!embedded) window.scrollTo(0, 0)
      else if (root.current?.parentElement) root.current.parentElement.scrollTop = 0
    }
    lastId.current = id
  }, [id, embedded])
  // ?erfassen=1 (Suche/Menü «Gewicht / Klassieren CH-TAX»): mit Tier gleich das Erfassen-Menü öffnen,
  // ohne Tier zuerst das Suchfeld (das Menü öffnet dann beim gewählten Tier)
  const [wantCapture, setWantCapture] = useState(() => params.get('erfassen') === '1')
  /** Tier, bei dem das Menü gleich offen ist */
  const [captureFor, setCaptureFor] = useState<string | null>(() => (wantCapture ? id : null))
  const [listOpen, setListOpen] = useState(false)
  // Suche bei gewähltem Tier aufgeklappt (🔍)
  const [searchOpen, setSearchOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  // Handy: Suchfeld ganz oben, Treffer bis zur Tastatur (core/SearchOverlay.tsx)
  const overlay = useSearchOverlay()
  const closeOverlay = overlay.close
  // Tierliste (☰) füllt die Anzeige bis zum festen Fussbereich; im Vollbild-Suchfeld scrollt die Fläche selbst,
  // eingebettet (Stall, eigenes Blatt mit Höhengrenze) bleibt es bei der festen Höhe
  const fill = useFillHeight(listOpen && !embedded && !overlay.active)
  const animals = useMemo(() => data?.animals ?? [], [data])
  // aktive Tiere zuerst (gleiche Endziffern bei abgegangenen Tieren)
  // Nummer (Laufnummer, Ende der Ohrmarke), Name und Geburtsdatum, auch kombiniert: «Berta», «12.3.2021», «12.3.», «3.2021»
  const parsed = useMemo(() => parseAnimalQuery(query), [query])
  const matches = useMemo(() => {
    const { number, words, dates } = parsed
    if (!number && words.length === 0 && dates.length === 0) return []
    const base = number ? matchAnimals(animals, number) : animals
    const m = words.length || dates.length ? base.filter((a) => nameAndBirthMatch(parsed, a)) : base
    return [...m.filter((a) => a.status === 'aktiv'), ...m.filter((a) => a.status !== 'aktiv')]
  }, [animals, parsed])

  function show(animalId: string) {
    setId(animalId)
    setCaptureFor(wantCapture ? animalId : null)
    setWantCapture(false)
    closeSearch()
    input.current?.blur()
    closeOverlay()
  }
  function closeSearch() {
    setSearchOpen(false)
    setListOpen(false)
    setQuery('')
  }
  function openSearch() {
    // Feld sofort zeigen und noch im Tipp fokussieren: nur so geht am Handy die Tastatur (und das Vollbild) auf
    flushSync(() => setSearchOpen(true))
    input.current?.focus()
  }

  const reader = useTagReader({
    moduleKey,
    onRead: (read) => {
      const a = matchRead(read, animals)
      if (!a) return { text: `${shortEarTag(read.earTag)}: nicht im Bestand`, tone: 'error' }
      show(a.id)
      return nameOf(a)
    },
  })

  const ctx = id ? data?.context.get(id) : undefined
  useEffect(() => {
    if (wantCapture && !id) input.current?.focus()
    // nur beim Öffnen der Seite
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Vollbild-Suche mit «←» verlassen: bei gewähltem Tier wieder nur die Zeile mit den Knöpfen
  const wasActive = useRef(false)
  useEffect(() => {
    if (wasActive.current && !overlay.active && id) closeSearch()
    wasActive.current = overlay.active
  }, [overlay.active, id])

  // eingeklappt schon während des Ladens, damit nichts springt; ein unbekanntes Tier zeigt die Suche
  const chosen = !!id && (!data || !!ctx)
  const collapsed = chosen && !searchOpen
  const iconButton = 'grid h-11 w-11 shrink-0 place-items-center rounded-lg border-2 text-lg'
  const iconTone = (on: boolean) => (on ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-400 bg-white text-gray-800')
  // im Kalender hat neben den Knöpfen des Lesers kein sichtbarer Titel Platz
  const title = embedded && <h2 className={chosen && (reader.available || reader.canChooseWay) ? 'sr-only' : 'min-w-0 truncate text-sm font-semibold text-gray-700'}>Tier-Info</h2>
  const closeButton = onClose && (
    <button type="button" onClick={onClose} aria-label="Tier-Info ausblenden" className="ml-auto grid h-11 w-11 shrink-0 place-items-center rounded-full text-lg active:bg-gray-200">
      ✕
    </button>
  )

  return (
    <div ref={root} className={`mx-auto flex max-w-lg flex-col gap-1.5 px-3 ${embedded ? 'pb-3' : 'pb-24 pt-2'}`}>
      {!embedded && !ctx && <h1 className="sr-only">Tier-Info</h1>}
      {(chosen || embedded) && (
        <div className={embedded ? 'sticky top-0 z-10 -mx-3 flex items-center gap-1.5 bg-gray-100 px-3 py-1' : 'flex items-center gap-1.5'}>
          {title}
          {chosen && (
            <>
              <button type="button" onClick={() => (searchOpen ? closeSearch() : openSearch())} aria-expanded={searchOpen} aria-label="Anderes Tier suchen" className={`${iconButton} ${iconTone(searchOpen)}`}>
                <span aria-hidden>🔍</span>
              </button>
              <TagReaderToggle reader={reader} />
              <TagReaderFetchButtons reader={reader} />
              <button type="button" onClick={() => setListOpen((o) => !o)} aria-expanded={listOpen} aria-label="Tiere als Liste" className={`${iconButton} ${iconTone(listOpen)}`}>
                ☰
              </button>
              {/* bei laufendem Leser ist die Zeile am Handy voll, dann gibt es an der Verbindung auch nichts zu wählen */}
              {!reader.on && <TagReaderWayButton reader={reader} compact />}
            </>
          )}
          {closeButton}
        </div>
      )}
      {chosen && <TagReaderPanel reader={reader} />}
      <SearchOverlay control={overlay} label="Tier-Info Suche" className={collapsed && !listOpen ? 'hidden' : 'space-y-2'} bodyClassName="space-y-2 empty:hidden" field={
      <div className={collapsed ? 'hidden' : 'flex min-w-0 flex-1 items-start gap-2'}>
        <div className="min-w-0 flex-1">
          <input
            ref={input}
            value={query}
            onChange={(e) => {
              const v = e.target.value.slice(0, 40)
              setQuery(v)
              // nur eine reine Nummer springt direkt zum Tier (Name und Datum zeigen die Liste)
              const one = /^[\d\s]+$/.test(v) ? uniqueMatch(animals, v) : null
              if (one) show(one.id)
            }}
            onKeyDown={(e) => e.key === 'Enter' && matches[0] && show(matches[0].id)}
            // ein Feld für Nummer, Name und Datum: normale Tastatur, ohne Umschalten
            inputMode="text"
            enterKeyHint="go"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Nummer, Name, Datum"
            aria-label="Laufnummer, Ende der Ohrmarke, Name oder Geburtsdatum"
            className="min-h-12 w-full rounded-lg border-2 border-gray-500 px-3 text-xl focus:border-brand-700 focus:outline-none"
          />
        </div>
        {/* bei gewähltem Tier steht ☰ in der Zeile darüber, im Vollbild ist sie verdeckt */}
        <button
          type="button"
          onClick={() => setListOpen((o) => !o)}
          aria-expanded={listOpen}
          aria-label="Tiere als Liste"
          className={`${chosen && !overlay.active ? 'hidden' : ''} min-h-12 shrink-0 rounded-lg border-2 px-3 font-medium ${listOpen ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-400 bg-white text-gray-800'}`}
        >
          ☰
        </button>
      </div>
      }>
      {/* eigene Zeile: neben dem Feld bliebe am Handy zu wenig Breite für die Eingabe */}
      {!chosen && <TagReaderButton reader={reader} />}
      {listOpen && (
        <div ref={fill.ref}>
        <AnimalListPanel
          tall={overlay.active}
          maxHeight={fill.height}
          animals={animals.filter((a) => a.status === 'aktiv')}
          selected={[]}
          onPick={(animalId) => {
            show(animalId)
          }}
        />
        </div>
      )}
      {query.trim() && matches.length > 0 && !(matches.length === 1 && matches[0].id === id) && (
        <ul className={`divide-y rounded-lg border-2 border-gray-300 bg-white ${overlay.active ? '' : 'max-h-64 overflow-y-auto'}`}>
          {matches.length > 4 && <li className="px-3 py-1 text-xs text-gray-600">{matches.length} Tiere passen</li>}
          {matches.map((a) => (
            <li key={a.id}>
              <button type="button" onClick={() => show(a.id)} className={`flex min-h-11 w-full items-center px-3 text-left ${a.id === id ? 'bg-brand-50' : ''}`}>
                <AnimalOption animal={a} extra={a.status !== 'aktiv' && <span>{a.status}</span>} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {query.trim() && matches.length === 0 && <p className="text-sm text-gray-700">Kein Tier für «{query.trim()}».</p>}
      </SearchOverlay>

      {!data && <p className="text-center text-gray-500">Lädt…</p>}
      {data && !ctx && wantCapture && <p className="rounded-lg border-2 border-brand-700 bg-white p-3 text-sm font-medium text-brand-900">Zuerst das Tier wählen, dann öffnet sich «＋ Erfassen» (Gewicht, CH-TAX und mehr).</p>}
      {data && !ctx && !query && !listOpen && <p className="rounded-lg bg-white p-4 text-sm text-gray-700 shadow-sm">Laufnummer, die letzten Ziffern der Ohrmarke, den Namen oder das Geburtsdatum eintippen, z.B. «12.3.2021», «12.3.» (jedes Jahr) oder «3.2021» (ganzer Monat). Name und Datum lassen sich kombinieren. Oder mit dem Lesegerät lesen.</p>}

      {data && ctx && <AnimalSheet key={ctx.animal.id} moduleKey={moduleKey} ctx={ctx} data={data} calc={calc} infoLink={infoLink} initialOpen={captureFor === ctx.animal.id ? 'erfassen' : null} />}
    </div>
  )
}

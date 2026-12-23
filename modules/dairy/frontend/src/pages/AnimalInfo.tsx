import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import { useDb } from '@fmis/core/DbContext'
import { errorText } from '@fmis/core/toast'
import { animalKey, shortEarTag } from '@fmis/core/earTag'
import AnimalTag from '@fmis/core/AnimalTag'
import AnimalOption from '@fmis/core/AnimalOption'
import { matchRead, useTagReader } from '@fmis/core/tagReader'
import TagReaderButton from '@fmis/core/TagReaderButton'
import SearchOverlay from '@fmis/core/SearchOverlay'
import { useFillHeight, useSearchOverlay } from '@fmis/core/searchFocus'
import { useQuery } from '../hooks/useQuery'
import { WatchlistPicker } from '../components/AnimalWarnings'
import AnimalTimeline from '../components/AnimalTimeline'
import { DescendantList, loadPedigreeData, PedigreeName } from '../components/PedigreeTree'
import { tierInfoPath } from '../lib/animalLinks'
import { descendantsOf, herdByKeyOf, litterOf, provisionalNumbers, type RelBirth } from '../lib/relatives'
import type { DamYoung } from '../lib/provisional'
import { eventsOf, loadAnimalEvents } from '../lib/animalWarnings'
import { cullingReasons, fmtCells } from '../lib/culling'
import { CULLING_SPEC } from '../lib/cullingSettings'
import { useHerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { useCalcSet } from '../hooks/useCalcSet'
import { cullingInput } from '../lib/herdContext'
import GroupJump from '../components/GroupJump'
import CaptureMenu from '../components/CaptureMenu'
import SlaughterBox from '../components/SlaughterBox'
import GroupChangePicker from '../components/GroupChangePicker'
import { useHasPermission } from '@fmis/core/AuthContext'
import { animalLink, animalProvider } from '@fmis/core/animals'
import { fmtInbreeding, inbreedingClass } from '../lib/inbreeding'
import { rankLambs } from '../lib/lambSelection'
import { loadLambSelection } from '../lib/lambSelectionData'
import { fmtAge, fmtDate, isoDate, localTodayIso, num } from '../lib/format'
import { likelyBirth, shiftText } from '../lib/gestationHint'
import { AnimalListPanel } from '../components/AnimalPicker'
import { matchAnimals, METHOD_LABEL, RESULT_LABEL, uniqueMatch } from '../lib/pregnancy'
import { nameAndBirthMatch, parseAnimalQuery } from '@fmis/core/animalQuery'
import { speciesOf } from '../lib/species'
import { withdrawalUntil } from '../lib/treatments'
import { clawStatusByAnimal, examSummary, loadClawExams } from '../lib/clawHealth'
import { useSelectionSettings } from '../hooks/useSelectionSettings'
import type { SelectionSettings } from '../lib/lambSelection'
import { preselectionLabel, type Preselection, type Recommendation } from '../lib/lambRecommendation'
import { choiceOfKey, recommendationsFor, saveDecision, type LambSelectionData } from '../lib/lambSelectionData'
import ChoiceScale from '../components/ChoiceScale'
import TapInfo from '../components/TapInfo'
import type { Animal, AnimalJournalEntry } from '../types'

async function loadInfo(pg: PGlite, species: 'cattle' | 'sheep', selection: SelectionSettings) {
  const today = localTodayIso()
  const sel = await loadLambSelection(pg, species, today)
  const [pedigree, events, journal, claws, young, mast] = await Promise.all([
    loadPedigreeData(pg, sel.context, species),
    loadAnimalEvents(pg),
    pg.query<AnimalJournalEntry>(
      "select * from animal_journal where deleted_at is null and (category in ('krankheit', 'behandlung') or withdrawal_milk_days is not null or withdrawal_meat_days is not null) order by entry_date desc",
    ),
    loadClawExams(pg),
    // alle Jungtiere aus Geburten: provisorische Nummer der noch nicht markierten (Nummer im Wurf zählt alle)
    pg.query<Record<string, unknown>>(
      `select o.id, o.birth_id, o.import_key, o.sex, o.stillborn, o.died_24h, o.died_on, o.ear_tag, b.dam_id
       from birth_offspring o join births b on b.id = o.birth_id where o.deleted_at is null and b.deleted_at is null`,
    ),
    loadMast(species),
  ])
  const lambs = rankLambs({
    candidates: sel.candidates,
    dams: sel.dams,
    sireValues: sel.sireValues,
    inbreeding: (dam, sire) => sel.inbreeding.offspring(dam, sire),
    decisions: new Map([...sel.decisions].map(([k, d]) => [k, d.purpose])),
    settings: selection,
    today,
  })
  const journalByAnimal = new Map<string, AnimalJournalEntry[]>()
  for (const j of journal.rows) {
    const e = {
      ...j,
      entry_date: isoDate(j.entry_date)!,
      last_date: isoDate(j.last_date),
      release_milk_date: isoDate(j.release_milk_date),
      release_meat_date: isoDate(j.release_meat_date),
      withdrawal_milk_days: num(j.withdrawal_milk_days),
      withdrawal_meat_days: num(j.withdrawal_meat_days),
      withdrawal_factor: num(j.withdrawal_factor),
    }
    if (!e.animal_id) continue
    journalByAnimal.set(e.animal_id, [...(journalByAnimal.get(e.animal_id) ?? []), e])
  }
  const youngRows: (DamYoung & { dam_id: string })[] = young.rows.map((o) => ({
    id: String(o.id),
    birth_id: String(o.birth_id),
    dam_id: String(o.dam_id),
    import_key: o.import_key == null ? null : String(o.import_key),
    sex: (o.sex as 'w' | 'm' | null) ?? null,
    stillborn: Boolean(o.stillborn),
    died_24h: Boolean(o.died_24h),
    died_on: isoDate(o.died_on),
    ear_tag: o.ear_tag == null ? null : String(o.ear_tag),
  }))
  // Geburten aller Mütter (für Nachkommen eines Vaters und Wurfgeschwister)
  const births: RelBirth[] = [...sel.context.values()].flatMap((c) => c.births.map((b) => ({ ...b, dam_id: c.animal.id })))
  return {
    today,
    births,
    herdByKey: herdByKeyOf([...sel.context.values()].map((c) => c.animal)),
    provNr: provisionalNumbers(youngRows, (damId) => {
      const d = sel.context.get(damId)?.animal
      return d ? (d.lauf_nr ?? shortEarTag(d.ear_tag)) : null
    }),
    mast,
    context: sel.context,
    animals: [...sel.context.values()].map((c) => c.animal),
    lambByAnimal: new Map(lambs.filter((l) => l.animal_id).map((l) => [l.animal_id!, l])),
    sel,
    recommendations: recommendationsFor(lambs, sel, selection, species),
    pedigree,
    events,
    journalByAnimal,
    claws: clawStatusByAnimal(claws, species, today),
  }
}

/** Masttiere im Mastplaner (nur Schafe, nur wenn das Modul aktiv ist): Schlüssel → Ziel ihrer Tierseite. */
async function loadMast(species: 'cattle' | 'sheep'): Promise<Map<string, string>> {
  const p = species === 'sheep' ? animalProvider('livestock') : undefined
  if (!p) return new Map()
  const list = await p.listAnimals().catch(() => [])
  const out = new Map<string, string>()
  for (const a of list) {
    const k = animalKey(a.ear_tag)
    const to = animalLink(a)
    if (k && to) out.set(k, to)
  }
  return out
}

const DAY = 86_400_000
const daysAgo = (iso: string, today: string) => Math.round((Date.parse(today) - Date.parse(iso)) / DAY)
const nameOf = (a: Pick<Animal, 'lauf_nr' | 'ear_tag' | 'name'>) => `${a.lauf_nr ? `${a.lauf_nr} · ` : ''}${shortEarTag(a.ear_tag)}${a.name ? ` ${a.name}` : ''}`

/** Tier-Info: Nummer tippen oder lesen → das Wichtigste zum Tier auf einen Blick
 * (für das Handy, ohne Scrollen). */
export default function AnimalInfo({ moduleKey, embedded = false }: { moduleKey: string; embedded?: boolean }) {
  const species = speciesOf(moduleKey)
  const word = species === 'sheep' ? { birth: 'Ablammung', mating: 'Belegung', sire: 'Widder', youngPl: 'Lämmer' } : { birth: 'Abkalbung', mating: 'Besamung', sire: 'Stier', youngPl: 'Kälber' }
  // Gewichtung der Zuchtauswahl (Grundwert der Tierart): erst rechnen, wenn gelesen
  const selection = useSelectionSettings(moduleKey, species)
  const { data } = useQuery((pg) => (selection.ready ? loadInfo(pg, species, selection.settings) : Promise.resolve(undefined)), [species, selection.ready, selection.settings])
  // Schwellen der Ausmerzliste: Werte der heutigen Gruppe des Tiers, sonst Grundwert der Tierart
  const thresholdSet = useCalcSet(CULLING_SPEC, moduleKey, species, useHerdCalc({ members: true }))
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
  const [picking, setPicking] = useState(false)
  // ?erfassen=1 (Suche/Menü «Gewicht / Klassieren CH-TAX»): mit Tier gleich das Erfassen-Menü öffnen,
  // ohne Tier zuerst das Suchfeld (das Menü öffnet dann beim gewählten Tier)
  const [wantCapture, setWantCapture] = useState(() => params.get('erfassen') === '1')
  const [capturing, setCapturing] = useState(() => wantCapture && !!id)
  const [changingGroup, setChangingGroup] = useState(false)
  // nach einem Gruppenwechsel den Knopf «Gruppe …» neu lesen
  const [groupVersion, setGroupVersion] = useState(0)
  const canMove = useHasPermission('tiere:herden:write') && !!animalProvider(moduleKey)
  const [listOpen, setListOpen] = useState(false)
  const [listMsg, setListMsg] = useState<string | null>(null)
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
    setPicking(false)
    setCapturing(wantCapture)
    setWantCapture(false)
    setChangingGroup(false)
    setListMsg(null)
    input.current?.blur()
    closeOverlay()
  }

  const reader = useTagReader({
    moduleKey,
    onRead: (read) => {
      const a = matchRead(read, animals)
      if (!a) return { text: `${shortEarTag(read.earTag)}: nicht im Bestand`, tone: 'error' }
      show(a.id)
      setQuery('')
      return nameOf(a)
    },
  })

  const ctx = id ? data?.context.get(id) : undefined
  useEffect(() => {
    if (wantCapture && !id) input.current?.focus()
    // nur beim Öffnen der Seite
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div ref={root} className={`mx-auto flex max-w-lg flex-col gap-2 p-3 ${embedded ? '' : 'pb-24'}`}>
      {!embedded && !ctx && <h1 className="sr-only">Tier-Info</h1>}
      <SearchOverlay control={overlay} label="Tier-Info Suche" className="space-y-2" bodyClassName="space-y-2 empty:hidden" field={
      <div className="flex min-w-0 flex-1 items-start gap-2">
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
        <button
          type="button"
          onClick={() => setListOpen((o) => !o)}
          aria-expanded={listOpen}
          aria-label="Tiere als Liste"
          className={`min-h-12 shrink-0 rounded-lg border-2 px-3 font-medium ${listOpen ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-400 bg-white text-gray-800'}`}
        >
          ☰
        </button>
      </div>
      }>
      {/* eigene Zeile: neben dem Feld bliebe am Handy zu wenig Breite für die Eingabe */}
      <TagReaderButton reader={reader} />
      {listOpen && (
        <div ref={fill.ref}>
        <AnimalListPanel
          tall={overlay.active}
          maxHeight={fill.height}
          animals={animals.filter((a) => a.status === 'aktiv')}
          selected={[]}
          onPick={(animalId) => {
            show(animalId)
            setQuery('')
            setListOpen(false)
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

      {data && ctx && (() => {
        const a = ctx.animal
        const today = data.today
        const key = animalKey(a.ear_tag) ?? a.ear_tag
        const { pedigreeByKey } = data.pedigree
        const node = pedigreeByKey.get(key)
        // Geburt, aus der das Tier stammt: Eltern, falls der Stammbaum (noch) fehlt, und Wurfgeschwister
        const litter = litterOf(key, data.births, data.herdByKey)
        const sireKey = node?.sire_key ?? litter?.birth.sire_key ?? animalKey(litter?.birth.sire_ear_tag) ?? null
        const sire = sireKey ? pedigreeByKey.get(sireKey) : undefined
        const damKey = node?.dam_key ?? (litter ? animalKey(data.context.get(litter.birth.dam_id)?.animal.ear_tag) : null)
        const descendants = descendantsOf({ animalId: a.id, key, births: data.births, pedigree: pedigreeByKey.values(), herdByKey: data.herdByKey })
        // Elterntier: im Bestand mit Tier-Info, sonst Stammbaum-Ansicht (falls dort bekannt), sonst nur die Nummer
        const parent = (k: string | null, fallback: { ear_tag: string | null; name?: string | null } | null) => {
          if (!k) return '?'
          const herd = data.herdByKey.get(k)
          const pn = pedigreeByKey.get(k)
          if (herd || pn) return <PedigreeName node={pn ?? { ear_tag: herd!.ear_tag, name: herd!.name }} herd={herd} to={herd ? infoLink(herd.id) : `/${moduleKey}/stammbaum/${encodeURIComponent(k)}`} />
          return <AnimalTag animal={fallback ?? { ear_tag: k }} />
        }
        const f = data.pedigree.inbreeding.inbreeding(key)
        const lamb = data.lambByAnimal.get(a.id)
        const p = ctx.performance
        const ev = eventsOf(data.events, a.id)
        const lastBirth = ctx.births.at(-1)
        const lastService = ctx.fertility.last_service
        const preg = ctx.pregnancy ?? (ev.checks[0] ? { result: ev.checks[0].result, date: ev.checks[0].check_date, method: ev.checks[0].method, examiner: ev.checks[0].examiner, weeks: null } : null)
        const journal = data.journalByAnimal.get(a.id) ?? []
        const until = (kind: 'milk' | 'meat') =>
          journal
            .map((j) => withdrawalUntil(j, kind))
            .filter((d): d is string => d != null && d >= today)
            .sort()
            .at(-1)
        const milkUntil = until('milk')
        const meatUntil = until('meat')
        const lastTreatment = journal[0]
        const claw = data.claws.get(a.id)
        const reasons = a.sex !== 'm' && (ctx.births.length > 0 || ctx.lactationNumber) ? cullingReasons(cullingInput(ctx, species), thresholdSet.forAnimal(a.id)) : []
        const lastScc = ctx.currentLactationScc.filter((v): v is number => v != null).at(-1)
        const inactive = a.status !== 'aktiv'
        return (
          <article className="space-y-2">
            <header className={`rounded-lg px-3 py-2 text-white ${inactive ? 'bg-gray-500' : 'bg-gray-900'}`}>
              <div className="flex items-baseline justify-between gap-2">
                <h1 className="min-w-0 text-xl font-bold">
                  <AnimalTag animal={a} />
                </h1>
                <span className="shrink-0 text-lg">{a.sex === 'm' ? '♂' : '♀'}</span>
              </div>
              <div className="text-sm text-gray-200">
                {fmtAge(a.birth_date, today)}
                {a.birth_date ? ` · geb. ${fmtDate(a.birth_date)}` : ''}
                {a.breed_code ? ` · ${a.breed_code}` : ''}
                {ctx.lactationNumber ? ` · ${ctx.lactationNumber}. Lakt.` : ''}
                {inactive ? ` · ${a.status}` : ''}
              </div>
              <GroupJump key={`${a.id}:${groupVersion}`} moduleKey={moduleKey} animalId={a.id} className="mt-2 border-white bg-white" />
            </header>

            {(milkUntil || meatUntil) && (
              <div className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white">
                ⚠ Absetzfrist {milkUntil ? `Milch bis ${fmtDate(milkUntil)}` : ''}
                {milkUntil && meatUntil ? ' · ' : ''}
                {meatUntil ? `Fleisch bis ${fmtDate(meatUntil)}` : ''}
              </div>
            )}
            {ev.lists.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {ev.lists.map((l) =>
                  l.reason ? (
                    // Grund nur nach Antippen (am Handy gibt es kein title)
                    <TapInfo key={l.entryId} info={`${l.name}: ${l.reason}`} title={l.reason} className="min-h-8 rounded-full bg-sky-100 px-2 text-xs font-medium text-sky-900">
                      📋 {l.name} <span aria-hidden>ⓘ</span>
                    </TapInfo>
                  ) : (
                    <span key={l.entryId} className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-900">
                      📋 {l.name}
                    </span>
                  ),
                )}
              </div>
            )}

            {/* Rindvieh: Schlachtwert, messen und vormerken gleich hier, auch im Kalender (Blatt über der Liste) */}
            {species === 'cattle' && !inactive && <SlaughterBox key={a.id} moduleKey={moduleKey} animalId={a.id} label={nameOf(a)} cattle markable={a.sex !== 'm'} />}
            <div className="grid grid-cols-2 gap-1.5">
              <Tile label="Abstammung" to={`../tiere/${a.id}#abstammung`}>
                {/* Vater und Mutter je mit eigenem Link (Tier-Info bzw. Stammbaum), über dem Link der Kachel */}
                <Line className="py-0.5">
                  V {parent(sireKey, litter ? { ear_tag: litter.birth.sire_ear_tag, name: litter.birth.sire_name } : null)}
                  {sire?.bv ? ` (${sire.bv.label} ${sire.bv.value})` : ''}
                </Line>
                <Line className="py-0.5">M {parent(damKey, null)}</Line>
                {f > 0 && <Line className={inbreedingClass(f) === 'high' || inbreedingClass(f) === 'medium' ? 'text-red-700' : ''}>Inzucht {fmtInbreeding(f)}</Line>}
              </Tile>
              <Tile label={lamb && !p?.idx_performance ? 'Index (Abstammung)' : 'Index Leistung / Zellzahl'} to={lamb && !p?.idx_performance ? `../selektion?tier=${a.id}` : `../tiere/${a.id}#kennzahlen`}>
                {lamb && !p?.idx_performance ? (
                  <>
                    <Big tone={lamb.index != null && lamb.index < 95 ? 'bad' : lamb.index != null && lamb.index > 105 ? 'good' : undefined}>{lamb.index != null ? Math.round(lamb.index) : '–'}</Big>
                  </>
                ) : (
                  <>
                    <Big tone={p?.idx_performance != null && p.idx_performance < 95 ? 'bad' : p?.idx_performance != null && p.idx_performance > 105 ? 'good' : undefined}>
                      {p?.idx_performance != null ? Math.round(p.idx_performance) : '–'} / {p?.idx_scc != null ? Math.round(p.idx_scc) : '–'}
                    </Big>
                    {p?.performance_rel != null && <Line>{Math.round(p.performance_rel * 100)} % ggü. Gleichaltrigen</Line>}
                  </>
                )}
              </Tile>
              <Tile label={`Letzte ${word.birth}`} to={`../tiere/${a.id}#geburten`}>
                {lastBirth ? (
                  <>
                    <Line strong>{fmtDate(lastBirth.birth_date)} · vor {daysAgo(lastBirth.birth_date, today)} T.</Line>
                    <Line>
                      {lastBirth.offspring.length > 1 ? `Wurf ${lastBirth.offspring.length}` : lastBirth.offspring.length === 1 ? 'Einling' : 'ohne Nachkommen'}
                      {lastBirth.offspring.some((o) => o.stillborn || o.died_24h) ? `, ${lastBirth.offspring.filter((o) => !o.stillborn && !o.died_24h).length} lebend` : ''}
                      {ctx.births.length > 1 ? ` · ${ctx.births.length}. Geburt` : ''}
                    </Line>
                  </>
                ) : (
                  <Line>keine</Line>
                )}
              </Tile>
              <Tile label={`Letzte ${word.mating}`} to={`../tiere/${a.id}#belegungen`}>
                {lastService && (!lastBirth || lastService.service_date > lastBirth.birth_date) ? (
                  <>
                    <Line strong>
                      {fmtDate(lastService.service_date)}
                      {lastService.service_to ? `–${fmtDate(lastService.service_to)}` : ''}
                    </Line>
                    <Line>{lastService.sire_name ?? lastService.sire_key ?? `${word.sire} ?`}</Line>
                    {ctx.fertility.expected_birth && <Line>erw. {word.birth} {fmtDate(ctx.fertility.expected_birth)}</Line>}
                    {/* Vaterrasse trug auf dem Betrieb bisher kürzer oder länger (lib/gestationHint.ts) */}
                    {ctx.fertility.expected_birth && ctx.gestationShift && (
                      <div className="text-xs leading-snug text-gray-600" title={shiftText(ctx.gestationShift, ctx.fertility.expected_birth, fmtDate)}>
                        eher {fmtDate(likelyBirth(ctx.fertility.expected_birth, ctx.gestationShift))}: Vaterrasse {ctx.gestationShift.breed} Ø {ctx.gestationShift.mean} T. ({ctx.gestationShift.n} Abkalbungen)
                      </div>
                    )}
                  </>
                ) : (
                  <Line>{lastBirth ? `seit der ${word.birth} keine` : 'keine'}</Line>
                )}
              </Tile>
              <Tile label="Trächtigkeit" to={`../tiere/${a.id}#kennzahlen`}>
                {preg ? (
                  <>
                    <Big tone={preg.result === 'ja' ? 'good' : preg.result === 'nein' ? 'bad' : undefined}>{RESULT_LABEL[preg.result]}</Big>
                    <Line>
                      {fmtDate(preg.date)}
                      {preg.method ? ` · ${METHOD_LABEL[preg.method]}` : ''}
                    </Line>
                  </>
                ) : (
                  <Line>keine Meldung</Line>
                )}
              </Tile>
              <Tile label="Zellzahl" to={`../tiere/${a.id}#milchproben`}>
                {p?.scc_geo_12m != null || lastScc != null ? (
                  <>
                    <Line strong>Ø 12 Mt. {p?.scc_geo_12m != null ? fmtCells(p.scc_geo_12m) : '–'}</Line>
                    <Line>letzte {lastScc != null ? fmtCells(lastScc) : '–'}</Line>
                  </>
                ) : (
                  <Line>keine Proben</Line>
                )}
              </Tile>
              <Tile label="Gesundheit / Klauen" to={`../tiere/${a.id}#${claw && !lastTreatment ? 'klauen' : 'journal'}`}>
                <Line strong={!!lastTreatment}>
                  {lastTreatment ? `${fmtDate(lastTreatment.entry_date)} ${lastTreatment.diagnosis ?? lastTreatment.medication ?? lastTreatment.text ?? ''}` : 'keine Behandlung'}
                </Line>
                {claw ? (
                  <Line className={(claw.mh ?? 0) >= 3 || claw.lame ? 'font-semibold text-red-700' : ''}>
                    🐾 {fmtDate(claw.last.exam_date)}: {examSummary(claw.last, species)}
                  </Line>
                ) : (
                  <Line>🐾 nicht beurteilt</Line>
                )}
              </Tile>
              <Tile label="Ausmerzliste" to={`../ausmerzen?tier=${a.id}`}>
                {reasons.length > 0 ? (
                  <>
                    <Line strong className="text-red-700">
                      {reasons.length} {reasons.length === 1 ? 'Grund' : 'Gründe'}
                    </Line>
                    <Line>{reasons[0].text}</Line>
                  </>
                ) : (
                  <Line>keine Gründe</Line>
                )}
              </Tile>
            </div>

            {species === 'sheep' && !inactive && !lamb && a.sex !== 'm' && <SlaughterBox key={a.id} moduleKey={moduleKey} animalId={a.id} label={nameOf(a)} cattle={false} markable />}

            {descendants.length > 0 && (
              <section className="rounded-lg bg-white px-2.5 py-1.5 shadow-sm">
                <h2 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  {word.youngPl} · {descendants.length}
                </h2>
                <DescendantList key={a.id} list={descendants} moduleKey={moduleKey} infoLink={infoLink} provNr={data.provNr} mast={data.mast} label={`${word.youngPl} von ${nameOf(a)}`} />
              </section>
            )}
            {litter && litter.siblings.length > 0 && (
              <section className="rounded-lg bg-white px-2.5 py-1.5 shadow-sm">
                <h2 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Geschwister im Wurf · {fmtDate(litter.birth.birth_date)}</h2>
                <DescendantList key={a.id} list={litter.siblings} moduleKey={moduleKey} infoLink={infoLink} provNr={data.provNr} mast={data.mast} label={`Geschwister von ${nameOf(a)}`} />
              </section>
            )}

            {/* Jungtier ohne eigene Laktation: Zuchtauswahl gleich hier (lib/lambSelectionData.ts) */}
            {lamb && !ctx.lactationNumber && !inactive && (
              <InfoChoice key={lamb.key} moduleKey={moduleKey} animalId={a.id} lambKey={lamb.key} sel={data.sel} rec={data.recommendations.get(lamb.key) ?? null} today={today} />
            )}

            {/* Knöpfe zwei pro Zeile (Handy); das Erfassen-Menü öffnet sich darunter über die ganze Breite */}
            <div className="flex flex-wrap gap-2 [&>a]:basis-[calc(50%-0.25rem)] [&>button]:basis-[calc(50%-0.25rem)]">
              <Link to={`../tiere/${a.id}`} relative="path" className="flex min-h-11 flex-1 items-center justify-center rounded-lg border-2 border-gray-300 bg-white font-semibold text-brand-800">
                Details ›
              </Link>
              <button
                type="button"
                onClick={() => {
                  setPicking((v) => !v)
                  setChangingGroup(false)
                }}
                aria-expanded={picking} className="min-h-11 flex-1 rounded-lg border-2 border-brand-700 bg-white font-semibold text-brand-800">
                + Merkliste
              </button>
              {/* Gruppenwechsel (Modul Tiere): nur Tiere im Bestand, mit Recht auf die Tiergruppen */}
              {!inactive && canMove && (
                <button
                  type="button"
                  onClick={() => {
                    setChangingGroup((v) => !v)
                    setPicking(false)
                  }}
                  aria-expanded={changingGroup}
                  className={`min-h-11 flex-1 rounded-lg border-2 border-brand-700 font-semibold ${changingGroup ? 'bg-brand-700 text-white' : 'bg-white text-brand-800'}`}
                >
                  ⇄ Gruppe
                </button>
              )}
              {/* Erfassungen mit diesem Tier (Geburt, Trächtigkeit, Behandlung …), nur für Tiere im Bestand */}
              {!inactive && <CaptureMenu moduleKey={moduleKey} animal={a} open={capturing} onToggle={() => setCapturing((v) => !v)} />}
            </div>
            {listMsg && <p className="text-sm font-semibold text-green-800">✓ {listMsg}</p>}
            {changingGroup && (
              <GroupChangePicker
                moduleKey={moduleKey}
                animalId={a.id}
                sheep={species === 'sheep'}
                onDone={(msg) => {
                  setChangingGroup(false)
                  setGroupVersion((v) => v + 1)
                  setListMsg(msg)
                }}
              />
            )}
            {picking && (
              <WatchlistPicker
                animalIds={[a.id]}
                reason={null}
                onDone={(msg) => {
                  setPicking(false)
                  setListMsg(msg)
                }}
              />
            )}
            <AnimalTimeline animal={a} species={species} moduleKey={moduleKey} />
          </article>
        )
      })()}
    </div>
  )
}

/** Zuchtauswahl in der Tier-Info: Empfehlung mit Begründung und die Skala wie nach der Geburt; ein Tipp speichert. */
function InfoChoice({ moduleKey, animalId, lambKey, sel, rec, today }: { moduleKey: string; animalId: string; lambKey: string; sel: LambSelectionData; rec: Recommendation | null; today: string }) {
  const db = useDb()
  const saved = choiceOfKey(sel, lambKey)
  // sofort anzeigen; die Tier-Info lädt danach neu
  const [shown, setShown] = useState<Preselection | null>(saved)
  useEffect(() => setShown(saved), [saved])
  const [error, setError] = useState<string | null>(null)
  function choose(next: Preselection | null) {
    setShown(next)
    setError(null)
    saveDecision(db, lambKey, next, sel.decisions.get(lambKey), today).catch((e) => {
      setShown(saved)
      setError(errorText(e, 'Speichern fehlgeschlagen'))
    })
  }
  return (
    <section className="space-y-1.5 rounded-lg bg-white p-2 shadow-sm">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Zuchtauswahl</h2>
        <Link to={`/${moduleKey}/selektion?tier=${animalId}`} className="text-xs text-brand-700">
          Selektion ›
        </Link>
      </div>
      {rec && (
        <p className="text-sm text-gray-800">
          Empfehlung: <b>{preselectionLabel(rec.choice)}</b>
          {rec.reasons.length > 0 && <span className="text-gray-600"> ({rec.reasons.join(', ')})</span>}
        </p>
      )}
      <ChoiceScale value={shown} recommended={rec?.choice} onChoose={choose} label="Zuchtauswahl" />
      {error && <p className="text-sm text-red-600">{error}</p>}
    </section>
  )
}

/** Kachel; mit `to` führt ein Tipp zu den Details (Abschnitt im Tierdetail, Liste beim Tier). Der Link sitzt auf dem
 * Titel und überdeckt die ganze Kachel (after:inset-0); Links darin (z.B. Eltern in «Abstammung») liegen mit
 * `relative z-10` darüber, ohne verschachtelte <a>. */
function Tile({ label, to, children }: { label: string; to?: string; children: ReactNode }) {
  const title = (
    <>
      <span className="truncate">{label}</span>
      {to && <span className="shrink-0 text-sm leading-none text-brand-700">›</span>}
    </>
  )
  return (
    <section className={`min-w-0 rounded-lg bg-white px-2.5 py-1.5 shadow-sm ${to ? 'relative has-[>h2>a:active]:bg-gray-50' : ''}`}>
      <h2 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
        {to ? (
          <Link to={to} relative="path" className="flex items-center justify-between gap-1 after:absolute after:inset-0 after:rounded-lg">
            {title}
          </Link>
        ) : (
          <span className="flex items-center justify-between gap-1">{title}</span>
        )}
      </h2>
      {children}
    </section>
  )
}

function Line({ children, strong = false, className = '' }: { children: ReactNode; strong?: boolean; className?: string }) {
  return <div className={`truncate text-sm leading-snug ${strong ? 'font-semibold text-gray-900' : 'text-gray-700'} ${className}`}>{children}</div>
}

function Big({ children, tone }: { children: ReactNode; tone?: 'good' | 'bad' }) {
  return <div className={`text-lg font-bold leading-tight ${tone === 'good' ? 'text-green-700' : tone === 'bad' ? 'text-red-700' : 'text-gray-900'}`}>{children}</div>
}

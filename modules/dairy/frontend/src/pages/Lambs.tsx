import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { animalProvider, herdLocator, refreshHerdData, type AnimalRef } from '@fmis/core/animals'
import { getCurrentUserEmail } from '@fmis/core/auth'
import { useDb } from '@fmis/core/DbContext'
import { animalText, shortEarTag } from '@fmis/core/earTag'
import NumberInput from '@fmis/core/NumberInput'
import { errorText, notifyError, notifySuccess } from '@fmis/core/toast'
import { undoAction } from '@fmis/core/undo'
import { loadFatteningSettings } from '@fmis/livestock/lib/fattening'
import { loadHerdData, moveAnimals, type HerdData } from '@fmis/tiere/lib/herds'
import { activeAt } from '@fmis/tiere/lib/herdModel'
import WeanOffer, { useWeanOffer } from '@fmis/tiere/components/WeanOffer'
import { useQuery } from '../hooks/useQuery'
import { upsertRow } from '../db/write'
import { inTransaction } from '../db/transaction'
import LambWeighingList from '../components/LambWeighingList'
import { DamTag, LambTag, type DamRef } from '../components/LambTag'
import LambCurve from '../components/LambCurve'
import { matchesOwnNumber, ownFirst, ownNumberMatch } from '../lib/lambSearch'
import { buildCurve, lastSegment } from '../lib/lambCurve'
import { GAIN_LIMITS_SPEC, gainLevel, LEVEL_CLASS, type GainLimits } from '../lib/lambGainLimits'
import { useHerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { useCalcSet } from '../hooks/useCalcSet'
import HoldButton from '../components/HoldButton'
import JournalForm from '../components/JournalForm'
import BreedingChoiceDialog from '../components/BreedingChoiceDialog'
import { ToWatchlist } from '../components/ListActions'
import { damListName, damsOf } from '../lib/lambWeighings'
import { openChoices, type OpenBirth } from '../lib/breedingChoice'
import { fmtDate, localTodayIso } from '../lib/format'
import { loadLambs, unmarkedLabel, WEAN_FROM_DAYS, type Lamb } from '../lib/lambs'
import { speciesOf } from '../lib/species'
import { saveDecisions } from '../lib/stallData'
import type { JournalCategory } from '../types'
import { filterFocus } from '@fmis/core/searchFocus'
import PageTitle from '@fmis/core/PageTitle'

type Action = '' | 'absetzen' | 'eimer' | 'gruppe' | 'waegen' | 'muetter' | 'fuetterung' | 'behandlung' | 'beobachtung'
const ACTIONS: { key: Exclude<Action, ''>; icon: string; label: string }[] = [
  { key: 'waegen', icon: '⚖️', label: 'Wägen' },
  { key: 'fuetterung', icon: '🍼', label: 'Schoppen / Fütterung' },
  { key: 'behandlung', icon: '💉', label: 'Drenchen / Behandlung' },
  { key: 'absetzen', icon: '✂️', label: 'Absetzen' },
  { key: 'eimer', icon: '🪣', label: 'Eimer / bei der Mutter' },
  { key: 'gruppe', icon: '🚪', label: 'Tiergruppe' },
  { key: 'beobachtung', icon: '👁️', label: 'Beobachtung' },
  { key: 'muetter', icon: '🔖', label: 'Mütter auf Merkliste' },
]
/** Reihenfolge der Liste: jüngste zuoberst ist die Vorgabe (Stall: die Neugeborenen zuerst) */
type Sort = 'jung' | 'alt' | 'nr'
const SORTS: { key: Sort; label: string }[] = [
  { key: 'jung', label: 'Jüngste zuerst' },
  { key: 'alt', label: 'Älteste zuerst' },
  { key: 'nr', label: 'Nummer' },
]
const JOURNAL: Partial<Record<Action, JournalCategory>> = { fuetterung: 'fuetterung', behandlung: 'behandlung', beobachtung: 'beobachtung' }
type Status = 'alle' | 'saugend' | 'abgesetzt'

/** Lamm mit Anzeige: Nummer/Ohrmarke, ohne Ohrmarke der Meldezeitpunkt der Ablammung */
type Row = Lamb & { title: string; /** in der Zeile: ohne «Mutter …», die steht als Link darunter */ shown: string }
const label = (l: Row) => l.title
const NO_MEMBERS: HerdData['members'] = []

/** Lämmer (Kälber): Übersicht mit Filtern, Mehrfachauswahl und Aktionen. Eine gewählte
 * Aktion zeigt nur die Tiere, für die sie in Frage kommt. ?aktion=…, ?mutter=<id,…> wählt
 * die saugenden Lämmer dieser Mütter vor, ?tier=<id> ein einzelnes. */
export default function Lambs({ moduleKey }: { moduleKey: string }) {
  const sheep = speciesOf(moduleKey) === 'sheep'
  const word = sheep ? { one: 'Lamm', many: 'Lämmer' } : { one: 'Kalb', many: 'Kälber' }
  const today = localTodayIso()
  const [params] = useSearchParams()
  const { data, loading } = useQuery(async (pg) => {
    const [lambs, dams] = await Promise.all([
      // Vorgabe Geburtsgewicht (Annahme der Mastauswertung) nur bei Schafen, wenn keine erfasst sind
      loadLambs(pg, today, sheep ? loadFatteningSettings().birthWeightKg : null),
      pg.query<DamRef>('select id, lauf_nr, ear_tag, name from animals where deleted_at is null'),
    ])
    return { lambs, damLabel: new Map(dams.rows.map((d) => [d.id, d.lauf_nr ?? shortEarTag(d.ear_tag)])), dams: new Map(dams.rows.map((d) => [d.id, d])) }
  }, [today, sheep])
  const lambs = useMemo<Row[]>(
    () =>
      (data?.lambs ?? []).map((l) => {
        const dam = l.damId ? (data?.damLabel.get(l.damId) ?? null) : null
        const title = l.earTag ? animalText({ lauf_nr: l.lauf_nr, ear_tag: l.earTag, name: l.name }) : unmarkedLabel(l, dam)
        return { ...l, title, shown: l.earTag ? title : unmarkedLabel(l, dam, { dam: false }) }
      }),
    [data],
  )

  // Tiergruppe je Tier und je Mutter (Modul Tiere, lädt langsamer)
  const [groupOf, setGroupOf] = useState<Map<string, string>>(new Map())
  const taggedIds = [...new Set(lambs.flatMap((l) => [...(l.animalId ? [l.animalId] : []), ...(l.damId ? [l.damId] : [])]))].join(',')
  // nach dem Zügeln von hier aus neu lesen
  const [herdTick, setHerdTick] = useState(0)
  useEffect(() => {
    let live = true
    const load = () => herdLocator()?.groupNames?.(taggedIds.split(',').filter(Boolean), today).then((m) => live && setGroupOf(m))
    void load()
      ?.then(() => refreshHerdData())
      .then((fresh) => fresh && live && load())
    return () => {
      live = false
    }
  }, [taggedIds, today, herdTick])

  const [action, setAction] = useState<Action>(() => (ACTIONS.some((a) => a.key === params.get('aktion')) ? (params.get('aktion') as Action) : ''))
  const [status, setStatus] = useState<Status>(() => (params.get('aktion') === 'absetzen' ? 'saugend' : 'alle'))
  const [dueOnly, setDueOnly] = useState(() => params.get('aktion') === 'absetzen' && !params.get('mutter') && !params.get('tier'))
  const [sex, setSex] = useState<'' | 'w' | 'm'>('')
  const [group, setGroup] = useState('')
  // saugt, steht aber in einer anderen Gruppe als die Mutter (oder in keiner)
  const [apartOnly, setApartOnly] = useState(false)
  const apart = (l: Lamb) => !!(l.nursing && l.animalId && l.damId && groupOf.get(l.damId) && groupOf.get(l.animalId) !== groupOf.get(l.damId))
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [sort, setSort] = useState<Sort>('jung')
  // Lämmer aus dem Link (?tier=, ?mutter=) bleiben sichtbar, auch wenn ein Filter sie sonst ausblendet
  const [pinned, setPinned] = useState<Set<string>>(new Set())
  // beim Absetzen nachfragen, wenn die Zuchtauswahl noch offen ist
  const [openChoice, setOpenChoice] = useState<OpenBirth[] | null>(null)

  // Vorauswahl aus dem Link, sobald die Liste da ist
  const [preselected, setPreselected] = useState(false)
  useEffect(() => {
    if (preselected || !data) return
    const dams = new Set((params.get('mutter') ?? '').split(',').filter(Boolean))
    const tiere = new Set((params.get('tier') ?? '').split(',').filter(Boolean))
    const keys = new Set(lambs.filter((l) => (dams.size && l.damId && dams.has(l.damId) && l.nursing) || (tiere.size && ((l.animalId && tiere.has(l.animalId)) || tiere.has(l.key)))).map((l) => l.key))
    setSelected(keys)
    setPinned(keys)
    setPreselected(true)
  }, [data, lambs, params, preselected])

  const eligible = (l: Lamb) => (action === 'absetzen' || action === 'eimer' ? l.nursing : true)
  const visible = lambs.filter(
    (l) =>
      pinned.has(l.key) ||
      (eligible(l) &&
      (status === 'alle' || (status === 'saugend' ? l.nursing : !l.nursing)) &&
      (!dueOnly || l.ageDays >= WEAN_FROM_DAYS) &&
      (!apartOnly || apart(l)) &&
      (!sex || l.sex === sex) &&
      (!group || (group === '-' ? !groupOf.get(l.animalId ?? '') : groupOf.get(l.animalId ?? '') === group)) &&
      (!search.trim() ||
        [l.lauf_nr, l.earTag, l.damId ? data?.damLabel.get(l.damId) : null]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .replace(/[.\s]/g, '')
          .includes(search.toLowerCase().replace(/[.\s]/g, '')))),
  )
  const byNr = (l: Lamb) => l.lauf_nr ?? l.earTag ?? ''
  visible.sort((a, b) =>
    sort === 'nr'
      ? byNr(a).localeCompare(byNr(b), 'de', { numeric: true }) || b.birthDate.localeCompare(a.birthDate)
      : (sort === 'jung' ? -1 : 1) * (a.birthDate.localeCompare(b.birthDate) || (a.reportedAt ?? '').localeCompare(b.reportedAt ?? '') || a.litterIndex - b.litterIndex),
  )
  const weighing = action === 'waegen'
  // Wägen: genau ein Tier mit eigener Nummer = Eingabe geht vor (Treffer nur über die Mutter folgen darunter)
  const ownHit = weighing && search.trim() ? ownNumberMatch(visible.filter((l) => l.earTag), search) : null
  if (ownHit) visible.splice(0, visible.length, ...ownFirst(visible, ownHit))
  const searchTarget = weighing && search.trim() ? (ownHit ?? (visible.length === 1 ? visible[0] : null)) : null
  const chosen = visible.filter((l) => selected.has(l.key))
  const groupNames = [...new Set(groupOf.values())].sort()
  const allSelected = visible.length > 0 && visible.every((l) => selected.has(l.key))

  function toggle(key: string) {
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })
  }
  function chooseAction(a: Action) {
    setAction(a)
    setTilesOpen(false)
    if (a === 'absetzen') setStatus('saugend')
  }
  const done = () => {
    setSelected(new Set())
    setHerdTick((n) => n + 1)
  }
  // Wägen: Tätigkeit nur als eine Zeile, Filter aufklappbar, Eingabe direkt unter der Auswahl
  const [tilesOpen, setTilesOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const [focusSignal, setFocusSignal] = useState(0)
  // Ampel der Tageszunahme: je Jungtier die Werte seiner heutigen Gruppe, sonst Grundwert der Tierart (auf allen Geräten gleich)
  const gainCalc = useHerdCalc({ members: true })
  const gainSet = useCalcSet(GAIN_LIMITS_SPEC, moduleKey, sheep ? 'sheep' : 'cattle', gainCalc)
  const limitsOf = useCallback((l: Pick<Lamb, 'animalId'>): GainLimits => gainSet.forAnimal(l.animalId), [gainSet])
  const [justSaved, setJustSaved] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (justSaved.size === 0) return
    const t = window.setTimeout(() => setJustSaved(new Set()), 4000)
    return () => window.clearTimeout(t)
  }, [justSaved])
  // Einzelwägung ist der Normalfall: Tippen wählt genau dieses Tier und setzt den Fokus ins Gewichtsfeld
  function pick(key: string) {
    setSelected(new Set([key]))
    setFocusSignal((n) => n + 1)
  }
  // Bleibt nach der Suche genau ein Tier übrig, ist es gewählt
  const visibleKeys = visible.map((l) => l.key).join(',')
  useEffect(() => {
    if (searchTarget) setSelected(new Set([searchTarget.key]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weighing, search, visibleKeys, searchTarget?.key])
  const activeFilters: { key: string; label: string; clear: () => void }[] = [
    ...(status !== 'alle' ? [{ key: 'status', label: status === 'saugend' ? '🍼 saugend' : 'abgesetzt', clear: () => setStatus('alle') }] : []),
    ...(dueOnly ? [{ key: 'due', label: `ab ${WEAN_FROM_DAYS} Tagen`, clear: () => setDueOnly(false) }] : []),
    ...(apartOnly ? [{ key: 'apart', label: 'nicht bei der Mutter', clear: () => setApartOnly(false) }] : []),
    ...(sex ? [{ key: 'sex', label: sex === 'w' ? '♀' : '♂', clear: () => setSex('') }] : []),
    ...(group ? [{ key: 'group', label: group === '-' ? 'ohne Gruppe' : group, clear: () => setGroup('') }] : []),
    ...(sort !== 'jung' ? [{ key: 'sort', label: SORTS.find((o) => o.key === sort)?.label ?? '', clear: () => setSort('jung') }] : []),
  ]
  // Tag der Wägungsliste (Aktion Wägen): heute, nach dem Speichern der Tag der Wägung
  const [weighDay, setWeighDay] = useState(today)

  const chip = (on: boolean) => `min-h-11 rounded-full border px-3 text-sm touch:min-w-12 ${on ? 'border-brand-700 bg-brand-700 font-semibold text-white' : 'border-gray-300 bg-white text-gray-800'}`
  const big = (on: boolean) => `flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-xl border-2 px-1 py-2 ${on ? 'border-brand-700 bg-brand-700 font-semibold text-white' : 'border-gray-300 bg-white text-gray-800'}`
  const due = lambs.filter((l) => l.nursing && l.ageDays >= WEAN_FROM_DAYS).length

  return (
    <div className={`mx-auto max-w-3xl space-y-3 p-3 ${action && !weighing ? 'pb-40' : 'pb-6'}`}>
      <div className="flex items-baseline justify-between gap-2">
        <PageTitle icon="jungtiere">{word.many}</PageTitle>
        <span className="text-sm text-gray-600">
          {lambs.filter((l) => l.nursing).length} saugend · {due} ab {WEAN_FROM_DAYS} Tagen
        </span>
      </div>

      {weighing && !tilesOpen ? (
        <section className="rounded-lg bg-white shadow-sm" aria-label="Tätigkeit">
          <button type="button" onClick={() => setTilesOpen(true)} aria-expanded="false" className="flex min-h-11 w-full items-center gap-2 px-3 text-left">
            <span className="text-xl leading-none">⚖️</span>
            <b className="text-gray-900">Wägen</b>
            <span className="ml-auto text-sm text-brand-700">wechseln ▾</span>
          </button>
        </section>
      ) : (
      <section className="space-y-2 rounded-lg bg-white p-3 shadow-sm" aria-label="Tätigkeit">
          <div className="text-sm font-medium text-gray-800">Was machst du? Tätigkeit wählen</div>
          <div className="grid grid-cols-3 gap-2">
            {ACTIONS.slice(0, 3).map((a) => (
              <button key={a.key} type="button" aria-pressed={action === a.key} onClick={() => chooseAction(action === a.key ? '' : a.key)} className={`${big(action === a.key)} flex-col text-center`}>
                <span className="text-2xl leading-none">{a.icon}</span>
                <span className="text-sm leading-tight">{a.label}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ACTIONS.slice(3).map((a) => (
              <button key={a.key} type="button" aria-pressed={action === a.key} onClick={() => chooseAction(action === a.key ? '' : a.key)} className={chip(action === a.key)}>
                {a.icon} {a.label}
              </button>
            ))}
          </div>
          {action === 'behandlung' && <p className="text-xs text-gray-600">Drenchen und Boli sind Zwangsmassnahmen und kommen ins Behandlungsjournal. Häufige Mittel als Vorlage speichern (Behandlungsjournal).</p>}
        </section>
      )}

      {weighing ? (
        <section className="space-y-2 rounded-lg bg-white p-3 shadow-sm" aria-label="Tierfilter">
          <div className="flex gap-2">
            <input type="search" ref={searchRef} onFocus={filterFocus} onKeyDown={(e) => { if (e.key === 'Enter' && searchTarget) { e.preventDefault(); pick(searchTarget.key) } }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Suche: Nummer, Ohrmarke, Mutter" aria-label="Lämmer suchen: Nummer, Ohrmarke, Mutter" className="min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-base" />
            <button type="button" onClick={() => setFilterOpen((v) => !v)} aria-expanded={filterOpen} className="min-h-11 shrink-0 rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium text-gray-800">
              Filter{activeFilters.length > 0 ? ` (${activeFilters.length})` : ''} {filterOpen ? '▴' : '▾'}
            </button>
          </div>
          {activeFilters.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {activeFilters.map((f) => (
                <button key={f.key} type="button" onClick={f.clear} aria-label={`Filter ${f.label} aufheben`} className="min-h-11 rounded-full bg-brand-50 px-3 text-xs font-medium text-brand-800">
                  {f.label} ✕
                </button>
              ))}
            </div>
          )}
          {filterOpen && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {(['alle', 'saugend', 'abgesetzt'] as Status[]).map((s) => (
                  <button key={s} type="button" disabled={(action as Action) === 'absetzen' && s !== 'saugend'} onClick={() => setStatus(s)} className={`${chip(status === s)} disabled:opacity-40`}>
                    {s === 'alle' ? 'Alle' : s === 'saugend' ? '🍼 saugend' : 'abgesetzt'}
                  </button>
                ))}
                <button type="button" onClick={() => setDueOnly((v) => !v)} className={chip(dueOnly)}>
                  ab {WEAN_FROM_DAYS} Tagen
                </button>
                <button type="button" onClick={() => setApartOnly((v) => !v)} aria-pressed={apartOnly} className={chip(apartOnly)}>
                  nicht bei der Mutter
                </button>
                {(['', 'w', 'm'] as const).map((s) => (
                  <button key={s || 'x'} type="button" onClick={() => setSex(s)} aria-pressed={sex === s} aria-label={s === '' ? 'beide Geschlechter' : s === 'w' ? 'nur weibliche' : 'nur männliche'} className={chip(sex === s)}>
                    {s === '' ? '♀♂' : s === 'w' ? '♀' : '♂'}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Reihenfolge" className="min-h-11 rounded-lg border border-gray-300 bg-white px-2 text-sm">
                  {SORTS.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
                </select>
                {groupNames.length > 0 && (
                  <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Tiergruppe" className="min-h-11 rounded-lg border border-gray-300 bg-white px-2 text-sm">
                    <option value="">alle Tiergruppen</option>
                    {groupNames.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                    <option value="-">ohne Gruppe</option>
                  </select>
                )}
              </div>
            </>
          )}
        </section>
      ) : (
        <section className="space-y-2 rounded-lg bg-white p-3 shadow-sm">
          <div className="flex flex-wrap gap-1.5">
            {(['alle', 'saugend', 'abgesetzt'] as Status[]).map((s) => (
              <button key={s} type="button" disabled={(action as Action) === 'absetzen' && s !== 'saugend'} onClick={() => setStatus(s)} className={`${chip(status === s)} disabled:opacity-40`}>
                {s === 'alle' ? 'Alle' : s === 'saugend' ? '🍼 saugend' : 'abgesetzt'}
              </button>
            ))}
            <button type="button" onClick={() => setDueOnly((v) => !v)} className={chip(dueOnly)}>
              ab {WEAN_FROM_DAYS} Tagen
            </button>
            <button type="button" onClick={() => setApartOnly((v) => !v)} aria-pressed={apartOnly} className={chip(apartOnly)}>
              nicht bei der Mutter
            </button>
            {(['', 'w', 'm'] as const).map((s) => (
              <button key={s || 'x'} type="button" onClick={() => setSex(s)} aria-pressed={sex === s} aria-label={s === '' ? 'beide Geschlechter' : s === 'w' ? 'nur weibliche' : 'nur männliche'} className={chip(sex === s)}>
                {s === '' ? '♀♂' : s === 'w' ? '♀' : '♂'}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <input type="search" ref={searchRef} onFocus={filterFocus} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Suche: Nummer, Ohrmarke, Mutter" aria-label="Lämmer suchen: Nummer, Ohrmarke, Mutter" className="min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-base" />
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Reihenfolge" className="min-h-11 rounded-lg border border-gray-300 bg-white px-2 text-sm">
              {SORTS.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
            {groupNames.length > 0 && (
              <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Tiergruppe" className="min-h-11 rounded-lg border border-gray-300 bg-white px-2 text-sm">
                <option value="">alle Tiergruppen</option>
                {groupNames.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
                <option value="-">ohne Gruppe</option>
              </select>
            )}
          </div>
        </section>
      )}

      {loading && !data && <p className="text-center text-gray-500">Lädt…</p>}
      {data && (
        <section className="rounded-lg bg-white shadow-sm">
          <label className="flex min-h-12 items-center gap-3 border-b px-3 text-sm text-gray-700">
            <input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(visible.map((l) => l.key)))} className="h-5 w-5" />
            {visible.length} {visible.length === 1 ? word.one : word.many}
            {chosen.length > 0 && <b className="ml-auto text-brand-800">{chosen.length} gewählt</b>}
          </label>
          {visible.length === 0 && <p className="p-3 text-sm text-gray-600">Keine {word.many} für diese Auswahl.</p>}
          <ul className={`divide-y ${weighing ? 'max-h-[min(40vh,15rem)] overflow-y-auto overscroll-contain' : ''}`}>
            {visible.map((l) => {
              if (weighing) {
                const lastW = l.weights[l.weights.length - 1]
                const damNr = l.damId ? data.damLabel.get(l.damId) : null
                return (
                  <li key={l.key} className={selected.has(l.key) ? 'bg-brand-50' : ''}>
                    <div className="flex items-center">
                      <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center" aria-label={`${l.title} zusätzlich wählen`}>
                        <input type="checkbox" checked={selected.has(l.key)} onChange={() => toggle(l.key)} className="h-5 w-5" />
                      </label>
                      <button type="button" onClick={() => pick(l.key)} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center py-1 text-left">
                        <span className="flex flex-wrap items-baseline gap-x-2">
                          <b className={`min-w-0 ${l.earTag ? 'text-gray-900' : 'font-semibold text-gray-700'}`}>
                            <LambTag lamb={l} title={l.shown} moduleKey={moduleKey} link={false} />
                          </b>
                          <span className="text-gray-700">{l.sex === 'w' ? '♀' : l.sex === 'm' ? '♂' : ''}</span>
                          <span className="text-sm text-gray-700">{l.ageDays} T.</span>
                        </span>
                        <span className="block truncate text-xs text-gray-600">
                          {ownHit && l !== ownHit && search.trim() && !matchesOwnNumber(l, search) ? <i>über die Mutter · </i> : null}
                          {damNr ? `Mutter ${damNr}` : 'Mutter unbekannt'}
                          {lastW ? ` · zuletzt ${String(lastW.kg).replace('.', ',')} kg am ${fmtDate(lastW.date)}` : l.birthWeight != null ? ` · Geburt ${String(l.birthWeight).replace('.', ',')} kg` : ''}
                        </span>
                      </button>
                      {l.animalId && (
                        <Link to={`../tiere/${l.animalId}`} relative="path" className="flex min-h-11 min-w-11 items-center justify-center text-xl text-brand-700" aria-label="Zum Tier">
                          ›
                        </Link>
                      )}
                    </div>
                  </li>
                )
              }
              const g = l.animalId ? groupOf.get(l.animalId) : undefined
              const last = l.weights[l.weights.length - 1]
              return (
                <li key={l.key} className={selected.has(l.key) ? 'bg-brand-50' : ''}>
                  <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5">
                    <input type="checkbox" checked={selected.has(l.key)} onChange={() => toggle(l.key)} className="mt-1 h-5 w-5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2">
                        <b className={`min-w-0 ${l.earTag ? 'text-gray-900' : 'font-semibold text-gray-700'}`}>
                          <LambTag lamb={l} title={l.shown} moduleKey={moduleKey} />
                        </b>
                        <span className="text-gray-700">{l.sex === 'w' ? '♀' : l.sex === 'm' ? '♂' : ''}</span>
                        <span className="text-sm text-gray-700">{l.ageDays} T.</span>
                        {l.nursing && l.bucketFrom ? (
                          <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-900" title="bei der Mutter, saugt aber nicht: zählt nicht für die korrigierte Milchleistung der Mutter">
                            🪣 Eimer seit {fmtDate(l.bucketFrom)}
                          </span>
                        ) : l.nursing ? (
                          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${l.ageDays >= WEAN_FROM_DAYS ? 'bg-amber-100 text-amber-900' : 'bg-sky-100 text-sky-900'}`}>
                            🍼 saugend{l.ageDays >= WEAN_FROM_DAYS ? ' · absetzen?' : ''}
                          </span>
                        ) : (
                          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">abgesetzt{l.weanDate ? ` ${fmtDate(l.weanDate)}` : ''}</span>
                        )}
                      </span>
                      <span className="block text-xs text-gray-600">
                        {/* ohne Ohrmarke stehen Mutter und Wurf schon in der Kennung */}
                        {!l.earTag && 'ohne Ohrmarke · '}
                        {l.damId ? (
                          <>
                            Mutter <DamTag damId={l.damId} dams={data.dams} moduleKey={moduleKey} className="font-medium text-gray-800" />
                          </>
                        ) : (
                          'Mutter unbekannt'
                        )}
                        {l.earTag && l.litter > 1 ? ` · Wurf ${l.litter}` : ''}
                        {l.birthWeight != null ? ` · Geburt ${l.birthWeight} kg` : ''}
                        {last ? ` · ${last.kg} kg am ${fmtDate(last.date)}` : ''}
                        {l.gainPerDay != null ? ` (${l.gainPerDay} g/Tag)` : l.gainEstimated ? ` (≈ ${l.gainEstimated.gain} g/Tag, geschätzt)` : ''}
                        {g ? ` · ${g}` : ''}
                      </span>
                    </span>
                    {l.animalId && (
                      <Link to={`../tiere/${l.animalId}`} relative="path" onClick={(e) => e.stopPropagation()} className="flex min-h-11 min-w-11 items-center justify-center text-xl text-brand-700" aria-label="Zum Tier">
                        ›
                      </Link>
                    )}
                  </label>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {weighing && data && (
        <section className="space-y-2 rounded-lg border border-brand-200 bg-white p-3 shadow-sm" aria-label="Gewicht eingeben">
          <WeighPanel
            moduleKey={moduleKey}
            lambs={chosen}
            limitsOf={limitsOf}
            focusSignal={focusSignal}
            onDone={(d, keys) => {
              done()
              setSearch('')
              setWeighDay(d)
              setJustSaved(new Set(keys))
              searchRef.current?.focus()
            }}
          />
        </section>
      )}
      {weighing && data && (
        <LambWeighingList
          moduleKey={moduleKey}
          lambs={lambs}
          damRefs={data.dams}
          word={word}
          date={weighDay}
          onDate={setWeighDay}
          limits={gainSet.base}
          limitsOf={limitsOf}
          species={sheep ? 'sheep' : 'cattle'}
          calc={gainCalc}
          highlight={justSaved}
        />
      )}

      {action && !weighing && (
        <section className="sticky bottom-16 z-[15] max-h-[calc(100dvh-11rem)] space-y-2 overflow-y-auto rounded-lg border border-brand-200 bg-white p-3 shadow-lg">
          {chosen.length === 0 ? (
            <p className="text-sm text-gray-700">{word.many} oben antippen, dann hier {ACTIONS.find((a) => a.key === action)?.label}.</p>
          ) : action === 'absetzen' ? (
            <WeanPanel moduleKey={moduleKey} lambs={chosen} word={word} onDone={done} onOpenChoices={setOpenChoice} />
          ) : action === 'eimer' ? (
            <BucketPanel lambs={chosen} word={word} onDone={done} />
          ) : action === 'gruppe' ? (
            <GroupPanel moduleKey={moduleKey} lambs={chosen} word={word} onDone={done} />
          ) : action === 'muetter' ? (
            damsOf(chosen).length === 0 ? (
              <p className="text-sm text-amber-800">Von den gewählten {word.many} ist keine Mutter bekannt.</p>
            ) : (
              <>
                <p className="text-sm text-gray-800">
                  {damsOf(chosen).length} {damsOf(chosen).length === 1 ? 'Mutter' : 'Mütter'} von {chosen.length} {chosen.length === 1 ? word.one : word.many}
                </p>
                <ToWatchlist ids={damsOf(chosen)} defaultName={damListName(today, word.many)} onDone={done} />
              </>
            )
          ) : (
            <>
              <div className="text-sm font-medium text-gray-800">
                {chosen.length} {chosen.length === 1 ? word.one : word.many}: {chosen.map(label).join(', ')}
              </div>
              <JournalForm
                key={action}
                animalIds={chosen.flatMap((l) => (l.animalId ? [l.animalId] : []))}
                unmarked={chosen.flatMap((l) => (!l.animalId && l.offspringId ? [{ offspringId: l.offspringId, label: `Lamm ohne Ohrmarke, ${l.title}` }] : []))}
                defaultCategory={JOURNAL[action]}
                defaultText={action === 'fuetterung' ? 'Schoppen' : ''}
                onSaved={() => {
                  notifySuccess('Gespeichert')
                  done()
                }}
              />
            </>
          )}
        </section>
      )}
      {openChoice && (
        <BreedingChoiceDialog
          moduleKey={moduleKey}
          births={openChoice}
          title="Zuchtauswahl noch offen"
          intro={`Für ${openChoice.reduce((n, b) => n + b.offspringIds.length, 0) === 1 ? `dieses ${word.one}` : `diese ${word.many}`} ist noch nicht Zucht oder Mast gewählt. Jetzt entscheiden oder überspringen.`}
          onClose={() => setOpenChoice(null)}
        />
      )}
    </div>
  )
}

function WeanPanel({
  moduleKey,
  lambs: chosenLambs,
  word,
  onDone,
  onOpenChoices,
}: {
  moduleKey: string
  lambs: Row[]
  word: { one: string; many: string }
  onDone: () => void
  onOpenChoices: (births: OpenBirth[]) => void
}) {
  const db = useDb()
  const today = localTodayIso()
  const sheep = speciesOf(moduleKey) === 'sheep'
  const [date, setDate] = useState(today)
  const [herd, setHerd] = useState<HerdData | null>(null)
  const [target, setTarget] = useState('')
  const [reason, setReason] = useState<'abgesetzt' | 'weggenommen'>('abgesetzt')
  // Gewicht an diesem Tag (optional): Grundlage für die Milchschätzung (lib/lambMilk.ts)
  const [kg, setKg] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void loadHerdData().then(setHerd)
  }, [])
  const groups = (herd?.groups ?? []).filter((g) => g.active && g.species === (sheep ? 'schafe' : 'rinder'))
  const untagged = chosenLambs.filter((l) => !l.animalId).length

  async function run() {
    const toGroup = groups.find((g) => g.id === target) ?? null
    setBusy(true)
    try {
      await undoAction(`${chosenLambs.length} ${chosenLambs.length === 1 ? word.one : word.many} abgesetzt`, async () => {
        await inTransaction(db, async (tx) => {
          for (const l of chosenLambs) {
            await upsertRow(tx, 'weanings', {
              id: crypto.randomUUID(),
              offspring_id: l.offspringId,
              animal_id: l.animalId,
              wean_date: date,
              herd_group: toGroup?.name ?? null,
              notes: null,
              reason,
              created_by: getCurrentUserEmail(),
            })
            const w = Number(kg[l.key])
            if (w > 0) {
              await upsertRow(tx, 'animal_weights', {
                id: crypto.randomUUID(),
                animal_id: l.animalId,
                offspring_id: l.offspringId,
                weigh_date: date,
                weight_kg: Math.round(w * 10) / 10,
                notes: reason === 'weggenommen' ? 'beim Wegnehmen von der Mutter' : 'beim Absetzen',
                created_by: getCurrentUserEmail(),
              })
            }
          }
        })
        if (toGroup && herd) {
          const ids = new Set(chosenLambs.flatMap((l) => (l.animalId ? [l.animalId] : [])))
          const refs = ((await animalProvider(moduleKey)?.listAnimals()) ?? []).filter((r) => ids.has(r.id))
          if (refs.length) await moveAnimals(herd, { toGroup, fromGroup: null, date, animals: refs, counts: {}, dryOff: false })
        }
      })
      notifySuccess(`${chosenLambs.length} abgesetzt${target ? ` → «${groups.find((g) => g.id === target)?.name}»` : ''}`)
      const open = await openChoices(db, chosenLambs.flatMap((l) => (l.offspringId ? [l.offspringId] : []))).catch(() => [])
      onDone()
      if (open.length > 0) onOpenChoices(open)
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 text-sm">
      <div className="font-medium text-gray-800">
        {chosenLambs.length} {chosenLambs.length === 1 ? word.one : word.many} absetzen: {chosenLambs.map(label).join(', ')}
      </div>
      <div className="flex gap-2" role="group" aria-label="Grund">
        {(['abgesetzt', 'weggenommen'] as const).map((r) => (
          <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} className={`min-h-11 flex-1 rounded-lg border-2 px-2 text-sm font-semibold ${reason === r ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-800'}`}>
            {r === 'abgesetzt' ? 'Abgesetzt' : 'Von der Mutter weggenommen'}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className="min-h-11 rounded-lg border border-gray-300 px-2" aria-label="Datum" />
        <select value={target} onChange={(e) => setTarget(e.target.value)} className="min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2" aria-label="Tiergruppe">
          <option value="">{herd ? 'Tiergruppe nicht ändern' : 'Tiergruppen laden …'}</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              nach «{g.name}»
            </option>
          ))}
        </select>
      </div>
      <div className="rounded-lg bg-gray-50 p-2">
        <div className="mb-1 text-xs text-gray-600">Gewicht heute in kg (optional, für die Milchschätzung)</div>
        <ul className="max-h-56 space-y-1 overflow-y-auto">
          {chosenLambs.map((l) => (
            <li key={l.key} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{label(l)}</span>
              <NumberInput min={0} step={0.1} value={kg[l.key] ?? ''} placeholder="kg" onChange={(e) => setKg((k) => ({ ...k, [l.key]: e.target.value }))} className="min-h-11 w-20 shrink-0 rounded-lg border border-gray-300 px-2 text-right" aria-label={`Gewicht ${label(l)}`} />
            </li>
          ))}
        </ul>
      </div>
      {target && untagged > 0 && <p className="text-xs text-amber-800">{untagged} ohne Ohrmarke: in den Tiergruppen als Anzahl ohne Nummer von Hand anpassen.</p>}
      <HoldButton disabled={busy} label={busy ? 'speichert …' : `Gedrückt halten: ${chosenLambs.length} absetzen`} onDone={() => void run()} />
    </div>
  )
}

/** Gewählte Jungtiere in eine Tiergruppe stellen. Vorgabe: die Gruppe der Mutter, wenn alle Mütter in derselben stehen.
 * Kommen saugende ohne Mutter in eine Absetzgruppe, bietet das Feld das Absetzen an (wie alle Dialoge zum Zügeln). */
function GroupPanel({ moduleKey, lambs: chosenLambs, word, onDone }: { moduleKey: string; lambs: Row[]; word: { one: string; many: string }; onDone: () => void }) {
  const today = localTodayIso()
  const sheep = speciesOf(moduleKey) === 'sheep'
  const [date, setDate] = useState(today)
  const [herd, setHerd] = useState<HerdData | null>(null)
  const [refs, setRefs] = useState<AnimalRef[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void loadHerdData().then(setHerd)
    void (animalProvider(moduleKey)?.listAnimals() ?? Promise.resolve([])).then(setRefs)
  }, [moduleKey])
  const groups = useMemo(() => (herd?.groups ?? []).filter((g) => g.active && g.species === (sheep ? 'schafe' : 'rinder')), [herd, sheep])
  const groupAt = (animalId: string | null) => (animalId ? (herd?.members.find((m) => m.animal_id === animalId && activeAt(m, date))?.group_id ?? null) : null)
  // Gruppe der Mütter, wenn es genau eine ist
  const damGroups = [...new Set(chosenLambs.map((l) => groupAt(l.damId)))]
  const damGroup = damGroups.length === 1 && damGroups[0] && groups.some((g) => g.id === damGroups[0]) ? damGroups[0] : ''
  const target = picked ?? damGroup
  const toGroup = groups.find((g) => g.id === target) ?? null
  const ids = useMemo(() => new Set(chosenLambs.flatMap((l) => (l.animalId ? [l.animalId] : []))), [chosenLambs])
  const animals = useMemo(() => refs.filter((r) => ids.has(r.id)), [refs, ids])
  const moving = toGroup ? animals.filter((a) => groupAt(a.id) !== toGroup.id) : []
  const untagged = chosenLambs.filter((l) => !l.animalId).length
  const weanMoves = useMemo(() => (toGroup ? animals.map((animal) => ({ animal, toGroup })) : []), [toGroup, animals])
  const wean = useWeanOffer(herd?.members ?? NO_MEMBERS, weanMoves, date)

  async function run() {
    if (!toGroup || !herd || !moving.length) return
    setBusy(true)
    try {
      await undoAction(`${moving.length} ${moving.length === 1 ? word.one : word.many} → «${toGroup.name}»`, async () => {
        await moveAnimals(herd, { toGroup, fromGroup: null, date, animals: moving, counts: {}, dryOff: false })
        await wean.save()
      })
      notifySuccess(`${moving.length} ${moving.length === 1 ? word.one : word.many} in «${toGroup.name}»`)
      onDone()
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 text-sm">
      <div className="font-medium text-gray-800">
        {chosenLambs.length} {chosenLambs.length === 1 ? word.one : word.many} in eine Tiergruppe stellen: {chosenLambs.map(label).join(', ')}
      </div>
      <div className="flex flex-wrap gap-2">
        <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className="min-h-11 rounded-lg border border-gray-300 px-2" aria-label="Datum" />
        <select value={target} onChange={(e) => setPicked(e.target.value)} className="min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2" aria-label="Tiergruppe">
          <option value="">{herd ? 'Tiergruppe wählen …' : 'Tiergruppen laden …'}</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
              {g.id === damGroup ? ' (bei der Mutter)' : ''}
            </option>
          ))}
        </select>
      </div>
      {toGroup && animals.length > moving.length && (
        <p className="text-xs text-gray-600">
          {animals.length - moving.length} {animals.length - moving.length === 1 ? 'steht' : 'stehen'} schon in «{toGroup.name}».
        </p>
      )}
      {untagged > 0 && <p className="text-xs text-amber-800">{untagged} ohne Ohrmarke: in den Tiergruppen als Anzahl ohne Nummer von Hand anpassen.</p>}
      <WeanOffer offer={wean} />
      <button type="button" disabled={busy || !toGroup || !moving.length} onClick={() => void run()} className="min-h-12 w-full rounded-lg bg-brand-700 px-4 font-semibold text-white active:bg-brand-800 disabled:opacity-50">
        {busy ? 'speichert …' : toGroup ? `${moving.length} in «${toGroup.name}» stellen` : 'Tiergruppe wählen'}
      </button>
    </div>
  )
}

/** Lamm saugt nicht (mehr) bei der Mutter (Eimer) oder wieder bei ihr — Stall-Entscheid «eimer». Eimer-Lämmer zählen
 * nicht für die korrigierte Milchleistung der Mutter (lib/lambMilk.ts sucklingMilkByDam). */
function BucketPanel({ lambs: chosenLambs, word, onDone }: { lambs: Row[]; word: { one: string; many: string }; onDone: () => void }) {
  const db = useDb()
  const today = localTodayIso()
  const [busy, setBusy] = useState(false)
  async function run(decision: 'eimer' | 'mutter') {
    setBusy(true)
    try {
      const names = chosenLambs.map(label).join(', ')
      await undoAction(`${names}: ${decision === 'eimer' ? 'am Eimer' : 'wieder bei der Mutter'}`, () => saveDecisions(db, chosenLambs, 'eimer', decision, today))
      notifySuccess(decision === 'eimer' ? 'Am Eimer: zählt nicht mehr für die Milch der Mutter' : 'Wieder bei der Mutter')
      onDone()
    } catch (err) {
      notifyError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2">
      <div className="text-sm font-medium text-gray-800">
        {chosenLambs.length} {chosenLambs.length === 1 ? word.one : word.many}: {chosenLambs.map(label).join(', ')}
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void run('eimer')} className="min-h-12 flex-1 rounded-lg bg-brand-700 px-3 font-semibold text-white disabled:opacity-50">
          🪣 Saugt nicht bei der Mutter (Eimer)
        </button>
        <button type="button" disabled={busy} onClick={() => void run('mutter')} className="min-h-12 flex-1 rounded-lg border-2 border-brand-700 px-3 font-semibold text-brand-700 disabled:opacity-50">
          🐑 Wieder bei der Mutter
        </button>
      </div>
    </div>
  )
}

/** Gewicht eingeben: ein Tier (Normalfall) mit Verlaufsgrafik und grossem Feld, oder mehrere mit einer Liste.
 * Enter speichert. `focusSignal` zählt hoch, wenn ein Tier angetippt wurde: dann springt der Fokus ins Gewichtsfeld. */
function WeighPanel({ moduleKey, lambs: chosenLambs, limitsOf, focusSignal, onDone }: { moduleKey: string; lambs: Row[]; limitsOf: (l: Lamb) => GainLimits; focusSignal: number; onDone: (date: string, keys: string[]) => void }) {
  const db = useDb()
  const today = localTodayIso()
  const [date, setDate] = useState(today)
  const [kg, setKg] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLFormElement>(null)
  const filled = chosenLambs.filter((l) => Number(kg[l.key]) > 0)
  const one = chosenLambs.length === 1 ? chosenLambs[0] : null
  // Am selben Tag schon gewogen: die Zeile wird ersetzt, keine zweite angelegt
  const existingOn = (l: Row) => l.weights.filter((w) => w.date === date && w.id).pop()
  const replacing = filled.filter((l) => existingOn(l))
  const dm = (d: string) => `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}.`
  const kgText = (v: number) => String(v).replace('.', ',')

  useEffect(() => {
    if (focusSignal > 0) box.current?.querySelector<HTMLInputElement>('input[data-kg]')?.focus()
  }, [focusSignal])

  const previewKg = one ? Number(kg[one.key]) : 0
  const preview = one && previewKg > 0 ? { date, kg: previewKg } : null
  const previewGain = one && preview ? lastSegment(buildCurve(one, preview)) : null
  const limits = one ? limitsOf(one) : null
  const previewLevel = previewGain?.preview && limits ? gainLevel(previewGain.gain, limits) : null

  async function save(e?: FormEvent) {
    e?.preventDefault()
    if (busy || filled.length === 0) return
    setBusy(true)
    try {
      await undoAction(`${filled.length} ${filled.length === 1 ? 'Gewicht' : 'Gewichte'}`, () =>
        inTransaction(db, async (tx) => {
          for (const l of filled) {
            const old = existingOn(l)
            const base = {
              id: old?.id ?? crypto.randomUUID(),
              animal_id: l.animalId,
              offspring_id: l.offspringId,
              weigh_date: date,
              weight_kg: Math.round(Number(kg[l.key]) * 10) / 10,
            }
            // ersetzen: Notiz und Erfasser der bestehenden Zeile bleiben (upsertRow ergänzt aus dem Stand davor)
            await upsertRow(tx, 'animal_weights', old ? { ...base, ...({} as { notes: null; created_by: string }) } : { ...base, notes: null, created_by: getCurrentUserEmail() })
          }
        }),
      )
      notifySuccess(filled.length === 1 ? `${label(filled[0])}: ${String(Math.round(Number(kg[filled[0].key]) * 10) / 10).replace('.', ',')} kg ${replacing.length > 0 ? 'ersetzt' : 'gespeichert'}` : `${filled.length} Gewichte ${replacing.length > 0 ? `gespeichert (${replacing.length} ersetzt)` : 'gespeichert'}`)
      const keys = filled.map((l) => l.key)
      setKg({})
      onDone(date, keys)
    } catch (err) {
      notifyError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const dateField = (
    <input type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} className="min-h-11 shrink-0 rounded-lg border border-gray-300 px-2 text-sm" aria-label="Datum der Wägung" />
  )

  if (chosenLambs.length === 0) {
    return (
      <div className="flex items-center gap-2 text-sm text-gray-700">
        <span className="min-w-0 flex-1">Tier antippen oder Nummer suchen, dann das Gewicht eingeben.</span>
        {dateField}
      </div>
    )
  }

  return (
    <form ref={box} onSubmit={(e) => void save(e)} className="space-y-2 text-sm">
      {one ? (
        <>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <b className="text-base text-gray-900">
                <LambTag lamb={one} title={one.shown} moduleKey={moduleKey} link={false} />
              </b>
              <span className="ml-2 text-gray-700">
                {one.sex === 'w' ? '♀' : one.sex === 'm' ? '♂' : ''} {one.ageDays} T.
              </span>
            </div>
            {dateField}
          </div>
          <div className="flex items-center gap-2">
            <NumberInput
              data-kg=""
              min={0}
              step={0.1}
              value={kg[one.key] ?? ''}
              placeholder="kg"
              enterKeyHint="done"
              onChange={(e) => setKg((k) => ({ ...k, [one.key]: e.target.value }))}
              className="min-h-14 min-w-0 flex-1 rounded-lg border-2 border-brand-700 px-3 text-right text-2xl font-semibold"
              aria-label={`Gewicht ${label(one)} in kg`}
            />
            <span className="text-base text-gray-700">kg</span>
            <button type="submit" disabled={busy || filled.length === 0} className="min-h-14 shrink-0 rounded-lg bg-brand-700 px-5 text-base font-semibold text-white disabled:opacity-50">
              {busy ? '…' : replacing.length > 0 ? 'Ersetzen' : 'Speichern'}
            </button>
          </div>
          {existingOn(one) && (
            <p className="rounded-lg bg-amber-50 px-2 py-1 text-xs text-amber-900">
              am {dm(date)} schon {kgText(existingOn(one)!.kg)} kg gewogen – wird ersetzt
            </p>
          )}
          {previewGain && previewLevel && (
            <p className="text-xs text-gray-700">
              Zunahme seit {previewGain.from.kind === 'geburt' ? (previewGain.estimated ? 'geschätzter Geburt' : 'Geburt') : 'letzter Wägung'}:{' '}
              <b className={`rounded px-1.5 py-0.5 ${LEVEL_CLASS[previewLevel]}`}>
                {previewGain.estimated ? '≈ ' : ''}
                {previewGain.gain} g/Tag
              </b>
            </p>
          )}
          <LambCurve lamb={one} limits={limitsOf(one)} preview={preview} height={118} />
        </>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 font-medium text-gray-800">{chosenLambs.length} Tiere gewählt</span>
            {dateField}
          </div>
          <ul className="max-h-64 space-y-1 overflow-y-auto">
            {chosenLambs.map((l, i) => (
              <li key={l.key} className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{label(l)}</span>
                  {existingOn(l) && <span className="block text-xs text-amber-900">am {dm(date)} schon {kgText(existingOn(l)!.kg)} kg – wird ersetzt</span>}
                </span>
                <NumberInput data-kg={i === 0 ? '' : undefined} min={0} step={0.1} value={kg[l.key] ?? ''} placeholder="kg" onChange={(e) => setKg((k) => ({ ...k, [l.key]: e.target.value }))} className="min-h-11 w-24 shrink-0 rounded-lg border border-gray-300 px-2 text-right" aria-label={`Gewicht ${label(l)}`} />
              </li>
            ))}
          </ul>
          <button type="submit" disabled={busy || filled.length === 0} className="min-h-12 w-full rounded-lg bg-brand-700 px-3 font-semibold text-white disabled:opacity-50">
            {busy ? 'speichert …' : replacing.length > 0 ? `${filled.length} Gewichte speichern (${replacing.length} ersetzen)` : `${filled.length} Gewichte speichern`}
          </button>
        </>
      )}
    </form>
  )
}

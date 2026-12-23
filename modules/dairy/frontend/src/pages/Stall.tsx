import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { animalProvider } from '@fmis/core/animals'
import { animalText } from '@fmis/core/earTag'
import AnimalTag from '@fmis/core/AnimalTag'
import { tierInfoPath } from '../lib/animalLinks'
import { LambTag } from '../components/LambTag'
import { useDb } from '@fmis/core/DbContext'
import FooterBar, { FOOTER_SLOT_ID } from '@fmis/core/FooterBar'
import { errorText, notifyError, notifySuccess } from '@fmis/core/toast'
import { undoAction } from '@fmis/core/undo'
import { useQuery } from '../hooks/useQuery'
import { completeReminder, dueText } from '../lib/reminders'
import { addDays, fmtDate, localTodayIso } from '../lib/format'
import { likelyBirth } from '../lib/gestationHint'
import { speciesOf } from '../lib/species'
import { lambTitle, loadStall, saveDecisions, type StallData } from '../lib/stallData'
import { buildFeedingPlan, buildStallHints, dueState, type DecisionStep, type DecisionValue, type HintItem, type HintKind, type PhaseKey, type StallHint } from '../lib/stallCalendar'
import { RULE_FIELDS, STALL_RULES_SPEC, type StallRules } from '../lib/stallRules'
import { useHerdCalc, type HerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { useCalcSet } from '../hooks/useCalcSet'
import CalcPanel, { CalcLabel, CalcNumberRow } from '../components/CalcPanel'
import type { Lamb } from '../lib/lambs'
import AnimalInfo from './AnimalInfo'
import JournalEntry from './JournalEntry'
import SelectAllBox from '@fmis/core/SelectAllBox'
import PregnancyEntry from './PregnancyEntry'
import TreatmentJournal from './TreatmentJournal'
import { loadVet, type VetData } from '../lib/vetVisit'
import { loadMilk, sortMilkRows, summarize, type MilkRow, type MilkSort } from '../lib/milkAmounts'
import HandoverPanel from '../components/HandoverPanel'
import StallPlaceChips from '../components/StallPlaceChips'
import StallAgenda, { type AgendaTarget } from '../components/StallAgenda'
import BreedingView from '../components/BreedingView'
import StallDone from '../components/StallDone'
import { mod, TOOL_CLASS, ToolLink } from '../components/StallToolLink'
import { buildBreedingList, loadBreeding } from '../lib/breedingList'
import { AGENDA_DAYS, buildAgenda, dueNowCount } from '../lib/stallAgenda'
import { DONE_KINDS, type DoneAnimal, type DoneView } from '../lib/stallDone'
import { activePlace, inPlace, stallPlaces } from '../lib/stallPlaces'
import PageTitle from '@fmis/core/PageTitle'

// Kalender: oben Ansicht und Stall wählen, darunter die Tiere dieses Stalls. Termine (alles Fällige), Trächtigkeit (wer ist
// zu besamen, zu beobachten, zu untersuchen), Jungtiere (Hinweise + Tränkeplan), Melken, Tierarzt, Übergabe.
// Ansicht (?fokus=, ?ansicht=), Stall (?stall=) und Tier im Fokus (?tier=) stehen in der Adresse: nach einer Erfassung
// führt «Zurück» an dieselbe Stelle. Jede Ansicht hat unten ihre Werkzeugleiste (höchstens 5 Knöpfe); die Tier-Info lässt
// sich über jede Ansicht ein- und ausblenden und zeigt das Tier im Fokus, solange nichts im Suchfeld steht.
// Schalter «Erledigte» (Titelzeile): unter dem Offenen steht, was kürzlich erledigt wurde (components/StallDone.tsx).

type Focus = 'termine' | 'traechtigkeit' | 'jungtiere' | 'melken' | 'tierarzt' | 'uebergabe'
const FOCI: { key: Focus; icon: string; label: string }[] = [
  { key: 'termine', icon: '📅', label: 'Termine' },
  { key: 'traechtigkeit', icon: '🤰', label: 'Trächtigkeit' },
  { key: 'jungtiere', icon: '🍼', label: 'Jungtiere' },
  { key: 'melken', icon: '🥛', label: 'Melken' },
  { key: 'tierarzt', icon: '🩺', label: 'Tierarzt' },
  // Übergabe der Schicht (components/HandoverPanel.tsx → ShiftHandover im Modul Betrieb)
  { key: 'uebergabe', icon: '📋', label: 'Übergabe' },
]

/** Ansicht aus der Adresse; ältere Links ohne `fokus`, aber mit `ansicht`, meinen die Jungtiere (frühere Vorgabe). */
function focusOf(params: URLSearchParams): Focus {
  const f = params.get('fokus')
  if (FOCI.some((x) => x.key === f)) return f as Focus
  return params.get('ansicht') ? 'jungtiere' : 'termine'
}

/** zuletzt gewählter Stall, je Gerät und Herde */
const placeKey = (moduleKey: string) => `fmis_${moduleKey}_stall_place`
const readPlace = (moduleKey: string): string | null => {
  try {
    return localStorage.getItem(placeKey(moduleKey))
  } catch {
    return null
  }
}

/** Schalter «Erledigte», je Gerät und Herde */
const doneKey = (moduleKey: string) => `fmis_${moduleKey}_stall_done`
const readDone = (moduleKey: string) => {
  try {
    return localStorage.getItem(doneKey(moduleKey)) === '1'
  } catch {
    return false
  }
}

const INFO_KEY = 'fmis_stall_info_open'
const readInfoOpen = () => {
  try {
    return localStorage.getItem(INFO_KEY) === '1'
  } catch {
    return false
  }
}

/** Höhe des festen Bereichs unten (Rückgängig, Werkzeugleiste, Menü), damit die Tier-Info darüber sitzt. */
function useBottomOffset(): number {
  const [h, setH] = useState(120)
  useEffect(() => {
    const bar = document.getElementById(FOOTER_SLOT_ID)?.parentElement
    if (!bar) return
    const measure = () => setH(Math.round(bar.getBoundingClientRect().height))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(bar)
    return () => ro.disconnect()
  }, [])
  return h
}

export default function Stall({ moduleKey }: { moduleKey: string }) {
  const [params] = useSearchParams()
  // die Milchwägung war bis 12.2026 hier eingebettet; sie hat ihre eigene Seite
  if (params.get('fokus') === 'milchwaegung') return <Navigate to={`/${moduleKey}/milchwaegung`} replace />
  return <StallPage moduleKey={moduleKey} />
}

function StallPage({ moduleKey }: { moduleKey: string }) {
  const species = speciesOf(moduleKey)
  const sheep = species === 'sheep'
  const today = localTodayIso()
  // Regeln auf allen Geräten gleich (lib/stallRules.ts): Grundwert der Tierart, Alter je Jungtier nach seiner heutigen
  // Gruppe (sonst der Gruppe der Mutter, sonst Grundwert)
  const calc = useHerdCalc({ members: true })
  const stallSet = useCalcSet(STALL_RULES_SPEC, moduleKey, species, calc)
  const rules = stallSet.base
  const lambRules = useCallback(
    (l: Lamb): StallRules => stallSet.forGroup((l.animalId ? calc.groupToday?.get(l.animalId) : null) ?? (l.damId ? calc.groupToday?.get(l.damId) : null)),
    [stallSet, calc.groupToday],
  )
  const [params, setParams] = useSearchParams()
  const focus = focusOf(params)
  const ansicht = params.get('ansicht')
  const view = ansicht === 'plan' ? 'plan' : 'hinweise'
  const vetView: VetView = VET_VIEWS.some((v) => v.key === ansicht) ? (ansicht as VetView) : 'besuch'
  const tier = params.get('tier')
  const setParam = (k: string, v: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p)
        if (v == null) n.delete(k)
        else n.set(k, v)
        return n
      },
      { replace: true },
    )
  const [infoOpen, setInfoOpenState] = useState(readInfoOpen)
  const setInfoOpen = (open: boolean) => {
    setInfoOpenState(open)
    try {
      localStorage.setItem(INFO_KEY, open ? '1' : '0')
    } catch {
      // nur bis zum Neuladen
    }
  }
  const [doneOn, setDoneOnState] = useState(() => readDone(moduleKey))
  const setDoneOn = (on: boolean) => {
    setDoneOnState(on)
    try {
      localStorage.setItem(doneKey(moduleKey), on ? '1' : '0')
    } catch {
      // nur bis zum Neuladen
    }
  }
  const bottom = useBottomOffset()

  const loaded = useQuery((pg) => loadStall(pg, species, today, rules), [species, today, rules]).data
  const vetLoaded = useQuery((pg) => loadVet(pg, today, rules), [today, rules]).data
  const milkLoaded = useQuery((pg) => loadMilk(pg, today), [today]).data
  const breedingLoaded = useQuery((pg) => loadBreeding(pg, species), [species]).data

  // Stall-Auswahl: Standorte der Gruppen, in denen heute Tiere dieser Herde stehen; ohne Leserecht auf die Tiergruppen keine
  const [remembered, setRemembered] = useState(() => readPlace(moduleKey))
  const places = useMemo(
    () => (loaded && calc.status === 'ok' && calc.groupToday && calc.places ? stallPlaces({ animals: loaded.animals, groups: calc.groups, groupToday: calc.groupToday, ...calc.places }) : null),
    [loaded, calc.status, calc.groups, calc.groupToday, calc.places],
  )
  const place = places ? activePlace(places.places, params.get('stall'), remembered) : null
  const setPlace = (key: string | null) => {
    setRemembered(key)
    setParam('stall', key)
    try {
      if (key) localStorage.setItem(placeKey(moduleKey), key)
      else localStorage.removeItem(placeKey(moduleKey))
    } catch {
      // nur bis zum Neuladen
    }
  }
  const inStall = useCallback((animalId: string | null | undefined, damId?: string | null) => !places || inPlace(places.keyOf, place, animalId, damId), [places, place])

  // Erledigtes: Abgegangene stehen in keinem Stall mehr und erscheinen nur bei «Alle»
  const inDone = useCallback((a: DoneAnimal) => !place || (!a.exited && inStall(a.animalId, a.damId)), [place, inStall])

  // ab hier nur noch die Tiere des gewählten Stalls
  const data = useMemo<StallData | undefined>(
    () =>
      loaded && {
        ...loaded,
        lambs: loaded.lambs.filter((l) => inStall(l.animalId, l.damId)),
        expected: loaded.expected.filter((e) => inStall(e.animal.id)),
        today: { ...loaded.today, withdrawals: loaded.today.withdrawals.filter((w) => inStall(w.id)), reminders: loaded.today.reminders.filter((r) => inStall(r.animal_id)) },
      },
    [loaded, inStall],
  )
  const vet = useMemo<VetData | undefined>(() => vetLoaded && { pending: vetLoaded.pending.filter((c) => inStall(c.animal.id)), given: vetLoaded.given.filter((g) => inStall(g.animal_id)) }, [vetLoaded, inStall])
  const bans = useMemo(() => new Map((data?.today.withdrawals ?? []).map((w) => [w.id, w.until])), [data])
  const milk = useMemo(() => milkLoaded?.filter((r) => inStall(r.animal.id)).map((r) => ({ ...r, banUntil: bans.get(r.animal.id) ?? null })), [milkLoaded, bans, inStall])
  const hintsFor = useCallback(
    (d: StallData, r: StallRules) => buildStallHints({ lambs: d.lambs, decisions: d.decisions, expected: d.expected, dryIds: d.dryIds, species, rules: r, lambRules, today }),
    [species, lambRules, today],
  )
  const hints = useMemo(() => (data ? hintsFor(data, rules) : []), [data, hintsFor, rules])
  const plan = useMemo(() => (data ? buildFeedingPlan(data.lambs, data.decisions, species, rules, today, lambRules) : []), [data, species, rules, today, lambRules])
  // «besamen ab» nach der Gruppe des Tiers, wie im Dashboard
  const breeding = useMemo(
    () => (breedingLoaded ? buildBreedingList(breedingLoaded, { species, today, rules, rulesOf: stallSet.forAnimal, include: (id) => inStall(id) }) : undefined),
    [breedingLoaded, species, today, rules, stallSet, inStall],
  )
  const agenda = useMemo(
    () => (data && breeding ? buildAgenda({ breeding, hints: hintsFor(data, { ...rules, lookaheadDays: AGENDA_DAYS }), reminders: data.today.reminders, withdrawals: data.today.withdrawals }, today) : undefined),
    [data, breeding, hintsFor, rules, today],
  )
  /** überfällige und heute fällige Tiere je Ansicht (Melken: heute mit Melkverbot) */
  const dueNow: Partial<Record<Focus, number>> = agenda
    ? {
        termine: dueNowCount(agenda),
        traechtigkeit: dueNowCount(agenda, ['besamen', 'brunst', 'geburt', 'untersuchen']),
        jungtiere: dueNowCount(agenda, ['eimer', 'milchzusatz', 'absetzen', 'abtraenken', 'trockenstellen']),
        melken: data?.today.withdrawals.length,
        tierarzt: dueNowCount(agenda, ['pendenz', 'untersuchen']),
      }
    : {}
  const [rulesOpen, setRulesOpen] = useState(false)

  /** `keep`: neuer Schritt im Verlauf (Sprung aus den Terminen), «Zurück» führt dorthin */
  const goTo = (target: { focus: Focus; ansicht?: string }, keep = false) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p)
        if (target.focus === 'termine') n.delete('fokus')
        else n.set('fokus', target.focus)
        if (target.ansicht) n.set('ansicht', target.ansicht)
        else n.delete('ansicht')
        return n
      },
      { replace: !keep },
    )

  /** Tierarzt ausser «Besuch»: bestehende Erfassungsseite mit eigenem Titel */
  const embeddedPage = focus === 'tierarzt' && vetView !== 'besuch'
  const doneView: DoneView | null = focus in DONE_KINDS && !embeddedPage ? (focus as DoneView) : null

  const focusAnimal = (id: string | null) => {
    if (!id) return
    setParam('tier', id)
    setInfoOpen(true)
  }

  // das Tier in der offenen Tier-Info ist in der Erfassung vorgewählt
  const forTier = infoOpen && tier ? `?tier=${tier}` : ''
  const birthTool = <ToolLink {...mod(`geburt${forTier}`)} icon={sheep ? '🐑' : '🐄'} label={sheep ? 'Ablammung' : 'Abkalbung'} />
  const tools: Record<Focus, ReactNode> = {
    termine: (
      <>
        <ToolLink {...mod(`belegung${forTier}`)} icon="🎯" label="Belegung" />
        {birthTool}
        <ToolLink {...mod(`journal${forTier}`)} icon="💉" label="Behandlung" />
        <ToolLink {...mod(`traechtigkeit${forTier}`)} icon="🤰" label="Untersuchung" />
      </>
    ),
    traechtigkeit: (
      <>
        <ToolLink {...mod(`belegung${forTier}`)} icon="🎯" label="Belegung" />
        <ToolLink {...mod(`traechtigkeit${forTier}`)} icon="🤰" label="Untersuchung" />
        {birthTool}
        <ToolLink {...mod('anpaarung')} icon="🧬" label="Anpaarung" />
      </>
    ),
    jungtiere: (
      <>
        <ToolLink {...mod(`laemmer?aktion=waegen${tier ? `&tier=${tier}` : ''}`)} icon="⚖️" label="Wägen" />
        <ToolLink {...mod(`laemmer?aktion=fuetterung${tier ? `&tier=${tier}` : ''}`)} icon="🍼" label="Schoppen" />
        <ToolLink {...mod(`laemmer?aktion=behandlung${tier ? `&tier=${tier}` : ''}`)} icon="💉" label="Behandlung" />
        <ToolLink {...mod('geburt')} icon={sheep ? '🐑' : '🐄'} label={sheep ? 'Ablammung' : 'Abkalbung'} />
      </>
    ),
    uebergabe: (
      <>
        <ToolLink {...mod('journal')} icon="💉" label="Behandlung" />
        <ToolLink {...mod('laemmer?aktion=fuetterung')} icon="🍼" label="Schoppen" />
        <ToolLink to="/betrieb/dienste?tab=meine" relative="path" icon="🗓️" label="Meine Dienste" />
      </>
    ),
    melken: (
      <>
        <ToolLink {...mod('leistung')} icon="🥛" label="Leistung" />
        <ToolLink {...mod('milchwaegung')} icon="⚖️" label="Milchwägung" />
        <ToolLink {...mod('journal')} icon="🚫" label="Absetzfrist" />
      </>
    ),
    tierarzt: (
      <>
        {VET_VIEWS.filter((v) => v.key !== 'besuch').map((v) => (
          <button
            key={v.key}
            type="button"
            onClick={() => setParam('ansicht', vetView === v.key ? null : v.key)}
            aria-pressed={vetView === v.key}
            className={`${TOOL_CLASS} ${vetView === v.key ? 'border-brand-700 bg-brand-50 text-brand-800' : 'border-gray-300 bg-white text-gray-800'}`}
          >
            <span className="text-lg leading-tight" aria-hidden>
              {v.icon}
            </span>
            {v.short}
          </button>
        ))}
        <ToolLink {...mod('klauen')} icon="🐾" label="Klauen" />
      </>
    ),
  }

  return (
    <div className={`mx-auto space-y-3 p-3 ${focus === 'tierarzt' && vetView === 'journal' ? 'max-w-3xl' : 'max-w-lg'}`} style={{ paddingBottom: infoOpen ? '81vh' : '9rem' }}>
      {/* beim Tierarzt steht ausser beim «Besuch» der Titel der eingebetteten Seite */}
      {!embeddedPage && (
        <div className="flex items-center justify-between gap-2">
          <PageTitle icon="kalender">Kalender</PageTitle>
          {/* am Handy ohne Jahr, damit der Schalter Platz hat */}
          <span className="ml-auto text-sm tabular-nums text-gray-600">
            {today.slice(8, 10)}.{today.slice(5, 7)}.<span className="hidden sm:inline">{today.slice(0, 4)}</span>
          </span>
          {doneView && (
            <button
              type="button"
              role="switch"
              aria-checked={doneOn}
              onClick={() => setDoneOn(!doneOn)}
              title="Kürzlich Erledigtes unten anzeigen"
              className={`min-h-11 shrink-0 whitespace-nowrap rounded-lg border-2 px-2.5 text-sm font-semibold ${doneOn ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-800'}`}
            >
              <span aria-hidden>✓ </span>Erledigte
            </button>
          )}
          <button
            type="button"
            onClick={() => setRulesOpen(!rulesOpen)}
            aria-expanded={rulesOpen}
            aria-label="Regeln für die Hinweise"
            title="Regeln für die Hinweise"
            className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg border-2 text-lg ${rulesOpen ? 'border-brand-700 bg-brand-50' : 'border-gray-300 bg-white'}`}
          >
            <span aria-hidden>⚙️</span>
          </button>
        </div>
      )}
      {!embeddedPage && rulesOpen && (
        <section className="rounded-xl bg-white p-3 shadow-sm">
          <h2 className="font-semibold text-gray-800">Regeln für die Hinweise</h2>
          <RulesForm species={species} calc={calc} />
        </section>
      )}

      <div className="grid grid-cols-3 gap-1.5" role="tablist" aria-label="Ansicht">
        {FOCI.map((f) => {
          const on = focus === f.key
          const n = dueNow[f.key] ?? 0
          return (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => goTo({ focus: f.key })}
              className={`relative flex min-h-14 min-w-0 flex-col items-center justify-center rounded-xl border-2 px-1 py-1 text-sm font-semibold leading-tight ${on ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-800'}`}
            >
              <span className="text-lg leading-tight" aria-hidden>
                {f.icon}
              </span>
              {f.label}
              {n > 0 && (
                <span className="absolute right-1 top-1 min-w-5 rounded-full bg-red-700 px-1.5 py-0.5 text-center text-xs font-bold leading-none text-white ring-1 ring-white">
                  {n}
                  <span className="sr-only">{f.key === 'melken' ? ' mit Melkverbot' : ' heute fällig oder überfällig'}</span>
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* Übergabe und eingebettete Erfassungsseiten hängen nicht vom Stall ab */}
      {places && focus !== 'uebergabe' && !embeddedPage && <StallPlaceChips places={places.places} selected={place} onSelect={setPlace} />}

      {(!data || !agenda || !breeding) && focus !== 'uebergabe' && <p className="py-6 text-center text-gray-500">Lädt…</p>}

      {data && agenda && focus === 'termine' && <StallAgenda sections={agenda} damLabel={data.damLabel} today={today} sheep={sheep} tier={tier} onFocus={focusAnimal} onGo={(t: AgendaTarget) => goTo(t, true)} />}
      {breeding && focus === 'traechtigkeit' && <BreedingView list={breeding} species={species} today={today} tier={tier} onFocus={focusAnimal} />}

      {data && focus === 'jungtiere' && (
        <>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-gray-200 p-1" role="tablist">
            {(['hinweise', 'plan'] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => goTo({ focus: 'jungtiere', ansicht: v === 'plan' ? 'plan' : undefined })}
                className={`min-h-11 rounded-lg font-semibold ${view === v ? 'bg-white text-brand-800 shadow-sm' : 'text-gray-700'}`}
              >
                {v === 'hinweise' ? `Hinweise${hints.length ? ` (${hints.length})` : ''}` : 'Tränkeplan'}
              </button>
            ))}
          </div>
          {view === 'hinweise' ? (
            <Hints hints={hints} data={data} rules={rules} today={today} moduleKey={moduleKey} sheep={sheep} tier={tier} onFocus={focusAnimal} />
          ) : (
            <FeedingPlan plan={plan} data={data} today={today} tier={tier} onFocus={focusAnimal} sheep={sheep} />
          )}
        </>
      )}

      {focus === 'uebergabe' && <HandoverPanel moduleKey={moduleKey} sheep={sheep} />}
      {data && focus === 'melken' && <Melken data={data} milk={milk} today={today} tier={tier} onFocus={focusAnimal} />}
      {data && focus === 'tierarzt' && (
        <Tierarzt data={data} vet={vet} today={today} moduleKey={moduleKey} view={vetView} onView={(v) => setParam('ansicht', v === 'besuch' ? null : v)} onFocus={focusAnimal} tier={tier} />
      )}

      {/* erst unter dem Offenen; geladen wird nur, wenn der Schalter an ist */}
      {doneOn && doneView && data && agenda && breeding && <StallDone view={doneView} moduleKey={moduleKey} today={today} include={inDone} tier={tier} onFocus={focusAnimal} />}

      {infoOpen && (
        // offener Dialog (Messen, CH-TAX): Blatt über die Fussleiste heben, sonst verdeckt sie «Speichern».
        // Höhe: auf kleinen Handys nur bis unter die Kopfzeile, sonst läge ✕ darunter
        <div className="fixed inset-x-0 z-10 has-[[role=dialog]]:z-30 flex flex-col rounded-t-2xl border-t-2 border-brand-700 bg-gray-100 shadow-[0_-4px_12px_rgba(0,0,0,0.15)] lg:left-52" style={{ bottom, maxHeight: `min(78vh, calc(100dvh - ${bottom}px - 3.75rem))` }}>
          <div className="min-h-0 flex-1 overflow-y-auto rounded-t-2xl">
            {/* Titel, Suche und ✕ stehen dort auf einer Zeile */}
            <AnimalInfo moduleKey={moduleKey} embedded onClose={() => setInfoOpen(false)} />
          </div>
        </div>
      )}

      <FooterBar>
        <div className="flex w-full gap-1">
          <button
            type="button"
            onClick={() => setInfoOpen(!infoOpen)}
            aria-pressed={infoOpen}
            className={`${TOOL_CLASS} ${infoOpen ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-400 bg-white text-gray-800'}`}
          >
            <span className="text-lg leading-tight" aria-hidden>
              ⓘ
            </span>
            Tier-Info
          </button>
          {tools[focus]}
        </div>
      </FooterBar>
    </div>
  )
}

// ---- Hinweise ----

const KIND_ICON: Record<HintKind, string> = { eimer: '🪣', absetzen: '✂️', milchzusatz: '🥛', abtraenken: '🍼', trockenstellen: '🛑' }

function kindText(kind: HintKind, rules: StallRules, sheep: boolean): { title: string; help: string } {
  switch (kind) {
    case 'eimer':
      return { title: 'Auf Eimer umstellen?', help: `Lämmer ab Tag ${rules.eimerDay}: Eimer, bei der Mutter aufziehen oder später entscheiden. Meist für die ganze Gruppe.` }
    case 'absetzen':
      return { title: sheep ? 'Lämmer absetzen' : 'Absetzen', help: `Bei der Mutter aufgezogen, ab ca. Tag ${rules.absetzenDay}.` }
    case 'milchzusatz':
      return { title: 'Milchzusatz beenden', help: `Kälber: Milchzusatz bis ca. Tag ${rules.milchzusatzDays}, dann absetzen.` }
    case 'abtraenken':
      return { title: 'Abtränken', help: `Kälber ab ca. Tag ${rules.abtraenkenDays} (3,5 Monate).` }
    case 'trockenstellen':
      return { title: 'Trockenstellen', help: `${rules.trockenDays} Tage vor der erwarteten ${sheep ? 'Ablammung' : 'Abkalbung'}.` }
  }
}

function Hints({ hints, data, rules, today, moduleKey, sheep, tier, onFocus }: { hints: StallHint[]; data: StallData; rules: StallRules; today: string; moduleKey: string; sheep: boolean; tier: string | null; onFocus: (id: string | null) => void }) {
  if (hints.length === 0) return <p className="rounded-xl bg-white p-4 text-sm text-gray-700 shadow-sm">Nichts fällig in den nächsten {rules.lookaheadDays} Tagen. 👍</p>
  return (
    <div className="space-y-3">
      {hints.map((h) => (
        <HintCard key={h.kind} hint={h} data={data} rules={rules} today={today} moduleKey={moduleKey} sheep={sheep} tier={tier} onFocus={onFocus} />
      ))}
    </div>
  )
}

function HintCard({ hint, data, rules, today, moduleKey, sheep, tier, onFocus }: { hint: StallHint; data: StallData; rules: StallRules; today: string; moduleKey: string; sheep: boolean; tier: string | null; onFocus: (id: string | null) => void }) {
  const db = useDb()
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const t = kindText(hint.kind, rules, sheep)
  const chosen = hint.items.filter((i) => !skipped.has(i.key))
  const toggle = (key: string) =>
    setSkipped((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })

  const decide = (step: DecisionStep, decision: DecisionValue, text: string, until: string | null = null) =>
    run(`${chosen.length} ${text}`, async () => {
      await saveDecisions(db, chosen.flatMap((i) => (i.lamb ? [i.lamb] : [])), step, decision, today, until)
    })
  async function run(label: string, fn: () => Promise<void>) {
    if (chosen.length === 0) return
    setBusy(true)
    try {
      await undoAction(label, fn)
      notifySuccess(label)
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const animalIds = chosen.flatMap((i) => (i.lamb?.animalId ?? i.animal?.id ?? []))
  const btn = 'min-h-12 flex-1 rounded-lg border-2 px-3 font-semibold disabled:opacity-50'
  const primary = `${btn} border-brand-700 bg-brand-700 text-white`
  const secondary = `${btn} border-gray-400 bg-white text-gray-800`

  return (
    <section className="rounded-xl bg-white shadow-sm">
      <header className="px-4 pt-3">
        <h2 className="flex items-center gap-2 text-base font-bold text-gray-900">
          <span aria-hidden>{KIND_ICON[hint.kind]}</span> {t.title}
          <span className="ml-auto rounded-full bg-amber-700 px-2.5 py-0.5 text-sm font-bold text-white">{hint.items.length}</span>
        </h2>
        <p className="text-sm text-gray-600">{t.help}</p>
      </header>
      <div className="mt-1 flex items-center border-t text-xs text-gray-600">
        <SelectAllBox
          className="w-12 justify-center"
          total={hint.items.length}
          selected={chosen.length}
          onChange={(all) => setSkipped(all ? new Set() : new Set(hint.items.map((i) => i.key)))}
        />
        <span>
          {chosen.length} von {hint.items.length} gewählt
        </span>
      </div>
      <ul className="divide-y border-t">
        {hint.items.map((i) => (
          <ItemRow key={i.key} item={i} data={data} today={today} checked={!skipped.has(i.key)} onToggle={() => toggle(i.key)} focused={!!tier && (i.lamb?.animalId === tier || i.animal?.id === tier)} onFocus={onFocus} />
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 p-3">
        {hint.kind === 'eimer' && (
          <>
            <button type="button" disabled={busy || !chosen.length} onClick={() => void decide('eimer', 'eimer', 'auf Eimer umgestellt')} className={primary}>
              🪣 Auf Eimer ({chosen.length})
            </button>
            <button type="button" disabled={busy || !chosen.length} onClick={() => void decide('eimer', 'mutter', 'bei der Mutter aufziehen')} className={primary}>
              🐑 Bei Mutter ({chosen.length})
            </button>
            <button type="button" disabled={busy || !chosen.length} onClick={() => void decide('eimer', 'spaeter', 'später entscheiden', addDays(today, 3))} className={secondary}>
              ⏳ Später (3 Tage)
            </button>
          </>
        )}
        {(hint.kind === 'absetzen' || hint.kind === 'abtraenken') && (
          <Link
            {...mod(`laemmer?aktion=absetzen&tier=${chosen.flatMap((i) => (i.lamb ? [i.lamb.animalId ?? i.lamb.key] : [])).join(',')}`)}
            className={`${primary} flex items-center justify-center ${chosen.length ? '' : 'pointer-events-none opacity-50'}`}
          >
            ✂️ {hint.kind === 'abtraenken' ? 'Abtränken' : 'Absetzen'} ({chosen.length}) …
          </Link>
        )}
        {hint.kind === 'milchzusatz' && (
          <button type="button" disabled={busy || !chosen.length} onClick={() => void decide('milchzusatz', 'erledigt', 'Milchzusatz beendet')} className={primary}>
            ✓ Milchzusatz beendet ({chosen.length})
          </button>
        )}
        {hint.kind === 'trockenstellen' && (
          <button
            type="button"
            disabled={busy || !chosen.length}
            onClick={() => void run(`${chosen.length} trockengestellt`, async () => void (await animalProvider(moduleKey)?.dryOff?.(animalIds, today, 'Trockengestellt (Stallkalender)')))}
            className={primary}
          >
            🛑 Heute trockenstellen ({chosen.length})
          </button>
        )}
      </div>
    </section>
  )
}

function ItemRow({ item, data, today, checked, onToggle, focused, onFocus }: { item: HintItem; data: StallData; today: string; checked: boolean; onToggle: () => void; focused: boolean; onFocus: (id: string | null) => void }) {
  const l = item.lamb
  const title = l ? lambTitle(l, data.damLabel) : animalText(item.animal!)
  const state = dueState(item.due, today)
  const animalId = l?.animalId ?? item.animal?.id ?? null
  return (
    <li className={`flex items-center ${focused ? 'bg-brand-50' : ''}`}>
      <label className="grid h-12 w-12 shrink-0 cursor-pointer place-items-center">
        <input type="checkbox" checked={checked} onChange={onToggle} className="h-5 w-5 accent-brand-700" aria-label={`${title} wählen`} />
      </label>
      <button type="button" onClick={() => onFocus(animalId)} disabled={!animalId} className="min-h-12 min-w-0 flex-1 py-1 pr-3 text-left disabled:cursor-default">
        <span className="block min-w-0 font-medium text-gray-900">{l ? <LambTag lamb={l} title={title} moduleKey="" link={false} className="block truncate" /> : <AnimalTag animal={item.animal!} />}</span>
        <span className={`block text-sm ${state === 'ueberfaellig' ? 'font-semibold text-red-700' : 'text-gray-600'}`}>
          {l ? `${l.ageDays} T.${l.litter > 1 ? ` · Wurf ${l.litter}` : ''} · ` : ''}
          {item.expected ? `erw. ${fmtDate(item.expected)}${item.shift ? ` (eher ${fmtDate(likelyBirth(item.expected, item.shift))}, Vaterrasse ${item.shift.breed})` : ''} · ` : ''}
          {dueText(item.due, today)}
        </span>
      </button>
    </li>
  )
}

// ---- Tränkeplan ----

const PHASE_TEXT: Record<PhaseKey, { icon: string; title: string }> = {
  neu: { icon: '🆕', title: 'Neu, Entscheid steht an' },
  spaeter: { icon: '⏳', title: 'Entscheid zurückgestellt' },
  eimer: { icon: '🪣', title: 'Auf Eimer' },
  mutter: { icon: '🐑', title: 'Bei der Mutter' },
  zusatz: { icon: '🥛', title: 'Milch mit Zusatz' },
  milch: { icon: '🍼', title: 'Milch' },
}

function FeedingPlan({ plan, data, today, tier, onFocus, sheep }: { plan: ReturnType<typeof buildFeedingPlan>; data: StallData; today: string; tier: string | null; onFocus: (id: string | null) => void; sheep: boolean }) {
  if (plan.length === 0) return <p className="rounded-xl bg-white p-4 text-sm text-gray-700 shadow-sm">Keine saugenden {sheep ? 'Lämmer' : 'Kälber'}.</p>
  return (
    <div className="space-y-3">
      {plan.map((p) => (
        <section key={p.key} className="rounded-xl bg-white shadow-sm">
          <h2 className="flex items-center gap-2 px-4 pt-3 text-base font-bold text-gray-900">
            <span aria-hidden>{PHASE_TEXT[p.key].icon}</span> {PHASE_TEXT[p.key].title}
            <span className="ml-auto rounded-full bg-gray-700 px-2.5 py-0.5 text-sm font-bold text-white">{p.lambs.length}</span>
          </h2>
          <ul className="mt-1 divide-y">
            {p.lambs.map(({ lamb: l, next }) => (
              <li key={l.key} className={tier && l.animalId === tier ? 'bg-brand-50' : ''}>
                <button type="button" onClick={() => onFocus(l.animalId)} disabled={!l.animalId} className="flex min-h-12 w-full items-center gap-2 px-4 py-1 text-left disabled:cursor-default">
                  <span className="min-w-0 flex-1">
                    <span className="block min-w-0 font-medium text-gray-900">
                      <LambTag lamb={l} title={lambTitle(l, data.damLabel)} moduleKey="" link={false} className="block truncate" />
                    </span>
                    <span className="block text-sm text-gray-600">
                      {l.ageDays} T.{l.litter > 1 ? ` · Wurf ${l.litter}` : ''}
                      {l.weights.length ? ` · ${l.weights[l.weights.length - 1].kg} kg` : ''}
                    </span>
                  </span>
                  {next && (
                    <span className={`shrink-0 text-right text-sm ${next.due < today ? 'font-semibold text-red-700' : 'text-gray-700'}`}>
                      {next.text}
                      <span className="block text-xs">{dueText(next.due, today)}</span>
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

// ---- weitere Foki (erste Fassung: das Dringende aus «Heute») ----

const SORT_LABEL: Record<MilkSort, string> = { menge: 'Menge', tag: 'Laktationstag', nummer: 'Nummer' }

/** Melken: Melkverbote und die Milchmengen der melkenden Tiere (letzte Milchprüfung). */
function Melken({ data, milk, today, tier, onFocus }: { data: StallData; milk: MilkRow[] | undefined; today: string; tier: string | null; onFocus: (id: string | null) => void }) {
  const w = data.today.withdrawals
  const [sort, setSort] = useState<MilkSort>('menge')
  const [onlyBan, setOnlyBan] = useState(false)
  const rows = useMemo(() => (milk ? sortMilkRows(milk, sort).filter((r) => !onlyBan || r.banUntil) : []), [milk, sort, onlyBan])
  const sum = useMemo(() => summarize(milk ?? []), [milk])
  return (
    <div className="space-y-3">
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-gray-700">Melkverbot (Absetzfrist Milch) · {w.length}</h2>
        {w.length === 0 ? (
          <p className="rounded-xl bg-white p-4 text-sm text-gray-700 shadow-sm">Kein Tier mit Absetzfrist. 👍</p>
        ) : (
          <ul className="divide-y rounded-xl bg-white shadow-sm">
            {w.map((a) => (
              <li key={a.id} className={tier === a.id ? 'bg-brand-50' : ''}>
                <button type="button" onClick={() => onFocus(a.id)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left">
                  <span aria-hidden>🚫</span>
                  <span className="min-w-0 flex-1">
                    <span className="block min-w-0 font-medium text-red-800">
                      <AnimalTag animal={a} />
                    </span>
                    <span className="block text-sm text-gray-600">nicht abliefern bis und mit {fmtDate(a.until)} · {dueText(a.until, today)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-gray-700">Milchmengen (letzte Milchprüfung)</h2>
        {!milk ? (
          <p className="text-center text-gray-500">Lädt…</p>
        ) : milk.length === 0 ? (
          <p className="rounded-xl bg-white p-4 text-sm text-gray-700 shadow-sm">Keine melkenden Tiere mit Milchprüfung.</p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1.5 text-center">
              {[
                ['melkend', String(sum.count)],
                ['Summe kg/Tag', String(sum.sumKg)],
                ['Ø kg/Tier', sum.avgKg != null ? String(sum.avgKg) : '–'],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg bg-white px-2 py-1.5 shadow-sm">
                  <div className="text-lg font-bold leading-tight text-gray-900">{value}</div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{label}</div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(Object.keys(SORT_LABEL) as MilkSort[]).map((k) => (
                <button key={k} type="button" aria-pressed={sort === k} onClick={() => setSort(k)} className={`min-h-11 rounded-full border px-3 text-sm ${sort === k ? 'border-brand-700 bg-brand-700 font-semibold text-white' : 'border-gray-300 bg-white text-gray-800'}`}>
                  {SORT_LABEL[k]}
                </button>
              ))}
              {sum.banned > 0 && (
                <button type="button" aria-pressed={onlyBan} onClick={() => setOnlyBan(!onlyBan)} className={`min-h-11 rounded-full border px-3 text-sm ${onlyBan ? 'border-red-700 bg-red-700 font-semibold text-white' : 'border-gray-300 bg-white text-gray-800'}`}>
                  🚫 nur Melkverbot ({sum.banned})
                </button>
              )}
            </div>
            <ul className="divide-y rounded-xl bg-white shadow-sm">
              {rows.map((r) => (
                <li key={r.animal.id} className={tier === r.animal.id ? 'bg-brand-50' : ''}>
                  <button type="button" onClick={() => onFocus(r.animal.id)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left">
                    <span className="min-w-0 flex-1">
                      <span className={`flex min-w-0 items-baseline gap-1.5 font-medium ${r.banUntil ? 'text-red-800' : 'text-gray-900'}`}>
                        {r.banUntil && <span aria-hidden>🚫</span>}
                        <AnimalTag animal={r.animal} />
                      </span>
                      <span className="block text-sm text-gray-600">
                        {r.dim != null ? `Tag ${r.dim} · ` : ''}
                        geprüft {fmtDate(r.testDate)}
                        {r.testAgeDays > 60 ? ' (alt)' : ''}
                        {r.cells != null ? ` · ${r.cells} Zellen` : ''}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-lg font-bold text-gray-900">{r.kg} kg</span>
                      {r.delta != null && r.delta !== 0 && <span className={`block text-xs font-semibold ${r.delta < 0 ? 'text-red-700' : 'text-green-700'}`}>{r.delta > 0 ? '▲' : '▼'} {Math.abs(r.delta)}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  )
}

type VetView = 'besuch' | 'traechtigkeit' | 'behandlung' | 'journal'
const VET_VIEWS: { key: VetView; icon: string; label: string; short: string }[] = [
  { key: 'besuch', icon: '🩺', label: 'Besuch', short: 'Besuch' },
  { key: 'traechtigkeit', icon: '🤰', label: 'Trächtigkeit', short: 'Trächtigkeit' },
  { key: 'behandlung', icon: '💉', label: 'Behandlung', short: 'Behandlung' },
  { key: 'journal', icon: '📒', label: 'Journal', short: 'Journal' },
]

/** Tierarzt: Besuch (was ansteht), Trächtigkeitskontrolle, Medikamentenabgabe (Behandlung) und Behandlungsjournal —
 * die bestehenden Erfassungsseiten, hier eingebettet. */
function Tierarzt({ data, vet, today, moduleKey, view, onView, onFocus, tier }: { data: StallData; vet: VetData | undefined; today: string; moduleKey: string; view: VetView; onView: (v: VetView) => void; onFocus: (id: string | null) => void; tier: string | null }) {
  const db = useDb()
  const r = data.today.reminders
  return (
    <>
      <div className="grid grid-cols-4 gap-1 rounded-xl bg-gray-200 p-1" role="tablist" aria-label="Tierarzt">
        {VET_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            onClick={() => onView(v.key)}
            className={`min-h-11 truncate rounded-lg px-1 text-sm font-semibold ${view === v.key ? 'bg-white text-brand-800 shadow-sm' : 'text-gray-700'}`}
          >
            {v.label}
          </button>
        ))}
      </div>

      {view === 'traechtigkeit' && (
        <div className="-mx-3">
          <PregnancyEntry moduleKey={moduleKey} />
        </div>
      )}
      {view === 'behandlung' && (
        <div className="-mx-3">
          <JournalEntry moduleKey={moduleKey} />
        </div>
      )}
      {view === 'journal' && (
        <div className="-mx-3">
          <TreatmentJournal moduleKey={moduleKey} />
        </div>
      )}

      {view === 'besuch' && (
        <div className="space-y-3">
          <section className="space-y-2">
            <h2 className="flex items-center justify-between text-sm font-semibold text-gray-700">
              <span>Trächtigkeit untersuchen · {vet?.pending.length ?? '…'}</span>
              <button type="button" onClick={() => onView('traechtigkeit')} className="min-h-11 rounded-lg border-2 border-brand-700 px-3 font-semibold text-brand-800">
                🤰 Durchgang starten
              </button>
            </h2>
            {vet && vet.pending.length === 0 ? (
              <p className="rounded-xl bg-white p-4 text-sm text-gray-700 shadow-sm">Keine Tiere zum Untersuchen. 👍</p>
            ) : (
              <ul className="divide-y rounded-xl bg-white shadow-sm">
                {(vet?.pending ?? []).map((c) => (
                  <li key={c.animal.id} className={tier === c.animal.id ? 'bg-brand-50' : ''}>
                    <button type="button" onClick={() => onFocus(c.animal.id)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left">
                      <span className="min-w-0 flex-1">
                        <span className="block min-w-0 font-medium text-gray-900">
                          <AnimalTag animal={c.animal} />
                        </span>
                        <span className="block text-sm text-gray-600">
                          belegt {fmtDate(c.serviceDate)} · Tag {c.daysSince} ({Math.floor(c.daysSince / 7)} Wo.){c.unsure ? ' · zuletzt unsicher' : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2">
            <h2 className="flex items-center justify-between text-sm font-semibold text-gray-700">
              <span>Heute abgegeben · {vet?.given.length ?? '…'}</span>
              <button type="button" onClick={() => onView('behandlung')} className="min-h-11 rounded-lg border-2 border-brand-700 px-3 font-semibold text-brand-800">
                💉 Behandlung erfassen
              </button>
            </h2>
            {vet && vet.given.length === 0 ? (
              <p className="rounded-xl bg-white p-4 text-sm text-gray-700 shadow-sm">Heute noch nichts ins Behandlungsjournal eingetragen.</p>
            ) : (
              <ul className="divide-y rounded-xl bg-white shadow-sm">
                {(vet?.given ?? []).map((g) => (
                  <li key={g.id} className="min-h-12 px-4 py-2">
                    <span className="block font-medium text-gray-900">{g.who}</span>
                    <span className="block text-sm text-gray-600">{g.what}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-gray-700">Pendenzen (Folgebehandlung, Kontrolle) · {r.length}</h2>
            {r.length === 0 ? (
              <p className="rounded-xl bg-white p-4 text-sm text-gray-700 shadow-sm">Keine offenen Pendenzen. 👍</p>
            ) : (
              <ul className="divide-y rounded-xl bg-white shadow-sm">
                {r.map((x) => (
                  <li key={x.id} className="relative flex items-center">
                    {/* überdeckter Link aufs Journal; die TVD-Nummer liegt als eigener Link darüber */}
                    <Link {...mod(`tiere/${x.animal_id}#journal`)} aria-label={`${animalText(x)}: ${x.title}`} className="absolute inset-0 active:bg-gray-900/5" />
                    <div className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 pl-4">
                      <span className="min-w-0 flex-1">
                        <span className={`block font-medium ${x.due_date < today ? 'text-red-800' : 'text-gray-900'}`}>
                          <AnimalTag animal={x} to={tierInfoPath(moduleKey, x.animal_id)} />: {x.title}
                        </span>
                        <span className="block text-sm text-gray-600">{fmtDate(x.due_date)} · {dueText(x.due_date, today)}</span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void undoAction(`Pendenz erledigt: ${x.title}`, () => completeReminder(db, x.id)).catch((e) => notifyError(errorText(e)))}
                      className="relative z-10 mx-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg border-2 border-green-700 text-lg font-bold text-green-800 active:bg-green-50"
                      aria-label={`${animalText(x)}: ${x.title} erledigt`}
                    >
                      ✓
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {data.today.withdrawals.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-gray-700">Absetzfrist Milch · {data.today.withdrawals.length}</h2>
              <ul className="divide-y rounded-xl bg-white shadow-sm">
                {data.today.withdrawals.map((a) => (
                  <li key={a.id} className="min-h-12 px-4 py-2">
                    <span className="block font-medium text-red-800">
                      <AnimalTag animal={a} to={tierInfoPath(moduleKey, a.id)} />
                    </span>
                    <span className="block text-sm text-gray-600">bis und mit {fmtDate(a.until)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </>
  )
}

/** Regeln für die Hinweise: Grundwert der Tierart und Abweichung je Tiergruppe, auf allen Geräten gleich
 * (lib/stallRules.ts STALL_RULES_SPEC). Alter je Jungtier nach seiner Gruppe; Vorlauf, Trockenstellen, Trächtigkeit und
 * «Vater gilt als belegt» nach dem Grundwert. Erstkalbealter und «besamen ab» (Rindvieh) nach der Gruppe des Tiers, im Kalender
 * wie im Dashboard (lib/board.ts serviceTarget). */
function RulesForm({ species, calc }: { species: 'cattle' | 'sheep'; calc: HerdCalc }) {
  return (
    <CalcPanel
      spec={STALL_RULES_SPEC}
      species={species}
      calc={calc}
      label="Regeln"
      className="mt-2"
      title={`0 schaltet den Hinweis aus. Je Gruppe wirken nur die Alter der Jungtiere (Gruppe des Jungtiers, sonst der Mutter)${
        species === 'cattle' ? ', das Erstkalbealter und «besamen ab» (Gruppe des Tiers; Kalender und «zu besamen» in den Karten)' : ''
      }; Vorlauf, Trockenstellen, Trächtigkeit und Vater gelten nach dem Grundwert.`}
    >
      {({ value, set, editing, marked }) => (
        <div className="mt-2 space-y-1">
          {RULE_FIELDS[species].map((f) => (
            <CalcNumberRow key={f.key} label={<span className="text-sm text-gray-800">{f.label}</span>} value={value[f.key]} editing={editing} marked={marked(f.key)} onChange={(v) => set({ ...value, [f.key]: v })} />
          ))}
          <label className="flex min-h-11 items-center justify-between gap-3 text-sm text-gray-800">
            <CalcLabel marked={marked('vaterGewaehlt')}>
              Geburt: gewählter Vater gilt als belegt
              <span className="block text-xs font-normal text-gray-600">Aus: «Vater unklar» erscheint auch dann, wenn keine passende Belegung erfasst ist</span>
            </CalcLabel>
            {editing ? (
              <input type="checkbox" checked={value.vaterGewaehlt === 1} onChange={(e) => set({ ...value, vaterGewaehlt: e.target.checked ? 1 : 0 })} className="h-6 w-6 shrink-0" />
            ) : (
              <span className="min-w-12 rounded-lg bg-gray-100 px-3 py-2 text-right font-semibold text-gray-900">{value.vaterGewaehlt === 1 ? 'Ja' : 'Nein'}</span>
            )}
          </label>
        </div>
      )}
    </CalcPanel>
  )
}

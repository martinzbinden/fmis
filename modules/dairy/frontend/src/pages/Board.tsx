import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStallMode } from '@fmis/core/stallMode'
import { animalKey, animalText } from '@fmis/core/earTag'
import { Link, useNavigationType, useSearchParams } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import { animalProvider, refreshHerdData, type AnimalRef } from '@fmis/core/animals'
import { useHasPermission } from '@fmis/core/AuthContext'
import { useDb } from '@fmis/core/DbContext'
import type { FilterResult } from '@fmis/core/filters/filterModel'
import QueryPresets from '@fmis/core/query/QueryPresets'
import { usePresets } from '@fmis/core/query/presets'
import { matchesQuery as engineMatches, parseQuery as engineParse } from '@fmis/core/query/engine'
import FooterBar from '@fmis/core/FooterBar'
import Modal from '@fmis/core/Modal'
import { errorText, notifyError, notifySuccess } from '@fmis/core/toast'
import { undoAction, useOnUndo } from '@fmis/core/undo'
import { dissolveGroup, loadHerdData, memberAt, moveAnimals, removeMembers, saveGroup, type HerdData } from '@fmis/tiere/lib/herds'
import { compositionAt } from '@fmis/tiere/lib/herdModel'
import GroupEditModal from '../components/GroupEditModal'
import ExportSplitButton from '../components/ExportSplitButton'
import { buildBoardPdf, buildExportTable, exportFileName, tableCsv, tvdCsv, tvdList, type ExportKind } from '../lib/boardExport'
import { CSV_TYPE, downloadFile, PDF_TYPE } from '../lib/download'
import { dropDeviceRecorderRules, RECORDER_LEGEND, recorderInfo, recorderList, type RecorderCard } from '../lib/milkRecorderList'
import { DEFAULT_MILK_RULES, groupMilkRules, milkRulesText, type MilkRules } from '@fmis/tiere/lib/milkRules'
import WeanOffer, { useWeanOffer } from '@fmis/tiere/components/WeanOffer'
import MilkRecorderBox, { type SucklingLamb } from '../components/MilkRecorderBox'
import { useQuery } from '../hooks/useQuery'
import BoardCardView, { type CardLambValue } from '../components/BoardCardView'
import BoardAnimalOverlay from '../components/BoardAnimalOverlay'
import CardDetails from '../components/CardDetails'
import { useCardSummary, type CardSummarySource } from '../hooks/useCardSummary'
import { useInfoOverlay } from '../hooks/useInfoOverlay'
import { useSelectionSettings } from '../hooks/useSelectionSettings'
import { columnNeighbors } from '../lib/boardNeighbors'
import { offspringBySire } from '../lib/cardSummary'
import { rankLambs } from '../lib/lambSelection'
import { DragGhost, useBoardDrag } from '../components/boardDrag'
import { FALLBACK_MEAT_PRICES, MEAT_SPEC, meatLimits as buildMeatLimits, meatValue, sumMeat, MEAT_BANDS, MEAT_BAND_BAR, MEAT_BAND_LABEL, MEAT_BAR_MAX, type MeatLimit, type MeatSettings, type MeatValue } from '../lib/meatValue'
import { asMeatValue, CATTLE_VALUE_SPEC, cattleBasis, cattleBoundary, cattleValue, type CattleSettings } from '../lib/carcassValue'
import { loadCattleData, useCattlePrices } from '../lib/carcassData'
import { useProviandePrices } from '../lib/proviandePrices'
import CardFieldsMenu from '../components/CardFieldsMenu'
import BoardViewsMenu from '../components/BoardViewsMenu'
import StickyHScroll from '../components/StickyHScroll'
import ColumnJump from '../components/ColumnJump'
import { loadTransportAnimals } from '../lib/transportData'
import { transportSummary, type TransportAnimal } from '../lib/transportSpace'
import { ViewTabs } from '../components/ViewSwitch'
import QueryInput, { QueryChips } from '@fmis/core/query/QueryInput'
import SortMenu from '@fmis/core/query/SortMenu'
import { QUERY_SORT_KEY, useListQuery } from '@fmis/core/query/useListQuery'
import { isAnimalPath, readBoardSession, sessionToRestore, writeBoardSession } from '../lib/boardSession'
import { boardExamples, boardPresets, boardQueryFields, boardTexts, type QueryContext } from '../lib/boardQuery'
import { buildLanes, loadList, moveKey, orderColumns, saveList } from '../lib/columnLayout'
import { useColumnReorder } from '../hooks/useColumnReorder'
import CardLegend from '../components/CardLegend'
import { loadCardFields, saveCardFields, type CardFieldKey } from '../lib/cardFields'
import { answerModeHint, CARD_PROFILES, cardProfile, loadCardMode, loadProfileOverrides, needsModeHint, PROFILE_DEFAULTS, profileFields, saveProfileOverrides, setProfileFields, type CardMode, type CardProfile, type ProfileOverrides } from '../lib/cardProfiles'
import { dueInfo, milkCurvePoints, type MilkCurvePoint } from '../lib/cardInfo'
import { loadWeights } from '../lib/weights'
import { GAIN_LIMITS_SPEC, type GainLimits } from '../lib/lambGainLimits'
import { columnKey, buildCards, buildColumns, cardsInColumn, boardSorts, sortCards, type BoardCard, type BoardColumn, type SortKey } from '../lib/board'
import { clearTargets, draftSize, effectiveGroup, groupByTarget, lambsAlong, pruneDraft, setTargets, summarizeDraft, type DraftMoves, type LambsAlong } from '../lib/boardDraft'
import { SIRE_TRAIT } from '../lib/breedingTraits'
import { CULLING_SPEC } from '../lib/cullingSettings'
import { fmtDate, localTodayIso } from '../lib/format'
import { loadHerdContext } from '../lib/herdContext'
import { loadLambSelection } from '../lib/lambSelectionData'
import { loadChoicesByKey } from '../lib/breedingChoice'
import { loadCullingMarks } from '../lib/cullingMarks'
import ChoiceDialog from '../components/ChoiceDialog'
import { ChTaxDialog, WeightDialog } from '../components/CarcassSection'
import { LAMB_VALUE_SPEC, lambValue as computeLambValue, lambValueTip } from '../lib/lambValue'
import { bucketByDam, companionsByDam, loadLambs, nursingByDam, sucklingLambsByDam, type DamLambs, type Lamb } from '../lib/lambs'
import { planCompanions } from '@fmis/tiere/lib/companions'
import { estimateAll, loadParentLinks } from '../lib/breedingEstimate'
import { LAMB_MILK_SPEC, milkByDam, type LambMilkSettings } from '../lib/lambMilk'
import { speciesOf, speciesTerms } from '../lib/species'
import { loadMilkFeedData, withSuckling, milkFeed, milkFeedInputFor, milkFeedWindow, type MilkFeed, type MilkFeedSettings, type MilkFeedWindow, type MilkSample } from '../lib/milkFeed'
import { useMilkFeed } from '../hooks/useMilkFeed'
import { loadColumnTotals, periodLabel, saveColumnTotals, type ColumnTotalsSettings } from '../lib/columnTotals'
import ColumnTotalsMenu from '../components/ColumnTotalsMenu'
import SearchPick from '@fmis/core/SearchPick'
import { STALL_RULES_SPEC } from '../lib/stallRules'
import { useHerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { useCalcSet } from '../hooks/useCalcSet'
import CalcPanel, { CalcDateRow, CalcNumberRow } from '../components/CalcPanel'
import { MilkFeedSettingsPanel } from '../components/MilkFeedChip'
import { cardVerdict, moneyBalance, type VerdictResult } from '../lib/cardVerdict'
import { addToWatchlist, createWatchlist, deleteWatchlist, loadWatchlists, removeEntry, saveWatchlist } from '../lib/watchlists'

async function loadBoard(pg: PGlite, species: 'cattle' | 'sheep', today: string) {
  const trait = SIRE_TRAIT[species].trait
  const [context, lists, lambs, links, choices, weights, marks] = await Promise.all([loadHerdContext(pg, species, today), loadWatchlists(pg), loadLambs(pg, today), loadParentLinks(pg, trait), loadChoicesByKey(pg), species === 'cattle' ? loadWeights(pg, today) : Promise.resolve(undefined), loadCullingMarks(pg)])
  return { weights, marks, context, nursing: nursingByDam(lambs), bucket: bucketByDam(lambs), lambsByDam: sucklingLambsByDam(lambs), lambs, breedingEstimates: estimateAll(context, links, trait), choices, ...lists }
}

const hiddenKey = (moduleKey: string) => `${moduleKey}_board_hidden_columns`
function readHidden(moduleKey: string): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(hiddenKey(moduleKey)) ?? '[]') as unknown
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Dashboard am PC und Tablet: jede Tiergruppe und Merkliste eine Spalte, jedes Tier eine Karte.
 * Filter färben oder blenden aus; Karten lassen sich in eine andere Gruppe ziehen (als Entwurf, der
 * gesamthaft bestätigt wird) oder auf eine Merkliste (kommt sofort drauf, bleibt in der Gruppe). */
export default function Board({ moduleKey }: { moduleKey: string }) {
  // Laden einer gespeicherten Ansicht (components/BoardViewsMenu): Seite mit den neuen Einstellungen neu aufbauen
  const [generation, setGeneration] = useState(0)
  return <BoardPage key={generation} moduleKey={moduleKey} reload={() => setGeneration((g) => g + 1)} />
}

/** Obergrenze (Bilder, rund 2 s) für das Warten auf die Karten beim Zurücksetzen der Scroll-Position */
const RESTORE_FRAMES = 120

function BoardPage({ moduleKey, reload }: { moduleKey: string; reload: () => void }) {
  const db = useDb()
  const species = speciesOf(moduleKey)
  const herdSpecies = species === 'sheep' ? 'schafe' : 'rinder'
  const terms = speciesTerms(moduleKey)
  const today = localTodayIso()
  const canMove = useHasPermission('tiere:herden:write') && !!animalProvider(moduleKey)
  // Rechenwerte auf allen Geräten gleich (Modul tiere, lib/calcSettings.ts): je Karte die Werte ihrer Gruppe, ohne Gruppe
  // der Grundwert der Tierart (hooks/useCalcSet.ts). Die Gruppe kommt von den Spalten (groupOf, mit Entwurf); Karteninhalte,
  // die beim Aufbau der Karten entstehen (Ausmerzgründe, Milch der Lämmer), rechnen mit der heutigen Gruppe.
  const calc = useHerdCalc()
  const cullingSet = useCalcSet(CULLING_SPEC, moduleKey, species, calc)
  const lambMilkSet = useCalcSet(LAMB_MILK_SPEC, moduleKey, species, calc)
  const meatSet = useCalcSet(MEAT_SPEC, moduleKey, species, calc)
  const cattleSet = useCalcSet(CATTLE_VALUE_SPEC, moduleKey, species, calc)
  const lambValueSet = useCalcSet(LAMB_VALUE_SPEC, moduleKey, species, calc)
  const gainSet = useCalcSet(GAIN_LIMITS_SPEC, moduleKey, species, calc)
  const stallSet = useCalcSet(STALL_RULES_SPEC, moduleKey, species, calc)

  // Stallmodus: eine Spalte je Bildschirmbreite, grössere Karten (components/BoardCardView.tsx)
  const stall = useStallMode()
  // Sprung aus dem Einzeltier (?gruppe=herde:<id>&tier=<id>): die Gruppe steht im Blick, das Tier ist hervorgehoben
  const [params] = useSearchParams()
  // Zustand wie beim Verlassen (lib/boardSession.ts): einmal beim Öffnen gelesen; ein Sprung aus der Adresse hat Vorrang
  const navigationType = useNavigationType()
  const [restore] = useState(() =>
    sessionToRestore(readBoardSession(moduleKey), { addressJump: params.has('gruppe') || params.has('tier'), navigationPop: navigationType === 'POP' }),
  )
  const { data } = useQuery((pg) => loadBoard(pg, species, today), [species, today])
  const [herd, setHerd] = useState<HerdData | null>(null)
  const [refs, setRefs] = useState<AnimalRef[] | null>(null)
  useEffect(() => {
    let live = true
    const load = () => loadHerdData().then((d) => live && setHerd(d))
    void load()
      .then(() => refreshHerdData())
      .then((fresh) => fresh && live && load())
    void (animalProvider(moduleKey)?.listAnimals() ?? Promise.resolve([])).then((r) => live && setRefs(r))
    return () => {
      live = false
    }
  }, [moduleKey, data])

  // «Rückgängig» schreibt in die Ablage des Moduls Tiere: Gruppen neu lesen
  useOnUndo(() => void loadHerdData().then(setHerd))
  // Regeln für den Milchwäger lagen bis 12.2026 je Gerät; jetzt je Tiergruppe (lib/milkRecorderList.ts)
  useEffect(() => dropDeviceRecorderRules(moduleKey), [moduleKey])
  const canEditHerds = useHasPermission('tiere:herden:write')

  const groups = useMemo(
    () => (herd?.groups ?? []).filter((g) => g.active && g.species === herdSpecies).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de')),
    [herd, herdSpecies],
  )
  const groupName = useCallback((id: string | null) => (id == null ? 'Ohne Gruppe' : (groups.find((g) => g.id === id)?.name ?? '?')), [groups])

  // heutige Gruppe je Tier (nur Gruppen dieser Tierart, die es noch gibt)
  const current = useMemo(() => {
    const m = new Map<string, string | null>()
    if (!herd || !refs) return m
    const ok = new Set(groups.map((g) => g.id))
    for (const a of refs) {
      const mem = memberAt(herd, a.id, today)
      m.set(a.id, mem && ok.has(mem.group_id) ? mem.group_id : null)
    }
    return m
  }, [herd, refs, groups, today])

  const lists = useMemo(() => (data?.lists ?? []).filter((l) => !l.archived_at), [data])
  // Milch der Lämmer: Werte der heutigen Gruppe der Mutter
  const lambMilkOfDam = useCallback((damId: string): LambMilkSettings => lambMilkSet.forGroup(current.get(damId) ?? null), [lambMilkSet, current])
  const lambMilkByDam = useMemo(() => (data ? milkByDam(data.lambs, lambMilkOfDam) : undefined), [data, lambMilkOfDam])

  const cards = useMemo(
    () =>
      data && refs
        ? buildCards({
            species,
            today,
            thresholds: (id) => cullingSet.forGroup(current.get(id) ?? null),
            context: data.context,
            refs,
            groupOf: new Map([...current].filter((e): e is [string, string] => e[1] != null)),
            entries: data.entries,
            nursing: data.nursing,
            bucket: data.bucket,
            lambMilk: lambMilkByDam,
            breedingEstimates: data.breedingEstimates,
            breedingTrait: SIRE_TRAIT[species].trait,
            choices: data.choices,
            marks: data.marks,
            weights: data.weights,
          })
        : [],
    [data, refs, species, today, cullingSet, current, lambMilkByDam],
  )
  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards])

  // Entwurf Gruppenwechsel
  const [draft, setDraft] = useState<DraftMoves>({})
  useEffect(() => {
    if (current.size === 0) return
    setDraft((d) => {
      const p = pruneDraft(d, current, (id) => groups.some((g) => g.id === id))
      return draftSize(p) === draftSize(d) ? d : p
    })
  }, [current, groups])
  const groupOf = useCallback((id: string) => effectiveGroup(draft, id, current), [draft, current])
  const [confirming, setConfirming] = useState(false)

  // Spalten, Auswahl, Aufklappen
  const [columnOrder, setColumnOrder] = useState<string[]>(() => loadList(moduleKey, 'column_order'))
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(loadList(moduleKey, 'collapsed_columns')))
  const baseColumns = useMemo(() => buildColumns(groups, lists), [groups, lists])
  const columns = useMemo(() => orderColumns(baseColumns, columnOrder), [baseColumns, columnOrder])
  function toggleCollapsed(key: string, on?: boolean) {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (on ?? !next.has(key)) next.add(key)
      else next.delete(key)
      saveList(moduleKey, 'collapsed_columns', [...next])
      return next
    })
  }
  function setAllCollapsed(on: boolean) {
    const next = on ? new Set(columns.map((c) => c.key)) : new Set<string>()
    setCollapsed(next)
    saveList(moduleKey, 'collapsed_columns', [...next])
  }
  function moveColumn(from: string, to: string, after: boolean) {
    const next = moveKey(columnOrder, baseColumns.map((c) => c.key), from, to, after)
    setColumnOrder(next)
    saveList(moduleKey, 'column_order', next)
  }

  // Fleischwert (nur Schafe): geschätzter Schlachterlös je Tier und Summe je Spalte, mit Proviande-Preisen
  const [showLegend, setShowLegend] = useState(false)
  // Handy: Werkzeuge (Sortieren, Spalten, Einstellungen) aufgeklappt
  const [toolsOpen, setToolsOpen] = useState(restore.toolsOpen)
  const [editGroup, setEditGroup] = useState<string | null>(null)
  const [editList, setEditList] = useState<string | null>(null)
  // ⋮ ohne Umbenennen/Löschen («Ohne Gruppe», ohne Berechtigung): nur Export; Schlüssel der Spalte
  const [exportOnly, setExportOnly] = useState<string | null>(null)
  // Spalte, für die im Export-Dialog die Liste des Milchwägers offen ist
  const [recorderFor, setRecorderFor] = useState<string | null>(null)
  useEffect(() => {
    if (!editGroup && !editList && !exportOnly) setRecorderFor(null)
  }, [editGroup, editList, exportOnly])
  const [cardFields, setCardFields] = useState<CardFieldKey[]>(() => loadCardFields(moduleKey))
  // Kartenmodus (lib/cardProfiles.ts): Kurzfassung der Tier-Info oder Felder je Tier; Abweichungen je Profil, einmaliger Vorschlag
  const [cardMode, setCardModeState] = useState<CardMode>(() => loadCardMode(moduleKey))
  const [profileOv, setProfileOv] = useState<ProfileOverrides>(() => loadProfileOverrides(moduleKey))
  const [modeHint, setModeHint] = useState(() => needsModeHint(moduleKey))
  // Wahl im Menü oder im Vorschlag: Modus merken, der Vorschlag ist damit erledigt
  function setCardMode(m: CardMode) {
    setCardModeState(m)
    answerModeHint(moduleKey, m)
    setModeHint(false)
  }
  const short = cardMode === 'kurz'
  function changeProfileOv(next: ProfileOverrides) {
    setProfileOv(next)
    saveProfileOverrides(moduleKey, next)
  }
  // Fleischwert (Schafe): Grundwert für die Überschrift und die Grenzen im Balken, je Karte die Werte ihrer Gruppe
  const meatSettings = meatSet.base
  const meatOf = useCallback((id: string): MeatSettings => meatSet.forGroup(groupOf(id)), [meatSet, groupOf])
  const proviande = useProviandePrices(species)
  const meatPrices = useMemo(() => ({ lamb: proviande?.young ?? FALLBACK_MEAT_PRICES.lamb, sheep: proviande?.adult ?? FALLBACK_MEAT_PRICES.sheep, week: proviande?.week ?? null }), [proviande])
  const meatDate = meatSettings.slaughterDate || today
  // Milch gegen Futter bis zur nächsten Geburt: Kartenfeld und Formelsuche («Bilanz < 0», «Tagesmilch < 0.8»)
  // Werte je Karte: die der Gruppe, in der die Karte steht (mit Entwurf, wie die Spalten und die Wägeregeln), ohne Gruppe
  // der Grundwert der Tierart; auf allen Geräten gleich (hooks/useMilkFeed.ts)
  const milkFeedSrc = useMilkFeed(moduleKey, species, calc)
  const milkFeedOf = useCallback((id: string | null | undefined): MilkFeedSettings => milkFeedSrc.forGroup(id ? groupOf(id) : null), [milkFeedSrc, groupOf])
  const milkRaw = useQuery((pg) => loadMilkFeedData(pg, today), [today]).data
  // saugende Lämmer je Mutter mit den Werten «Milch der Lämmer» der heutigen Gruppe der Mutter
  const milkData = useMemo(() => (milkRaw ? withSuckling(milkRaw, lambMilkOfDam) : undefined), [milkRaw, lambMilkOfDam])
  // Profil je Tier (trocken auch aus dem Trockenstellen) und seine Felder; «Eigene Auswahl»: dieselben für alle
  const profileById = useMemo(() => new Map(cards.map((c) => [c.id, cardProfile({ ...c, dry: c.dry || !!milkData?.dry.has(c.id) }, species)])), [cards, milkData, species])
  const fieldsByProfile = useMemo(() => Object.fromEntries(CARD_PROFILES.map((p) => [p, profileFields(p, species, profileOv)])) as Record<CardProfile, CardFieldKey[]>, [species, profileOv])
  /** Felder, die auf irgendeiner Karte stehen können: dafür Daten laden und Einstellungen zeigen. Kurzfassung: die der
   * Profile, damit Export und Einstellungen beim Wechsel des Modus nichts verlieren */
  const activeFields = useMemo<CardFieldKey[]>(
    () => (cardMode === 'eigene' ? cardFields : [...new Set([...new Set(profileById.values())].flatMap((p) => fieldsByProfile[p]))]),
    [cardMode, cardFields, profileById, fieldsByProfile],
  )
  const profileCounts = useMemo(() => {
    const n = Object.fromEntries(CARD_PROFILES.map((p) => [p, 0])) as Record<CardProfile, number>
    for (const p of profileById.values()) n[p]++
    return n
  }, [profileById])
  const milkFeedOn = activeFields.includes('milkFeed')
  // Absetzen ab Alter (Stall-Regeln) nach der Gruppe der Karte (Mutter)
  const weanDayOf = useCallback((id: string) => stallSet.forGroup(groupOf(id)).absetzenDay, [stallSet, groupOf])
  const milkFeedById = useMemo(() => {
    const m = new Map<string, MilkFeed>()
    if (!milkData) return m
    for (const c of cards)
      m.set(
        c.id,
        milkFeed(milkFeedInputFor(milkData, { id: c.id, lastBirth: c.lastBirth, expectedBirth: c.expectedBirth, pregnancy: c.pregnancy, dry: c.dry }, species, today, weanDayOf(c.id)), milkFeedOf(c.id)),
      )
    return m
  }, [milkData, cards, species, today, milkFeedOf, weanDayOf])
  // Summen je Spalte (Σ Summen): Milch und Futter jedes Tiers für den gewählten Zeitraum
  const [totals, setTotals] = useState<ColumnTotalsSettings>(() => loadColumnTotals(moduleKey))
  // Rindvieh: Schlachtwert nach Gewicht und CH-TAX (lib/carcassValue.ts), nur geladen, wenn Karte oder Summe ihn zeigt
  const cattleSettings = cattleSet.base
  const cattleOf = useCallback((id: string): CattleSettings => cattleSet.forGroup(groupOf(id)), [cattleSet, groupOf])
  const cattlePrices = useCattlePrices()
  const cattleOn = species === 'cattle' && (activeFields.includes('meat') || totals.meat)
  const cattleData = useQuery((pg) => (cattleOn ? loadCattleData(pg, cattlePrices.prices) : Promise.resolve(null)), [cattleOn, cattlePrices.prices]).data
  const cattleDate = cattleSettings.slaughterDate || today
  // Platz beim Transport je Spalte (Σ Summen → Transport): Gewicht je Tier nur laden, wenn gewählt
  const transportAll = useQuery((pg) => (totals.transport ? loadTransportAnimals(pg, species, today, cattlePrices.prices) : Promise.resolve(null)), [totals.transport, species, today, cattlePrices.prices]).data
  // Fleischwert aller Karten: für die Karten, die Spaltensummen und die Formel «Fleischwert > 150»
  const meatAll = useMemo(() => {
    const m = new Map<string, MeatValue | null>()
    if (species === 'sheep')
      for (const c of cards) {
        const s = meatOf(c.id)
        m.set(c.id, meatValue(c.birthDate, s.slaughterDate || today, s, meatPrices, c.lastBirth))
      }
    else if (cattleData)
      for (const c of cards) {
        const s = cattleOf(c.id)
        const input = cattleData.inputs.get(c.id)
        const v = input ? cattleValue(input, s.slaughterDate || today, cattlePrices.prices, s, cattleData.calibration) : null
        m.set(c.id, v ? asMeatValue(v, input ? cattleBoundary(input, today, cattlePrices.prices, s, cattleData.calibration) : null, cattleBasis(v, cattlePrices.week, s)) : null)
      }
    return m
  }, [cards, species, meatOf, meatPrices, cattleData, cattleOf, cattlePrices.prices, cattlePrices.week, today])
  const windowById = useMemo(() => {
    const m = new Map<string, MilkFeedWindow>()
    if (!milkData || (!totals.milk && !totals.feed)) return m
    for (const c of cards)
      m.set(
        c.id,
        milkFeedWindow(milkFeedInputFor(milkData, { id: c.id, lastBirth: c.lastBirth, expectedBirth: c.expectedBirth, pregnancy: c.pregnancy, dry: c.dry }, species, today, weanDayOf(c.id)), milkFeedOf(c.id), totals.days, c.ageMonths != null && c.ageMonths < 6),
      )
    return m
  }, [milkData, cards, species, today, weanDayOf, milkFeedOf, totals])
  const meatById = useMemo(() => (activeFields.includes('meat') ? meatAll : new Map<string, MeatValue | null>()), [meatAll, activeFields])
  // Fleischwert in Gebrauch (Karte oder Spaltensumme): dann stehen seine Einstellungen unter «⚙️ Einstellungen»
  const meatUsed = activeFields.includes('meat') || totals.meat

  // Suchfeld: Freitext und Formeln wie «ZZ > 200» (lib/boardQuery.ts), Sortierung nach dem Filter vorschlagen (core/query)
  const queryCtx = useMemo<QueryContext>(
    () => ({
      today,
      groupName: (c) => groups.find((g) => g.id === c.groupId)?.name ?? null,
      listNames: (c) => c.listIds.map((id) => lists.find((l) => l.id === id)?.name ?? ''),
      meat: (c) => meatAll.get(c.id)?.net ?? null,
      milkFeed: (c) => milkFeedById.get(c.id) ?? null,
      // «zu besamen»: Stall-Regeln der Gruppe des Tiers (mit Entwurf), ohne Gruppe der Grundwert
      serviceRules: (c) => stallSet.forGroup(groupOf(c.id)),
    }),
    [groups, lists, meatAll, milkFeedById, today, stallSet, groupOf],
  )
  const queryFields = boardQueryFields(species === 'sheep')
  const sorts = boardSorts(species === 'sheep')
  const q = useListQuery({ storage: `${moduleKey}_board`, fields: queryFields, ctx: queryCtx, texts: boardTexts, defaultSort: 'nr', validSorts: sorts.map((x) => x.key), initial: { text: restore.text, overridden: restore.sortOverridden } })
  const sort = q.sortKey
  // Sortierter Wert steht auf der Karte, auch wenn das Feld nicht gewählt ist (in beiden Modi)
  const autoField = useMemo<CardFieldKey | null>(() => {
    const byFilter = sort === QUERY_SORT_KEY && q.auto && ['tagebel', 'belegungen'].includes(q.auto.field.key)
    if (sort === 'weight' || sort === 'gain' || (sort === QUERY_SORT_KEY && q.auto && ['gewicht', 'zunahme'].includes(q.auto.field.key))) return 'weight'
    return sort === 'lambValue' ? 'lambValue' : sort === 'service' || byFilter ? 'service' : null
  }, [sort, q.auto])
  const shownFields = useMemo(() => {
    const add = (f: CardFieldKey[]) => (autoField && !f.includes(autoField) ? [...f, autoField] : f)
    return { eigene: add(cardFields), profile: Object.fromEntries(CARD_PROFILES.map((p) => [p, add(fieldsByProfile[p])])) as Record<CardProfile, CardFieldKey[]> }
  }, [autoField, cardFields, fieldsByProfile])
  /** Felder auf der Karte eines Tiers (Kurzfassung: nur für den Export) */
  const shownFor = useCallback((c: BoardCard) => (cardMode === 'eigene' ? shownFields.eigene : shownFields.profile[profileById.get(c.id) ?? 'galt']), [cardMode, shownFields, profileById])
  // Zucht-Mehrwert der Jungtiere aus der Abstammung (lib/lambValue.ts): Daten der Lämmerauswahl, nur wenn das Feld gewählt oder danach sortiert ist
  const lambValueOn = activeFields.includes('lambValue') || sort === 'lambValue'
  const lambData = useQuery((pg) => (lambValueOn ? loadLambSelection(pg, species, today) : Promise.resolve(null)), [lambValueOn, species, today]).data
  const lambValueById = useMemo(() => {
    const m = new Map<string, CardLambValue>()
    if (!lambData?.herdLactationKg) return m
    // Zucht-Mehrwert: nur Grundwert der Tierart (Zuchtziel)
    const s = lambValueSet.base
    for (const c of lambData.candidates) {
      if (!c.animal_id) continue
      const p = c.dam_key ? lambData.dams.get(c.dam_key)?.performance : undefined
      // Milchpreis: Grundwert der Tierart wie in der Zuchtauswahl (die Gruppe des Jungtiers ist nicht die, in der es später gemolken wird)
      const milkPrice = milkFeedSrc.base.milkPrice
      const v = computeLambValue({ damRel: p?.performance_rel ?? null, damLactations: p?.n_lactations ?? 0, sireValue: c.sire_key ? (lambData.sireValues.get(c.sire_key) ?? null) : null }, s, lambData.herdLactationKg, milkPrice)
      if (v) m.set(c.animal_id, { francs: v.francs, pct: v.pct, tip: lambValueTip(v, s, lambData.herdLactationKg, milkPrice) })
    }
    return m
  }, [lambData, lambValueSet.base, milkFeedSrc.base.milkPrice])
  // Kurzfassung: Index der Jungtiere aus der Abstammung (dieselben Daten wie der Zucht-Mehrwert, dieselbe Rechnung wie die
  // Tier-Info; Inzucht zählt nicht zum Index) und Junge je Vater
  const selection = useSelectionSettings(moduleKey, species)
  const pedigreeIndexById = useMemo(() => {
    const m = new Map<string, number>()
    if (!short || !lambData || !selection.ready) return m
    for (const l of rankLambs({ candidates: lambData.candidates, dams: lambData.dams, sireValues: lambData.sireValues, inbreeding: () => 0, decisions: new Map(), settings: selection.settings, today }))
      if (l.animal_id && l.index != null) m.set(l.animal_id, l.index)
    return m
  }, [short, lambData, selection.ready, selection.settings, today])
  const offspringByKey = useMemo(() => (short && data ? offspringBySire(data.context.values()) : new Map<string, number>()), [short, data])
  const builtinPresets = useMemo(() => boardPresets(species === 'sheep'), [species])
  const presetState = usePresets(`${moduleKey}_board`, builtinPresets)
  // Formeln der Vorschläge einmal zerlegen: Treffer je Vorschlag (Zähler) und Einfärben
  const presetMatchers = useMemo(() => presetState.presets.map((p) => ({ p, parsed: engineParse(queryFields, p.formula) })), [presetState.presets, queryFields])
  const counts = useMemo(() => Object.fromEntries(presetMatchers.map(({ p, parsed }) => [p.id, cards.filter((c) => engineMatches(c, parsed, queryCtx, boardTexts)).length])), [presetMatchers, cards, queryCtx])
  const results = useMemo(() => {
    const m = new Map<string, FilterResult>()
    for (const c of cards) {
      const hit = presetMatchers.filter(({ p, parsed }) => presetState.colored.has(p.id) && engineMatches(c, parsed, queryCtx, boardTexts))
      m.set(c.id, { visible: true, colors: hit.map(({ p }) => p.color), names: hit.map(({ p }) => p.name) } as FilterResult)
    }
    return m
  }, [cards, presetMatchers, presetState.colored, queryCtx])
  const shown = useMemo(() => cards.filter((c) => q.match(c)), [cards, q])
  // feste Skala (bis MEAT_BAR_MAX Fr.) mit den Grenzen schwere Aue und schweres Lamm T3/H3/C3
  const meatLimitList = useMemo(() => buildMeatLimits(meatSettings, { ...meatPrices, lambH: proviande?.youngH ?? null, lambC: proviande?.youngC ?? null }), [meatSettings, meatPrices, proviande])
  // Einstellungen der Kartenwerte: ein Knopf blendet alle ein oder aus (gemerkt je Gerät), standardmässig aus
  const lambMilkSettingsUsed = species === 'sheep' && (activeFields.includes('lambMilk') || activeFields.includes('dailyMilk') || activeFields.includes('milkFeed'))
  const anySettings = meatUsed || activeFields.includes('milkFeed') || lambMilkSettingsUsed
  const settingsKey = `${moduleKey}_board_settings_open`
  const [showSettings, setShowSettings] = useState(() => {
    try {
      return localStorage.getItem(settingsKey) === '1'
    } catch {
      return false
    }
  })
  function toggleSettings() {
    setShowSettings((v) => {
      try {
        localStorage.setItem(settingsKey, v ? '0' : '1')
      } catch {
        // nur bis zum Neuladen
      }
      return !v
    })
  }

  const [hidden, setHidden] = useState<Set<string>>(() => readHidden(moduleKey))
  const [showColumns, setShowColumns] = useState(false)
  const jumpGroup = params.get('gruppe')?.replace(/^herde:/, '') ?? null
  const jumpTier = params.get('tier')
  const jumpKey = jumpGroup ? columnKey('group', jumpGroup) : null
  // Nur Gruppen, nur Merklisten oder beides (je Gerät gemerkt)
  const [kinds, setKindsState] = useState<'beides' | 'gruppen' | 'merklisten'>(() => {
    try {
      const v = localStorage.getItem(`${moduleKey}_board_kinds`)
      return v === 'gruppen' || v === 'merklisten' ? v : 'beides'
    } catch {
      return 'beides'
    }
  })
  function setKinds(k: 'beides' | 'gruppen' | 'merklisten') {
    setKindsState(k)
    try {
      localStorage.setItem(`${moduleKey}_board_kinds`, k)
    } catch {
      // nur bis zum Neuladen
    }
  }
  const kindShown = (kind: string) => kinds === 'beides' || (kinds === 'gruppen' ? kind === 'group' : kind === 'list')
  const visibleColumns = columns.filter((c) => (kindShown(c.kind) && !hidden.has(c.key)) || c.key === jumpKey)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(restore.selected))
  // Kartenfeld «Zuchtauswahl» angetippt
  const [choiceFor, setChoiceFor] = useState<BoardCard | null>(null)
  // Rindvieh, aufgeklappte Karte mit Fleischwert: klassieren (CH-TAX) oder Gewicht erfassen, gleiche Dialoge wie die Tierseite
  const [carcassFor, setCarcassFor] = useState<{ id: string; kind: 'chtax' | 'gewicht' } | null>(null)
  const carcassCurrent = useMemo(() => {
    const tax = carcassFor ? [...(cattleData?.inputs.get(carcassFor.id)?.chtax ?? [])].sort((a, b) => b.date.localeCompare(a.date))[0] : undefined
    return tax ? { f: tax.fleshiness, fat: tax.fat } : null
  }, [carcassFor, cattleData])
  const [open, setOpen] = useState<Set<string>>(() => new Set(restore.open))
  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }

  function setHiddenCols(next: Set<string>) {
    setHidden(next)
    try {
      localStorage.setItem(hiddenKey(moduleKey), JSON.stringify([...next]))
    } catch {
      // nur bis zum Neuladen
    }
  }
  // Aktionen
  function moveToDraft(ids: string[], target: string | null) {
    if (!canMove) {
      notifyError('Für Gruppenwechsel fehlt die Berechtigung (Tiergruppen).')
      return
    }
    setDraft((d) => setTargets(d, ids, target, current))
  }

  async function addToList(listId: string, ids: string[]) {
    const list = lists.find((l) => l.id === listId)
    if (!list) return
    try {
      const added = await undoAction(`Merkliste «${list.name}»`, () => addToWatchlist(db, listId, ids, null))
      notifySuccess(added === 0 ? `Schon auf «${list.name}»` : `${added} ${added === 1 ? 'Tier' : 'Tiere'} auf «${list.name}»`)
    } catch (e) {
      notifyError(errorText(e))
    }
  }

  async function removeFromList(listId: string, animalId: string) {
    const list = lists.find((l) => l.id === listId)
    const entry = data?.entries.find((e) => e.list_id === listId && e.animal_id === animalId && !e.done_at)
    if (!list || !entry) return
    try {
      await undoAction(`Von Merkliste «${list.name}» genommen`, () => removeEntry(db, entry.id))
    } catch (e) {
      notifyError(errorText(e))
    }
  }

  const scroller = useRef<HTMLDivElement | null>(null)
  const colDrag = useColumnReorder({ onMove: moveColumn, scroller })
  const { drag, hover, pointerDown, ghost } = useBoardDrag({
    enabled: true,
    scroller,
    idsFor: (id) => (selected.has(id) ? [...selected] : [id]),
    labelFor: (ids) => {
      const c = ids.length === 1 ? cardById.get(ids[0]) : undefined
      return ids.length === 1 ? (c ? animalText({ lauf_nr: c.laufNr, ear_tag: c.earTag }) : 'Tier') : `${ids.length} Tiere`
    },
    onDrop: (ids, key) => {
      const col = columns.find((c) => c.key === key)
      if (!col) return
      if (col.kind === 'group') moveToDraft(ids, col.id)
      else void addToList(col.id!, ids)
      if (ids.length > 1) setSelected(new Set())
    },
  })

  // Ampel-Kante und Geldbilanz je Karte (lib/cardVerdict.ts): Punkte wie im Vorschlag «Schlachten»
  const verdictById = useMemo(() => {
    const m = new Map<string, { verdict: VerdictResult; money: ReturnType<typeof moneyBalance> }>()
    for (const c of cards) {
      const balance = milkFeedById.get(c.id)?.balance ?? null
      m.set(c.id, {
        verdict: cardVerdict({ reasons: c.reasons, pregnancy: c.pregnancy, balance, frPerPoint: milkFeedOf(c.id).frPerPoint, ageMonths: c.ageMonths, parity: c.parity, today }),
        money: moneyBalance(species === 'sheep' ? (meatAll.get(c.id)?.net ?? null) : null, balance),
      })
    }
    return m
  }, [cards, milkFeedById, milkFeedOf, today, meatAll, species])
  // Suche aktiv: nur Spalten mit Treffern (die angesprungene Spalte bleibt)
  const searching = q.text.trim() !== ''
  const shownColumns = useMemo(
    () => (searching ? visibleColumns.filter((c) => c.key === jumpKey || cardsInColumn(c, shown, groupOf).length > 0) : visibleColumns),
    [searching, visibleColumns, jumpKey, shown, groupOf],
  )
  const emptyHidden = visibleColumns.length - shownColumns.length
  const columnCards = useCallback((col: BoardColumn) => (q.queryCompare && sort === QUERY_SORT_KEY ? [...cardsInColumn(col, shown, groupOf)].sort(q.queryCompare) : sortCards(cardsInColumn(col, shown, groupOf), sort as SortKey, (c) => lambValueById.get(c.id)?.francs ?? null)), [shown, groupOf, sort, q.queryCompare, lambValueById])

  // Jungtiere (Kartenfeld «Gewicht und Tageszunahme»): aus loadMilkFeedData, nur wenn das Feld irgendwo steht
  const growthOn = activeFields.includes('growth')
  const lambByAnimal = useMemo(() => {
    const m = new Map<string, Lamb>()
    if (growthOn || short) for (const l of milkData?.lambs ?? []) if (l.animalId) m.set(l.animalId, l)
    return m
  }, [growthOn, short, milkData])
  // Ampel der Tageszunahme je Karte nach ihrer Gruppe
  const gainOf = useCallback((id: string) => gainSet.forGroup(groupOf(id)), [gainSet, groupOf])
  // Milch dieser Laktation (Minigrafik): Punkte je Tier, nur wenn das Feld irgendwo steht
  const milkCurveOn = activeFields.includes('milkCurve')
  const milkPointsById = useMemo(() => {
    const m = new Map<string, MilkCurvePoint[]>()
    if (milkCurveOn && milkData)
      for (const c of cards) {
        const pts = milkCurvePoints(milkData.series.get(c.id), c.lactationStart ?? c.lastBirth, milkFeedOf(c.id).milkingsPerDay)
        if (pts.length) m.set(c.id, pts)
      }
    return m
  }, [milkCurveOn, milkData, cards, milkFeedOf])

  /** Grundlagen der Kurzfassung; gerechnet wird je Karte (hooks/useCardSummary.ts), also nur in offenen Spalten */
  const summarySource = (c: BoardCard): CardSummarySource | null =>
    short
      ? {
          species,
          today,
          calving: terms.calving,
          card: c,
          ctx: data?.context.get(c.id),
          dry: c.dry || !!milkData?.dry.has(c.id),
          series: milkData?.series.get(c.id),
          milkingsPerDay: milkFeedOf(c.id).milkingsPerDay,
          thresholds: cullingSet.forGroup(current.get(c.id) ?? null),
          gainLimits: gainOf(c.id),
          rules: species === 'cattle' ? stallSet.forGroup(groupOf(c.id)) : null,
          lamb: lambByAnimal.get(c.id) ?? null,
          pedigreeIndex: pedigreeIndexById.get(c.id) ?? null,
          // Schafe: der Wert richtet sich nur nach dem Alter und steht in den Spaltensummen
          slaughterValue: species === 'cattle' ? (meatAll.get(c.id)?.net ?? null) : null,
          offspring: offspringByKey.get(animalKey(c.earTag) ?? '') ?? 0,
        }
      : null

  // Werte aus Nebentabellen je Karte: dieselben Quellen für die Karte und den Export
  const cardExtras = useCallback(
    (c: BoardCard) => ({
      meat: meatById.get(c.id) ?? null,
      milkFeed: milkFeedOn || activeFields.includes('dailyMilk') ? (milkFeedById.get(c.id) ?? null) : null,
      lastMilk: milkData?.samples.get(c.id) ?? null,
      lambValue: lambValueById.get(c.id) ?? null,
      lamb: lambByAnimal.get(c.id) ?? null,
    }),
    [meatById, milkFeedOn, activeFields, milkFeedById, milkData, lambValueById, lambByAnimal],
  )

  /** Tiere einer Spalte exportieren, wie sie angezeigt werden (Filter, Suche, Sortierung, gewählte Eigenschaften) */
  async function exportColumn(col: BoardColumn, what: ExportKind) {
    const list = columnCards(col)
    const noun = col.kind === 'list' ? 'merkliste' : 'gruppe'
    const file = exportFileName(noun, col.title, today, what)
    const tiere = (n: number) => `${n} ${n === 1 ? 'Tier' : 'Tiere'}`
    try {
      if (what === 'tvd') {
        const tags = tvdList(list)
        downloadFile(file, tvdCsv(tags), CSV_TYPE)
        notifySuccess(`${tags.length} TVD-${tags.length === 1 ? 'Nummer' : 'Nummern'} exportiert${tags.length < list.length ? ` (${list.length - tags.length} ohne Ohrmarke)` : ''}`)
        return
      }
      const titleOf = col.kind === 'list' ? `Merkliste ${col.title}` : col.id ? `Gruppe ${col.title}` : col.title
      // «Nach Tier»: alle Felder, die auf Karten dieser Spalte stehen
      const fields = cardMode === 'eigene' ? shownFields.eigene : [...new Set(list.flatMap(shownFor))]
      const table = buildExportTable(list, fields, (c) => ({ ...cardExtras(c), due: dueInfo(c, species, today) }))
      if (what === 'csv') downloadFile(file, tableCsv(table), CSV_TYPE)
      else {
        const sortText = sort === QUERY_SORT_KEY ? `nach Filter (${q.suggestion?.label ?? ''})` : (sorts.find((x) => x.key === sort)?.label ?? sort)
        const info = [`Sortierung: ${sortText}`, q.text.trim() ? `Suche: ${q.text.trim()}` : null].filter(Boolean).join(' · ')
        const bytes = await buildBoardPdf({ title: titleOf, table, date: today, info, notes: what === 'notizen' })
        downloadFile(file, bytes, PDF_TYPE)
      }
      notifySuccess(`${tiere(list.length)} exportiert`)
    } catch (e) {
      notifyError(errorText(e))
    }
  }

  /** Saugende Lämmer einer Mutter mit Ohrmarke, samt Gruppe, wenn sie nicht bei der Mutter stehen */
  function sucklingLambs(damId: string): SucklingLamb[] {
    const e = data?.lambsByDam.get(damId)
    if (!e) return []
    const damGroup = groupOf(damId)
    const tagged = e.ids.map((id) => {
      const card = cardById.get(id)
      const g = groupOf(id)
      return { tag: card ? card.shortTag : 'ohne Ohrmarke', otherGroup: g && g !== damGroup ? (herd?.groups.find((x) => x.id === g)?.name ?? null) : null }
    })
    return [...tagged, ...Array.from({ length: e.untagged }, () => ({ tag: 'ohne Ohrmarke', otherGroup: null }))]
  }

  /** Wägeregeln je Tier: die seiner Gruppe (mit Entwurf, wie die Spalten), ohne Gruppe die Vorgaben (lib/milkRules.ts) */
  const recorderRulesOf = useCallback((c: RecorderCard): MilkRules => {
    const g = groupOf(c.id)
    return g ? groupMilkRules(groups.find((x) => x.id === g)) : DEFAULT_MILK_RULES
  }, [groupOf, groups])

  /** Eigene Liste für den Milchwäger: nur Tiere mit Ablammung, immer nach Laufnummer (lib/milkRecorderList.ts) */
  async function exportRecorder(col: BoardColumn, date: string, rulesOf: (c: RecorderCard) => MilkRules) {
    try {
      const rec = recorderList(columnCards(col), date, rulesOf, (id) => sucklingLambs(id).map((x) => x.tag))
      if (rec.table.rows.length === 0) {
        notifyError(`In dieser Spalte steht kein Tier mit einer ${terms.calving}.`)
        return
      }
      const titleOf = col.kind === 'list' ? `Merkliste ${col.title}` : col.id ? `Gruppe ${col.title}` : col.title
      const bytes = await buildBoardPdf({ title: `Milchwägung: ${titleOf}`, table: rec.table, date: today, info: recorderInfo(rec, date), legend: RECORDER_LEGEND })
      downloadFile(exportFileName(col.kind === 'list' ? 'merkliste' : 'gruppe', col.title, date, 'milchwaeger'), bytes, PDF_TYPE)
      notifySuccess(`${rec.table.rows.length} ${rec.table.rows.length === 1 ? 'Tier' : 'Tiere'} für den Milchwäger: ${rec.yes} wägen, ${rec.no} nicht${rec.skipped ? ` (${rec.skipped} ohne ${terms.calving} weggelassen)` : ''}`)
    } catch (e) {
      notifyError(errorText(e))
    }
  }

  /** Export oben im Dialog ⋮ */
  function exportBox(col: BoardColumn) {
    const n = columnCards(col).length
    return (
      <>
        <ExportSplitButton
          label="⬇ TVD-Nr. (CSV)"
          disabled={n === 0}
          onPrimary={() => exportColumn(col, 'tvd')}
          choices={[
            { key: 'csv', label: 'CSV: alle Daten wie angezeigt', onSelect: () => exportColumn(col, 'csv') },
            { key: 'pdf', label: 'PDF: alle Daten', onSelect: () => exportColumn(col, 'pdf') },
            { key: 'notizen', label: 'PDF mit Notizspalte (mehr Abstand)', onSelect: () => exportColumn(col, 'notizen') },
            // Wägen ja/nein nach dem Reglement der SMG: nur Milchschafe
            ...(species === 'sheep' ? [{ key: 'milchwaeger', label: 'Liste für den Milchwäger (Wägen ja/nein) …', onSelect: () => setRecorderFor(col.key) }] : []),
          ]}
        />
        <p className="mt-1 text-xs text-gray-600">{n} {n === 1 ? 'Tier' : 'Tiere'}, wie in der Spalte angezeigt</p>
        {recorderFor === col.key && (
          <MilkRecorderBox
            group={col.kind === 'group' && col.id ? (groups.find((g) => g.id === col.id) ?? null) : null}
            canEdit={canEditHerds}
            onSaved={() => void loadHerdData().then(setHerd)}
            rulesOf={recorderRulesOf}
            rulesHint={
              col.kind === 'list'
                ? 'Je Tier gelten die Wägeregeln seiner Tiergruppe (zu ändern in der Spalte der Gruppe oder in den Einstellungen der Milchwägung). Tiere ohne Gruppe: Vorgaben.'
                : `Tiere ohne Gruppe: es gelten die Vorgaben (${milkRulesText(DEFAULT_MILK_RULES)}). Eigene Regeln gibt es je Tiergruppe.`
            }
            cards={columnCards(col)}
            today={today}
            lambsOf={sucklingLambs}
            damText={(c) => animalText({ lauf_nr: c.laufNr, ear_tag: c.earTag, name: null })}
            onDownload={(date, rulesOf) => exportRecorder(col, date, rulesOf)}
          />
        )}
      </>
    )
  }

  const loading = !data || !herd || !refs

  // Zustand für die Rückkehr merken (lib/boardSession.ts): Suchtext, Werkzeuge, Aufgeklapptes, Auswahl laufend; die
  // Scroll-Positionen beim Scrollen (kurz verzögert) und beim Verlassen, dazu ob es zu einer Tier-Seite ging
  useEffect(() => {
    writeBoardSession(moduleKey, { text: q.text, sortOverridden: q.overridden, toolsOpen, open: [...open], selected: [...selected], leftToAnimal: false })
  }, [moduleKey, q.text, q.overridden, toolsOpen, open, selected])
  useEffect(() => () => writeBoardSession(moduleKey, { leftToAnimal: isAnimalPath(window.location.pathname, moduleKey) }), [moduleKey])
  const scrollPos = useRef({ y: restore.scrollY, x: restore.scrollX })
  // gemerkte Position noch nicht gesetzt: solange zählen Scroll-Ereignisse nicht
  const restoring = useRef(restore.scrollY > 0 || restore.scrollX > 0)
  useEffect(() => {
    if (loading) return
    const s = scroller.current
    let timer: ReturnType<typeof setTimeout> | undefined
    const save = () => writeBoardSession(moduleKey, { scrollY: scrollPos.current.y, scrollX: scrollPos.current.x })
    const onScroll = () => {
      // beim Verlassen kann die Seite noch einmal springen (kürzer geworden): dann nicht mehr mitschreiben
      if (restoring.current || !s?.isConnected) return
      scrollPos.current = { y: window.scrollY, x: s.scrollLeft }
      clearTimeout(timer)
      timer = setTimeout(save, 200)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    s?.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      clearTimeout(timer)
      window.removeEventListener('scroll', onScroll)
      s?.removeEventListener('scroll', onScroll)
      save()
    }
  }, [loading, moduleKey])
  // Zurück auf die gemerkte Position, sobald die Karten da sind: je Bild prüfen, ob die Seite (und die Spaltenleiste) schon
  // so weit reicht, höchstens RESTORE_FRAMES Bilder lang; eine Berührung oder Taste des Benutzers bricht ab
  useEffect(() => {
    if (loading || !restoring.current) return
    const target = { ...scrollPos.current }
    let frames = 0
    let raf = 0
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    const cancel = () => {
      cancelAnimationFrame(raf)
      events.forEach((e) => window.removeEventListener(e, finish))
    }
    const finish = () => {
      cancel()
      restoring.current = false
      const s = scroller.current
      scrollPos.current = { y: window.scrollY, x: s?.scrollLeft ?? 0 }
    }
    const step = () => {
      const s = scroller.current
      const root = document.documentElement
      const fitsY = root.scrollHeight - window.innerHeight >= target.y
      const fitsX = !s || s.scrollWidth - s.clientWidth >= target.x
      if ((fitsY && fitsX) || ++frames >= RESTORE_FRAMES) {
        if (s) s.scrollLeft = target.x
        window.scrollTo({ top: target.y })
        finish()
        return
      }
      raf = requestAnimationFrame(step)
    }
    events.forEach((e) => window.addEventListener(e, finish, { passive: true }))
    raf = requestAnimationFrame(step)
    // nur abbrechen: im Entwicklungsmodus (StrictMode) läuft der Effekt gleich noch einmal
    return cancel
  }, [loading])
  useEffect(() => {
    if (loading || !jumpKey) return
    if (jumpTier && !short) setOpen((o) => (o.has(`${jumpKey}:${jumpTier}`) ? o : new Set([...o, `${jumpKey}:${jumpTier}`])))
    const timers = [150, 600].map((ms) =>
      setTimeout(() => {
        const col = [...document.querySelectorAll<HTMLElement>('[data-drop-col]')].find((e) => e.dataset.dropCol === jumpKey)
        col?.scrollIntoView({ inline: 'start', block: 'nearest' })
        const card = jumpTier ? col?.querySelector<HTMLElement>(`[data-card="${CSS.escape(jumpTier)}"]`) : null
        if (card) {
          card.scrollIntoView({ block: 'center' })
          card.classList.add('ring-4', 'ring-amber-400')
          setTimeout(() => card.classList.remove('ring-4', 'ring-amber-400'), 4000)
        }
      }, ms),
    )
    return () => timers.forEach(clearTimeout)
    // einmal je Sprung: nach dem Laden
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, jumpKey, jumpTier])
  // Karte angetippt: Tier-Info über dem Dashboard
  const info = useInfoOverlay()
  const infoId = info.animalId
  const infoCol = infoId ? columns.find((c) => c.key === info.columnKey) : undefined
  const infoIds = infoCol ? columnCards(infoCol).map((c) => c.id) : []
  // Reihenfolge, als das Tier zuletzt in der Spalte stand (lib/boardNeighbors.ts)
  const infoOrder = useRef<string[]>([])
  if (infoId && infoIds.includes(infoId)) infoOrder.current = infoIds
  const infoCard = infoId ? cardById.get(infoId) : undefined

  const pending = draftSize(draft)
  // Knopf «Alle aufklappen»: alle Karten der sichtbaren, nicht eingeklappten Spalten
  const allCardKeys = shownColumns.filter((c) => !collapsed.has(c.key)).flatMap((c) => columnCards(c).map((x) => `${c.key}:${x.id}`))
  const allCardsOpen = allCardKeys.length > 0 && allCardKeys.every((k) => open.has(k))
  const chosen = [...selected].filter((id) => cardById.has(id))
  // «samt saugenden Lämmern»: Lämmer der gewählten Mütter kommen mit in den Entwurf (kein Absetzen, kein Eimer-Entscheid)
  const [withLambs, setWithLambs] = useState(false)
  const lambWord = species === 'sheep' ? { one: 'Lamm', many: 'Lämmer', with: 'samt saugenden Lämmern' } : { one: 'Kalb', many: 'Kälber', with: 'samt saugenden Kälbern' }
  const lambsByDam: ReadonlyMap<string, DamLambs> = data?.lambsByDam ?? new Map()
  const lambPlan = (target?: string | null): LambsAlong => {
    const p = lambsAlong(chosen, lambsByDam, target === undefined ? undefined : { id: target, groupOf })
    // nur Lämmer mit Karte (aktive Tiere), sonst könnte der Wechsel sie nicht schreiben
    return { ...p, ids: p.ids.filter((id) => cardById.has(id)) }
  }
  /** Tiere für den Entwurf: die gewählten, mit dem Schalter dazu ihre saugenden Lämmer mit Ohrmarke */
  const draftIds = (target: string | null) => (withLambs ? [...chosen, ...lambPlan(target).ids] : chosen)
  // neue Auswahl beginnt wieder ohne Lämmer
  useEffect(() => {
    if (selected.size === 0) setWithLambs(false)
  }, [selected])

  function renderColumn(col: BoardColumn, stacked: boolean) {
    const list = columnCards(col)
    const isCollapsed = collapsed.has(col.key)
    const dropTarget = colDrag.target?.key === col.key ? colDrag.target : null
    const meatSum = totals.meat && list.length > 0 ? sumMeat(list.map((c) => meatAll.get(c.id) ?? null)) : null
    const icon = col.kind === 'list' ? '🔖' : species === 'sheep' ? '🐑' : '🐄'
    return (
      <section
        key={col.key}
        data-drop-col={col.key}
        data-col-key={col.key}
        data-stacked={stacked ? '1' : undefined}
        aria-label={col.title}
        className={`relative shrink-0 snap-start rounded-xl p-2 ${stacked ? 'w-full' : stall ? 'w-[calc(100vw-1.5rem)] lg:w-[26rem]' : 'w-[calc(100vw-1.5rem)] sm:w-72'} ${hover === col.key ? 'bg-brand-50 ring-2 ring-brand-700' : 'bg-gray-100'} ${colDrag.drag?.key === col.key ? 'opacity-50' : ''}`}
      >
        {dropTarget && <span aria-hidden className={`absolute z-10 rounded bg-brand-700 ${stacked ? 'inset-x-0 h-1' : 'inset-y-0 w-1'} ${dropTarget.after ? (stacked ? '-bottom-1.5' : '-right-2') : stacked ? '-top-1.5' : '-left-2'}`} />}
        <header className={`flex items-center gap-1 ${isCollapsed ? '' : 'mb-2'}`}>
          <span
            onPointerDown={colDrag.handleDown(col.key, col.title)}
            style={{ touchAction: 'none' }}
            role="img"
            aria-label={`Spalte «${col.title}» verschieben`}
            title="Ziehen, um die Spalte zu verschieben"
            className="grid h-9 w-7 shrink-0 cursor-grab place-items-center rounded text-lg text-gray-500 active:bg-gray-200"
          >
            ⠿
          </span>
          <button
            type="button"
            onClick={() => toggleCollapsed(col.key)}
            aria-expanded={!isCollapsed}
            aria-label={`Spalte «${col.title}» ${isCollapsed ? 'ausklappen' : 'einklappen'}`}
            title={isCollapsed ? 'Ausklappen' : 'Einklappen (mehrere eingeklappte Spalten stehen gestapelt)'}
            className="-my-1 grid h-11 w-11 shrink-0 place-items-center rounded text-base text-gray-600 active:bg-gray-200 sm:my-0 sm:h-9 sm:w-8"
          >
            {isCollapsed ? '▸' : '▾'}
          </button>
          {/* lange Namen: bis zwei Zeilen, ganzer Name im Tooltip */}
          <h2 className="line-clamp-2 min-w-0 flex-1 break-words text-sm font-bold leading-tight text-gray-800" title={col.title}>
            {icon} {col.title}
          </h2>
          <span className="text-xs text-gray-600">{list.length}</span>
          {!isCollapsed && (
            <button
              type="button"
              onClick={() => setSelected((sel) => (list.every((c) => sel.has(c.id)) ? new Set([...sel].filter((id) => !list.some((c) => c.id === id))) : new Set([...sel, ...list.map((c) => c.id)])))}
              disabled={list.length === 0}
              aria-label={`Alle in «${col.title}» auswählen`}
              title="Alle auswählen"
              className="grid h-11 w-11 place-items-center rounded text-lg text-gray-600 active:bg-gray-200 disabled:opacity-30"
            >
              ☑
            </button>
          )}
          {col.kind === 'group' && col.id && canMove ? (
            <button type="button" onClick={() => setEditGroup(col.id)} aria-label={`Gruppe «${col.title}» exportieren, umbenennen oder löschen`} title="Exportieren, umbenennen oder löschen" className="grid h-11 w-11 place-items-center rounded text-lg text-gray-600 active:bg-gray-200">
              ⋮
            </button>
          ) : col.kind === 'list' && col.id ? (
            <button type="button" onClick={() => setEditList(col.id)} aria-label={`Merkliste «${col.title}» exportieren, umbenennen, archivieren oder löschen`} title="Exportieren, umbenennen, archivieren, löschen" className="grid h-11 w-11 place-items-center rounded text-lg text-gray-600 active:bg-gray-200">
              ⋮
            </button>
          ) : (
            <button type="button" onClick={() => setExportOnly(col.key)} aria-label={`${col.id ? `Gruppe «${col.title}»` : `«${col.title}»`} exportieren`} title="Exportieren" className="grid h-11 w-11 place-items-center rounded text-lg text-gray-600 active:bg-gray-200">
              ⋮
            </button>
          )}
        </header>
        {isCollapsed ? (
          meatSum && (
            <div className="ml-[3.75rem] text-xs text-emerald-900">
              ≈ {Math.round(meatSum.net).toLocaleString('de-CH')} Fr. ·{' '}
              {species === 'sheep' ? (
                <>
                  {meatSum.lambs > 0 ? `${meatSum.lambs} L.` : ''}
                  {meatSum.lambs > 0 && meatSum.sheep > 0 ? ' · ' : ''}
                  {meatSum.sheep > 0 ? `${meatSum.sheep} S.` : ''}
                </>
              ) : (
                `${meatSum.lambs + meatSum.sheep} Tiere`
              )}
            </div>
          )
        ) : (
          <>
            {list.length > 0 && <ColumnTotals list={list} totals={totals} sheep={species === 'sheep'} meatAll={meatAll} windowById={windowById} transport={transportAll} />}
            <div className="min-h-20 space-y-1.5 sm:space-y-2">
              {list.map((c) => (
                <ColumnCard
                  key={c.id}
                  card={c}
                  col={col}
                  moduleKey={moduleKey}
                  today={today}
                  result={results.get(c.id)}
                  selected={selected.has(c.id)}
                  expanded={!short && open.has(`${col.key}:${c.id}`)}
                  pendingTo={col.kind === 'group' && c.id in draft ? groupName(draft[c.id]) : null}
                  canDrag={true}
                  onSelect={() => setSelected((sel) => toggle(sel, c.id))}
                  onOpen={() => info.open(c.id, col.key)}
                  onToggle={short ? undefined : () => setOpen((o) => toggle(o, `${col.key}:${c.id}`))}
                  summarySource={summarySource(c)}
                  autoField={autoField}
                  onUndoDraft={() => setDraft((d) => clearTargets(d, [c.id]))}
                  onRemoveFromList={col.kind === 'list' ? () => void removeFromList(col.id!, c.id) : undefined}
                  groupChoices={col.kind === 'group' && canMove ? [...groups.filter((g) => g.id !== col.id).map((g) => ({ id: g.id as string | null, name: g.name })), ...(col.id ? [{ id: null, name: 'Ohne Gruppe' }] : [])] : undefined}
                  onMoveToGroup={col.kind === 'group' && canMove ? (id) => moveToDraft([c.id], id) : undefined}
                  {...cardExtras(c)}
                  meat={shownFor(c).includes('meat') ? (meatById.get(c.id) ?? null) : null}
                  milkPoints={milkPointsById.get(c.id)}
                  milkFeedSettings={milkFeedOf(c.id)}
                  gainLimits={gainOf(c.id)}
                  meatLimits={species === 'sheep' ? meatLimitList : undefined}
                  fields={shownFor(c)}
                  verdict={verdictById.get(c.id)?.verdict ?? null}
                  money={verdictById.get(c.id)?.money ?? null}
                  pointerDown={pointerDown}
                  onChoice={() => setChoiceFor(c)}
                  onCarcass={species === 'cattle' ? (kind) => setCarcassFor({ id: c.id, kind }) : undefined}
                />
              ))}
              {list.length === 0 && <p className="rounded-lg border-2 border-dashed border-gray-300 p-3 text-center text-xs text-gray-500">{hover === col.key ? 'Hier ablegen' : 'keine Tiere'}</p>}
            </div>
          </>
        )}
      </section>
    )
  }

  // Handy: Kopfzeile beim Hinunterscrollen ausblenden und beim Öffnen gleich zu den Karten: oben stehen dann der
  // Umschalter und die Schnellauswahl (Leiste über den Spalten), Suche und Filter liegen darüber
  useEffect(() => {
    document.body.dataset.autohideHeader = 'on'
    return () => {
      delete document.body.dataset.autohideHeader
    }
  }, [])
  const bar = useRef<HTMLDivElement | null>(null)
  /** Seite so scrollen, dass die Leiste oben steht und die Karten darunter beginnen. */
  function pageToCards() {
    const s = scroller.current
    if (!s) return
    const top = s.getBoundingClientRect().top + window.scrollY - (bar.current?.offsetHeight ?? 0) - 4
    // hinauf blendet die Kopfzeile wieder ein und schiebt die Leiste unter sie
    const header = top < window.scrollY ? document.querySelector<HTMLElement>('[data-app-header]')?.offsetHeight ?? 0 : 0
    window.scrollTo({ top: Math.max(0, top - header) })
  }
  function jumpToColumn(key: string) {
    const s = scroller.current
    const col = s?.querySelector<HTMLElement>(`[data-drop-col="${CSS.escape(key)}"]`)
    if (!s || !col) return
    s.scrollTo({ left: s.scrollLeft + col.getBoundingClientRect().left - s.getBoundingClientRect().left })
    pageToCards()
  }
  const scrolledToCards = useRef(restoring.current)
  useEffect(() => {
    if (loading || scrolledToCards.current || window.innerWidth >= 640 || jumpKey) return
    scrolledToCards.current = true
    requestAnimationFrame(() => pageToCards())
  }, [loading, jumpKey])

  if (loading) return <p className="p-6 text-center text-gray-500">Lädt…</p>
  if (cards.length === 0) return <p className="p-6 text-center text-gray-600">Keine aktiven {terms.plural}. {terms.importHint}</p>

  return (
    <div className="space-y-2 p-1.5 pb-40 sm:space-y-3 sm:p-3">
      {/* links: Suchen, Sortieren, Gruppen/Merklisten; rechts oben nur die Einstellungen */}
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="sr-only">Karten</h1>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <QueryInput
            className="min-w-0 flex-1 basis-[calc(100%-3.25rem)] sm:flex-none sm:basis-auto [&>div:first-child]:min-w-0 [&>div:first-child]:flex-1"
            inputClassName="w-full sm:w-96 sm:max-w-[70vw]"
            fields={queryFields}
            value={q.text}
            onChange={q.setText}
            choices={{ gruppe: groups.map((g) => g.name), liste: lists.map((l) => l.name) }}
            examples={boardExamples(species === 'sheep')}
            placeholder="Suchen: Nummer, Name oder ZZ > 200"
            intro="Im Suchfeld findest du Tiere nach Nummer, Ohrmarke oder Name."
            extraHelp={
              <section>
                <h3 className="mb-1 font-semibold text-gray-900">Gut zu wissen</h3>
                <ul className="list-disc space-y-1 pl-5">
                  <li>Zellzahl: «ZZ &gt; 200» heisst 200 Tausend Zellen pro ml, «200000» geht auch. Alter: Einheit J, Mt oder T, ohne Einheit Jahre.</li>
                  <li>Die Eingabe wirkt zusammen mit den Filtern darüber (Knöpfe «nur zeigen»). «Zuchtwert» nimmt den eigenen Wert, sonst die Schätzung. «Fleischwert» ist eine Schätzung nach den Einstellungen des Fleischwerts.</li>
                  {species === 'cattle' && (
                    <li>
                      «zu besamen»: weibliche Tiere, nicht zur Mast gewählt und in der Ausmerzliste nicht auf «schlachten», seit der letzten Geburt weder belegt noch trächtig oder unsicher («leer» nach einer Belegung zählt wieder). Rinder so, dass sie mit {stallSet.base.erstkalbenMonate} Monaten erstmals kalben (Alter minus Tragzeit), Kühe ab Tag{' '}
                      {stallSet.base.besamenAbTage} nach der Abkalbung; je Tiergruppe einstellbar unter Kalender → ⚙️ «Regeln für die Hinweise» (0 = aus). Dieselben Tiere stehen im Kalender unter «Trächtigkeit».
                    </li>
                  )}
                </ul>
              </section>
            }
          />
          {/* am Handy: Sortieren, Spaltenwahl und Einstellungen hinter «Ansicht» (Regler-Symbol, bleibt neben dem
              Suchfeld; die Werkzeuge öffnen sich darunter), damit die Karten Platz haben */}
          <button
            type="button"
            onClick={() => setToolsOpen((o) => !o)}
            aria-expanded={toolsOpen}
            aria-label="Ansicht: Sortieren, Spalten, Einstellungen"
            title="Ansicht: Sortieren, Spalten, Einstellungen"
            className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg border-2 sm:hidden ${toolsOpen ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-800'}`}
          >
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
              <path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" />
              <circle cx="15" cy="6" r="2" />
              <circle cx="9" cy="12" r="2" />
              <circle cx="17" cy="18" r="2" />
            </svg>
          </button>
          <span className={`${toolsOpen ? 'contents' : 'hidden'} sm:contents`}>
          <SortMenu options={sorts} value={sort} onChange={q.setSort} autoLabel={q.suggestion?.label ?? null} autoOn={q.autoOn} onAutoChange={q.setAutoOn} flash={q.flash} />
          <div role="radiogroup" aria-label="Spalten zeigen" className="flex overflow-hidden rounded-lg border-2 border-gray-300 bg-white text-sm">
            {(
              [
                ['gruppen', 'Gruppen'],
                ['beides', 'Beides'],
                ['merklisten', 'Merklisten'],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={kinds === k} onClick={() => setKinds(k)} className={`min-h-11 px-3 ${kinds === k ? 'bg-brand-700 font-semibold text-white' : 'text-gray-800 active:bg-gray-100'}`}>
                {label}
              </button>
            ))}
        </div>
          </span>
        </div>
        <div className={`ml-auto flex-wrap items-center justify-end gap-2 ${toolsOpen ? 'flex' : 'hidden'} sm:flex`}>
          <BoardViewsMenu moduleKey={moduleKey} onApplied={reload} />
          <button type="button" onClick={() => setShowLegend(true)} aria-label="Legende der Karten" title="Legende der Karten" className="grid h-11 w-11 place-items-center rounded-full border-2 border-gray-300 bg-white text-lg font-bold text-brand-700 active:bg-gray-100">
            ⓘ
          </button>
          {anySettings && (
            <button
              type="button"
              onClick={() => toggleSettings()}
              aria-pressed={showSettings}
              title="Einstellungen der Kartenwerte (Fleischwert, Milch gegen Futter, Milch der Lämmer) ein- oder ausblenden"
              className={`min-h-11 rounded-lg border-2 px-3 text-sm font-semibold ${showSettings ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white'}`}
            >
              ⚙️ Einstellungen
            </button>
          )}
          <ColumnTotalsMenu
            value={totals}
            sheep={species === 'sheep'}
            onChange={(v) => {
              setTotals(v)
              saveColumnTotals(moduleKey, v)
            }}
          />
          <CardFieldsMenu
            species={species}
            mode={cardMode}
            onMode={setCardMode}
            selected={cardFields}
            onChange={(next) => {
              setCardFields(next)
              saveCardFields(moduleKey, next)
            }}
            profileFields={fieldsByProfile}
            onProfileChange={(p, next) => changeProfileOv(setProfileFields(profileOv, p, species, next))}
            onProfileReset={(p) => changeProfileOv(setProfileFields(profileOv, p, species, PROFILE_DEFAULTS[p]))}
            profileCounts={profileCounts}
          />
          {/* die Kurzfassung hat nichts aufzuklappen: alles Weitere steht in der Tier-Info */}
          {!short && (
            <button
              type="button"
              onClick={() => setOpen(allCardsOpen ? new Set() : new Set(allCardKeys))}
              aria-pressed={allCardsOpen}
              title="Alle Karten auf- oder zuklappen (Geldbilanz, Trächtigkeit, Leistung, Ausmerzgründe)"
              className="min-h-11 rounded-lg border-2 border-gray-300 bg-white px-3 text-sm"
            >
              {allCardsOpen ? '▴ Alle zuklappen' : '▾ Alle aufklappen'}
            </button>
          )}
          <button type="button" onClick={() => setShowColumns(true)} className="min-h-11 rounded-lg border-2 border-gray-300 bg-white px-3 text-sm">
            Spalten ({visibleColumns.length}/{columns.length})
          </button>
        </div>
      </div>

      <QueryPresets
        presets={presetState.presets}
        text={q.text}
        onText={q.setText}
        colored={presetState.colored}
        onColored={presetState.setColored}
        counts={counts}
        fields={queryFields}
        onEdit={presetState.edit}
        onAdd={(p) => presetState.add(p)}
        onRemove={presetState.remove}
        onReset={presetState.reset}
      />

      <QueryChips parsed={q.parsed} />

      {showSettings && meatUsed && species === 'cattle' && (
        <div className={toolsOpen ? '' : 'hidden sm:block'}>
          <CalcPanel
            spec={CATTLE_VALUE_SPEC}
            species={species}
            calc={calc}
            title={
              <>
                Schlachtwert am <b>{cattleDate.split('-').reverse().join('.')}</b>
                {cattleSettings.slaughterDate ? '' : ' (heute)'} (Grundwert; je Karte gelten die Werte ihrer Gruppe) · Proviande {cattlePrices.week ? `Woche ${cattlePrices.week}` : 'Woche 48/2026 (Ersatz, bis die Wochenpreise geladen sind)'}. Gewicht: jüngste eigene Schätzung oder Wägung, sonst nach Alter, Geschlecht und Rasse
                {cattleData?.calibration.adult || cattleData?.calibration.calf ? ', angepasst an die eigenen Abrechnungen' : ''}; Klasse (CH-TAX): jüngste eigene Klassierung, sonst T3. Klassieren in der Tier-Info (Karte antippen) oder auf der Tierseite.
              </>
            }
          >
            {({ value, set, editing, marked }) => {
              const num = (key: Exclude<keyof CattleSettings, 'slaughterDate'>, label: string, step = 1) => (
                <CalcNumberRow key={key} label={label} value={value[key]} editing={editing} marked={marked(key)} step={step} onChange={(v) => set({ ...value, [key]: v })} />
              )
              return (
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  <CalcDateRow label="Schlachttermin (leer = heute)" value={value.slaughterDate} editing={editing} marked={marked('slaughterDate')} onChange={(v) => set({ ...value, slaughterDate: v })} />
                  {num('priceFactor', 'Preis im Verhältnis zum Wochenpreis', 0.01)}
                  {num('feePerAnimal', 'Abzüge je Tier (Fr.)', 1)}
                  {num('transportPerAnimal', 'Transport je Tier (Fr.)', 5)}
                </div>
              )
            }}
          </CalcPanel>
        </div>
      )}

      {showSettings && meatUsed && species === 'sheep' && (
        <div className={toolsOpen ? '' : 'hidden sm:block'}>
        <CalcPanel
          spec={MEAT_SPEC}
          species={species}
          calc={calc}
          title={
            <>
              Fleischwert am <b>{meatDate.split('-').reverse().join('.')}</b>
              {meatSettings.slaughterDate ? '' : ' (heute)'} (Grundwert; je Karte gelten die Werte ihrer Gruppe) · Preise Proviande{proviande ? ` Woche ${proviande.week}` : ' (wird geladen, bis dahin Stand KW 47)'}: Lamm {meatPrices.lamb.toFixed(2)}, Schaf {meatPrices.sheep.toFixed(2)} Fr./kg SG. Gewichte und Abzüge aus den Abrechnungen 2025 (Waagscheine).
              <span className="mt-1 block text-xs text-gray-700">
                Grenzen im Balken (Skala bis {MEAT_BAR_MAX} Fr.):{' '}
                {meatLimitList.map((l, i) => (
                  <span key={l.key}>
                    {i > 0 && ' · '}
                    <b>{l.label}</b> {Math.round(l.net)} Fr.
                  </span>
                ))}
                {' '}(Aue = schwere Aue {36} kg SG; T3, H3, C3 = schweres Lamm {21} kg SG)
              </span>
            </>
          }
        >
          {({ value, set, editing, marked }) => {
            const num = (key: Exclude<keyof MeatSettings, 'slaughterDate'>, label: string, step = 1) => (
              <CalcNumberRow key={key} label={label} value={value[key]} editing={editing} marked={marked(key)} step={step} onChange={(v) => set({ ...value, [key]: v })} />
            )
            return (
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                <CalcDateRow label="Schlachttermin (leer = heute)" value={value.slaughterDate} editing={editing} marked={marked('slaughterDate')} onChange={(v) => set({ ...value, slaughterDate: v })} />
                {num('lambMaxDays', 'Lamm bis Alter (Tage)')}
                {num('lambKgYoung', 'Lamm bis 120 Tage, SG kg', 0.5)}
                {num('lambKgMid', 'Lamm bis 210 Tage, SG kg', 0.5)}
                {num('lambKgOld', 'Lamm älter, SG kg', 0.5)}
                {num('sheepKgFresh', 'Schaf frisch abgelammt, SG kg', 0.5)}
                {num('sheepKgLate', 'Schaf spät in der Laktation, SG kg', 0.5)}
                {num('sheepLateDays', 'Schaf schwer ab Laktationstag', 10)}
                {num('lambFactor', 'Lamm: Preis im Verhältnis zu T3', 0.01)}
                {num('sheepFactor', 'Schaf: Preis im Verhältnis zu T3', 0.01)}
                {num('feePerAnimal', 'Abzüge je Tier (Fr.)', 0.1)}
                {num('transportPerAnimal', 'Transport je Tier (Fr.)', 0.5)}
              </div>
            )
          }}
        </CalcPanel>
        </div>
      )}

      {showSettings && milkFeedOn && (
        <div className={toolsOpen ? '' : 'hidden sm:block'}>
          <MilkFeedSettingsPanel species={species} calc={milkFeedSrc.calc} />
        </div>
      )}

      {showSettings && lambMilkSettingsUsed && (
        <div className={toolsOpen ? '' : 'hidden sm:block'}>
        <CalcPanel
          spec={LAMB_MILK_SPEC}
          species={species}
          calc={calc}
          title="Milch der Lämmer: Zuwachs zwischen erster Wägung (Geburt oder Ohrmarke) und Absetzen, Wegnehmen oder Altersgrenze mal Faktor. Ohne Wägung gelten die Vorgaben je Anzahl saugender Lämmer (zusammen, kg/Tag). Lämmer am Eimer zählen nicht. Je Mutter gelten die Werte ihrer Gruppe. Eine Näherung."
        >
          {({ value, set, editing, marked }) => {
            const f = (key: keyof LambMilkSettings, label: string, step = 1) => (
              <CalcNumberRow key={key} label={label} value={value[key]} editing={editing} marked={marked(key)} step={step} onChange={(v) => set({ ...value, [key]: v })} />
            )
            return (
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                {f('factor', 'kg Milch je kg Zuwachs', 0.5)}
                {f('maxDays', 'Rechnen bis Alter (Tage)')}
                {f('minDays', 'Mindestens Tage zwischen Wägungen')}
                {f('perDay1', 'Ohne Wägung: 1 Lamm trinkt kg/Tag', 0.1)}
                {f('perDay2', 'Ohne Wägung: 2 Lämmer zusammen kg/Tag', 0.1)}
                {f('perDay3', 'Ohne Wägung: 3+ Lämmer zusammen kg/Tag', 0.1)}
              </div>
            )
          }}
        </CalcPanel>
        </div>
      )}

      <p className="text-xs text-gray-600 sm:hidden">
        {shown.length} von {cards.length} {terms.plural}
      </p>
      <p className="hidden text-xs text-gray-600 sm:block">
        {shown.length} von {cards.length} {terms.plural} sichtbar. Antippen öffnet die Tier-Info{short ? '' : ', «Mehr» klappt die Karte auf'}, am Griff ⠿ ziehen verschiebt. Spalten: Griff ⠿ im Kopf ordnet um, ▾ klappt ein (gestapelt), ⋮ exportiert die Tiere der Spalte (TVD-Nummern, CSV oder PDF, auch zum Ausdrucken mit Notizspalte).
      </p>

      {info.used && (
        <BoardAnimalOverlay
          moduleKey={moduleKey}
          animalId={infoId}
          card={infoCard}
          columnTitle={infoCol?.title ?? null}
          neighbors={columnNeighbors(infoIds, infoId ?? '', infoOrder.current)}
          draftTo={infoId && infoId in draft ? groupName(draft[infoId]) : null}
          details={
            infoCard && (
              <CardDetails
                card={infoCard}
                moduleKey={moduleKey}
                // Rindvieh: der Schlachtwert steht im Blatt
                meat={species === 'sheep' ? meatAll.get(infoCard.id) : null}
                verdict={verdictById.get(infoCard.id)?.verdict}
                money={verdictById.get(infoCard.id)?.money}
                lambValue={infoCard.ageMonths != null && infoCard.ageMonths < 12 && infoCard.sex !== 'm' ? lambValueById.get(infoCard.id) : null}
                inSheet
              />
            )
          }
          linkTo={info.linkTo}
          onShow={info.show}
          onClose={info.close}
          onGroupChanged={() => void loadHerdData().then(setHerd)}
        />
      )}

      {choiceFor && (
        <ChoiceDialog
          moduleKey={moduleKey}
          animalId={choiceFor.id}
          earTag={choiceFor.earTag}
          title={animalText({ lauf_nr: choiceFor.laufNr, ear_tag: choiceFor.earTag, name: choiceFor.name })}
          onClose={() => setChoiceFor(null)}
        />
      )}
      {carcassFor?.kind === 'chtax' && <ChTaxDialog animalId={carcassFor.id} current={carcassCurrent} onClose={() => setCarcassFor(null)} />}
      {carcassFor?.kind === 'gewicht' && <WeightDialog animalId={carcassFor.id} onClose={() => setCarcassFor(null)} />}

      {chosen.length > 0 && (
        <SelectionBar
          count={chosen.length}
          groups={groups}
          lists={lists}
          canMove={canMove}
          lambWord={lambWord}
          withLambs={withLambs}
          onWithLambs={setWithLambs}
          lambPlan={lambPlan}
          onDraft={(target) => {
            moveToDraft(draftIds(target), target)
            setSelected(new Set())
          }}
          onList={(listId) => {
            void addToList(listId, chosen)
            setSelected(new Set())
          }}
          onNewGroup={async (name) => {
            try {
              const id = crypto.randomUUID()
              const ids = draftIds(id)
              await undoAction(`Neue Gruppe «${name}»`, () => saveGroup({ id, name, species: herdSpecies, milking: false, active: true, sort_order: (groups.length + 1) * 10, notes: null, updated_at: '', deleted_at: null }))
              setHerd(await loadHerdData())
              moveToDraft(ids, id)
              setSelected(new Set())
              notifySuccess(`Gruppe «${name}» angelegt; ${ids.length} ${ids.length === 1 ? 'Tier' : 'Tiere'} im Entwurf`)
            } catch (e) {
              notifyError(errorText(e))
            }
          }}
          onNewList={async (name) => {
            const ids = chosen
            try {
              const added = await undoAction(`Neue Merkliste «${name}»`, async () => {
                const listId = await createWatchlist(db, name)
                return addToWatchlist(db, listId, ids, null)
              })
              setSelected(new Set())
              notifySuccess(`Merkliste «${name}» mit ${added} ${added === 1 ? 'Tier' : 'Tieren'} angelegt`)
            } catch (e) {
              notifyError(errorText(e))
            }
          }}
          onClear={() => setSelected(new Set())}
        />
      )}

      {searching && emptyHidden > 0 && (
        <p className="mb-2 text-sm text-gray-700" role="status">
          {emptyHidden} {emptyHidden === 1 ? 'Spalte' : 'Spalten'} ohne Treffer ausgeblendet ·{' '}
          <button type="button" onClick={() => q.setText('')} className="min-h-9 font-medium text-brand-700 underline">
            Suche leeren
          </button>
        </p>
      )}

      {columns.length > 0 && visibleColumns.length === 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border-2 border-amber-400 bg-amber-50 p-3 text-sm text-amber-950" role="status">
          <span className="flex-1">Keine Spalte gezeigt: alle ausgeblendet{kinds !== 'beides' ? ` oder nur ${kinds === 'gruppen' ? 'Gruppen' : 'Merklisten'} gewählt` : ''}.</span>
          <button
            type="button"
            onClick={() => {
              setHiddenCols(new Set())
              setKinds('beides')
            }}
            className="min-h-11 rounded-lg bg-brand-700 px-3 font-semibold text-white"
          >
            Alle Spalten zeigen
          </button>
        </div>
      )}

      <div ref={bar} className="follow-header z-20 -mx-1.5 flex items-center gap-2 bg-gray-50 px-1.5 py-1 sm:-mx-3 sm:px-3">
        <ViewTabs />
        <ColumnJump columns={shownColumns.map((c) => ({ key: c.key, kind: c.kind, title: c.title, count: columnCards(c).length }))} scroller={scroller} onJump={jumpToColumn} />
      </div>
      {modeHint && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-brand-300 bg-brand-50 px-3 py-1.5 text-sm text-gray-800" role="status">
          <span className="min-w-0 flex-1">Neu: Karten als Kurzfassung der Tier-Info, je nach Lebensphase das Wichtigste (Laktierende: Wägung und Milchkurve, {species === 'sheep' ? 'Lämmer' : 'Kälber'}: Gewicht und Zunahme).</span>
          <span className="flex gap-2">
            <button type="button" onClick={() => setCardMode('kurz')} className="min-h-11 rounded-lg bg-brand-700 px-3 font-semibold text-white">
              Übernehmen
            </button>
            <button type="button" onClick={() => setCardMode('eigene')} className="min-h-11 rounded-lg border-2 border-gray-300 bg-white px-3">
              So lassen
            </button>
          </span>
        </div>
      )}
      <div ref={scroller} className={`flex snap-x snap-mandatory items-start gap-2 overflow-x-auto pb-4 ${stall ? '' : 'sm:snap-none'} sm:gap-3`}>
        {buildLanes(shownColumns, collapsed).map((lane) =>
          lane.kind === 'column' ? (
            renderColumn(lane.col, false)
          ) : (
            <div key={`stack:${lane.cols.map((c) => c.key).join('+')}`} className={`w-[calc(100vw-1.5rem)] shrink-0 snap-start space-y-2 ${stall ? 'lg:w-[26rem]' : 'sm:w-64'}`}>
              {lane.cols.map((c) => renderColumn(c, true))}
            </div>
          ),
        )}
      </div>
      <StickyHScroll target={scroller} />

      {colDrag.drag && (
        <div ref={colDrag.ghost} aria-hidden className="pointer-events-none fixed left-0 top-0 z-[3000] rounded-lg border-2 border-brand-700 bg-white px-3 py-2 text-sm font-semibold text-gray-900 shadow-xl">
          {colDrag.drag.label}
        </div>
      )}

      <DragGhost drag={drag} ghost={ghost} />

      {pending > 0 && (
        <FooterBar>
          <span className="font-semibold text-amber-900">Entwurf: {pending} {pending === 1 ? 'Tier' : 'Tiere'} verschoben, noch nicht gespeichert</span>
          <button type="button" onClick={() => setConfirming(true)} className="min-h-11 rounded-lg bg-brand-700 px-4 font-semibold text-white">
            Prüfen und bestätigen
          </button>
          <button type="button" onClick={() => setDraft({})} className="min-h-11 rounded-lg border border-gray-300 px-3">
            Verwerfen
          </button>
        </FooterBar>
      )}

      {editList && (() => {
        const l = lists.find((x) => x.id === editList)
        if (!l) return null
        const offen = (data?.entries ?? []).filter((e) => e.list_id === l.id && !e.done_at).length
        const col = columns.find((c) => c.kind === 'list' && c.id === l.id)
        return (
          <GroupEditModal
            noun="Merkliste"
            name={l.name}
            exportBox={col ? exportBox(col) : undefined}
            memberCount={offen}
            blockedReason={null}
            deleteInfo={
              <p>
                {offen === 0 ? 'Die Merkliste ist leer.' : `${offen} ${offen === 1 ? 'Tier steht' : 'Tiere stehen'} darauf.`} Die Tiere selbst bleiben, wo sie sind; nur die Liste verschwindet.
                Wer sie später noch braucht, archiviert sie lieber.
              </p>
            }
            extra={
              <>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await undoAction(`Merkliste «${l.name}» archiviert`, () => saveWatchlist(db, { ...l, archived_at: new Date().toISOString() }))
                      notifySuccess(`«${l.name}» archiviert (Seite Merklisten)`)
                      setEditList(null)
                    } catch (e) {
                      notifyError(errorText(e))
                    }
                  }}
                  className="min-h-12 w-full rounded-lg border-2 border-gray-400 px-3 font-semibold text-gray-800"
                >
                  🗄 Archivieren
                </button>
                <Link to={`/${moduleKey}/merklisten`} className="grid min-h-12 w-full place-items-center rounded-lg border-2 border-gray-300 px-3 font-semibold text-brand-800">
                  Merklisten öffnen (Gründe, erledigt)
                </Link>
              </>
            }
            onClose={() => setEditList(null)}
            onRename={async (next) => {
              try {
                await undoAction(`Merkliste «${l.name}» umbenannt in «${next}»`, () => saveWatchlist(db, { ...l, name: next }))
                notifySuccess(`Merkliste heisst jetzt «${next}»`)
              } catch (e) {
                notifyError(errorText(e))
                throw e
              }
            }}
            onDelete={async () => {
              try {
                await undoAction(`Merkliste «${l.name}» gelöscht`, () => deleteWatchlist(db, l))
                notifySuccess(`Merkliste «${l.name}» gelöscht`)
              } catch (e) {
                notifyError(errorText(e))
                throw e
              }
            }}
          />
        )
      })()}

      {editGroup && herd && (() => {
        const g = herd.groups.find((x) => x.id === editGroup)
        if (!g) return null
        return (
          <GroupEditModal
            name={g.name}
            exportBox={(() => {
              const col = columns.find((c) => c.kind === 'group' && c.id === g.id)
              return col ? exportBox(col) : undefined
            })()}
            memberCount={compositionAt(g.id, herd.members, herd.counts, today).total}
            blockedReason={pending > 0 ? 'Zuerst den Entwurf der Gruppenwechsel bestätigen oder verwerfen.' : null}
            onClose={() => setEditGroup(null)}
            onRename={async (next) => {
              try {
                await undoAction(`Gruppe «${g.name}» umbenannt in «${next}»`, () => saveGroup({ ...g, name: next }))
                notifySuccess(`Gruppe heisst jetzt «${next}»`)
                void loadHerdData().then(setHerd)
              } catch (e) {
                notifyError(errorText(e))
                throw e
              }
            }}
            onDelete={async () => {
              try {
                await undoAction(`Gruppe «${g.name}» gelöscht`, () => dissolveGroup(herd, g, today))
                notifySuccess(`Gruppe «${g.name}» gelöscht`)
                void loadHerdData().then(setHerd)
              } catch (e) {
                notifyError(errorText(e))
                throw e
              }
            }}
          />
        )
      })()}

      {exportOnly && (() => {
        const col = columns.find((c) => c.key === exportOnly)
        if (!col) return null
        return <GroupEditModal name={col.title} title={col.id ? undefined : col.title} exportBox={exportBox(col)} onClose={() => setExportOnly(null)} />
      })()}

      {showLegend && <CardLegend species={species} mode={cardMode} onClose={() => setShowLegend(false)} />}

      {showColumns && (
        <Modal title="Spalten" onClose={() => setShowColumns(false)}>
          <div className="mb-2 flex gap-2">
            <button type="button" onClick={() => setAllCollapsed(true)} className="min-h-11 flex-1 rounded-lg border-2 border-gray-300 px-2 text-sm font-semibold">
              Alle einklappen
            </button>
            <button type="button" onClick={() => setAllCollapsed(false)} className="min-h-11 flex-1 rounded-lg border-2 border-gray-300 px-2 text-sm font-semibold">
              Alle ausklappen
            </button>
          </div>
          <p className="mb-2 text-xs text-gray-600">Reihenfolge: am Griff ⠿ im Spaltenkopf ziehen. Eingeklappte Spalten nebeneinander stehen gestapelt in einer Spur.</p>
          <ul className="space-y-1">
            {columns.map((c) => (
              <li key={c.key}>
                <label className="flex min-h-11 items-center gap-3">
                  <input type="checkbox" className="h-5 w-5" checked={!hidden.has(c.key)} onChange={() => setHiddenCols(toggle(hidden, c.key))} />
                  <span>
                    {c.kind === 'list' ? '🔖 ' : ''}
                    {c.title}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </Modal>
      )}

      {confirming && herd && refs && (
        <ConfirmDraft
          draft={draft}
          current={current}
          herd={herd}
          refs={refs}
          groupName={groupName}
          cardById={cardById}
          lambsByDam={lambsByDam}
          lambWord={lambWord}
          onClose={() => setConfirming(false)}
          onDone={(what) => {
            setConfirming(false)
            setDraft({})
            setSelected(new Set())
            notifySuccess(`${what} gezügelt`)
            void loadHerdData().then(setHerd)
          }}
        />
      )}
    </div>
  )
}

/** Summen oben in einer Spalte (Σ Summen: Kennzahlen und Zeitraum wählen): Schlachtwert mit Kategorien zum Aufklappen,
 * Milch und Futter im gewählten Zeitraum. Eine Schätzung. */
function ColumnTotals({
  list,
  totals,
  sheep,
  meatAll,
  windowById,
  transport,
}: {
  list: BoardCard[]
  totals: ColumnTotalsSettings
  sheep: boolean
  meatAll: ReadonlyMap<string, MeatValue | null>
  windowById: ReadonlyMap<string, MilkFeedWindow>
  transport: ReadonlyMap<string, TransportAnimal> | null | undefined
}) {
  const [meatOpen, setMeatOpen] = useState(false)
  const fr = (v: number) => Math.round(v).toLocaleString('de-CH')
  const kg = (v: number) => (v < 100 ? v.toFixed(1) : Math.round(v).toLocaleString('de-CH'))
  const rows: { icon: string; label: string; value: string; note?: string }[] = []
  const w = list.map((c) => windowById.get(c.id)).filter((x): x is MilkFeedWindow => !!x)
  const period = periodLabel(totals.days)
  if (totals.milk && w.length) {
    const unknown = w.filter((x) => x.milkUnknown).length
    rows.push({ icon: '🥛', label: `Milch ${period}`, value: `${kg(w.reduce((t, x) => t + x.milkKg, 0))} kg ≈ ${fr(w.reduce((t, x) => t + x.milkValue, 0))} Fr.`, note: unknown ? `${unknown} ohne aktuelle Wägung` : undefined })
  }
  if (totals.feed && w.length) {
    rows.push({ icon: '🌾', label: `Futter ${period}`, value: `${kg(w.reduce((t, x) => t + x.feedKg, 0))} kg ≈ ${fr(w.reduce((t, x) => t + x.feedCost, 0))} Fr.` })
  }
  if (totals.transport && transport) {
    const t = transportSummary(list.map((c) => transport.get(c.id)).filter((a): a is TransportAnimal => !!a))
    if (t.counted > 0) rows.push({ icon: '🚚', label: 'Transport', value: `mind. ${t.m2.toFixed(2).replace(/\.?0+$/, '')} m²`, note: t.estimated ? `${t.estimated} Gewichte geschätzt` : undefined })
  }
  const meat = totals.meat ? sumMeat(list.map((c) => meatAll.get(c.id) ?? null)) : null
  if (rows.length === 0 && !meat) return null
  const bandTotal = meat ? MEAT_BANDS.reduce((t, b) => t + Math.max(0, meat.byBand[b].net), 0) : 0
  const used = meat ? MEAT_BANDS.filter((b) => meat.byBand[b].n > 0) : []
  return (
    <div className="mb-1.5 rounded-lg bg-white px-2 py-1.5 text-xs sm:mb-2" aria-label="Summen der Spalte" title="Summen über alle Tiere dieser Spalte (Σ Summen: Kennzahlen und Zeitraum wählen). Eine Schätzung.">
      {meat && (
        <div className="mb-0.5">
          <button type="button" onClick={() => setMeatOpen((v) => !v)} aria-expanded={meatOpen} className="-my-1 flex min-h-10 w-full items-center gap-2 text-left">
            <span className="text-gray-600">
              <span aria-hidden>🥩</span> Schlachtwert
            </span>
            {bandTotal > 0 && (
              <span role="img" aria-label={`nach Kategorie: ${used.map((b) => `${MEAT_BAND_LABEL[b]} ${meat.byBand[b].n}`).join(', ')}`} className="flex h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-gray-100">
                {used.map((b) => (
                  <span key={b} className={`${MEAT_BAND_BAR[b]} h-full`} style={{ width: `${(Math.max(0, meat.byBand[b].net) / bandTotal) * 100}%` }} />
                ))}
              </span>
            )}
            <span className="ml-auto shrink-0 font-semibold tabular-nums text-gray-900">≈ {fr(meat.net)} Fr.</span>
            <span className="shrink-0 text-gray-500" aria-hidden>{meatOpen ? '▴' : '▾'}</span>
          </button>
          {meatOpen && (
            <div className="mt-1 rounded bg-emerald-50 px-1.5 py-1 text-emerald-950">
              <ul className="space-y-0.5">
                {used.map((b) => (
                  <li key={b} className="flex items-center gap-1.5">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${MEAT_BAND_BAR[b]}`} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{MEAT_BAND_LABEL[b]}</span>
                    <span className="tabular-nums">{meat.byBand[b].n} · {fr(meat.byBand[b].net)} Fr.</span>
                  </li>
                ))}
              </ul>
              <div className="mt-0.5 text-[0.73rem] text-emerald-900">
                {meat.unknown > 0 ? `${meat.unknown} ohne Geburtsdatum · ` : ''}vor Abzügen {fr(meat.gross)} Fr.
              </div>
            </div>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <dl className="space-y-0.5">
          {rows.map((r) => (
            <div key={r.label} className="flex items-baseline justify-between gap-2">
              <dt className="text-gray-600">
                <span aria-hidden>{r.icon}</span> {r.label}
              </dt>
              <dd className="text-right font-semibold tabular-nums text-gray-900">
                {r.value}
                {r.note && <span className="block text-[0.73rem] font-normal text-amber-800">{r.note}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

function ColumnCard({
  card,
  col,
  moduleKey,
  today,
  result,
  selected,
  expanded,
  pendingTo,
  canDrag,
  onSelect,
  onOpen,
  onToggle,
  summarySource,
  autoField,
  onUndoDraft,
  onRemoveFromList,
  groupChoices,
  onMoveToGroup,
  meat,
  milkFeed,
  lastMilk,
  lambValue,
  lamb,
  milkPoints,
  milkFeedSettings,
  gainLimits,
  meatLimits,
  fields,
  verdict,
  money,
  pointerDown,
  onChoice,
  onCarcass,
}: {
  onChoice?: () => void
  onCarcass?: (kind: 'chtax' | 'gewicht') => void
  card: BoardCard
  col: BoardColumn
  moduleKey: string
  today: string
  result: FilterResult | undefined
  selected: boolean
  expanded: boolean
  pendingTo: string | null
  canDrag: boolean
  onSelect: () => void
  onOpen: () => void
  onToggle?: () => void
  /** Kurzfassung statt Kartenfelder (null = Felder) */
  summarySource: CardSummarySource | null
  /** sortierter Wert: steht auch auf der Kurzfassung */
  autoField: CardFieldKey | null
  onUndoDraft: () => void
  onRemoveFromList?: () => void
  groupChoices?: { id: string | null; name: string }[]
  onMoveToGroup?: (groupId: string | null) => void
  meat?: MeatValue | null
  milkFeed?: MilkFeed | null
  lastMilk?: MilkSample | null
  lambValue?: CardLambValue | null
  lamb?: Lamb | null
  milkPoints?: MilkCurvePoint[]
  /** Werte «Milch gegen Futter» der Gruppe dieser Karte (Tooltip wie die Rechnung) */
  milkFeedSettings?: MilkFeedSettings
  gainLimits?: GainLimits
  /** Grenzen im Balken (feste Skala) */
  meatLimits?: MeatLimit[]
  fields?: CardFieldKey[]
  verdict?: VerdictResult | null
  money?: ReturnType<typeof moneyBalance>
  pointerDown: (cardId: string, handle: boolean) => (e: React.PointerEvent) => void
}) {
  void col
  const summary = useCardSummary(summarySource)
  const shownFields = !summarySource ? fields : autoField && !(autoField === 'weight' && summary?.showsWeight) ? [autoField] : []
  return (
    <BoardCardView
      card={card}
      moduleKey={moduleKey}
      today={today}
      colors={result?.colors ?? []}
      filterNames={result?.names ?? []}
      selected={selected}
      expanded={expanded}
      pendingTo={pendingTo}
      canDrag={canDrag}
      onSelect={onSelect}
      onOpen={onOpen}
      onToggle={onToggle}
      summary={summary}
      onUndoDraft={pendingTo ? onUndoDraft : undefined}
      onRemoveFromList={onRemoveFromList}
      groupChoices={groupChoices}
      onMoveToGroup={onMoveToGroup}
      meat={summarySource ? null : meat}
      milkFeed={milkFeed}
      lastMilk={lastMilk ?? null}
      lambValue={lambValue ?? null}
      lamb={lamb ?? null}
      milkPoints={milkPoints}
      gainLimits={gainLimits}
      milkFeedSettings={milkFeedSettings}
      meatLimits={meatLimits}
      fields={shownFields}
      verdict={verdict ?? null}
      money={money ?? null}
      onChoice={onChoice}
      onCarcass={onCarcass}
      onDragCard={pointerDown(card.id, false)}
      onDragHandle={pointerDown(card.id, true)}
    />
  )
}

/** Auswahl mehrerer Karten: ohne Ziehen in eine Gruppe (Entwurf) oder auf eine Merkliste. */
function SelectionBar({
  count,
  groups,
  lists,
  canMove,
  lambWord,
  withLambs,
  onWithLambs,
  lambPlan,
  onDraft,
  onList,
  onNewGroup,
  onNewList,
  onClear,
}: {
  count: number
  groups: { id: string; name: string }[]
  lists: { id: string; name: string }[]
  canMove: boolean
  lambWord: { one: string; many: string; with: string }
  withLambs: boolean
  onWithLambs: (on: boolean) => void
  /** mitgenommene Lämmer; ohne Ziel (`undefined`) ohne Abgleich mit der Zielgruppe */
  lambPlan: (target?: string | null) => LambsAlong
  onDraft: (target: string | null) => void
  onList: (listId: string) => void
  onNewGroup: (name: string) => void
  onNewList: (name: string) => void
  onClear: () => void
}) {
  const [group, setGroup] = useState('')
  const [list, setList] = useState('')
  const plan = lambPlan(group ? (group === 'none' ? null : group) : undefined)
  const along = withLambs ? plan.ids.length : 0
  const lambCount = (n: number) => `${n} ${n === 1 ? lambWord.one : lambWord.many}`
  return (
    <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-xl border-2 border-brand-700 bg-white p-2 text-sm shadow-lg" role="region" aria-label="Auswahl">
      <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-brand-700 px-3 font-semibold text-white" aria-live="polite">
        <span aria-hidden>✓</span> {count} {count === 1 ? 'Tier' : 'Tiere'} gewählt
        {along > 0 && <span> + {lambCount(along)}</span>}
      </span>
      {canMove && plan.dams > 0 && (
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-brand-700 px-3 font-medium text-brand-800">
          <input type="checkbox" className="h-5 w-5" checked={withLambs} onChange={(e) => onWithLambs(e.target.checked)} />
          <span>
            {lambWord.with}
            {withLambs && <span className="font-normal text-gray-700"> ({plan.ids.length ? `${lambCount(plan.ids.length)} mit Ohrmarke` : `keine weiteren mit Ohrmarke`})</span>}
          </span>
        </label>
      )}
      {canMove && withLambs && plan.untagged > 0 && (
        <span className="basis-full text-xs text-amber-800">{plan.untagged} ohne Ohrmarke: in den Tiergruppen als Anzahl ohne Nummer von Hand anpassen.</span>
      )}
      {canMove && (
        <span className="flex items-center gap-1">
          <SearchPick
            className="w-52"
            label="In Gruppe verschieben"
            placeholder="Gruppe wählen…"
            items={[...groups.map((g) => ({ id: g.id, label: g.name })), { id: 'none', label: 'Ohne Gruppe' }]}
            value={group}
            onChange={setGroup}
            onCreate={onNewGroup}
            createLabel="als neue Gruppe anlegen"
          />
          <button type="button" disabled={!group} onClick={() => onDraft(group === 'none' ? null : group)} className="min-h-11 rounded-lg bg-brand-700 px-3 font-medium text-white disabled:opacity-50">
            In Entwurf
          </button>
        </span>
      )}
      <span className="flex items-center gap-1">
        <SearchPick
          className="w-52"
          label="Auf Merkliste setzen"
          placeholder="Merkliste wählen…"
          items={lists.map((l) => ({ id: l.id, label: l.name }))}
          value={list}
          onChange={setList}
          onCreate={onNewList}
          createLabel="als neue Merkliste anlegen"
        />
        <button type="button" disabled={!list} onClick={() => onList(list)} className="min-h-11 rounded-lg border border-brand-700 px-3 font-medium text-brand-700 disabled:opacity-50">
          Auf Liste
        </button>
      </span>
      <button type="button" onClick={onClear} className="ml-auto min-h-11 rounded-lg border border-gray-300 px-3 text-gray-800 active:bg-gray-100">
        ✕ Auswahl aufheben
      </button>
    </div>
  )
}

/** Entwurf prüfen, Datum wählen, dann schreiben. Erst hier finden die Gruppenwechsel statt. */
function ConfirmDraft({
  draft,
  current,
  herd,
  refs,
  groupName,
  cardById,
  lambsByDam,
  lambWord,
  onClose,
  onDone,
}: {
  draft: DraftMoves
  current: ReadonlyMap<string, string | null>
  herd: HerdData
  refs: AnimalRef[]
  groupName: (id: string | null) => string
  cardById: Map<string, BoardCard>
  lambsByDam: ReadonlyMap<string, DamLambs>
  lambWord: { one: string; many: string }
  onClose: () => void
  /** `what`: «3 Tiere und 2 Lämmer» */
  onDone: (what: string) => void
}) {
  const [date, setDate] = useState(localTodayIso())
  const [dryOff, setDryOff] = useState(false)
  const [busy, setBusy] = useState(false)
  const lines = useMemo(() => summarizeDraft(draft, current, groupName), [draft, current, groupName])
  const total = draftSize(draft)
  const milking = (id: string | null) => !!herd.groups.find((g) => g.id === id)?.milking
  const short = (id: string) => {
    const c = cardById.get(id)
    return c ? animalText({ lauf_nr: c.laufNr, ear_tag: c.earTag }) : id.slice(0, 6)
  }
  // saugende Lämmer als solche zeigen: «4501 (Lamm bei 123)»
  const damOf = useMemo(() => {
    const m = new Map<string, string>()
    for (const [dam, l] of lambsByDam) for (const id of l.ids) m.set(id, dam)
    return m
  }, [lambsByDam])
  const label = (id: string) => {
    const dam = damOf.get(id)
    return dam ? `${short(id)} (${lambWord.one} bei ${short(dam)})` : short(id)
  }
  // Mütter im Entwurf mit saugenden Lämmern ohne Ohrmarke: die Anzahl ohne Nummer passt der Wechsel nicht an
  const untagged = Object.keys(draft).reduce((n, id) => n + (lambsByDam.get(id)?.untagged ?? 0), 0)
  // aus einer Melkgruppe in eine andere Gruppe: Trockenstellen anbieten (nie für saugende Lämmer)
  const dryable = lines.filter((l) => milking(l.from) && !milking(l.to)).reduce((n, l) => n + l.ids.filter((id) => !damOf.has(id)).length, 0)
  // Saugende Lämmer mit Ohrmarke ziehen beim Wechsel in eine Gruppe von selbst mit (lib/herds moveAnimals), wenn sie
  // bei der Mutter oder in keiner Gruppe stehen und nicht selbst im Entwurf sind — hier die Vorschau dazu
  const along = useMemo(() => {
    const moves = Object.entries(draft)
      .filter((e): e is [string, string] => e[1] != null)
      .map(([animalId, toGroupId]) => ({ animalId, toGroupId }))
    const companions = companionsByDam(moves.map((m) => m.animalId), lambsByDam, refs)
    return planCompanions({ members: herd.members, moves, companions, date, exclude: Object.keys(draft) }).move
  }, [draft, herd, refs, lambsByDam, date])
  // saugende Lämmer, die ohne Mutter in eine Absetzgruppe kommen (z.B. Lämmerbucht): Absetzen vorschlagen
  const weanMoves = useMemo(() => {
    const byId = new Map(refs.map((r) => [r.id, r]))
    return Object.entries(draft).flatMap(([id, to]) => {
      const animal = byId.get(id)
      const toGroup = herd.groups.find((g) => g.id === to)
      return animal && toGroup ? [{ animal, toGroup }] : []
    })
  }, [draft, refs, herd])
  const wean = useWeanOffer(herd.members, weanMoves, date)
  const lambCount = (n: number) => `${n} ${n === 1 ? lambWord.one : lambWord.many}`

  async function run() {
    setBusy(true)
    try {
      const refById = new Map(refs.map((r) => [r.id, r]))
      // im Entwurf eigens zugeteilte Tiere ziehen nicht zusätzlich als Lämmer ihrer Mutter mit
      const exclude = Object.keys(draft)
      let young = 0
      const what = () => `${total} ${total === 1 ? 'Tier' : 'Tiere'}${young ? ` und ${lambCount(young)}` : ''}`
      await undoAction(() => `Gruppenwechsel (${what()})`, async () => {
        for (const [to, ids] of groupByTarget(draft)) {
          if (to == null) {
            const memberIds = herd.members.filter((m) => ids.includes(m.animal_id) && (m.to_date == null || m.to_date >= date)).map((m) => m.id)
            await removeMembers(herd, memberIds, date)
            continue
          }
          const toGroup = herd.groups.find((g) => g.id === to)
          if (!toGroup) throw new Error('Zielgruppe nicht mehr vorhanden')
          const animals = ids.map((id) => refById.get(id)).filter((a): a is AnimalRef => !!a)
          // Trockenstellen nur für Tiere, die aus einer Melkgruppe kommen
          const dry = dryOff && !toGroup.milking ? animals.filter((a) => milking(current.get(a.id) ?? null) && !damOf.has(a.id)) : []
          const dryIds = new Set(dry.map((a) => a.id))
          const rest = animals.filter((a) => !dryIds.has(a.id))
          if (dry.length) young += (await moveAnimals(herd, { toGroup, fromGroup: null, date, animals: dry, counts: {}, dryOff: true, exclude })).companions.length
          if (rest.length) young += (await moveAnimals(herd, { toGroup, fromGroup: null, date, animals: rest, counts: {}, dryOff: false, exclude })).companions.length
        }
        await wean.save()
      })
      onDone(what())
    } catch (e) {
      notifyError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <Modal title="Gruppenwechsel bestätigen" onClose={onClose} onSubmit={() => void run()}>
      <div className="space-y-3 text-sm">
        <ul className="space-y-2">
          {lines.map((l) => (
            <li key={`${l.from}>${l.to}`} className="rounded-lg bg-gray-50 p-2">
              <div className="font-semibold text-gray-900">
                {l.ids.length} {l.ids.length === 1 ? 'Tier' : 'Tiere'}: {groupName(l.from)} → {groupName(l.to)}
              </div>
              <div className="text-xs text-gray-600">{l.ids.map(label).join(', ')}</div>
            </li>
          ))}
        </ul>
        {along.length > 0 && (
          <p className="rounded-lg bg-brand-50 p-2 text-xs text-gray-800">
            <b>+ {lambCount(along.length)}</b> {along.length === 1 ? 'zieht' : 'ziehen'} mit der Mutter mit (saugend, bisher bei ihr oder ohne Gruppe):{' '}
            {along.map((c) => `${short(c.animal.id)} (bei ${short(c.damId)})`).join(', ')}
          </p>
        )}
        {untagged > 0 && (
          <p className="text-xs text-amber-800">
            Bei den Müttern {untagged} {untagged === 1 ? lambWord.one : lambWord.many} ohne Ohrmarke: in den Tiergruppen als Anzahl ohne Nummer von Hand anpassen.
          </p>
        )}
        <label className="flex items-center gap-2">
          <span className="font-medium text-gray-700">Gültig ab</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="min-h-11 rounded-lg border border-gray-300 px-2" />
        </label>
        <p className="text-xs text-gray-600">Die bisherige Gruppe endet am Vortag, der Verlauf bleibt erhalten. «Rückgängig» nimmt den ganzen Wechsel zurück.</p>
        <WeanOffer offer={wean} />
        {dryable > 0 && (
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1 h-5 w-5" checked={dryOff} onChange={(e) => setDryOff(e.target.checked)} />
            <span>
              {dryable} {dryable === 1 ? 'Tier' : 'Tiere'} aus einer Melkgruppe: ab diesem Datum trockenstellen
            </span>
          </label>
        )}
        <div className="flex gap-2">
          <button type="button" disabled={busy || !date} onClick={() => void run()} className="min-h-12 flex-1 rounded-lg bg-brand-700 px-4 font-semibold text-white disabled:opacity-50">
            {busy ? 'speichert …' : `Ab ${fmtDate(date)} bestätigen`}
          </button>
          <button type="button" onClick={onClose} className="min-h-12 rounded-lg border border-gray-300 px-4">
            Zurück
          </button>
        </div>
      </div>
    </Modal>
  )
}

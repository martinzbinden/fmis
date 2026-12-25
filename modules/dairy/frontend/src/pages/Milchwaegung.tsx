import { isDrySql } from '../lib/dryOff'
import { Link } from 'react-router-dom'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PGlite } from '@electric-sql/pglite'
import { API_URL, getToken } from '@fmis/core/auth'
import AnimalOption from '@fmis/core/AnimalOption'
import { useHasPermission } from '@fmis/core/AuthContext'
import { useQuery } from '../hooks/useQuery'
import { useDb } from '@fmis/core/DbContext'
import { upsertRow, softDeleteRow, notifyDataChanged } from '../db/write'
import { SYNC_TABLES } from '../db/tables'
import { getDairySyncClient } from '../db/sync'
import { fmtDate, fmtDateTime, isoDate } from '../lib/format'
import { speciesOf, speciesTerms } from '../lib/species'
import { usePageSettings } from '@fmis/core/pageSettings'
import Modal from '@fmis/core/Modal'
import { INT_KEYS, readMilkingSettings, saveMilkingSettings, useMilkingSettings, type MilkingNumKey, type MilkingSettings } from '../lib/milkingSettings'
import { bumpDraft, cancelEntry, confirmEntry, fmtKg, kgOf, pendingSave, setDraft, startEdit as startEntryEdit, syncEntry, tapRow, type MilkEntryState } from '../lib/milkEntry'
import MilkEntryBar from '../components/MilkEntryBar'
import type { Animal, MilkingBank, MilkingSlot } from '../types'
import { animalText, earTagEndsWith, earTagProblem, shortEarTag } from '@fmis/core/earTag'
import { tierInfoPath } from '../lib/animalLinks'
import { inTransaction } from '../db/transaction'
import { notSupersededSql } from '../lib/journal'
import { MILK_UNTIL_SQL } from '../lib/treatments'
import NumberInput from '@fmis/core/NumberInput'
import { activeLists, alertSummary, earTagParts, GONE_COLOR, highlightColors, highlightLegend, highlightMap, lastMilk, loadMilkHistory, newAlerts, type HighlightColor, type MilkDay } from '../lib/milkHighlight'
import { loadWatchlists, removeEntry, type Watchlist, type WatchlistEntry } from '../lib/watchlists'
import { directStatus, isBusy, isUnreachable, quality, readerStatus, type SessionState } from '../lib/milkReader'
import { useDirectMilking } from '../hooks/useDirectMilking'
import { bluetoothSupported, useReaderWay, WAY_LABEL } from '@fmis/core/directReader/choice'
import { directReader, useDirectState } from '@fmis/core/directReader/connection'
import { TagReaderWayButton } from '@fmis/core/TagReaderButton'
import DirectReaderRow from '../components/DirectReaderRow'
import DeviceGroupsDialog, { ListDownIcon } from '../components/DeviceGroupsDialog'
import { daySummary, daySummaryText, deleteMilkDay } from '../lib/milkDayDelete'
import MilkTip from '../components/MilkTip'
import LactationSpark from '../components/LactationSpark'
import ChartTip, { type ChartTipData } from '@fmis/core/ChartTip'
import { sparkTip } from '../lib/cardInfo'
import { LitterLambs } from '../components/NursingLambs'
import { lactationDataStamp, lambsGone, lambsGoneText, LAMBS_GONE_DAYS, litterText, loadLactationBars, loadLitters, type LactationBars, type LambsGone, type LitterInfo } from '../lib/milkRowInfo'
import HoldButton from '../components/HoldButton'
import { lightText, milkLight, skipsWeighing, type Light, type LightRules, type MilkLight } from '../lib/milkLight'
import { DEFAULT_MILK_RULES, groupMilkRules, sameMilkRules, type MilkRules } from '@fmis/tiere/lib/milkRules'
import MilkRulesEditor from '../components/MilkRulesEditor'
import { WatchlistPicker } from '../components/AnimalWarnings'
import { undoAction, useOnUndo } from '@fmis/core/undo'
import { openPanel } from '@fmis/core/headerPanel'
import { errorText, notify, notifyError, notifySuccess } from '@fmis/core/toast'
import { animalProvider, refreshHerdData } from '@fmis/core/animals'
import { loadHerdData, memberAt, moveAnimals, type HerdData } from '@fmis/tiere/lib/herds'
import { andYoung } from '@fmis/tiere/lib/companions'
import PageTitle from '@fmis/core/PageTitle'
import { useSoftSnap } from '@fmis/core/useSoftSnap'
import MilkDayStats from '../components/MilkDayStats'
import { draftScope } from '@fmis/core/drafts'
import { useDraft } from '@fmis/core/useDraft'
import DraftBar from '@fmis/core/DraftBar'
import { MILK_DRAFT_VERSION, milkDraftEmpty, milkDraftOf, restoreMilkDraft, type MilkDraft } from '../lib/milkDraft'

/** Manuell dürfen ausnahmsweise so viele Tiere über die Plätze der Bank hinaus aufgenommen werden. */
const MANUAL_EXTRA = 2
/** Abruf neuer Lesungen vom Gerät, solange die offene Bank freie Plätze hat (ohne Live-Verbindung). */
const AUTO_FETCH_MS = 10_000

interface ReaderEvent {
  seq: number
  kind: 'milking_banks' | 'milking_slots'
  row: Record<string, unknown>
}

/** Zeile aus einem SSE-Event direkt in pglite eintragen — dieselbe
 * Last-write-wins-Regel wie der Sync-Pull, der dieselbe Zeile später
 * nochmals bringt (dann ein No-op). */
async function applyReaderEvent(pg: PGlite, ev: ReaderEvent): Promise<void> {
  const columns = SYNC_TABLES[ev.kind] as readonly string[]
  const colList = columns.map((c) => `"${c}"`).join(', ')
  const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ')
  const setClause = columns.filter((c) => c !== 'id').map((c) => `"${c}" = excluded."${c}"`).join(', ')
  await pg.query(
    `insert into "${ev.kind}" (${colList}) values (${placeholders})
     on conflict (id) do update set ${setClause} where "${ev.kind}".updated_at < excluded.updated_at`,
    columns.map((c) => ev.row[c] ?? null),
  )
}

interface SlotRow extends MilkingSlot {
  animal: Animal | null
  /** Letzter Tag einer offenen Milch-Absetzfrist (Tierjournal, Behandlung). */
  withdrawalUntil: string | null
  /** letzte Ablammung/Abkalbung bis zum Tag der Wägung (für die Tage in Laktation) */
  lastBirth: string | null
  /** am Tag der Wägung trockengestellt */
  dry: boolean
}

interface BankWithSlots {
  bank: MilkingBank
  slots: SlotRow[]
}

async function loadBanks(pg: PGlite, date: string): Promise<BankWithSlots[]> {
  const { rows: banks } = await pg.query<MilkingBank>(
    'select * from milking_banks where session_date = $1 and deleted_at is null order by bank_number',
    [date],
  )
  if (banks.length === 0) return []
  const { rows: slots } = await pg.query<
    MilkingSlot & { a_id: string | null; a_name: string | null; a_lauf_nr: string | null; a_ear_tag: string | null; withdrawal_until: unknown; last_birth: unknown; dry: boolean }
  >(
    `select s.*, a.id as a_id, a.name as a_name, a.lauf_nr as a_lauf_nr, a.ear_tag as a_ear_tag,
       (select max(${MILK_UNTIL_SQL}) from animal_journal j
         where j.animal_id = s.animal_id and j.deleted_at is null and ${notSupersededSql('j')}) as withdrawal_until,
       c.last_birth,
       exists (select 1 from animal_journal j where j.animal_id = s.animal_id and j.deleted_at is null and j.category = 'trocken' and ${notSupersededSql('j')}
         and j.entry_date <= $2 and j.entry_date >= coalesce(c.last_birth, date '1900-01-01')) as dry
     from milking_slots s left join animals a on a.id = s.animal_id
     left join lateral (select greatest(
         (select max(b.birth_date) from births b where b.dam_id = s.animal_id and b.birth_date <= $2 and b.deleted_at is null),
         (select max(l.calving_date) from lactations l where l.animal_id = s.animal_id and l.calving_date <= $2 and l.deleted_at is null),
         (select max(t.calving_date) from milk_tests t where t.animal_id = s.animal_id and t.calving_date <= $2 and t.deleted_at is null)
       ) as last_birth) c on true
     where s.bank_id = any($1) and s.deleted_at is null order by s.position`,
    [banks.map((b) => b.id), date],
  )
  return banks.map((bank) => ({
    bank,
    slots: slots
      .filter((s) => s.bank_id === bank.id)
      .map((s) => ({
        ...s,
        animal: s.a_id ? ({ id: s.a_id, name: s.a_name, lauf_nr: s.a_lauf_nr, ear_tag: s.a_ear_tag } as Animal) : null,
        withdrawalUntil: isoDate(s.withdrawal_until),
        lastBirth: isoDate(s.last_birth),
        dry: !!s.dry,
      })),
  }))
}

/** Frühere Wägungen: je Tag Anzahl Tiere und gewogene Milch (kg), neueste zuerst. */
async function loadPastDays(pg: PGlite): Promise<{ date: string; animals: number; kg: number | null }[]> {
  const { rows } = await pg.query<{ session_date: unknown; animals: number; kg: number | string | null }>(
    `select b.session_date, count(distinct s.animal_id)::int as animals, sum(s.milk_kg) as kg
     from milking_banks b join milking_slots s on s.bank_id = b.id and s.deleted_at is null
     where b.deleted_at is null
     group by b.session_date order by b.session_date desc limit 60`,
  )
  return rows.map((r) => ({ date: isoDate(r.session_date)!, animals: Number(r.animals), kg: r.kg == null ? null : Number(r.kg) }))
}

// Frist: sonst bleibt bei hängender Verbindung der automatische Abruf für immer stehen (er wartet auf die Antwort)
const API_TIMEOUT_MS = 45_000

async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(API_TIMEOUT_MS) : undefined
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  }).catch((err: unknown) => {
    if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) throw new Error(`keine Antwort innert ${API_TIMEOUT_MS / 1000} s`)
    throw err
  })
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { detail?: string } | null
    throw new Error(data?.detail ?? `Fehler (${res.status})`)
  }
  return (await res.json()) as T
}

/**
 * Milchwägung: die Tiere laufen der Reihe nach am Lesegerät vorbei, der
 * Server (backend/app/reader.py) schreibt jede Lesung als Slot in die
 * offene Bank (Melkstand-Durchgang, z.B. 12 Plätze). Diese Seite zeigt die
 * Bänke des Tages aus pglite, lauscht per SSE auf Änderungen und stösst
 * dann sofort einen Sync-Pull an. Gewogen-Häkchen, Notizen und Umsortieren
 * schreibt der Client per Sync. Auf dem direkten Weg zum Gerät (Bluetooth, WLAN
 * direkt) nimmt die Seite selbst auf, ohne Server: hooks/useDirectMilking.ts.
 */
export default function Milchwaegung({ moduleKey }: { moduleKey: string }) {
  const terms = speciesTerms(moduleKey)
  const pg = useDb()
  const syncClient = getDairySyncClient(moduleKey)
  const canWrite = useHasPermission(`${moduleKey}:milk:write`)
  // Lokales Datum (nicht UTC wie todayIso) — beim Abendmelken sonst falscher Tag.
  const [date, setDate] = useState(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  const { data, refresh } = useQuery((db) => loadBanks(db, date), [date])
  const { data: pastDays } = useQuery(loadPastDays, [])
  const [readerEnabled, setReaderEnabled] = useState<boolean | null>(null)
  const [session, setSession] = useState<SessionState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const species = speciesOf(moduleKey)
  const milking = useMilkingSettings(moduleKey, species)
  const capacity = milking.capacity
  // Weg zum Lesegerät (je Handy): über den Server («Hofnetz») oder direkt. Direkt nimmt diese Seite selbst auf, auch ohne Netz.
  const way = useReaderWay()
  const direct = way !== 'server' && canWrite
  // Server nicht erreichbar, «Ohne Hofnetz weiter» gewählt: die zuletzt gemeldete Sitzung zählt nicht mehr
  const [stopFailed, setStopFailed] = useState(false)
  const [ignoreSession, setIgnoreSession] = useState(false)
  const serverActive = !!session?.active && !(direct && ignoreSession)
  const directState = useDirectState()
  const live = useDirectMilking(pg, direct && !serverActive, { date, capacity })
  // Einstellungen im Profil-Menü (Eintrag «Einstellungen») (Schrittweite, Sprung beim Gedrückthalten, Plätze je Bank)
  // Merklisten nur lesen (Hervorheben der Mütter, z.B. nach dem Absetzen)
  const { data: watch } = useQuery(loadWatchlists, [])
  const watchLists = watch?.lists
  // Tiergruppen (Modul tiere) für die Wägeregeln je Gruppe (lib/milkRules.ts, Ampel): undefined = lädt noch,
  // null = nicht lesbar oder Laden gescheitert → Vorgaben, die Seite läuft normal weiter
  const canReadHerds = useHasPermission('tiere:herden:read')
  const [herd, setHerd] = useState<HerdData | null | undefined>(undefined)
  const reloadHerd = useCallback(() => {
    if (!canReadHerds) return Promise.resolve(setHerd(null))
    return loadHerdData(undefined, false)
      .then(setHerd)
      .catch((e) => {
        console.error('Tiergruppen', e)
        setHerd(null)
      })
  }, [canReadHerds])
  useEffect(() => {
    if (!canReadHerds) {
      setHerd(null)
      return
    }
    let live = true
    const load = () =>
      loadHerdData(undefined, false)
        .then((d) => live && setHerd(d))
        .catch((e) => {
          console.error('Tiergruppen', e)
          if (live) setHerd(null)
        })
    void load()
      .then(() => refreshHerdData())
      .then((fresh) => fresh && live && load())
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [canReadHerds])
  // «Rückgängig» kann Gruppen oder ihre Regeln zurücknehmen: neu lesen
  useOnUndo(() => void reloadHerd())
  usePageSettings(
    { title: 'Milchwägung', render: () => <MilkingSettingsPanel moduleKey={moduleKey} species={species} lists={watchLists ?? []} herd={herd} onRulesSaved={() => void reloadHerd()} /> },
    [moduleKey, species, watchLists, herd, reloadHerd],
  )
  const [editDate, setEditDate] = useState(false)
  const [showGuide, setShowGuide] = useState(false)
  const bankRef = useRef<HTMLElement | null>(null)
  const scrolledToBank = useRef(false)
  const [manualInput, setManualInput] = useState('')
  // Platz in der offenen Bank für die manuelle Aufnahme (leer = nächster freier): für Tiere, deren Ohrmarke nicht gelesen wurde
  const [manualPlace, setManualPlace] = useState('')
  // nach dem Aufnehmen bleibt der Cursor im Feld für das nächste Tier
  const manualRef = useRef<HTMLInputElement>(null)
  // Zahlentastatur (Laufnummer, Ohrmarke); «ABC» für Namen
  const [abc, setAbc] = useState(false)
  const [suggestIdx, setSuggestIdx] = useState(0)
  const [suggestOpen, setSuggestOpen] = useState(false)
  // Alle aktiven, nicht trockengestellten Tiere für die Vorschlagsliste
  // (Laufnummer / Ohrmarke / Name) — siehe lib/dryOff.ts
  const { data: animalsData } = useQuery(
    (db) =>
      db
        .query<Animal>(
          `select * from animals a where a.deleted_at is null and a.status = 'aktiv' and not ${isDrySql('a')} order by a.lauf_nr nulls last, a.ear_tag`,
        )
        .then((r) => r.rows),
    [],
  )
  // Seitenwähler: gewählte Bank des Tages; null = der jeweils neuesten folgen (offene Bank)
  const [pickedBankId, setPickedBankId] = useState<string | null>(null)
  const [fetchNote, setFetchNote] = useState<string | null>(null)
  // letzter fehlgeschlagener Abruf vom Gerät (lang, nur in den Verbindungsdetails; die Zeile zeigt den kurzen Grund)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [showGroups, setShowGroups] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  // «Leser verbinden» braucht einen zweiten Tipp (steht neben dem Eingabefeld)
  const [confirmStart, setConfirmStart] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(t)
  }, [])
  const esRef = useRef<AbortController | null>(null)

  const banks = data ?? []
  const openBank = useMemo(() => [...banks].reverse().find((b) => !b.bank.closed_at) ?? null, [banks])
  const latestBank = banks.length > 0 ? banks[banks.length - 1] : null
  const currentBank = openBank ?? latestBank
  const shownBank = (pickedBankId && banks.find((b) => b.bank.id === pickedBankId)) || currentBank

  // Hervorheben (Einstellung «Hervorheben»): Plätze der gezeigten Bank mit Tieren gewählter Merklisten
  const slotLabel = (sl: SlotRow) => (sl.animal ? animalText(sl.animal) : shortEarTag(sl.ear_tag ?? ''))
  const activeHl = useMemo(() => activeLists(watch?.lists ?? [], milking.highlightLists), [watch, milking.highlightLists])
  const hlMap = useMemo(
    () => highlightMap(shownBank?.slots ?? [], watch?.lists ?? [], watch?.entries ?? [], milking.highlightLists),
    [shownBank, watch, milking.highlightLists],
  )
  const hlLegend = highlightLegend(shownBank?.slots ?? [], hlMap, activeHl)
  const hlColors = useMemo(() => highlightColors(activeHl), [activeHl])
  // letzte Wägung je Tier (Spalte «Letzte»): für alle Tiere der gezeigten Bank
  const bankAnimalIds = useMemo(() => [...new Set((shownBank?.slots ?? []).filter((x) => x.animal_id).map((x) => x.animal_id!))].sort(), [shownBank])
  const { data: milkHistory } = useQuery((db) => loadMilkHistory(db, bankAnimalIds, shownBank ? (isoDate(shownBank.bank.session_date) ?? date) : date), [bankAnimalIds.join(','), date, shownBank?.bank.session_date])
  // Spalte «Laktationen / Wurf»: Säulen nur bei neuen Milchprüfungen neu rechnen (Herdenvergleich), der Wurf folgt jeder Änderung
  const { data: lactStamp } = useQuery((db) => lactationDataStamp(db), [])
  const barsDb = useDb()
  const [bars, setBars] = useState<Map<string, LactationBars>>()
  useEffect(() => {
    if (!lactStamp) return
    let current = true
    loadLactationBars(barsDb)
      .then((b) => current && setBars(b))
      .catch((e) => console.error('Laktationen', e))
    return () => {
      current = false
    }
  }, [barsDb, lactStamp])
  const daySlots = banks.flatMap((b) => b.slots.map((sl) => ({ bank: b.bank.bank_number, slot: sl })))
  const dayAnimalIds = useMemo(() => [...new Set(daySlots.flatMap((x) => (x.slot.animal_id ? [x.slot.animal_id] : [])))].sort(), [daySlots])
  const { data: litters } = useQuery((db) => loadLitters(db, dayAnimalIds, date), [dayAnimalIds.join(','), date])
  // Stern «Lämmer weg» (Schafe): kommt von selbst aus den Absetzdaten, auf allen Geräten gleich
  const goneOf = useMemo(() => {
    const out = new Map<string, LambsGone>()
    if (species !== 'sheep') return out
    for (const sl of shownBank?.slots ?? []) {
      const g = sl.animal_id ? lambsGone(litters?.get(sl.animal_id), date) : null
      if (g) out.set(sl.id, g)
    }
    return out
  }, [shownBank, litters, date, species])
  const gonePlaces = (all: boolean) =>
    (shownBank?.slots ?? [])
      .filter((sl) => goneOf.get(sl.id)?.all === all)
      .map((sl) => sl.position)
      .sort((a, b) => a - b)
      .join(', ')
  const goneAll = gonePlaces(true)
  const gonePart = gonePlaces(false)
  // Wägeregeln je Tier: die seiner Tiergruppe am Tag der Wägung, ohne Gruppe (oder Gruppen nicht lesbar) die Vorgaben
  const rulesOf = useCallback(
    (animalId: string | null): MilkRules => {
      if (!herd || !animalId) return DEFAULT_MILK_RULES
      const m = memberAt(herd, animalId, date)
      return m ? groupMilkRules(herd.groups.find((g) => g.id === m.group_id)) : DEFAULT_MILK_RULES
    },
    [herd, date],
  )
  // Für die Anleitung: dieselben Regeln für alle Tiere des Tages? null = verschieden (oder noch keine Tiere)
  const dayRules = useMemo((): LightRules | null => {
    if (herd === undefined || dayAnimalIds.length === 0) return null
    const all = dayAnimalIds.map(rulesOf)
    return all.every((r) => sameMilkRules(r, all[0])) ? all[0] : null
  }, [herd, dayAnimalIds, rulesOf])
  // Ampel je Platz (lib/milkLight), für alle Bänke des Tages: auch Zähler und Abschluss lassen rote Tiere weg
  const lights = useMemo(() => {
    const out = new Map<string, MilkLight>()
    for (const { slot } of daySlots) {
      if (!slot.animal_id && !slot.no_weigh) continue
      const nursing = slot.animal_id ? (litters?.get(slot.animal_id)?.young.filter((y) => y === 'saugt').length ?? 0) : 0
      const day = slot.lastBirth ? Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${slot.lastBirth}T00:00:00Z`)) / 86_400_000) : null
      // bevor Würfe und Tiergruppen geladen sind, keine Farbe nach Laktationstag (sonst blinkt gelb vor rot auf)
      const ready = species === 'sheep' && !!litters && herd !== undefined
      const l = milkLight({ noWeigh: !!slot.no_weigh, dry: slot.dry, day, nursing }, ready ? rulesOf(slot.animal_id) : null)
      if (l) out.set(slot.id, l)
    }
    return out
  }, [daySlots, litters, date, species, herd, rulesOf])
  const skips = (sl: SlotRow) => skipsWeighing(sl.milk_kg, lights.get(sl.id))
  // Tier markieren (Merkliste): Dialog für diesen Platz
  const [markFor, setMarkFor] = useState<SlotRow | null>(null)
  const canMark = useHasPermission(`${moduleKey}:animals:write`)
  /** Frisch markiertes Tier gleich mit Stern zeigen: Liste hervorheben, aber keine Meldung für Tiere, die schon auf der Bank stehen */
  function marked(msg: string, listId: string) {
    for (const x of openBank?.slots ?? []) if (x.animal_id) alertSeen.current.add(`${openBank!.bank.id}|${x.animal_id}`)
    const cur = readMilkingSettings(moduleKey, species)
    if (!cur.highlightLists.includes(listId)) saveMilkingSettings(moduleKey, { ...cur, highlightLists: [...cur.highlightLists, listId] })
    setMarkFor(null)
    notifySuccess(msg)
  }
  // Sofortiger Hinweis: nur für Tiere, die in der offenen Bank neu dazukommen (einmal je Tier und Bank). Bänke, die beim
  // Öffnen der Seite schon gefüllt sind, gelten still als bekannt (die Tabelle zeigt sie ohnehin).
  const alertSeen = useRef<Set<string>>(new Set())
  const alertBaseline = useRef(false)
  useEffect(() => {
    if (!data || !watch) return
    if (!openBank) {
      alertBaseline.current = true
      return
    }
    const openMap = highlightMap(openBank.slots, watch.lists, watch.entries, milking.highlightLists)
    const mapped = openBank.slots.map((x) => ({ id: x.id, position: x.position, animal_id: x.animal_id, label: slotLabel(x) }))
    const found = newAlerts(openBank.bank.id, mapped, openMap, alertSeen.current)
    found.forEach((a) => alertSeen.current.add(a.key))
    if (!alertBaseline.current) {
      alertBaseline.current = true
      return
    }
    // eine einzige kurze Meldung; welche Plätze es sind, steht dauerhaft in der Legende über der Tabelle
    const summary = alertSummary(found)
    if (summary) notify('info', summary, 2000)
    if (found.length > 0) {
      try {
        navigator.vibrate?.([200, 100, 200])
      } catch {
        // nicht unterstützt
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, watch, milking.highlightLists])

  // anderer Tag: wieder der neuesten Bank folgen
  useEffect(() => setPickedBankId(null), [date])
  // Abgeschlossene Bänke sind gesperrt (nur ansehen); «Korrigieren» schaltet eine frei, bis zum Wechsel der Bank
  const [unlockedBankId, setUnlockedBankId] = useState<string | null>(null)
  useEffect(() => setUnlockedBankId(null), [date, shownBank?.bank.id])
  const locked = !!shownBank?.bank.closed_at && unlockedBankId !== shownBank.bank.id
  // ganzer Tag abgeschlossen: es gibt Bänke, aber keine offene mehr
  const dayClosed = banks.length > 0 && !openBank
  // Auf dem direkten Weg nicht auf den Abgleich warten: ohne erreichbaren Server blieben die Knöpfe so lange gesperrt.
  // Gespeichert ist lokal, gesendet wird von selbst, sobald es geht.
  const syncNow = async () => {
    const done = syncClient.syncNow()
    if (!direct) await done
  }
  const [confirmClose, setConfirmClose] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const dayWeighed = daySlots.filter((x) => x.slot.milk_kg != null && Number(x.slot.milk_kg) > 0)
  const daySkipped = daySlots.filter((x) => skips(x.slot))
  const dayMissing = daySlots.filter((x) => !(x.slot.milk_kg != null && Number(x.slot.milk_kg) > 0) && !skips(x.slot))
  const dayTotal = Math.round(dayWeighed.reduce((t, x) => t + Number(x.slot.milk_kg), 0) * 10) / 10
  const dayLabels = useMemo(() => Object.fromEntries(daySlots.flatMap((x) => (x.slot.animal_id ? [[x.slot.animal_id, x.slot.animal ? animalText(x.slot.animal) : shortEarTag(x.slot.ear_tag ?? '')]] : []))), [daySlots])

  useEffect(() => {
    api<{ enabled: boolean }>(`/${moduleKey}/reader/status`)
      .then((r) => setReaderEnabled(r.enabled))
      .catch(() => setReaderEnabled(false))
    api<SessionState>(`/${moduleKey}/reader/session`).then(setSession).catch(() => null)
    // nach einem Wechsel des Wegs neu fragen: vorher war der Server vielleicht nicht erreichbar
  }, [moduleKey, direct])

  // SSE: jede Änderung der Server-Sitzung → sofortiger Sync-Pull.
  useEffect(() => {
    const controller = new AbortController()
    esRef.current = controller
    ;(async () => {
      try {
        const res = await fetch(`${API_URL}/${moduleKey}/reader/session/events`, {
          headers: { Authorization: `Bearer ${getToken()}` },
          signal: controller.signal,
        })
        if (!res.ok || !res.body) return
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buf = ''
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          const parts = buf.split('\n\n')
          buf = parts.pop() ?? ''
          for (const part of parts) {
            const line = part.split('\n').find((l) => l.startsWith('data: '))
            if (!line) continue
            const state = JSON.parse(line.slice(6)) as SessionState & { events?: ReaderEvent[] }
            setSession(state)
            setIgnoreSession(false)
            const events = state.events ?? []
            if (events.length > 0) {
              // Lesungen sofort lokal eintragen (Bänke vor Slots — FK), dann Anzeige auffrischen
              for (const ev of events.filter((e) => e.kind === 'milking_banks')) await applyReaderEvent(pg, ev)
              for (const ev of events.filter((e) => e.kind === 'milking_slots')) await applyReaderEvent(pg, ev)
              notifyDataChanged()
            }
          }
        }
      } catch {
        // abgebrochen (Seite verlassen) oder offline — Sync-Loop läuft weiter
      }
    })()
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleKey])

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const start = () =>
    run(async () => {
      setSession(await api<SessionState>(`/${moduleKey}/reader/session/start`, 'POST', { session_date: date, capacity }))
      setFetchError(null)
      await syncClient.syncNow()
    })
  const stopSession = async () => {
    setStopFailed(false)
    try {
      setSession(await api<SessionState>(`/${moduleKey}/reader/session/stop`, 'POST'))
    } catch (err) {
      setStopFailed(true)
      throw err
    }
  }
  const stop = () =>
    run(async () => {
      await stopSession()
      await syncNow()
    })
  /** Neue, leere Bank öffnen (die bisherige wird abgeschlossen); mit Leser macht das der Server. */
  const nextBank = () =>
    run(async () => {
      if (direct) {
        // über dieselbe Warteschlange wie die Live-Lesungen, sonst könnten zwei Bänke entstehen
        await live.nextBank()
        refresh()
        await syncNow()
      } else if (session?.active) {
        setSession(await api<SessionState>(`/${moduleKey}/reader/session/next-bank`, 'POST'))
        await syncClient.syncNow()
      } else {
        await inTransaction(pg, async (tx) => {
          if (openBank) await upsertRow(tx, 'milking_banks', { ...openBank.bank, closed_at: new Date().toISOString() })
          await upsertRow(tx, 'milking_banks', {
            id: crypto.randomUUID(),
            session_date: date,
            bank_number: Math.max(0, ...banks.map((b) => b.bank.bank_number)) + 1,
            capacity,
            opened_at: new Date().toISOString(),
            closed_at: null,
            notes: null,
          } as MilkingBank)
        })
        refresh()
        // gleich senden: der Abruf vom Gerät (Server) soll diese Bank füllen, nicht eine eigene öffnen
        await syncClient.syncNow()
      }
      setPickedBankId(null)
    })

  /** Wägung des Tages abschliessen: offene Bank schliessen, Leser trennen. Danach ist alles gesperrt. */
  const closeDay = () =>
    run(async () => {
      if (serverActive) await stopSession()
      if (direct) {
        await live.finish()
        await live.closeDay()
      } else if (openBank) await upsertRow(pg, 'milking_banks', { ...openBank.bank, closed_at: new Date().toISOString() })
      setConfirmClose(false)
      setPickedBankId(null)
      refresh()
      await syncNow()
    })
  /** Abgeschlossene Wägung wieder öffnen: die letzte Bank wird wieder offen. */
  const reopenDay = () =>
    run(async () => {
      if (latestBank) await upsertRow(pg, 'milking_banks', { ...latestBank.bank, closed_at: null })
      setPickedBankId(null)
      refresh()
      await syncNow()
    })

  /** Ganze Wägung des Tages löschen (weich, ein «Rückgängig»-Schritt). Eine laufende Leser-Sitzung dieses Tages wird vorher getrennt. */
  const deleteDay = () =>
    run(async () => {
      if (serverActive) await stopSession()
      if (direct) await live.finish()
      // eine eben noch gelesene Ohrmarke steht vielleicht noch nicht in der Anzeige
      await deleteMilkDay(pg, `Milchwägung vom ${fmtDate(date)} gelöscht`, direct ? await loadBanks(pg, date) : banks)
      setConfirmDelete(false)
      setConfirmClose(false)
      setPickedBankId(null)
      refresh()
      await syncNow()
    })

  /** Nach einem Abruf vom Gerät: geholte Plätze anzeigen (Sync, Liste neu laden, der neuesten Bank folgen). */
  async function showFetched(added: number) {
    await syncNow()
    refresh()
    if (added > 0) setPickedBankId(null)
  }

  const fetchRecent = () =>
    run(async () => {
      setFetchNote(null)
      if (direct) return fetchRecentDirect()
      let r: { added: number; already_there: number; group: string | null; found: number }
      try {
        r = await api(`/${moduleKey}/reader/session/fetch-recent`, 'POST', { session_date: date, capacity })
      } catch (err) {
        // der lange Gerätefehler gehört in die Verbindungsdetails, die Zeile zeigt «Störung – …»
        setFetchError(errorText(err))
        if (session?.active) setFetchNote('Abruf vom Gerät fehlgeschlagen (Details ▾).')
        return
      }
      setFetchError(null)
      await showFetched(r.added)
      setFetchNote(
        r.found === 0
          ? 'Im Gerät ist keine Gruppe mit Lesungen.'
          : `${r.added} neu aufgenommen, ${r.already_there} schon vorhanden oder entfernt (aus Gruppe «${r.group ?? '?'}», letzte ${r.found} Lesungen).`,
      )
    })

  async function fetchRecentDirect() {
    let r
    try {
      r = await live.fetchRecent()
    } catch (err) {
      // nimmt die Seite live auf, zeigt die Zeile weiter den Stand der Verbindung
      if (live.listening) setFetchNote(`Abruf vom Gerät fehlgeschlagen: ${errorText(err)}`)
      return
    }
    await showFetched(r.added)
    setFetchNote(
      r.found === 0
        ? 'Im Gerät ist keine Gruppe mit Lesungen.'
        : `${r.added} neu aufgenommen, ${r.already_there} schon vorhanden oder entfernt${r.waiting > 0 ? `, ${r.waiting} warten auf die nächste Bank (unten «+»)` : ''} (aus Gruppe «${r.group?.name ?? r.group?.group_id ?? '?'}», letzte ${r.found} Lesungen).${r.by_hand.length > 0 ? ` Schon in der Bank: ${r.by_hand.join(', ')}.` : ''}`,
    )
  }

  // Fortlaufend neue Lesungen vom Gerät holen, solange die offene Bank freie Plätze hat (ohne Live-Verbindung, nur heute,
  // nur bei sichtbarer Seite). Leise: kein Sperren der Seite, Meldung nur bei neuen Tieren oder einem Fehler.
  const todayLocal = (() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })()
  // Auf dem direkten Weg nicht: dort kommen die Lesungen live.
  // ruht, solange der Dialog «Lesungen auf dem Gerät» offen ist: das Gerät bedient nur eine Verbindung aufs Mal
  const autoFetch = !direct && !!readerEnabled && canWrite && !session?.active && !showGroups && date === todayLocal && !!openBank && openBank.slots.length < openBank.bank.capacity
  const fetching = useRef(false)
  const [autoNote, setAutoNote] = useState<string | null>(null)
  useEffect(() => {
    if (!autoFetch) return
    const tick = async () => {
      if (fetching.current || document.visibilityState !== 'visible') return
      fetching.current = true
      try {
        const r = await api<{ added: number; already_there: number; group: string | null; found: number; waiting: number }>(`/${moduleKey}/reader/session/fetch-recent`, 'POST', { session_date: date, capacity })
        setFetchError(null)
        if (r.added > 0) {
          await syncClient.syncNow()
          refresh()
        }
        setAutoNote(r.added > 0 ? `${r.added} neu vom Gerät geholt` : r.waiting > 0 ? `${r.waiting} weitere warten auf die nächste Bank (unten «+»)` : null)
      } catch (err) {
        // nicht als Text unter der Zeile (schob die Tabelle hinunter): kurz in der Zeile, lang in den Details.
        // «Gerät belegt» (jemand anderes holt gerade) ist keine Störung: der nächste Abruf in 10 s versucht es wieder.
        const text = errorText(err)
        if (!isBusy(text)) setFetchError(text)
        setAutoNote(null)
      } finally {
        fetching.current = false
      }
    }
    void tick()
    const t = setInterval(() => void tick(), AUTO_FETCH_MS)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFetch, openBank?.bank.id, date])

  // Vorschläge: Laufnummer beginnt mit / Ohrmarke endet auf (grosse Ziffern, bei Rindern ohne Prüfziffer) oder
  // enthält / Name beginnt mit
  const suggestions = useMemo(() => {
    const q = manualInput.trim().toLowerCase()
    if (!q) return []
    const inBank = new Set((openBank?.slots ?? []).map((s) => s.animal_id))
    const all = animalsData ?? []
    const score = (a: Animal): number => {
      const ln = (a.lauf_nr ?? '').toLowerCase()
      const et = a.ear_tag.toLowerCase()
      const nm = (a.name ?? '').toLowerCase()
      if (ln === q || et === q) return 0
      if (ln.startsWith(q)) return 1
      if (earTagEndsWith(a.ear_tag, q)) return 2
      if (et.includes(q.replace(/[.\s]/g, ''))) return 3
      if (nm.startsWith(q)) return 4
      if (nm.includes(q)) return 5
      return -1
    }
    return all
      .map((a) => ({ a, s: score(a), inBank: inBank.has(a.id) }))
      .filter((x) => x.s >= 0)
      .sort((x, y) => x.s - y.s || (x.a.lauf_nr ?? '').localeCompare(y.a.lauf_nr ?? ''))
      .slice(0, 8)
  }, [manualInput, animalsData, openBank])

  /** Manuelle Aufnahme (ohne Leser): Laufnummer oder Ohrmarke — offline möglich.
   * Ohne Treffer nur auf ausdrücklichen Wunsch (`unknown`) als unbekannte
   * Ohrmarke — sonst würde aus jedem Tippfehler («1O1») ein Phantomtier. */
  async function addManual(chosen?: Animal, unknown = false) {
    const q = manualInput.trim()
    if (!chosen && !q) return
    await run(async () => {
      let animal: Animal | null = chosen ?? null
      if (!animal) {
        // Enter ohne Auswahl: eindeutiger Treffer (oder exakte Laufnummer/Ohrmarke)
        const exact = suggestions.find((x) => x.s === 0)
        animal = exact?.a ?? (suggestions.length === 1 ? suggestions[0].a : null)
      }
      if (animal) {
        const pos = openBank?.slots.find((x) => x.animal_id === animal!.id)?.position
        if (pos != null) throw new Error(`${animalText(animal)} ist schon auf Platz ${pos}.`)
      } else if (!unknown) {
        throw new Error(suggestions.length > 1 ? `«${q}» passt auf mehrere Tiere — bitte aus der Liste wählen.` : `Kein Tier «${q}» gefunden. Tippfehler?`)
      } else {
        const problem = earTagProblem(q)
        if (problem) throw new Error(problem)
      }
      let bank = openBank?.bank ?? null
      let count = openBank?.slots.length ?? 0
      // Gewünschter Platz (1 bis Plätze der Bank): dort einfügen, die folgenden rücken nach
      const wanted = manualPlace.trim() === '' ? null : Number(manualPlace)
      if (wanted != null) {
        if (!Number.isInteger(wanted) || wanted < 1 || wanted > (bank?.capacity ?? capacity) + MANUAL_EXTRA) throw new Error(`Platz muss zwischen 1 und ${(bank?.capacity ?? capacity) + MANUAL_EXTRA} liegen.`)
        if (bank && count >= bank.capacity + MANUAL_EXTRA) throw new Error('Die Bank ist voll. Zuerst unten «+» (neue Bank), dann den Platz wählen.')
        if (wanted > count + 1) throw new Error(`Der nächste freie Platz ist ${count + 1}: Plätze dürfen keine Lücke haben.`)
      }
      // neue Bank und Platz zusammen: ganz oder gar nicht
      await inTransaction(pg, async (tx) => {
      // manuell ausnahmsweise bis zu MANUAL_EXTRA Tiere über die Plätze hinaus, danach neue Bank
      if (!bank || count >= bank.capacity + MANUAL_EXTRA) {
        if (bank) await upsertRow(tx, 'milking_banks', { ...bank, closed_at: new Date().toISOString() })
        bank = {
          id: crypto.randomUUID(),
          session_date: date,
          bank_number: banks.length + 1,
          capacity,
          opened_at: new Date().toISOString(),
          closed_at: null,
          notes: null,
        } as MilkingBank
        await upsertRow(tx, 'milking_banks', bank)
        count = 0
      }
      // neue Bank: Platz gilt dort; sonst folgende Tiere um eins nach hinten
      const place = wanted != null && wanted <= count + 1 ? wanted : count + 1
      if (place <= count && openBank && bank && bank.id === openBank.bank.id) {
        for (const other of [...openBank.slots].filter((x) => x.position >= place).sort((a, b) => b.position - a.position)) {
          const { animal: _a, ...row } = other
          await upsertRow(tx, 'milking_slots', { ...row, position: other.position + 1 })
        }
      }
      await upsertRow(tx, 'milking_slots', {
        id: crypto.randomUUID(),
        bank_id: bank!.id,
        position: place,
        original_position: count + 1,
        transponder: null,
        ear_tag: animal?.ear_tag ?? q,
        animal_id: animal?.id ?? null,
        weighed: false,
        notes: null,
        read_at: new Date().toISOString(),
      })
      })
      setManualInput('')
      setManualPlace('')
      // mit dem letzten freien Platz rückt das Feld nach unten: Tastatur weg und die volle Bank zeigen
      if (count + 1 === (bank?.capacity ?? capacity)) {
        manualRef.current?.blur()
        setTimeout(() => bankRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 300)
      } else requestAnimationFrame(() => manualRef.current?.focus())
      setSuggestOpen(false)
      setSuggestIdx(0)
      refresh()
    })
  }

  const onChanged = useCallback(() => refresh(), [refresh])

  // Kopfzeile beim Hinunterscrollen ausblenden (core/Layout.tsx), damit die ganze Bank Platz hat
  useEffect(() => {
    document.body.dataset.autohideHeader = 'on'
    return () => {
      delete document.body.dataset.autohideHeader
    }
  }, [])
  // Der direkte Weg braucht keine Antwort des Servers
  const ready = readerEnabled !== null || way !== 'server'
  // Sanftes Einrasten: nur wenn das Scrollen nahe am Block «12 Plätze + Bänke» endet, rückt er an den oberen Rand.
  // Wer weiter hinunter (Statistik, Abschluss) oder hinauf (Leser, Meldungen) scrollt, bleibt dort.
  useSoftSnap(bankRef, { hideHeader: true, enabled: ready })
  // Beim Öffnen gleich zur Bank: Datum, Leser und Anleitung stehen darüber (hinaufscrollen)
  useEffect(() => {
    if (scrolledToBank.current || !data || !ready) return
    scrolledToBank.current = true
    requestAnimationFrame(() => bankRef.current?.scrollIntoView({ block: 'start' }))
  }, [data, ready])

  const rs = direct
    ? directStatus(directState, { wayLabel: WAY_LABEL[way], listening: live.listening, reads: live.reads, skipped: live.skipped, error: live.error, serverActive })
    : readerStatus(session, now, fetchError)
  const detailError = rs.error ?? session?.last_error ?? fetchError
  const readerRunning = serverActive || (direct && live.listening)

  // Volle Bank: die manuelle Aufnahme braucht es nur noch bei Überbelegung, sie steht dann weiter unten (hinunterscrollen)
  const bankFull = !!shownBank && shownBank.slots.length >= shownBank.bank.capacity
  const manualForm = canWrite && !dayClosed && (
      <form
        className="relative"
        onSubmit={(e) => {
          e.preventDefault()
          const pick = suggestOpen ? suggestions[suggestIdx]?.a : undefined
          void addManual(pick)
        }}
      >
        {bankFull && (
          <p className="mb-1 text-sm text-gray-700">
            {openBank && openBank.bank.id !== shownBank?.bank.id ? `Aufnahme in die offene Bank ${openBank.bank.bank_number}` : 'Überbelegung: Tier von Hand zusätzlich aufnehmen'}
          </p>
        )}
        <div className="flex gap-2">
          <input
            ref={manualRef}
            type="text"
            placeholder="Manuell: Laufnummer, Ohrmarke oder Name"
            aria-label="Tier von Hand aufnehmen: Laufnummer, Ohrmarke oder Name"
            value={manualInput}
            inputMode={abc ? 'text' : 'numeric'}
            autoComplete="off"
            onChange={(e) => {
              setManualInput(e.target.value)
              setError(null)
              setSuggestOpen(true)
              setSuggestIdx(0)
            }}
            onFocus={() => setSuggestOpen(true)}
            onBlur={() => setTimeout(() => setSuggestOpen(false), 150)}
            onKeyDown={(e) => {
              if (!suggestOpen || suggestions.length === 0) return
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSuggestIdx((i) => Math.min(i + 1, suggestions.length - 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSuggestIdx((i) => Math.max(i - 1, 0))
              } else if (e.key === 'Escape') {
                setSuggestOpen(false)
              }
            }}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-base"
          />
          <input
            type="text"
            inputMode="numeric"
            placeholder="Platz"
            value={manualPlace}
            onChange={(e) => setManualPlace(e.target.value.replace(/\D/g, '').slice(0, 2))}
            aria-label="Platz in der Bank (1 bis 12, leer = nächster freier)"
            title="Platz in der Bank, z.B. für ein Tier, dessen Ohrmarke nicht gelesen wurde. Leer = nächster freier Platz."
            className="min-h-11 w-16 shrink-0 rounded-lg border border-gray-300 px-2 text-center text-base"
          />
          <button
            type="button"
            onClick={() => setAbc((v) => !v)}
            aria-pressed={abc}
            aria-label={abc ? 'Zahlentastatur' : 'Buchstaben-Tastatur (Name)'}
            className="min-h-11 shrink-0 rounded-lg border border-gray-300 bg-white px-2.5 text-sm font-medium text-gray-800"
          >
            {abc ? '123' : 'ABC'}
          </button>
          <button
            type="submit"
            // Fokus bleibt im Feld (auch wenn die Aufnahme scheitert)
            onMouseDown={(e) => e.preventDefault()}
            disabled={busy || !manualInput.trim()}
            className="link-btn rounded-lg border border-brand-600 px-3 py-1.5 text-sm font-medium text-brand-700 disabled:opacity-50"
          >
            Aufnehmen
          </button>
        </div>
        {suggestOpen && suggestions.length > 0 && (
          <ul className="absolute left-0 right-0 z-20 mt-1 max-h-72 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg">
            {suggestions.map(({ a, inBank }, i) => (
              <li
                key={a.id}
                onMouseDown={(e) => {
                  e.preventDefault()
                  void addManual(a)
                }}
                onMouseEnter={() => setSuggestIdx(i)}
                className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${i === suggestIdx ? 'bg-brand-50' : ''}`}
              >
                <AnimalOption animal={a} extra={inBank && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">schon in Bank</span>} />
              </li>
            ))}
          </ul>
        )}
        {manualInput.trim() && suggestions.length === 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-gray-700">
            <span>Kein Tier gefunden.</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void addManual(undefined, true)}
              className="min-h-11 rounded-lg border border-gray-400 px-3 font-medium text-gray-800 disabled:opacity-50"
            >
              Als unbekannte Ohrmarke aufnehmen
            </button>
          </div>
        )}
      </form>
    )

  // Leser-Zeile: ⬇ letzte Lesungen, ☰↓ ganze Gruppen vom Gerät
  const fetchButtons = (
    <>
      {canWrite && (
        <button
          type="button"
          onClick={fetchRecent}
          disabled={busy}
          aria-label="Letzte Lesungen holen"
          title={`Letzte Lesungen holen: holt die letzten (höchstens 12) Lesungen der letzten Gruppe aus dem Gerät, die hier noch fehlen.${direct ? '' : ' Eine laufende Verbindung wird dafür kurz unterbrochen.'}`}
          className="grid min-h-11 w-11 shrink-0 place-items-center rounded-lg border-2 border-brand-700 text-brand-700 disabled:opacity-50"
        >
          <svg aria-hidden viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 4v12m0 0-5-5m5 5 5-5M5 20h14" />
          </svg>
        </button>
      )}
      {canWrite && (
        <button
          type="button"
          onClick={() => setShowGroups(true)}
          disabled={busy}
          aria-label="Lesungen auf dem Gerät auswählen"
          title="Lesungen auf dem Gerät auswählen"
          className="grid min-h-11 w-11 shrink-0 place-items-center rounded-lg border-2 border-brand-700 text-brand-700 disabled:opacity-50"
        >
          <ListDownIcon />
        </button>
      )}
    </>
  )

  if (!ready) return <div className="p-4 text-center text-gray-500">Lädt…</div>

  return (
    <div className="mx-auto max-w-2xl space-y-3 p-3 pb-6">
      <div className="flex flex-wrap items-center gap-2">
        <PageTitle icon="waage">Milchwägung</PageTitle>
        <button type="button" onClick={() => setShowGuide(true)} aria-label="Anleitung" title="Anleitung Schritt für Schritt" className="grid h-11 w-11 place-items-center rounded-full border-2 border-gray-300 bg-white text-lg font-bold text-brand-700">
          ⓘ
        </button>
        <span className="flex-1" />
        {editDate ? (
          <input
            type="date"
            value={date}
            autoFocus
            onChange={(e) => e.target.value && setDate(e.target.value)}
            onBlur={() => setEditDate(false)}
            className="min-h-11 rounded border border-gray-300 px-2 text-base"
          />
        ) : (
          <span className="flex items-center gap-1 text-base font-semibold text-gray-800">
            📅 {new Date(`${date}T12:00:00`).toLocaleDateString('de-CH', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' })}
            <button type="button" onClick={() => setEditDate(true)} aria-label="Datum der Erfassung ändern" title="Datum ändern" className="grid h-11 w-11 place-items-center rounded-lg text-lg">
              ✏️
            </button>
          </span>
        )}
      </div>
      {pastDays && pastDays.some((d) => d.date !== date) && (
        <details className="rounded-lg bg-white shadow-sm">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium text-gray-700">Frühere Wägungen</summary>
          <ul className="divide-y text-sm">
            {pastDays.map((d) => (
              <li key={d.date}>
                <button
                  type="button"
                  onClick={() => setDate(d.date)}
                  aria-current={d.date === date ? 'date' : undefined}
                  className={`flex min-h-11 w-full items-center gap-2 px-3 text-left ${d.date === date ? 'bg-brand-50 font-semibold' : 'active:bg-gray-50'}`}
                >
                  <span className="flex-1">{new Date(`${d.date}T12:00:00`).toLocaleDateString('de-CH', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' })}</span>
                  <span className="tabular-nums text-gray-700">
                    {d.animals} {d.animals === 1 ? terms.singular : terms.plural}
                    {d.kg != null && d.kg > 0 ? ` · ${d.kg.toLocaleString('de-CH', { maximumFractionDigits: 1 })} kg` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="-mt-1 flex items-center justify-between gap-2">
        <button type="button" onClick={() => openPanel('einstellungen')} className="flex min-h-11 items-center gap-1 px-1 text-sm font-medium text-brand-700 underline underline-offset-2">
          <span aria-hidden className="text-amber-500">★</span>
          Hervorheben
          <span className="font-normal text-gray-600 no-underline">{activeHl.length > 0 ? `(${activeHl.length} Liste${activeHl.length === 1 ? '' : 'n'} gewählt)` : '(aus)'}</span>
        </button>
        {/* Weg zum Lesegerät; in der Leser-Zeile darunter hat er am Handy keinen Platz */}
        {canWrite && <TagReaderWayButton reader={{ way, canChooseWay: direct || bluetoothSupported(), available: direct || !!readerEnabled }} />}
      </div>
      {showGuide && <MilkingGuide plural={terms.plural} rules={species === 'sheep' ? (dayRules ?? 'gruppen') : null} direct={direct} onClose={() => setShowGuide(false)} />}

      {/* Leser: eine schmale Zeile (Ampel + Status, Umlaufzeit als Link auf die Details, Verbinden/Trennen, Ohrmarken holen) */}
      <div className="rounded-lg bg-white px-2 py-1 shadow-sm">
        {direct ? (
          <>
            <DirectReaderRow
              status={rs}
              listening={live.listening}
              serverActive={serverActive}
              stopFailed={stopFailed}
              busy={busy}
              showDetails={showDetails}
              onToggleDetails={() => setShowDetails((v) => !v)}
              onConnect={live.start}
              onDisconnect={live.stop}
              onStopServer={() => void stop()}
              onIgnoreServer={() => {
                setIgnoreSession(true)
                setError(null)
              }}
              fetchButtons={fetchButtons}
              details={
                <>
                  {rs.error && <p className="text-sm text-red-700">{rs.error}</p>}
                  {live.skipped && <p className="text-amber-700">Letzte Lesung übersprungen: {live.skipped}</p>}
                  {serverActive && <p className="text-gray-700">Solange der Server über das Hofnetz liest, nimmt dieses Handy nicht zusätzlich auf.</p>}
                  <p className="text-gray-700">
                    Die Lesungen kommen direkt auf dieses Gerät, auch ohne Netz; abgeglichen wird, sobald der Server wieder erreichbar ist. Diese Seite offen lassen: nach dem Verlassen wird nichts mehr aufgenommen. Ist eine Bank voll, beginnt automatisch die nächste.
                  </p>
                </>
              }
            />
            {fetchNote && <p className="pb-1 text-xs text-gray-700">{fetchNote}</p>}
          </>
        ) : readerEnabled ? (
          <>
            <div className="flex items-center gap-1.5">
              <span aria-hidden className={`h-3 w-3 shrink-0 rounded-full ${rs.dot}`} />
              <div className="min-w-0 flex-1 leading-tight">
                <div className={`truncate text-sm font-semibold ${rs.text}`}>
                  {rs.label}
                  {/* kurzer Grund der Störung in der Zeile, der lange Fehlertext steht nur in den Details */}
                  {rs.kind === 'fault' && rs.reason && ` – ${rs.reason}`}
                </div>
                <button type="button" onClick={() => setShowDetails((v) => !v)} aria-expanded={showDetails} title="Verbindungsdetails ein-/ausblenden" className="-mx-2 -my-[15px] min-w-11 px-2 py-[15px] text-[11px] text-brand-700 underline">
                  {rs.detail}
                  {showDetails ? ' ▴' : ' ▾'}
                </button>
              </div>
              {canWrite &&
                (session?.active ? (
                  <button type="button" onClick={stop} disabled={busy} aria-label="Leser trennen" className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-gray-200 px-2 text-sm font-medium text-gray-700 disabled:opacity-50">
                    <span aria-hidden>⏏</span>Trennen
                  </button>
                ) : confirmStart ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmStart(false)
                        void start()
                      }}
                      disabled={busy}
                      className="min-h-11 rounded-lg bg-brand-700 px-2 text-sm font-semibold text-white"
                    >
                      Ja, verbinden
                    </button>
                    <button type="button" onClick={() => setConfirmStart(false)} aria-label="Abbrechen" className="grid min-h-11 w-11 place-items-center rounded-lg border border-gray-300 text-sm">
                      ✕
                    </button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setConfirmStart(true)} disabled={busy} aria-label="Leser verbinden" className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-brand-700 px-2 text-sm font-medium text-white disabled:opacity-50">
                    <span aria-hidden>📡</span>Verbinden
                  </button>
                ))}
              {fetchButtons}
            </div>
            {(fetchNote ?? autoNote) && <p className="pb-1 text-xs text-gray-700">{fetchNote ?? autoNote}</p>}
            {showDetails && (
              <div className="space-y-1 border-t pb-1 pt-2 text-xs">
                {detailError && (
                  <p className="text-sm text-red-700">
                    {isBusy(detailError)
                      ? 'Das Lesegerät ist gerade belegt.'
                      : isUnreachable(detailError)
                        ? 'Leser nicht erreichbar – eingeschaltet und im selben WLAN?'
                        : 'Verbindung zum Leser fehlgeschlagen.'}{' '}
                    <span className="text-xs text-gray-600">Technische Angaben: {detailError}</span>
                  </p>
                )}
                {session?.active && session.last_ignored && <p className="text-amber-700">Letzte Lesung übersprungen: {session.last_ignored}</p>}
                {session?.active && session.session_date && session.session_date !== date && <p className="text-amber-700">Die laufende Sitzung gehört zum {fmtDate(session.session_date)}.</p>}
                {session?.active && <p className={quality(session, now).color}>Qualität: {quality(session, now).label}</p>}
                {session?.active && (
                  <p className="text-gray-700">
                    {session.handshake ? 'Leser antwortet' : 'Verbinde…'} · {session.reads} gelesen · Bank {session.bank_number || '–'}
                    {session.last_read_at ? ` · letzte Lesung ${fmtDateTime(session.last_read_at)}` : ''}
                  </p>
                )}
                {session && (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded bg-gray-50 p-2 text-gray-600">
                    <dt>Gerät</dt>
                    <dd>{session.host ? `${session.host}:${session.port}` : '–'}</dd>
                    <dt>Verbunden seit</dt>
                    <dd>{session.connected_since ? fmtDateTime(session.connected_since) : '–'}</dd>
                    <dt>Handshake</dt>
                    <dd>
                      {session.handshake
                        ? `OK · ${session.handshake.split('|')[0]} Datensätze im Gerätespeicher (${session.handshake})`
                        : session.active
                          ? 'ausstehend'
                          : '–'}
                    </dd>
                    <dt>Keep-alive</dt>
                    <dd>
                      {session.pings} gesendet · {session.pongs} beantwortet
                      {session.last_pong_at ? ` · letzte Antwort vor ${Math.max(0, Math.round((now - new Date(session.last_pong_at).getTime()) / 1000))} s` : ''}
                      {session.rtt_ms != null ? ` · Umlaufzeit ${Math.round(session.rtt_ms)} ms` : ''}
                    </dd>
                    <dt>Qualität</dt>
                    <dd className={quality(session, now).color}>{quality(session, now).label}</dd>
                    <dt>Lesungen</dt>
                    <dd>
                      {session.reads} Tiere · {session.frames} Frames
                      {session.last_read_at ? ` · letzte ${fmtDateTime(session.last_read_at)}` : ''}
                    </dd>
                    <dt>Rauschen</dt>
                    <dd>{session.noise_bytes} Bytes verworfen</dd>
                    <dt>Gestartet von</dt>
                    <dd>{session.started_by ?? '–'}</dd>
                  </dl>
                )}
                {autoFetch && openBank && (
                  <p className="text-gray-600" aria-live="polite">
                    📡 Holt neue Lesungen vom Gerät alle {AUTO_FETCH_MS / 1000} s, bis die {openBank.bank.capacity} Plätze der offenen Bank voll sind.
                  </p>
                )}
                <p className="text-gray-500">
                  Die Sitzung läuft auf dem Server — die Seite darf verlassen werden, der Leser liest weiter. Ist eine Bank voll, beginnt automatisch die nächste. Eine Funksignalstärke (WLAN) liefert der Leser nicht; die Qualität wird aus den Keep-alive-Antworten (alle 20 s) abgeleitet.
                </p>
              </div>
            )}
          </>
        ) : (
          <p className="py-1 text-sm text-gray-500">Ohrmarkenleser für diese Instanz nicht aktiviert (Verwaltung → Module) — manuelle Aufnahme unten.</p>
        )}
      </div>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {live.failed.length > 0 && (
        <div className="flex items-start gap-2 rounded bg-red-50 p-2 text-sm text-red-700" role="alert">
          <ul className="min-w-0 flex-1 space-y-1">
            {live.failed.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
          <button type="button" onClick={live.clearFailed} aria-label="Meldung schliessen" className="grid h-11 w-11 shrink-0 place-items-center text-lg">
            ✕
          </button>
        </div>
      )}
      {showGroups && (
        <DeviceGroupsDialog
          source={direct ? { load: () => directReader.readGroups(), fetch: live.fetchGroups } : undefined}
          moduleKey={moduleKey}
          sessionDate={date}
          targetDate={!direct && session?.active && session.session_date ? session.session_date : date}
          capacity={capacity}
          onImported={(r) => {
            setFetchError(null)
            setFetchNote(null)
            return showFetched(r.added)
          }}
          onClose={() => setShowGroups(false)}
        />
      )}

      {/* Legende der sichtbaren Hervorhebungen: bleiben stehen, je Liste eine kleine Zeile direkt über der Tabelle (hinaufscrollen) */}
      {(hlLegend.length > 0 || goneOf.size > 0) && (
        <div className="space-y-0.5" aria-live="polite">
          {goneOf.size > 0 && (
            <p className={`rounded border-l-4 px-2 py-0.5 text-sm font-semibold text-gray-900 ${GONE_COLOR.border} ${GONE_COLOR.bg}`}>
              {goneAll && (
                <span>
                  <span className={`mr-1 ${GONE_COLOR.text}`}>★</span>Lämmer weg: Platz {goneAll}
                </span>
              )}
              {goneAll && gonePart && ' · '}
              {gonePart && (
                <span>
                  <span className={`mr-1 ${GONE_COLOR.text}`}>☆</span>zum Teil weg: Platz {gonePart}
                </span>
              )}
            </p>
          )}
          {hlLegend.map((l) => {
            const c = hlColors.get(l.name)
            return (
              <p key={l.name} className={`rounded border-l-4 px-2 py-0.5 text-sm font-semibold text-gray-900 ${l.places.length > 0 && c ? `${c.border} ${c.bg}` : 'border-gray-300 bg-gray-50 text-gray-600'}`}>
                <span className={`mr-1 ${c?.text ?? ''}`}>★</span>
                {l.name}: {l.places.length > 0 ? `Platz ${l.places.join(', ')}` : 'keine in dieser Staffel'}
              </p>
            )
          })}
        </div>
      )}

      {/* Gewählte Bank (Vorgabe: die offene bzw. letzte); Seitenwähler und «+» (neue Bank) darunter */}
      {/* Block «12 Plätze + Bänke»: passt in die sichtbare Höhe (Kopfzeile blendet beim Scrollen aus; unten Rückgängig-Leiste +
          Menü ≈ 6.5 rem) und rastet sanft ein. Die Tabelle scrollt bei kleinen Schirmen in sich, der Seitenwähler bleibt unten sichtbar. */}
      <section ref={bankRef} className="flex max-h-[calc(100dvh-6.5rem-env(safe-area-inset-bottom,0px))] min-h-[22rem] scroll-mt-1 flex-col gap-1">
      <div className="flex shrink-0 items-baseline gap-2">
        <h2 className="text-lg font-bold text-gray-800">{shownBank ? `Bank ${shownBank.bank.bank_number}` : 'Keine Bank'}</h2>
        {shownBank && !shownBank.bank.closed_at && <span className="rounded bg-green-100 px-1.5 py-0.5 text-xs font-semibold text-green-800">offen</span>}
        {shownBank?.bank.closed_at && (locked ? <span className="rounded bg-gray-200 px-1.5 py-0.5 text-xs font-semibold text-gray-700">🔒 abgeschlossen</span> : <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">✏️ Korrektur</span>)}
        {shownBank && (
          <span className="text-sm text-gray-600">
            {shownBank.slots.filter((s) => s.milk_kg != null && Number(s.milk_kg) > 0).length}/{shownBank.slots.filter((s) => !skips(s)).length} gewogen{shownBank.slots.some(skips) && ` · ${shownBank.slots.filter(skips).length} nicht`}{shownBank.slots.length !== shownBank.bank.capacity && ` · ${shownBank.bank.capacity} Plätze`}
          </span>
        )}
        {shownBank?.bank.closed_at && canWrite && (
          <button
            type="button"
            onClick={() => setUnlockedBankId(locked ? shownBank.bank.id : null)}
            className={`ml-auto min-h-9 rounded-lg border px-2.5 text-sm font-medium ${locked ? 'border-gray-300 bg-white text-gray-700' : 'border-amber-500 bg-amber-50 text-amber-900'}`}
            title={locked ? 'Abgeschlossene Bank zum Korrigieren freigeben' : 'Wieder sperren'}
          >
            {locked ? '✏️ Korrigieren' : '🔒 Sperren'}
          </button>
        )}
      </div>
      {shownBank && shownBank.slots.length === 0 && !shownBank.bank.closed_at && canWrite && (direct ? !serverActive : readerEnabled) && (
        <button type="button" onClick={fetchRecent} disabled={busy} className="flex min-h-24 w-full shrink-0 items-center justify-center gap-3 rounded-2xl border-4 border-dashed border-brand-700 bg-brand-50 px-4 text-xl font-bold text-brand-800 active:bg-brand-100 disabled:opacity-50">
          <span aria-hidden className="text-4xl">📡</span>
          {busy ? 'hole Ohrmarken …' : 'Neu gelesene Ohrmarken holen'}
        </button>
      )}
            {shownBank ? (
        <BankTable key={shownBank.bank.id} moduleKey={moduleKey} bank={shownBank} terms={terms} canWrite={canWrite && !locked} onChanged={onChanged} milking={milking} highlight={hlMap} colors={hlColors} gone={goneOf} history={milkHistory ?? undefined} bars={bars} litters={litters ?? undefined} lights={lights} onMark={canMark ? setMarkFor : undefined} />
      ) : (
        <p className="text-center text-sm text-gray-500">
          {readerRunning ? 'Warte auf die erste Lesung…' : 'Leser verbinden, Ohrmarken holen oder unten manuell aufnehmen.'}
        </p>
      )}
      {/* Seitenwähler direkt an der Tabelle: immer zusammen mit den Plätzen sichtbar */}
      {(banks.length > 0 || canWrite) && (
        <BankPager
          banks={banks.map((b) => ({ id: b.bank.id, number: b.bank.bank_number }))}
          selectedId={shownBank?.bank.id ?? null}
          onSelect={(id) => setPickedBankId(id === currentBank?.bank.id ? null : id)}
          onNew={canWrite && !dayClosed ? () => void nextBank() : undefined}
          busy={busy}
        />
      )}
      </section>

      {!bankFull && manualForm}

      {/* Laufender Stand des Tages (alle Bänke): gewogen, Schnitt, Verteilung der Milchmengen */}
      {daySlots.length > 0 && <MilkDayStats kgs={daySlots.filter((x) => !skips(x.slot)).map((x) => x.slot.milk_kg)} singular={terms.singular} plural={terms.plural} />}

      {bankFull && manualForm}

      {/* Abschluss der Wägung: Übersicht, fehlende kg, danach alles gesperrt */}
      {dayClosed ? (
        <section className="space-y-2 rounded-xl border-2 border-green-600 bg-green-50 p-3">
          <p className="font-semibold text-green-900">✓ Milchwägung vom {fmtDate(date)} abgeschlossen</p>
          <p className="text-sm text-green-900">Alle Bänke sind gesperrt; einzelne lassen sich mit «✏️ Korrigieren» freigeben.</p>
          <GroupCheck moduleKey={moduleKey} date={date} animalIds={dayAnimalIds} labels={dayLabels} onMoved={() => void reloadHerd()} />
          {canWrite && (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void reopenDay()} className="min-h-11 rounded-lg border border-gray-400 bg-white px-3 text-sm font-medium text-gray-800 disabled:opacity-50">
                Wägung wieder öffnen
              </button>
              <button type="button" disabled={busy} onClick={() => setConfirmDelete(true)} className="min-h-11 rounded-lg border-2 border-red-300 bg-white px-3 text-sm font-semibold text-red-700 disabled:opacity-50">
                🗑 Wägung löschen
              </button>
            </div>
          )}
        </section>
      ) : (
        canWrite &&
        openBank && (
          <section className="space-y-2">
            {!confirmClose ? (
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => setConfirmClose(true)} className="min-h-14 flex-1 rounded-xl border-2 border-green-700 bg-white text-base font-bold text-green-800 active:bg-green-50 disabled:opacity-50">
                  ✓ Wägung abschliessen
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirmDelete(true)} aria-label="Wägung löschen" className="min-h-14 shrink-0 px-3 rounded-xl border-2 border-red-300 bg-white text-base font-bold text-red-700 active:bg-red-50 disabled:opacity-50">
                  🗑 Löschen
                </button>
              </div>
            ) : (
              <div className="space-y-2 rounded-xl border-2 border-green-700 bg-white p-3">
                <p className="font-semibold text-gray-900">Wägung vom {fmtDate(date)} abschliessen?</p>
                <p className="text-sm text-gray-700">
                  {dayWeighed.length} von {daySlots.length - daySkipped.length} Tieren gewogen, zusammen {dayTotal.toLocaleString('de-CH')} kg.
                  {readerRunning ? ' Der Leser wird getrennt.' : ''} Danach sind alle Bänke gesperrt.
                </p>
                <GroupCheck moduleKey={moduleKey} date={date} animalIds={dayAnimalIds} labels={dayLabels} onMoved={() => void reloadHerd()} />
                {dayMissing.length > 0 && (
                  <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">
                    Ohne kg: {dayMissing.map((x) => `Bank ${x.bank} Platz ${x.slot.position} (${x.slot.animal ? animalText(x.slot.animal) : (x.slot.ear_tag ?? '?')})`).join(', ')}
                  </p>
                )}
                {daySkipped.length > 0 && (
                  <p className="rounded bg-gray-50 p-2 text-sm text-gray-700">
                    Nicht zu wägen (rot): {daySkipped.map((x) => `Bank ${x.bank} Platz ${x.slot.position} (${x.slot.animal ? animalText(x.slot.animal) : (x.slot.ear_tag ?? '?')}, ${lights.get(x.slot.id)?.reason})`).join('; ')}
                  </p>
                )}
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => void closeDay()} className="min-h-12 flex-1 rounded-lg bg-green-700 font-semibold text-white disabled:opacity-50">
                    {dayMissing.length > 0 ? 'Trotzdem abschliessen' : 'Abschliessen'}
                  </button>
                  <button type="button" onClick={() => setConfirmClose(false)} className="min-h-12 rounded-lg border border-gray-300 px-4 text-gray-700">
                    Zurück
                  </button>
                </div>
              </div>
            )}
          </section>
        )
      )}
      {markFor?.animal_id && (
        <Modal title={`${slotLabel(markFor)} markieren`} icon="merkliste" onClose={() => setMarkFor(null)} dirty={false}>
          <MarkPanel animalId={markFor.animal_id} lists={watch?.lists ?? []} entries={watch?.entries ?? []} onDone={marked} />
        </Modal>
      )}
      {confirmDelete && canWrite && (
        <DeleteDayDialog date={date} summary={daySummary(banks)} readerActive={readerRunning} busy={busy} onConfirm={() => void deleteDay()} onClose={() => setConfirmDelete(false)} />
      )}
    </div>
  )
}

/** Tier auf eine Merkliste setzen (Vorschlag «Galtstellen») oder von einer nehmen. */
function MarkPanel({ animalId, lists, entries, onDone }: { animalId: string; lists: Watchlist[]; entries: WatchlistEntry[]; onDone: (msg: string, listId: string) => void }) {
  const pg = useDb()
  const on = entries.filter((e) => e.animal_id === animalId && !e.done_at).flatMap((e) => {
    const l = lists.find((x) => x.id === e.list_id && !x.archived_at)
    return l ? [{ entry: e, name: l.name }] : []
  })
  return (
    <div className="space-y-3">
      {on.length > 0 && (
        <ul className="space-y-1">
          {on.map(({ entry, name }) => (
            <li key={entry.id} className="flex min-h-11 items-center gap-2 rounded-lg bg-brand-50 pl-3 text-base font-semibold text-gray-900">
              <span className="min-w-0 flex-1">✓ {name}</span>
              <button type="button" onClick={() => void removeEntry(pg, entry.id).catch((e) => notifyError(errorText(e)))} aria-label={`Von «${name}» nehmen`} className="grid h-11 w-11 place-items-center text-xl text-red-700">
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-gray-700">Auf eine Merkliste setzen. Die Liste wird danach auf der Bank mit ★ hervorgehoben.</p>
      <WatchlistPicker animalIds={[animalId]} reason={null} suggest="Galtstellen" onDone={onDone} />
    </div>
  )
}

/** Rückfrage vor «Wägung löschen»: nennt Tag, Bänke, Plätze und eingetragene Milchmengen. Sind schon Milchmengen eingetragen,
 * löst nur Gedrückthalten aus. Weich gelöscht: «Rückgängig» holt alles in dieser Sitzung zurück, sonst ein Admin über das Protokoll. */
function DeleteDayDialog({ date, summary, readerActive, busy, onConfirm, onClose }: { date: string; summary: ReturnType<typeof daySummary>; readerActive: boolean; busy: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal title={`Wägung vom ${fmtDate(date)} löschen?`} onClose={onClose} dirty={false}>
      <div className="space-y-3">
        <p className="rounded-lg border-2 border-red-300 bg-red-50 p-3 text-base font-semibold text-red-900">Gelöscht wird die ganze Wägung dieses Tages: {daySummaryText(summary)}.</p>
        <p className="text-sm text-gray-700">
          Notizen zu den Plätzen verschwinden ebenfalls aus dem Tierjournal. Mit «Rückgängig» (unten) kommt alles wieder, solange die App offen bleibt; später nur ein Admin über das Protokoll.
          {readerActive ? ' Der Leser wird getrennt.' : ''}
        </p>
        {summary.weights > 0 ? (
          <div className="[&>button]:!bg-red-700">
            <HoldButton label="Gedrückt halten: Wägung löschen" onDone={onConfirm} disabled={busy} ms={1500} />
          </div>
        ) : (
          <button type="button" disabled={busy} onClick={onConfirm} className="min-h-12 w-full rounded-lg bg-red-700 px-3 font-semibold text-white disabled:opacity-50">
            Wägung löschen
          </button>
        )}
        <button type="button" onClick={onClose} className="min-h-12 w-full rounded-lg border border-gray-300 px-3 text-gray-700">
          Abbrechen
        </button>
      </div>
    </Modal>
  )
}

/** Seitenwähler für die Bänke des Tages («« 1 2 3 »» +): die gewählte Seite ist grau, die übrigen sind antippbar; «+» öffnet eine
 * neue, leere Bank (die offene wird abgeschlossen). */
function BankPager({ banks, selectedId, onSelect, onNew, busy }: { banks: { id: string; number: number }[]; selectedId: string | null; onSelect: (id: string) => void; onNew?: () => void; busy?: boolean }) {
  const idx = Math.max(0, banks.findIndex((b) => b.id === selectedId))
  // am Handy (351 px) haben neben « » + nur vier Zahlen Platz, oder drei mit zwei Lücken: erste, gewählte, letzte
  const last = banks.length - 1
  const near = idx <= 1 ? 1 : idx >= last - 1 ? last - 1 : idx
  const show = (i: number) => banks.length <= 4 || i === 0 || i === last || i === idx || i === near
  const items: (number | 'gap')[] = []
  banks.forEach((_, i) => {
    if (show(i)) items.push(i)
    else if (items[items.length - 1] !== 'gap') items.push('gap')
  })
  const cell = 'grid min-h-12 min-w-12 place-items-center border-r border-gray-300 px-3 text-xl last:border-r-0'
  return (
    <nav aria-label="Bänke des Tages" className="flex shrink-0 justify-center pb-1 pt-1">
      <div className="inline-flex overflow-hidden rounded-lg border border-gray-300 bg-white">
        {banks.length > 0 && (
          <button type="button" onClick={() => onSelect(banks[idx - 1].id)} disabled={idx <= 0} aria-label="vorherige Bank" className={`${cell} ${idx <= 0 ? 'text-gray-400' : 'text-brand-700 active:bg-gray-50'}`}>
            «
          </button>
        )}
        {items.map((it, k) =>
          it === 'gap' ? (
            <span key={`g${k}`} className="grid min-h-12 w-5 place-items-center border-r border-gray-300 text-gray-500">
              …
            </span>
          ) : (
            <button
              key={banks[it].id}
              type="button"
              onClick={() => onSelect(banks[it].id)}
              disabled={it === idx}
              aria-current={it === idx ? 'page' : undefined}
              aria-label={`Bank ${banks[it].number}`}
              className={`${cell} ${it === idx ? 'bg-gray-100 font-semibold text-gray-500' : 'text-brand-700 active:bg-gray-50'}`}
            >
              {banks[it].number}
            </button>
          ),
        )}
        {banks.length > 0 && (
          <button type="button" onClick={() => onSelect(banks[idx + 1].id)} disabled={idx >= banks.length - 1} aria-label="nächste Bank" className={`${cell} ${idx >= banks.length - 1 ? 'text-gray-400' : 'text-brand-700 active:bg-gray-50'}`}>
            »
          </button>
        )}
        {onNew && (
          <button type="button" onClick={onNew} disabled={busy} aria-label="Neue Bank öffnen" title="Neue, leere Bank öffnen (die offene wird abgeschlossen)" className={`${cell} bg-brand-700 font-bold text-white active:bg-brand-800 disabled:opacity-50`}>
            +
          </button>
        )}
      </div>
    </nav>
  )
}

/** Einstellungen im Profil-Menü, Eintrag «Einstellungen» (core/pageSettings.ts): Schrittweite, Sprung beim Gedrückthalten,
 * Plätze je Bank, Hervorheben (je Gerät); bei Schafen dazu die Wägeregeln je Tiergruppe (auf allen Geräten). */
function MilkingSettingsPanel({
  moduleKey,
  species,
  lists,
  herd,
  onRulesSaved,
}: {
  moduleKey: string
  species: 'sheep' | 'cattle'
  lists: Watchlist[]
  /** undefined = lädt noch, null = nicht lesbar */
  herd: HerdData | null | undefined
  onRulesSaved: () => void
}) {
  const s = useMilkingSettings(moduleKey, species)
  const toggleList = (id: string) => {
    const cur = readMilkingSettings(moduleKey, species).highlightLists
    saveMilkingSettings(moduleKey, { ...readMilkingSettings(moduleKey, species), highlightLists: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] })
  }
  const field = (k: MilkingNumKey, label: string, step: number) => (
    <label key={k} className="flex min-h-11 items-center justify-between gap-2 text-sm text-gray-800">
      {label}
      <NumberInput
        step={step}
        min={step}
        value={s[k]}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (Number.isFinite(v) && v > 0) saveMilkingSettings(moduleKey, { ...readMilkingSettings(moduleKey, species), [k]: INT_KEYS.includes(k) ? Math.round(v) : v })
        }}
        className="h-11 w-20 rounded border border-gray-300 px-2 text-right text-base"
      />
    </label>
  )
  return (
    <div className="space-y-1">
      {field('step', 'Schritt + / − (kg)', 0.05)}
      {field('holdStep', 'Gedrückt halten: Sprung (kg)', 0.1)}
      {field('capacity', 'Plätze je Bank', 1)}
      {species === 'sheep' && <GroupRulesSection herd={herd} onSaved={onRulesSaved} />}
      <fieldset className="pt-2">
        <legend className="text-sm font-semibold text-gray-800">Hervorheben</legend>
        <p className="text-xs text-gray-600">Tiere dieser Merklisten werden in der Tabelle der Plätze farbig markiert{species === 'sheep' ? '. Den gelben Stern «Lämmer weg» gibt es von selbst, dafür braucht es keine Liste.' : '.'}</p>
        {lists.length === 0 && <p className="py-2 text-sm text-gray-500">Keine Merklisten vorhanden.</p>}
        {lists.map((l) => (
          <label key={l.id} className="flex min-h-11 items-center gap-3 text-sm text-gray-800">
            <input type="checkbox" checked={s.highlightLists.includes(l.id)} onChange={() => toggleList(l.id)} className="h-6 w-6" />
            {l.name}
            {l.archived_at ? <span className="text-xs text-gray-500">(archiviert)</span> : null}
          </label>
        ))}
      </fieldset>
    </div>
  )
}

/** Einstellungen: Wägeregeln je Tiergruppe (Modul tiere, lib/milkRules.ts) für die aktiven Schafgruppen, Melkgruppen zuerst.
 * Eine Gruppe steht offen, mehrere sind zuklappbar. Ohne Schreibrecht nur lesen. */
function GroupRulesSection({ herd, onSaved }: { herd: HerdData | null | undefined; onSaved: () => void }) {
  const canEdit = useHasPermission('tiere:herden:write')
  const groups = (herd?.groups ?? [])
    .filter((g) => g.active && g.species === 'schafe')
    .sort((a, b) => Number(b.milking) - Number(a.milking) || a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de'))
  return (
    <section className="space-y-2 border-t border-gray-200 pt-2" aria-label="Wägeregeln je Tiergruppe">
      <h3 className="text-sm font-semibold text-gray-800">Wägeregeln je Tiergruppe</h3>
      <p className="text-xs text-gray-600">
        Gelten auf allen Geräten, für die Ampel und die Liste des Milchwägers. Massgebend ist die Gruppe des Tiers am Tag der Wägung; Tiere ohne Gruppe: Vorgaben (ohne saugendes Lamm ab Tag {DEFAULT_MILK_RULES.fromDay}, mit saugendem Lamm ab Tag {DEFAULT_MILK_RULES.fromDayNursing}, grün bis Tag {DEFAULT_MILK_RULES.lightTo}).
      </p>
      {herd === undefined ? (
        <p className="py-2 text-sm text-gray-500">Tiergruppen laden …</p>
      ) : groups.length === 0 ? (
        <p className="py-2 text-sm text-gray-500">{herd ? 'Keine aktive Schafgruppe.' : 'Tiergruppen nicht lesbar.'} Es gelten die Vorgaben.</p>
      ) : groups.length === 1 ? (
        <MilkRulesEditor group={groups[0]} canEdit={canEdit} onSaved={onSaved} />
      ) : (
        groups.map((g) => (
          <details key={g.id} className="group rounded-lg border border-gray-200 px-2">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium text-gray-800 [&::-webkit-details-marker]:hidden">
              <span aria-hidden className="text-gray-500 transition-transform group-open:rotate-90">▸</span>
              <span className="min-w-0 flex-1 truncate">{g.name}</span>
              {g.milking && <span className="shrink-0 rounded bg-brand-50 px-1.5 text-xs text-brand-800">Melkgruppe</span>}
              {g.milk_rules == null && <span className="shrink-0 text-xs text-gray-500">Vorgaben</span>}
            </summary>
            <div className="pb-2">
              <MilkRulesEditor group={g} canEdit={canEdit} onSaved={onSaved} />
            </div>
          </details>
        ))
      )}
    </section>
  )
}

/** Anleitung Schritt für Schritt (Knopf ⓘ). `rules`: Wägeregeln, wenn für alle Tiere des Tages dieselben gelten;
 * 'gruppen' = verschieden je Tiergruppe; null = keine Regeln nach Laktationstag (Kühe). */
function MilkingGuide({ plural, rules, direct, onClose }: { plural: string; rules: LightRules | 'gruppen' | null; direct: boolean; onClose: () => void }) {
  const steps: [string, string, string][] = [
    ['📡', 'Leser verbinden', 'In der schmalen Zeile oben «Verbinden» (der Pfeil nach unten holt die letzten Lesungen, der Knopf mit der Liste daneben lässt Lesungen auf dem Gerät auswählen; die ms-Angabe klappt die Verbindungsdetails auf). Jede gelesene Ohrmarke kommt der Reihe nach in die offene Bank.'],
    ...(direct ? ([['📶', 'Direkt zum Lesegerät', 'Mit «Verbindung» gewählt: Dieses Handy liest selbst, auch ohne Netz und Server. Die Seite dabei offen lassen, nach dem Verlassen wird nichts mehr aufgenommen. Zurück zum Hofnetz mit demselben Knopf.']] as [string, string, string][]) : []),
    ['⬇', 'Oder: Ohrmarken holen', `Wurde ohne Verbindung gelesen, holt «Neu gelesene Ohrmarken holen» die letzten (höchstens 12) ${plural} aus dem Gerät.`],
    ['⚖️', 'Milch eintragen', 'Zeile antippen. Darunter erscheinen grosse Knöpfe. Mit + und − die Milch einstellen (antippen: kleiner Schritt, gedrückt halten: grosser Sprung) oder die Zahl antippen und tippen. Mit ✓ speichern, mit ✕ abbrechen. Hat die Zeile schon Milch, fragt sie zuerst «ändern?». Grün = gewogen.'],
    ['🚦', 'Ampel (Platznummer)', rules === 'gruppen'
      ? 'Grün = wägen, gelb = evtl. wägen, rot = nicht wägen: galt, oder es saugen noch Lämmer zu früh nach der Ablammung. Die Grenzen sind je Tiergruppe festgelegt (Wägeregeln, dieselben wie für die Liste des Milchwägers). Antippen zeigt den Grund, eine Menge eintragen geht immer.'
      : rules
        ? `Grün = wägen (Laktationstag ${rules.fromDayNursing} bis ${rules.lightTo}${rules.fromDay > rules.fromDayNursing ? `, ohne saugendes Lamm erst ab Tag ${rules.fromDay}` : ''}). Gelb = evtl. wägen (ausserhalb). Rot = nicht wägen: galt, oder es saugen noch Lämmer vor Tag ${rules.fromDayNursing}. Die Grenzen sind Wägeregeln der Tiergruppe. Antippen zeigt den Grund, eine Menge eintragen geht immer.`
        : 'Rot = nicht wägen: galt oder von Hand so gesetzt. Antippen zeigt den Grund.'],
    ['👆', 'Aktionen zum Tier', 'Zeile antippen. Unter den Knöpfen für die Milch: «Nicht wägen» (Ampel rot), «Markieren» (Merkliste, z.B. Galtstellen), «Notiz» (kommt ins Journal des Tiers) und «Entfernen» (falsch gelesen, die folgenden rücken nach).'],
    ...(rules
      ? ([['★', 'Lämmer weg', `Gelber Stern neben der Platznummer: der Mutter wurden in den letzten ${LAMBS_GONE_DAYS} Tagen alle Lämmer weggenommen. Leerer Stern ☆: nur ein Teil, es ist noch eines bei ihr. Kommt von selbst aus dem Absetzen, ohne Merkliste. Antippen zeigt seit wann.`]] as [string, string, string][])
      : []),
    ['📊', 'Laktationen und Wurf', `Säulen: Milch je Laktation gegen die Herde, rote Linie: Zellzahl (wie auf den Karten). Darunter die Jungen des letzten Wurfs: kräftig = saugt noch, blass = abgesetzt, rot durchgestrichen = tot. Antippen zeigt die Zahlen.`],
    ['✍️', 'Fehlt ein Tier?', 'Unter dem Seitenwähler Laufnummer und Platz (1–12) eintragen, «Aufnehmen». Die folgenden rutschen nach. Ist die Bank voll, steht das Feld weiter unten, nach «Stand der Wägung» (Überbelegung).'],
    ['➕', 'Nächste Bank', 'Im Seitenwähler unter der Tabelle «+»: schliesst die Bank und öffnet eine neue, leere. Mit den Zahlen davor springst du zu früheren Bänken des Tages.'],
    ['✎', 'Korrigieren', 'Stift «Bearbeiten» über der Bank: Reihenfolge ändern, Notiz, Zeile löschen.'],
    ['⚙️', 'Einstellungen', `Profil-Menü (👤) → «Einstellungen Milchwägung»: Schrittweite, Sprung beim Gedrückthalten, Plätze je Bank, Hervorheben (auf diesem Gerät)${rules ? ', Wägeregeln je Tiergruppe (auf allen Geräten)' : ''}.`],
    ['📅', 'Datum', 'Gilt für alle Bänke dieser Wägung. Ändern nur mit dem Stift (z.B. Nachtrag).'],
  ]
  return (
    <Modal title="Milchwägung: so geht es" onClose={onClose} dirty={false}>
      <ol className="space-y-3">
        {steps.map(([icon, title, text], i) => (
          <li key={title} className="flex gap-3">
            <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand-50 text-xl">{icon}</span>
            <span className="text-sm text-gray-800">
              <b>
                {i + 1}. {title}
              </b>
              <span className="block text-gray-700">{text}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-gray-600">Beim Hinunterscrollen verschwindet die Kopfzeile, beim Hinaufscrollen kommen Kopfzeile, Datum und Leser wieder.</p>
    </Modal>
  )
}

/** Milch-Zelle einer Zeile: Wert im Feld (grün = gewogen). Mit Schreibrecht ein Knopf, der die Zeile wählt;
 * eingegeben wird in der Bedienzeile darunter (MilkEntryBar), gespeichert erst mit ✓. */
function MilkValue({ kg, canWrite, selected, label, light, onTap }: { kg: number | null; canWrite: boolean; selected: boolean; label: string; light?: Light; onTap: () => void }) {
  const done = kg != null && kg > 0
  const look = `grid h-11 w-16 [@media(max-height:700px)]:h-10 place-items-center rounded-xl border-2 px-1 text-xl font-bold tabular-nums ${
    selected ? 'border-brand-600 bg-white text-gray-900' : done ? 'border-green-600 bg-green-50 text-green-900' : 'border-gray-300 bg-white text-gray-900'
  }`
  // leer: die Ampel steht auch als Wort im Feld (nicht nur als Farbe)
  const empty = light === 'rot' ? <span className="text-sm font-semibold text-red-700">nicht</span> : light === 'gelb' ? <span className="text-sm font-medium text-amber-800">evtl.</span> : <span className="text-base font-normal text-gray-400">kg</span>
  const shown = kg == null ? empty : fmtKg(kg)
  return (
    <div className="flex justify-end">
      {canWrite ? (
        <button type="button" onClick={onTap} aria-label={`Milch kg ${label} eingeben`} aria-expanded={selected} className={look}>
          {shown}
        </button>
      ) : (
        <span className={look} aria-label={`Milch kg ${label}`}>
          {shown}
        </span>
      )}
    </div>
  )
}

/** Platznummer in der Farbe der Ampel; rot zusätzlich eckig (nicht nur an der Farbe erkennbar) */
const LIGHT_LOOK: Record<Light, string> = {
  gruen: 'rounded-full bg-green-700 text-white',
  gelb: 'rounded-full bg-amber-300 text-gray-900',
  rot: 'rounded-sm bg-red-700 text-white',
}

/** Knopf der Aktionszeile unter der gewählten Zeile */
function RowAction({ icon, label, onClick, pressed, danger }: { icon: string; label: string; onClick: () => void; pressed?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className={`flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center rounded-lg border-2 px-0.5 text-xs font-semibold leading-tight ${
        danger ? 'border-red-300 bg-white text-red-700 active:bg-red-50' : pressed ? 'border-red-700 bg-red-50 text-red-800' : 'border-gray-300 bg-white text-gray-800 active:bg-gray-100'
      }`}
    >
      <span aria-hidden className="text-lg leading-none">
        {icon}
      </span>
      {label}
    </button>
  )
}

function BankTable({
  moduleKey,
  bank,
  terms,
  canWrite,
  onChanged,
  milking,
  highlight,
  colors,
  gone,
  history,
  bars,
  litters,
  lights,
  onMark,
}: {
  moduleKey: string
  highlight: Map<string, string[]>
  colors: Map<string, HighlightColor>
  /** Platz → Lämmer weggenommen (Stern ★ alle, ☆ zum Teil) */
  gone: Map<string, LambsGone>
  history?: Map<string, MilkDay[]>
  bars?: Map<string, LactationBars>
  litters?: Map<string, LitterInfo>
  lights: Map<string, MilkLight>
  /** Tier auf eine Merkliste setzen; fehlt ohne Schreibrecht */
  onMark?: (s: SlotRow) => void
  bank: BankWithSlots
  terms: ReturnType<typeof speciesTerms>
  canWrite: boolean
  onChanged: () => void
  milking: MilkingSettings
}) {
  const pg = useDb()
  const [editing, setEditing] = useState(false)
  const [order, setOrder] = useState<SlotRow[]>([])
  const [dragId, setDragId] = useState<string | null>(null)
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([])
  const [noteFor, setNoteFor] = useState<string | null>(null)
  const [noteText, setNoteText] = useState('')
  const sheep = speciesOf(moduleKey) === 'sheep'

  const slots = bank.slots
  const byOriginal = useMemo(() => [...slots].sort((a, b) => a.original_position - b.original_position), [slots])

  // Milch eingeben: eine Zeile aufs Mal, gespeichert erst mit ✓ (Regeln in lib/milkEntry)
  const [entry, setEntry] = useState<MilkEntryState>(null)
  const entryRowRef = useRef<HTMLTableRowElement | null>(null)
  const entryBarRef = useRef<HTMLTableRowElement | null>(null)
  // Datenbank frisch (Leser, Sync): Entwurf bleibt stehen, verschwundene Zeile schliesst die Eingabe
  useEffect(() => {
    setEntry((e) => syncEntry(e, slots.map((s) => ({ id: s.id, kg: kgOf(s.milk_kg) }))))
  }, [slots])
  // Verlassen ohne ✓/✕ (Bankwechsel, andere Seite, Bank gesperrt): Getipptes trotzdem speichern
  const leaveEntry = useRef(() => {})
  leaveEntry.current = () => {
    const p = pendingSave(entry)
    const s = p && slots.find((x) => x.id === p.slotId)
    if (p && s) void saveMilk(s, p.kg)
  }
  useEffect(() => () => leaveEntry.current(), [])
  useEffect(() => {
    if (canWrite) return
    leaveEntry.current()
    setEntry(null)
  }, [canWrite])
  // Entwurf je Bank (lib/milkDraft): nur was offen und unbestätigt ist; bestätigte Mengen stehen schon in der
  // Datenbank. Gesperrte Bank oder nur Leserecht: kein Entwurf.
  const draft = useDraft<MilkDraft>({
    scope: canWrite ? draftScope(moduleKey, 'milchwaegung', bank.bank.id) : null,
    version: MILK_DRAFT_VERSION,
    value: milkDraftOf(slots, { entry, noteFor, noteText, editing, order }),
    isEmpty: milkDraftEmpty,
    restore: (d) => {
      const r = restoreMilkDraft(d, slots)
      if (!r) return false
      const byId = new Map(slots.map((s) => [s.id, s]))
      setEntry(r.entry)
      setNoteFor(r.note?.slotId ?? null)
      setNoteText(r.note?.text ?? '')
      setOrder(r.order ? r.order.map((id) => byId.get(id)!) : [])
      setEditing(!!r.order)
    },
    reset: () => {
      setEntry(null)
      setNoteFor(null)
      setNoteText('')
      setEditing(false)
      setDragId(null)
    },
  })
  // geöffnete Zeile samt Bedienzeile sichtbar machen
  useEffect(() => {
    entryBarRef.current?.scrollIntoView({ block: 'nearest' })
    entryRowRef.current?.scrollIntoView({ block: 'nearest' })
    // nicht hinter der Rückgängig-Leiste und dem Menü unten (≈ 6.5 rem) enden
    const below = entryBarRef.current ? entryBarRef.current.getBoundingClientRect().bottom - (window.innerHeight - 104) : 0
    if (below > 0) window.scrollBy({ top: below })
  }, [entry?.slotId, entry?.phase])

  function tapSlot(s: SlotRow) {
    if (!canWrite || editing) return
    setEntry((e) => tapRow(e, s.id, kgOf(s.milk_kg)))
  }
  function confirmMilk() {
    const { state, save } = confirmEntry(entry)
    setEntry(state)
    const s = save && slots.find((x) => x.id === save.slotId)
    if (save && s) void saveMilk(s, save.kg)
  }

  function startEdit() {
    if (entry) return
    setOrder([...slots].sort((a, b) => a.position - b.position))
    setEditing(true)
  }
  function move(idx: number, dir: -1 | 1) {
    setOrder((o) => {
      const j = idx + dir
      if (j < 0 || j >= o.length) return o
      const copy = [...o]
      ;[copy[idx], copy[j]] = [copy[j], copy[idx]]
      return copy
    })
  }

  // Ziehen an der Grifffläche. Von Hand statt mit einer Bibliothek: es sind
  // zwölf Zeilen, und die Zeiger-Ereignisse decken Maus und Finger gleich ab.
  // touch-none an der Fläche ist Pflicht, sonst scrollt das Handy statt zu
  // ziehen. Die Pfeiltasten bleiben daneben — mit nassen Händen im Melkstand
  // trifft man eine Schaltfläche zuverlässiger als eine Ziehgeste.
  function startDrag(e: React.PointerEvent<HTMLElement>, id: string) {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragId(id)
  }

  function dragOver(e: React.PointerEvent<HTMLElement>) {
    if (dragId === null) return
    const from = order.findIndex((s) => s.id === dragId)
    if (from < 0) return

    const y = e.clientY
    let to = from
    for (let i = 0; i < order.length; i++) {
      const box = rowRefs.current[i]?.getBoundingClientRect()
      if (!box) continue
      // Über der ersten bzw. unter der letzten Zeile ans jeweilige Ende.
      if (i === 0 && y < box.top) break
      if (i === order.length - 1 && y > box.bottom) {
        to = i
        break
      }
      if (y >= box.top && y <= box.bottom) {
        to = i
        break
      }
    }
    if (to === from) return
    setOrder((o) => {
      const copy = [...o]
      const [moved] = copy.splice(from, 1)
      copy.splice(to, 0, moved)
      return copy
    })
  }

  function endDrag(e: React.PointerEvent<HTMLElement>) {
    if (dragId === null) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    setDragId(null)
  }
  async function saveOrder() {
    for (let i = 0; i < order.length; i++) {
      const s = order[i]
      if (s.position !== i + 1) {
        const { animal: _a, ...row } = s
        await upsertRow(pg, 'milking_slots', { ...row, position: i + 1 })
      }
    }
    setEditing(false)
    setDragId(null)
    onChanged()
  }

  async function saveMilk(s: SlotRow, kg: number | null) {
    const { animal: _a, ...row } = s
    await upsertRow(pg, 'milking_slots', { ...row, milk_kg: kg, weighed: kg != null && kg > 0 })
    onChanged()
  }

  async function toggleWeighed(s: SlotRow) {
    const { animal: _a, ...row } = s
    await upsertRow(pg, 'milking_slots', { ...row, weighed: !s.weighed })
    onChanged()
  }

  // ohne Rückfrage: «↶ Rückgängig» holt die Zeile samt Notiz zurück
  async function removeSlot(s: SlotRow) {
    setEntry((e) => (e?.slotId === s.id ? null : e))
    if (noteFor === s.id) setNoteFor(null)
    await undoAction(`${label(s)} von der Bank entfernt`, () => inTransaction(pg, async (tx) => {
      await softDeleteRow(tx, 'milking_slots', s.id)
      // die ins Tierjournal kopierte Notiz gehört zur Zeile
      const { rows } = await tx.query<{ id: string }>('select id from animal_journal where ref_id = $1 and deleted_at is null', [s.id])
      for (const r of rows) await softDeleteRow(tx, 'animal_journal', r.id)
      // Positionen der verbleibenden Zeilen lückenlos nachziehen
      const remaining = slots.filter((x) => x.id !== s.id).sort((a, b) => a.position - b.position)
      for (let i = 0; i < remaining.length; i++) {
        if (remaining[i].position !== i + 1) {
          const { animal: _a, ...row } = remaining[i]
          await upsertRow(tx, 'milking_slots', { ...row, position: i + 1 })
        }
      }
    }))
    if (editing) setOrder((o) => o.filter((x) => x.id !== s.id))
    onChanged()
    // gleich senden, nicht erst nach 2 s: sonst zählt der Server die Zeile bei der nächsten Lesung noch mit (Lücke bei den Plätzen)
    void getDairySyncClient(moduleKey).syncNow()
  }

  /** Ampel von Hand auf rot (oder zurück auf die Regeln) */
  async function toggleNoWeigh(s: SlotRow) {
    const { animal: _a, ...row } = s
    setEntry(null)
    await undoAction(`${label(s)}: ${s.no_weigh ? 'doch wägen' : 'nicht wägen'}`, () => upsertRow(pg, 'milking_slots', { ...row, no_weigh: s.no_weigh ? null : true }))
    onChanged()
  }

  function openNote(s: SlotRow) {
    setNoteFor(s.id)
    setNoteText(s.notes ?? '')
  }
  async function saveNote(s: SlotRow) {
    const text = noteText.trim()
    const { animal: _a, ...row } = s
    await inTransaction(pg, async (tx) => {
    await upsertRow(tx, 'milking_slots', { ...row, notes: text || null })
    // Ins Journal des Tiers kopieren (1:1 über ref_id = Slot; leer = löschen)
    if (s.animal_id) {
      const { rows } = await tx.query<{ id: string }>(
        'select id from animal_journal where ref_id = $1 and deleted_at is null',
        [s.id],
      )
      if (text) {
        await upsertRow(tx, 'animal_journal', {
          id: rows[0]?.id ?? crypto.randomUUID(),
          animal_id: s.animal_id,
          entry_date: bank.bank.session_date,
          source: 'milchwaegung',
          text: `Milchwägung Bank ${bank.bank.bank_number}: ${text}`,
          ref_id: s.id,
          category: 'notiz',
        })
      } else if (rows[0]) {
        await softDeleteRow(tx, 'animal_journal', rows[0].id)
      }
    }
    })
    setNoteFor(null)
    onChanged()
  }

  function label(s: SlotRow): string {
    return s.animal ? animalText(s.animal) : (s.ear_tag ? shortEarTag(s.ear_tag) : (s.transponder ?? '?'))
  }
  // Kurzform für die enge Spalte «Gelesen»
  function shortLabel(s: SlotRow): string {
    return s.animal?.lauf_nr ?? s.animal?.name ?? s.ear_tag ?? s.transponder ?? '?'
  }

  const rows = editing ? order : [...slots].sort((a, b) => a.position - b.position)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <DraftBar draft={draft} className="shrink-0" />
      {editing && (
        <div className="flex shrink-0 items-center justify-end gap-2 text-xs">
          <button type="button" onClick={() => setEditing(false)} className="min-h-11 rounded px-3 text-sm text-gray-600">
            Abbrechen
          </button>
          <button type="button" onClick={saveOrder} className="min-h-11 rounded-lg bg-brand-700 px-3 text-sm font-medium text-white">
            Fertig
          </button>
        </div>
      )}
      {/* scrollt in sich, wenn die zwölf Zeilen nicht in die sichtbare Höhe passen; Kopfzeile bleibt stehen */}
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain rounded-lg bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-white shadow-[0_1px_0_#e5e7eb]">
            <tr className="border-b text-left text-xs text-gray-500">
              {/* Umsortieren: ohne Milchmenge und Notiz, damit die Tabelle aufs Handy passt */}
              {editing && <th className="w-8 px-1 py-1" />}
              {editing && <th className="px-1 py-1">Gelesen</th>}
              <th className="px-2 py-1">{editing ? 'Nr.' : <span className="leading-tight">Platz<br />Laufnr.</span>}</th>
              {editing ? <th className="px-2 py-1">{terms.singular}</th> : <th className="px-1 py-1 text-center">TVD</th>}
              {!editing && (
                <th className="whitespace-nowrap px-1 py-1 text-center leading-tight">
                  Letzte kg
                  <br />
                  Tage
                </th>
              )}
              {!editing && (
                <th className="px-1 py-1 text-center leading-tight">
                  Lakt.
                  <br />
                  Wurf
                </th>
              )}
              {!editing && (
                <th className="px-1 py-0.5 text-right">
                  <span className="flex items-center justify-end gap-1">
                    {canWrite && slots.length > 0 && (
                      <button type="button" onClick={startEdit} disabled={!!entry} title="Reihenfolge ändern, Notiz, Zeile löschen" aria-label="Bearbeiten: Reihenfolge, Notiz, Zeile löschen" className="min-h-11 min-w-11 rounded px-0.5 text-sm font-medium text-brand-700 disabled:opacity-40">
                        ✎<span className="hidden sm:inline"> Bearbeiten</span>
                      </button>
                    )}
                    <span>
                      <span className="hidden sm:inline">Milch </span>kg
                    </span>
                  </span>
                </th>
              )}
              {editing && <th className="px-1 py-2" />}
            </tr>
          </thead>
          <tbody>
            {!editing &&
              rows.map((s) => {
                const tag = earTagParts(s.ear_tag ?? s.animal?.ear_tag ?? '')
                const tvd = tag.tail
                const sessionDate = isoDate(bank.bank.session_date) ?? ''
                const dim = s.lastBirth ? Math.round((Date.parse(`${sessionDate}T00:00:00Z`) - Date.parse(`${s.lastBirth}T00:00:00Z`)) / 86_400_000) : null
                const done = s.milk_kg != null && Number(s.milk_kg) > 0
                const hl = highlight.get(s.id)
                const lambs = gone.get(s.id)
                const last = s.animal_id ? lastMilk(history?.get(s.animal_id) ?? [], sessionDate) : null
                const b = s.animal_id ? bars?.get(s.animal_id) : undefined
                const barsOf = b && (b.levels.length > 0 || b.scc.length > 0) ? b : undefined
                const litter = s.animal_id ? litters?.get(s.animal_id) : undefined
                const selected = entry?.slotId === s.id
                // offene Zeile verändert: andere Zeilen abgeblendet und taub, ein Fehltipp tut nichts
                const muted = !!entry?.dirty && !selected
                const milkLabel = s.animal?.lauf_nr ?? tvd
                const light = lights.get(s.id)
                return (
                  <Fragment key={s.id}>
                    <tr
                      ref={selected ? entryRowRef : undefined}
                      onClick={(e) => {
                        // TVD-Link und Hinweise (MilkTip) behalten ihre eigene Wirkung
                        if ((e.target as Element).closest('a, button, input, form')) return
                        tapSlot(s)
                      }}
                      className={`scroll-mt-12 ${selected ? 'border-t-2 border-brand-600 bg-brand-50' : `border-b ${done ? 'bg-green-50/60' : ''}`} ${muted ? 'pointer-events-none opacity-50' : ''} ${canWrite && !selected ? 'cursor-pointer' : ''}`}
                    >
                      <td className={`px-1.5 py-0 align-middle ${selected ? 'shadow-[inset_4px_0_0_var(--brand-600)]' : ''}`}>
                        {/* Platz in der Farbe der Ampel, daneben die Sterne der Merklisten */}
                        <div className="flex items-center gap-1.5">
                          {light ? (
                            <MilkTip text={lightText(light)} className="-m-1 block p-1">
                              <span className={`grid h-[18px] min-w-[18px] place-items-center px-1 text-xs font-bold leading-none ${LIGHT_LOOK[light.light]}`}>{s.position}</span>
                            </MilkTip>
                          ) : (
                            <span className="text-[11px] leading-tight text-gray-500">{s.position}.</span>
                          )}
                          {lambs && (
                            <MilkTip text={lambsGoneText(lambs)} className={`-m-1 block p-1 text-lg leading-[18px] ${GONE_COLOR.text}`}>
                              {lambs.all ? '★' : '☆'}
                            </MilkTip>
                          )}
                          {hl && (
                            <MilkTip text={`Merkliste: ${hl.join(' / ')}`} className="-m-1 flex p-1 text-lg leading-[18px]">
                              {hl.map((name) => (
                                <span key={name} className={colors.get(name)?.text ?? 'text-sky-600'}>
                                  ★
                                </span>
                              ))}
                            </MilkTip>
                          )}
                        </div>
                        <div className="flex items-baseline gap-1">
                          {/* gewählt grösser, vierstellige Nummern nicht: sonst wird die Tabelle am Handy zu breit */}
                          <span className={`${selected && (s.animal?.lauf_nr ?? '').length < 4 ? 'text-3xl' : 'text-2xl'} font-bold leading-none text-gray-900`} title={s.animal?.name ?? undefined}>
                            {s.animal?.lauf_nr ?? (s.animal ? '–' : <span className="text-base text-amber-700">unbekannt</span>)}
                          </span>
                          {s.withdrawalUntil && s.withdrawalUntil >= sessionDate && (
                            <MilkTip text={`Milch-Absetzfrist bis ${fmtDate(s.withdrawalUntil)}`} className="-m-1 p-1 text-base font-bold leading-none text-red-700">
                              ⚠
                            </MilkTip>
                          )}
                          {s.notes && (
                            <MilkTip text={`Notiz: ${s.notes}`} className="-m-1 p-1 text-xs text-brand-700">
                              ✎
                            </MilkTip>
                          )}
                        </div>
                      </td>
                      <td className="px-1 py-0.5 text-center align-middle tabular-nums">
                        {s.animal_id ? (
                          <Link to={tierInfoPath(moduleKey, s.animal_id)} title={`${label(s)} – Tier-Info`} aria-label={`${label(s)}, Tier-Info öffnen`} className="block underline underline-offset-2">
                            <div className="text-[11px] leading-tight text-gray-500">{tag.head || '\u00a0'}</div>
                            <div className="text-xl font-semibold leading-none text-gray-800">{tvd || '–'}</div>
                          </Link>
                        ) : (
                          <>
                            <div className="text-[11px] leading-tight text-gray-500">{tag.head || '\u00a0'}</div>
                            <div className="text-xl font-semibold leading-none text-gray-800">{tvd || '–'}</div>
                          </>
                        )}
                      </td>
                      <td className="px-1 py-0.5 text-center align-middle tabular-nums">
                        <MilkTip text={last ? `Letzte Wägung ${fmtDate(last.date)}` : 'Keine frühere Wägung'} className="block w-full min-w-10 py-0.5">
                          <span className="block text-base font-medium leading-tight text-gray-800">{last ? (Math.round(last.kg * 10) / 10).toFixed(1) : '–'}</span>
                          <span className="block text-xs leading-tight text-gray-500">{dim != null && dim >= 0 ? dim : '–'}</span>
                        </MilkTip>
                      </td>
                      <td className="px-0.5 py-0 align-middle">
                        {(barsOf || litter) && (
                          <ChartTip data={rowChartTip(barsOf, litter ? litterText(litter, sheep) : null)} className="mx-auto flex flex-col items-center">
                            {barsOf && <LactationSpark levels={barsOf.levels} scc={barsOf.scc} small />}
                            {litter && <LitterLambs litter={litter} sheep={sheep} width={20} maxWidth={66} />}
                          </ChartTip>
                        )}
                      </td>
                      <td className="px-1 py-0 align-middle">
                        <MilkValue kg={selected && entry ? entry.draft : kgOf(s.milk_kg)} canWrite={canWrite} selected={selected} label={milkLabel} light={lights.get(s.id)?.light} onTap={() => tapSlot(s)} />
                      </td>
                    </tr>
                    {selected && entry && (
                      <tr ref={entryBarRef} className="border-b-2 border-brand-600 bg-brand-50">
                        <td colSpan={5} className="px-1 pb-2 pt-1 shadow-[inset_4px_0_0_var(--brand-600)]">
                          <MilkEntryBar
                            entry={entry}
                            label={milkLabel}
                            step={milking.step}
                            holdStep={milking.holdStep}
                            onBump={(d) => setEntry((e) => bumpDraft(e, d))}
                            onSet={(kg) => setEntry((e) => setDraft(e, kg))}
                            onStartEdit={() => setEntry((e) => startEntryEdit(e))}
                            onConfirm={confirmMilk}
                            onCancel={() => setEntry((e) => cancelEntry(e))}
                          />
                          {light && <p className="px-1 pt-1.5 text-sm leading-tight text-gray-800">{lightText(light)}</p>}
                          <div className="mt-1.5 flex gap-1.5">
                            <RowAction icon="⛔" label={s.no_weigh ? 'Doch wägen' : 'Nicht wägen'} pressed={!!s.no_weigh} onClick={() => void toggleNoWeigh(s)} />
                            {onMark && s.animal_id && <RowAction icon="★" label="Markieren" onClick={() => onMark(s)} />}
                            <RowAction
                              icon="✎"
                              label="Notiz"
                              onClick={() => {
                                if (!entry.dirty) setEntry(null)
                                openNote(s)
                              }}
                            />
                            <RowAction icon="🗑" label="Entfernen" danger onClick={() => void removeSlot(s)} />
                          </div>
                        </td>
                      </tr>
                    )}
                    {noteFor === s.id && (
                      <tr className="border-b bg-gray-50">
                        <td colSpan={5} className="px-2 py-2">
                          <form
                            className="flex gap-2"
                            onSubmit={(e) => {
                              e.preventDefault()
                              void saveNote(s)
                            }}
                          >
                            <input type="text" value={noteText} onChange={(e) => setNoteText(e.target.value)} autoFocus placeholder="Notiz" aria-label={`Notiz zu ${label(s)}`} className="min-h-11 min-w-0 flex-1 rounded-lg border-2 border-gray-300 px-3 text-base" />
                            <button type="button" onClick={() => setNoteFor(null)} aria-label="Notiz abbrechen" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-gray-300 bg-white text-lg text-gray-700">
                              ✕
                            </button>
                            <button type="submit" className="min-h-11 rounded-lg bg-brand-700 px-4 font-semibold text-white">
                              OK
                            </button>
                          </form>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            {editing && rows.map((s, idx) => (
              <tr
                key={s.id}
                ref={(el) => {
                  rowRefs.current[idx] = el
                }}
                onPointerMove={dragOver}
                className={`border-b last:border-0 ${s.weighed ? 'bg-green-50' : ''} ${
                  dragId === s.id ? 'bg-brand-50 shadow-inner' : ''
                }`}
              >
                {editing && (
                  <td className="px-1 py-0 align-middle">
                    <span
                      onPointerDown={(e) => startDrag(e, s.id)}
                      onPointerMove={dragOver}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                      role="button"
                      aria-label={`${label(s)} verschieben`}
                      title="Zum Verschieben ziehen"
                      className="flex h-11 w-8 cursor-grab touch-none select-none items-center justify-center text-lg leading-none text-gray-500 active:cursor-grabbing active:text-brand-700"
                    >
                      ⣿
                    </span>
                  </td>
                )}
                {editing && (
                  <td className="px-1 py-0 align-middle text-xs text-gray-500">
                    {byOriginal[idx] ? `${byOriginal[idx].original_position}. ${shortLabel(byOriginal[idx])}` : ''}
                  </td>
                )}
                {!editing && (
                  <td className="px-0 py-0 align-middle">
                    <label className="grid h-11 w-11 place-items-center" title="gewogen">
                      <input
                        type="checkbox"
                        checked={s.weighed}
                        disabled={!canWrite}
                        onChange={() => toggleWeighed(s)}
                        className="h-6 w-6"
                        aria-label={`${label(s)} gewogen`}
                      />
                    </label>
                  </td>
                )}
                <td className="px-2 py-0 align-middle">
                  <span className="text-2xl font-bold leading-none text-gray-800">{s.animal?.lauf_nr ?? '–'}</span>
                  <span className="ml-1 text-xs text-gray-500">{editing ? idx + 1 : s.position}.</span>
                </td>
                <td className="px-2 py-0 align-middle">
                  <div className="truncate text-sm font-medium text-gray-800">
                    {s.animal?.name ?? (s.animal ? '' : <span className="text-amber-700">unbekannt</span>)}
                  </div>
                  {s.withdrawalUntil && s.withdrawalUntil >= (isoDate(bank.bank.session_date) ?? '') && (
                    <div className="text-xs font-semibold text-red-700">
                      ⚠ Milch-Absetzfrist bis {fmtDate(s.withdrawalUntil)}
                    </div>
                  )}
                  {/* Zweite Zeile kostet ~14 px mal zwölf. Auf kurzen Schirmen
                      weicht sie, damit Häkchen und Laufnummer ohne Scrollen
                      sichtbar bleiben — auf hohen Geräten ist sie da. */}
                  <div className="hidden text-xs text-gray-500 [@media(min-height:760px)]:block">
                    {shortEarTag(s.ear_tag)}
                    {s.transponder && s.transponder !== s.ear_tag ? ` · ${s.transponder}` : ''}
                  </div>
                </td>
                {!editing && (
                <td className="px-2 py-0 align-middle">
                  {noteFor === s.id ? (
                    <form
                      className="flex gap-1"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void saveNote(s)
                      }}
                    >
                      <input
                        type="text"
                        value={noteText}
                        onChange={(e) => setNoteText(e.target.value)}
                        autoFocus
                        className="min-h-11 w-full min-w-[8rem] rounded border border-gray-300 px-2 py-1 text-base"
                      />
                      <button type="submit" className="link-btn min-h-11 rounded bg-brand-700 px-3 py-1 text-sm text-white">
                        OK
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => canWrite && openNote(s)}
                      className="flex min-h-11 items-center gap-1 text-left text-xs text-gray-600"
                      title="Notiz zur Wägung (wird ins Journal des Tiers kopiert)"
                    >
                      <span className="text-gray-500">✎</span>
                      <span className={s.notes ? '' : 'text-gray-300'}>{s.notes ?? 'Notiz'}</span>
                    </button>
                  )}
                </td>
                )}
                <td className="whitespace-nowrap px-1 py-0 align-middle text-xs">
                  {editing ? (
                    <div className="flex">
                      <button type="button" onClick={() => move(idx, -1)} disabled={idx === 0} className="grid h-11 w-10 place-items-center rounded text-base text-gray-600 disabled:opacity-30" aria-label="nach oben">
                        ▲
                      </button>
                      <button type="button" onClick={() => move(idx, 1)} disabled={idx === rows.length - 1} className="grid h-11 w-10 place-items-center rounded text-base text-gray-600 disabled:opacity-30" aria-label="nach unten">
                        ▼
                      </button>
                      <button type="button" onClick={() => (noteFor === s.id ? setNoteFor(null) : openNote(s))} title={s.notes ? `Notiz: ${s.notes}` : 'Notiz zur Wägung (wird ins Journal des Tiers kopiert)'} aria-label="Notiz" className={`grid h-11 w-10 place-items-center rounded text-lg ${s.notes ? 'text-brand-700' : 'text-gray-400'}`}>
                        ✎
                      </button>
                      <button type="button" onClick={() => removeSlot(s)} className="grid h-11 w-10 place-items-center rounded text-xl leading-none text-red-700" title="Zeile löschen (falsch eingegeben)" aria-label="Zeile löschen">
                        ×
                      </button>
                    </div>
                  ) : (
                    canWrite && (
                    <button type="button" onClick={() => removeSlot(s)} className="grid h-11 w-11 place-items-center rounded text-lg leading-none text-red-700" title="Zeile löschen (falsch eingegeben)">
                      ×
                    </button>
                    )
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-center text-gray-500">
                  Noch keine Lesung.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {editing && noteFor && (() => {
        const s = rows.find((x) => x.id === noteFor)
        if (!s) return null
        return (
          <form
            className="flex gap-2 rounded-lg bg-gray-50 p-2"
            onSubmit={(e) => {
              e.preventDefault()
              void saveNote(s)
            }}
          >
            <input type="text" value={noteText} onChange={(e) => setNoteText(e.target.value)} autoFocus placeholder={`Notiz zu ${label(s)}`} className="min-h-11 min-w-0 flex-1 rounded-lg border-2 border-gray-300 px-3 text-base" />
            <button type="submit" className="min-h-11 rounded-lg bg-brand-700 px-4 font-semibold text-white">
              OK
            </button>
          </form>
        )
      })()}
    </div>
  )
}

/** Abschluss der Wägung: in welchen Tiergruppen (Modul Tiere) die gewogenen Tiere stehen. Die Melkgruppe ist die
 * gemolkene Gruppe mit den meisten dieser Tiere (sonst die häufigste). Wer woanders oder in keiner Gruppe steht, wird
 * genannt; mit einem Knopf kommen diese Tiere ab dem Wägetag in die Melkgruppe. */
function GroupCheck({ moduleKey, date, animalIds, labels, onMoved }: { moduleKey: string; date: string; animalIds: string[]; labels: Record<string, string>; onMoved: () => void }) {
  const canMove = useHasPermission('tiere:herden:write') && !!animalProvider(moduleKey)
  const [herd, setHerd] = useState<HerdData | null>(null)
  const [busy, setBusy] = useState(false)
  const key = animalIds.join(',')
  const load = useCallback(() => loadHerdData().then(setHerd).catch(() => setHerd(null)), [])
  useEffect(() => {
    void load()
  }, [load, key])
  if (!herd || animalIds.length === 0) return null
  const groupOf = new Map(animalIds.map((id) => {
    const m = memberAt(herd, id, date)
    return [id, m ? (herd.groups.find((g) => g.id === m.group_id) ?? null) : null] as const
  }))
  const count = new Map<string, number>()
  for (const g of groupOf.values()) if (g) count.set(g.id, (count.get(g.id) ?? 0) + 1)
  const ranked = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => herd.groups.find((g) => g.id === id)!)
  const target = ranked.find((g) => g.milking) ?? ranked[0] ?? null
  if (!target) return <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">Keines der gewogenen Tiere steht in einer Tiergruppe.</p>
  const off = animalIds.filter((id) => groupOf.get(id)?.id !== target.id)
  if (off.length === 0) return <p className="text-sm text-green-800">✓ Alle {animalIds.length} gewogenen Tiere stehen in «{target.name}».</p>
  async function move() {
    setBusy(true)
    try {
      const ids = new Set(off)
      const refs = ((await animalProvider(moduleKey)?.listAnimals()) ?? []).filter((r) => ids.has(r.id))
      // saugende Lämmer/Kälber der Tiere ziehen mit (lib/herds moveAnimals)
      const { companions } = await moveAnimals(herd!, { toGroup: target!, fromGroup: null, date, animals: refs, counts: {}, dryOff: false })
      await refreshHerdData()
      await load()
      // andere Gruppe = evtl. andere Wägeregeln für die Ampel
      onMoved()
      notifySuccess(`${refs.length}${andYoung(companions)} nach «${target!.name}» verschoben`)
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 rounded bg-amber-50 p-2 text-sm text-amber-900">
      <p>
        <b>{off.length} {off.length === 1 ? 'Tier steht' : 'Tiere stehen'} nicht in «{target.name}»</b>, wo die meisten gewogenen Tiere sind:{' '}
        {off.map((id) => {
          const g = groupOf.get(id)
          return `${labels[id] || '?'} (${g ? g.name : 'ohne Gruppe'})`
        }).join(', ')}
      </p>
      {canMove && (
        <button type="button" disabled={busy} onClick={() => void move()} className="min-h-11 rounded-lg border-2 border-amber-600 bg-white px-3 font-semibold text-amber-900 disabled:opacity-50">
          {busy ? 'verschiebe …' : `Alle ${off.length} ab ${fmtDate(date)} nach «${target.name}»`}
        </button>
      )}
    </div>
  )
}

/** Info zu Laktationen und letztem Wurf einer Zeile: Zahlen je Laktation (lib/cardInfo.ts sparkTip), der Wurf als Satz */
function rowChartTip(bars: LactationBars | undefined, litter: string | null): ChartTipData {
  if (!bars) return { title: 'Letzter Wurf', rows: [], note: litter ?? undefined }
  const t = sparkTip(bars.levels, bars.scc)
  return { ...t, note: [litter, t.note].filter(Boolean).join('. ') || undefined }
}

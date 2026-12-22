import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useKeepAwake } from '@fmis/core/stallMode'
import { Link, useSearchParams } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import { getCurrentUserEmail } from '@fmis/core/auth'
import AnimalOption from '@fmis/core/AnimalOption'
import { useDb } from '@fmis/core/DbContext'
import { animalText, shortEarTag } from '@fmis/core/earTag'
import AnimalTag from '@fmis/core/AnimalTag'
import { tierInfoPath } from '../lib/animalLinks'
import FooterBar from '@fmis/core/FooterBar'
import NumberInput from '@fmis/core/NumberInput'
import { notifyError, notifyInfo, errorText } from '@fmis/core/toast'
import { matchRead, useTagReader } from '@fmis/core/tagReader'
import TagReaderButton from '@fmis/core/TagReaderButton'
import AnimalWarnings from '../components/AnimalWarnings'
import { animalWarnings, eventsOf, loadAnimalEvents, RECENT_PREGNANT_DAYS, type AnimalWarning } from '../lib/animalWarnings'
import { useQuery } from '../hooks/useQuery'
import { softDeleteRow, upsertRow } from '../db/write'
import { inTransaction } from '../db/transaction'
import { fmtDate, isoDate, localTodayIso, num } from '../lib/format'
import { examiners, fmtDuration, fmtTimeRange, fromWeeks, groupRounds, isYoung, matchAnimals, METHOD_LABEL, RESULT_LABEL, summarize, tagDigits, toWeeks, uniqueMatch, type PregnancyRound } from '../lib/pregnancy'
import { speciesOf, speciesTerms } from '../lib/species'
import HoldButton from '../components/HoldButton'
import FertalysPaste from '../components/FertalysPaste'
import PersonPicker from '../components/PersonPicker'
import PresetHint from '../components/PresetHint'
import ResumeGate, { RESUME_HOLD_MS } from '../components/ResumeGate'
import type { Animal, DurationUnit, PregnancyCheck, PregnancyMethod, PregnancyResult } from '../types'
import PageTitle from '@fmis/core/PageTitle'

async function loadData(pg: PGlite) {
  const [animals, checks, events] = await Promise.all([
    pg.query<Animal>("select * from animals where deleted_at is null and status = 'aktiv' and coalesce(sex, 'w') = 'w' order by lauf_nr nulls last, ear_tag"),
    pg.query<PregnancyCheck>('select * from pregnancy_checks where deleted_at is null order by recorded_at desc'),
    loadAnimalEvents(pg),
  ])
  return {
    events,
    animals: animals.rows,
    checks: checks.rows.map((c) => ({
      ...c,
      check_date: isoDate(c.check_date)!,
      weeks: num(c.weeks),
      recorded_at: (c.recorded_at as unknown) instanceof Date ? (c.recorded_at as unknown as Date).toISOString() : String(c.recorded_at),
    })),
  }
}

const RESULTS: { key: PregnancyResult; label: string; icon: string; cls: string }[] = [
  { key: 'ja', label: 'trächtig', icon: '✓', cls: 'bg-green-700 text-white active:bg-green-800' },
  { key: 'nein', label: 'leer', icon: '✗', cls: 'bg-gray-700 text-white active:bg-gray-800' },
  { key: 'unsicher', label: 'unsicher', icon: '?', cls: 'bg-amber-700 text-white active:bg-amber-800' },
]
const BADGE: Record<PregnancyResult, string> = { ja: 'bg-green-100 text-green-800', nein: 'bg-gray-200 text-gray-800', unsicher: 'bg-amber-100 text-amber-900' }
const DURATION_CHIPS: Record<DurationUnit, number[]> = { wochen: [4, 6, 8, 10, 12, 14, 16, 18, 20], tage: [30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140] }
const UNIT_LABEL: Record<DurationUnit, string> = { wochen: 'Wochen', tage: 'Tage' }
const label = (a: Animal | undefined) => (a ? animalText(a) : 'unbekanntes Tier')
/** Tier auf der Seite: Laufnr + TVD (mit Link zur Tier-Info, ausser in Knöpfen) + Name. */
function Tier({ a, moduleKey, link = true }: { a: Animal | undefined; moduleKey: string; link?: boolean }) {
  return a ? <AnimalTag animal={a} to={link ? tierInfoPath(moduleKey, a.id) : undefined} /> : <>unbekanntes Tier</>
}
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })
const METHODS: { key: PregnancyMethod; icon: string }[] = [
  { key: 'auge', icon: '👁' },
  { key: 'farbtupfer', icon: '🎨' },
  { key: 'ultraschall', icon: '🔊' },
  // nur beim Rind: rektal untersucht, FERTALYS (Test aus der Milchprobe)
  { key: 'rektal', icon: '✋' },
  { key: 'fertalys', icon: '🧪' },
]
const roundTitle = (r: Pick<PregnancyRound, 'date' | 'examiner' | 'method'>) =>
  [fmtDate(r.date), r.examiner || 'ohne Angabe', r.method ? METHOD_LABEL[r.method] : null].filter(Boolean).join(' · ')

// Laufender Durchgang und zuletzt gewählte Person/Methode je Gerät (Durchgang = Einträge mit gleicher round_id)
const roundKey = (moduleKey: string) => `fmis_${moduleKey}_pregnancy_round`
const modeKey = (moduleKey: string) => `fmis_${moduleKey}_pregnancy_mode`
const lastKey = (moduleKey: string) => `fmis_${moduleKey}_pregnancy_last`
function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null
  } catch {
    return null
  }
}
function writeJson(key: string, value: unknown) {
  try {
    if (value == null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ohne Speicher: Durchgang gilt nur bis zum Neuladen
  }
}

/** Trächtigkeitsuntersuchung schnell erfassen (v.a. am Handy). Zu Beginn eines Durchgangs:
 * wer untersucht, mit welcher Methode. Dann letzte Ziffern der Ohrmarke oder Lesegerät →
 * Ergebnis antippen → gespeichert, nächstes Tier. Liste des Durchgangs darunter, neueste oben. */
export default function PregnancyEntry({ moduleKey }: { moduleKey: string }) {
  const db = useDb()
  const terms = speciesTerms(moduleKey)
  // Rindvieh: Einzelbefund ohne Durchgang (Tierarzt touchiert einzelne Kühe), Durchgang nur auf Wunsch
  const cattle = speciesOf(moduleKey) === 'cattle'
  const methods = cattle ? METHODS : METHODS.filter((m) => m.key !== 'rektal' && m.key !== 'fertalys')
  const { data } = useQuery(loadData)
  const allAnimals = useMemo(() => data?.animals ?? [], [data])
  const byId = useMemo(() => new Map(allAnimals.map((a) => [a.id, a])), [allAnimals])
  const checks = useMemo(() => data?.checks ?? [], [data])
  const rounds = useMemo(() => groupRounds(checks), [checks])
  const knownExaminers = useMemo(() => examiners(checks), [checks])
  // Frühere Durchgänge: zuerst die letzten 12, auf Wunsch alle
  const [allRounds, setAllRounds] = useState(false)

  // ---- Durchgang
  const [round, setRoundState] = useState<PregnancyRound | null>(() => {
    const r = readJson<PregnancyRound>(roundKey(moduleKey))
    return r ? { ...r, unit: r.unit ?? 'wochen' } : null
  })
  // laufender Durchgang: Bildschirm bleibt an
  useKeepAwake(round != null)
  function setRound(r: PregnancyRound | null) {
    setRoundState(r)
    // Einzelbefunde laufen nicht weiter (kein «Weiter mit Durchgang» beim nächsten Öffnen)
    writeJson(roundKey(moduleKey), r?.single ? null : r)
    if (r) writeJson(lastKey(moduleKey), { examiner: r.examiner, method: r.method, unit: r.unit })
  }
  // Ein gespeicherter oder wieder gewählter Durchgang läuft erst nach 1 s Gedrückthalten weiter (ResumeGate)
  const [armedId, setArmedId] = useState<string | null>(null)
  const last = readJson<{ examiner: string | null; method: PregnancyMethod | null; unit?: DurationUnit }>(lastKey(moduleKey))
  const [startDate, setStartDate] = useState(localTodayIso)
  // Lämmer unter 7 Monaten (am Datum des Durchgangs) gehören nicht in die Untersuchung
  const refDate = round?.date ?? startDate
  const animals = useMemo(() => allAnimals.filter((a) => !isYoung(a, refDate)), [allAnimals, refDate])
  const lambs = allAnimals.length - animals.length
  const [startExaminer, setStartExaminer] = useState(() => last?.examiner ?? '')
  // ?methode=<key> (Suche über alles, z.B. «touchieren») wählt die Methode vor
  const [startMethod, setStartMethod] = useState<PregnancyMethod | null>(() => {
    const m = new URLSearchParams(window.location.search).get('methode')
    return METHODS.some((x) => x.key === m) ? (m as PregnancyMethod) : (last?.method ?? null)
  })
  const [startUnit, setStartUnit] = useState<DurationUnit>(() => last?.unit ?? 'wochen')
  // Vorbelegung aus dem letzten Eintrag, falls dieses Gerät noch nichts gespeichert hat
  useEffect(() => {
    if (last || !rounds.length) return
    setStartExaminer((e) => e || rounds[0].examiner || '')
    setStartMethod((m) => m ?? rounds[0].method)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rounds.length])
  const [editRound, setEditRound] = useState(false)
  // ?fertalys=1 (Suche über alles): gleich «FERTALYS-Mail einfügen»
  const [fertalysOpen, setFertalysOpen] = useState(() => new URLSearchParams(window.location.search).has('fertalys'))
  // früheren Durchgang nur ansehen (?durchgang=…), ohne ihn fortzusetzen — bleibt beim Zurück aus der Tierseite
  const [params, setParams] = useSearchParams()
  const viewing = params.get('durchgang')
  // andere Angaben der Adresse bleiben (z.B. ?fokus= im Stallkalender, wo diese Seite eingebettet ist)
  const setViewing = (id: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        if (id) next.set('durchgang', id)
        else next.delete('durchgang')
        return next
      },
      { replace: !id },
    )

  // Einzeln: Tier → Ergebnis. Liste: mehrere Tiere sammeln (+ oder Lesegerät), dann ein Ergebnis für alle.
  // ?tier=<id> (Menü «Erfassen» in der Tier-Info): dieses Tier einzeln vorgewählt, sobald der Durchgang läuft
  const [preset] = useState(() => new URLSearchParams(window.location.search).get('tier'))
  const [mode, setModeState] = useState<'einzeln' | 'liste'>(() => (!preset && readJson<string>(modeKey(moduleKey)) === 'liste' ? 'liste' : 'einzeln'))
  function setMode(m: 'einzeln' | 'liste') {
    setModeState(m)
    writeJson(modeKey(moduleKey), m)
  }
  const [list, setList] = useState<{ id: string; fromReader: boolean }[]>([])
  function addToList(id: string, viaReader: boolean) {
    if (list.some((x) => x.id === id)) {
      // nicht still leeren: sonst wirkt der zweite Tipp wie verschluckt
      const a = data?.animals.find((x) => x.id === id)
      notifyInfo(`${a ? animalText({ lauf_nr: a.lauf_nr, ear_tag: a.ear_tag }) : 'Das Tier'} ist schon in der Liste`)
    }
    setList((prev) => (prev.some((x) => x.id === id) ? prev : [{ id, fromReader: viaReader }, ...prev]))
    setQuery('')
    setPicked(null)
  }
  const removeFromList = (id: string) => setList((prev) => prev.filter((x) => x.id !== id))
  // Warnungen nach dem Speichern (z.B. leer nach trächtig): ignorieren oder auf eine Merkliste
  const [after, setAfter] = useState<{ animalId: string; warnings: AnimalWarning[] }[]>([])
  const events = data?.events
  const warningsFor = (id: string, result?: PregnancyResult) =>
    events && round ? animalWarnings(id, eventsOf(events, id), { kind: 'pregnancy', date: round.date, result, roundId: round.id }, speciesOf(moduleKey)) : []

  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | null>(preset)
  const [weeks, setWeeks] = useState('')
  const [fromReader, setFromReader] = useState(false)
  const [saving, setSaving] = useState(false)
  const [flash, setFlash] = useState<{ text: string; tone: 'ok' | 'info' } | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  function showFlash(text: string, tone: 'ok' | 'info' = 'ok') {
    setFlash({ text, tone })
    setTimeout(() => setFlash((f) => (f?.text === text ? null : f)), 3000)
  }

  const matches = useMemo(() => (picked ? [] : matchAnimals(animals, query)), [animals, query, picked])
  const auto = useMemo(() => (picked ? null : uniqueMatch(animals, query)), [animals, query, picked])
  const animal = picked ? byId.get(picked) : (auto ?? undefined)
  // Eindeutig gefunden: einzeln die Tastatur schliessen, damit die Ergebnis-Knöpfe sichtbar
  // sind; in der Liste ab 4 Ziffern gleich aufnehmen und weiter tippen
  useEffect(() => {
    if (!auto) return
    if (mode === 'einzeln') input.current?.blur()
    else if (query.length >= 4) addToList(auto.id, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, mode])

  const ofRound = round ? checks.filter((c) => (c.round_id ?? `tag:${c.check_date}`) === round.id) : []
  const sum = summarize(ofRound)
  const checkedIds = new Set(ofRound.map((c) => c.animal_id))
  const open = animals.filter((a) => !checkedIds.has(a.id)).length
  const inRound = animal ? ofRound.find((c) => c.animal_id === animal.id) : undefined
  const previous = animal ? checks.find((c) => c.animal_id === animal.id && c.round_id !== round?.id) : undefined
  const inRoundRef = useRef(new Map<string, PregnancyCheck>())
  inRoundRef.current = new Map(ofRound.map((c) => [c.animal_id, c]))

  function start() {
    if (!startMethod) return
    const id = crypto.randomUUID()
    setRound({ id, date: startDate, examiner: startExaminer.trim() || null, method: startMethod, unit: startUnit })
    setArmedId(id)
    setEditRound(false)
    setTimeout(() => input.current?.focus(), 0)
  }
  /** Einzelbefund: wie ein Durchgang erfassen, aber ohne round_id; die Liste zeigt die Einzelbefunde dieses Tages. */
  function startSingle() {
    if (!startMethod) return
    const id = `tag:${startDate}`
    setModeState('einzeln')
    setRound({ id, date: startDate, examiner: startExaminer.trim() || null, method: startMethod, unit: startUnit, single: true })
    setArmedId(id)
    setEditRound(false)
    setTimeout(() => input.current?.focus(), 0)
  }
  /** Person/Methode eines laufenden Durchgangs ändern: gilt für alle seine Einträge (Einzelbefund: nur für die nächsten). */
  async function changeRound() {
    if (!round || !startMethod) return
    const next = { ...round, examiner: startExaminer.trim() || null, method: startMethod, unit: startUnit }
    if (round.single) {
      setRound(next)
      setEditRound(false)
      return
    }
    await inTransaction(db, async (tx) => {
      for (const c of ofRound) await upsertRow(tx, 'pregnancy_checks', { ...c, round_id: c.round_id ?? round.id, examiner: next.examiner, method: next.method, duration_unit: next.unit })
    })
    setRound(next)
    setEditRound(false)
  }
  function stop() {
    reader.setOn(false)
    setRound(null)
    setList([])
    setAfter([])
    reset()
  }

  function reset() {
    setQuery('')
    setPicked(null)
    setWeeks('')
    setFromReader(false)
    input.current?.focus()
  }

  async function writeCheck(animalId: string, result: PregnancyResult, viaReader: boolean, pg: PGlite = db) {
    if (!round) return
    const prev = inRoundRef.current.get(animalId)
    const w = toWeeks(weeks, round.unit)
    // Gleiches Tier im gleichen Durchgang: Eintrag korrigieren statt doppelt
    const base = prev ?? { id: crypto.randomUUID(), recorded_at: new Date().toISOString(), created_by: getCurrentUserEmail(), notes: null }
    await upsertRow(pg, 'pregnancy_checks', {
      ...base,
      animal_id: animalId,
      check_date: round.date,
      result,
      weeks: w ?? prev?.weeks ?? null,
      source: viaReader ? 'reader' : 'manual',
      round_id: prev?.round_id ?? (round.single ? null : round.id),
      examiner: round.examiner,
      method: round.method,
      duration_unit: round.unit,
      deleted_at: null,
    })
  }
  /** Warnungen, die erst mit dem Ergebnis entstehen (z.B. leer nach trächtig). */
  function resultWarnings(ids: string[], result: PregnancyResult) {
    return ids
      .map((id) => ({ animalId: id, warnings: warningsFor(id, result).filter((x) => x.suggestList && !x.suggestRemove) }))
      .filter((x) => x.warnings.length > 0)
  }

  async function save(result: PregnancyResult) {
    if (!animal || !round || saving) return
    setSaving(true)
    try {
      const followUp = resultWarnings([animal.id], result)
      await writeCheck(animal.id, result, fromReader)
      showFlash(`${label(animal)}: ${RESULT_LABEL[result]}${inRound ? ' (korrigiert)' : ''}`)
      setAfter(followUp)
      reset()
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  async function saveList(result: PregnancyResult) {
    if (!round || saving || list.length === 0) return
    setSaving(true)
    try {
      const followUp = resultWarnings(list.map((x) => x.id), result)
      // eine Transaktion für die ganze Liste (ein IndexedDB-Flush statt einer je Tier)
      await inTransaction(db, async (tx) => {
        for (const x of list) await writeCheck(x.id, result, x.fromReader, tx)
      })
      showFlash(`${list.length} ${list.length === 1 ? 'Tier' : 'Tiere'}: ${RESULT_LABEL[result]}`)
      setAfter(followUp)
      setList([])
      setWeeks('')
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  // ---- Lesegerät (zentral, core/tagReader): einzeln wählt jede Lesung das Tier, in der
  // Liste kommt es dazu. Schon im Durchgang erfasste Tiere werden ignoriert (übersteuerbar).
  const reader = useTagReader({
    moduleKey,
    multi: mode === 'liste',
    context: `${round?.id ?? ''}|${mode}`,
    duplicate: (read) => {
      const a = matchRead(read, animals)
      if (!a) return null
      if (mode === 'liste' && list.some((x) => x.id === a.id)) return `${label(a)} schon in der Liste`
      const done = inRoundRef.current.get(a.id)
      return done ? `${label(a)} im Durchgang schon erfasst (${RESULT_LABEL[done.result]})` : null
    },
    onRead: (read) => {
      const a = matchRead(read, animals)
      if (!a) return { text: `${shortEarTag(read.earTag)}: kein aktives weibliches Tier in der Liste`, tone: 'error' }
      if (mode === 'liste') {
        addToList(a.id, true)
        return `${label(a)} dazu (${list.length + 1} in der Liste)`
      }
      setPicked(a.id)
      setQuery(tagDigits(a).slice(-4))
      setFromReader(true)
      return `Gelesen: ${label(a)}`
    },
  })

  // ---- Liste: Bearbeiten
  const editing = editId ? checks.find((c) => c.id === editId) : undefined
  const [editWeeks, setEditWeeks] = useState('')
  const [confirmDel, setConfirmDel] = useState(false)
  function startEdit(c: PregnancyCheck) {
    setEditId(c.id)
    setEditWeeks(fromWeeks(c.weeks, c.duration_unit ?? 'wochen'))
    setConfirmDel(false)
  }
  async function saveEdit(result: PregnancyResult) {
    if (!editing) return
    try {
      await upsertRow(db, 'pregnancy_checks', { ...editing, result, weeks: toWeeks(editWeeks, editing.duration_unit ?? 'wochen') })
      setEditId(null)
    } catch (e) {
      notifyError(`Nicht gespeichert: ${errorText(e)}`)
    }
  }

  const chip = (on: boolean) => `min-h-11 min-w-11 shrink-0 rounded-full border-2 px-3 text-sm ${on ? 'border-brand-700 bg-brand-700 font-semibold text-white' : 'border-gray-400 bg-white text-gray-800'}`

  function addCurrent() {
    const a = animal ?? (matches.length === 1 ? matches[0] : undefined)
    if (!a) return
    addToList(a.id, false)
    input.current?.focus()
  }

  const durationChips = round && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1" aria-label={`Trächtigkeitsdauer in ${UNIT_LABEL[round.unit]} (optional)`}>
      <span className="shrink-0 text-xs font-medium text-gray-800">{UNIT_LABEL[round.unit]}</span>
      {DURATION_CHIPS[round.unit].map((w) => (
        <button key={w} type="button" className={chip(weeks === String(w))} onClick={() => setWeeks(weeks === String(w) ? '' : String(w))}>
          {w}
        </button>
      ))}
      <NumberInput className="min-h-11 w-16 shrink-0 rounded-lg border-2 border-gray-400 px-2 text-base" value={weeks} onChange={(e) => setWeeks(e.target.value)} placeholder="…" aria-label={UNIT_LABEL[round.unit]} />
    </div>
  )

  // ---- Start eines Durchgangs (auch: Person/Methode ändern)
  const roundForm = (
    <section className="space-y-3 rounded-2xl border-2 border-brand-700 bg-white p-3 shadow-lg">
      <h2 className="text-lg font-bold text-gray-900">{editRound ? (round?.single ? 'Einzelbefund ändern' : 'Durchgang ändern') : cattle ? 'Trächtigkeit untersuchen' : 'Neuer Durchgang'}</h2>
      {!editRound && (
        <label className="flex items-center justify-between gap-2 text-sm font-medium text-gray-800">
          Datum
          <input type="date" className="min-h-11 rounded-lg border-2 border-gray-400 px-2 text-base" value={startDate} onChange={(e) => e.target.value && setStartDate(e.target.value)} />
        </label>
      )}
      <div className="space-y-1.5">
        <label htmlFor="examiner" className="block text-sm font-medium text-gray-800">
          Wer untersucht?
        </label>
        <PersonPicker id="examiner" value={startExaminer} onChange={setStartExaminer} recent={knownExaminers} placeholder="z.B. Tierarzt Muster" />
      </div>
      <div className="space-y-1.5">
        <div className="text-sm font-medium text-gray-800">Methode</div>
        <div className={`grid gap-2 grid-cols-3`}>
          {methods.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setStartMethod(m.key)}
              className={`min-h-14 rounded-xl border-2 text-base font-semibold ${startMethod === m.key ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-400 bg-white text-gray-800'}`}
            >
              <span className="block text-xl leading-none">{m.icon}</span>
              {METHOD_LABEL[m.key]}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-gray-800">Trächtigkeitsdauer in</span>
        <div className="flex rounded-xl border-2 border-gray-400 p-0.5" role="radiogroup" aria-label="Einheit der Trächtigkeitsdauer">
          {(['wochen', 'tage'] as const).map((u) => (
            <button key={u} type="button" role="radio" aria-checked={startUnit === u} onClick={() => setStartUnit(u)} className={`min-h-11 rounded-lg px-4 text-base font-semibold ${startUnit === u ? 'bg-brand-700 text-white' : 'text-gray-800'}`}>
              {UNIT_LABEL[u]}
            </button>
          ))}
        </div>
      </div>
      <div className="flex gap-2">
        {editRound && (
          <button type="button" className="min-h-12 rounded-xl border-2 border-gray-400 bg-white px-4 text-base" onClick={() => setEditRound(false)}>
            Abbrechen
          </button>
        )}
        {cattle && !editRound && (
          <button
            type="button"
            disabled={!startMethod}
            onClick={startSingle}
            className="min-h-12 flex-1 rounded-xl bg-brand-700 px-4 text-lg font-bold text-white shadow active:bg-brand-800 disabled:opacity-40"
          >
            Einzelbefund
          </button>
        )}
        <button
          type="button"
          disabled={!startMethod}
          onClick={() => void (editRound ? changeRound() : start())}
          className={
            cattle && !editRound
              ? 'min-h-12 rounded-xl border-2 border-brand-700 bg-white px-3 text-base font-semibold text-brand-800 disabled:opacity-40'
              : 'min-h-12 flex-1 rounded-xl bg-brand-700 px-4 text-lg font-bold text-white shadow active:bg-brand-800 disabled:opacity-40'
          }
        >
          {editRound ? `Übernehmen${ofRound.length && !round?.single ? ` (${ofRound.length} Einträge)` : ''}` : 'Durchgang starten'}
        </button>
      </div>
    </section>
  )

  const viewed = viewing && !editRound ? rounds.find((r) => r.id === viewing) : undefined
  if (viewed) {
    return (
      <RoundView
        round={viewed}
        checks={checks.filter((c) => (c.round_id ?? `tag:${c.check_date}`) === viewed.id)}
        byId={byId}
        moduleKey={moduleKey}
        active={round?.id === viewed.id}
        onBack={() => setViewing(null)}
        onResume={() => {
          // Gedrückthalten bestätigt (RoundView): jetzt geht der Durchgang auf
          // Tagesgruppe ohne round_id (Einzelbefunde, alte Einträge) geht als Einzelbefund weiter
          setRound({ id: viewed.id, date: viewed.date, examiner: viewed.examiner, method: viewed.method, unit: viewed.unit, ...(viewed.id.startsWith('tag:') ? { single: true } : {}) })
          setArmedId(viewed.id)
          setViewing(null)
        }}
        onOpenRunning={() => setViewing(null)}
      />
    )
  }

  if (round && !editRound && armedId !== round.id) {
    return (
      <ResumeGate
        title="Trächtigkeit"
        title2={roundTitle(round)}
        info={`${ofRound.length} ${ofRound.length === 1 ? 'Tier' : 'Tiere'} erfasst · noch offen ${Math.max(0, animals.length - ofRound.length)}`}
        onResume={() => setArmedId(round.id)}
        onEnd={() => {
          stop()
          // vorgewähltes Tier (?tier=) bleibt für den neuen Durchgang
          setPicked(picked)
        }}
      />
    )
  }

  if (!round || editRound) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-3 pb-24">
        <PageTitle icon="traechtig">Trächtigkeit</PageTitle>
        {picked && !editRound && byId.get(picked) && <PresetHint animal={byId.get(picked)!} next={cattle ? 'Methode wählen, dann «Einzelbefund»' : undefined} />}
        {cattle && !editRound && fertalysOpen ? <FertalysPaste onDone={() => setFertalysOpen(false)} /> : roundForm}
        {cattle && !editRound && !fertalysOpen && (
          <button type="button" onClick={() => setFertalysOpen(true)} className="min-h-11 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-base font-medium text-gray-800">
            🧪 FERTALYS-Mail einfügen
          </button>
        )}
        {!editRound && rounds.length > 0 && (
          <section className="space-y-1">
            <h2 className="px-1 text-sm font-semibold text-gray-700">Frühere Durchgänge</h2>
            <ul className="divide-y rounded-xl bg-white shadow-sm">
              {(allRounds ? rounds : rounds.slice(0, 12)).map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="flex min-h-12 w-full items-center gap-2 px-3 py-1.5 text-left active:bg-gray-50"
                    onClick={() => setViewing(r.id)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-gray-900">{roundTitle(r)}</span>
                      <span className="block text-xs text-gray-600">
                        {fmtTimeRange(r.first, r.last)} Uhr · {r.count} {r.count === 1 ? 'Tier' : 'Tiere'}: {r.results.ja} trächtig, {r.results.nein} leer, {r.results.unsicher} unsicher
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-medium text-brand-700">ansehen ›</span>
                  </button>
                </li>
              ))}
              {!allRounds && rounds.length > 12 && (
                <li>
                  <button type="button" className="min-h-11 w-full px-3 text-left text-sm font-medium text-brand-700 active:bg-gray-50" onClick={() => setAllRounds(true)}>
                    Alle {rounds.length} anzeigen
                  </button>
                </li>
              )}
            </ul>
            <CompareLink />
          </section>
        )}
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-lg space-y-3 p-3 pb-36">
      <PageTitle icon="traechtig">Trächtigkeit</PageTitle>

      <section className="overflow-hidden rounded-2xl border-2 border-brand-700 bg-white shadow-lg">
        <div className="flex items-center gap-2 bg-brand-700 px-3 py-2 text-white">
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{roundTitle(round)}</div>
            <div className="text-xs opacity-90">{round.single ? `Einzelbefund · an diesem Tag ${ofRound.length} einzeln erfasst` : `Durchgang · ${ofRound.length} erfasst · noch offen ${open}`}</div>
          </div>
          <button
            type="button"
            className="min-h-11 shrink-0 rounded-lg bg-white/15 px-2.5 text-sm font-medium"
            onClick={() => {
              setStartExaminer(round.examiner ?? '')
              setStartMethod(round.method)
              setStartUnit(round.unit)
              setEditRound(true)
            }}
          >
            Ändern
          </button>
          <button type="button" className="min-h-11 shrink-0 rounded-lg bg-white px-2.5 text-sm font-semibold text-brand-800" onClick={stop}>
            {round.single ? 'Fertig' : 'Beenden'}
          </button>
        </div>

        <div className="space-y-2 p-3">
          <div className="flex items-start gap-2">
            <div className={`flex shrink-0 rounded-xl border-2 border-gray-400 p-0.5 ${round.single ? 'hidden' : ''}`} role="radiogroup" aria-label="Erfassungsart">
              {(['einzeln', 'liste'] as const).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${mode === m ? 'bg-brand-700 text-white' : 'text-gray-800'}`}>
                  {m === 'einzeln' ? 'Einzeln' : 'Mehrere'}
                </button>
              ))}
            </div>
            <div className="min-w-0 flex-1">
              <TagReaderButton reader={reader} hint={mode === 'liste' ? 'jede Lesung kommt in die Liste' : 'Lesung wählt das Tier'} />
            </div>
          </div>

          <div className="flex gap-2">
            <input
              ref={input}
              autoFocus
              inputMode="numeric"
              enterKeyHint="go"
              autoComplete="off"
              className="min-h-14 min-w-0 flex-1 rounded-lg border-2 border-gray-500 bg-white px-3 text-2xl tracking-widest text-gray-900 placeholder:text-gray-500 focus:border-brand-700 focus:outline-none focus:ring-4 focus:ring-brand-200"
              placeholder="letzte 4 Ziffern"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value.replace(/[^\d]/g, '').slice(0, 8))
                setPicked(null)
                setFromReader(false)
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                if (mode === 'liste') addCurrent()
                else if (!animal && matches.length) setPicked(matches[0].id)
              }}
              aria-label="Letzte Ziffern der Ohrmarke"
            />
            {mode === 'liste' && (
              <button type="button" disabled={!animal && matches.length === 0} onClick={addCurrent} className="min-h-14 min-w-14 rounded-lg bg-brand-700 px-3 text-2xl font-bold text-white disabled:opacity-40" aria-label="Tier zur Liste hinzufügen">
                +
              </button>
            )}
            {(query || picked) && (
              <button type="button" className="min-h-14 rounded-lg border-2 border-gray-400 bg-white px-3 text-lg" onClick={reset} aria-label="Eingabe löschen">
                ✕
              </button>
            )}
          </div>

          {(mode === 'liste' ? query && !(animal && matches.length <= 1) : !animal && query) && (
            <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border-2 border-gray-300">
              {matches.map((a) => (
                <li key={a.id}>
                  <button type="button" className="flex min-h-12 w-full items-center gap-2 px-3 text-left active:bg-gray-100" onClick={() => (mode === 'liste' ? addToList(a.id, false) : setPicked(a.id))}>
                    <AnimalOption
                      animal={a}
                      extra={
                        <>
                          {mode === 'liste' && list.some((x) => x.id === a.id) && <span className="font-medium text-gray-700">in der Liste</span>}
                          {checkedIds.has(a.id) && <span className="font-medium text-gray-700">schon erfasst</span>}
                        </>
                      }
                    />
                  </button>
                </li>
              ))}
              {matches.length === 0 && <li className="px-3 py-2 text-sm text-gray-700">Kein aktives weibliches Tier mit dieser Ohrmarke.</li>}
            </ul>
          )}

          {mode === 'liste' && animal && matches.length <= 1 && (
            <button type="button" onClick={addCurrent} className="flex min-h-12 w-full items-center justify-between rounded-lg border-2 border-brand-700 bg-brand-50 px-3 text-left font-semibold text-brand-900">
              <span className="min-w-0"><Tier a={animal} moduleKey={moduleKey} link={false} /></span>
              <span className="shrink-0">{list.some((x) => x.id === animal.id) ? 'schon in der Liste' : '+ hinzufügen'}</span>
            </button>
          )}

          {mode === 'einzeln' && animal && (
            <div className="space-y-2">
              <div className="rounded-lg bg-gray-900 px-3 py-2 text-white">
                <div className="text-xl font-bold">
                  <Tier a={animal} moduleKey={moduleKey} />
                </div>
                <div className="text-sm text-gray-200">
                  {fromReader ? '📡 vom Lesegerät · ' : ''}
                  {inRound
                    ? `in diesem Durchgang schon: ${RESULT_LABEL[inRound.result]}${inRound.weeks != null ? `, ${fmtDuration(inRound.weeks, inRound.duration_unit)}` : ''} — wird korrigiert`
                    : previous
                      ? `zuletzt ${fmtDate(previous.check_date)}: ${RESULT_LABEL[previous.result]}${previous.weeks != null ? `, ${fmtDuration(previous.weeks, previous.duration_unit)}` : ''}${previous.method ? ` (${METHOD_LABEL[previous.method]})` : ''}`
                      : 'noch keine Untersuchung'}
                </div>
              </div>
              <AnimalWarnings animalIds={[animal.id]} warnings={warningsFor(animal.id)} />
              {durationChips}
              <div className="grid grid-cols-3 gap-2">
                {RESULTS.map((r) => (
                  <button key={r.key} type="button" disabled={saving} onClick={() => void save(r.key)} className={`min-h-16 rounded-xl text-lg font-bold shadow disabled:opacity-50 ${r.cls}`}>
                    <span className="block text-2xl leading-none">{r.icon}</span>
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {mode === 'liste' && (
            <ListPanel
              list={list}
              byId={byId}
              moduleKey={moduleKey}
              warningsFor={warningsFor}
              onRemove={removeFromList}
              durationChips={durationChips}
              saving={saving}
              onSave={(r) => void saveList(r)}
              onClear={() => setList([])}
            />
          )}

          {flash && <p className={`rounded-lg px-3 py-2 text-sm font-semibold ${flash.tone === 'ok' ? 'bg-green-100 text-green-900' : 'bg-amber-100 text-amber-900'}`}>{flash.tone === 'ok' ? '✓ ' : ''}{flash.text}</p>}
          {after.map((x) => (
            <div key={x.animalId}>
              <div className="text-sm font-semibold text-gray-900">
                <Tier a={byId.get(x.animalId)} moduleKey={moduleKey} />
              </div>
              <AnimalWarnings animalIds={[x.animalId]} warnings={x.warnings} />
            </div>
          ))}
        </div>
      </section>

      <FooterBar>
        <span className={`rounded-full px-2.5 py-0.5 font-semibold ${BADGE.ja}`}>✓ {sum.ja} trächtig</span>
        <span className={`rounded-full px-2.5 py-0.5 font-semibold ${BADGE.nein}`}>✗ {sum.nein} leer</span>
        <span className={`rounded-full px-2.5 py-0.5 font-semibold ${BADGE.unsicher}`}>? {sum.unsicher} unsicher</span>
        <span className="px-1 text-gray-700">
          offen {open}/{animals.length}
        </span>
      </FooterBar>
      {lambs > 0 && (
        <p className="px-1 text-sm text-gray-500">
          {lambs} {speciesOf(moduleKey) === 'sheep' ? 'Lämmer' : 'Kälber'} unter 7 Mt. ausgeblendet
        </p>
      )}

      <ul className="divide-y rounded-xl bg-white shadow-sm">
        {ofRound.map((c) => {
          const a = byId.get(c.animal_id)
          if (editId === c.id) {
            return (
              <li key={c.id} className="space-y-2 bg-brand-50 p-3">
                <div className="font-semibold">
                  <Tier a={a} moduleKey={moduleKey} />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-gray-700">{UNIT_LABEL[c.duration_unit ?? 'wochen']}</span>
                  <NumberInput className="min-h-11 w-20 rounded-lg border border-gray-300 px-2 text-base" value={editWeeks} onChange={(e) => setEditWeeks(e.target.value)} aria-label={UNIT_LABEL[c.duration_unit ?? 'wochen']} />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {RESULTS.map((r) => (
                    <button key={r.key} type="button" onClick={() => void saveEdit(r.key)} className={`min-h-12 rounded-lg font-semibold ${r.cls} ${c.result === r.key ? 'ring-4 ring-brand-300' : ''}`}>
                      {r.label}
                    </button>
                  ))}
                </div>
                <div className="flex justify-between">
                  <button type="button" className="min-h-11 rounded-lg border border-gray-300 bg-white px-3 text-sm" onClick={() => setEditId(null)}>
                    Abbrechen
                  </button>
                  {confirmDel ? (
                    <button type="button" className="min-h-11 rounded-lg bg-red-600 px-3 text-sm font-medium text-white" onClick={() => void softDeleteRow(db, 'pregnancy_checks', c.id).then(() => setEditId(null))}>
                      Wirklich löschen?
                    </button>
                  ) : (
                    <button type="button" className="min-h-11 rounded-lg px-3 text-sm text-red-700" onClick={() => setConfirmDel(true)}>
                      Löschen
                    </button>
                  )}
                </div>
              </li>
            )
          }
          return (
            <li key={c.id}>
              <button type="button" className="flex min-h-12 w-full items-center gap-2 px-3 py-1 text-left active:bg-gray-50" onClick={() => startEdit(c)}>
                <span className="w-11 shrink-0 text-xs tabular-nums text-gray-600">{hhmm(c.recorded_at)}</span>
                <span className="min-w-0 flex-1"><Tier a={a} moduleKey={moduleKey} link={false} /></span>
                {c.weeks != null && <span className="text-sm tabular-nums text-gray-700">{fmtDuration(c.weeks, c.duration_unit)}</span>}
                {c.source === 'reader' && <span aria-label="vom Lesegerät">📡</span>}
                <span className={`rounded-full px-2 py-0.5 text-sm font-medium ${BADGE[c.result]}`}>{RESULT_LABEL[c.result]}</span>
              </button>
            </li>
          )
        })}
        {ofRound.length === 0 && <li className="px-3 py-3 text-sm text-gray-700">{round.single ? 'An diesem Tag noch keine Einzelbefunde.' : 'In diesem Durchgang noch nichts erfasst.'}</li>}
      </ul>
      {ofRound.length > 0 && <p className="px-1 text-xs text-gray-600">Eintrag antippen zum Ändern oder Löschen.</p>}
      {rounds.length > 1 && <CompareLink />}
    </div>
  )
}

const RESULT_TONE: Record<PregnancyResult, string> = { ja: 'bg-green-100 text-green-900', nein: 'bg-red-100 text-red-900', unsicher: 'bg-amber-100 text-amber-900' }

/** Früherer Durchgang zum Nachschauen: je Tier das letzte Ergebnis, filterbar;
 * Tiere verlinkt. Fortsetzen nur auf ausdrücklichen Knopfdruck. */
function RoundView({
  round,
  checks,
  byId,
  moduleKey,
  active,
  onBack,
  onResume,
  onOpenRunning,
}: {
  round: ReturnType<typeof groupRounds>[number]
  checks: PregnancyCheck[]
  byId: Map<string, Animal>
  moduleKey: string
  active: boolean
  onBack: () => void
  onResume: () => void
  onOpenRunning: () => void
}) {
  const [filter, setFilter] = useState<PregnancyResult | 'alle'>('alle')
  // je Tier der neueste Eintrag (Korrekturen ersetzen frühere)
  const latest = useMemo(() => {
    const m = new Map<string, PregnancyCheck>()
    for (const c of checks) if (!m.get(c.animal_id) || c.recorded_at > m.get(c.animal_id)!.recorded_at) m.set(c.animal_id, c)
    const order: PregnancyResult[] = ['ja', 'unsicher', 'nein']
    return [...m.values()].sort(
      (a, b) =>
        order.indexOf(a.result) - order.indexOf(b.result) ||
        (byId.get(a.animal_id)?.lauf_nr ?? '').localeCompare(byId.get(b.animal_id)?.lauf_nr ?? '', 'de-CH', { numeric: true }),
    )
  }, [checks, byId])
  const shown = filter === 'alle' ? latest : latest.filter((c) => c.result === filter)
  const chip = (on: boolean) => `min-h-11 rounded-full border-2 px-3 text-sm ${on ? 'border-brand-700 bg-brand-700 font-semibold text-white' : 'border-gray-300 bg-white text-gray-800'}`
  return (
    <div className="mx-auto max-w-lg space-y-3 p-3 pb-24">
      <button type="button" onClick={onBack} className="link-btn text-sm text-brand-700">
        ‹ Alle Durchgänge
      </button>
      <PageTitle icon="traechtig">{roundTitle(round)}</PageTitle>
      <p className="text-sm text-gray-700">
        {fmtTimeRange(round.first, round.last)} Uhr · {round.count} {round.count === 1 ? 'Tier' : 'Tiere'}
      </p>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Ergebnis">
        <button type="button" role="radio" aria-checked={filter === 'alle'} onClick={() => setFilter('alle')} className={chip(filter === 'alle')}>
          alle {latest.length}
        </button>
        {(['ja', 'nein', 'unsicher'] as PregnancyResult[]).map((r) => (
          <button key={r} type="button" role="radio" aria-checked={filter === r} onClick={() => setFilter(r)} className={chip(filter === r)}>
            {RESULT_LABEL[r]} {round.results[r]}
          </button>
        ))}
      </div>
      <ul className="divide-y rounded-xl bg-white shadow-sm">
        {shown.map((c) => {
          const a = byId.get(c.animal_id)
          return (
            <li key={c.id}>
              <div className="relative flex min-h-12 items-center gap-2 px-3 py-1.5 active:bg-gray-50">
                <Link to={`/${moduleKey}/tiere/${c.animal_id}`} aria-label={`${label(a)}, Tierdetail öffnen`} className="absolute inset-0" />
                <span className="min-w-0 flex-1 font-medium text-gray-900">
                  <Tier a={a} moduleKey={moduleKey} />
                </span>
                <span className={`shrink-0 rounded px-2 py-0.5 text-sm font-semibold ${RESULT_TONE[c.result]}`}>
                  {RESULT_LABEL[c.result]}
                  {c.weeks != null ? ` · ${fmtDuration(c.weeks, c.duration_unit)}` : ''}
                </span>
              </div>
            </li>
          )
        })}
        {shown.length === 0 && <li className="px-3 py-3 text-sm text-gray-600">Keine Tiere mit diesem Ergebnis.</li>}
      </ul>
      {active ? (
        <button type="button" onClick={onOpenRunning} className="min-h-12 w-full rounded-xl border-2 border-brand-700 bg-white font-semibold text-brand-800 active:bg-gray-50">
          Zum laufenden Durchgang
        </button>
      ) : (
        <HoldButton label="Fortsetzen (weitere Tiere): 1 Sekunde gedrückt halten" onDone={onResume} ms={RESUME_HOLD_MS} />
      )}
    </div>
  )
}

function CompareLink() {
  return (
    <Link to="vergleich" relative="path" className="flex min-h-12 items-center justify-between rounded-xl border-2 border-gray-300 bg-white px-3 font-medium text-brand-800 active:bg-gray-50">
      Frühere Beurteilungen vergleichen
      <span aria-hidden>›</span>
    </Link>
  )
}

/** Liste «Mehrere»: gesammelte Tiere mit Warnungen (schon trächtig gemeldete zuerst, zum
 * Entfernen empfohlen), dann ein Ergebnis für alle. */
function ListPanel({
  list,
  byId,
  moduleKey,
  warningsFor,
  onRemove,
  durationChips,
  saving,
  onSave,
  onClear,
}: {
  list: { id: string; fromReader: boolean }[]
  byId: Map<string, Animal>
  moduleKey: string
  warningsFor: (id: string) => AnimalWarning[]
  onRemove: (id: string) => void
  durationChips: ReactNode
  saving: boolean
  onSave: (r: PregnancyResult) => void
  onClear: () => void
}) {
  const rows = list.map((x) => ({ ...x, warnings: warningsFor(x.id) }))
  const flagged = rows.filter((r) => r.warnings.some((w) => w.suggestRemove))
  const sorted = [...flagged, ...rows.filter((r) => !flagged.includes(r))]
  if (list.length === 0) {
    return <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">Tiere mit + oder dem Lesegerät sammeln, dann ein Ergebnis für alle speichern.</p>
  }
  return (
    <div className="space-y-2">
      {flagged.length > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">
          <span>
            <b>{flagged.length}</b> in den letzten {RECENT_PREGNANT_DAYS} Tagen schon trächtig gemeldet
          </span>
          <button type="button" onClick={() => flagged.forEach((r) => onRemove(r.id))} className="min-h-11 shrink-0 rounded-lg bg-amber-700 px-3 font-semibold text-white">
            Alle entfernen
          </button>
        </div>
      )}
      <ul className="divide-y rounded-lg border-2 border-gray-300">
        {sorted.map((r) => {
          const recent = r.warnings.some((w) => w.suggestRemove)
          return (
            <li key={r.id} className={`space-y-1 px-2.5 py-1.5 ${recent ? 'bg-amber-50' : ''}`}>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 text-base font-medium text-gray-900">
                  {r.fromReader && <span aria-label="vom Lesegerät">📡 </span>}
                  <Tier a={byId.get(r.id)} moduleKey={moduleKey} />
                </span>
                <button type="button" onClick={() => onRemove(r.id)} className="min-h-11 min-w-11 rounded-lg border border-gray-300 text-gray-700" aria-label={`${label(byId.get(r.id))} aus der Liste entfernen`}>
                  ✕
                </button>
              </div>
              <AnimalWarnings animalIds={[r.id]} warnings={r.warnings} onRemove={() => onRemove(r.id)} compact />
            </li>
          )
        })}
      </ul>
      {durationChips}
      <div className="grid grid-cols-3 gap-2">
        {RESULTS.map((res) => (
          <button key={res.key} type="button" disabled={saving} onClick={() => onSave(res.key)} className={`min-h-16 rounded-xl text-base font-bold shadow disabled:opacity-50 ${res.cls}`}>
            <span className="block text-2xl leading-none">{res.icon}</span>
            {list.length} {res.label}
          </button>
        ))}
      </div>
      <button type="button" onClick={onClear} className="link-btn text-sm text-gray-600 underline">
        Liste leeren
      </button>
    </div>
  )
}

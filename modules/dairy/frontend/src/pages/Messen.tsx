import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PGlite } from '@electric-sql/pglite'
import { useHasPermission } from '@fmis/core/AuthContext'
import AnimalTag from '@fmis/core/AnimalTag'
import { animalProvider, refreshHerdData } from '@fmis/core/animals'
import { useDb } from '@fmis/core/DbContext'
import { animalText } from '@fmis/core/earTag'
import PageTitle from '@fmis/core/PageTitle'
import { useKeepAwake } from '@fmis/core/stallMode'
import { errorText, notifyError } from '@fmis/core/toast'
import { useOnUndo } from '@fmis/core/undo'
import { loadHerdData, memberAt, type HerdData } from '@fmis/tiere/lib/herds'
import AnimalPicker from '../components/AnimalPicker'
import { useQuery } from '../hooks/useQuery'
import { tierInfoPath } from '../lib/animalLinks'
import { METHOD_LABEL, type WeightMethod } from '../lib/carcassValue'
import { dmy, gainText, kgText } from '../lib/cardInfo'
import { fmtAge, localTodayIso } from '../lib/format'
import { draftKey, entryFor, fieldText, loadCalvedIds, measureList, previousWeight, readMeasureSession, writeMeasureSession } from '../lib/messen'
import { gainTo, loadWeights, parseWeightInput, saveWeight, type CardWeight } from '../lib/weights'
import type { Animal } from '../types'

async function loadData(pg: PGlite, today: string) {
  const [animals, calved, weights] = await Promise.all([
    pg.query<Animal & { birth_date: unknown }>("select * from animals where deleted_at is null and status = 'aktiv'"),
    loadCalvedIds(pg),
    loadWeights(pg, today),
  ])
  // pglite liefert date als Date
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? null : String(v).slice(0, 10))
  return { animals: animals.rows.map((a): Animal => ({ ...a, birth_date: iso(a.birth_date) })), calved, weights }
}

const METHODS: WeightMethod[] = ['messband', 'waage', 'auge']
const field = 'min-h-11 rounded-lg border-2 border-gray-300 bg-white px-2 text-base'

/** «Rinder messen»: viele Tiere nacheinander wägen oder mit dem Messband messen. Je Zeile Eingabe mit ✓/✕, Enter
 * speichert und springt weiter. Nochmals speichern für dasselbe Datum und dieselbe Methode ändert den Eintrag. */
export default function Messen({ moduleKey }: { moduleKey: string }) {
  const db = useDb()
  const today = localTodayIso()
  const canWrite = useHasPermission(`${moduleKey}:animals:write`)
  const canReadHerds = useHasPermission('tiere:herden:read')
  const { data } = useQuery((pg) => loadData(pg, today), [today])

  const [initial] = useState(() => readMeasureSession(moduleKey, today))
  const [date, setDate] = useState(initial.date)
  const [method, setMethod] = useState<WeightMethod>(initial.method)
  const [group, setGroup] = useState(initial.group)
  const [extra, setExtra] = useState<string[]>(initial.extra)
  const [drafts, setDrafts] = useState<Record<string, string>>(initial.drafts)
  useEffect(() => writeMeasureSession(moduleKey, today, { date, method, group, extra, drafts }), [moduleKey, today, date, method, group, extra, drafts])

  // Tiergruppen (Modul tiere) für den Filter; ohne Recht oder bei Fehler nur «Rinder ohne Abkalbung»
  const [herd, setHerd] = useState<HerdData | null>(null)
  const reloadHerd = useCallback(
    () =>
      (canReadHerds ? loadHerdData(undefined, false) : Promise.resolve(null)).then(setHerd).catch((e) => {
        console.error('Tiergruppen', e)
        setHerd(null)
      }),
    [canReadHerds],
  )
  useEffect(() => {
    void reloadHerd()
      .then(() => (animalProvider(moduleKey) ? refreshHerdData() : false))
      .then((fresh) => (fresh ? reloadHerd() : undefined))
      .catch(() => undefined)
  }, [moduleKey, reloadHerd])
  useOnUndo(() => void reloadHerd())

  const animals = useMemo(() => data?.animals ?? [], [data])
  const groupOf = useCallback((id: string) => (herd ? (memberAt(herd, id, today)?.group_id ?? null) : null), [herd, today])
  const groups = useMemo(() => {
    const n = new Map<string, number>()
    for (const a of animals) {
      const g = groupOf(a.id)
      if (g) n.set(g, (n.get(g) ?? 0) + 1)
    }
    return (herd?.groups ?? [])
      .filter((g) => g.active && g.species === 'rinder' && n.has(g.id))
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de'))
      .map((g) => ({ id: g.id, name: g.name, n: n.get(g.id)! }))
  }, [herd, animals, groupOf])
  // gemerkte Gruppe, die es nicht mehr gibt (oder noch nicht geladen ist): Vorgabe
  const activeGroup = groups.some((g) => g.id === group) ? group : ''
  const rows = useMemo(() => measureList(animals, { group: activeGroup, calved: data?.calved ?? new Set(), groupOf, extra }), [animals, activeGroup, data, groupOf, extra])
  const measured = rows.filter((a) => entryFor(data?.weights.get(a.id)?.measurements, date, method)).length

  const setDraft = useCallback((key: string, text: string | null) => {
    setDrafts((d) => {
      const next = { ...d }
      if (text == null) delete next[key]
      else next[key] = text
      return next
    })
  }, [])
  // Gespeichertes ist kein Entwurf mehr, sobald es aus der Ablage zurück ist
  useEffect(() => {
    if (!data) return
    for (const a of animals) {
      const key = draftKey(date, method, a.id)
      const entry = entryFor(data.weights.get(a.id)?.measurements, date, method)
      if (entry && drafts[key] === fieldText(entry, method)) setDraft(key, null)
    }
  }, [data, animals, drafts, date, method, setDraft])
  useKeepAwake(Object.keys(drafts).length > 0 || measured > 0)

  // Eingabefelder, um nach Enter bzw. nach der Suche dorthin zu springen
  const inputs = useRef(new Map<string, HTMLInputElement>())
  const [jump, setJump] = useState<{ id: string; n: number } | null>(null)
  useEffect(() => {
    if (!jump) return
    // erst wenn die Suche (am Handy über der Seite) wieder zu ist
    const t = setTimeout(() => {
      const el = inputs.current.get(jump.id)
      el?.scrollIntoView({ block: 'center' })
      el?.focus({ preventScroll: true })
    }, 80)
    return () => clearTimeout(t)
  }, [jump])
  function goTo(id: string) {
    if (!rows.some((a) => a.id === id)) setExtra((x) => [id, ...x.filter((y) => y !== id)])
    setJump((j) => ({ id, n: (j?.n ?? 0) + 1 }))
  }

  const busy = useRef(new Set<string>())
  /** false = Eingabe nicht speicherbar */
  async function save(animal: Animal): Promise<void> {
    const key = draftKey(date, method, animal.id)
    const text = drafts[key]
    const input = text == null ? null : parseWeightInput(method, text)
    if (!canWrite || !date || !input || 'error' in input || busy.current.has(key)) return
    busy.current.add(key)
    try {
      await saveWeight(db, { animalId: animal.id, date, method, value: input.value })
      // in der Schreibweise des Gespeicherten; inzwischen Neugetipptes bleibt
      setDrafts((d) => (d[key] === text ? { ...d, [key]: String(input.value) } : d))
    } catch (e) {
      notifyError(`${animalText(animal)}: ${errorText(e)}`)
    } finally {
      busy.current.delete(key)
    }
  }

  function onEnter(animal: Animal, index: number) {
    const text = drafts[draftKey(date, method, animal.id)]
    const input = text == null ? null : parseWeightInput(method, text)
    // Ungültiges bleibt im Feld stehen (Grund darunter)
    if (input && 'error' in input) return
    const next = rows[index + 1]
    // sofort weiter, damit die Tastatur offen bleibt
    if (next) inputs.current.get(next.id)?.focus()
    else inputs.current.get(animal.id)?.blur()
    void save(animal)
  }

  return (
    <div className="mx-auto max-w-lg space-y-3 p-3 pb-24">
      <PageTitle icon="waage">Rinder messen</PageTitle>
      {!canWrite && <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">Nur lesen: keine Berechtigung zum Erfassen.</p>}

      <div className="space-y-2 rounded-xl bg-white p-3 shadow-sm">
        <div className="flex gap-1.5" role="radiogroup" aria-label="Methode">
          {METHODS.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)} className={`min-h-11 flex-1 rounded-lg border-2 px-1 text-sm ${method === m ? 'border-brand-700 bg-brand-700 font-semibold text-white' : 'border-gray-300 bg-white text-gray-800'}`}>
              {METHOD_LABEL[m]}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <span className="w-16 shrink-0">Datum</span>
          <input type="date" className={`${field} min-w-0 flex-1`} value={date} max={today} onChange={(e) => setDate(e.target.value > today ? today : e.target.value)} />
        </label>
        {groups.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <span className="w-16 shrink-0">Tiere</span>
            <select
              className={`${field} min-w-0 flex-1`}
              value={activeGroup}
              onChange={(e) => {
                setGroup(e.target.value)
                setExtra([])
              }}
            >
              <option value="">Rinder (ohne Abkalbung)</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.n})
                </option>
              ))}
            </select>
          </label>
        )}
        <AnimalPicker animals={animals} selected={[]} onChange={(ids) => ids[0] && goTo(ids[0])} readerModule={moduleKey} readerMulti placeholder="Tier suchen oder dazunehmen" />
        {method === 'messband' && <p className="text-xs text-gray-600">Brustumfang hinter den Vorderbeinen. Formel nach Heinrichs (Holstein-Rinder), gültig etwa 80–230 cm; bei Fleischrassen eher zu tief.</p>}
        {!date && <p className="text-sm text-red-700">Datum wählen.</p>}
      </div>

      {!data ? (
        <p className="text-sm text-gray-600">Lädt…</p>
      ) : (
        <>
          <p className="text-sm text-gray-700" role="status">
            {measured} von {rows.length} {rows.length === 1 ? 'Tier' : 'Tieren'} am {date ? dmy(date) : '–'} ({METHOD_LABEL[method]}) erfasst
          </p>
          {rows.length === 0 && <p className="rounded-xl bg-white p-3 text-sm text-gray-600 shadow-sm">Keine Tiere. Oben eine Gruppe wählen oder ein Tier suchen.</p>}
          <ul className="space-y-2">
            {rows.map((a, i) => {
              const key = draftKey(date, method, a.id)
              return (
                <Row
                  key={a.id}
                  animal={a}
                  moduleKey={moduleKey}
                  date={date}
                  method={method}
                  weight={data.weights.get(a.id)}
                  draft={drafts[key]}
                  disabled={!canWrite || !date}
                  inputRef={(el) => {
                    if (el) inputs.current.set(a.id, el)
                    else inputs.current.delete(a.id)
                  }}
                  onDraft={(t) => setDraft(key, t)}
                  onSave={() => void save(a)}
                  onEnter={() => onEnter(a, i)}
                />
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}

function Row({
  animal,
  moduleKey,
  date,
  method,
  weight,
  draft,
  disabled,
  inputRef,
  onDraft,
  onSave,
  onEnter,
}: {
  animal: Animal
  moduleKey: string
  date: string
  method: WeightMethod
  weight: CardWeight | undefined
  draft: string | undefined
  disabled: boolean
  inputRef: (el: HTMLInputElement | null) => void
  onDraft: (text: string | null) => void
  onSave: () => void
  onEnter: () => void
}) {
  const entry = entryFor(weight?.measurements, date, method)
  const last = previousWeight(weight?.measurements, date, method)
  const saved = entry ? fieldText(entry, method) : ''
  const text = draft ?? saved
  const dirty = draft != null && draft !== saved
  const input = dirty ? parseWeightInput(method, text) : null
  const beforeBirth = !!date && !!animal.birth_date && date < animal.birth_date
  const error = input && 'error' in input ? input.error : dirty && beforeBirth ? `vor der Geburt (${dmy(animal.birth_date!)})` : null
  const ok = !!input && !error
  const preview = input && !('error' in input) ? input.kg : !dirty && entry ? entry.kg : null
  const gain = weight && entry ? gainTo(weight, date) : null
  const done = !!entry && !dirty
  const name = animalText(animal)
  const unit = method === 'messband' ? 'cm' : 'kg'

  return (
    <li className={`rounded-xl border-2 p-2 shadow-sm ${done ? 'border-green-600 bg-green-50' : dirty ? 'border-amber-500 bg-white' : 'border-gray-200 bg-white'}`}>
      <div className="flex items-baseline justify-between gap-2">
        <AnimalTag animal={animal} to={tierInfoPath(moduleKey, animal.id)} className="text-base text-gray-900" />
        <span className="shrink-0 text-xs text-gray-600">{animal.birth_date ? fmtAge(animal.birth_date, date || localTodayIso()) : 'Alter ?'}</span>
      </div>
      <p className="text-xs text-gray-600">
        {last ? `zuletzt ${kgText(last.kg)} · ${METHOD_LABEL[last.method]}${last.girthCm != null ? ` ${last.girthCm} cm` : ''} · ${dmy(last.date)}` : entry ? 'noch keine andere Messung' : 'noch nie gemessen'}
      </p>
      <div className="mt-1 flex items-center gap-1.5">
        <input
          ref={inputRef}
          inputMode="decimal"
          enterKeyHint="next"
          autoComplete="off"
          disabled={disabled}
          value={text}
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              onEnter()
            } else if (e.key === 'Escape') onDraft(null)
          }}
          aria-label={`${name}: ${method === 'messband' ? 'Brustumfang in cm' : 'Gewicht in kg'}`}
          aria-invalid={!!error}
          className={`${field} w-20 shrink-0 text-right text-lg tabular-nums disabled:bg-gray-100 ${error ? 'border-red-500' : ''}`}
        />
        <span className="shrink-0 text-sm text-gray-600">{unit}</span>
        <span className="min-w-0 flex-1 text-sm font-semibold tabular-nums text-gray-900">{preview == null ? '' : method === 'waage' ? kgText(preview) : `≈ ${kgText(preview)}`}</span>
        <button type="button" onClick={() => onDraft(null)} disabled={draft == null || !dirty} aria-label={`${name}: verwerfen`} title="Verwerfen" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border-2 border-gray-300 bg-white text-xl text-gray-700 disabled:opacity-30">
          ✕
        </button>
        <button type="button" onClick={onSave} disabled={disabled || !ok} aria-label={`${name}: speichern`} title="Speichern" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-brand-700 text-xl font-bold text-white disabled:opacity-30">
          ✓
        </button>
      </div>
      {error && <p className="mt-1 text-sm text-red-700">{error}</p>}
      {done && (
        <p className="mt-1 text-sm font-medium text-green-900">
          ✓ gespeichert{gain ? ` · ${gainText(gain, date)}` : ''}
        </p>
      )}
    </li>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import { useDb } from '@fmis/core/DbContext'
import { animalKey, animalText, shortEarTag } from '@fmis/core/earTag'
import { matchRead, useTagReader } from '@fmis/core/tagReader'
import TagReaderButton from '@fmis/core/TagReaderButton'
import NumberInput from '@fmis/core/NumberInput'
import { undoAction, useOnUndo } from '@fmis/core/undo'
import { useQuery } from '../hooks/useQuery'
import { inTransaction } from '../db/transaction'
import AnimalPicker from '../components/AnimalPicker'
import BreedingChoiceDialog from '../components/BreedingChoiceDialog'
import BirthCard from '../components/BirthCard'
import BirthGroupSuggestion from '../components/BirthGroupSuggestion'
import EarTagSuggestions from '../components/EarTagSuggestions'
import AnimalWarnings from '../components/AnimalWarnings'
import { animalWarnings, eventsOf, loadAnimalEvents } from '../lib/animalWarnings'
import { sireForBirth, loadSireDoubts, type MatingLite } from '../lib/sireCheck'
import type { Species } from '../lib/fertility'
import { STALL_RULES_SPEC } from '../lib/stallRules'
import { useHerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { useCalcSet } from '../hooks/useCalcSet'
import SireSelect, { EMPTY_SIRE, type SireValue } from '../components/SireSelect'
import { loadSireOptions } from '../lib/sires'
import { recordBirth, validateBirth, type OffspringFate, type OffspringInput, DEFAULT_SHEEP_COLOR } from '../lib/recordBirth'
import OffspringSheepFields from '../components/OffspringSheepFields'
import { loadPendingOffspring, loadRecentBirths } from '../lib/earTagPending'
import { loadTagStock } from '../lib/earTagStock'
import { fmtDate, isoDate, localTodayIso, num } from '../lib/format'
import { speciesOf } from '../lib/species'
import type { Animal } from '../types'
import { errorText } from '@fmis/core/toast'
import PageTitle from '@fmis/core/PageTitle'
import { draftScope } from '@fmis/core/drafts'
import { useDraft } from '@fmis/core/useDraft'
import DraftBar from '@fmis/core/DraftBar'

const RECENT_LIST = 15

async function loadData(pg: PGlite, species: Species, chosenCounts: boolean) {
  const [animals, sires, allMatings, births, pending, events, recent, doubts, stock] = await Promise.all([
    pg.query<Animal>('select * from animals where deleted_at is null order by lauf_nr nulls last, ear_tag'),
    loadSireOptions(pg),
    pg.query<{ animal_id: string; service_date: unknown; service_to: unknown; sire_key: string | null; sire_ear_tag: string | null; sire_name: string | null }>(
      `select animal_id, service_date, service_to, sire_key, sire_ear_tag, sire_name
       from matings where deleted_at is null order by animal_id, service_date desc`,
    ),
    pg.query<{ dam_id: string; birth_date: unknown; parity: unknown }>(
      'select dam_id, birth_date, parity from births where deleted_at is null',
    ),
    loadPendingOffspring(pg),
    loadAnimalEvents(pg),
    loadRecentBirths(pg, RECENT_LIST),
    loadSireDoubts(pg, species, chosenCounts),
    loadTagStock(pg),
  ])
  return {
    events,
    recent,
    animalByKey: new Map(animals.rows.map((a) => [animalKey(a.ear_tag), a])),
    animals: animals.rows,
    sires,
    doubts,
    matingsByDam: allMatings.rows.reduce((map, m) => {
      const list = map.get(m.animal_id) ?? []
      list.push({ ...m, service_date: isoDate(m.service_date)!, service_to: isoDate(m.service_to) })
      return map.set(m.animal_id, list)
    }, new Map<string, (MatingLite & { sire_ear_tag: string | null; sire_name: string | null })[]>()),
    births: births.rows.map((b) => ({ dam_id: b.dam_id, birth_date: isoDate(b.birth_date)!, parity: num(b.parity) })),
    pendingCount: pending.length,
    freeTags: stock.free,
  }
}

const EMPTY_OFFSPRING: OffspringInput = { ear_tag: '', sex: null, fate: 'lebend', birth_weight_kg: null, tag_later: false }
// Schafe: Farbe «weiss» vorausgewählt (TVD-Geburtsmeldung), Rinder ohne Farbe und Schwanzlänge
const emptyOffspring = (species: Species): OffspringInput =>
  species === 'sheep' ? { ...EMPTY_OFFSPRING, color: DEFAULT_SHEEP_COLOR, tail_length_cm: null } : { ...EMPTY_OFFSPRING }

/** Noch nichts eingetragen (Farbe «weiss» bei Schafen ist nur die Vorauswahl) */
const offspringBlank = (o: OffspringInput, species: Species): boolean =>
  !o.ear_tag.trim() &&
  o.sex == null &&
  o.fate === 'lebend' &&
  o.birth_weight_kg == null &&
  !o.tag_later &&
  (o.color ?? null) === (emptyOffspring(species).color ?? null) &&
  o.tail_length_cm == null

/** Entwurf der Maske (core/useDraft): nur Eingabewerte. Version hochzählen, wenn sich die Felder ändern. */
interface BirthDraft {
  damIds: string[]
  date: string
  sire: SireValue
  ease: number | null
  notes: string
  offspring: OffspringInput[]
}
const BIRTH_DRAFT_VERSION = 1

const FATES: { key: OffspringFate; label: string }[] = [
  { key: 'lebend', label: 'lebend' },
  { key: 'totgeboren', label: 'tot geboren' },
  { key: 'verendet', label: 'verendet < 24 h' },
]

export default function BirthEntry({ moduleKey }: { moduleKey: string }) {
  const db = useDb()
  const species = speciesOf(moduleKey)
  const word = species === 'sheep' ? { event: 'Ablammung', young: 'Lamm', youngPl: 'Lämmer', mother: 'Aue' } : { event: 'Abkalbung', young: 'Kalb', youngPl: 'Kälber', mother: 'Kuh' }
  // Stall-Regel «gewählter Vater gilt als belegt»: Grundwert der Tierart (lib/stallRules.ts)
  const sireCounts = useCalcSet(STALL_RULES_SPEC, moduleKey, species, useHerdCalc()).base.vaterGewaehlt === 1
  const { data, refresh } = useQuery((pg) => loadData(pg, species, sireCounts), [sireCounts])
  // ?tier=<id> (Aktionen auf der Tierseite) wählt das Tier vor
  const [preset] = useState(() => new URLSearchParams(window.location.search).get('tier'))
  const [damIds, setDamIds] = useState<string[]>(() => (preset ? [preset] : []))
  const [date, setDate] = useState(localTodayIso)
  const [sire, setSire] = useState<SireValue>(EMPTY_SIRE)
  const [ease, setEase] = useState<number | null>(null)
  const [notes, setNotes] = useState('')
  const [offspring, setOffspring] = useState<OffspringInput[]>([emptyOffspring(species)])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ birthId: string; damId: string; count: number; later: number; date: string; animalIds: string[] } | null>(null)
  // Gruppenkarte nach der Geburt weggeklickt
  const [groupHidden, setGroupHidden] = useState(false)
  // Entscheid einer früheren Geburt aus der Liste geöffnet
  const [openBirth, setOpenBirth] = useState<string | null>(null)
  // frühere Geburt bearbeiten (Datum, Vater, weiteres Jungtier …)
  const [editBirth, setEditBirth] = useState<string | null>(null)
  // Vater aus einem Entwurf: nicht von der Vorbelegung aus der Belegung überschreiben lassen
  const keepSire = useRef<{ damId: string | null } | null>(null)
  // nach «Verwerfen» den Vater neu aus der Belegung vorbelegen, auch wenn die Mutter dieselbe bleibt
  const [sireTick, setSireTick] = useState(0)

  // Entwurf: eine Geburt je Modul (Kühe und Schafe getrennt) und Person. Vorbelegung über ?tier=X gewinnt nie
  // stillschweigend: passt der Entwurf nicht zu X, bleibt er liegen und wird in der Leiste angeboten (Öffnen/Verwerfen).
  // Eine Vorbelegung allein, die Mutter allein oder der Vater allein sind noch kein Entwurf: erst Jungtiere,
  // Geburtsverlauf oder Bemerkung.
  const draft = useDraft<BirthDraft>({
    scope: draftScope(moduleKey, 'geburt'),
    version: BIRTH_DRAFT_VERSION,
    value: { damIds, date, sire, ease, notes, offspring },
    isEmpty: (d) => !d.notes.trim() && d.ease == null && d.offspring.length === 1 && offspringBlank(d.offspring[0], species),
    accept: (d) => !preset || d.damIds[0] === preset,
    restore: (d) => {
      keepSire.current = { damId: d.damIds[0] ?? null }
      setDamIds(d.damIds)
      setDate(d.date)
      setSire(d.sire)
      setEase(d.ease)
      setNotes(d.notes)
      setOffspring(d.offspring.length ? d.offspring : [emptyOffspring(species)])
      setError(null)
    },
    reset: () => {
      keepSire.current = null
      setDamIds(preset ? [preset] : [])
      setDate(localTodayIso())
      setSire(EMPTY_SIRE)
      setEase(null)
      setNotes('')
      setOffspring([emptyOffspring(species)])
      setError(null)
      setSireTick((t) => t + 1)
    },
  })

  // nach «↶ Rückgängig» stimmt «Gespeichert» nicht mehr
  useOnUndo(() => {
    setDone(null)
    setOpenBirth(null)
  })

  const females = useMemo(() => (data?.animals ?? []).filter((a) => a.status === 'aktiv' && a.sex !== 'm'), [data])
  const dam = females.find((a) => a.id === damIds[0])
  const damBirths = useMemo(() => (data?.births ?? []).filter((b) => b.dam_id === dam?.id), [data, dam])
  const lastBirth = damBirths.map((b) => b.birth_date).sort().at(-1) ?? null
  // Nur eine Belegung, die zur Tragzeit vor dem Geburtsdatum passt und eindeutig ist (sonst Vater leer lassen)
  const matingSinceBirth = useMemo(() => {
    const list = (dam ? data?.matingsByDam.get(dam.id) : undefined)?.filter((m) => !lastBirth || m.service_date > lastBirth) ?? []
    const hit = sireForBirth(date, list, species)
    return hit ? list.find((m) => m.service_date === hit.service_date && m.sire_key === hit.sire_key) : undefined
  }, [data, dam, lastBirth, date, species])

  // Vater aus der letzten Belegung seit der letzten Geburt vorbelegen.
  useEffect(() => {
    const keep = keepSire.current
    if (keep) {
      // Daten noch nicht geladen: abwarten; dieselbe Mutter wie im Entwurf: dessen Vater bleibt
      if (!dam) return
      keepSire.current = null
      if (keep.damId === dam.id) return
    }
    if (matingSinceBirth?.sire_key) {
      setSire({ key: matingSinceBirth.sire_key, ear_tag: matingSinceBirth.sire_ear_tag ?? matingSinceBirth.sire_key, name: matingSinceBirth.sire_name ?? '' })
    } else {
      setSire(EMPTY_SIRE)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dam?.id, matingSinceBirth?.service_date, matingSinceBirth?.sire_key, sireTick])

  function setCount(n: number) {
    setOffspring((prev) => Array.from({ length: n }, (_, i) => prev[i] ?? emptyOffspring(species)))
  }
  function patch(i: number, p: Partial<OffspringInput>) {
    setOffspring((prev) => prev.map((o, j) => (j === i ? { ...o, ...p } : o)))
  }

  // Lesegerät: zuerst die Mutter, danach füllt jede Lesung die nächste freie Ohrmarke.
  const reader = useTagReader({
    moduleKey,
    duplicate: (read) => {
      const m = matchRead(read, females)
      if (dam && m?.id === dam.id) return `${word.mother} ${animalText(dam)} schon gewählt`
      if (read.key && offspring.some((o) => animalKey(o.ear_tag) === read.key)) return `bei den ${word.youngPl} schon eingetragen`
      return null
    },
    onRead: (read) => {
      const known = matchRead(read, data?.animals ?? [])
      if (!dam) {
        const m = matchRead(read, females)
        if (!m) return { text: `${shortEarTag(read.earTag)}: keine aktive ${word.mother} – zuerst die ${word.mother} lesen`, tone: 'error' }
        setDamIds([m.id])
        return `${word.mother}: ${animalText(m)} – jetzt die ${word.youngPl} lesen`
      }
      if (known && isoDate(known.birth_date) !== date) return { text: `${animalText(known)} ist schon im Bestand (geb. ${fmtDate(isoDate(known.birth_date))}) – nicht als ${word.young}`, tone: 'error' }
      const slot = offspring.findIndex((o) => o.fate === 'lebend' && !o.tag_later && !o.ear_tag.trim())
      if (slot >= 0) {
        patch(slot, { ear_tag: read.earTag })
        return `${word.young} ${slot + 1}: ${shortEarTag(read.earTag)}`
      }
      if (offspring.length >= 4) return { text: `Schon 4 ${word.youngPl} – Ohrmarke von Hand eintragen`, tone: 'error' }
      setOffspring((prev) => [...prev, { ...emptyOffspring(species), ear_tag: read.earTag }])
      return `${word.young} ${offspring.length + 1}: ${shortEarTag(read.earTag)}`
    },
  })
  // für die Ohrmarken-Vorschläge: lebende ohne «später» brauchen eine Marke, die anderen nur, falls eingetragen
  const tagSlots = offspring.map((o) => (o.fate === 'lebend' && !o.tag_later ? o.ear_tag : o.ear_tag.trim() ? o.ear_tag : null))
  const damWarnings = dam && data ? animalWarnings(dam.id, eventsOf(data.events, dam.id), { kind: 'birth', date }, species) : []

  async function save() {
    if (!dam || !data) return setError(`Zuerst die ${word.mother} wählen.`)
    if (date > localTodayIso()) return setError('Das Datum liegt in der Zukunft.')
    if (damBirths.some((b) => b.birth_date === date)) return setError(`Für diese ${word.mother} ist am ${date} schon eine ${word.event} erfasst.`)
    const input = {
      dam,
      birth_date: date,
      sire,
      ease,
      conception_date: matingSinceBirth?.service_date ?? null,
      parity: Math.max(0, ...damBirths.map((b) => b.parity ?? 0)) + 1,
      notes: notes.trim() || null,
      offspring,
    }
    const problem = validateBirth(input, data.animals)
    if (problem) return setError(problem)
    setSaving(true)
    setError(null)
    try {
      const n = offspring.length
      const result = await undoAction(`${word.event} ${animalText(dam)}, ${n} ${n === 1 ? word.young : word.youngPl}`, () => inTransaction(db, (tx) => recordBirth(tx, input)))
      draft.clear()
      setDone({ birthId: result.birthId, damId: dam.id, count: result.newAnimalIds.length, later: offspring.filter((o) => o.fate === 'lebend' && o.tag_later && !o.ear_tag.trim()).length, date, animalIds: result.newAnimalIds })
      // Zuchtauswahl (und Ursache bei toten Jungtieren) gleich im Dialog
      setOpenBirth(result.birthId)
      setGroupHidden(false)
      setDamIds([])
      setOffspring([emptyOffspring(species)])
      setNotes('')
      setEase(null)
      refresh()
    } catch (err) {
      setError(errorText(err, 'Speichern fehlgeschlagen'))
    } finally {
      setSaving(false)
    }
  }

  const input = 'w-full rounded-lg border border-gray-300 px-3 py-3 text-base'

  return (
    <div className="mx-auto max-w-lg space-y-4 p-4 pb-24">
      <PageTitle icon="geburt">{word.event} erfassen</PageTitle>
      <DraftBar
        draft={draft}
        parkedText={(d) => {
          const other = d.damIds[0] ? data?.animals.find((a) => a.id === d.damIds[0]) : undefined
          return d.damIds[0] ? `Entwurf für ${other ? `${word.mother} ${animalText(other)}` : `eine andere ${word.mother}`}` : `Entwurf ohne ${word.mother}`
        }}
      />

      {(data?.pendingCount ?? 0) > 0 && (
        <Link to="../ohrmarken" relative="path" className="flex min-h-11 items-center justify-between gap-2 rounded-lg border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span>
            🏷️ <b>{data!.pendingCount}</b> {data!.pendingCount === 1 ? word.young : word.youngPl} ohne Ohrmarke
          </span>
          <span className="font-semibold">nachtragen ›</span>
        </Link>
      )}

      {done && (
        <div className="rounded-lg bg-green-50 p-3 text-sm text-green-900">
          Gespeichert{done.count > 0 ? ` — ${done.count} ${done.count === 1 ? word.young : word.youngPl} im Bestand angelegt` : ''}.{' '}
          {done.later > 0 && (
            <>
              {done.later} {done.later === 1 ? word.young : word.youngPl} ohne Ohrmarke → Pendenz.{' '}
            </>
          )}
          <Link to={`../tiere/${done.damId}`} relative="path" className="link-btn font-medium text-brand-700">
            Zur {word.mother}
          </Link>
          {' · '}
          <button type="button" onClick={() => setOpenBirth(done.birthId)} className="link-btn font-medium text-brand-700">
            Zuchtauswahl ›
          </button>
          <div className="mt-1 text-xs text-green-800">
            Die Geburtsmeldung an die TVD machst du im Agate-Portal;{' '}
            <Link to="../tvd" relative="path" className="link-btn font-medium text-brand-700">
              die Angaben dazu stehen hier
            </Link>
            .
          </div>
        </div>
      )}
      {done && !groupHidden && (
        <BirthGroupSuggestion
          key={done.birthId}
          moduleKey={moduleKey}
          sheep={species === 'sheep'}
          damId={done.damId}
          date={done.date}
          offspringIds={done.animalIds}
          untagged={done.later}
          onHide={() => setGroupHidden(true)}
        />
      )}
      {openBirth && <BreedingChoiceDialog moduleKey={moduleKey} births={[{ birthId: openBirth }]} title="Zuchtauswahl" onClose={() => setOpenBirth(null)} />}

      <TagReaderButton reader={reader} hint={`erst ${word.mother}, dann ${word.youngPl}`} />

      <div className="rounded-lg bg-white p-4 shadow-sm">
        <div className="mb-1 text-sm text-gray-600">{word.mother}</div>
        <AnimalPicker animals={females} selected={damIds} onChange={setDamIds} />
        {damWarnings.length > 0 && (
          <div className="mt-2">
            <AnimalWarnings animalIds={[dam!.id]} warnings={damWarnings} />
          </div>
        )}
        {dam && (
          <p className="mt-2 text-xs text-gray-500">
            {lastBirth ? `Letzte ${word.event} ${lastBirth.split('-').reverse().join('.')}` : `Noch keine ${word.event} erfasst`}
            {matingSinceBirth ? ` · belegt ${matingSinceBirth.service_date.split('-').reverse().join('.')}` : ' · keine passende Belegung erfasst, Vater bitte prüfen'}
          </p>
        )}
      </div>

      <div className="space-y-3 rounded-lg bg-white p-4 shadow-sm">
        <label className="block text-sm text-gray-600">
          Datum
          <input type="date" value={date} max={localTodayIso()} onChange={(e) => setDate(e.target.value)} className={input} />
        </label>
        <SireSelect label="Vater" options={data?.sires ?? []} value={sire} onChange={setSire} />
        {species === 'cattle' && (
          <label className="block text-sm text-gray-600">
            Geburtsverlauf
            <select value={ease ?? ''} onChange={(e) => setEase(e.target.value ? Number(e.target.value) : null)} className={input}>
              <option value="">–</option>
              <option value="1">normal / ohne Hilfe</option>
              <option value="2">leichte Hilfe</option>
              <option value="3">schwer</option>
              <option value="4">Kaiserschnitt</option>
            </select>
          </label>
        )}
      </div>

      <div className="space-y-3 rounded-lg bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <span className="text-sm text-gray-600">{word.youngPl}</span>
          <div className="flex overflow-hidden rounded-lg border border-gray-300">
            {[1, 2, 3, 4].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setCount(n)}
                className={`px-4 py-2 text-base font-semibold touch:min-h-12 touch:min-w-14 ${offspring.length === n ? 'bg-brand-700 text-white' : 'text-gray-700'}`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        {offspring.map((o, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-gray-200 p-3">
            <div className="text-xs font-semibold text-gray-500">
              {word.young} {i + 1}
            </div>
            <div className="flex gap-2">
              {(['w', 'm'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => patch(i, { sex: s })}
                  className={`flex-1 rounded-lg py-2.5 text-base ${o.sex === s ? 'bg-brand-700 text-white' : 'bg-gray-100 text-gray-700'}`}
                >
                  {s === 'w' ? '♀ weiblich' : '♂ männlich'}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              {FATES.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => patch(i, { fate: f.key })}
                  className={`flex-1 rounded-lg px-1 py-2 text-sm ${o.fate === f.key ? (f.key === 'lebend' ? 'bg-green-700 text-white' : 'bg-gray-700 text-white') : 'bg-gray-100 text-gray-700'}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {o.fate === 'lebend' && (
              <button
                type="button"
                aria-pressed={!!o.tag_later}
                onClick={() => patch(i, { tag_later: !o.tag_later, ear_tag: '' })}
                className={`min-h-11 w-full rounded-lg py-2 text-sm ${o.tag_later ? 'bg-amber-700 font-semibold text-white' : 'bg-gray-100 text-gray-700'}`}
              >
                🏷️ Ohrmarke später nachtragen
              </button>
            )}
            <div className="grid grid-cols-3 gap-2">
              {o.fate === 'lebend' && o.tag_later ? (
                <p className="col-span-2 content-center rounded-lg bg-amber-50 px-3 text-sm text-amber-900">Ohrmarke offen (Pendenz)</p>
              ) : (
                <input
                  value={o.ear_tag}
                  onChange={(e) => patch(i, { ear_tag: e.target.value })}
                  placeholder={o.fate === 'lebend' ? 'Ohrmarke' : 'Ohrmarke (falls markiert)'}
                  inputMode="numeric"
                  autoComplete="off"
                  aria-label={`Ohrmarke Nachkomme ${i + 1}`}
                  className={`col-span-2 ${input}`}
                />
              )}
              <NumberInput
                value={o.birth_weight_kg ?? ''}
                onChange={(e) => {
                  const v = e.target.value === '' ? null : Number(e.target.value)
                  patch(i, { birth_weight_kg: v != null && Number.isFinite(v) ? v : null })
                }}
                placeholder="kg"
                aria-label={`Geburtsgewicht kg ${word.young} ${i + 1}`}
                className={input}
              />
            </div>
            {species === 'sheep' && (
              <OffspringSheepFields
                color={o.color ?? null}
                tailCm={o.tail_length_cm ?? null}
                onChange={(p) => patch(i, p)}
                label={`${word.young} ${i + 1}`}
                inputClass={input}
              />
            )}
            {o.fate === 'lebend' && !o.tag_later && (
              <EarTagSuggestions free={data?.freeTags ?? []} slots={tagSlots} index={i} value={o.ear_tag} onPick={(t) => patch(i, { ear_tag: t })} label={`${word.young} ${i + 1}`} />
            )}
          </div>
        ))}
        <label className="block text-sm text-gray-600">
          Bemerkung
          <input value={notes} onChange={(e) => setNotes(e.target.value)} className={input} />
        </label>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || !dam}
        className="w-full rounded-lg bg-brand-700 py-3.5 text-base font-semibold text-white disabled:opacity-50"
      >
        {saving ? 'Speichere…' : `${word.event} speichern`}
      </button>

      {data && data.recent.length > 0 && (
        <section className="rounded-lg bg-white p-3 shadow-sm" aria-labelledby="letzte-geburten">
          <h2 id="letzte-geburten" className="mb-1 text-sm font-semibold text-gray-700">
            Letzte {word.event}en
          </h2>
          <p className="mb-2 text-xs text-gray-500">✎ bearbeiten: Datum, Vater, {word.youngPl} ändern, ergänzen oder entfernen.</p>
          <div className="space-y-2">
            {data.recent.map((b) => (
              <BirthCard
                key={b.id}
                b={b}
                word={word}
                moduleKey={moduleKey}
                doubt={data.doubts.has(b.id)}
                animalByKey={data.animalByKey}
                editing={editBirth === b.id}
                onToggleEdit={() => setEditBirth(editBirth === b.id ? null : b.id)}
                onFollowUp={() => setOpenBirth(b.id)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

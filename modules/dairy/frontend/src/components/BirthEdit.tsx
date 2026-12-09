// Erfasste Geburt bearbeiten: Datum, Vater, Verlauf, Bemerkung, Nachkommen ändern, ergänzen oder entfernen
// (lib/editBirth.ts). Aus der Liste der letzten Geburten (pages/BirthEntry.tsx) und auf der Tierseite.

import { useEffect, useState } from 'react'
import { animalText, shortEarTag } from '@fmis/core/earTag'
import AnimalTag, { TvdNr } from '@fmis/core/AnimalTag'
import { tierInfoPath } from '../lib/animalLinks'
import { herdLocator } from '@fmis/core/animals'
import { useDb } from '@fmis/core/DbContext'
import NumberInput from '@fmis/core/NumberInput'
import { errorText, notifySuccess } from '@fmis/core/toast'
import { undoAction } from '@fmis/core/undo'
import { inTransaction } from '../db/transaction'
import { useQuery } from '../hooks/useQuery'
import { loadBirthForEdit, saveBirthEdit, validateBirthEdit, type EditBirth, type EditOffspring } from '../lib/editBirth'
import { loadTagStock } from '../lib/earTagStock'
import { fmtDate, isoDate, localTodayIso } from '../lib/format'
import { planBirthRemoval, planOffspringRemoval, removeBirth, removeOffspring, type BirthRemoval, type OffspringRemoval } from '../lib/removeBirth'
import { DEFAULT_SHEEP_COLOR, type OffspringFate } from '../lib/recordBirth'
import { loadSireOptions } from '../lib/sires'
import { speciesOf } from '../lib/species'
import type { Animal } from '../types'
import EarTagSuggestions from './EarTagSuggestions'
import OffspringSheepFields from './OffspringSheepFields'
import SireSelect from './SireSelect'

const FATES: { key: OffspringFate; label: string }[] = [
  { key: 'lebend', label: 'lebend' },
  { key: 'totgeboren', label: 'tot geboren' },
  { key: 'verendet', label: 'verendet < 24 h' },
]
const MAX_OFFSPRING = 5
const NEW: EditOffspring = { id: null, ear_tag: '', sex: null, fate: 'lebend', birth_weight_kg: null, color: null, tail_length_cm: null, tag_later: false, animalId: null, tagged: false, diedOn: null }

export default function BirthEdit({ birthId, moduleKey, onClose }: { birthId: string; moduleKey: string; onClose: () => void }) {
  const db = useDb()
  const species = speciesOf(moduleKey)
  const word = species === 'sheep' ? { event: 'Ablammung', young: 'Lamm', youngPl: 'Lämmer' } : { event: 'Abkalbung', young: 'Kalb', youngPl: 'Kälber' }
  const { data, error: loadError } = useQuery(
    async (pg) => {
      const animals = (await pg.query<Animal>('select * from animals where deleted_at is null')).rows
      const [birth, sires, others, stock] = await Promise.all([
        loadBirthForEdit(pg, birthId, animals),
        loadSireOptions(pg),
        pg.query<{ birth_date: unknown }>('select b.birth_date from births b join births x on x.dam_id = b.dam_id where x.id = $1 and b.id <> $1 and b.deleted_at is null', [birthId]),
        loadTagStock(pg),
      ])
      return { animals, birth, sires, otherDates: others.rows.map((r) => isoDate(r.birth_date)!), freeTags: stock.free }
    },
    [birthId],
  )
  const [edit, setEdit] = useState<EditBirth | null>(null)
  const [before, setBefore] = useState<EditBirth | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Entfernen eines gespeicherten Nachkommen (Abfrage in seiner Box)
  const [removing, setRemoving] = useState<string | null>(null)
  // einmal übernehmen; spätere Neuladungen (z.B. Abgleich) überschreiben die Eingaben nicht
  useEffect(() => {
    if (data?.birth && !before) {
      setBefore(data.birth)
      setEdit(data.birth)
    }
  }, [data, before])

  if (loadError) return <p className="text-sm text-red-600">{loadError}</p>
  if (data && !data.birth) return <p className="text-sm text-gray-600">Geburt nicht gefunden.</p>
  if (!edit || !before || !data) return <p className="text-sm text-gray-500">Lädt…</p>

  const patch = (p: Partial<EditBirth>) => setEdit({ ...edit, ...p })
  const patchO = (i: number, p: Partial<EditOffspring>) => setEdit({ ...edit, offspring: edit.offspring.map((o, j) => (j === i ? { ...o, ...p } : o)) })
  const dirty = JSON.stringify(edit) !== JSON.stringify(before)
  const saved = edit.offspring.filter((o) => o.id != null).length
  // für die Ohrmarken-Vorschläge: neue lebende brauchen eine Marke, offene nur, falls eingetragen
  const tagSlots = edit.offspring.map((o) =>
    o.tagged || o.animalId ? null : o.id == null && o.fate === 'lebend' && !o.tag_later ? o.ear_tag : o.ear_tag.trim() ? o.ear_tag : null,
  )

  // Laufnummer und Name eines Jungen im Bestand (die Geburtsdaten führen sie nicht)
  const youngOf = (id: string | null) => {
    const a = id ? data.animals.find((x) => x.id === id) : undefined
    return { lauf_nr: a?.lauf_nr, name: a?.name }
  }

  async function save() {
    if (!edit || !before || !data) return
    const problem = validateBirthEdit(edit, before, data.animals, data.otherDates, localTodayIso())
    if (problem) return setError(problem)
    setSaving(true)
    setError(null)
    try {
      const res = await undoAction(`${word.event} ${animalText(edit.dam)} bearbeitet`, () => inTransaction(db, (tx) => saveBirthEdit(tx, edit, before, data.animals)))
      notifySuccess(`${word.event} gespeichert${res.created ? ` — ${res.created} ${res.created === 1 ? word.young : word.youngPl} im Bestand angelegt` : ''}`)
      onClose()
    } catch (e) {
      setError(errorText(e, 'Speichern fehlgeschlagen'))
      setSaving(false)
    }
  }

  const input = 'w-full rounded-lg border border-gray-300 px-3 py-2.5 text-base'
  return (
    <section className="space-y-3 rounded-lg border-2 border-brand-700 bg-white p-3 text-sm" aria-label={`${word.event} bearbeiten`}>
      {edit.manual ? (
        <>
          <label className="block text-gray-600">
            Datum
            <input type="date" value={edit.birth_date} max={localTodayIso()} onChange={(e) => e.target.value && patch({ birth_date: e.target.value })} className={input} />
          </label>
          <SireSelect label="Vater" options={data.sires} value={edit.sire} onChange={(sire) => patch({ sire })} />
        </>
      ) : (
        <p className="rounded-lg bg-gray-50 p-2 text-xs text-gray-700">Aus dem Herdebuch-Import: Datum und Vater dort ändern, sonst verdoppelt der nächste Import die Geburt.</p>
      )}
      {species === 'cattle' && (
        <label className="block text-gray-600">
          Geburtsverlauf
          <select value={edit.ease ?? ''} onChange={(e) => patch({ ease: e.target.value ? Number(e.target.value) : null })} className={input}>
            <option value="">–</option>
            <option value="1">normal / ohne Hilfe</option>
            <option value="2">leichte Hilfe</option>
            <option value="3">schwer</option>
            <option value="4">Kaiserschnitt</option>
          </select>
        </label>
      )}

      {edit.offspring.map((o, i) =>
        o.remove ? null : (
          <div key={o.id ?? `n${i}`} className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-gray-500">
                {word.young} {i + 1}
                {o.id == null && <span className="ml-1 rounded bg-green-100 px-1.5 py-0.5 text-green-900">neu</span>}
                {o.tagged && <AnimalTag animal={{ ear_tag: o.ear_tag, ...youngOf(o.animalId) }} to={o.animalId ? tierInfoPath(moduleKey, o.animalId) : null} className="ml-1 font-medium text-gray-800" />}
              </span>
              {o.id == null ? (
                <button
                  type="button"
                  onClick={() => setEdit({ ...edit, offspring: edit.offspring.filter((_, j) => j !== i) })}
                  aria-label={`neues ${word.young} ${i + 1} weglassen`}
                  className="min-h-11 rounded-lg px-2 text-red-700"
                >
                  ✕ weglassen
                </button>
              ) : (
                <button
                  type="button"
                  aria-expanded={removing === o.id}
                  onClick={() => setRemoving(removing === o.id ? null : o.id)}
                  aria-label={`${word.young} ${i + 1} entfernen`}
                  className="min-h-11 rounded-lg px-2 text-red-700"
                >
                  ✕ entfernen …
                </button>
              )}
            </div>
            {o.id != null && removing === o.id && (
              <RemovePanel
                key={o.id}
                birthId={edit.id}
                offspringId={o.id}
                nr={i + 1}
                last={saved <= 1}
                dirty={dirty}
                moduleKey={moduleKey}
                damLabel={animalText(edit.dam)}
                birthDate={before.birth_date}
                word={word}
                onCancel={() => setRemoving(null)}
                onDone={onClose}
              />
            )}
            <div className="flex gap-2">
              {(['w', 'm'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={o.sex === s}
                  onClick={() => patchO(i, { sex: s })}
                  className={`min-h-11 flex-1 rounded-lg ${o.sex === s ? 'bg-brand-700 text-white' : 'bg-gray-100 text-gray-700'}`}
                >
                  {s === 'w' ? '♀ weiblich' : '♂ männlich'}
                </button>
              ))}
            </div>
            {o.animalId ? (
              <p className="text-xs text-gray-600">Im Bestand{o.fate === 'lebend' ? '' : ` (${FATES.find((f) => f.key === o.fate)?.label})`}: Verbleib über die Tierseite (Abgang).</p>
            ) : (
              <div className="flex gap-1.5">
                {FATES.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    aria-pressed={o.fate === f.key}
                    onClick={() => patchO(i, { fate: f.key })}
                    className={`min-h-11 flex-1 rounded-lg px-1 ${o.fate === f.key ? (f.key === 'lebend' ? 'bg-green-700 text-white' : 'bg-gray-700 text-white') : 'bg-gray-100 text-gray-700'}`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
            {o.diedOn && <p className="text-xs text-gray-600">verendet am {o.diedOn.split('-').reverse().join('.')}</p>}
            {o.id == null && o.fate === 'lebend' && (
              <button
                type="button"
                aria-pressed={!!o.tag_later}
                onClick={() => patchO(i, { tag_later: !o.tag_later, ear_tag: '' })}
                className={`min-h-11 w-full rounded-lg ${o.tag_later ? 'bg-amber-700 font-semibold text-white' : 'bg-gray-100 text-gray-700'}`}
              >
                🏷️ Ohrmarke später nachtragen
              </button>
            )}
            <div className="grid grid-cols-3 gap-2">
              {o.tagged || o.tag_later ? (
                <p className={`col-span-2 content-center rounded-lg px-3 ${o.tagged ? 'bg-gray-50 text-gray-700' : 'bg-amber-50 text-amber-900'}`}>
                  {o.tagged ? (
                    <>
                      Ohrmarke <TvdNr earTag={o.ear_tag} to={o.animalId ? tierInfoPath(moduleKey, o.animalId) : null} />
                    </>
                  ) : (
                    'Ohrmarke offen (Pendenz)'
                  )}
                </p>
              ) : (
                <input
                  value={o.ear_tag}
                  onChange={(e) => patchO(i, { ear_tag: e.target.value })}
                  placeholder={o.fate === 'lebend' ? (o.id ? 'Ohrmarke (sonst offen)' : 'Ohrmarke') : 'Ohrmarke (falls markiert)'}
                  inputMode="numeric"
                  autoComplete="off"
                  aria-label={`Ohrmarke ${word.young} ${i + 1}`}
                  className={`col-span-2 ${input}`}
                />
              )}
              <NumberInput
                value={o.birth_weight_kg ?? ''}
                onChange={(e) => {
                  const v = e.target.value === '' ? null : Number(e.target.value)
                  patchO(i, { birth_weight_kg: v != null && Number.isFinite(v) ? v : null })
                }}
                placeholder="kg"
                aria-label={`Geburtsgewicht kg ${word.young} ${i + 1}`}
                className={input}
              />
            </div>
            {species === 'sheep' && (
              <OffspringSheepFields color={o.color} tailCm={o.tail_length_cm} onChange={(p) => patchO(i, p)} label={`${word.young} ${i + 1}`} inputClass={input} />
            )}
            {!o.tagged && !o.animalId && !o.tag_later && o.fate === 'lebend' && (
              <EarTagSuggestions free={data.freeTags} slots={tagSlots} index={i} value={o.ear_tag} onPick={(t) => patchO(i, { ear_tag: t })} label={`${word.young} ${i + 1}`} />
            )}
          </div>
        ),
      )}
      {edit.offspring.length < MAX_OFFSPRING && (
        <button type="button" onClick={() => setEdit({ ...edit, offspring: [...edit.offspring, { ...NEW, color: species === 'sheep' ? DEFAULT_SHEEP_COLOR : null }] })} className="min-h-11 w-full rounded-lg border-2 border-dashed border-brand-700 font-semibold text-brand-800">
          ＋ weiteres {word.young}
        </button>
      )}
      <label className="block text-gray-600">
        Bemerkung
        <input value={edit.notes} onChange={(e) => patch({ notes: e.target.value })} className={input} />
      </label>
      {error && <p className="text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onClose} className="min-h-11 rounded-lg border-2 border-gray-300 px-4">
          Abbrechen
        </button>
        <button type="button" disabled={saving} onClick={() => void save()} className="min-h-11 flex-1 rounded-lg bg-brand-700 font-semibold text-white disabled:opacity-50">
          {saving ? 'Speichert…' : 'Speichern'}
        </button>
      </div>
    </section>
  )
}

type Plan = { kind: 'offspring'; plan: OffspringRemoval } | { kind: 'birth'; plan: BirthRemoval }

/** Tiergruppen führt ein anderes Modul (eigene Datenbank): dort nachfragen, ob das Tier je in einer Gruppe war. */
async function groupBlockers(moduleKey: string, animals: { id: string; ear_tag: string }[], today: string): Promise<string[]> {
  const locator = herdLocator()
  if (!locator) return []
  const out: string[] = []
  for (const a of animals) {
    try {
      const loc = await locator.locate(moduleKey, a.id, today)
      const names = [...new Set([loc.current?.groupName, ...loc.history.map((h) => h.groupName)].filter(Boolean))]
      if (names.length) out.push(`${shortEarTag(a.ear_tag)}: in der Tiergruppe «${names.join('», «')}»`)
    } catch {
      // Modul Tiere nicht erreichbar: dann gilt nur die Prüfung hier
    }
  }
  return out
}

const sexWord = (s: 'w' | 'm' | null) => (s === 'w' ? '♀' : s === 'm' ? '♂' : '? Geschlecht offen')

/** Sicherheitsabfrage zum Entfernen in der Box des Nachkommen: sagt, was mit entfernt wird, oder warum es nicht geht. */
function RemovePanel({
  birthId,
  offspringId,
  nr,
  last,
  dirty,
  moduleKey,
  damLabel,
  birthDate,
  word,
  onCancel,
  onDone,
}: {
  birthId: string
  offspringId: string
  nr: number
  /** einziger gespeicherter Nachkomme: dann die ganze Geburt */
  last: boolean
  /** andere ungespeicherte Änderungen im Formular */
  dirty: boolean
  moduleKey: string
  damLabel: string
  birthDate: string
  word: { event: string; young: string; youngPl: string }
  onCancel: () => void
  onDone: () => void
}) {
  const db = useDb()
  const [plan, setPlan] = useState<Plan | null>(null)
  const [groups, setGroups] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    const load = async (): Promise<Plan> => (last ? { kind: 'birth', plan: await planBirthRemoval(db, birthId) } : { kind: 'offspring', plan: await planOffspringRemoval(db, offspringId) })
    load()
      .then(async (p) => {
        const animals = p.kind === 'birth' ? p.plan.offspring.flatMap((o) => (o.animal ? [o.animal] : [])) : p.plan.animal ? [p.plan.animal] : []
        const g = await groupBlockers(moduleKey, animals, localTodayIso())
        if (live) {
          setGroups(g)
          setPlan(p)
        }
      })
      .catch((e) => live && setError(errorText(e, 'Prüfen fehlgeschlagen')))
    return () => {
      live = false
    }
  }, [db, birthId, offspringId, last, moduleKey])

  const box = 'space-y-2 rounded-lg border-2 border-red-300 bg-white p-2.5 text-sm'
  if (error) return <div className={box}><p className="text-red-700">{error}</p></div>
  if (!plan) return <div className={box}><p className="text-gray-600">Prüft, was daran hängt …</p></div>

  const cancel = (
    <button type="button" onClick={onCancel} className="min-h-11 rounded-lg border-2 border-gray-300 px-4">
      Abbrechen
    </button>
  )
  const blockers = [...plan.plan.blockers, ...groups]
  if (blockers.length > 0) {
    const todo = plan.kind === 'offspring' ? plan.plan.todo : plan.plan.manual ? 'Ist ein Tier echt, den Abgang auf der Tierseite erfassen. War es ein Eingabefehler, zuerst diese Einträge entfernen.' : null
    return (
      <div className={box} role="alert">
        <p className="font-semibold text-red-800">
          {plan.kind === 'birth' ? `Die ${word.event} lässt sich nicht entfernen:` : `${word.young} ${nr} lässt sich nicht entfernen:`}
        </p>
        <ul className="list-disc pl-5 text-gray-800">
          {blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
        {groups.length > 0 && <p className="text-gray-700">Tiergruppen: das Tier zuerst unter «Tiere» aus der Gruppe nehmen.</p>}
        {todo && <p className="text-gray-700">{todo}</p>}
        {cancel}
      </div>
    )
  }
  if (dirty) {
    return (
      <div className={box}>
        <p className="text-gray-800">Zuerst die anderen Änderungen speichern oder abbrechen, dann entfernen.</p>
        {cancel}
      </div>
    )
  }

  const describe = (o: OffspringRemoval, i: number) =>
    `${word.young} ${i} (${sexWord(o.sex)}, ${o.ear_tag ? `Ohrmarke ${shortEarTag(o.ear_tag)}` : 'ohne Ohrmarke'}, ${o.death ?? 'lebend'})`
  const extras = (o: OffspringRemoval) => [
    ...(o.animal ? [`dem Tier ${shortEarTag(o.animal.ear_tag)} im Bestand`] : []),
    ...(o.deletes.some((d) => d.table === 'pedigree') ? ['seinem Stammbaum-Eintrag'] : []),
    ...(o.deletes.some((d) => d.table === 'lamb_selection') ? ['der Zuchtauswahl dazu'] : []),
  ]
  const label =
    plan.kind === 'birth'
      ? `${word.event} ${damLabel} vom ${fmtDate(birthDate)} entfernt`
      : `${word.young} ${plan.plan.ear_tag ? shortEarTag(plan.plan.ear_tag) : nr} von ${damLabel} entfernt`

  async function run() {
    setBusy(true)
    setError(null)
    try {
      await undoAction(label, () => inTransaction(db, async (tx) => void (last ? await removeBirth(tx, birthId, groups) : await removeOffspring(tx, offspringId, groups))))
      notifySuccess(`${label}. «Rückgängig» holt alles zurück.`)
      onDone()
    } catch (e) {
      setError(errorText(e, 'Entfernen fehlgeschlagen'))
      setBusy(false)
    }
  }

  return (
    <div className={box} role="alertdialog" aria-label={plan.kind === 'birth' ? `${word.event} entfernen` : `${word.young} ${nr} entfernen`}>
      {plan.kind === 'birth' ? (
        <>
          <p className="text-gray-800">
            Das ist das einzige {word.young} dieser {word.event}. Ohne {word.young} gibt es keine {word.event}: die ganze {word.event} von {damLabel} vom {fmtDate(birthDate)} entfernen?
          </p>
          <ul className="list-disc pl-5 text-gray-700">
            {plan.plan.offspring.map((o, i) => (
              <li key={o.offspringId}>{describe(o, i + 1)}{extras(o).length ? `, zusammen mit ${extras(o).join(' und ')}` : ''}</li>
            ))}
          </ul>
          <p className="text-xs text-gray-600">Stammbaum von Mutter und Vater bleibt. Mit «Rückgängig» zurückholbar.</p>
        </>
      ) : (
        <>
          <p className="text-gray-800">Entfernt wird {describe(plan.plan, nr)}{extras(plan.plan).length ? `, zusammen mit ${extras(plan.plan).join(' und ')}` : ''}.</p>
          <p className="text-xs text-gray-600">Die {word.event} bleibt. Mit «Rückgängig» zurückholbar.</p>
        </>
      )}
      {error && <p className="text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {cancel}
        <button type="button" disabled={busy} onClick={() => void run()} className="min-h-11 flex-1 rounded-lg bg-red-700 px-3 font-semibold text-white disabled:opacity-50">
          {busy ? 'Entfernt …' : plan.kind === 'birth' ? `Ganze ${word.event} entfernen` : `${word.young} ${nr} entfernen`}
        </button>
      </div>
    </div>
  )
}

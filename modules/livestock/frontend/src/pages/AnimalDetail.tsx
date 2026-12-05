import AnimalLocationCard from '@fmis/core/AnimalLocationCard'
import { useEffect, useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts'
import { useQuery } from '../hooks/useQuery'
import { upsertRow, softDeleteRow, writeBatch } from '../db/write'
import { useDb } from '@fmis/core/DbContext'
import PenButton from '../components/PenButton'
import { animalDeleteBlocker, closeMemberships, countAnimalDependents, LEAVING_STATUSES, loadOpenMemberships } from '../lib/groups'
import { loadSlaughterRecordsForEarTag, type SlaughterRecord } from '../lib/slaughterRecords'
import { fmtKg, fmtChf, fmtDate, fmtAge, num, todayIso } from '../lib/format'
import { computeForecast } from '../lib/forecast'
import type { Animal, Weighing, Medication, SlaughterResult, AnimalGroup, AnimalSex, AnimalStatus } from '../types'
import { animalKey } from '@fmis/core/earTag'
import { TvdNr } from '@fmis/core/AnimalTag'
import { animalLink, listAllAnimals } from '@fmis/core/animals'
import NumberInput from '@fmis/core/NumberInput'

const SEX_LABEL: Record<AnimalSex, string> = { m: 'männlich', w: 'weiblich', k: 'kastriert' }
const STATUS_OPTIONS: AnimalStatus[] = ['aktiv', 'verkauft', 'geschlachtet', 'verendet']

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-gray-700">{label}</span>
      {children}
    </label>
  )
}

interface Detail {
  animal: Animal
  weighings: Weighing[]
  medications: Medication[]
  slaughter: SlaughterResult | null
  group: AnimalGroup | null
  /** Zeilen aus den Schlachtabrechnungen (slaughter_records) zur Ohrmarke */
  records: SlaughterRecord[]
  /** Mutter und Vater als Tier im Mastplaner (Abgleich über animalKey), sonst null */
  parents: { dam: string | null; sire: string | null }
}

/** Ziel eines Elterntiers aus einem Milchmodul (Tier-Info über den Tier-Anbieter, nur aktive Tiere) je Schlüssel. */
function useDairyParents(keys: (string | null)[]): Map<string, string> {
  const [found, setFound] = useState<Map<string, string>>(new Map())
  const wanted = keys.filter((k): k is string => !!k).join(',')
  useEffect(() => {
    let alive = true
    if (!wanted) {
      setFound(new Map())
      return
    }
    const set = new Set(wanted.split(','))
    listAllAnimals('schafe')
      .then((list) => {
        const m = new Map<string, string>()
        for (const a of list) {
          if (a.moduleKey === 'livestock') continue
          const k = animalKey(a.ear_tag)
          const to = k && set.has(k) ? animalLink(a) : null
          if (k && to && !m.has(k)) m.set(k, to)
        }
        if (alive) setFound(m)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [wanted])
  return found
}

function loadDetail(id: string) {
  return async (pg: PGlite): Promise<Detail | null> => {
    const { rows: animalRows } = await pg.query<Animal>(
      'select * from animals where id = $1 and deleted_at is null',
      [id],
    )
    if (animalRows.length === 0) return null

    const { rows: weighings } = await pg.query<Weighing>(
      'select * from weighings where animal_id = $1 and deleted_at is null order by date asc, updated_at asc',
      [id],
    )
    const { rows: medications } = await pg.query<Medication>(
      'select * from medications where animal_id = $1 and deleted_at is null order by date desc',
      [id],
    )
    const { rows: slaughterRows } = await pg.query<SlaughterResult>(
      'select * from slaughter_results where animal_id = $1 and deleted_at is null',
      [id],
    )
    const { rows: groupRows } = await pg.query<AnimalGroup>(
      `select g.* from animal_groups g
       join group_memberships gm on gm.group_id = g.id
       where gm.animal_id = $1 and gm.deleted_at is null and g.deleted_at is null
       order by (gm.end_date is null) desc, gm.start_date desc limit 1`,
      [id],
    )

    // Eltern im Mastplaner selbst: Ohrmarken sind frei eingetragen, darum über den Schlüssel abgleichen
    const parentKeys = [animalKey(animalRows[0].dam_ear_tag), animalKey(animalRows[0].sire_ear_tag)]
    const parents = { dam: null as string | null, sire: null as string | null }
    if (parentKeys.some(Boolean)) {
      const { rows: all } = await pg.query<{ id: string; ear_tag: string }>('select id, ear_tag from animals where deleted_at is null and id <> $1', [id])
      for (const r of all) {
        const k = animalKey(r.ear_tag)
        if (!k) continue
        if (k === parentKeys[0] && !parents.dam) parents.dam = r.id
        if (k === parentKeys[1] && !parents.sire) parents.sire = r.id
      }
    }

    return {
      parents,
      animal: animalRows[0],
      weighings,
      medications,
      slaughter: slaughterRows[0] ?? null,
      group: groupRows[0] ?? null,
      records: await loadSlaughterRecordsForEarTag(pg, animalRows[0].ear_tag),
    }
  }
}

export default function AnimalDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const db = useDb()
  const { data, loading, refresh } = useQuery(loadDetail(id!), [id])
  const [leaveDate, setLeaveDate] = useState(todayIso())
  const [deleteBlocked, setDeleteBlocked] = useState<string | null>(null)

  const [editingAnimal, setEditingAnimal] = useState(false)
  const [animalForm, setAnimalForm] = useState<Partial<Animal>>({})
  const [editingWeighingId, setEditingWeighingId] = useState<string | null>(null)
  const [weighingForm, setWeighingForm] = useState<Partial<Weighing>>({})
  const [editingMedicationId, setEditingMedicationId] = useState<string | null>(null)
  const [medicationForm, setMedicationForm] = useState<Partial<Medication>>({})
  const [editingSlaughter, setEditingSlaughter] = useState(false)
  const [slaughterForm, setSlaughterForm] = useState<Partial<SlaughterResult>>({})
  const dairyParents = useDairyParents([animalKey(data?.animal.dam_ear_tag), animalKey(data?.animal.sire_ear_tag)])

  if (loading && !data) return <div className="p-4 text-center text-gray-500">Lädt…</div>
  if (!data) {
    return (
      <div className="p-6 text-center">
        <p className="text-gray-500">Tier nicht gefunden.</p>
        <Link to="/livestock/tiere" className="mt-2 inline-block text-brand-700 underline">
          Zurück zur Liste
        </Link>
      </div>
    )
  }

  const { animal, weighings, medications, slaughter, group, records } = data
  const today = todayIso()

  const newStatus = animalForm.status ?? animal.status
  const leaving = animal.status === 'aktiv' && LEAVING_STATUSES.includes(newStatus)

  async function saveAnimal() {
    if (!leaving) {
      await upsertRow('animals', { ...animal, ...animalForm })
    } else {
      // Tier verlässt den Betrieb: Status und Ende der offenen
      // Gruppen-Mitgliedschaft in EINEM Schreibvorgang
      const open = await loadOpenMemberships(db, animal.id)
      await writeBatch(async (w) => {
        await w.upsert('animals', { ...animal, ...animalForm })
        for (const m of closeMemberships(open, leaveDate)) await w.upsert('group_memberships', m)
      })
    }
    setEditingAnimal(false)
    refresh()
  }

  async function deleteAnimal() {
    // Nur Tiere ohne Einträge löschen: Wägungen, Medikamente usw. würden sonst
    // auf ein ausgeblendetes Tier zeigen.
    const blocker = animalDeleteBlocker(await countAnimalDependents(db, animal.id))
    if (blocker) {
      setDeleteBlocked(blocker)
      return
    }
    if (!confirm(`${animal.ear_tag} wirklich löschen?`)) return
    // Mitgliedschaften des (fälschlich erfassten) Tiers mit ausblenden
    const { rows: memberships } = await db.query<{ id: string }>(
      'select id from group_memberships where animal_id = $1 and deleted_at is null',
      [animal.id],
    )
    await writeBatch(async (w) => {
      for (const m of memberships) await w.softDelete('group_memberships', m.id)
      await w.softDelete('animals', animal.id)
    })
    navigate('/livestock/tiere')
  }

  async function saveWeighing(w: Weighing) {
    await upsertRow('weighings', { ...w, ...weighingForm })
    setEditingWeighingId(null)
    refresh()
  }

  async function deleteWeighing(w: Weighing) {
    if (!confirm('Diese Wägung wirklich löschen?')) return
    await softDeleteRow('weighings', w.id)
    setEditingWeighingId(null)
    refresh()
  }

  async function saveMedication(m: Medication) {
    await upsertRow('medications', { ...m, ...medicationForm })
    setEditingMedicationId(null)
    refresh()
  }

  async function deleteMedication(m: Medication) {
    if (!confirm('Diesen Medikamenteneintrag wirklich löschen?')) return
    await softDeleteRow('medications', m.id)
    setEditingMedicationId(null)
    refresh()
  }

  async function saveSlaughter() {
    if (!slaughter) return
    await upsertRow('slaughter_results', { ...slaughter, ...slaughterForm })
    setEditingSlaughter(false)
    refresh()
  }

  async function deleteSlaughter() {
    if (!slaughter) return
    if (!confirm('Schlachtresultat wirklich löschen?')) return
    await softDeleteRow('slaughter_results', slaughter.id)
    setEditingSlaughter(false)
    refresh()
  }

  const chartData = weighings.map((w) => ({ date: w.date, weight: num(w.weight_kg) }))
  const last = weighings.at(-1)
  const prev = weighings.length >= 2 ? weighings.at(-2) : undefined
  const withdrawalUntil = medications.length
    ? medications
        .map((m) => {
          const d = new Date(m.date)
          d.setDate(d.getDate() + m.withdrawal_days)
          return d.toISOString().slice(0, 10)
        })
        .sort()
        .at(-1)!
    : null

  const forecast = computeForecast({
    lastWeighDate: last?.date ?? null,
    lastWeight: last ? num(last.weight_kg) : null,
    prevWeighDate: prev?.date ?? null,
    prevWeight: prev ? num(prev.weight_kg) : null,
    targetMinKg: num(group?.target_weight_min_kg) ?? 45,
    targetMaxKg: num(group?.target_weight_max_kg) ?? 50,
    withdrawalUntil,
    today,
  })

  return (
    <div className="mx-auto max-w-2xl space-y-5 p-4">
      <div>
        <Link to="/livestock/tiere" className="inline-flex min-h-10 items-center text-sm text-brand-700">
          ← Alle Tiere
        </Link>
        <div className="mt-1 flex items-center justify-between">
          <h1 className="text-2xl font-bold text-gray-800">
            <TvdNr earTag={animal.ear_tag} />
          </h1>
          {!editingAnimal && (
            <PenButton
              label="Tier bearbeiten"
              onClick={() => {
                setAnimalForm(animal)
                setLeaveDate(todayIso())
                setEditingAnimal(true)
              }}
            />
          )}
        </div>
      </div>

      {forecast.withdrawalOpen && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          ⚠️ Absetzfrist offen bis <strong>{fmtDate(withdrawalUntil)}</strong> — nicht schlachtreif.
        </div>
      )}

      <AnimalLocationCard moduleKey="livestock" animalId={animal.id} active={animal.status === 'aktiv'} />

      {editingAnimal ? (
        <section className="space-y-3 rounded-lg bg-white p-4 shadow-sm">
          <Field label="Ohrmarke">
            <input
              type="text"
              value={animalForm.ear_tag ?? ''}
              onChange={(e) => setAnimalForm((f) => ({ ...f, ear_tag: e.target.value }))}
              className="w-full rounded border border-gray-300 px-3 py-2"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Geschlecht">
              <select
                value={animalForm.sex ?? animal.sex}
                onChange={(e) => setAnimalForm((f) => ({ ...f, sex: e.target.value as AnimalSex }))}
                className="w-full rounded border border-gray-300 px-3 py-2"
              >
                {(Object.keys(SEX_LABEL) as AnimalSex[]).map((s) => (
                  <option key={s} value={s}>
                    {SEX_LABEL[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Status">
              <select
                value={animalForm.status ?? animal.status}
                onChange={(e) => setAnimalForm((f) => ({ ...f, status: e.target.value as AnimalStatus }))}
                className="w-full rounded border border-gray-300 px-3 py-2"
              >
                {STATUS_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {leaving && (
            <Field label="Abgangsdatum (beendet die Gruppen-Mitgliedschaft)">
              <input
                type="date"
                value={leaveDate}
                onChange={(e) => setLeaveDate(e.target.value)}
                className="w-full rounded border border-gray-300 px-3 py-2"
              />
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Geburtsdatum">
              <input
                type="date"
                value={animalForm.birth_date ?? ''}
                onChange={(e) => setAnimalForm((f) => ({ ...f, birth_date: e.target.value }))}
                className="w-full rounded border border-gray-300 px-3 py-2"
              />
            </Field>
            <Field label="Eingangsdatum">
              <input
                type="date"
                value={animalForm.entry_date ?? ''}
                onChange={(e) => setAnimalForm((f) => ({ ...f, entry_date: e.target.value }))}
                className="w-full rounded border border-gray-300 px-3 py-2"
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Eingangsgewicht (kg)">
              <NumberInput
                step="0.1"
                value={animalForm.entry_weight_kg ?? ''}
                onChange={(e) =>
                  setAnimalForm((f) => ({ ...f, entry_weight_kg: e.target.value ? Number(e.target.value) : null }))
                }
                className="w-full rounded border border-gray-300 px-3 py-2"
              />
            </Field>
            <Field label="Kaufpreis (CHF)">
              <NumberInput
                step="0.01"
                value={animalForm.purchase_cost ?? 0}
                onChange={(e) => setAnimalForm((f) => ({ ...f, purchase_cost: Number(e.target.value) }))}
                className="w-full rounded border border-gray-300 px-3 py-2"
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="TVD-Nr. Herkunft">
              <input
                type="text"
                value={animalForm.source_tvd_nr ?? ''}
                onChange={(e) => setAnimalForm((f) => ({ ...f, source_tvd_nr: e.target.value || null }))}
                className="w-full rounded border border-gray-300 px-3 py-2"
              />
            </Field>
            <Field label="Herkunft (Name)">
              <input
                type="text"
                value={animalForm.source_name ?? ''}
                onChange={(e) => setAnimalForm((f) => ({ ...f, source_name: e.target.value || null }))}
                className="w-full rounded border border-gray-300 px-3 py-2"
              />
            </Field>
          </div>
          <Field label="Notizen">
            <input
              type="text"
              value={animalForm.notes ?? ''}
              onChange={(e) => setAnimalForm((f) => ({ ...f, notes: e.target.value || null }))}
              className="w-full rounded border border-gray-300 px-3 py-2"
            />
          </Field>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={saveAnimal}
              className="rounded bg-brand-700 px-4 py-2 text-sm font-medium text-white"
            >
              Speichern
            </button>
            <button
              type="button"
              onClick={() => setEditingAnimal(false)}
              className="rounded border border-gray-300 px-4 py-2 text-sm text-gray-700"
            >
              Abbrechen
            </button>
          </div>
        </section>
      ) : (
        <section className="grid grid-cols-2 gap-3">
          <InfoTile label="Status" value={animal.status} />
          <InfoTile label="Geschlecht" value={SEX_LABEL[animal.sex]} />
          <InfoTile label="Alter" value={fmtAge(animal.birth_date)} />
          <InfoTile label="Geburtsdatum" value={fmtDate(animal.birth_date)} />
          <InfoTile label="Gruppe" value={group?.name ?? '–'} />
          <InfoTile label="Aktuelles Gewicht" value={last ? fmtKg(num(last.weight_kg)) : '–'} />
          {(animal.dam_ear_tag || animal.sire_ear_tag) && (
            <>
              <ParentTile label="Mutter" earTag={animal.dam_ear_tag} ownId={data.parents.dam} dairyTo={dairyParents.get(animalKey(animal.dam_ear_tag) ?? '')} />
              <ParentTile label="Vater" earTag={animal.sire_ear_tag} ownId={data.parents.sire} dairyTo={dairyParents.get(animalKey(animal.sire_ear_tag) ?? '')} />
            </>
          )}
        </section>
      )}

      {!slaughter && (
        <section className="rounded-lg bg-white p-4 shadow-sm">
          <h2 className="mb-1 text-sm font-semibold text-gray-600">Prognose</h2>
          <p className="text-gray-800">{forecast.reason}</p>
          {forecast.forecastDate && (
            <p className="text-sm text-gray-500">
              Voraussichtliches Zielgewicht am {fmtDate(forecast.forecastDate)}
            </p>
          )}
          {forecast.adgKgPerDay != null && (
            <p className="text-sm text-gray-500">
              Tageszunahme: {Math.round(forecast.adgKgPerDay * 1000)} g/Tag
            </p>
          )}
        </section>
      )}

      <section className="rounded-lg bg-white p-4 shadow-sm">
        <h2 className="mb-2 text-sm font-semibold text-gray-600">Gewichtsverlauf</h2>
        {chartData.length === 0 ? (
          <p className="text-sm text-gray-500">Noch keine Wägungen erfasst.</p>
        ) : (
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d) => fmtDate(d)} />
                <YAxis tick={{ fontSize: 11 }} domain={['dataMin - 3', 'dataMax + 3']} />
                <Tooltip
                  labelFormatter={(d) => fmtDate(String(d))}
                  formatter={(v) => [`${v} kg`, 'Gewicht']}
                />
                {group && (
                  <ReferenceLine y={num(group.target_weight_min_kg) ?? 45} stroke="#16a34a" strokeDasharray="4 4" />
                )}
                <Line type="monotone" dataKey="weight" stroke="#15803d" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      <section className="rounded-lg bg-white p-4 shadow-sm">
        <h2 className="mb-2 text-sm font-semibold text-gray-600">Wägungen</h2>
        {weighings.length === 0 ? (
          <p className="text-sm text-gray-500">Noch keine Wägungen erfasst.</p>
        ) : (
          <ul className="divide-y">
            {[...weighings].reverse().map((w) =>
              editingWeighingId === w.id ? (
                <li key={w.id} className="space-y-2 py-2 text-sm">
                  <div className="flex gap-2">
                    <input
                      type="date"
                      value={weighingForm.date ?? w.date}
                      onChange={(e) => setWeighingForm((f) => ({ ...f, date: e.target.value }))}
                      className="rounded border border-gray-300 px-2 py-1"
                    />
                    <NumberInput
                      step="0.1"
                      value={weighingForm.weight_kg ?? w.weight_kg}
                      onChange={(e) => setWeighingForm((f) => ({ ...f, weight_kg: Number(e.target.value) }))}
                      className="w-24 rounded border border-gray-300 px-2 py-1"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => saveWeighing(w)} className="min-h-11 rounded-lg bg-brand-700 px-3 text-white">
                      Speichern
                    </button>
                    <button type="button" onClick={() => setEditingWeighingId(null)} className="min-h-11 rounded-lg border border-gray-300 px-3 text-gray-700">
                      Abbrechen
                    </button>
                    <button type="button" onClick={() => deleteWeighing(w)} className="ml-auto min-h-11 rounded-lg border border-red-300 px-3 text-red-700">
                      Löschen
                    </button>
                  </div>
                </li>
              ) : (
                <li key={w.id} className="flex items-center justify-between py-1 text-sm">
                  <div>
                    <span className="font-medium text-gray-800">{fmtKg(num(w.weight_kg))}</span>
                    <span className="ml-2 text-gray-500">{fmtDate(w.date)}</span>
                  </div>
                  <PenButton
                    label="Wägung bearbeiten"
                    onClick={() => {
                      setWeighingForm(w)
                      setEditingWeighingId(w.id)
                    }}
                  />
                </li>
              ),
            )}
          </ul>
        )}
      </section>

      <section className="rounded-lg bg-white p-4 shadow-sm">
        <h2 className="mb-2 text-sm font-semibold text-gray-600">Medikamente</h2>
        {medications.length === 0 ? (
          <p className="text-sm text-gray-500">Keine Einträge.</p>
        ) : (
          <ul className="divide-y">
            {medications.map((m) => {
              const until = new Date(m.date)
              until.setDate(until.getDate() + m.withdrawal_days)
              const untilIso = until.toISOString().slice(0, 10)
              const open = untilIso >= today

              if (editingMedicationId === m.id) {
                return (
                  <li key={m.id} className="space-y-2 py-2 text-sm">
                    <input
                      type="text"
                      value={medicationForm.medication_name ?? m.medication_name}
                      onChange={(e) => setMedicationForm((f) => ({ ...f, medication_name: e.target.value }))}
                      className="w-full rounded border border-gray-300 px-2 py-1"
                      placeholder="Medikament"
                    />
                    <div className="flex gap-2">
                      <input
                        type="date"
                        value={medicationForm.date ?? m.date}
                        onChange={(e) => setMedicationForm((f) => ({ ...f, date: e.target.value }))}
                        className="rounded border border-gray-300 px-2 py-1"
                      />
                      <NumberInput
                        value={medicationForm.withdrawal_days ?? m.withdrawal_days}
                        onChange={(e) =>
                          setMedicationForm((f) => ({ ...f, withdrawal_days: Number(e.target.value) }))
                        }
                        className="w-24 rounded border border-gray-300 px-2 py-1"
                        placeholder="Absetzfrist (Tage)"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => saveMedication(m)} className="min-h-11 rounded-lg bg-brand-700 px-3 text-white">
                        Speichern
                      </button>
                      <button type="button" onClick={() => setEditingMedicationId(null)} className="min-h-11 rounded-lg border border-gray-300 px-3 text-gray-700">
                        Abbrechen
                      </button>
                      <button type="button" onClick={() => deleteMedication(m)} className="ml-auto min-h-11 rounded-lg border border-red-300 px-3 text-red-700">
                        Löschen
                      </button>
                    </div>
                  </li>
                )
              }

              return (
                <li key={m.id} className="flex items-start gap-2 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-gray-800">{m.medication_name}</span>
                      <span className="text-gray-500">{fmtDate(m.date)}</span>
                    </div>
                    <div className="text-gray-500">
                      {m.reason ?? ''} {m.dose ? `· ${m.dose}` : ''}
                    </div>
                    <div className={open ? 'text-red-600' : 'text-gray-500'}>
                      Absetzfrist bis {fmtDate(untilIso)} {open ? '(offen)' : '(abgelaufen)'}
                    </div>
                  </div>
                  <PenButton
                    label="Medikament bearbeiten"
                    onClick={() => {
                      setMedicationForm(m)
                      setEditingMedicationId(m.id)
                    }}
                  />
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="rounded-lg bg-white p-4 shadow-sm">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-600">Schlachtresultat</h2>
          {slaughter && !editingSlaughter && (
            <PenButton
              label="Schlachtresultat bearbeiten"
              onClick={() => {
                setSlaughterForm(slaughter)
                setEditingSlaughter(true)
              }}
            />
          )}
        </div>
        {!slaughter ? (
          <p className="text-sm text-gray-500">
            {records.length > 0 ? 'Im Mastplaner nicht erfasst (siehe Abrechnung unten).' : 'Noch nicht geschlachtet.'}
          </p>
        ) : editingSlaughter ? (
          <div className="space-y-2 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <Field label="Schlachtdatum">
                <input
                  type="date"
                  value={slaughterForm.slaughter_date ?? slaughter.slaughter_date}
                  onChange={(e) => setSlaughterForm((f) => ({ ...f, slaughter_date: e.target.value }))}
                  className="w-full rounded border border-gray-300 px-2 py-1"
                />
              </Field>
              <Field label="Schlachtgewicht (kg)">
                <NumberInput
                  step="0.1"
                  value={slaughterForm.carcass_weight_kg ?? slaughter.carcass_weight_kg ?? ''}
                  onChange={(e) =>
                    setSlaughterForm((f) => ({
                      ...f,
                      carcass_weight_kg: e.target.value ? Number(e.target.value) : null,
                    }))
                  }
                  className="w-full rounded border border-gray-300 px-2 py-1"
                />
              </Field>
              <Field label="Preis/kg (CHF)">
                <NumberInput
                  step="0.01"
                  value={slaughterForm.price_per_kg ?? slaughter.price_per_kg ?? ''}
                  onChange={(e) =>
                    setSlaughterForm((f) => ({ ...f, price_per_kg: e.target.value ? Number(e.target.value) : null }))
                  }
                  className="w-full rounded border border-gray-300 px-2 py-1"
                />
              </Field>
              <Field label="Erlös (CHF)">
                <NumberInput
                  step="0.01"
                  value={slaughterForm.total_revenue ?? slaughter.total_revenue ?? ''}
                  onChange={(e) =>
                    setSlaughterForm((f) => ({ ...f, total_revenue: e.target.value ? Number(e.target.value) : null }))
                  }
                  className="w-full rounded border border-gray-300 px-2 py-1"
                />
              </Field>
              <Field label="Vermarktung">
                <select
                  value={slaughterForm.channel ?? slaughter.channel ?? ''}
                  onChange={(e) =>
                    setSlaughterForm((f) => ({
                      ...f,
                      channel: (e.target.value || null) as SlaughterResult['channel'],
                    }))
                  }
                  className="w-full rounded border border-gray-300 px-2 py-1"
                >
                  <option value="">–</option>
                  <option value="markt">Markt / Händler</option>
                  <option value="direkt">Direktvermarktung</option>
                </select>
              </Field>
              <Field label="Metzgerrechnung (CHF)">
                <NumberInput
                  step="0.01"
                  value={slaughterForm.butcher_cost ?? slaughter.butcher_cost ?? ''}
                  onChange={(e) =>
                    setSlaughterForm((f) => ({ ...f, butcher_cost: e.target.value ? Number(e.target.value) : null }))
                  }
                  className="w-full rounded border border-gray-300 px-2 py-1"
                />
              </Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={saveSlaughter} className="min-h-11 rounded-lg bg-brand-700 px-3 text-white">
                Speichern
              </button>
              <button type="button" onClick={() => setEditingSlaughter(false)} className="min-h-11 rounded-lg border border-gray-300 px-3 text-gray-700">
                Abbrechen
              </button>
              <button type="button" onClick={deleteSlaughter} className="ml-auto min-h-11 rounded-lg border border-red-300 px-3 text-red-700">
                Löschen
              </button>
            </div>
          </div>
        ) : (
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <Row label="Datum" value={fmtDate(slaughter.slaughter_date)} />
            <Row label="Schlachtbetrieb" value={slaughter.slaughterhouse ?? '–'} />
            <Row label="Schlachtgewicht" value={fmtKg(num(slaughter.carcass_weight_kg))} />
            <Row label="Klassifizierung" value={slaughter.classification ?? '–'} />
            <Row label="Fettklasse" value={slaughter.fat_class ?? '–'} />
            <Row label="Preis/kg" value={fmtChf(num(slaughter.price_per_kg))} />
            <Row
              label="Vermarktung"
              value={slaughter.channel === 'direkt' ? 'Direkt' : slaughter.channel === 'markt' ? 'Markt' : '–'}
            />
            <Row label={slaughter.channel === 'direkt' ? 'Verkaufswert' : 'Erlös'} value={fmtChf(num(slaughter.total_revenue))} />
            {num(slaughter.butcher_cost) != null && (
              <Row label="Metzgerrechnung" value={fmtChf(num(slaughter.butcher_cost))} />
            )}
          </dl>
        )}
      </section>

      {records.length > 0 && (
        <section className="rounded-lg bg-white p-4 shadow-sm">
          <h2 className="mb-1 text-sm font-semibold text-gray-600">Aus den Schlachtabrechnungen</h2>
          <p className="mb-2 text-xs text-gray-500">
            Zeilen von «Schlachtungen» mit dieser Ohrmarke (unabhängig vom Schlachtresultat oben).
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-gray-500">
                <tr>
                  <th className="py-1 pr-2">Datum</th>
                  <th className="pr-2 text-right">kg</th>
                  <th className="pr-2">Tax.</th>
                  <th className="pr-2 text-right">Fr./kg</th>
                  <th className="pr-2 text-right">Betrag</th>
                  <th className="pr-2">Abnehmer</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {records.map((r) => (
                  <tr key={r.id}>
                    <td className="py-1 pr-2 tabular-nums">{fmtDate(r.slaughter_date)}</td>
                    <td className="pr-2 text-right tabular-nums">{r.carcass_kg ?? '–'}</td>
                    <td className="pr-2">{r.classification ?? ''}</td>
                    <td className="pr-2 text-right tabular-nums">{r.price_per_kg != null ? r.price_per_kg.toFixed(2) : ''}</td>
                    <td className="pr-2 text-right tabular-nums">{r.amount != null ? fmtChf(r.amount) : ''}</td>
                    <td className="pr-2">
                      {r.buyer ?? ''}
                      {r.settlement_no ? <span className="text-xs text-gray-500"> · Nr. {r.settlement_no}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Link to="/livestock/schlachtungen" className="mt-1 inline-flex min-h-10 items-center text-sm text-brand-700">
            Zu den Schlachtungen →
          </Link>
        </section>
      )}

      <section className="rounded-lg border border-red-200 bg-white p-4">
        <h2 className="mb-2 text-sm font-semibold text-red-700">Danger Zone</h2>
        {deleteBlocked && <p className="mb-2 rounded bg-amber-50 p-2 text-sm text-amber-800">{deleteBlocked}</p>}
        <button
          type="button"
          onClick={() => void deleteAnimal()}
          className="min-h-11 rounded border border-red-300 px-4 text-sm font-medium text-red-700"
        >
          Tier löschen
        </button>
      </section>
    </div>
  )
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white p-3 shadow-sm">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="font-medium text-gray-800">{value}</div>
    </div>
  )
}

/** Elterntier im TVD-Stil: Tier im Mastplaner → dessen Seite; aktives Tier in einem Milchmodul → dessen Tier-Info;
 * sonst nur die Nummer. */
function ParentTile({ label, earTag, ownId, dairyTo }: { label: string; earTag: string | null; ownId: string | null; dairyTo: string | undefined }) {
  const to = ownId ? `/livestock/tiere/${ownId}` : (dairyTo ?? null)
  return (
    <div className="rounded-lg bg-white p-3 shadow-sm">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="font-medium text-gray-800">
        {earTag ? (
          to ? (
            <TvdNr earTag={earTag} to={to} className="inline-flex min-h-11 items-center text-brand-800" />
          ) : (
            <TvdNr earTag={earTag} />
          )
        ) : (
          '–'
        )}
      </div>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-gray-500">{label}</dt>
      <dd className="text-right font-medium text-gray-800">{value}</dd>
    </>
  )
}

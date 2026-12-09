import { useEffect, useState } from 'react'
import { useDraft } from '@fmis/core/useDraft'
import DraftBar from '@fmis/core/DraftBar'
import { useDb } from '@fmis/core/DbContext'
import { useQuery } from '../hooks/useQuery'
import TreatmentItems, { emptyItem } from './TreatmentItems'
import DiagnosisSelect from './DiagnosisSelect'
import PhotoPicker from './PhotoPicker'
import { useLocation } from 'react-router-dom'
import { undoAction } from '@fmis/core/undo'
import { savePhotos, type PreparedPhoto } from '../lib/photos'
import { diagnosisByKey } from '../lib/diagnoses'
import { localTodayIso } from '../lib/format'
import { journalSummary } from '../lib/journal'
import { loadTreatmentContext, saveTemplate, saveTreatment, type UnmarkedYoung } from '../lib/treatmentData'
import { DEFAULT_WITHDRAWAL_FACTOR, parseItems } from '../lib/treatments'
import { QUICK_DAYS, dueIn } from '../lib/reminders'
import type { AnimalJournalEntry, TemplateItem, TreatmentTemplate } from '../types'
import { errorText } from '@fmis/core/toast'
import {
  TREATMENT_DRAFT_VERSION,
  acceptDraftAnimals,
  draftAnimalIds,
  formDraftScope,
  parkedDraftText,
  sameAnimals,
  treatmentDraftEmpty,
  type TreatmentDraft,
} from '../lib/treatmentDraft'

const LS = { by: 'dairy_journal_last_administered_by', supplier: 'dairy_treatment_supplier' }
const load = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const store = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    // nur Komfort
  }
}
const nowTime = () => new Date().toTimeString().slice(0, 5)

/** Präparat-Zeile eines bestehenden Eintrags (für die Korrektur vorausgefüllt). */
function itemOf(e: AnimalJournalEntry): TemplateItem {
  const days = e.last_date ? Math.round((Date.parse(e.last_date) - Date.parse(e.entry_date)) / 86_400_000) + 1 : 1
  return { medication: e.medication ?? '', dose: e.dose ?? '', applications: e.applications, days, milk_days: e.withdrawal_milk_days, meat_days: e.withdrawal_meat_days }
}

/** Werte beim Öffnen: leer mit Vorbelegungen (Datum, Uhrzeit, zuletzt «Behandelt durch» und Abgabestelle) bzw. aus
 * dem korrigierten Eintrag. */
function startOf(corrects?: AnimalJournalEntry): Omit<TreatmentDraft, 'animals'> {
  return {
    date: corrects?.entry_date ?? localTodayIso(),
    time: corrects ? (corrects.treatment_time ?? '') : nowTime(),
    diagnosis: corrects?.diagnosis ?? '',
    diagnosisCode: corrects?.diagnosis_code ?? null,
    bodySystem: corrects?.body_system ?? '',
    items: corrects ? [itemOf(corrects)] : [emptyItem()],
    by: corrects?.administered_by ?? load(LS.by) ?? '',
    supplier: corrects?.supplier ?? load(LS.supplier) ?? '',
    // Bio: immer verdoppelt vorbelegt, je Behandlung abwählbar (bewusst nicht gemerkt)
    factor: corrects?.withdrawal_factor ?? DEFAULT_WITHDRAWAL_FACTOR,
    notes: corrects && corrects.text !== journalSummary(corrects) ? corrects.text : '',
    templateId: null,
    favorite: { on: false, title: '' },
    followup: { on: false, date: '', title: '' },
  }
}

/** Behandlung erfassen (Behandlungsjournal nach TAMV): Favorit wählen oder
 * frei, Indikation, Präparate mit Menge und Absetzfristen, Uhrzeit,
 * anwendende Person, Abgabestelle. Mehrere Tiere = je Tier ein Fall. */
export default function TreatmentForm({
  animalIds,
  unmarked = [],
  onSaved,
  caseId,
  corrects,
  draftKey,
  onDraftAnimals,
  animalLabel,
}: {
  animalIds: string[]
  /** Lämmer ohne Ohrmarke (schema/0028) */
  unmarked?: UnmarkedYoung[]
  onSaved: () => void
  /** Folgebehandlung: neue Zeilen kommen in diesen bestehenden Fall */
  caseId?: string
  /** Korrektur: ersetzt diesen Eintrag, der alte bleibt unverändert stehen */
  corrects?: AnimalJournalEntry
  /** Objekt-Teil des Entwurf-Schlüssels (korrektur-…, fall-…, tier-…, neu); ohne: kein Entwurf */
  draftKey?: string
  /** freie Tierauswahl (JournalEntry): Tiere eines wiederhergestellten Entwurfs übernehmen (Tier-Id bzw. «o:…») */
  onDraftAnimals?: (ids: string[]) => void
  /** Bezeichnung eines Tiers für die Leiste eines liegengelassenen Entwurfs */
  animalLabel?: (id: string) => string | undefined
}) {
  const db = useDb()
  const { data: ctx } = useQuery(loadTreatmentContext)
  const [start] = useState(() => startOf(corrects))
  const [date, setDate] = useState(start.date)
  const [time, setTime] = useState(start.time)
  const [diagnosis, setDiagnosis] = useState(start.diagnosis)
  const [diagnosisCode, setDiagnosisCode] = useState<string | null>(start.diagnosisCode)
  const [bodySystem, setBodySystem] = useState(start.bodySystem)
  const [items, setItems] = useState<TemplateItem[]>(start.items)
  const [by, setBy] = useState(start.by)
  const [supplier, setSupplier] = useState(start.supplier)
  const [factor, setFactor] = useState(start.factor)
  const [notes, setNotes] = useState(start.notes)
  const [favorite, setFavorite] = useState<{ on: boolean; title: string }>(start.favorite)
  const [templateId, setTemplateId] = useState<string | null>(start.templateId)
  // Folgebehandlung/Kontrolle planen → Erinnerung in den Pendenzen («Heute»)
  const [followup, setFollowup] = useState<{ on: boolean; date: string; title: string }>(start.followup)
  const [saving, setSaving] = useState(false)
  const [photos, setPhotos] = useState<PreparedPhoto[]>([])
  const moduleKey = useLocation().pathname.split('/')[1] ?? ''
  const [error, setError] = useState<string | null>(null)
  // zweiter Tipp auf Speichern bestätigt «ohne Präparat»; jede Änderung an den Präparaten fragt wieder
  const [noMedOk, setNoMedOk] = useState(false)
  useEffect(() => setNoMedOk(false), [items])
  const f = factor

  // nur bei leerem Feld: ein wiederhergestelltes «Behandelt durch» bleibt
  useEffect(() => {
    if (!by && ctx?.persons[0]) setBy(ctx.persons[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx])

  function apply(d: Omit<TreatmentDraft, 'animals'>) {
    setDate(d.date)
    setTime(d.time)
    setDiagnosis(d.diagnosis)
    setDiagnosisCode(d.diagnosisCode)
    setBodySystem(d.bodySystem)
    setItems(d.items.length ? d.items : [emptyItem()])
    setBy(d.by)
    setSupplier(d.supplier)
    setFactor(d.factor)
    setNotes(d.notes)
    setTemplateId(d.templateId)
    setFavorite(d.favorite)
    setFollowup(d.followup)
  }

  /** nach dem Speichern: Eingaben leeren; Datum, Uhrzeit, «Behandelt durch» und Abgabestelle bleiben */
  function reset() {
    setFactor(DEFAULT_WITHDRAWAL_FACTOR)
    setDiagnosis('')
    setDiagnosisCode(null)
    setBodySystem('')
    setItems([emptyItem()])
    setNotes('')
    setTemplateId(null)
    setFavorite({ on: false, title: '' })
    setFollowup({ on: false, date: '', title: '' })
    setPhotos([])
  }

  // Entwurf (docs/entwuerfe.md): Schlüssel nach Aufrufer (draftKey), ohne Tier nur bei freier Tierauswahl. Passen die
  // Tiere des Entwurfs nicht zur Vorbelegung, bleibt er liegen und wird in der Leiste angeboten. Fotos nicht.
  const animals = draftAnimalIds(animalIds, unmarked)
  const freeSelection = !!onDraftAnimals
  const draft = useDraft<TreatmentDraft>({
    scope: formDraftScope(moduleKey, 'behandlung', draftKey, animals, freeSelection),
    version: TREATMENT_DRAFT_VERSION,
    value: { date, time, diagnosis, diagnosisCode, bodySystem, items, by, supplier, factor, notes, templateId, favorite, followup, animals },
    isEmpty: (d) => treatmentDraftEmpty(d, corrects ? { ...start, animals: d.animals } : null),
    accept: (d) => acceptDraftAnimals(d.animals, animals, freeSelection),
    restore: (d) => {
      apply(d)
      setError(null)
      if (onDraftAnimals && !sameAnimals(d.animals, animals)) onDraftAnimals(d.animals)
    },
    reset: () => {
      // wie frisch geöffnet (bzw. wie der korrigierte Eintrag)
      const s = startOf(corrects)
      apply({ ...s, by: s.by || ctx?.persons[0] || '' })
      setPhotos([])
      setError(null)
    },
  })

  function applyTemplate(t: TreatmentTemplate) {
    setTemplateId(t.id)
    setDiagnosis(t.diagnosis ?? t.title)
    setDiagnosisCode(t.diagnosis_code ?? null)
    setBodySystem(t.body_system ?? '')
    if (t.supplier) setSupplier(t.supplier)
    const its = parseItems(t.items)
    setItems(its.length ? its.map((i) => ({ ...i })) : [emptyItem()])
    if (t.notes) setNotes(t.notes)
  }

  async function save() {
    if (animalIds.length + unmarked.length === 0) return setError('Zuerst ein Tier wählen.')
    if (!diagnosis.trim()) return setError('Indikation / Befund angeben (Pflicht im Behandlungsjournal).')
    if (date > localTodayIso()) return setError('Das Datum liegt in der Zukunft.')
    const missing = items.find((i) => i.hint && !i.medication.trim())
    if (missing) return setError(`${missing.hint} — Präparat angeben.`)
    const used = items.filter((i) => i.medication.trim())
    // ohne Präparat (z.B. Wunde gereinigt, Klaue geschnitten) möglich — aber erst nach einem zweiten Tipp
    if (used.length === 0 && !noMedOk) {
      setNoMedOk(true)
      return setError('Kein Präparat angegeben. Ohne Tierarzneimittel speichern? Dann nochmals tippen.')
    }
    if (used.some((i) => i.milk_days == null || i.meat_days == null))
      return setError('Absetzfristen Milch und Fleisch angeben (0 = keine) — laut Packungsbeilage bzw. Tierarzt.')
    if (!by.trim()) return setError('Wer hat behandelt? (Pflicht im Behandlungsjournal)')
    if (followup.on && !followup.date) return setError('Datum der Folgebehandlung angeben (oder das Häkchen entfernen).')
    if (followup.on && followup.date < date) return setError('Die Folgebehandlung liegt vor der Behandlung.')
    setSaving(true)
    setError(null)
    try {
      await undoAction(photos.length ? `Behandlung mit ${photos.length} Foto${photos.length > 1 ? 's' : ''}` : undefined, async () => {
        const written = await saveTreatment(db, {
          animalIds,
          unmarked,
          date,
          time: time || null,
          body_system: bodySystem.trim() || null,
          diagnosis: diagnosis.trim(),
          diagnosis_code: diagnosisCode,
          items: used,
          administered_by: by.trim(),
          supplier: supplier.trim() || null,
          factor: f,
          notes: notes.trim() || null,
          caseId: corrects?.case_id ?? caseId,
          correctsId: corrects?.id,
          followup: followup.on ? { date: followup.date, title: followup.title.trim() || `Folgebehandlung: ${diagnosis.trim()}` } : null,
        })
        if (photos.length && written[0]?.animal_id) await savePhotos(db, moduleKey, photos, { animalId: written[0].animal_id, journalId: written[0].id, caseId: written[0].case_id })
      })
      if (favorite.on && favorite.title.trim())
        await saveTemplate(db, {
          id: crypto.randomUUID(),
          title: favorite.title.trim(),
          body_system: bodySystem.trim() || null,
          diagnosis: diagnosis.trim(),
          diagnosis_code: diagnosisCode,
          items: JSON.stringify(used.map((i) => ({ ...i, hint: undefined }))),
          supplier: supplier.trim() || null,
          notes: null,
          sort_order: (ctx?.templates.length ?? 0) * 10 + 10,
        })
      store(LS.by, by.trim())
      if (supplier.trim()) store(LS.supplier, supplier.trim())
      draft.clear()
      reset()
      onSaved()
    } catch (err) {
      setError(errorText(err, 'Speichern fehlgeschlagen'))
    } finally {
      setSaving(false)
    }
  }

  const input = 'w-full rounded-lg border border-gray-300 px-3 py-2.5 text-base'
  return (
    <div className="space-y-3">
      <DraftBar draft={draft} parkedText={(d) => parkedDraftText('Behandlungs-Entwurf', d.animals, animalLabel)} />
      {ctx && ctx.templates.length > 0 && (
        <div>
          <div className="mb-1 text-sm text-gray-600">Favoriten</div>
          <div className="flex flex-wrap gap-1.5">
            {ctx.templates.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => applyTemplate(t)}
                className={`link-btn rounded-full px-3 py-1.5 text-sm ${templateId === t.id ? 'bg-brand-700 text-white' : 'border border-brand-200 bg-brand-50 text-brand-800'}`}
              >
                ★ {t.title}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm text-gray-600">
          Datum (1. Anwendung)
          <input type="date" value={date} max={localTodayIso()} onChange={(e) => setDate(e.target.value)} className={input} />
        </label>
        <label className="block text-sm text-gray-600">
          Uhrzeit
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={input} />
        </label>
      </div>
      <DiagnosisSelect
        value={diagnosisCode}
        className={input}
        onChange={(key, label) => {
          // Befund vorfüllen, solange dort nichts Eigenes steht
          if (!diagnosis.trim() || diagnosis === (diagnosisByKey(diagnosisCode)?.label ?? '')) setDiagnosis(label ?? '')
          setDiagnosisCode(key)
        }}
      />
      <label className="block text-sm text-gray-600">
        Indikation / Befund
        <input value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} placeholder="z.B. Fieber 40 °C, Verdacht Blauzunge" className={input} />
      </label>
      <label className="block text-sm text-gray-600">
        Organ / Position (optional)
        <input value={bodySystem} onChange={(e) => setBodySystem(e.target.value)} placeholder="z.B. Klaue VR, Euter HL" className={input} />
      </label>
      <TreatmentItems items={items} onChange={setItems} known={ctx?.medications ?? []} date={date} factor={f} />
      <label className="flex items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" checked={f === 2} onChange={(e) => setFactor(e.target.checked ? 2 : 1)} className="h-4 w-4" />
        Absetzfristen verdoppeln (Bio)
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm text-gray-600">
          Behandelt durch
          <input list="dairy-persons" value={by} onChange={(e) => setBy(e.target.value)} className={input} />
        </label>
        <label className="block text-sm text-gray-600">
          Abgabestelle (Tierarzt)
          <input list="dairy-suppliers" value={supplier} onChange={(e) => setSupplier(e.target.value)} className={input} />
        </label>
      </div>
      <datalist id="dairy-persons">
        {(ctx?.persons ?? []).map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <datalist id="dairy-suppliers">
        {(ctx?.suppliers ?? []).map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <PhotoPicker photos={photos} onChange={setPhotos} disabledReason={animalIds.length + unmarked.length > 1 ? 'Fotos nur bei einem einzelnen Tier' : unmarked.length ? 'Fotos erst mit Ohrmarke' : null} />
      <label className="block text-sm text-gray-600">
        Bemerkung (optional)
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={input} />
      </label>
      {!corrects && (
        <div className="rounded-lg border border-gray-200 p-2 text-sm">
          <label className="flex min-h-11 items-center gap-2 text-gray-700">
            <input type="checkbox" checked={followup.on} onChange={(e) => setFollowup({ ...followup, on: e.target.checked })} className="h-5 w-5" />
            Folgebehandlung / Kontrolle planen
          </label>
          {followup.on && (
            <div className="mt-1 space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {QUICK_DAYS.map((d) => {
                  const iso = dueIn(date, d)
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setFollowup({ ...followup, date: iso })}
                      aria-pressed={followup.date === iso}
                      className={`min-h-11 rounded-lg border px-3 ${followup.date === iso ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-800'}`}
                    >
                      {d === 1 ? 'morgen' : `+${d} Tage`}
                    </button>
                  )
                })}
                <input type="date" value={followup.date} min={date} onChange={(e) => setFollowup({ ...followup, date: e.target.value })} aria-label="Datum der Folgebehandlung" className="min-h-11 rounded-lg border border-gray-300 px-2" />
              </div>
              <input
                value={followup.title}
                onChange={(e) => setFollowup({ ...followup, title: e.target.value })}
                placeholder={`Folgebehandlung: ${diagnosis.trim() || '…'}`}
                aria-label="Was ist zu tun?"
                className={input}
              />
              <p className="text-xs text-gray-600">Erscheint auf «Heute» unter Pendenzen. Eine Folgebehandlung in diesem Fall hakt sie ab.</p>
            </div>
          )}
        </div>
      )}
      <div className="rounded-lg border border-gray-200 p-2 text-sm">
        <label className="flex items-center gap-2 text-gray-700">
          <input type="checkbox" checked={favorite.on} onChange={(e) => setFavorite({ on: e.target.checked, title: favorite.title || diagnosis })} className="h-4 w-4" />
          Als Favorit speichern
        </label>
        {favorite.on && (
          <input value={favorite.title} onChange={(e) => setFavorite({ ...favorite, title: e.target.value })} placeholder="Name des Favoriten" className={`${input} mt-2`} />
        )}
      </div>
      {error && (
        <p role="alert" className={`text-sm ${noMedOk ? 'rounded-lg bg-amber-50 p-2 text-amber-900' : 'text-red-700'}`}>
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || animalIds.length + unmarked.length === 0}
        className="w-full rounded-lg bg-brand-700 py-3 text-base font-semibold text-white disabled:opacity-50"
      >
        {saving ? 'Speichere…' : noMedOk && !items.some((i) => i.medication.trim()) ? 'Ohne Präparat speichern' : corrects ? 'Korrektur speichern' : caseId ? 'Folgebehandlung speichern' : animalIds.length + unmarked.length > 1 ? `Behandlung für ${animalIds.length + unmarked.length} Tiere speichern` : 'Behandlung speichern'}
      </button>
    </div>
  )
}

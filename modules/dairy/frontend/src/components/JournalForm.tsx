import { useState } from 'react'
import { useDb } from '@fmis/core/DbContext'
import { upsertRow } from '../db/write'
import { inTransaction } from '../db/transaction'
import { JOURNAL_CATEGORIES, categoryLabel, journalSummary } from '../lib/journal'
import { localTodayIso } from '../lib/format'
import TreatmentForm from './TreatmentForm'
import type { UnmarkedYoung } from '../lib/treatmentData'
import DiagnosisSelect from './DiagnosisSelect'
import PhotoPicker from './PhotoPicker'
import { useLocation } from 'react-router-dom'
import { undoAction } from '@fmis/core/undo'
import { savePhotos, type PreparedPhoto } from '../lib/photos'
import { diagnosisByKey } from '../lib/diagnoses'
import type { AnimalJournalEntry, JournalCategory } from '../types'
import { errorText } from '@fmis/core/toast'
import { hasDraft, useDraft } from '@fmis/core/useDraft'
import DraftBar from '@fmis/core/DraftBar'
import {
  JOURNAL_DRAFT_VERSION,
  TREATMENT_DRAFT_VERSION,
  acceptDraftAnimals,
  draftAnimalIds,
  formDraftScope,
  journalDraftEmpty,
  parkedDraftText,
  sameAnimals,
  type JournalDraft,
} from '../lib/treatmentDraft'

const labelOf = (key: string) => diagnosisByKey(key)?.label ?? ''

/** Journaleintrag für ein oder mehrere Tiere — Beobachtung, Krankheit,
 * Brunst, Klauen, Notiz; Behandlung im Behandlungsjournal-Formular
 * (TreatmentForm). Mehrere Tiere ergeben je einen Eintrag, z.B.
 * Klauenpflege der ganzen Gruppe.
 *
 * Das Journal wird nur ergänzt: `caseId` hängt den neuen Eintrag an einen
 * bestehenden Fall (Verlaufsbeobachtung, Folgebehandlung), `corrects` erfasst
 * eine Korrektur als NEUEN Eintrag — der alte bleibt unverändert stehen.
 *
 * Entwurf (docs/entwuerfe.md) nur mit `draftKey`: Behandlung in TreatmentForm, die übrigen Arten hier. Liegt beim
 * Öffnen ein Behandlungs-Entwurf, startet die Maske bei «Behandlung» (er gewinnt vor einem Journal-Entwurf, der beim
 * Wechsel der Art kommt). */
export default function JournalForm({
  animalIds,
  unmarked = [],
  onSaved,
  caseId,
  corrects,
  defaultCategory = 'beobachtung',
  defaultText = '',
  draftKey,
  onDraftAnimals,
  animalLabel,
}: {
  animalIds: string[]
  /** Lämmer ohne Ohrmarke (schema/0028): Eintrag mit offspring_id */
  unmarked?: UnmarkedYoung[]
  onSaved: () => void
  caseId?: string
  corrects?: AnimalJournalEntry
  defaultCategory?: JournalCategory
  /** Bemerkung vorgefüllt, z.B. «Schoppen» aus der Lämmerliste */
  defaultText?: string
  /** Objekt-Teil des Entwurf-Schlüssels (korrektur-…, fall-…, tier-…, neu); ohne: kein Entwurf */
  draftKey?: string
  /** freie Tierauswahl (JournalEntry): Tiere eines wiederhergestellten Entwurfs übernehmen (Tier-Id bzw. «o:…») */
  onDraftAnimals?: (ids: string[]) => void
  /** Bezeichnung eines Tiers für die Leiste eines liegengelassenen Entwurfs */
  animalLabel?: (id: string) => string | undefined
}) {
  const db = useDb()
  const moduleKey = useLocation().pathname.split('/')[1] ?? ''
  const animals = draftAnimalIds(animalIds, unmarked)
  const freeSelection = !!onDraftAnimals
  // Art beim Öffnen: ein offener Behandlungs-Entwurf öffnet gleich «Behandlung» (sonst würde TreatmentForm nie
  // gezeigt); ist «Behandlung» vorgegeben, aber nur ein Journal-Entwurf da, öffnet die Maske bei diesem (seine Art
  // kommt beim Wiederherstellen)
  const startCategory = (): JournalCategory => {
    if (hasDraft(formDraftScope(moduleKey, 'behandlung', draftKey, animals, freeSelection), TREATMENT_DRAFT_VERSION)) return 'behandlung'
    if (defaultCategory === 'behandlung' && hasDraft(formDraftScope(moduleKey, 'journal', draftKey, animals, freeSelection), JOURNAL_DRAFT_VERSION)) return 'beobachtung'
    return defaultCategory
  }
  const [start] = useState<Omit<JournalDraft, 'animals'>>(() => ({
    category: corrects?.category ?? startCategory(),
    date: corrects?.entry_date ?? localTodayIso(),
    text: corrects ? (corrects.text !== journalSummary(corrects) ? corrects.text : '') : defaultText,
    diagnosis: corrects?.diagnosis ?? '',
    diagnosisCode: corrects?.diagnosis_code ?? null,
  }))
  const [date, setDate] = useState(start.date)
  const [category, setCategory] = useState<JournalCategory>(start.category)
  const [text, setText] = useState(start.text)
  const [diagnosis, setDiagnosis] = useState(start.diagnosis)
  const [diagnosisCode, setDiagnosisCode] = useState<string | null>(start.diagnosisCode)
  const [saving, setSaving] = useState(false)
  const [photos, setPhotos] = useState<PreparedPhoto[]>([])
  const [error, setError] = useState<string | null>(null)

  const isTreatment = category === 'behandlung'
  const hasDiagnosis = category === 'krankheit'

  // Entwurf der übrigen Arten; bei «Behandlung» führt TreatmentForm den eigenen (darum hier dann keiner)
  const draft = useDraft<JournalDraft>({
    scope: isTreatment ? null : formDraftScope(moduleKey, 'journal', draftKey, animals, freeSelection),
    version: JOURNAL_DRAFT_VERSION,
    value: { category, date, text, diagnosis, diagnosisCode, animals },
    isEmpty: (d) => journalDraftEmpty(d, defaultText, corrects ? { ...start, animals: d.animals } : null),
    accept: (d) => acceptDraftAnimals(d.animals, animals, freeSelection),
    restore: (d) => {
      // eine Korrektur behält ihre Art
      if (!corrects && d.category !== 'behandlung') setCategory(d.category)
      setDate(d.date)
      setText(d.text)
      setDiagnosis(d.diagnosis)
      setDiagnosisCode(d.diagnosisCode)
      setError(null)
      if (onDraftAnimals && !sameAnimals(d.animals, animals)) onDraftAnimals(d.animals)
    },
    reset: () => {
      // wie frisch geöffnet: vorgegebene Art (eine Korrektur behält ihre)
      if (!corrects) setCategory(defaultCategory)
      setDate(start.date)
      setText(start.text)
      setDiagnosis(start.diagnosis)
      setDiagnosisCode(start.diagnosisCode)
      setPhotos([])
      setError(null)
    },
  })

  async function save() {
    if (animalIds.length + unmarked.length === 0) return setError('Zuerst ein Tier wählen.')
    if (!hasDiagnosis && !text.trim()) return setError('Bitte eine Bemerkung erfassen.')
    if (date > localTodayIso()) return setError('Das Datum liegt in der Zukunft.')
    setSaving(true)
    setError(null)
    try {
      const fields = {
        category,
        diagnosis: hasDiagnosis ? diagnosis.trim() || null : null,
        diagnosis_code: hasDiagnosis ? diagnosisCode : null,
        medication: null,
        dose: null,
        withdrawal_milk_days: null,
        withdrawal_meat_days: null,
        administered_by: null,
      }
      const written: { id: string; animalId: string; caseId: string | null }[] = []
      await undoAction(photos.length ? `${categoryLabel(category)} mit ${photos.length} Foto${photos.length > 1 ? 's' : ''}` : undefined, async () => {
        await inTransaction(db, async (tx) => {
          const targets = [
            ...animalIds.map((animalId) => ({ animalId: animalId as string | null, offspringId: null as string | null, name: null as string | null })),
            ...unmarked.map((u) => ({ animalId: null, offspringId: u.offspringId, name: u.label })),
          ]
          for (const { animalId, offspringId, name } of targets) {
            const id = crypto.randomUUID()
            const caseIdOf = corrects?.case_id ?? caseId ?? (category === 'krankheit' ? crypto.randomUUID() : null)
            if (animalId) written.push({ id, animalId, caseId: caseIdOf })
            await upsertRow(tx, 'animal_journal', {
              id,
              animal_id: animalId,
              offspring_id: offspringId,
              ...(name ? { animal_name: name } : {}),
              entry_date: date,
              source: 'manual',
              text: text.trim() || journalSummary(fields),
              ref_id: null,
              ...fields,
              // Krankheit eröffnet einen Fall, an den sich Verlauf und Folgebehandlungen hängen lassen
              case_id: caseIdOf,
              corrects_id: corrects?.id ?? null,
            })
          }
        })
        if (photos.length && written.length === 1) await savePhotos(db, moduleKey, photos, { animalId: written[0].animalId, journalId: written[0].id, caseId: written[0].caseId })
      })
      draft.clear()
      setText(defaultText)
      setDiagnosis('')
      setDiagnosisCode(null)
      setPhotos([])
      onSaved()
    } catch (err) {
      setError(errorText(err, 'Speichern fehlgeschlagen'))
    } finally {
      setSaving(false)
    }
  }

  const input = 'w-full rounded-lg border border-gray-300 px-3 py-3 text-base'

  return (
    <div className="space-y-3">
      {corrects && (
        <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
          Korrektur zum Eintrag vom {corrects.entry_date}: Der ursprüngliche Eintrag bleibt unverändert stehen und wird als korrigiert markiert.
        </p>
      )}
      <div className={`flex flex-wrap gap-1.5 ${corrects ? 'hidden' : ''}`}>
        {JOURNAL_CATEGORIES.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setCategory(c.key)}
            className={`link-btn rounded-full px-3 py-1.5 text-sm ${category === c.key ? 'bg-brand-700 text-white' : 'bg-gray-100 text-gray-700'}`}
          >
            {c.icon} {c.label}
          </button>
        ))}
      </div>
      {isTreatment ? (
        <TreatmentForm
          animalIds={animalIds}
          unmarked={unmarked}
          onSaved={onSaved}
          caseId={caseId}
          corrects={corrects}
          draftKey={draftKey}
          onDraftAnimals={onDraftAnimals}
          animalLabel={animalLabel}
        />
      ) : (
        <>
          <DraftBar draft={draft} parkedText={(d) => parkedDraftText('Entwurf', d.animals, animalLabel)} />
          <label className="block text-sm text-gray-600">
            Datum
            <input type="date" value={date} max={localTodayIso()} onChange={(e) => setDate(e.target.value)} className={input} />
          </label>
          {hasDiagnosis && (
            <DiagnosisSelect
              value={diagnosisCode}
              className={input}
              onChange={(key, label) => {
                // Befund vorfüllen, solange dort nichts Eigenes steht
                if (!diagnosis.trim() || diagnosis === (diagnosisCode ? labelOf(diagnosisCode) : '')) setDiagnosis(label ?? '')
                setDiagnosisCode(key)
              }}
            />
          )}
          {hasDiagnosis && (
            <label className="block text-sm text-gray-600">
              Befund / Einzelheiten
              <input value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} placeholder="z.B. Mastitis hinten links" className={input} />
            </label>
          )}
          <PhotoPicker photos={photos} onChange={setPhotos} disabledReason={animalIds.length + unmarked.length > 1 ? 'Fotos nur bei einem einzelnen Tier' : unmarked.length ? 'Fotos erst mit Ohrmarke' : null} />
          <label className="block text-sm text-gray-600">
            {hasDiagnosis ? 'Bemerkung (optional)' : 'Bemerkung'}
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} className={input} />
          </label>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || animalIds.length + unmarked.length === 0}
            className="w-full rounded-lg bg-brand-700 py-3 text-base font-semibold text-white disabled:opacity-50"
          >
            {saving ? 'Speichere…' : corrects ? 'Korrektur speichern' : animalIds.length + unmarked.length > 1 ? `Für ${animalIds.length + unmarked.length} Tiere speichern` : 'Speichern'}
          </button>
        </>
      )}
    </div>
  )
}

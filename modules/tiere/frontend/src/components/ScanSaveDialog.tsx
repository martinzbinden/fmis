import { useMemo, useState } from 'react'
import type { AnimalRef } from '@fmis/core/animals'
import { errorText, notifyError, notifySuccess } from '@fmis/core/toast'
import { undoAction } from '@fmis/core/undo'
import { fmtDate, todayIso } from '../lib/format'
import { majoritySpecies, planSave, sameNameGroup, targetGroups, type ScanResolved } from '../lib/groupScan'
import { constituteGroup, type HerdData } from '../lib/herds'
import { andYoung, withYoung, youngText } from '../lib/companions'
import WeanOffer, { useWeanOffer } from './WeanOffer'
import { useCompanions } from '../lib/useCompanions'
import type { HerdGroup } from '../types'
import Modal from './Modal'

const field = 'min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-base'

/** Gescannte Gruppe speichern: als neue Gruppe anlegen, zu einer bestehenden hinzufügen (niemand verlässt sie) oder
 * eine bestehende ersetzen (genau diese Tiere, alle anderen verlassen sie). Zeigt vorher, was sich ändert; ein Schritt, «Rückgängig» nimmt alles zurück. */
export default function ScanSaveDialog({
  data,
  resolved,
  source,
  defaultName,
  onSaved,
  onClose,
}: {
  data: HerdData
  resolved: ScanResolved
  /** z.B. «Gruppe vom Lesegerät (Weide Nord)» — für den Rückgängig-Text */
  source: string
  defaultName?: string
  onSaved: (group: HerdGroup) => void
  onClose: () => void
}) {
  const animals: AnimalRef[] = useMemo(() => resolved.matched.map((m) => m.animal), [resolved])
  const species = majoritySpecies(animals)
  const candidates = useMemo(() => targetGroups(data.groups, species), [data, species])
  const [mode, setMode] = useState<'new' | 'add' | 'replace'>('new')
  const [name, setName] = useState(defaultName ?? '')
  const [milking, setMilking] = useState(false)
  const [targetId, setTargetId] = useState(candidates[0]?.id ?? '')
  const [date, setDate] = useState(todayIso())
  const [busy, setBusy] = useState(false)

  const target = mode === 'new' ? null : (candidates.find((g) => g.id === targetId) ?? null)
  // saugende Lämmer/Kälber gescannter Mütter: kommen mit bzw. fallen beim Ersetzen nicht hinaus (lib/companions.ts)
  const companions = useCompanions(animals, date)
  const plan = useMemo(() => planSave(data, target, animals, date, mode === 'replace', companions), [data, mode, target, animals, date, companions])
  const weanMoves = useMemo(() => (target ? animals.map((animal) => ({ animal, toGroup: target })) : []), [target, animals])
  const wean = useWeanOffer(data.members, weanMoves, date)
  const sameName = mode === 'new' ? sameNameGroup(data.groups, name) : undefined
  const canMerge = !!sameName && candidates.some((g) => g.id === sameName.id)
  const canSave = animals.length > 0 && !busy && (mode === 'new' ? !!name.trim() : !!target)

  async function save() {
    if (!canSave) return
    setBusy(true)
    try {
      const group: HerdGroup =
        target
          ? { ...target, active: true }
          : { id: crypto.randomUUID(), name: name.trim(), species, milking, active: true, sort_order: (data.groups.length + 1) * 10, notes: null, updated_at: '', deleted_at: null }
      // constituteGroup legt die Gruppe mit an bzw. aktiviert sie: alles ein Schritt
      const { added, left, companions: young } = await undoAction(
        (r: { companions: AnimalRef[] }) => `${source} → «${group.name}»${withYoung(r.companions)}`,
        async () => {
          const r = await constituteGroup(data, { group, animals, date, replace: mode === 'replace' })
          await wean.save()
          return r
        },
      )
      notifySuccess(`«${group.name}»: ${added} Tiere${andYoung(young)} dazu${left ? `, ${left} jetzt ohne Gruppe` : ''}`)
      onSaved(group)
    } catch (e) {
      notifyError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <Modal title="Gruppe speichern" onClose={() => !busy && onClose()} onSubmit={() => void save()}>
      <div className="space-y-3 text-sm">
        <p className="rounded-lg bg-gray-50 p-2">
          <b>{animals.length}</b> {animals.length === 1 ? 'Tier' : 'Tiere'} erkannt
          {resolved.unknown.length > 0 && (
            <span className="text-amber-800">
              , <b>{resolved.unknown.length}</b> unbekannte Ohrmarke{resolved.unknown.length === 1 ? '' : 'n'} (werden übersprungen)
            </span>
          )}
          .
        </p>

        <div className="space-y-2">
          <label className="flex items-start gap-2">
            <input type="radio" name="mode" checked={mode === 'new'} onChange={() => setMode('new')} className="mt-1 h-5 w-5" />
            <span className="flex-1">
              <b>Neue Gruppe anlegen</b>
              {mode === 'new' && (
                <span className="mt-1 block space-y-2">
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name der Gruppe" aria-label="Name der neuen Gruppe" className={field} />
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={milking} onChange={(e) => setMilking(e.target.checked)} className="h-5 w-5" />
                    gemolkene Gruppe
                  </label>
                  {sameName && <span className="block text-amber-800">Eine Gruppe mit diesem Namen gibt es schon{canMerge ? ' — lieber «hinzufügen» oder «ersetzen» wählen' : ''}.</span>}
                </span>
              )}
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="mode"
              checked={mode === 'add'}
              onChange={() => {
                // gleichnamige Gruppe gleich vorschlagen
                if (sameName && canMerge) setTargetId(sameName.id)
                setMode('add')
              }}
              disabled={candidates.length === 0}
              className="mt-1 h-5 w-5"
            />
            <span className="min-w-0 flex-1">
              <b>Zu bestehender Gruppe hinzufügen (zusammenführen)</b>
              <span className="block text-gray-600">Diese Tiere kommen dazu, niemand verlässt die Gruppe.</span>
              {mode === 'add' && <TargetSelect label="Gruppe, zu der die Tiere kommen" groups={candidates} value={targetId} onChange={setTargetId} />}
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="mode"
              checked={mode === 'replace'}
              onChange={() => {
                if (sameName && canMerge) setTargetId(sameName.id)
                setMode('replace')
              }}
              disabled={candidates.length === 0}
              className="mt-1 h-5 w-5"
            />
            <span className="flex-1">
              <b>Bestehende Gruppe ersetzen</b>
              <span className="block text-gray-600">Genau diese Tiere stehen danach in der Gruppe, alle anderen verlassen sie.</span>
              {mode === 'replace' && <TargetSelect label="Zu ersetzende Gruppe" groups={candidates} value={targetId} onChange={setTargetId} />}
              {candidates.length === 0 && <span className="block text-gray-500">Keine aktive Gruppe dieser Tierart.</span>}
            </span>
          </label>
        </div>

        <label className="flex items-center gap-2">
          <span className="font-medium text-gray-700">Gültig ab</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="min-h-11 rounded-lg border border-gray-300 px-2" />
        </label>

        <ul className="list-disc space-y-0.5 pl-5 text-gray-800">
          <li>{plan.add.length} {plan.add.length === 1 ? 'kommt' : 'kommen'} neu {mode === 'add' ? 'dazu' : 'in die Gruppe'}</li>
          {plan.stay.length > 0 && <li>{plan.stay.length} {plan.stay.length === 1 ? 'steht' : 'stehen'} schon darin</li>}
          {plan.moving.length > 0 && (
            <li className="text-amber-800">
              {mode === 'add' && 'davon '}
              {plan.moving.length} {plan.moving.length === 1 ? 'wechselt' : 'wechseln'} aus einer anderen Gruppe ({[...new Set(plan.moving.map((m) => m.from.name))].join(', ')})
            </li>
          )}
          {plan.companions.length > 0 && <li>+ {youngText(plan.companions)} mit der Mutter (saugend, nicht gescannt)</li>}
          {plan.kept.length > 0 && (
            <li>
              {youngText(plan.kept)} {plan.kept.length === 1 ? 'bleibt' : 'bleiben'} bei der Mutter in der Gruppe (saugend, nicht gescannt)
            </li>
          )}
          {mode === 'add' && target && <li>niemand verlässt «{target.name}»</li>}
          {plan.leaving.length > 0 && <li className="text-amber-800">{plan.leaving.length} verlassen die Gruppe und stehen danach «ohne Gruppe»</li>}
        </ul>
        <WeanOffer offer={wean} />

        <div className="flex gap-2">
          <button type="button" disabled={!canSave} onClick={() => void save()} className="min-h-12 flex-1 rounded-lg bg-brand-700 px-4 font-semibold text-white disabled:opacity-50">
            {busy ? 'speichert …' : `Ab ${fmtDate(date)} speichern`}
          </button>
          <button type="button" onClick={onClose} disabled={busy} className="min-h-12 rounded-lg border border-gray-300 px-4">
            Zurück
          </button>
        </div>
      </div>
    </Modal>
  )
}

function TargetSelect({ label, groups, value, onChange }: { label: string; groups: HerdGroup[]; value: string; onChange: (id: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={`${field} mt-1`}>
      {groups.map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
        </option>
      ))}
    </select>
  )
}

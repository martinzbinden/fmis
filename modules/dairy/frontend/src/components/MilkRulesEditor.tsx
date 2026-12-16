import { useEffect, useState, type ReactNode } from 'react'
import NumberInput from '@fmis/core/NumberInput'
import SettingsEditor, { ReadValue } from '@fmis/core/SettingsEditor'
import { errorText, notifyError } from '@fmis/core/toast'
import { saveGroupMilkRules } from '@fmis/tiere/lib/herds'
import { DEFAULT_MILK_RULES, groupMilkRules, normalizeMilkRules, type MilkRules } from '@fmis/tiere/lib/milkRules'
import type { HerdGroup } from '@fmis/tiere/types'

type NumKey = 'fromDay' | 'fromDayNursing' | 'lightTo' | 'standardDays'

const FIELDS: { key: NumKey; label: string }[] = [
  { key: 'fromDay', label: 'Ohne saugendes Lamm (abgesetzt, am Eimer, verendet): wägen ab Tag' },
  { key: 'fromDayNursing', label: 'Mit saugendem Lamm: wägen ab Tag (= Ampel grün ab)' },
  { key: 'lightTo', label: 'Ampel grün bis Tag' },
  { key: 'standardDays', label: 'Nicht mehr wägen, wenn so viele Laktationstage geprüft sind (0 = immer wägen)' },
]

/** Wägeregeln einer Tiergruppe (Modul tiere, lib/milkRules.ts): gelten auf allen Geräten, für die Liste des Milchwägers
 * und die Ampel der Milchwägung. Erst Stift, dann ✕/✓; ohne `canEdit` nur lesen. `children` bekommt die Regeln, beim
 * Bearbeiten den Entwurf (z.B. für eine Vorschau). Gemeinsam für den Export-Dialog im Dashboard (MilkRecorderBox) und
 * die Einstellungen der Milchwägung. */
export default function MilkRulesEditor({
  group,
  canEdit,
  onSaved,
  children,
}: {
  group: HerdGroup
  canEdit: boolean
  /** nach dem Speichern: Gruppen neu lesen */
  onSaved?: () => void
  children?: (rules: MilkRules, editing: boolean) => ReactNode
}) {
  const stored = groupMilkRules(group)
  // gespeichert, aber die Gruppe noch nicht neu gelesen: so lange den neuen Stand zeigen
  const [pending, setPending] = useState<MilkRules | null>(null)
  useEffect(() => setPending(null), [group.milk_rules, group.id])
  return (
    <SettingsEditor
      value={pending ?? stored}
      readOnly={!canEdit}
      onSave={(r) => {
        const next = normalizeMilkRules(r)
        setPending(next)
        saveGroupMilkRules(group, next)
          .then(() => onSaved?.())
          .catch((e) => {
            setPending(null)
            notifyError(errorText(e))
          })
      }}
      onReset={() => ({ ...DEFAULT_MILK_RULES })}
      invalid={(r) => (r.lightTo < r.fromDayNursing ? `«Ampel grün bis» darf nicht vor Tag ${r.fromDayNursing} liegen.` : null)}
      label={`Wägeregeln «${group.name}»`}
      title={
        <>
          <span className="font-semibold text-gray-900">Regeln der Gruppe «{group.name}»</span> (gelten auf allen Geräten, auch für die Ampel)
          {!canEdit && <span className="block text-xs">Nur lesen: Ändern braucht das Recht, Tiergruppen zu bearbeiten.</span>}
        </>
      }
    >
      {({ value, set, editing }) => (
        <div className="mt-2 space-y-2">
          {FIELDS.map((f) => (
            <label key={f.key} className="flex min-h-11 items-center justify-between gap-2 text-sm text-gray-700">
              <span className="min-w-0">{f.label}</span>
              {editing ? (
                <NumberInput
                  step={1}
                  min={0}
                  value={value[f.key]}
                  onChange={(e) => set({ ...value, [f.key]: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                  className="min-h-11 w-20 shrink-0 rounded-lg border-2 border-gray-300 px-2 text-right text-base"
                />
              ) : (
                <ReadValue>{value[f.key]}</ReadValue>
              )}
            </label>
          ))}
          <label className="flex min-h-11 items-center gap-2 text-sm text-gray-700">
            {editing ? (
              <input type="checkbox" checked={value.removeLambs} onChange={(e) => set({ ...value, removeLambs: e.target.checked })} className="h-6 w-6 shrink-0" />
            ) : (
              <span aria-hidden className="w-6 shrink-0 text-center">{value.removeLambs ? '✓' : '–'}</span>
            )}
            <span>
              Saugende Lämmer vor der Wägung entfernen und mit Ohrmarke aufführen
              {!editing && <span className="sr-only">: {value.removeLambs ? 'ja' : 'nein'}</span>}
            </span>
          </label>
          {children?.(value, editing)}
        </div>
      )}
    </SettingsEditor>
  )
}

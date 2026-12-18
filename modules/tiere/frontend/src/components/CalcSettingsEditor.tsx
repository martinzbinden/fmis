import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useHasPermission } from '@fmis/core/AuthContext'
import SettingsEditor from '@fmis/core/SettingsEditor'
import { errorText, notifyError } from '@fmis/core/toast'
import { calcResolver, diffCalc, SPECIES_GROUPS_LABEL, type CalcAccept, type CalcFieldsOf } from '../lib/calcSettings'
import { saveGroupCalc, saveSpeciesCalc } from '../lib/herds'
import type { HerdCalc } from '../hooks/useHerdCalc'
import type { HerdSpecies } from '../types'

/**
 * Hülle für einen Satz Rechenwerte (lib/calcSettings.ts), gemeinsam für alle solchen Einstellungen: Auswahl «Gilt für»
 * (Grundwert der Tierart oder eine aktive Gruppe), Anzeige der geltenden Werte, Ändern erst nach dem Stift, mit ✕/✓.
 * Gespeichert wird nur, was vom darunterliegenden Wert abweicht (Gruppe: vom Grundwert; Grundwert: von den Vorgaben).
 * Ohne Recht, Tiergruppen zu bearbeiten (auch auf einem nur lesenden Gerät), oder ohne lesbare Gruppen: nur lesen.
 * `baseOnly`: nur der Grundwert (keine Auswahl «Gilt für»). `children` zeichnet die Felder; `marked(key)` = Feld weicht ab (bei einer Gruppe: eigener Wert der Gruppe).
 */
export default function CalcSettingsEditor<T extends CalcFieldsOf<T>>({
  kind,
  species,
  defaults,
  calc,
  accept,
  normalize,
  invalid,
  baseOnly = false,
  label,
  title,
  className = '',
  children,
}: {
  kind: string
  species: HerdSpecies
  defaults: T
  calc: HerdCalc
  accept?: CalcAccept<T>
  /** Entwurf bereinigen; unbrauchbare Felder aus `fallback` (dem darunterliegenden Wert) */
  normalize?: (draft: T, fallback: T) => T
  /** Hinweis zu einem unbrauchbaren Entwurf; ✓ ist dann gesperrt */
  invalid?: (draft: T) => string | null
  /** nur der Grundwert der Tierart (z.B. Zuchtziel): keine Auswahl «Gilt für», Abweichungen der Gruppen gelten nicht */
  baseOnly?: boolean
  label: string
  title?: ReactNode
  className?: string
  children: (s: { value: T; set: (next: T) => void; editing: boolean; marked: (key: keyof T & string) => boolean }) => ReactNode
}) {
  const canWrite = useHasPermission('tiere:herden:write')
  const loaded = calc.status === 'ok'
  const resolver = useMemo(() => calcResolver(kind, defaults, species, calc.status === 'ok' ? calc.source : null, accept), [kind, defaults, species, calc.status, calc.source, accept])
  const groups = useMemo(
    () => calc.groups.filter((g) => g.active && g.species === species).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de')),
    [calc.groups, species],
  )
  // '' = Grundwert der Tierart
  const [chosen, setChosen] = useState('')
  const target = baseOnly ? null : (groups.find((g) => g.id === chosen) ?? null)
  const below = target ? resolver.base : defaults
  const stored = target ? resolver.forGroup(target.id) : resolver.base
  // gespeichert, aber noch nicht neu gelesen: so lange den neuen Stand zeigen
  const [pending, setPending] = useState<{ target: string; value: T } | null>(null)
  useEffect(() => setPending(null), [calc.source])
  const value = pending && pending.target === (target?.id ?? '') ? pending.value : stored
  const own = target ? resolver.ownFields(target.id) : null
  const readOnly = !canWrite || !loaded

  function save(draft: T) {
    const next = normalize ? normalize(draft, below) : draft
    const partial = diffCalc(next, below)
    const entry = Object.keys(partial).length > 0 ? (partial as Record<string, unknown>) : null
    setPending({ target: target?.id ?? '', value: next })
    const done = target ? saveGroupCalc(target, kind, entry) : saveSpeciesCalc(species, kind, entry)
    done
      .then(() => calc.reload())
      .catch((e) => {
        setPending(null)
        notifyError(errorText(e))
      })
  }

  const select = 'min-h-11 w-full rounded-lg border-2 border-gray-300 bg-white px-2 text-base sm:w-auto'
  return (
    <div className={className}>
      {baseOnly ? (
        <p className="text-sm text-gray-700">
          <span className="font-medium">Gilt für</span> {SPECIES_GROUPS_LABEL[species]} (nur Grundwert)
        </p>
      ) : (
      <label className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-700">
        <span className="font-medium">Gilt für</span>
        <select value={target?.id ?? ''} onChange={(e) => setChosen(e.target.value)} disabled={!loaded} className={select} aria-label={`${label}: gilt für`}>
          <option value="">{SPECIES_GROUPS_LABEL[species]} (Grundwert)</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
              {Object.keys(resolver.ownFields(g.id)).length > 0 ? ' · eigene Werte' : ''}
            </option>
          ))}
        </select>
      </label>
      )}
      <SettingsEditor
        key={target?.id ?? ''}
        value={value}
        readOnly={readOnly}
        onSave={save}
        invalid={invalid}
        onReset={() => ({ ...below })}
        resetLabel={target ? 'Abweichung entfernen (Grundwert übernehmen)' : 'Vorgaben wiederherstellen'}
        label={target ? `${label} «${target.name}»` : label}
        className="mt-2"
        title={
          <>
            {title}
            <span className="block text-xs">
              Gilt auf allen Geräten.{' '}
              {target
                ? 'Fett mit Punkt: eigener Wert dieser Gruppe; die übrigen Felder kommen vom Grundwert.'
                : baseOnly
                  ? 'Gilt für alle Tiere dieser Art, nicht je Gruppe. Fett mit Punkt: abweichend von den Vorgaben.'
                  : 'Gilt für alle Gruppen ohne eigenen Wert und für Tiere ohne Gruppe. Fett mit Punkt: abweichend von den Vorgaben.'}
            </span>
            {calc.status === 'none' && <span className="block text-xs">Tiergruppen nicht lesbar: es gelten die Vorgaben.</span>}
            {loaded && !canWrite && <span className="block text-xs">Nur lesen: Ändern braucht das Recht, Tiergruppen zu bearbeiten.</span>}
          </>
        }
      >
        {({ value: v, set, editing }) =>
          children({
            value: v,
            set,
            editing,
            marked: (key) => (!editing && own ? key in own : v[key] !== below[key]),
          })
        }
      </SettingsEditor>
    </div>
  )
}

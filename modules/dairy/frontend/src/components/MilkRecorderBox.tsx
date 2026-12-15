import { useState } from 'react'
import NumberInput from '@fmis/core/NumberInput'
import SettingsEditor, { ReadValue } from '@fmis/core/SettingsEditor'
import { DEFAULT_RECORDER_RULES, loadRecorderRules, recorderList, saveRecorderRules, type RecorderCard, type RecorderRules } from '../lib/milkRecorderList'

export interface SucklingLamb {
  /** Ohrmarke in Kurzform */
  tag: string
  /** Gruppe des Lamms, wenn es nicht in der Gruppe der Mutter steht (Absetzen vermutlich nicht erfasst) */
  otherGroup: string | null
}

const FIELDS: { key: 'fromDay' | 'fromDayNursing' | 'standardDays'; label: string }[] = [
  { key: 'fromDay', label: 'Ohne saugendes Lamm (abgesetzt, am Eimer, verendet): wägen ab Tag' },
  { key: 'fromDayNursing', label: 'Mit saugendem Lamm: wägen ab Tag' },
  { key: 'standardDays', label: 'Nicht mehr wägen, wenn so viele Laktationstage geprüft sind (0 = immer wägen)' },
]

/** Liste für den Milchwäger im Export-Dialog der Spalte: Datum der Wägung, Regeln (Stift, dann ✕/✓, je Gerät gemerkt),
 * Vorschau und die Lämmer, die vorher wegmüssen. Die Vorschau folgt schon dem Entwurf, das PDF erst den gespeicherten Regeln. */
export default function MilkRecorderBox({
  moduleKey,
  cards,
  today,
  lambsOf,
  damText,
  onDownload,
}: {
  moduleKey: string
  cards: RecorderCard[]
  today: string
  lambsOf: (damId: string) => SucklingLamb[]
  damText: (c: RecorderCard) => string
  onDownload: (date: string, rules: RecorderRules) => Promise<void>
}) {
  const [rules, setRules] = useState(() => loadRecorderRules(moduleKey))
  const [date, setDate] = useState(today)
  const [busy, setBusy] = useState(false)
  const day = date || today
  return (
    <section className="mt-3 space-y-3 rounded-lg border-2 border-gray-300 p-3" aria-label="Liste für den Milchwäger">
      <h3 className="font-semibold text-gray-900">Liste für den Milchwäger</h3>
      <label className="flex items-center justify-between gap-2 text-sm text-gray-700">
        Wägung am
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="min-h-11 rounded-lg border-2 border-gray-300 px-2 text-base" />
      </label>
      <SettingsEditor
        value={rules}
        onSave={(r) => {
          setRules(r)
          saveRecorderRules(moduleKey, r)
        }}
        onReset={() => ({ ...DEFAULT_RECORDER_RULES })}
        label="Regeln"
        title="Regeln (auf diesem Gerät gemerkt)"
      >
        {({ value, set, editing }) => {
          const l = recorderList(cards, day, value)
          return (
            <div className="mt-2 space-y-2">
              {FIELDS.map((f) => (
                <label key={f.key} className="flex items-center justify-between gap-2 text-sm text-gray-700">
                  {f.label}
                  {editing ? (
                    <NumberInput step={1} value={value[f.key]} onChange={(e) => set({ ...value, [f.key]: Math.max(0, Math.round(Number(e.target.value) || 0)) })} className="min-h-11 w-20 shrink-0 rounded-lg border-2 border-gray-300 px-2 text-right text-base" />
                  ) : (
                    <ReadValue>{value[f.key]}</ReadValue>
                  )}
                </label>
              ))}
              <label className="flex min-h-11 items-center gap-2 text-sm text-gray-700">
                {editing ? <input type="checkbox" checked={value.removeLambs} onChange={(e) => set({ ...value, removeLambs: e.target.checked })} className="h-5 w-5 shrink-0" /> : <span aria-hidden>{value.removeLambs ? '✓' : '–'}</span>}
                <span>
                  Saugende Lämmer vor der Wägung entfernen und mit Ohrmarke aufführen
                  {!editing && <span className="sr-only">: {value.removeLambs ? 'ja' : 'nein'}</span>}
                </span>
              </label>
              <p className="text-sm text-gray-900">
                <b>{l.yes}</b> wägen, <b>{l.no}</b> nicht
              </p>
              {l.remove.length > 0 && (
                <div className="rounded-lg bg-amber-50 p-2 text-sm text-amber-950">
                  <p className="font-semibold">Vorher entfernen</p>
                  <ul className="mt-1 space-y-1">
                    {l.remove.map((c) => {
                      const lambs = lambsOf(c.id)
                      return (
                        <li key={c.id}>
                          <b>{lambs.length ? lambs.map((x) => `${x.tag}${x.otherGroup ? ` (steht in «${x.otherGroup}», Absetzen nicht erfasst?)` : ''}`).join(', ') : `${c.nursing} ohne Ohrmarke`}</b> bei {damText(c)}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )}
              <button
                type="button"
                disabled={editing || busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    await onDownload(day, value)
                  } finally {
                    setBusy(false)
                  }
                }}
                className="min-h-12 w-full rounded-lg bg-brand-700 px-3 font-semibold text-white disabled:opacity-50"
              >
                {busy ? 'erstellt …' : '⬇ PDF für den Milchwäger'}
              </button>
              {editing && <p className="text-xs text-gray-600">Zuerst die Regeln mit ✓ speichern oder mit ✕ verwerfen.</p>}
            </div>
          )
        }}
      </SettingsEditor>
    </section>
  )
}

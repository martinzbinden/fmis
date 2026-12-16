import { useState, type ReactNode } from 'react'
import type { MilkRules } from '@fmis/tiere/lib/milkRules'
import type { HerdGroup } from '@fmis/tiere/types'
import { recorderList, type RecorderCard } from '../lib/milkRecorderList'
import MilkRulesEditor from './MilkRulesEditor'

export interface SucklingLamb {
  /** Ohrmarke in Kurzform */
  tag: string
  /** Gruppe des Lamms, wenn es nicht in der Gruppe der Mutter steht (Absetzen vermutlich nicht erfasst) */
  otherGroup: string | null
}

/** Liste für den Milchwäger im Export-Dialog der Spalte: Datum der Wägung, Regeln, Vorschau und die Lämmer, die vorher
 * wegmüssen. Die Regeln gelten je Tiergruppe (Modul tiere, lib/milkRules.ts): In der Spalte einer Gruppe stehen deren
 * Regeln zum Bearbeiten (MilkRulesEditor, die Vorschau folgt schon dem Entwurf, das PDF erst den gespeicherten Regeln).
 * Merklisten und «Ohne Gruppe» zeigen nur einen Hinweis; dort gilt je Tier `rulesOf` (Regeln seiner Gruppe bzw. die
 * Vorgaben). */
export default function MilkRecorderBox({
  group,
  canEdit,
  onSaved,
  rulesOf,
  rulesHint,
  cards,
  today,
  lambsOf,
  damText,
  onDownload,
}: {
  /** Spalte einer Tiergruppe: deren Regeln, bearbeitbar mit `canEdit`; null = Merkliste oder «Ohne Gruppe» */
  group: HerdGroup | null
  canEdit: boolean
  onSaved: () => void
  /** Regeln je Tier (nach seiner Gruppe) */
  rulesOf: (c: RecorderCard) => MilkRules
  /** Hinweis, welche Regeln gelten, wenn nicht die einer Gruppe bearbeitet werden */
  rulesHint: ReactNode
  cards: RecorderCard[]
  today: string
  lambsOf: (damId: string) => SucklingLamb[]
  damText: (c: RecorderCard) => string
  onDownload: (date: string, rulesOf: (c: RecorderCard) => MilkRules) => Promise<void>
}) {
  const [date, setDate] = useState(today)
  const [busy, setBusy] = useState(false)
  const day = date || today

  function body(of: (c: RecorderCard) => MilkRules, editing: boolean) {
    const l = recorderList(cards, day, of)
    return (
      <>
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
              await onDownload(day, of)
            } finally {
              setBusy(false)
            }
          }}
          className="min-h-12 w-full rounded-lg bg-brand-700 px-3 font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'erstellt …' : '⬇ PDF für den Milchwäger'}
        </button>
        {editing && <p className="text-xs text-gray-600">Zuerst die Regeln mit ✓ speichern oder mit ✕ verwerfen.</p>}
      </>
    )
  }

  return (
    <section className="mt-3 space-y-3 rounded-lg border-2 border-gray-300 p-3" aria-label="Liste für den Milchwäger">
      <h3 className="font-semibold text-gray-900">Liste für den Milchwäger</h3>
      <label className="flex items-center justify-between gap-2 text-sm text-gray-700">
        Wägung am
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="min-h-11 rounded-lg border-2 border-gray-300 px-2 text-base" />
      </label>
      {group ? (
        <MilkRulesEditor group={group} canEdit={canEdit} onSaved={onSaved}>
          {(rules, editing) => body(() => rules, editing)}
        </MilkRulesEditor>
      ) : (
        <div className="space-y-2">
          <p className="rounded-lg bg-gray-50 p-2 text-sm text-gray-700">{rulesHint}</p>
          {body(rulesOf, false)}
        </div>
      )}
    </section>
  )
}

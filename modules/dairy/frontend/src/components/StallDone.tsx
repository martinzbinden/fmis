import { useMemo, useState } from 'react'
import AnimalTag from '@fmis/core/AnimalTag'
import { useQuery } from '../hooks/useQuery'
import { addDays, fmtDate } from '../lib/format'
import { RESULT_LABEL } from '../lib/pregnancy'
import { speciesOf, speciesTerms } from '../lib/species'
import { DONE_DAYS, DONE_DAYS_MORE, doneDays, donePreview, groupSummary, lastRound, loadStallDone, type DoneAnimal, type DoneDay, type DoneItem, type DoneKind, type DoneView } from '../lib/stallDone'
import type { PregnancyResult } from '../types'

const KIND: Record<DoneKind, { icon: string; title: (sheep: boolean, calving: string) => string }> = {
  untersuchen: { icon: '🤰', title: () => 'Trächtigkeit untersucht' },
  geburt: { icon: '📅', title: (_, calving) => calving },
  besamen: { icon: '🎯', title: (sheep) => (sheep ? 'Belegung' : 'Besamung') },
  trockenstellen: { icon: '🛑', title: () => 'Trockengestellt' },
  eimer: { icon: '🪣', title: () => 'Eimer oder Mutter entschieden' },
  milchzusatz: { icon: '🥛', title: () => 'Milchzusatz beendet' },
  absetzen: { icon: '✂️', title: () => 'Abgesetzt' },
  abtraenken: { icon: '🍼', title: () => 'Abgetränkt' },
  behandlung: { icon: '💉', title: () => 'Behandlung' },
  klauen: { icon: '🐾', title: () => 'Klauen' },
  pendenz: { icon: '📌', title: () => 'Pendenzen' },
}

const RESULT: Record<PregnancyResult, { icon: string; cls: string }> = {
  ja: { icon: '✓', cls: 'bg-green-100 text-green-900' },
  nein: { icon: '✗', cls: 'bg-red-100 text-red-900' },
  unsicher: { icon: '?', cls: 'bg-amber-100 text-amber-900' },
}

/** «Heute», «Gestern», sonst «Mi, 18.11.2026» */
function dayTitle(day: string, today: string): string {
  if (day === today) return 'Heute'
  if (day === addDays(today, -1)) return 'Gestern'
  return `${new Date(`${day}T12:00:00`).toLocaleDateString('de-CH', { weekday: 'short' })}, ${fmtDate(day)}`
}

interface ListProps {
  sheep: boolean
  calving: string
  tier: string | null
  onFocus: (id: string | null) => void
}

/** Kalender, Schalter «Erledigte» (lib/stallDone.ts): unter dem Offenen, was kürzlich erledigt wurde, mit Ergebnis.
 * Grau statt durchsichtig, damit es im Stall lesbar bleibt. `include`: Tiere des gewählten Stalls. */
export default function StallDone({ view, moduleKey, today, include, tier, onFocus }: { view: DoneView; moduleKey: string; today: string; include: (a: DoneAnimal) => boolean; tier: string | null; onFocus: (id: string | null) => void }) {
  const species = speciesOf(moduleKey)
  const [more, setMore] = useState(false)
  const from = addDays(today, -(more ? DONE_DAYS_MORE : DONE_DAYS))
  const { data, error } = useQuery((pg) => loadStallDone(pg, species, from, today), [species, from, today])
  const items = useMemo(() => data?.items.filter((i) => include(i.who)), [data, include])
  // nach «Ältere zeigen» bleibt der bisherige Zeitraum stehen, bis der längere geladen ist
  const days = useMemo(() => (data && items ? doneDays(items, view, data.from, today) : []), [data, items, view, today])
  const last = useMemo(() => (data && items && view === 'traechtigkeit' ? lastRound(items, data.from) : null), [data, items, view])
  const list: ListProps = { sheep: species === 'sheep', calving: speciesTerms(moduleKey).calving, tier, onFocus }
  const span = more ? DONE_DAYS_MORE : DONE_DAYS
  // die heutigen Behandlungen stehen beim Tierarzt schon oben
  const elsewhere = view === 'tierarzt' && !!items?.some((i) => i.kind === 'behandlung' && i.day === today)

  return (
    <div className="space-y-3 border-t-2 border-gray-300 pt-3">
      <h2 className="text-base font-bold text-gray-700">
        <span aria-hidden>✓ </span>Erledigt · letzte {span} Tage
      </h2>
      {!data ? (
        <p className="text-sm text-gray-600">{error ? 'Konnte nicht geladen werden.' : 'Lädt…'}</p>
      ) : (
        <>
          {days.length === 0 && (
            <p className="text-sm text-gray-600">
              {elsewhere ? 'Sonst nichts' : 'Nichts'} erledigt in den letzten {span} Tagen
            </p>
          )}
          {days.map((d) => (
            <section key={d.day} className="space-y-1.5">
              <h3 className="text-sm font-semibold text-gray-700">{dayTitle(d.day, today)}</h3>
              <Groups day={d} {...list} />
            </section>
          ))}
          {last && (
            <section className="space-y-1.5">
              <h3 className="text-sm font-semibold text-gray-700">Letzte Untersuchung · {fmtDate(last.day)}</h3>
              <Groups day={last} {...list} />
            </section>
          )}
          <button type="button" onClick={() => setMore(!more)} className="flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-gray-400 bg-white px-3 text-sm font-semibold text-gray-800 active:bg-gray-100">
            {more ? `Nur letzte ${DONE_DAYS} Tage` : `Ältere zeigen (${DONE_DAYS_MORE} Tage)`}
          </button>
        </>
      )}
    </div>
  )
}

/** Eine Zeile je Art, aufklappbar zu den Tieren */
function Groups({ day, sheep, calving, tier, onFocus }: { day: DoneDay } & ListProps) {
  const [open, setOpen] = useState<Set<DoneKind>>(new Set())
  const toggle = (kind: DoneKind) =>
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(kind)) n.delete(kind)
      else n.add(kind)
      return n
    })
  return (
    <ul className="divide-y rounded-xl border border-gray-300 bg-white">
      {day.groups.map((g) => {
        const isOpen = open.has(g.kind)
        const summary = groupSummary(g, calving)
        return (
          <li key={g.kind}>
            <button type="button" onClick={() => toggle(g.kind)} aria-expanded={isOpen} className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left active:bg-gray-50">
              <span className="text-xl grayscale" aria-hidden>
                {KIND[g.kind].icon}
              </span>
              <span className="min-w-0 flex-1 text-gray-600">
                <span className="block font-medium">
                  {KIND[g.kind].title(sheep, calving)} <span aria-hidden>✓</span>
                </span>
                {summary && <span className="block text-sm">{summary}</span>}
                <span className="block truncate text-sm tabular-nums">{donePreview(g.items)}</span>
              </span>
              <span className="shrink-0 rounded-full bg-gray-200 px-2.5 py-0.5 text-sm font-bold text-gray-700">{g.items.length}</span>
              <span className="shrink-0 text-gray-500" aria-hidden>
                {isOpen ? '▴' : '▾'}
              </span>
            </button>
            {isOpen && (
              <ul className="divide-y border-t">
                {g.items.map((i) => (
                  <Row key={i.key} item={i} focused={!!tier && i.who.animalId === tier} onFocus={onFocus} />
                ))}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function Row({ item, focused, onFocus }: { item: DoneItem; focused: boolean; onFocus: (id: string | null) => void }) {
  const { who, result } = item
  return (
    <li className={focused ? 'bg-brand-50' : ''}>
      <button type="button" onClick={() => onFocus(who.animalId)} disabled={!who.animalId} className="flex min-h-12 w-full items-center gap-2 px-4 py-1.5 text-left text-gray-600 disabled:cursor-default">
        <span className="min-w-0 flex-1">
          {/* AnimalTag schreibt die kleinen Ziffern durchsichtig: auf Grau zu blass */}
          <span className="block min-w-0 font-medium [&_.opacity-70]:opacity-100">
            <AnimalTag animal={who} fallback={who.title} />
          </span>
          {(item.text || who.exited) && <span className="block text-sm">{[item.text, who.exited ? 'abgegangen' : null].filter(Boolean).join(' · ')}</span>}
        </span>
        {result && (
          <span className={`shrink-0 rounded px-2 py-0.5 text-sm font-semibold ${RESULT[result].cls}`}>
            <span aria-hidden>{RESULT[result].icon} </span>
            {RESULT_LABEL[result]}
          </span>
        )}
      </button>
    </li>
  )
}

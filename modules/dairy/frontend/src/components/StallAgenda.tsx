import { useState } from 'react'
import { Link } from 'react-router-dom'
import AnimalTag from '@fmis/core/AnimalTag'
import { LambTag } from './LambTag'
import { mod } from './StallToolLink'
import { fmtDate } from '../lib/format'
import { dueText } from '../lib/reminders'
import { AGENDA_DAYS, previewText, type AgendaGroup, type AgendaItem, type AgendaKind, type AgendaSection, type AgendaSectionKey } from '../lib/stallAgenda'
import { lambTitle } from '../lib/stallData'

const SECTION_TITLE: Record<AgendaSectionKey, string> = { ueberfaellig: 'Überfällig', heute: 'Heute', woche: 'Nächste 7 Tage', spaeter: '8–14 Tage' }

const KIND: Record<AgendaKind, { icon: string; title: (sheep: boolean) => string }> = {
  pendenz: { icon: '💉', title: () => 'Pendenzen' },
  geburt: { icon: '📅', title: (sheep) => (sheep ? 'Ablammung erwartet' : 'Abkalbung erwartet') },
  brunst: { icon: '👀', title: () => 'Brunst beobachten' },
  besamen: { icon: '🎯', title: (sheep) => (sheep ? 'Belegen' : 'Besamen') },
  untersuchen: { icon: '🤰', title: () => 'Trächtigkeit untersuchen' },
  trockenstellen: { icon: '🛑', title: () => 'Trockenstellen' },
  eimer: { icon: '🪣', title: () => 'Auf Eimer umstellen?' },
  milchzusatz: { icon: '🥛', title: () => 'Milchzusatz beenden' },
  absetzen: { icon: '✂️', title: () => 'Absetzen' },
  abtraenken: { icon: '🍼', title: () => 'Abtränken' },
  absetzfrist: { icon: '🚫', title: () => 'Absetzfrist Milch endet' },
}

export type AgendaTarget = { focus: 'traechtigkeit' | 'jungtiere' | 'tierarzt' | 'melken'; ansicht?: string }

/** Wohin der Knopf einer Art führt: Ansicht des Kalenders oder Erfassungsseite */
function targetOf(group: AgendaGroup, section: AgendaSectionKey, sheep: boolean): { label: string; view?: AgendaTarget; path?: string } {
  const now = section === 'ueberfaellig' || section === 'heute'
  switch (group.kind) {
    case 'pendenz':
      return { label: 'Pendenzen erledigen', view: { focus: 'tierarzt' } }
    case 'besamen':
    case 'brunst':
      return { label: 'Zur Trächtigkeit', view: { focus: 'traechtigkeit' } }
    case 'geburt':
      // überfällig: dort stehen Geburt und Untersuchung je Tier
      if (section === 'ueberfaellig') return { label: 'Zur Trächtigkeit', view: { focus: 'traechtigkeit' } }
      return { label: `${sheep ? 'Ablammung' : 'Abkalbung'} erfassen …`, path: `geburt${group.items.length === 1 ? `?tier=${group.items[0].key}` : ''}` }
    case 'untersuchen':
      return { label: 'Untersuchung erfassen …', path: `traechtigkeit${group.items.length === 1 ? `?tier=${group.items[0].key}` : ''}` }
    case 'absetzfrist':
      return { label: 'Zum Melken', view: { focus: 'melken' } }
    case 'trockenstellen':
      // in «Jungtiere» stehen nur die Hinweise der nächsten Tage (Regel «Hinweis Tage vorher zeigen»)
      return now ? { label: 'Zu den Hinweisen', view: { focus: 'jungtiere' } } : { label: 'Zur Trächtigkeit', view: { focus: 'traechtigkeit' } }
    default:
      return now ? { label: 'Zu den Hinweisen', view: { focus: 'jungtiere' } } : { label: 'Zum Tränkeplan', view: { focus: 'jungtiere', ansicht: 'plan' } }
  }
}

function detail(kind: AgendaKind, i: AgendaItem, today: string): string {
  switch (kind) {
    case 'pendenz':
      return `${i.title} · ${fmtDate(i.due)}, ${dueText(i.due, today)}`
    case 'brunst':
      return i.due <= today ? `beobachten bis ${fmtDate(i.until)}` : `beobachten ${fmtDate(i.due)} – ${fmtDate(i.until)}`
    case 'geburt':
      // Belegung über einen Zeitraum
      if (i.until && i.until >= today) return i.due <= today ? `Termin bis ${fmtDate(i.until)}` : `Termin ${fmtDate(i.due)} – ${fmtDate(i.until)}`
      return `Termin ${fmtDate(i.due)}, ${dueText(i.due, today)}`
    case 'absetzfrist':
      return `nicht abliefern bis und mit ${fmtDate(i.due)}`
    default:
      return `${i.lamb ? `${i.lamb.ageDays} T. · ` : ''}${dueText(i.due, today)}`
  }
}

/** Kalender, Ansicht «Termine»: alles Fällige der nächsten 14 Tage, eine Zeile je Art, Tiere zum Aufklappen. */
export default function StallAgenda({ sections, damLabel, today, sheep, tier, onFocus, onGo }: { sections: AgendaSection[]; damLabel: Map<string, string>; today: string; sheep: boolean; tier: string | null; onFocus: (id: string | null) => void; onGo: (t: AgendaTarget) => void }) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const toggle = (key: string) =>
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })
  if (sections.length === 0) return <p className="rounded-xl bg-white p-4 text-sm text-gray-700 shadow-sm">Nichts fällig in den nächsten {AGENDA_DAYS} Tagen. 👍</p>
  const go = 'flex min-h-11 w-full items-center justify-center rounded-lg border-2 border-brand-700 px-3 text-sm font-semibold text-brand-800 active:bg-brand-50'
  return (
    <div className="space-y-3">
      {sections.map((s) => (
        <section key={s.key} className="space-y-1.5">
          <h2 className={`text-sm font-semibold ${s.key === 'ueberfaellig' ? 'text-red-700' : 'text-gray-700'}`}>{SECTION_TITLE[s.key]}</h2>
          <ul className="divide-y rounded-xl bg-white shadow-sm">
            {s.groups.map((g) => {
              const key = `${s.key}|${g.kind}`
              const isOpen = open.has(key)
              const target = targetOf(g, s.key, sheep)
              return (
                <li key={g.kind}>
                  <button type="button" onClick={() => toggle(key)} aria-expanded={isOpen} className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left active:bg-gray-50">
                    <span className="text-xl" aria-hidden>
                      {KIND[g.kind].icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-gray-900">{KIND[g.kind].title(sheep)}</span>
                      <span className="block truncate text-sm tabular-nums text-gray-600">{previewText(g.items)}</span>
                    </span>
                    <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-sm font-bold text-white ${s.key === 'ueberfaellig' ? 'bg-red-700' : s.key === 'heute' ? 'bg-amber-700' : 'bg-gray-600'}`}>{g.items.length}</span>
                    <span className="shrink-0 text-gray-500" aria-hidden>
                      {isOpen ? '▴' : '▾'}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="border-t bg-gray-50">
                      <ul className="divide-y">
                        {g.items.map((i) => {
                          const id = i.animal?.id ?? i.lamb?.animalId ?? null
                          return (
                            <li key={i.key} className={tier && id === tier ? 'bg-brand-50' : ''}>
                              <button type="button" onClick={() => onFocus(id)} disabled={!id} className="min-h-12 w-full px-4 py-1.5 text-left disabled:cursor-default">
                                <span className="block min-w-0 font-medium text-gray-900">
                                  {i.lamb ? <LambTag lamb={i.lamb} title={lambTitle(i.lamb, damLabel)} moduleKey="" link={false} className="block truncate" /> : <AnimalTag animal={i.animal!} />}
                                </span>
                                <span className={`block text-sm ${s.key === 'ueberfaellig' ? 'font-semibold text-red-700' : 'text-gray-600'}`}>{detail(g.kind, i, today)}</span>
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                      <div className="p-2">
                        {target.path ? (
                          <Link {...mod(target.path)} className={go}>
                            {target.label}
                          </Link>
                        ) : (
                          <button type="button" onClick={() => onGo(target.view!)} className={go}>
                            {target.label} ›
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

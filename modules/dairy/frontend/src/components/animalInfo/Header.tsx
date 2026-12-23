import type { ReactNode } from 'react'
import AnimalTag from '@fmis/core/AnimalTag'
import ChartTip from '@fmis/core/ChartTip'
import type { AnimalSummary, Tone } from '../../lib/animalSummary'
import type { ListMembership } from '../../lib/animalWarnings'
import { fmtDate } from '../../lib/format'
import type { Animal } from '../../types'
import TapInfo from '../TapInfo'

const PILL = 'relative inline-flex h-7 max-w-full items-center gap-1 rounded-full px-2.5 text-xs font-semibold before:absolute before:-inset-y-2 before:inset-x-0'
const PILL_TONE: Record<Tone, string> = {
  good: 'bg-green-100 text-green-900',
  bad: 'bg-orange-200 text-orange-950',
  info: 'bg-rose-100 text-rose-900',
  unsure: 'bg-amber-100 text-amber-950',
  neutral: 'bg-gray-200 text-gray-900',
}

/** Kopf: Nummer, Alter und Laktation; darunter die Marken (Absetzfrist, Gruppe, Status, Merklisten). */
export default function Header({
  animal: a,
  summary: s,
  milkUntil,
  meatUntil,
  lists,
  group,
}: {
  animal: Animal
  summary: AnimalSummary
  milkUntil: string | undefined
  meatUntil: string | undefined
  lists: ListMembership[]
  /** Sprung in die Tiergruppe (GroupJump) */
  group: ReactNode
}) {
  const inactive = a.status !== 'aktiv'
  const facts = {
    title: a.sex === 'm' ? 'männlich' : 'weiblich',
    rows: [
      { label: 'Geboren', value: a.birth_date ? fmtDate(a.birth_date) : 'unbekannt' },
      { label: 'Alter', value: s.age },
      ...(a.breed_code ? [{ label: 'Rasse', value: a.breed_code }] : []),
      ...(s.lactation ? [{ label: 'Laktation', value: s.lactation }] : []),
      ...(inactive ? [{ label: 'Status', value: a.status }] : []),
    ],
  }
  return (
    <header className={`rounded-lg px-3 py-1.5 text-white ${inactive ? 'bg-gray-500' : 'bg-gray-900'}`}>
      <div className="flex items-center justify-between gap-2">
        <h1 className="min-w-0 text-xl font-bold leading-tight">
          <AnimalTag animal={a} />
        </h1>
        <ChartTip data={facts} className="relative shrink-0 text-right text-xs leading-tight tabular-nums text-gray-100 before:absolute before:-inset-1.5">
          <span className="block">
            <span className="text-sm">{a.sex === 'm' ? '♂' : '♀'}</span> {s.age}
            {inactive && <b> · {a.status}</b>}
          </span>
          {s.lactation && <span className="block">{s.lactation}</span>}
        </ChartTip>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 empty:hidden">
        {(milkUntil || meatUntil) && (
          <span className="inline-flex min-h-7 items-center rounded-full bg-red-600 px-2.5 text-xs font-bold text-white ring-2 ring-white">
            ⚠ Absetzfrist {[milkUntil && `Milch bis ${fmtDate(milkUntil)}`, meatUntil && `Fleisch bis ${fmtDate(meatUntil)}`].filter(Boolean).join(' · ')}
          </span>
        )}
        {group}
        {s.status.map((m) => (
          <TapInfo key={m.key} info={m.title} infoClassName="text-gray-100" className={`${PILL} ${PILL_TONE[m.tone]}`}>
            {m.label}
          </TapInfo>
        ))}
        {lists.map((l) =>
          l.reason ? (
            // Grund nur nach Antippen (am Handy gibt es kein title)
            <TapInfo key={l.entryId} info={`${l.name}: ${l.reason}`} title={l.reason} infoClassName="text-gray-100" className={`${PILL} bg-sky-100 text-sky-900`}>
              <span className="truncate">📋 {l.name}</span> <span aria-hidden>ⓘ</span>
            </TapInfo>
          ) : (
            <span key={l.entryId} className={`${PILL} bg-sky-100 text-sky-900`}>
              <span className="truncate">📋 {l.name}</span>
            </span>
          ),
        )}
      </div>
    </header>
  )
}

import type { ReactNode } from 'react'
import { examSummary, type ClawStatus } from '../../lib/clawHealth'
import type { CullingReason } from '../../lib/culling'
import type { Species } from '../../lib/fertility'
import { fmtDate } from '../../lib/format'
import { fmtInbreeding, inbreedingClass } from '../../lib/inbreeding'
import { withdrawalUntil } from '../../lib/treatments'
import type { AnimalJournalEntry } from '../../types'
import { Block, MoreLink } from './parts'

const FIRST = 5

/** Behandlungen und Krankheiten, neueste zuerst */
export function TreatmentPanel({ entries, today, to }: { entries: AnimalJournalEntry[]; today: string; to: string }) {
  return (
    <Block label="Behandlungen">
      {entries.length === 0 && <p className="py-1 text-sm text-gray-700">Keine Behandlung erfasst.</p>}
      <ul className="divide-y divide-gray-100">
        {entries.slice(0, FIRST).map((e) => {
          const running = (['milk', 'meat'] as const).flatMap((k) => {
            const d = withdrawalUntil(e, k)
            return d && d >= today ? [`${k === 'milk' ? 'Milch' : 'Fleisch'} bis ${fmtDate(d)}`] : []
          })
          return (
            <li key={e.id} className="py-1 text-sm leading-snug text-gray-900">
              <b className="tabular-nums">{fmtDate(e.entry_date)}</b> {[e.diagnosis, e.medication].filter(Boolean).join(' · ') || e.text}
              {running.length > 0 && <span className="block text-xs font-semibold text-red-700">Absetzfrist {running.join(' · ')}</span>}
            </li>
          )
        })}
      </ul>
      <MoreLink to={to}>{entries.length > FIRST ? `Journal (${entries.length - FIRST} weitere)` : 'Journal'}</MoreLink>
    </Block>
  )
}

export function ClawPanel({ claw, species, to }: { claw: ClawStatus | undefined; species: Species; to: string }) {
  return (
    <Block label="Klauen">
      {claw ? (
        <p className={`py-1 text-sm ${(claw.mh ?? 0) >= 3 || claw.lame ? 'font-semibold text-red-700' : 'text-gray-900'}`}>
          <b className="tabular-nums">{fmtDate(claw.last.exam_date)}</b> {examSummary(claw.last, species)}
        </p>
      ) : (
        <p className="py-1 text-sm text-gray-700">Nicht beurteilt.</p>
      )}
      <MoreLink to={to}>Klauen</MoreLink>
    </Block>
  )
}

/** Vater und Mutter mit Link zu ihrer Tier-Info bzw. zum Stammbaum */
export function Parents({ sire, dam }: { sire: ReactNode; dam: ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-x-2 text-sm">
      <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-1.5">
        <span className="text-xs text-gray-600">Mutter</span> {dam}
      </div>
      <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-1.5">
        <span className="text-xs text-gray-600">Vater</span> {sire}
      </div>
    </div>
  )
}

export function PedigreePanel({ sire, dam, inbreeding: f, siblings, to }: { sire: ReactNode; dam: ReactNode; inbreeding: number; /** Geschwister im Wurf */ siblings: ReactNode; to: string }) {
  const high = inbreedingClass(f) === 'high' || inbreedingClass(f) === 'medium'
  return (
    <Block label="Abstammung">
      <Parents sire={sire} dam={dam} />
      {f > 0 && <p className={`text-sm ${high ? 'font-semibold text-red-700' : 'text-gray-900'}`}>Inzucht {fmtInbreeding(f)}</p>}
      {siblings}
      <MoreLink to={to}>Stammbaum und Zuchtwerte</MoreLink>
    </Block>
  )
}

export function ReasonsPanel({ reasons, to }: { reasons: CullingReason[]; to: string }) {
  return (
    <Block label="Ausmerzgründe">
      {reasons.length === 0 ? (
        <p className="py-1 text-sm text-gray-700">Keine Ausmerzgründe.</p>
      ) : (
        <ul className="list-disc space-y-0.5 py-1 pl-4 text-sm text-gray-900">
          {reasons.map((r) => (
            <li key={r.text}>{r.text}</li>
          ))}
        </ul>
      )}
      <MoreLink to={to}>Ausmerzliste</MoreLink>
    </Block>
  )
}

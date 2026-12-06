// Karte je Zeile für schmale Schirme (unter sm), anstelle einer breiten Tabellenzeile: oben der Titel (Tier, Gruppe …),
// darunter Zusatzzeilen (z.B. Eltern), dann Kennzahlen als Paare «Bezeichnung Wert» im 2-Spalten-Raster; weniger
// Wichtiges hinter «mehr ▾». Muster auf der Seite: Karten `sm:hidden print:hidden` in einer <ul>, Tabelle
// `hidden sm:block print:block` – Filter, Sortierung und Handler gelten für beide.

import { useEffect, useState, type ReactNode } from 'react'

const NARROW = '(max-width: 639.98px)'

/** Schirm schmaler als sm (Kartenansicht sichtbar). Für Sprungziele (id), die nur in der sichtbaren Ansicht stehen dürfen. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(NARROW).matches)
  useEffect(() => {
    const mq = window.matchMedia?.(NARROW)
    if (!mq) return
    const on = () => setNarrow(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return narrow
}

/** Kennzahl in der Karte: Bezeichnung klein, Wert darunter. */
export function CardStat({ label, children, className = '' }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <dt className="truncate text-xs text-gray-500">{label}</dt>
      <dd className="min-w-0 tabular-nums">{children}</dd>
    </div>
  )
}

export default function DataCard({
  id,
  className = '',
  head,
  aside,
  parents,
  stats,
  more,
  children,
}: {
  id?: string
  className?: string
  /** Titel: Tier (AnimalTag), Gruppe … und Kurzangaben */
  head: ReactNode
  /** rechts oben, z.B. Rang oder Index */
  aside?: ReactNode
  /** Zusatzzeilen unter dem Titel, z.B. Mutter und Vater */
  parents?: ReactNode
  /** CardStat-Paare */
  stats?: ReactNode
  /** weniger Wichtiges (CardStat-Paare), aufklappbar */
  more?: ReactNode
  /** Bedienelemente, volle Breite */
  children?: ReactNode
}) {
  return (
    <li id={id} className={`min-w-0 scroll-mt-20 space-y-2 rounded-lg bg-white p-3 shadow-sm ${className}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">{head}</div>
        {aside != null && <div className="shrink-0 text-right">{aside}</div>}
      </div>
      {parents && <div className="space-y-0.5 text-sm text-gray-700">{parents}</div>}
      {stats && <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">{stats}</dl>}
      {more && (
        <details className="group text-sm">
          <summary className="flex min-h-11 cursor-pointer list-none items-center text-brand-700 [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">mehr ▾</span>
            <span className="hidden group-open:inline">weniger ▴</span>
          </summary>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 pb-1">{more}</dl>
        </details>
      )}
      {children}
    </li>
  )
}

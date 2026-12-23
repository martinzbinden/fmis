import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import AppIcon from '@fmis/core/AppIcon'
import type { IconKey, IconState } from '../../lib/animalSummary'

const ICONS: Record<IconKey, { icon: string; label: string; name: string }> = {
  behandlung: { icon: 'behandlung', label: 'Behandlung', name: 'Behandlungen' },
  klauen: { icon: 'klauen', label: 'Klauen', name: 'Klauen' },
  abstammung: { icon: 'anpaarung', label: 'Abstammung', name: 'Abstammung' },
  gruende: { icon: 'ausmerzen', label: 'Gründe', name: 'Ausmerzgründe' },
  verlauf: { icon: 'verlauf', label: 'Verlauf', name: 'Verlauf' },
}

/** Symbolleiste: grau = nichts da, rot mit ! = steht etwas an. Antippen klappt den Abschnitt darunter auf. */
export function IconBar({ icons, open, onToggle }: { icons: IconState[]; open: string | null; onToggle: (key: IconKey) => void }) {
  return (
    <div className="grid grid-cols-5 gap-1" role="group" aria-label="Weitere Angaben">
      {icons.map((i) => {
        const d = ICONS[i.key]
        const on = open === i.key
        const alert = i.state === 'achtung'
        return (
          <button
            key={i.key}
            type="button"
            onClick={() => onToggle(i.key)}
            aria-expanded={on}
            aria-label={`${d.name}${i.value ? `: ${i.value}` : i.state === 'leer' ? ': nichts erfasst' : ''}`}
            className={`relative flex min-h-[3.25rem] min-w-0 flex-col items-center justify-center rounded-lg py-0.5 text-[11px] font-medium leading-tight tracking-tighter ${
              on ? 'ring-2 ring-brand-700' : ''
            } ${alert ? 'bg-red-100 text-red-900' : i.state === 'leer' ? 'bg-gray-50 text-gray-500' : 'bg-white text-gray-800 shadow-sm'}`}
          >
            <AppIcon icon={d.icon} size={22} muted={i.state === 'leer'} />
            <span>{d.label}</span>
            {i.value && <span className="max-w-full truncate font-bold tabular-nums">{alert ? `! ${i.value}` : i.value}</span>}
          </button>
        )
      })}
    </div>
  )
}

export type ActionKey = 'erfassen' | 'merken' | 'gruppe' | 'schlachten'

const ACTION = 'flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center rounded-lg border-2 text-center text-[11px] font-semibold leading-tight tracking-tighter'

/** Knopfzeile: gleich breite Knöpfe, Symbol über Text; zuletzt der Link zur ganzen Tierseite. */
export function ActionBar({ actions, open, onToggle, marked, detailsTo }: { actions: ActionKey[]; open: string | null; onToggle: (key: ActionKey) => void; /** zum Schlachten vorgemerkt */ marked: boolean; detailsTo: string }) {
  const look: Record<ActionKey, { icon: ReactNode; label: string }> = {
    erfassen: { icon: '＋', label: 'Erfassen' },
    merken: { icon: '📋', label: 'Merken' },
    gruppe: { icon: '⇄', label: 'Gruppe' },
    schlachten: { icon: '👎', label: marked ? 'Vorgemerkt' : 'Schlachten' },
  }
  return (
    <div className="flex gap-1">
      {actions.map((k) => {
        const on = open === k
        const tone = k === 'schlachten' && marked ? 'border-red-800 bg-red-800 text-white' : on || k === 'erfassen' ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-800'
        return (
          <button key={k} type="button" onClick={() => onToggle(k)} aria-expanded={on} aria-label={k === 'schlachten' && marked ? 'Schlachten: vorgemerkt' : undefined} className={`${ACTION} ${tone} ${on ? 'ring-2 ring-brand-700 ring-offset-1' : ''}`}>
            <span aria-hidden className="text-lg leading-none">
              {look[k].icon}
            </span>
            {look[k].label}
          </button>
        )
      })}
      <Link to={detailsTo} className={`${ACTION} border-transparent text-brand-700`}>
        <span aria-hidden className="text-lg leading-none">
          ›
        </span>
        Alle Details
      </Link>
    </div>
  )
}

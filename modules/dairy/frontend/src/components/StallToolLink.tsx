import { Link } from 'react-router-dom'

/** Link auf eine Seite des Moduls, ausgehend vom Kalender (`/<modul>/stall`) */
export const mod = (path: string) => ({ to: `../${path}`, relative: 'path' as const })

/** Knopf in der Fussleiste des Kalenders: Symbol über dem Text, damit fünf nebeneinander auf ein Handy passen */
export const TOOL_CLASS = 'flex min-h-12 min-w-0 flex-auto flex-col items-center justify-center rounded-lg border px-0.5 text-xs font-semibold leading-tight whitespace-nowrap tracking-tight'

/** Werkzeug in der Fussleiste des Kalenders */
export function ToolLink({ to, relative, icon, label }: { to: string; relative: 'path'; icon: string; label: string }) {
  return (
    <Link to={to} relative={relative} className={`${TOOL_CLASS} border-gray-300 bg-white text-gray-800 active:bg-gray-50`}>
      <span className="text-lg leading-tight" aria-hidden>
        {icon}
      </span>
      {label}
    </Link>
  )
}

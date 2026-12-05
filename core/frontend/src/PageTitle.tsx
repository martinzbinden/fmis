import type { ReactNode } from 'react'
import AppIcon from './AppIcon'

/** Seitentitel (h1) mit dem Symbol des Menüpunkts davor, damit man die Seite wiedererkennt. Gleiches Aussehen wie das
 * bisherige `<h1 className="text-xl font-bold text-gray-800">`. `icon` ist ein Name aus AppIcon.tsx (derselbe wie im
 * Menü); unbekannte Werte erscheinen als Text/Emoji. */
export default function PageTitle({ icon, children, className = '' }: { icon: string; children: ReactNode; className?: string }) {
  return (
    <h1 className={`flex items-center gap-2 text-xl font-bold text-gray-800 ${className}`}>
      <AppIcon icon={icon} size={28} />
      <span className="min-w-0">{children}</span>
    </h1>
  )
}

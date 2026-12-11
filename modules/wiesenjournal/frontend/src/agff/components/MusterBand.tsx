// Band «Musterdaten (erfunden)»: auf jeder Seite, solange ein erfundener Musterbetrieb geladen ist (seit 0.45). Erkennung
// über die Betriebseinstellung `muster_hinweis` (Text des Bandes), die in der Sicherungsdatei des Musterbetriebs steht
// (scripts/demo-muster.mjs). Eine andere Sicherung oder gelöschte Daten ersetzen die Einstellung, dann verschwindet das Band.
import { useQuery } from '../hooks/useQuery'
import { getSetting } from '../db/write'

export const MUSTER_KEY = 'muster_hinweis'

/** Text des Hinweises oder null (kein Musterbetrieb geladen) */
export function musterHinweis(s: Parameters<typeof getSetting>[2]): string | null {
  const v = getSetting<unknown>(MUSTER_KEY, null, s)
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

export function useMusterHinweis(): string | null {
  return useQuery((s) => musterHinweis(s), []).data
}

/**
 * Band unter dem Kopf, bleibt beim Scrollen stehen (die Höhe des Kopfes setzt App.tsx als `--kopf-hoehe`) und wird mitgedruckt.
 * Auf der Druckseite (`/druck`) steht der Hinweis stattdessen im Kopf jeder Seite (`druck`: nur Bildschirm).
 */
export default function MusterBand({ druckAus = false }: { druckAus?: boolean }) {
  const text = useMusterHinweis()
  if (!text) return null
  return (
    <div
      role="status"
      data-testid="muster-band"
      style={{ top: 'var(--kopf-hoehe, 0px)' }}
      className={`sticky z-[1090] border-b-2 border-amber-600 bg-amber-300 px-3 py-1.5 text-center text-sm font-bold text-amber-950 print:static print:border print:bg-white print:text-black ${druckAus ? 'print:hidden' : ''}`}
    >
      {text}
    </div>
  )
}

// Erfassungen, die für ein Einzeltier in Frage kommen: Menü «＋ Erfassen» der Tier-Info (components/CaptureMenu.tsx)
// und die Suche über alles (AnimalProvider.captureLinks, lib/animalProvider.ts). Jede Seite übernimmt das Tier über
// ?tier=<id> (Geburt, Belegung, Trächtigkeit, Klauen, Journal, Jungtiere); Gewicht und CH-TAX beim Rindvieh sind
// Dialoge der Tier-Info.

import type { SearchAction } from '@fmis/core/search'
import type { Lamb } from './lambs'

export interface CaptureEntry {
  key: string
  /** Name eines Symbols (core/frontend/src/AppIcon.tsx) */
  icon: string
  label: string
  /** weitere Suchwörter für «101 behandlung» in der Suche */
  keywords?: string
  /** Seite des Moduls (mit ?tier=…); ohne `to` ein Dialog */
  to?: string
  dialog?: 'gewicht' | 'chtax'
}

/** Erfassungen für ein Tier: weiblich Geburt/Belegung/Trächtigkeit, Jungtiere wägen/absetzen, Rindvieh Gewicht/CH-TAX. */
export function captureEntries(a: { id: string; sex: string | null }, sheep: boolean, lamb: { nursing: boolean } | null, nursingLambs: number): CaptureEntry[] {
  const t = `tier=${a.id}`
  const female = a.sex !== 'm'
  const out: CaptureEntry[] = [
    { key: 'behandlung', icon: 'behandlung', label: 'Behandlung / Medikament', keywords: 'medikament spritze tierarzneimittel tierarzt absetzfrist', to: `journal?${t}&art=behandlung` },
    { key: 'krankheit', icon: 'behandlung', label: 'Krankheit', keywords: 'diagnose krank fieber mastitis', to: `journal?${t}&art=krankheit` },
    { key: 'beobachtung', icon: 'behandlung', label: 'Beobachtung', keywords: 'auffällig', to: `journal?${t}&art=beobachtung` },
  ]
  if (female && !lamb) {
    out.push(
      { key: 'geburt', icon: 'geburt', label: sheep ? 'Ablammung' : 'Abkalbung', keywords: 'geburt lammen kalben', to: `geburt?${t}` },
      { key: 'belegung', icon: 'belegung', label: sheep ? 'Belegung' : 'Besamung', keywords: 'belegung besamung decken kb natursprung', to: `belegung?${t}` },
      { key: 'traechtigkeit', icon: 'traechtig', label: 'Trächtigkeit', keywords: 'ultraschall tu touchieren', to: `traechtigkeit?${t}` },
      { key: 'brunst', icon: 'belegung', label: 'Brunst', keywords: sheep ? 'bock' : 'stierig rindrig', to: `journal?${t}&art=brunst` },
      { key: 'trocken', icon: 'milch', label: 'Trockenstellen', keywords: 'trocken galt', to: `journal?${t}&art=trocken` },
    )
  }
  out.push({ key: 'klauen', icon: 'klauen', label: 'Klauen', keywords: 'klauenpflege lahm moderhinke schneiden', to: `klauen?${t}` })
  if (nursingLambs > 0) out.push({ key: 'absetzen', icon: 'absetzen', label: `${sheep ? 'Lämmer' : 'Kälber'} absetzen (${nursingLambs})`, keywords: 'absetzen', to: `laemmer?aktion=absetzen&mutter=${a.id}` })
  if (lamb) {
    out.push({ key: 'waegen', icon: 'waage', label: 'Wägen', keywords: 'gewicht waage', to: `laemmer?aktion=waegen&${t}` })
    out.push({ key: 'fuetterung', icon: 'jungtiere', label: 'Fütterung', keywords: 'schoppen tränke', to: `laemmer?aktion=fuetterung&${t}` })
    if (lamb.nursing) out.push({ key: 'absetzen', icon: 'absetzen', label: 'Absetzen', to: `laemmer?aktion=absetzen&${t}` })
  }
  if (!sheep) {
    if (!lamb) out.push({ key: 'gewicht', icon: 'waage', label: 'Gewicht', keywords: 'wägen waage messband', dialog: 'gewicht' })
    out.push({ key: 'chtax', icon: 'beleg', label: 'Klassieren (CH-TAX)', keywords: 'chtax klassieren klassierung schlachtwert taxierung fleischigkeit fettgewebe', dialog: 'chtax' })
  }
  out.push({ key: 'notiz', icon: 'journal', label: 'Notiz', keywords: 'bemerkung', to: `journal?${t}&art=notiz` })
  out.push({ key: 'begleitdokument', icon: 'beleg', label: 'Begleitdokument', keywords: 'tvd transport verkauf formular', to: `begleitdokument?${t}` })
  return out
}

/** Jungtier (Eintrag in der Jungtierliste) und Anzahl saugender Jungtiere eines Tiers. */
export function lambFacts(lambs: Pick<Lamb, 'animalId' | 'damId' | 'nursing'>[] | null | undefined, animalId: string): { lamb: { nursing: boolean } | null; nursing: number } {
  const list = lambs ?? []
  return { lamb: list.find((l) => l.animalId === animalId) ?? null, nursing: list.filter((l) => l.damId === animalId && l.nursing).length }
}

/** Erfassungen als Links für die Suche über alles: Seiten absolut, Dialoge über die Tier-Info mit offenem Menü. */
export function captureActions(moduleKey: string, a: { id: string; sex: string | null }, sheep: boolean, lambs: Pick<Lamb, 'animalId' | 'damId' | 'nursing'>[] | null): SearchAction[] {
  const { lamb, nursing } = lambFacts(lambs, a.id)
  return captureEntries(a, sheep, lamb, nursing).map((e) => ({
    label: e.to ? e.label : `${e.label} (Tier-Info)`,
    icon: e.icon,
    keywords: e.keywords,
    to: e.to ? `/${moduleKey}/${e.to}` : `/${moduleKey}/tierinfo?tier=${encodeURIComponent(a.id)}&erfassen=1`,
  }))
}

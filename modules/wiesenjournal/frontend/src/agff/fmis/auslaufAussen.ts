// FMIS: Auslauf aus den Tiergruppen im AGFF-Journal über den Erweiterungspunkt «Auslauf von aussen»
// (Store.auslaufVonAussen, AGFF 0.65, docs/einbettung.md im AGFF-Repo). Reine Funktionen, getestet in auslaufAussen.test.ts.
//
// Ab dem Stichtag bestimmen die Tiergruppen den Laufhof je Kategorie allein (lib/auslaufWirksam.ts: massgeblicheGruppen).
// Für diese Tage und Kategorien liefert die Funktion Wert, Titel (mit den Gruppen, dazu «Tagesjournal: … (ohne Wirkung)»,
// wenn dort etwas anderes steht) und den Link ins Auslaufjournal; das Journal zeigt den Wert überall (Raster, Tagesmeldung,
// Laufhof-Auswahl, Heute, Druck, Automatik) und schreibt diese Felder nicht. Sonst null: vor dem Stichtag oder ohne
// Gruppen mit Aufenthalt gilt das Tagesjournal wie bisher.
// Seit AGFF 0.66 dazu `gruppen`: je massgebliche Gruppe id (= Journal-Herde, abbildung.ts), Name, Farbe (herd_groups.color),
// eigener Wert und Anzahl; das Raster zeigt daraus Punkte in den Herdenfarben und Unterzeilen bei Abweichung.

import type { GruppenAuslauf } from '../../lib/auslaufWirksam'
import { laufhofZeichen } from '../../lib/format'
import type { AnimalCategory, AuslaufGruppe, AuslaufVonAussen, AuslaufVonAussenFn } from '../types'

export type GruppenJeTag = Map<string, Map<AnimalCategory, GruppenAuslauf>>

export const AUSLAUF_LINK = { text: 'im Auslaufjournal ändern', href: '/tiere/auslauf' } as const

/**
 * Funktion für `store.auslaufVonAussenSetzen`. `journal(datum)`: die Tagesmeldung des Tages (für den Hinweis, dass ihr
 * Laufhof ohne Wirkung ist); wird nur für Tage mit Wert aus den Gruppen gefragt.
 */
export function auslaufAusGruppen(gruppen: GruppenJeTag, journal: (datum: string) => Record<string, unknown> | undefined): AuslaufVonAussenFn {
  return (datum: string, kategorie: AnimalCategory): AuslaufVonAussen | null => {
    const g = gruppen.get(datum)?.get(kategorie)
    if (!g) return null
    const j = laufhofZeichen(journal(datum)?.[`laufhof_${kategorie}`])
    const hinweis = j && j !== g.wert ? `\nTagesjournal: ${j} (ohne Wirkung)` : ''
    const out: AuslaufVonAussen = { wert: g.wert, titel: g.titel + hinweis, teilmenge: g.teilmenge, link: { ...AUSLAUF_LINK } }
    if (g.gruppen?.length) out.gruppen = g.gruppen.map((x): AuslaufGruppe => ({ id: x.id, name: x.name, farbe: x.farbe, wert: x.wert, anzahl: x.anzahl }))
    return out
  }
}

/** Aufschlüsselung als Vergleichstext (Reihenfolge zählt). */
const gruppenText = (g: GruppenAuslauf) => JSON.stringify((g.gruppen ?? []).map((x) => [x.id, x.name, x.farbe, x.wert, x.anzahl]))

/** Gleiche Werte der Gruppen? (dann den Erweiterungspunkt nicht neu setzen, das hiesse alle Ansichten neu rechnen) */
export function gleicheGruppen(a: GruppenJeTag | null, b: GruppenJeTag): boolean {
  if (!a || a.size !== b.size) return false
  for (const [d, m] of b) {
    const n = a.get(d)
    if (!n || n.size !== m.size) return false
    for (const [k, w] of m) {
      const v = n.get(k)
      if (!v || v.wert !== w.wert || v.teilmenge !== w.teilmenge || v.titel !== w.titel || gruppenText(v) !== gruppenText(w)) return false
    }
  }
  return true
}

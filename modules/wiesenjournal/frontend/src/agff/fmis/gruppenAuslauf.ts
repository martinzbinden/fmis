// FMIS: Auslauf aus den Tiergruppen im AGFF-Journal (reine Funktionen, getestet in gruppenAuslauf.test.ts).
//
// Ab dem Stichtag bestimmen die Tiergruppen den Laufhof je Kategorie allein (lib/auslaufWirksam.ts). Das AGFF-Journal
// liest den Laufhof überall aus daily_farm_log (Raster, Druck, Tageskarte, Automatik). Darum legt die Brücke die Werte
// der Gruppen beim Laden über die Tagesmeldungen, statt jede AGFF-Datei umzuschreiben:
// - bestehende Tagesmeldung: laufhof_<kategorie> = Wert der Gruppen, Marke `fmis_gruppen` mit Wert und Titel;
// - Tag ohne Tagesmeldung: eine Zeile nur im Store (feste id je Tag, Marke `fmis_nur_gruppen`).
// Beim Schreiben fallen die überlagerten Felder weg (gespeicherte Werte bleiben unangetastet, keine Doppelerfassung);
// eine Zeile nur aus Gruppen wird erst gespeichert, wenn sonst etwas darin steht (Wetter, Notiz …).

import type { GruppenAuslauf } from '../../lib/auslaufWirksam'
import { laufhofZeichen } from '../../lib/format'
import type { AnimalCategory } from '../types'

type Zeile = Record<string, unknown> & { id: string }

export interface GruppenWert {
  wert: 'X' | 'L' | '0'
  teilmenge: boolean
  titel: string
}
export type GruppenMarke = Partial<Record<AnimalCategory, GruppenWert>>

export const MARKE = 'fmis_gruppen'
export const NUR_GRUPPEN = 'fmis_nur_gruppen'
/** Zeitstempel der Zeilen nur aus Gruppen: älter als jede gespeicherte Änderung */
const ALT = '1970-01-01T00:00:00.000Z'

const KATEGORIEN: AnimalCategory[] = ['kuehe', 'rinder', 'kaelber', 'galtkuehe', 'schafe', 'legehennen']
/** Felder, die eine Zeile nur aus Gruppen zu einer echten Tagesmeldung machen */
const INHALT = ['wetter_code', 'niederschlag_mm', 'mond_phase', 'notes', 'animal_counts']

/** Feste id der Zeile nur aus Gruppen (uuid-Form, je Tag dieselbe, auf jedem Gerät). */
export const tagesId = (datum: string) => `6a4f5c00-0000-4000-8000-0000${datum.replace(/-/g, '')}`

/** Tagesmeldungen mit den Werten der Gruppen überlagern (Tage ohne Meldung bekommen eine Zeile nur im Store). */
export function gruppenUeberlagern(logs: Zeile[], gruppen: Map<string, Map<AnimalCategory, GruppenAuslauf>>): Zeile[] {
  const offen = new Map(gruppen)
  const out = logs.map((l) => {
    const g = l.deleted_at ? undefined : gruppen.get(String(l.entry_date))
    if (!g) return l
    offen.delete(String(l.entry_date))
    const marke: GruppenMarke = {}
    const neu: Zeile = { ...l }
    for (const [k, w] of g) {
      const journal = laufhofZeichen(l[`laufhof_${k}`])
      const hinweis = journal && journal !== w.wert ? `\nTagesjournal: ${journal} (ohne Wirkung)` : ''
      marke[k] = { wert: w.wert, teilmenge: w.teilmenge, titel: w.titel + hinweis }
      neu[`laufhof_${k}`] = w.wert
    }
    neu[MARKE] = marke
    return neu
  })
  for (const [datum, g] of offen) {
    const marke: GruppenMarke = {}
    const neu: Zeile = { id: tagesId(datum), entry_date: datum, wetter_quelle: 'manuell', updated_at: ALT, deleted_at: null }
    for (const k of KATEGORIEN) neu[`laufhof_${k}`] = null
    for (const f of INHALT) neu[f] = null
    for (const [k, w] of g) {
      marke[k] = { wert: w.wert, teilmenge: w.teilmenge, titel: w.titel }
      neu[`laufhof_${k}`] = w.wert
    }
    neu[MARKE] = marke
    neu[NUR_GRUPPEN] = true
    out.push(neu)
  }
  return out
}

/** Wert der Gruppen für eine Kategorie an einer Tagesmeldung (null = Tagesjournal gilt). */
export function gruppenWert(log: object | null | undefined, kategorie: AnimalCategory): GruppenWert | null {
  const marke = (log as Record<string, unknown> | null | undefined)?.[MARKE] as GruppenMarke | undefined
  return marke?.[kategorie] ?? null
}

/** Vor dem Schreiben: überlagerte Felder weg. `verworfen`: Kategorien, die jemand ändern wollte (Hinweis zeigen).
 * row = null: nichts zu schreiben (Zeile nur aus Gruppen ohne sonstigen Inhalt). */
export function vorSchreiben(r: Zeile): { row: Zeile | null; verworfen: AnimalCategory[] } {
  const marke = r[MARKE] as GruppenMarke | undefined
  if (!marke) return { row: r, verworfen: [] }
  const row: Zeile = { ...r }
  const verworfen: AnimalCategory[] = []
  for (const [k, w] of Object.entries(marke) as [AnimalCategory, GruppenWert][]) {
    if (laufhofZeichen(row[`laufhof_${k}`]) !== w.wert) verworfen.push(k)
    delete row[`laufhof_${k}`]
  }
  delete row[MARKE]
  const nurGruppen = row[NUR_GRUPPEN] === true
  delete row[NUR_GRUPPEN]
  if (nurGruppen && !row.deleted_at) {
    const inhalt = INHALT.some((f) => row[f] != null && row[f] !== '') || KATEGORIEN.some((k) => `laufhof_${k}` in row && row[`laufhof_${k}`] != null)
    if (!inhalt) return { row: null, verworfen }
  }
  if (nurGruppen && row.deleted_at) return { row: null, verworfen }
  return { row, verworfen }
}

/** Store-Zeile nach verworfener Änderung: wieder mit den Werten der Gruppen. */
export function wiederGruppen(r: Zeile): Zeile {
  const marke = r[MARKE] as GruppenMarke | undefined
  if (!marke) return r
  const out: Zeile = { ...r }
  for (const [k, w] of Object.entries(marke) as [AnimalCategory, GruppenWert][]) out[`laufhof_${k}`] = w.wert
  return out
}

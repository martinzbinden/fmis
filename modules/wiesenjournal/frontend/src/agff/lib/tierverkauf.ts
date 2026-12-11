// Tierverkauf (seit 0.49): verkauftes Fleisch (Jungtiere, Kühe, Stiere) je Jahr, kg Schlachtgewicht je ha Futterfläche und je
// Muttertier. Eine andere Grösse als der Zuwachs auf der Weide (docs/konzept-weideleistung.md, Abschnitt 7, E1): hier zählt,
// was der Betrieb im Jahr als Fleisch verkauft hat, bezogen auf die ganze Futterfläche.
//
// Wie gerechnet?
//   Schlachtgewicht einer Zeile = Anzahl × Gewicht je Tier; bei Lebendgewicht: × Ausbeute (%) ÷ 100.
//   kg SG je ha  = Summe der kg SG des Jahres ÷ Futterfläche des Jahres (Parzellen der Kategorie «Futterfläche», ha).
//   kg SG je Muttertier = Summe ÷ Tiere der Herden der Saison (wie «Kühe laut Herden»).

import type { Store } from '../db/store'
import type { Tierverkauf, VerkaufKategorie } from '../types'
import type { Kennwert } from './weideleistung-kennwerte'
import { kueheLautHerden, saisonLesen } from './weideleistung'

export const VERKAUF_KATEGORIEN: VerkaufKategorie[] = ['jungtier', 'kuh', 'stier', 'andere']
export const VERKAUF_LABEL: Record<VerkaufKategorie, string> = { jungtier: 'Jungtier', kuh: 'Kuh', stier: 'Stier', andere: 'Andere' }
export const VERKAUF_LABEL_MEHRZAHL: Record<VerkaufKategorie, string> = { jungtier: 'Jungtiere', kuh: 'Kühe', stier: 'Stiere', andere: 'Andere' }

/**
 * Ausbeute (Schlachtgewicht ÷ Lebendgewicht, %), wenn nur das Lebendgewicht bekannt ist. Annahmen, zu prüfen: eine belegte
 * Quelle (Proviande, Agridea, Mutterkuh Schweiz) ist nicht eingearbeitet. Je Verkauf überschreibbar.
 */
export const AUSBEUTE_RICHTWERT: Record<VerkaufKategorie, number> = { jungtier: 55, kuh: 48, stier: 55, andere: 50 }

export const VERKAUF_KENNWERTE: Kennwert[] = [
  {
    text: `Ausbeute bei Lebendgewicht: Jungtier ${AUSBEUTE_RICHTWERT.jungtier} %, Kuh ${AUSBEUTE_RICHTWERT.kuh} %, Stier ${AUSBEUTE_RICHTWERT.stier} %, andere ${AUSBEUTE_RICHTWERT.andere} % (je Verkauf änderbar)`,
    quelle: 'Annahme',
    zuPruefen: 'Richtwerte von Proviande, Agridea oder Mutterkuh Schweiz prüfen; die Ausbeute hängt von Rasse, Mast und Schlachthof ab',
  },
  {
    text: 'kg Schlachtgewicht je ha = verkaufte Tiere des Jahres × Gewicht (bei Lebendgewicht × Ausbeute) ÷ Futterfläche des Betriebs; je Muttertier = ÷ Tiere der Herden der Saison',
    quelle: 'eigene Rechnung (verkauftes Fleisch, nicht Zuwachs auf der Weide)',
    zuPruefen: 'Die Herdengrösse wird durch einen Verkauf nicht angepasst; bei grossen Änderungen im Jahr die Anzahl der Herde nachführen',
  },
]

const pos = (v: number | null | undefined): v is number => v != null && Number.isFinite(v) && v > 0

/** Ausbeute (%) dieser Zeile: eigener Wert, sonst Richtwert der Kategorie */
export function ausbeuteVon(v: Pick<Tierverkauf, 'ausbeute_pct' | 'kategorie'>): number {
  return pos(v.ausbeute_pct) ? v.ausbeute_pct : (AUSBEUTE_RICHTWERT[v.kategorie] ?? AUSBEUTE_RICHTWERT.andere)
}

/** kg Schlachtgewicht je Tier (bei Lebendgewicht mit Ausbeute); null ohne Gewicht */
export function sgJeTier(v: Pick<Tierverkauf, 'gewicht_kg' | 'gewicht_art' | 'ausbeute_pct' | 'kategorie'>): number | null {
  if (!pos(v.gewicht_kg)) return null
  return v.gewicht_art === 'lg' ? (v.gewicht_kg * ausbeuteVon(v)) / 100 : v.gewicht_kg
}

/** kg Schlachtgewicht der ganzen Zeile (Anzahl × je Tier); 0 ohne Anzahl oder Gewicht */
export function sgZeile(v: Pick<Tierverkauf, 'anzahl' | 'gewicht_kg' | 'gewicht_art' | 'ausbeute_pct' | 'kategorie'>): number {
  const je = sgJeTier(v)
  return pos(v.anzahl) && je != null ? v.anzahl * je : 0
}

export function verkaeufeJahr(s: Store, jahr: number): Tierverkauf[] {
  return s
    .rows('tierverkaeufe')
    .filter((v) => v.datum.startsWith(`${jahr}-`))
    .sort((a, b) => (a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : a.id < b.id ? -1 : 1))
}

export interface VerkaufSumme {
  kategorie: VerkaufKategorie
  anzahl: number
  kg_sg: number
}

/** Summen je Kategorie (nur Kategorien mit Verkäufen, in fester Reihenfolge) */
export function summeJeKategorie(zeilen: Tierverkauf[]): VerkaufSumme[] {
  return VERKAUF_KATEGORIEN.map((kategorie) => {
    const l = zeilen.filter((v) => v.kategorie === kategorie)
    return { kategorie, anzahl: l.reduce((a, v) => a + (pos(v.anzahl) ? v.anzahl : 0), 0), kg_sg: l.reduce((a, v) => a + sgZeile(v), 0) }
  }).filter((x) => x.anzahl > 0 || x.kg_sg > 0)
}

export const summeKgSg = (zeilen: Tierverkauf[]) => zeilen.reduce((a, v) => a + sgZeile(v), 0)

/** kg Schlachtgewicht je ha; null ohne Fläche */
export function kgJeHa(kg: number, flaecheHa: number | null): number | null {
  return pos(flaecheHa) ? kg / flaecheHa : null
}
/** kg Schlachtgewicht je Muttertier; null ohne Tiere */
export function kgJeTier(kg: number, tiere: number | null): number | null {
  return pos(tiere) ? kg / tiere : null
}

/** Futterfläche des Jahres in ha: Parzellen der Kategorie «Futterfläche» (wie überall im Journal) */
export function futterflaecheHa(s: Store, jahr: number): number | null {
  const a = s.rows('parcels').filter((p) => p.season_year === jahr && p.category === 'futter').reduce((x, p) => x + (p.area_a ?? 0), 0)
  return a > 0 ? a / 100 : null
}

export interface VerkaufKennzahlen {
  zeilen: Tierverkauf[]
  je_kategorie: VerkaufSumme[]
  tiere: number
  kg_sg: number
  flaeche_ha: number | null
  kg_sg_ha: number | null
  muttertiere: number | null
  kg_sg_muttertier: number | null
  erloes_chf: number | null
}

export function verkaufKennzahlen(s: Store, jahr: number): VerkaufKennzahlen {
  const zeilen = verkaeufeJahr(s, jahr)
  const kg = summeKgSg(zeilen)
  const flaeche = futterflaecheHa(s, jahr)
  const mutter = kueheLautHerden(s, saisonLesen(s, jahr))
  const erloes = zeilen.filter((v) => pos(v.erloes_chf)).reduce((a, v) => a + (v.erloes_chf as number), 0)
  return {
    zeilen,
    je_kategorie: summeJeKategorie(zeilen),
    tiere: zeilen.reduce((a, v) => a + (pos(v.anzahl) ? v.anzahl : 0), 0),
    kg_sg: kg,
    flaeche_ha: flaeche,
    kg_sg_ha: kgJeHa(kg, flaeche),
    muttertiere: mutter,
    kg_sg_muttertier: kgJeTier(kg, mutter),
    erloes_chf: erloes > 0 ? erloes : null,
  }
}

/** Neue oder geänderte Zeile speichern (id gesetzt = ändern) */
export function verkaufSpeichern(s: Store, v: Omit<Tierverkauf, 'id' | 'updated_at' | 'deleted_at'> & { id?: string }): string {
  const id = v.id ?? crypto.randomUUID()
  s.put('tierverkaeufe', { ...v, id, ausbeute_pct: v.gewicht_art === 'lg' ? v.ausbeute_pct : null })
  return id
}

/** Eine Verkaufszeile, fertig aufbereitet für Auswertung, CSV und Druck (0.50) */
export interface VerkaufZeile {
  verkauf: Tierverkauf
  datum: string
  /** Name der Herde; «ohne Herde» bei fehlender oder gelöschter Herde */
  herde: string
  kategorie: VerkaufKategorie
  kategorie_text: string
  anzahl: number | null
  /** Gewicht je Tier wie erfasst (SG oder LG), null ohne Gewicht */
  gewicht_kg: number | null
  gewicht_art: 'sg' | 'lg'
  /** Ausbeute in %, nur bei Lebendgewicht (eigener Wert oder Richtwert), sonst null */
  ausbeute_pct: number | null
  kg_sg: number
  erloes_chf: number | null
  notes: string
}

export const OHNE_HERDE = 'ohne Herde'

/** Zeilen des Jahres nach Datum, mit Herdenname und kg SG je Zeile */
export function verkaufZeilen(s: Store, jahr: number): VerkaufZeile[] {
  const herden = new Map(s.rows('herden').map((h) => [h.id, h.name]))
  return verkaeufeJahr(s, jahr).map((v) => ({
    verkauf: v,
    datum: v.datum,
    herde: (v.herde_id && herden.get(v.herde_id)) || OHNE_HERDE,
    kategorie: v.kategorie,
    kategorie_text: VERKAUF_LABEL[v.kategorie],
    anzahl: v.anzahl,
    gewicht_kg: pos(v.gewicht_kg) ? v.gewicht_kg : null,
    gewicht_art: v.gewicht_art,
    ausbeute_pct: v.gewicht_art === 'lg' ? ausbeuteVon(v) : null,
    kg_sg: sgZeile(v),
    erloes_chf: pos(v.erloes_chf) ? v.erloes_chf : null,
    notes: v.notes ?? '',
  }))
}

/** Mindestens ein Verkauf mit Lebendgewicht (dann ist das Schlachtgewicht aus der Ausbeute gerechnet) */
export const hatLebendgewicht = (z: VerkaufZeile[]) => z.some((x) => x.gewicht_art === 'lg' && x.gewicht_kg != null)

/** Hinweis zu Schlachtgewicht und Ausbeute (Auswertung und Druck) */
export const HINWEIS_LEBENDGEWICHT =
  'Bei Lebendgewicht (LG) ist das Schlachtgewicht (SG) aus der Ausbeute gerechnet: Richtwert des Journals, eine Annahme, je Verkauf änderbar.'
/** Hinweis zur Bezugsgrösse (wie auf «Weideleistung») */
export const HINWEIS_BEZUG = 'Verkauftes Fleisch des ganzen Jahres je ha Futterfläche, nicht der Zuwachs auf der Weide.'

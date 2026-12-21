// Jahresvergleich (seit 0.60): Kennzahlen je Saison über mehrere Jahre, aus den Journal-Daten gerechnet (Weideleistung,
// Weidewochen, Ernte, Niederschlag). Keine neue Rechnung: die Werte kommen aus `saisonAuswerten`, `saisonKennzahlen`,
// `ernteUebersicht` und `jahresvergleich` (weideAuswertung.ts). Hier stehen nur das Zusammenstellen, der Vergleich mit dem
// Mittel der Vorjahre, die Wochenkurven, die Kennzeichnung ergänzter Werte und die CSV.
import type { Store } from '../db/store'
import { ernteUebersicht, ERNTE_TYPEN } from './ernte'
import { jahresvergleich, kalenderwoche, saisonKennzahlen } from './weideAuswertung'
import { saisonAuswerten, saisonLesen, weideende } from './weideleistung'

export type KennzahlKey =
  | 'weidetage'
  | 'weidestunden'
  | 'weideflaeche'
  | 'weideanteil'
  | 'milch_weide'
  | 'weideleistung'
  | 'ecm_kuh'
  | 'kraftfutter_kuh'
  | 'kraftfutter_kg_ecm'
  | 'niederschlag'
  | 'schnitte'
  | 'ertrag'

export interface KennzahlDef {
  key: KennzahlKey
  label: string
  einheit: string
  stellen: number
  /** Summe der Saison: bei einer laufenden Saison nicht mit ganzen Vorjahren vergleichbar */
  summe: boolean
  /** eine Zeile für Bäuerinnen und Bauern */
  erklaerung: string
}

export const KENNZAHLEN: KennzahlDef[] = [
  { key: 'weidetage', label: 'Weidetage', einheit: 'Tage', stellen: 0, summe: true, erklaerung: 'Tage, an denen die Kühe auf die Weide durften (auch nur tagsüber). Aus den abgeschlossenen Weidewochen.' },
  { key: 'weidestunden', label: 'Weidestunden', einheit: 'h je Weidetag', stellen: 1, summe: false, erklaerung: 'Wie lange die Kühe an einem Weidetag draussen waren (Mittel, gewichtet nach Weidetagen). Etwa 10 h heisst Tagweide, über 20 h Tag und Nacht.' },
  { key: 'weideflaeche', label: 'Weidefläche', einheit: 'ha', stellen: 1, summe: false, erklaerung: 'Fläche, die den Kühen in der Woche zur Verfügung stand (Mittel, gewichtet nach Weidetagen).' },
  { key: 'weideanteil', label: 'Weideanteil an der Ration', einheit: '%', stellen: 0, summe: false, erklaerung: 'Anteil des Energiebedarfs der Kühe, den die Weide deckt: Bedarf minus Stallfutter, Anteilsmethode wie in der Weideleistung (Agroscope-Kennwerte).' },
  { key: 'milch_weide', label: 'Milch aus Weide', einheit: 't ECM', stellen: 0, summe: true, erklaerung: 'Energiekorrigierte Milch (ECM), die aus dem Weidefutter entstanden ist: Weideanteil mal Milchleistung, über die Saison summiert.' },
  { key: 'weideleistung', label: 'Weideleistung', einheit: 'kg ECM je ha', stellen: 0, summe: true, erklaerung: 'Milch aus Weide je Hektare Weidefläche, aufsummiert über die ganze Saison seit Weidebeginn (nur Kühe).' },
  { key: 'ecm_kuh', label: 'ECM je Kuh und Tag', einheit: 'kg', stellen: 1, summe: false, erklaerung: 'Milchleistung einer melkenden Kuh, auf 4 % Fett und 3,3 % Eiweiss umgerechnet; Mittel der Weidetage.' },
  { key: 'kraftfutter_kuh', label: 'Kraftfutter je Kuh', einheit: 'kg je Tag', stellen: 2, summe: false, erklaerung: 'Kraftfutter aus der Stallration einer Kuh, Mittel der Weidetage (Frischsubstanz).' },
  { key: 'kraftfutter_kg_ecm', label: 'Kraftfutter je kg Milch', einheit: 'g je kg ECM', stellen: 0, summe: false, erklaerung: 'Gramm Kraftfutter für ein Kilogramm ECM; je tiefer, desto mehr Milch kommt vom Grundfutter.' },
  { key: 'niederschlag', label: 'Niederschlag der Saison', einheit: 'mm', stellen: 0, summe: true, erklaerung: 'Regen und Schnee in den abgeschlossenen Weidewochen: eigene Messung, sonst MeteoSchweiz-Gitter über graswachstum.ch.' },
  { key: 'schnitte', label: 'Schnitte je Parzelle', einheit: 'Stück', stellen: 1, summe: true, erklaerung: 'Wie oft eine gemähte Parzelle im Jahr im Mittel geschnitten wurde (Eingrasen, Silage, Heu); nur Parzellen mit Schnitt.' },
  { key: 'ertrag', label: 'Ertrag', einheit: 'dt TS je ha', stellen: 1, summe: true, erklaerung: 'Trockensubstanz aller Schnitte je Hektare der geernteten Parzellen (nur Schnitte mit Ertrag und TS-Gehalt).' },
]

export const kennzahlDef = (k: KennzahlKey): KennzahlDef => KENNZAHLEN.find((d) => d.key === k)!

/** Kennzahlen, die sich als Wochenkurve zeigen lassen */
export type KurveKey = 'weideanteil' | 'ecm_kuh' | 'weideleistung_tag'
export const KURVEN: { key: KurveKey; label: string; einheit: string; stellen: number }[] = [
  { key: 'weideanteil', label: 'Weideanteil an der Ration', einheit: '%', stellen: 0 },
  { key: 'ecm_kuh', label: 'ECM je Kuh und Tag', einheit: 'kg', stellen: 1 },
  { key: 'weideleistung_tag', label: 'Weideleistung je Tag', einheit: 'kg ECM je ha', stellen: 0 },
]

export interface JahresWerte {
  jahr: number
  /** Saison läuft noch: Summen gelten bis heute, Vergleich der Summen entfällt */
  laufend: boolean
  wochen: number
  werte: Record<KennzahlKey, number | null>
  /** Wert beruht ganz oder teilweise auf ergänzten (erfundenen) Angaben, gekennzeichnet in den Notizen (Demo-Betriebe) */
  ergaenzt: Partial<Record<KennzahlKey, boolean>>
  /** Herkunft des Niederschlags: Journal oder (Demo) Excel-Zusatzdatei */
  niederschlag_quelle: 'journal' | 'zusatz' | null
}

export const ERGAENZT_MUSTER = /erg(ä|ae)nzt|erfunden/i

/** Gewichtetes Mittel; null ohne Gewicht */
function gewMittel(l: { v: number; g: number }[]): number | null {
  const g = l.reduce((a, x) => a + x.g, 0)
  return g > 0 ? l.reduce((a, x) => a + x.v * x.g, 0) / g : null
}

/** Werte einer Saison aus dem Journal (ohne Zusatzdatei). `heuteJahr`: ab diesem Jahr gilt eine Saison als laufend. */
export function jahresWerte(s: Store, jahr: number, heuteJahr: number, regenMm: number | null = null): JahresWerte {
  const zeilen = saisonAuswerten(s, jahr)
  const k = saisonKennzahlen(s, jahr, zeilen)
  const stunden: { v: number; g: number }[] = []
  const flaeche: { v: number; g: number }[] = []
  let weideKg = 0
  let hatWeideKg = false
  let stundenErg = false
  let flaecheErg = false
  for (const { woche: w, ergebnis: e } of zeilen) {
    if (w.weidestunden != null) stunden.push({ v: w.weidestunden, g: w.weidetage })
    if (w.flaeche_a != null && w.flaeche_a > 0) flaeche.push({ v: w.flaeche_a / 100, g: w.weidetage })
    if (e.ecm_weide != null) {
      weideKg += e.ecm_weide * w.weidetage
      hatWeideKg = true
    }
    if (w.notes && /Weidestunden[^.]*(erg(ä|ae)nzt|erfunden)/i.test(w.notes)) stundenErg = true
    if (w.notes && /Weidefl(ä|ae)che[^.]*erg(ä|ae)nzt/i.test(w.notes)) flaecheErg = true
  }
  const ernte = ernteUebersicht(s, jahr)
  const mitErtrag = ernte.parzellen.filter((p) => p.summe.kg_ts > 0 && p.ha)
  const haErtrag = mitErtrag.reduce((a, p) => a + (p.ha ?? 0), 0)
  const kgTs = mitErtrag.reduce((a, p) => a + p.summe.kg_ts, 0)
  const schnitte = ernte.parzellen.length ? ernte.saison.schnitte / ernte.parzellen.length : 0
  const ernteErg = s.rows('usage_entries').some((u) => ERNTE_TYPEN.has(u.usage_type) && u.entry_date.startsWith(`${jahr}-`) && !!u.notes && ERGAENZT_MUSTER.test(u.notes))
  const hatWochen = zeilen.length > 0
  const anteil = k.weideanteil != null ? k.weideanteil * 100 : null
  const werte: Record<KennzahlKey, number | null> = {
    weidetage: hatWochen ? k.weidetage : null,
    weidestunden: gewMittel(stunden),
    weideflaeche: gewMittel(flaeche),
    weideanteil: anteil,
    milch_weide: hatWeideKg ? weideKg / 1000 : null,
    weideleistung: hatWochen && k.ecm_ha_kuehe > 0 ? k.ecm_ha_kuehe : null,
    ecm_kuh: k.ecm_kuh,
    kraftfutter_kuh: k.kraftfutter_kg_kuh_tag,
    kraftfutter_kg_ecm: k.kraftfutter_g_je_kg_ecm,
    niederschlag: regenMm,
    schnitte: schnitte > 0 ? schnitte : null,
    ertrag: haErtrag > 0 ? kgTs / haErtrag / 100 : null,
  }
  return {
    jahr,
    // das Jahr gilt bis zum Jahresende als laufend, ausser das Weideende ist eingetragen
    laufend: jahr >= heuteJahr && weideende(s, jahr, saisonLesen(s, jahr)).quelle !== 'eingetragen',
    wochen: zeilen.length,
    werte,
    ergaenzt: { weidestunden: stundenErg, weideflaeche: flaecheErg, schnitte: ernteErg, ertrag: ernteErg },
    niederschlag_quelle: regenMm != null ? 'journal' : null,
  }
}

/** Alle Saisons mit abgeschlossenen Weidewochen, älteste zuerst (Achse der Diagramme) */
export function alleJahre(s: Store, heute: string): JahresWerte[] {
  const heuteJahr = Number(heute.slice(0, 4))
  return jahresvergleich(s)
    .map((j) => jahresWerte(s, j.jahr, heuteJahr, j.regen_mm))
    .sort((a, b) => a.jahr - b.jahr)
}

export type VergleichArt = 'ok' | 'ohne_wert' | 'keine_vorjahre' | 'laufend_summe'

export interface Vergleich {
  art: VergleichArt
  wert: number | null
  /** Mittel der Vorjahre (ohne laufende Saisons, nur Jahre mit Wert) */
  mittel: number | null
  diff: number | null
  /** Anzahl Vorjahre im Mittel */
  n: number
  von: number | null
  bis: number | null
  /** Richtung nach Rundung auf die gezeigten Stellen: ▲, ▼ oder gleich */
  richtung: 'hoch' | 'tief' | 'gleich' | null
}

/** Vergleich einer Kennzahl in der Saison `jahr` mit dem Mittel der früheren, abgeschlossenen Saisons */
export function vergleich(jahre: JahresWerte[], jahr: number, key: KennzahlKey): Vergleich {
  const d = kennzahlDef(key)
  const jetzt = jahre.find((j) => j.jahr === jahr)
  const wert = jetzt?.werte[key] ?? null
  const leer = (art: VergleichArt): Vergleich => ({ art, wert, mittel: null, diff: null, n: 0, von: null, bis: null, richtung: null })
  if (wert == null) return leer('ohne_wert')
  if (jetzt?.laufend && d.summe) return leer('laufend_summe')
  const vor = jahre.filter((j) => j.jahr < jahr && !j.laufend && j.werte[key] != null)
  if (!vor.length) return leer('keine_vorjahre')
  const mittel = vor.reduce((a, j) => a + (j.werte[key] as number), 0) / vor.length
  const f = Math.pow(10, d.stellen)
  const diff = Math.round(wert * f) / f - Math.round(mittel * f) / f
  return {
    art: 'ok',
    wert,
    mittel,
    diff: Math.round(diff * f) / f,
    n: vor.length,
    von: vor[0].jahr,
    bis: vor[vor.length - 1].jahr,
    richtung: Math.abs(diff) < 0.5 / f ? 'gleich' : diff > 0 ? 'hoch' : 'tief',
  }
}

/** Hinweis statt Vergleich, wenn der Betrieb nur eine (abgeschlossene) Saison hat; sonst null */
export function einzelsaisonHinweis(jahre: JahresWerte[]): string | null {
  if (jahre.length >= 2) return null
  if (jahre.length === 0) return 'Noch keine abgeschlossene Weidewoche. Der Jahresvergleich beginnt mit der ersten Saison.'
  return `Bisher gibt es nur die Saison ${jahre[0].jahr}. Ab der zweiten Saison zeigt der Jahresvergleich Pfeile und das Mittel der Vorjahre.`
}

export interface KurvenPunkt {
  kw: number
  wert: number | null
}

/** Wochenkurve einer Saison je Kalenderwoche (abgeschlossene Wochen) */
export function wochenKurve(s: Store, jahr: number, key: KurveKey): KurvenPunkt[] {
  const aus = new Map<number, number | null>()
  for (const { woche: w, ergebnis: e } of saisonAuswerten(s, jahr)) {
    const v = key === 'weideanteil' ? (e.weideanteil != null ? e.weideanteil * 100 : null) : key === 'ecm_kuh' ? e.ecm_kuh : e.ecm_ha_tag_kuehe
    aus.set(kalenderwoche(w.bis), v != null && Number.isFinite(v) ? v : null)
  }
  return [...aus].sort((a, b) => a[0] - b[0]).map(([kw, wert]) => ({ kw, wert }))
}

/** Wochenkurven aller Saisons: je Jahr eine Reihe über die Kalenderwochen 1–53 (null = keine Woche) */
export function wochenKurven(s: Store, jahre: number[], key: KurveKey): { jahr: number; werte: (number | null)[] }[] {
  return jahre.map((jahr) => {
    const werte: (number | null)[] = Array(53).fill(null)
    for (const p of wochenKurve(s, jahr, key)) if (p.kw >= 1 && p.kw <= 53) werte[p.kw - 1] = p.wert
    return { jahr, werte }
  })
}

/** Band (kleinster und grösster Wert) der übrigen Jahre je Kalenderwoche; null, wo weniger als zwei Jahre einen Wert haben */
export function band(reihen: (number | null)[][]): { min: number | null; max: number | null }[] {
  const n = Math.max(0, ...reihen.map((r) => r.length))
  return Array.from({ length: n }, (_, i) => {
    const l = reihen.map((r) => r[i]).filter((v): v is number => v != null && Number.isFinite(v))
    return l.length >= 2 ? { min: Math.min(...l), max: Math.max(...l) } : { min: null, max: null }
  })
}

const zahl = (v: number | null | undefined, stellen: number) => (v == null || !Number.isFinite(v) ? '' : v.toFixed(stellen).replace('.', ','))

/** CSV (Semikolon, Dezimalkomma): eine Zeile je Saison, dazu je Kennzahl mit ergänzten Werten eine Spalte «… ergänzt» (ja/nein) */
export function jahresvergleichCsv(jahre: JahresWerte[]): string {
  const kopf = ['Saison', 'Status', 'Weidewochen', ...KENNZAHLEN.map((d) => `${d.label} (${d.einheit})`), 'Niederschlag Quelle', 'ergänzte Angaben']
  const out = [kopf.join(';')]
  for (const j of [...jahre].sort((a, b) => b.jahr - a.jahr)) {
    const erg = KENNZAHLEN.filter((d) => j.ergaenzt[d.key]).map((d) => d.label)
    out.push(
      [
        j.jahr,
        j.laufend ? 'laufend' : 'abgeschlossen',
        j.wochen,
        ...KENNZAHLEN.map((d) => zahl(j.werte[d.key], d.stellen)),
        j.niederschlag_quelle === 'journal' ? 'Journal' : j.niederschlag_quelle === 'zusatz' ? 'Excel des Betriebs' : '',
        erg.length ? `ergänzt, erfunden: ${erg.join(', ')}` : '',
      ].join(';'),
    )
  }
  return out.join('\r\n') + '\r\n'
}

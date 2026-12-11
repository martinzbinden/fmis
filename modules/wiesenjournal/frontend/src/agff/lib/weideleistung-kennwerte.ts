// Kennwerte der Weideleistung mit Quelle (docs/konzept-weideleistung.md, Abschnitt 2.2). Werte mit `zuPruefen` sind nicht
// sicher belegt und werden unter «Wie gerechnet?» als «zu prüfen» angezeigt. Wer einen Wert ändert, ändert ihn hier und
// in der Tabelle im Konzept.

import type { AnimalCategory, FutterGruppe, FutterQuelle } from '../types'

export interface Kennwert {
  text: string
  quelle: string
  /** gesetzt, wenn der Wert nicht sicher belegt ist: was zu prüfen ist */
  zuPruefen?: string
}

const GB7 = 'Agroscope, Grünes Buch Kap. 7 (Milchkuh, 2021)'

/** MJ NEL je kg ECM (4 % Fett, 3.2 % Protein, 4.8 % Laktose) – Grünes Buch Kap. 7, Tab. 7.1; Kap. 2 */
export const MJ_JE_KG_ECM = 3.14

/** Energiegehalt der Milch (MJ NEL/kg) aus Fett, Protein, Laktose in %: Tab. 7.1, Fussnote 1 (0.038·RL + 0.024·RP +
 * 0.017·LAC in g je kg Milch). */
export const MILCH_FAKTOR = { fett: 0.38, protein: 0.24, laktose: 0.17 } as const

/** Laktose, wenn keine gemessen ist (Bezugsmilch Tab. 7.1) */
export const LAKTOSE_STANDARD = 4.8

/** Erhaltungsbedarf der Milchkuh: 0.293 MJ NEL je kg LG^0.75 (Tab. 7.1) */
export const ERHALTUNG_KUH_JE_LG075 = 0.293

/** Bezugskuh der Agroscope-Tabellen (Tab. 7.2) */
export const LG_KUH_STANDARD = 650

/** Weidesysteme der Tab. 7.9 */
export type Weidesystem = 'umtrieb' | 'kurzrasen' | 'extensiv'

export const WEIDESYSTEM_LABEL: Record<Weidesystem, string> = {
  umtrieb: 'Umtriebsweide (intensiv)',
  kurzrasen: 'Kurzrasenweide (intensiv)',
  extensiv: 'Extensivweide (auch Alpweide)',
}

/** Tab. 7.9: Zuschläge (%) zum Erhaltungsbedarf nach Distanz zu den Weiden (4-mal täglich, Höhenmeter 10-fach). */
export const ZUSCHLAG_DISTANZEN = [100, 200, 400, 800, 1000] as const
export const ZUSCHLAG_TABELLE: Record<Weidesystem, readonly number[]> = {
  umtrieb: [10, 15, 20, 30, 35],
  kurzrasen: [15, 20, 25, 35, 40],
  extensiv: [25, 30, 35, 45, 50],
}

/** Mit dem vollen Zuschlag gerechnet ab so vielen Weidestunden je Tag, darunter anteilig (Annahme, zu prüfen). */
export const ZUSCHLAG_VOLL_AB_STUNDEN = 12

/**
 * Zuschlag (%) nach Tab. 7.9. Massgebend ist die Distanz plus 10 × Höhenunterschied. Zwischen den Spalten wird linear
 * gemittelt, unter 100 m gilt die erste und über 1000 m die letzte Spalte.
 */
export function weidezuschlagPct(system: Weidesystem, distanzM: number, hoehenM = 0): number {
  const d = Math.max(0, distanzM) + 10 * Math.max(0, hoehenM)
  const werte = ZUSCHLAG_TABELLE[system]
  const ds = ZUSCHLAG_DISTANZEN
  if (d <= ds[0]) return werte[0]
  for (let i = 1; i < ds.length; i++) {
    if (d <= ds[i]) return Math.round(werte[i - 1] + ((werte[i] - werte[i - 1]) * (d - ds[i - 1])) / (ds[i] - ds[i - 1]))
  }
  return werte[werte.length - 1]
}

// ---------- Tierarten der Weidegruppe (Etappe 10, «andere Wiederkäuer», Betrieb 22.11.2026) ----------

/** Tierart der Weidegruppe einer Saison. Milchmodus: Milch wird erfasst; sonst nur Energie (MJ NEL) je ha. */
export type Tierart = 'milchkuehe' | 'mutterkuehe' | 'milchschafe' | 'schafe' | 'milchziegen' | 'ziegen'

export interface TierartKennwerte {
  label: string
  /** Mehrzahl für Texte («20 Kühe») */
  tiere: string
  /** Kategorie der Herden im Journal (Ziegen laufen unter «Schafe», es gibt keine eigene Kategorie) */
  kategorie: AnimalCategory
  milch: boolean
  /** Einheit der Milch: ECM nur bei Kühen; Schaf- und Ziegenmilch als kg Milch */
  einheit: 'kg ECM' | 'kg Milch' | null
  lg: number
  /** Erhaltung MJ NEL je kg LG^0.75 */
  erhaltung: number
  /** Zuschlag Weide (%) zur Erhaltung; null = nach Weidesystem und Weg (Tab. 7.9, nur Milchkühe) */
  zuschlagPct: number | null
  /** Produktion je Tier und Tag ohne Milchmessung (MJ NEL), z.B. säugende Mutterkuh */
  produktionMj: number
  /** Energie der Milch (MJ NEL/kg) aus Fett, Eiweiss, Laktose in % */
  milchEnergie?: (fett: number, eiweiss: number, laktose: number | null) => number
  grenzen?: { milchMin: number; milchMax: number; fettMin: number; fettMax: number; eiweissMin: number; eiweissMax: number }
  kennwerte: Kennwert[]
}

const GB8 = 'Agroscope, Grünes Buch Kap. 8 (Mutterkuh, 2015)'
const GB11 = 'Agroscope, Grünes Buch Kap. 11 (Schaf)'
const GB12 = 'Agroscope, Grünes Buch Kap. 12 (Ziege, 2014)'

/** Schafmilch: 4.13 MJ NEL/kg bei 58 g Fett/kg bis 5.64 MJ bei 75 g/kg (Kap. 11.1.3), dazwischen linear – abgeleitet */
const schafmilch = (fett: number) => 4.13 + ((fett * 10 - 58) * (5.64 - 4.13)) / (75 - 58)
/** Ziegenmilch: 2.97 + 0.047 · (Fett g/kg − 40) MJ NEL/kg (Kap. 12, Sauvant und Morand-Fehr 1991) */
const ziegenmilch = (fett: number) => 2.97 + 0.047 * (fett * 10 - 40)

export const TIERARTEN: Record<Tierart, TierartKennwerte> = {
  milchkuehe: {
    label: 'Milchkühe', tiere: 'Kühe', kategorie: 'kuehe', milch: true, einheit: 'kg ECM', lg: 650, erhaltung: 0.293, zuschlagPct: null, produktionMj: 0,
    milchEnergie: (f, e, l) => MILCH_FAKTOR.fett * f + MILCH_FAKTOR.protein * e + MILCH_FAKTOR.laktose * (l ?? LAKTOSE_STANDARD),
    kennwerte: [],
  },
  mutterkuehe: {
    label: 'Mutterkühe (mit Kalb)', tiere: 'Mutterkühe', kategorie: 'kuehe', milch: false, einheit: null, lg: 650, erhaltung: 0.293, zuschlagPct: 17.5, produktionMj: 31.5,
    kennwerte: [
      { text: 'Mutterkuh 650 kg: Erhaltung 37.5 MJ NEL, laktierend (2. Monat und später, 9–11 kg Milch) 69 MJ NEL → Milch 31.5 MJ je Tag', quelle: `${GB8}, Tab. 8.1`, zuPruefen: '1. Laktationsmonat 62 MJ, Galtzeit tiefer; gerechnet wird mit dem 2. Monat für die ganze Saison' },
      { text: 'Weidegang: Erhaltung + 15–20 % (gerechnet 17.5 %)', quelle: `${GB8}, Kap. 8.1.1` },
      { text: 'Kälber als eigene Herde mit Richtwert (Aufzucht, Kap. 6)', quelle: 'Agroscope, Grünes Buch Kap. 6', zuPruefen: 'Mutterkuhkälber nach Kap. 8.1.2' },
    ],
  },
  milchschafe: {
    label: 'Milchschafe', tiere: 'Schafe', kategorie: 'schafe', milch: true, einheit: 'kg Milch', lg: 70, erhaltung: 0.228, zuschlagPct: 25, produktionMj: 0,
    milchEnergie: (f) => schafmilch(f),
    grenzen: { milchMin: 0.3, milchMax: 4, fettMin: 4, fettMax: 10, eiweissMin: 3.5, eiweissMax: 7 },
    kennwerte: [
      { text: 'Schaf: Erhaltung 0.228 MJ NEL · LG^0.75, bei Weide +25 %', quelle: `${GB11}, Kap. 11.1.1` },
      { text: 'Schafmilch 4.1–5.6 MJ NEL/kg je nach Fett (58–75 g/kg), dazwischen linear', quelle: `${GB11}, Kap. 11.1.3, Tab. 11.1`, zuPruefen: 'lineare Zwischenwerte abgeleitet, ausserhalb 58–75 g/kg extrapoliert' },
      { text: 'Lebendgewicht Vorgabe 70 kg', quelle: 'Annahme', zuPruefen: 'Rasse (z.B. Ostfriesisches Milchschaf) eintragen' },
    ],
  },
  schafe: {
    label: 'Schafe (Fleisch, Mutterschafe)', tiere: 'Schafe', kategorie: 'schafe', milch: false, einheit: null, lg: 70, erhaltung: 0.228, zuschlagPct: 25, produktionMj: 0,
    kennwerte: [
      { text: 'Schaf: Erhaltung 0.228 MJ NEL · LG^0.75, bei Weide +25 %', quelle: `${GB11}, Kap. 11.1.1` },
      { text: 'Trächtigkeit und Säugen nicht eingerechnet (nur Erhaltung)', quelle: `${GB11}, Tab. 11.1`, zuPruefen: '4./5. Trächtigkeitsmonat +16–82 %, Laktation 4.1–5.6 MJ je kg Milch – Weideleistung damit eher unterschätzt' },
    ],
  },
  milchziegen: {
    label: 'Milchziegen', tiere: 'Ziegen', kategorie: 'schafe', milch: true, einheit: 'kg Milch', lg: 60, erhaltung: 0.268, zuschlagPct: 30, produktionMj: 0,
    milchEnergie: (f) => ziegenmilch(f),
    grenzen: { milchMin: 0.5, milchMax: 6, fettMin: 2.5, fettMax: 6, eiweissMin: 2.5, eiweissMax: 4.5 },
    kennwerte: [
      { text: 'Ziege: Erhaltung 0.268 MJ NEL · LG^0.75', quelle: `${GB12}, Kap. 12.1` },
      { text: 'Weide: Erhaltung + 20–50 % (gerechnet 30 %)', quelle: `${GB12}, Kap. 12.1`, zuPruefen: 'im steilen Gelände mehr; eigenen Wert in der Einrichtung' },
      { text: 'Ziegenmilch: 2.97 + 0.047 · (Fett g/kg − 40) MJ NEL/kg', quelle: `${GB12} (Sauvant und Morand-Fehr 1991)` },
      { text: 'Lebendgewicht Vorgabe 60 kg (Referenzziege Agroscope)', quelle: 'Agroscope, Agrarforschung Schweiz 2025', zuPruefen: 'Rasse eintragen' },
    ],
  },
  ziegen: {
    label: 'Ziegen (ohne Milch)', tiere: 'Ziegen', kategorie: 'schafe', milch: false, einheit: null, lg: 60, erhaltung: 0.268, zuschlagPct: 30, produktionMj: 0,
    kennwerte: [
      { text: 'Ziege: Erhaltung 0.268 MJ NEL · LG^0.75, Weide + 20–50 % (gerechnet 30 %)', quelle: `${GB12}, Kap. 12.1`, zuPruefen: 'Zuschlag je nach Gelände' },
      { text: 'Trächtigkeit und Säugen nicht eingerechnet (nur Erhaltung)', quelle: GB12, zuPruefen: '4./5. Trächtigkeitsmonat +13/+25 %' },
    ],
  },
}

export const TIERARTEN_REIHE: Tierart[] = ['milchkuehe', 'mutterkuehe', 'milchschafe', 'schafe', 'milchziegen', 'ziegen']

/** Richtwerte für übrige Herden auf der Kuhweide (MJ NEL je Tier und Tag), überschreibbar je Herde (`bedarf_mj`). */
export const BEDARF_UEBRIGE: Record<AnimalCategory, { mj: number; text: string; quelle: string; zuPruefen?: string }> = {
  kuehe: {
    mj: 37.7,
    text: 'Kühe, die nicht als Milchkühe gewählt sind: nur Erhaltung einer 650-kg-Kuh',
    quelle: `${GB7}, Tab. 7.1`,
    zuPruefen: 'z.B. Mutterkühe mit Kalb: Bedarf für Milch fehlt (Kapitel Mutterkuh)',
  },
  galtkuehe: { mj: 48.7, text: 'Galtkuh 650 kg, 33.–38. Trächtigkeitswoche', quelle: `${GB7}, Tab. 7.2` },
  rinder: { mj: 40.0, text: 'Aufzuchtrind 400 kg, 700 g Tageszuwachs', quelle: 'Agroscope, Grünes Buch Kap. 6, Tab. 6.1' },
  kaelber: { mj: 20.9, text: 'Kalb 150 kg, 700 g Tageszuwachs', quelle: 'Agroscope, Grünes Buch Kap. 6, Tab. 6.1' },
  schafe: {
    // 0.228 · 70^0.75 · 1.25 = 6.9
    mj: 6.9,
    text: 'Schaf 70 kg: Erhaltung 0.228 MJ NEL · LG^0.75, +25 % bei Weide',
    quelle: 'Agroscope, Grünes Buch Kap. 11.1.1',
    zuPruefen: 'nur Erhaltung; Trächtigkeit, Laktation und Lämmer fehlen (Tabellen Kap. 11)',
  },
  legehennen: { mj: 0, text: 'Legehennen zählen nicht (fressen kaum Gras)', quelle: '–' },
}

/** Energie von Schnittgut für die Flächenproduktivität (MJ NEL je kg TS), nur für Erträge in dt TS. Richtwert für
 * Wiesenfutter (Heu/Silage 1.–2. Aufwuchs, Stadium 3: 5.1–6.2 MJ, Agroscope-Tabellen); Verluste nicht abgezogen (LWK NRW rechnet
 * pauschal 20 %) – zu prüfen. */
export const NEL_SCHNITTGUT = 5.5

/** Alle Kennwerte für «Wie gerechnet?» (Reihenfolge der Anzeige). */
export const KENNWERTE: Kennwert[] = [
  { text: 'Anteilsmethode: Milch nach dem Anteil der Weide an der Energiebedarfsdeckung', quelle: 'Leisen et al. 2013; LWK NRW (Berendonk et al.)' },
  { text: `Energie für Milchbildung ${MJ_JE_KG_ECM} MJ NEL je kg ECM`, quelle: `${GB7}, Tab. 7.1` },
  {
    text: 'Energiegehalt der Milch = 0.38 · Fett % + 0.24 · Protein % + 0.17 · Laktose % (MJ NEL/kg); ohne Messung 4.8 % Laktose',
    quelle: `${GB7}, Tab. 7.1, Fussnote 1`,
    zuPruefen: 'Bezugsmilch (4.0 / 3.2 / 4.8 %) ergibt 3.10 statt 3.14 MJ; ob «Eiweiss» der Milchprüfung dem Rohprotein der Formel entspricht',
  },
  { text: 'Erhaltung Milchkuh 0.293 MJ NEL · LG^0.75 (650 kg: 37.7 MJ)', quelle: `${GB7}, Tab. 7.1` },
  { text: 'Zuschlag zur Erhaltung bei Weide nach Weidesystem und Weg (10–50 %)', quelle: `${GB7}, Tab. 7.9` },
  {
    text: `Voller Zuschlag ab ${ZUSCHLAG_VOLL_AB_STUNDEN} Weidestunden je Tag, darunter anteilig`,
    quelle: 'Annahme',
    zuPruefen: 'Tab. 7.9 sagt nichts über kürzere Weidezeiten',
  },
  ...Object.values(BEDARF_UEBRIGE)
    .filter((b) => b.mj > 0)
    .map((b) => ({ text: `${b.text}: ${b.mj} MJ NEL je Tier und Tag`, quelle: b.quelle, zuPruefen: b.zuPruefen })),
  {
    text: `Leistung je Parzelle: Weideenergie der Woche nach Kuhtagen bzw. Tiertagen verteilt; Schnitte mit Ertrag in dt TS mit ${NEL_SCHNITTGUT} MJ NEL je kg TS`,
    quelle: 'eigene Verteilung; Richtwert nach Agroscope-Tabellen (Heu/Silage)',
    zuPruefen: 'Richtwert für Schnittgut, ohne Verluste (LWK NRW: pauschal 20 %)',
  },
  { text: 'Übrige Herden als Milch: mit derselben Milch je MJ wie die Kühe der Woche', quelle: 'wie Excel-Vorlage (Weidemonitoring), nachvollziehbar gerechnet' },
]


/** Grenzen der Plausibilitätsprüfungen (Konzept 4.3): Vorschläge, mit Beratung abzustimmen. */
export const GRENZEN = {
  ecmKuhMin: 8,
  ecmKuhMax: 45,
  fettMin: 2.5,
  fettMax: 6,
  eiweissMin: 2.5,
  eiweissMax: 4.5,
  weideanteilHoch: 0.95,
  kraftfutterGJeKgMax: 400,
  kueheJeHaMax: 8,
  milchSprung: 0.25,
  gehalteAlterWochen: 6,
} as const
export const GRENZEN_ZU_PRUEFEN = 'Grenzwerte der Hinweise sind Vorschläge (zu prüfen mit der Beratung)'

// ---------- Futtermittel-Grundliste ----------

export interface KatalogFutter {
  key: string
  name: string
  gruppe: FutterGruppe
  ts_pct: number | null
  nel_mj: number | null
  rp_g: number | null
  apde_g: number | null
  quelle: FutterQuelle
  quelle_ref: string
  zuPruefen?: string
}

const AGT = 'Agroscope-Nährwerttabelle Raufutter (über agff-app-futterwert)'

/**
 * Grundliste zum Auswählen. Grundfutter aus den Agroscope-Nährwerttabellen, wie sie agff-app-futterwert
 * (`data/futterwerte.csv`) führt, Bestand «ausgewogen» (A), mit dem Code der Tabelle. Kraftfutter als Richtwert, zu prüfen
 * mit feedbase.ch; Handelsfutter mit den Werten vom Etikett.
 */
export const FUTTER_KATALOG: KatalogFutter[] = [
  { key: 'heu1-3', name: 'Heu 1. Aufwuchs, Stadium 3', gruppe: 'grund', ts_pct: 88, nel_mj: 5.9, rp_g: 142, apde_g: 94, quelle: 'agroscope', quelle_ref: `${AGT}, E13-s` },
  { key: 'heu1-4', name: 'Heu 1. Aufwuchs, Stadium 4', gruppe: 'grund', ts_pct: 88, nel_mj: 5.5, rp_g: 119, apde_g: 86, quelle: 'agroscope', quelle_ref: `${AGT}, E14-s` },
  { key: 'emd-2', name: 'Emd, Stadium 2', gruppe: 'grund', ts_pct: 88, nel_mj: 5.4, rp_g: 162, apde_g: 92, quelle: 'agroscope', quelle_ref: `${AGT}, E22-s` },
  { key: 'emd-3', name: 'Emd, Stadium 3', gruppe: 'grund', ts_pct: 88, nel_mj: 5.1, rp_g: 143, apde_g: 87, quelle: 'agroscope', quelle_ref: `${AGT}, E23-s` },
  {
    key: 'gs1-3', name: 'Grassilage 1. Aufwuchs, Stadium 3', gruppe: 'grund', ts_pct: 35, nel_mj: 6.2, rp_g: 166, apde_g: 83, quelle: 'agroscope',
    quelle_ref: `${AGT}, E13-e`, zuPruefen: 'TS 35 % angenommen (Tabelle: 30–40 %), eigenen Wert eintragen',
  },
  {
    key: 'gs2-2', name: 'Grassilage Folgeaufwuchs, Stadium 2', gruppe: 'grund', ts_pct: 35, nel_mj: 5.8, rp_g: 190, apde_g: 79, quelle: 'agroscope',
    quelle_ref: `${AGT}, E22-e`, zuPruefen: 'TS 35 % angenommen (Tabelle: 30–40 %), eigenen Wert eintragen',
  },
  { key: 'gras-2', name: 'Eingrasfutter, Stadium 2', gruppe: 'grund', ts_pct: 15, nel_mj: 6.8, rp_g: 200, apde_g: 115, quelle: 'agroscope', quelle_ref: `${AGT}, E12-v` },
  { key: 'ms', name: 'Maissilage, Teigreife (55 % Kolben)', gruppe: 'grund', ts_pct: 32, nel_mj: 6.3, rp_g: 77, apde_g: 64, quelle: 'agroscope', quelle_ref: `${AGT}, Mais ganze Pflanze, Silage` },
  { key: 'mw', name: 'Maiswürfel', gruppe: 'grund', ts_pct: 88, nel_mj: 6.4, rp_g: 81, apde_g: 70, quelle: 'agroscope', quelle_ref: `${AGT}, A70` },
  { key: 'gw', name: 'Graswürfel, Stadium 3', gruppe: 'grund', ts_pct: 88, nel_mj: 6.2, rp_g: 156, apde_g: 103, quelle: 'agroscope', quelle_ref: `${AGT}, E13-d` },
  {
    key: 'gerste', name: 'Gerste', gruppe: 'kraft', ts_pct: 88, nel_mj: 8.0, rp_g: 125, apde_g: null, quelle: 'richtwert', quelle_ref: 'Richtwert',
    zuPruefen: 'mit feedbase.ch abgleichen',
  },
  {
    key: 'mais', name: 'Körnermais', gruppe: 'kraft', ts_pct: 88, nel_mj: 8.4, rp_g: 95, apde_g: null, quelle: 'richtwert', quelle_ref: 'Richtwert',
    zuPruefen: 'mit feedbase.ch abgleichen',
  },
  {
    key: 'weizen', name: 'Weizen', gruppe: 'kraft', ts_pct: 88, nel_mj: 8.4, rp_g: 140, apde_g: null, quelle: 'richtwert', quelle_ref: 'Richtwert',
    zuPruefen: 'mit feedbase.ch abgleichen',
  },
  {
    key: 'mlf', name: 'Milchviehfutter (Werte vom Etikett)', gruppe: 'kraft', ts_pct: 88, nel_mj: null, rp_g: null, apde_g: null, quelle: 'etikett',
    quelle_ref: 'Etikett', zuPruefen: 'NEL vom Etikett eintragen',
  },
]

export const FUTTER_GRUPPE_LABEL: Record<FutterGruppe, string> = { grund: 'Grundfutter', saft: 'Saftfutter', kraft: 'Kraftfutter' }
export const FUTTER_QUELLE_LABEL: Record<FutterQuelle, string> = {
  agroscope: 'Agroscope-Tabelle',
  richtwert: 'Richtwert – zu prüfen',
  feedbase: 'feedbase.ch',
  futterwert: 'Futterwert-App',
  etikett: 'Etikett',
  eigen: 'eigener Wert',
}

// ---------- Ballen (Ballenrechner, seit 0.37) ----------

export interface KatalogBallen {
  key: string
  name: string
  /** Masse zur Anzeige */
  groesse: string
  /** kg Frischsubstanz je Ballen beim TS-Gehalt `ts_pct` */
  gewicht_kg: number
  /** TS-Gehalt (%), auf den sich das Gewicht bezieht; bei anderem TS rechnet der Rechner mit gleicher Trockenmasse um */
  ts_pct: number
  /** für Heu/Emd oder Silage (Reihenfolge der Auswahl) */
  fuer: 'heu' | 'silage'
  quelle: string
  zuPruefen: string
}

const TRANSFER91 = 'Agroscope Transfer Nr. 91 (2015), Richtlinien zur Trocknung von Rundballen'
const LFULG = 'LfULG Sachsen (2014), Tabelle Raumeinheiten Landwirtschaft'
const TOPAGRAR = 'top agrar, Ballensilage: 150–170 kg TS je m³ bei 40–50 % TS'

/**
 * Richtwerte für Ballengewichte. Alle sind Näherungen und «zu prüfen»: Das Gewicht hängt stark von Presse, Pressdichte,
 * Schnittlänge und TS-Gehalt ab, darum ist ein gewogener eigener Wert immer besser. Die Werte sind aus Dichte × Volumen
 * abgeleitet oder aus Tabellen übernommen; die Quellen konnten nur auszugsweise gelesen werden (PDF ohne Textebene), die
 * Zahlen sind darum mit der Beratung (AGFF, Agridea) abzugleichen. Bei anderem TS-Gehalt als dem Bezug rechnet der Rechner
 * mit gleicher Trockenmasse je Ballen um (das Volumen bestimmt die Trockenmasse, das Wasser das Frischgewicht).
 */
export const BALLEN_KATALOG: KatalogBallen[] = [
  {
    key: 'rb-silage', name: 'Rundballen Silage', groesse: 'Ø 1,25 m × 1,2 m', gewicht_kg: 600, ts_pct: 40, fuer: 'silage',
    // 1,47 m³ × 160 kg TS/m³ ≈ 240 kg TS → bei 40 % TS ≈ 600 kg
    quelle: `abgeleitet: ${TOPAGRAR}; 1,47 m³ × 160 kg TS/m³ ≈ 240 kg TS`,
    zuPruefen: 'Pressdichte je nach Presse 130–200 kg TS/m³; schwere Ballen bis 900 kg',
  },
  {
    key: 'rb-heu', name: 'Rundballen Heu/Emd', groesse: 'Ø 1,25 m × 1,2 m', gewicht_kg: 200, ts_pct: 87, fuer: 'heu',
    // 1,47 m³ × 130 kg/m³ ≈ 190 kg; Transfer 91 rechnet mit 87 % TS
    quelle: `abgeleitet: ${TRANSFER91}, Ballendichte 130 kg/m³ bei 87 % TS; 1,47 m³`,
    zuPruefen: 'ob sich die Dichte von 130 kg/m³ auf Frisch- oder Trockenmasse bezieht; Hochdruckpressen deutlich schwerer',
  },
  {
    key: 'qb-heu', name: 'Quaderballen Heu/Emd', groesse: '120 × 90 × 200 cm', gewicht_kg: 270, ts_pct: 87, fuer: 'heu',
    quelle: `${LFULG}: Quaderballen Heu 2,0 × 1,2 × 0,9 m 269 kg`,
    zuPruefen: 'TS-Bezug der Tabelle nicht angegeben (87 % angenommen); andere Formate (120 × 70 cm) leichter',
  },
  {
    key: 'qb-silage', name: 'Quaderballen Silage', groesse: '120 × 90 × 180 cm', gewicht_kg: 780, ts_pct: 40, fuer: 'silage',
    // 1,94 m³ × 160 kg TS/m³ ≈ 310 kg TS → bei 40 % TS ≈ 780 kg
    quelle: `abgeleitet: ${TOPAGRAR}; 1,94 m³ × 160 kg TS/m³ ≈ 310 kg TS`,
    zuPruefen: 'Dichte der Quaderpresse bei Silage nicht belegt',
  },
  {
    key: 'hd-heu', name: 'Kleine HD-Ballen Heu', groesse: 'ca. 36 × 46 × 90 cm', gewicht_kg: 12, ts_pct: 87, fuer: 'heu',
    // 0,15 m³ × 83 kg/m³ ≈ 12 kg
    quelle: `abgeleitet: ${LFULG}, Wiesenheu HD-Ballen 1,2 m³ je dt (≈ 83 kg/m³); 0,15 m³`,
    zuPruefen: 'in der Praxis 10–20 kg je nach Presse; am besten ein paar Ballen wägen',
  },
]

/** Ballengewicht ±10 %: so stark ändert sich der Weideanteil (Hinweis im Ballenrechner) */
export const BALLEN_UNSICHERHEIT = 0.1

// ---------- Herbometer und Graszuwachs (seit 0.39) ----------

/** Einstellung des Betriebs (Einstellung «herbometer»): wie die Höhe gemessen wird und wie viel Futter ein Klick bzw. cm ist. */
export interface HerbometerEinstellung {
  /** Einheit der Messung, der Dichte und des Zielbands: Klicks des Plattenherbometers oder cm */
  je: 'klick' | 'cm'
  /** cm je Klick (nur zum Umrechnen zwischen Klicks und cm) */
  klick_cm: number
  /** kg TS je Einheit (`je`) und ha */
  dichte: number
  /** Zielband der Höhe in der Einheit `je`: darunter nicht mehr beweiden, darüber zu alt bzw. zu viel Futter */
  ziel_unten: number
  ziel_oben: number
}

const GRANGENEUVE_EXCEL = 'Excel «Suivi pâture» der Schule Grangeneuve (2026)'

/**
 * Vorgaben wie im Excel von Grangeneuve. Quelle der Dichte: Blatt «3_CROISSANCE», Zelle F2 (120 kg MS/clic); Zielband: Blatt
 * «à remplir_HAUTEUR», Spalten AN/AO (cible_bas 7, cible_haut 20 Klicks). 1 Klick = 0,5 cm: Zählwerk des neuseeländischen
 * Plattenherbometers («clics NZ», Blatt «gr5_profils f»).
 * Wie gerechnet? Zuwachs (kg TS je ha und Tag) = Höhenzunahme (Klicks) × Dichte (kg TS je Klick und ha) / Tage.
 */
export const HERBOMETER_VORGABE: HerbometerEinstellung = { je: 'klick', klick_cm: 0.5, dichte: 120, ziel_unten: 7, ziel_oben: 20 }

/** zu prüfen: Umrechnung Klick → cm (nur gebraucht, wenn zwischen Klicks und cm gewechselt wird) */
export const KLICK_CM_STATUS = 'Annahme 1 Klick = 0,5 cm (Herbometer NZ, «clics NZ» im Excel; zu prüfen mit Grangeneuve)'

export const HERBOMETER_KENNWERTE: Kennwert[] = [
  {
    text: 'Graszuwachs (kg TS je ha und Tag) = Zunahme der Höhe zwischen zwei Messungen × Dichte / Tage dazwischen; nur ohne Beweidung und ohne Schnitt dazwischen',
    quelle: `nach ${GRANGENEUVE_EXCEL}, Blatt «3_CROISSANCE» (dort je Koppel statt je ha, siehe docs/vergleich-grangeneuve.md)`,
  },
  {
    text: `Dichte Vorgabe ${HERBOMETER_VORGABE.dichte} kg TS je Klick und ha (= ${HERBOMETER_VORGABE.dichte / HERBOMETER_VORGABE.klick_cm} kg TS je cm und ha)`,
    quelle: `${GRANGENEUVE_EXCEL}, Blatt «3_CROISSANCE», Zelle F2`,
    zuPruefen: 'Dichte hängt von Bestand, Jahreszeit und Gerät ab (Literatur 150–300 kg TS je cm und ha); eigene Eichung besser',
  },
  { text: 'Umrechnung 1 Klick = 0,5 cm', quelle: 'Plattenherbometer NZ (Jenquip), «clics NZ» im Excel', zuPruefen: KLICK_CM_STATUS },
  {
    text: `Zielband ${HERBOMETER_VORGABE.ziel_unten}–${HERBOMETER_VORGABE.ziel_oben} Klicks (Weidekeil)`,
    quelle: `${GRANGENEUVE_EXCEL}, Blatt «à remplir_HAUTEUR», Spalten AN/AO`,
    zuPruefen: 'Zielwerte für Umtriebsweide von Grangeneuve; für Kurzrasenweide andere Werte',
  },
  {
    text: 'Futteraufnahme aus dem Zuwachs (kg TS je Kuh und Tag) = mittlerer Zuwachs × Weidefläche (ha) / Kühe',
    quelle: `${GRANGENEUVE_EXCEL}, Blatt «4_INGESTION» (H39)`,
    zuPruefen: 'Zuwachs ist nicht Aufnahme: Weidereste und Trittverluste fehlen; nur als grobe Gegenprobe zur Anteilsmethode',
  },
  {
    text: 'Futterangebot (Weidekeil) = (Höhe − untere Grenze des Zielbands) × Dichte × Fläche',
    quelle: 'eigene Rechnung nach dem Weidekeil im Excel (Blatt «gr5_profils f»)',
    zuPruefen: 'Dichte über die ganze Höhe gleich angenommen',
  },
]

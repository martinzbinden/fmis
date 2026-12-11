// Weideleistung (docs/konzept-weideleistung.md): wöchentlich, wie viel der Ration und wie viel Milch von der Weide kommt.
// Rechnung nach der Anteilsmethode mit den Kennwerten aus weideleistung-kennwerte.ts. `wocheRechnen` ist rein (Eingabe →
// Kennzahlen und Hinweise); die übrigen Funktionen holen die Eingaben aus dem Store (Herden, Parzellen, Ration).

import type { Store } from '../db/store'
import { addDaysIso } from './format'
import {
  BEDARF_UEBRIGE,
  ERHALTUNG_KUH_JE_LG075,
  GRENZEN,
  LAKTOSE_STANDARD,
  MILCH_FAKTOR,
  MJ_JE_KG_ECM,
  weidezuschlagPct,
  ZUSCHLAG_VOLL_AB_STUNDEN,
  TIERARTEN,
  type Tierart,
  type Weidesystem,
} from './weideleistung-kennwerte'
import type { AnimalCategory, Futtermittel, FutterGruppe, Herde, Parcel, RationPosten, Stallration, WeideWoche } from '../types'

// ---------- Saison (Einstellung je Jahr) ----------

export interface WeideSaison {
  /** eingeschaltet (nach dem Assistenten) */
  aktiv: boolean
  /** Tierart der Weidegruppe (Etappe 10); eine Weidegruppe je Saison */
  tierart: Tierart
  /** Herden der Milchkühe */
  herden: string[]
  /** Parzellen der Kuhweide (IDs der Saison) */
  flaeche: string[]
  /** Lebendgewicht der Kühe (kg); null = 650 */
  lg_kuh: number | null
  system: Weidesystem
  distanz_m: number
  hoehe_m: number
  /** eigener Zuschlag (%); null = nach Tab. 7.9 */
  zuschlag_pct: number | null
  /** Wochentag des letzten Tags der Woche (0 = Sonntag … 6 = Samstag) */
  wochenende: number
  /** eigener Weidebeginn; null = erster Weidetag der Kühe */
  weidebeginn: string | null
  /** Messart der Wuchshöhe (Vorgabe für neue Messungen) */
  messart: 'herbometer' | 'zollstock' | 'schaetzung' | null
  /** Assistent: höchster erledigter Schritt */
  schritt: number
  /** Saison aus einem Excel-Import (ohne Einrichtung) */
  importiert?: boolean
  /**
   * Journal nicht vollständig geführt (seit 0.37): Wochen ohne Herden-Aufenthalte der Weidegruppe fragen Weidetage und
   * Weidefläche direkt; fällig sind dann alle Wochen zwischen Weidebeginn und Weideende.
   */
  direkt?: boolean
  /** eigenes Weideende der Saison; null = letzter Weidetag der Weidegruppe */
  weideende?: string | null
}

export const SAISON_VORGABE: WeideSaison = {
  aktiv: false,
  tierart: 'milchkuehe',
  herden: [],
  flaeche: [],
  lg_kuh: null,
  system: 'umtrieb',
  distanz_m: 200,
  hoehe_m: 0,
  zuschlag_pct: null,
  wochenende: 0,
  weidebeginn: null,
  messart: null,
  schritt: 0,
  importiert: false,
  direkt: false,
  weideende: null,
}

export const saisonSchluessel = (jahr: number) => `weideleistung_${jahr}`

export function saisonLesen(s: Store, jahr: number): WeideSaison {
  return s.getSetting<WeideSaison>(saisonSchluessel(jahr), SAISON_VORGABE)
}

export function saisonSchreiben(s: Store, jahr: number, teil: Partial<WeideSaison>): WeideSaison {
  const neu = { ...saisonLesen(s, jahr), ...teil }
  s.setSetting(saisonSchluessel(jahr), neu)
  return neu
}

/** Zuschlag zur Erhaltung (%) der Saison: eigener Wert, bei Milchkühen nach Tab. 7.9, sonst der Wert der Tierart */
export function saisonZuschlag(z: WeideSaison): number {
  return z.zuschlag_pct ?? TIERARTEN[z.tierart ?? 'milchkuehe'].zuschlagPct ?? weidezuschlagPct(z.system, z.distanz_m, z.hoehe_m)
}

/** Lebendgewicht der Saison: eigener Wert oder Vorgabe der Tierart */
export const saisonLg = (z: WeideSaison) => z.lg_kuh ?? TIERARTEN[z.tierart ?? 'milchkuehe'].lg

// ---------- Rechnung einer Woche (rein) ----------

export interface RationZeile {
  name: string
  gruppe: FutterGruppe
  /** kg Frischsubstanz je Kuh und Tag */
  kg_fs: number
  ts_pct: number | null
  nel_mj: number | null
}

export interface UebrigeHerde {
  id: string
  name: string
  kategorie: AnimalCategory
  anzahl: number
  /** MJ NEL je Tier und Tag */
  bedarf_mj: number
  stallanteil_pct: number
  /** Tage auf der Kuhweide in der Woche */
  tage: number
}

export interface WochenEingabe {
  /** Tierart der Weidegruppe (Vorgabe Milchkühe) */
  tierart?: Tierart
  weidetage: number
  kuehe: number | null
  milch_kg: number | null
  milch_tage: number | null
  kaelbermilch_kg_tag: number
  hausmilch_kg_tag: number
  fett_pct: number | null
  eiweiss_pct: number | null
  laktose_pct: number | null
  weidestunden: number | null
  lg_kuh: number
  zuschlag_pct: number
  /** Ration je Kuh und Tag (Mittel über die Weidetage) */
  ration: RationZeile[]
  flaeche_a: number | null
  uebrige: UebrigeHerde[]
}

export type HinweisCode =
  | 'weideanteil-negativ'
  | 'weideanteil-hoch'
  | 'ecm-kuh'
  | 'fett'
  | 'eiweiss'
  | 'keine-weide'
  | 'kraftfutter-viel'
  | 'besatz-hoch'
  | 'futter-unvollstaendig'
  | 'ration-fehlt'
  | 'gehalte-alt'
  | 'milch-sprung'
  | 'kuehe-herde'
  | 'messart-fehlt'

export interface Hinweis {
  code: HinweisCode
  text: string
  /** warnung: Ergebnis vermutlich falsch; info: zur Kenntnis */
  art: 'warnung' | 'info'
}

export type Fehlend = 'kuehe' | 'milch' | 'gehalte'

export interface WochenErgebnis {
  fehlend: Fehlend[]
  /** Milch je Tag (kg) inkl. Kälber- und Haushaltsmilch */
  milch_tag: number | null
  /** MJ NEL je kg Milch */
  energie_milch: number | null
  ecm_tag: number | null
  ecm_kuh: number | null
  /** MJ NEL je Kuh und Tag */
  erhaltung_kuh: number
  /** wirksamer Zuschlag (%) nach Weidestunden */
  zuschlag_wirksam: number
  /** Bedarf der Kühe (MJ NEL/Tag) */
  bedarf: number | null
  /** Stallfutter je Kuh und Tag (MJ NEL) */
  stall_mj: Record<FutterGruppe, number> & { total: number }
  /** kg FS je Kuh und Tag */
  stall_kg: Record<FutterGruppe, number>
  /** Weideanteil vor dem Begrenzen auf 0–1 */
  weideanteil_roh: number | null
  weideanteil: number | null
  ecm_weide: number | null
  weide_mj_kuehe: number | null
  uebrige: { id: string; name: string; mj: number; ecm: number | null }[]
  flaeche_ha: number | null
  /** je ha und Weidetag */
  ecm_ha_tag_kuehe: number | null
  ecm_ha_tag_alle: number | null
  mj_ha_tag: number | null
  /** je ha in der Woche (× Weidetage) */
  ecm_ha_woche_kuehe: number | null
  ecm_ha_woche_alle: number | null
  mj_ha_woche: number | null
  kraftfutter_anteil: number | null
  kraftfutter_g_je_kg_ecm: number | null
  kueh_je_ha: number | null
  hinweise: Hinweis[]
}

const pos = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/** Energiegehalt der Milch (MJ NEL/kg) nach Tab. 7.1 */
export function energieMilch(fett: number, eiweiss: number, laktose: number | null = null): number {
  return MILCH_FAKTOR.fett * fett + MILCH_FAKTOR.protein * eiweiss + MILCH_FAKTOR.laktose * (laktose ?? LAKTOSE_STANDARD)
}

/** Erhaltung der Milchkuh (MJ NEL/Tag) nach Tab. 7.1 */
export function erhaltungKuh(lg: number): number {
  return ERHALTUNG_KUH_JE_LG075 * Math.pow(lg, 0.75)
}

/** MJ NEL je kg Frischsubstanz (null, wenn TS oder NEL fehlt) */
export function mjJeKgFs(f: { ts_pct: number | null; nel_mj: number | null }): number | null {
  return pos(f.ts_pct) && pos(f.nel_mj) ? (f.ts_pct / 100) * f.nel_mj : null
}

export function wocheRechnen(e: WochenEingabe): WochenErgebnis {
  const hinweise: Hinweis[] = []
  const fehlend: Fehlend[] = []
  const art = TIERARTEN[e.tierart ?? 'milchkuehe']
  if (!pos(e.kuehe)) fehlend.push('kuehe')
  if (art.milch && (!pos(e.milch_kg) || !pos(e.milch_tage))) fehlend.push('milch')
  if (art.milch && (!pos(e.fett_pct) || !pos(e.eiweiss_pct))) fehlend.push('gehalte')

  const stall_mj = { grund: 0, saft: 0, kraft: 0, total: 0 }
  const stall_kg = { grund: 0, saft: 0, kraft: 0 }
  const unvollstaendig: string[] = []
  for (const z of e.ration) {
    if (!(z.kg_fs > 0)) continue
    stall_kg[z.gruppe] += z.kg_fs
    const mj = mjJeKgFs(z)
    if (mj == null) unvollstaendig.push(z.name)
    else {
      stall_mj[z.gruppe] += z.kg_fs * mj
      stall_mj.total += z.kg_fs * mj
    }
  }
  if (unvollstaendig.length)
    hinweise.push({
      code: 'futter-unvollstaendig',
      art: 'warnung',
      text: `Für ${unvollstaendig.join(', ')} fehlen TS oder NEL – zählt nicht zur Ration. Werte beim Futtermittel nachtragen.`,
    })
  if (!e.ration.some((z) => z.kg_fs > 0))
    hinweise.push({ code: 'ration-fehlt', art: 'info', text: 'Keine Stallration erfasst: gerechnet wird, als käme alles von der Weide.' })

  const erh = art.erhaltung * Math.pow(e.lg_kuh, 0.75)
  const faktorStunden = e.weidestunden == null ? 1 : Math.min(1, Math.max(0, e.weidestunden) / ZUSCHLAG_VOLL_AB_STUNDEN)
  const zuschlag_wirksam = e.zuschlag_pct * faktorStunden

  const ha = pos(e.flaeche_a) ? e.flaeche_a / 100 : null
  const leer: WochenErgebnis = {
    fehlend,
    milch_tag: null,
    energie_milch: null,
    ecm_tag: null,
    ecm_kuh: null,
    erhaltung_kuh: erh,
    zuschlag_wirksam,
    bedarf: null,
    stall_mj,
    stall_kg,
    weideanteil_roh: null,
    weideanteil: null,
    ecm_weide: null,
    weide_mj_kuehe: null,
    uebrige: [],
    flaeche_ha: ha,
    ecm_ha_tag_kuehe: null,
    ecm_ha_tag_alle: null,
    mj_ha_tag: null,
    ecm_ha_woche_kuehe: null,
    ecm_ha_woche_alle: null,
    mj_ha_woche: null,
    kraftfutter_anteil: null,
    kraftfutter_g_je_kg_ecm: null,
    kueh_je_ha: pos(e.kuehe) && ha ? e.kuehe / ha : null,
    hinweise,
  }
  if (fehlend.length) return leer

  const n = e.kuehe as number
  const d = e.weidetage
  // ohne Milch (Mutterkühe, Schafe, Ziegen): Bedarf aus Erhaltung, Zuschlag und fester Produktion; Messgrösse MJ NEL je ha
  if (!art.milch) {
    const bedarf = n * (erh * (1 + zuschlag_wirksam / 100) + art.produktionMj)
    const weideanteil_roh = 1 - (n * stall_mj.total) / bedarf
    const weideanteil = Math.min(1, Math.max(0, weideanteil_roh))
    if (weideanteil_roh < 0)
      hinweise.push({
        code: 'weideanteil-negativ',
        art: 'warnung',
        text: `Die Stallration deckt mehr als den berechneten Bedarf. Stimmen Zahl der ${art.tiere} und Ration (je Tier und Tag)? Gerechnet wird mit 0 % Weide.`,
      })
    const weide_mj_kuehe = weideanteil * bedarf
    const uebrige = e.uebrige
      .filter((h) => h.anzahl > 0 && h.bedarf_mj > 0 && h.tage > 0 && d > 0)
      .map((h) => ({ id: h.id, name: h.name, mj: (h.anzahl * h.bedarf_mj * (1 - Math.min(100, Math.max(0, h.stallanteil_pct)) / 100) * Math.min(h.tage, 7)) / d, ecm: null }))
    const r: WochenErgebnis = { ...leer, bedarf, weideanteil_roh, weideanteil, weide_mj_kuehe, uebrige, kraftfutter_anteil: (n * stall_mj.kraft) / bedarf, hinweise }
    if (!ha || d <= 0) {
      hinweise.push({ code: 'keine-weide', art: 'info', text: d <= 0 ? 'Keine Weidetage in dieser Woche.' : 'Keine Weidefläche: Flächenleistung nicht berechnet.' })
      return r
    }
    if (n / ha > (art.kategorie === 'kuehe' ? GRENZEN.kueheJeHaMax : GRENZEN.kueheJeHaMax * 6))
      hinweise.push({ code: 'besatz-hoch', art: 'warnung', text: `${(n / ha).toFixed(1)} ${art.tiere} je ha: fehlt eine Parzelle in der Weidefläche?` })
    r.mj_ha_tag = (weide_mj_kuehe + uebrige.reduce((a, u) => a + u.mj, 0)) / ha
    r.mj_ha_woche = r.mj_ha_tag * d
    return r
  }

  const fett = e.fett_pct as number
  const eiweiss = e.eiweiss_pct as number
  const g = art.grenzen ?? { milchMin: GRENZEN.ecmKuhMin, milchMax: GRENZEN.ecmKuhMax, fettMin: GRENZEN.fettMin, fettMax: GRENZEN.fettMax, eiweissMin: GRENZEN.eiweissMin, eiweissMax: GRENZEN.eiweissMax }
  if (fett < g.fettMin || fett > g.fettMax)
    hinweise.push({ code: 'fett', art: 'warnung', text: `Fett ${fett} % ist ungewöhnlich – Eingabe prüfen (% statt g/kg, Komma).` })
  if (eiweiss < g.eiweissMin || eiweiss > g.eiweissMax)
    hinweise.push({ code: 'eiweiss', art: 'warnung', text: `Eiweiss ${eiweiss} % ist ungewöhnlich – Eingabe prüfen (% statt g/kg, Komma).` })

  const milch_tag = (e.milch_kg as number) / (e.milch_tage as number) + (e.kaelbermilch_kg_tag || 0) + (e.hausmilch_kg_tag || 0)
  const em = (art.milchEnergie ?? energieMilch)(fett, eiweiss, e.laktose_pct)
  // Kühe: ECM; Schaf- und Ziegenmilch ohne Standardmilch als kg Milch
  const ecm_tag = art.einheit === 'kg ECM' ? (milch_tag * em) / MJ_JE_KG_ECM : milch_tag
  const ecm_kuh = ecm_tag / n
  if (ecm_kuh < g.milchMin || ecm_kuh > g.milchMax)
    hinweise.push({
      code: 'ecm-kuh',
      art: 'warnung',
      text: `${ecm_kuh.toFixed(1)} ${art.einheit} je Tier und Tag ist ungewöhnlich: Tage der Abrechnung und Zahl der laktierenden ${art.tiere} prüfen.`,
    })

  const bedarf = n * erh * (1 + zuschlag_wirksam / 100) + milch_tag * em
  const stallHerde = n * stall_mj.total
  const weideanteil_roh = 1 - stallHerde / bedarf
  const weideanteil = Math.min(1, Math.max(0, weideanteil_roh))
  if (weideanteil_roh < 0)
    hinweise.push({
      code: 'weideanteil-negativ',
      art: 'warnung',
      text: 'Die Stallration deckt mehr als den berechneten Bedarf. Stimmen Milchmenge, Zahl der Kühe und Ration (je Kuh und Tag)? Gerechnet wird mit 0 % Weide.',
    })
  else if (weideanteil_roh > GRENZEN.weideanteilHoch && stall_kg.kraft > 0)
    hinweise.push({
      code: 'weideanteil-hoch',
      art: 'info',
      text: 'Fast alles von der Weide, obwohl Kraftfutter gefüttert wird: ist die Ration je Kuh (nicht je Herde) erfasst?',
    })

  const ecm_weide = weideanteil * ecm_tag
  const weide_mj_kuehe = weideanteil * bedarf
  const uebrige = e.uebrige
    .filter((h) => h.anzahl > 0 && h.bedarf_mj > 0 && h.tage > 0 && d > 0)
    .map((h) => {
      const mj = (h.anzahl * h.bedarf_mj * (1 - Math.min(100, Math.max(0, h.stallanteil_pct)) / 100) * Math.min(h.tage, 7)) / d
      return { id: h.id, name: h.name, mj, ecm: (mj * ecm_tag) / bedarf }
    })
  const kraftfutter_anteil = (n * stall_mj.kraft) / bedarf
  const kraftfutter_g_je_kg_ecm = stall_kg.kraft > 0 ? (stall_kg.kraft * 1000) / ecm_kuh : 0
  if (kraftfutter_g_je_kg_ecm > GRENZEN.kraftfutterGJeKgMax)
    hinweise.push({
      code: 'kraftfutter-viel',
      art: 'warnung',
      text: `${Math.round(kraftfutter_g_je_kg_ecm)} g Kraftfutter je kg Milch ist sehr viel – Menge je Kuh und Tag?`,
    })

  const r: WochenErgebnis = {
    ...leer,
    milch_tag,
    energie_milch: em,
    ecm_tag,
    ecm_kuh,
    bedarf,
    weideanteil_roh,
    weideanteil,
    ecm_weide,
    weide_mj_kuehe,
    uebrige,
    kraftfutter_anteil,
    kraftfutter_g_je_kg_ecm,
    hinweise,
  }
  if (!ha || d <= 0) {
    hinweise.push({ code: 'keine-weide', art: 'info', text: d <= 0 ? 'Keine Weidetage der Kühe in dieser Woche.' : 'Keine Weidefläche: Flächenleistung nicht berechnet.' })
    return r
  }
  if (n / ha > GRENZEN.kueheJeHaMax)
    hinweise.push({ code: 'besatz-hoch', art: 'warnung', text: `${(n / ha).toFixed(1)} Kühe je ha: fehlt eine Parzelle in der Weidefläche?` })
  const ecmU = uebrige.reduce((a, u) => a + (u.ecm ?? 0), 0)
  const mjU = uebrige.reduce((a, u) => a + u.mj, 0)
  r.ecm_ha_tag_kuehe = ecm_weide / ha
  r.ecm_ha_tag_alle = (ecm_weide + ecmU) / ha
  r.mj_ha_tag = (weide_mj_kuehe + mjU) / ha
  r.ecm_ha_woche_kuehe = r.ecm_ha_tag_kuehe * d
  r.ecm_ha_woche_alle = r.ecm_ha_tag_alle * d
  r.mj_ha_woche = r.mj_ha_tag * d
  return r
}

// ---------- Eingaben aus dem Store ----------

const gilt = (a: { von: string; bis: string | null }, d: string) => a.von <= d && (a.bis == null || d <= a.bis)

/** erster Tag der Woche, die am `bis` endet */
export const wocheVon = (bis: string) => addDaysIso(bis, -6)

function tageListe(von: string, bis: string): string[] {
  const out: string[] = []
  for (let d = von; d <= bis; d = addDaysIso(d, 1)) out.push(d)
  return out
}

/** Tage, an denen eine der Kuhherden auf der Weide war (ab Weidebeginn). */
export function weidetageKuehe(s: Store, herdenIds: string[], von: string, bis: string): string[] {
  const ids = new Set(herdenIds)
  const auf = s.rows('herden_aufenthalte').filter((a) => ids.has(a.herde_id) && a.ort === 'weide')
  return tageListe(von, bis).filter((d) => auf.some((a) => gilt(a, d)))
}

/** Weidebeginn der Saison: eigener Wert oder erster Weidetag der Kuhherden im Jahr. */
export function weidebeginn(s: Store, jahr: number, z: WeideSaison): string | null {
  if (z.weidebeginn) return z.weidebeginn
  const ids = new Set(z.herden)
  let erster: string | null = null
  for (const a of s.rows('herden_aufenthalte')) {
    if (!ids.has(a.herde_id) || a.ort !== 'weide') continue
    const ende = a.bis ?? `${jahr}-12-31`
    if (ende < `${jahr}-01-01` || a.von > `${jahr}-12-31`) continue
    const ab = a.von < `${jahr}-01-01` ? `${jahr}-01-01` : a.von
    if (!erster || ab < erster) erster = ab
  }
  return erster
}

export interface Weideende {
  datum: string | null
  /** die Weidegruppe ist noch auf der Weide (offener Aufenthalt) */
  laeuft: boolean
  quelle: 'eingetragen' | 'journal' | 'wochen' | null
}

/**
 * Weideende der Saison: eigener Wert; sonst letzter Weidetag der Weidegruppe im Jahr (ein offener Aufenthalt heisst «läuft
 * noch»); ohne Aufenthalte der letzte Tag der letzten abgeschlossenen Woche mit Weidetagen.
 */
export function weideende(s: Store, jahr: number, z: WeideSaison): Weideende {
  if (z.weideende) return { datum: z.weideende, laeuft: false, quelle: 'eingetragen' }
  const ids = new Set(z.herden)
  let letzter: string | null = null
  let laeuft = false
  for (const a of s.rows('herden_aufenthalte')) {
    if (!ids.has(a.herde_id) || a.ort !== 'weide') continue
    if (a.von > `${jahr}-12-31` || (a.bis != null && a.bis < `${jahr}-01-01`)) continue
    if (a.bis == null) laeuft = true
    const ende = a.bis == null || a.bis > `${jahr}-12-31` ? `${jahr}-12-31` : a.bis
    if (!letzter || ende > letzter) letzter = ende
  }
  if (laeuft) return { datum: null, laeuft: true, quelle: 'journal' }
  if (letzter) return { datum: letzter, laeuft: false, quelle: 'journal' }
  const w = wochenDesJahres(s, jahr).filter((x) => x.abgeschlossen && x.weidetage > 0)
  return w.length ? { datum: w[w.length - 1].bis, laeuft: false, quelle: 'wochen' } : { datum: null, laeuft: false, quelle: null }
}

/** Kühe laut Herden (Summe der Anzahl der gewählten Herden). */
export function kueheLautHerden(s: Store, z: WeideSaison): number | null {
  const n = z.herden.map((id) => s.get('herden', id)?.anzahl ?? 0).reduce((a, b) => a + b, 0)
  return n > 0 ? n : null
}

/** Nutzungen, die eine Parzelle für den Schnitt aus der Weide nehmen */
const SCHNITT = new Set(['eingrasen', 'silage', 'duerrfutter_bel', 'duerrfutter_unbel'])

export interface FlaechenVorschlag {
  flaeche_a: number
  parzellen: Parcel[]
  /** Parzellen der Weidefläche, die wegen Schnitt abgezogen sind */
  abgezogen: Parcel[]
  /** beweidete Parzellen, die nicht zur Weidefläche gehören */
  dazu: Parcel[]
}

/**
 * Weidefläche einer Woche (Konzept 3.3): Parzellen der Weidefläche, ohne die in der Woche oder in den 14 Tagen davor
 * geschnittenen, die in der Woche nicht beweidet wurden; dazu Parzellen, auf denen die Kühe in der Woche waren.
 */
export function flaecheVorschlag(s: Store, z: WeideSaison, von: string, bis: string): FlaechenVorschlag {
  const ids = new Set(z.herden)
  const beweidet = new Set(
    s
      .rows('herden_aufenthalte')
      .filter((a) => ids.has(a.herde_id) && a.ort === 'weide' && a.parcel_id && a.von <= bis && (a.bis == null || a.bis >= von))
      .map((a) => a.parcel_id as string),
  )
  const geschnitten = new Set(
    s
      .rows('usage_entries')
      .filter((u) => SCHNITT.has(u.usage_type) && u.entry_date >= addDaysIso(von, -14) && u.entry_date <= bis)
      .map((u) => u.parcel_id),
  )
  const plattform = new Set(z.flaeche)
  const parzellen: Parcel[] = []
  const abgezogen: Parcel[] = []
  const dazu: Parcel[] = []
  for (const id of new Set([...plattform, ...beweidet])) {
    const p = s.get('parcels', id)
    if (!p) continue
    if (plattform.has(id) && geschnitten.has(id) && !beweidet.has(id)) abgezogen.push(p)
    else {
      parzellen.push(p)
      if (!plattform.has(id)) dazu.push(p)
    }
  }
  const flaeche_a = Math.round(parzellen.reduce((a, p) => a + (p.area_a ?? 0), 0) * 10) / 10
  return { flaeche_a, parzellen, abgezogen, dazu }
}

/** Bedarf je Tier einer übrigen Herde: eigener Wert oder Richtwert der Kategorie. */
export function bedarfUebrige(h: Herde): number {
  return h.bedarf_mj ?? BEDARF_UEBRIGE[h.kategorie]?.mj ?? 0
}

/** Herden, die keine Kuhherden der Weideleistung sind und in der Woche auf diesen Parzellen weideten. */
export function uebrigeHerden(s: Store, z: WeideSaison, parzellenIds: string[], von: string, bis: string): UebrigeHerde[] {
  const kuh = new Set(z.herden)
  const parz = new Set(parzellenIds)
  const tage = tageListe(von, bis)
  const out: UebrigeHerde[] = []
  for (const h of s.rows('herden')) {
    if (kuh.has(h.id) || !h.anzahl) continue
    const auf = s.rows('herden_aufenthalte').filter((a) => a.herde_id === h.id && a.ort === 'weide' && a.parcel_id && parz.has(a.parcel_id))
    const n = tage.filter((d) => auf.some((a) => gilt(a, d))).length
    if (!n) continue
    out.push({ id: h.id, name: h.name, kategorie: h.kategorie, anzahl: h.anzahl, bedarf_mj: bedarfUebrige(h), stallanteil_pct: h.stallanteil_pct ?? 0, tage: n })
  }
  return out
}

export function postenLesen(r: Pick<Stallration, 'posten'> | null | undefined): RationPosten[] {
  if (!r) return []
  try {
    const p = JSON.parse(r.posten || '[]') as RationPosten[]
    return Array.isArray(p)
      ? p
          .filter((x) => x && typeof x.futtermittel_id === 'string' && Number.isFinite(Number(x.kg_fs)))
          // eigener TS-Gehalt nur, wenn gültig (ältere Rationen haben keinen)
          .map((x) => (x.ts_pct != null && !(Number(x.ts_pct) > 0 && Number(x.ts_pct) <= 100) ? { ...x, ts_pct: null } : x))
      : []
  } catch {
    return []
  }
}

/** Rationen der Kuhherden, nach Datum (gemeinsame Rationen: herde_id null). */
export function rationen(s: Store, z: WeideSaison): Stallration[] {
  const ids = new Set(z.herden)
  return s
    .rows('stallrationen')
    .filter((r) => r.herde_id == null || ids.has(r.herde_id))
    .sort((a, b) => (a.gilt_ab < b.gilt_ab ? -1 : a.gilt_ab > b.gilt_ab ? 1 : 0))
}

/** Ration, die am Tag gilt (die letzte mit gilt_ab ≤ Tag). */
export function rationAm(s: Store, z: WeideSaison, tag: string): Stallration | null {
  let r: Stallration | null = null
  for (const x of rationen(s, z)) if (x.gilt_ab <= tag) r = x
  return r
}

/** Ration je Kuh und Tag, gemittelt über die Tage (Rationswechsel in der Woche zählen tagesgenau). */
export function rationMittel(s: Store, z: WeideSaison, tage: string[]): RationZeile[] {
  if (!tage.length) return []
  // je Futtermittel und eigenem TS-Gehalt (Ballenrechner) getrennt summiert
  const summe = new Map<string, { id: string; ts: number | null; kg: number }>()
  for (const d of tage)
    for (const p of postenLesen(rationAm(s, z, d))) {
      const ts = p.ts_pct ?? null
      const k = `${p.futtermittel_id}|${ts ?? ''}`
      const x = summe.get(k) ?? { id: p.futtermittel_id, ts, kg: 0 }
      x.kg += Number(p.kg_fs)
      summe.set(k, x)
    }
  const out: RationZeile[] = []
  for (const { id, ts, kg } of summe.values()) {
    const f: Futtermittel | null = s.rows('futtermittel', true).find((x) => x.id === id) ?? null
    out.push({
      name: f?.name ?? 'unbekanntes Futtermittel',
      gruppe: f?.gruppe ?? 'grund',
      kg_fs: kg / tage.length,
      ts_pct: ts ?? f?.ts_pct ?? null,
      nel_mj: f?.nel_mj ?? null,
    })
  }
  return out
}

/** Eingabe einer gespeicherten oder angefangenen Woche: Erfasstes aus der Woche, Ration und übrige Herden aus dem Store. */
export function wocheEingabe(s: Store, jahr: number, w: WeideWoche): WochenEingabe {
  const z = saisonLesen(s, jahr)
  const von = wocheVon(w.bis)
  const beginn = weidebeginn(s, jahr, z)
  let tage = weidetageKuehe(s, z.herden, von, w.bis).filter((d) => !beginn || d >= beginn)
  // ohne Aufenthalte (z.B. importierte Saison): die letzten Weidetage der Woche
  if (!tage.length && w.weidetage > 0) tage = Array.from({ length: Math.min(7, w.weidetage) }, (_, i) => addDaysIso(w.bis, -i)).reverse()
  const fl = flaecheVorschlag(s, z, von, w.bis)
  return {
    weidetage: w.weidetage,
    kuehe: w.kuehe,
    milch_kg: w.milch_kg,
    milch_tage: w.milch_tage,
    kaelbermilch_kg_tag: w.kaelbermilch_kg_tag,
    hausmilch_kg_tag: w.hausmilch_kg_tag,
    fett_pct: w.fett_pct,
    eiweiss_pct: w.eiweiss_pct,
    laktose_pct: w.laktose_pct,
    weidestunden: w.weidestunden,
    tierart: z.tierart,
    lg_kuh: saisonLg(z),
    zuschlag_pct: saisonZuschlag(z),
    ration: rationMittel(s, z, tage),
    flaeche_a: w.flaeche_a,
    uebrige: uebrigeHerden(s, z, fl.parzellen.map((p) => p.id), von, w.bis),
  }
}

/** Wochen eines Jahres (nach `bis`) */
export function wochenDesJahres(s: Store, jahr: number): WeideWoche[] {
  return s
    .rows('weide_wochen')
    .filter((w) => w.bis.startsWith(`${jahr}-`))
    .sort((a, b) => (a.bis < b.bis ? -1 : 1))
}

export interface SaisonZeile {
  woche: WeideWoche
  ergebnis: WochenErgebnis
  /** kumuliert seit Weidebeginn (nur abgeschlossene Wochen) */
  kum_ecm_ha_kuehe: number
  kum_ecm_ha_alle: number
  kum_mj_ha: number
}

/** Abgeschlossene Wochen eines Jahres mit Ergebnis und kumulierten Werten (Summe der Wochen, ohne Zellbezüge). */
export function saisonAuswerten(s: Store, jahr: number): SaisonZeile[] {
  let k = 0
  let a = 0
  let m = 0
  return wochenDesJahres(s, jahr)
    .filter((w) => w.abgeschlossen)
    .map((w) => {
      const ergebnis = wocheRechnen(wocheEingabe(s, jahr, w))
      k += ergebnis.ecm_ha_woche_kuehe ?? 0
      a += ergebnis.ecm_ha_woche_alle ?? 0
      m += ergebnis.mj_ha_woche ?? 0
      return { woche: w, ergebnis, kum_ecm_ha_kuehe: k, kum_ecm_ha_alle: a, kum_mj_ha: m }
    })
}

/**
 * Hinweise, die mehr als die Woche selbst brauchen: Sprung zur Vorwoche, veraltete Gehalte, Kühe ≠ Herde, Wuchshöhe ohne
 * Messart. Ergänzt die Hinweise aus `wocheRechnen`.
 */
export function kontextHinweise(s: Store, jahr: number, w: WeideWoche, e: WochenErgebnis): Hinweis[] {
  const out: Hinweis[] = []
  const z = saisonLesen(s, jahr)
  const frueher = wochenDesJahres(s, jahr).filter((x) => x.bis < w.bis && x.abgeschlossen)
  const vor = frueher[frueher.length - 1]
  if (vor && vor.bis === addDaysIso(w.bis, -7) && e.milch_tag != null) {
    const ev = wocheRechnen(wocheEingabe(s, jahr, vor))
    if (ev.milch_tag && Math.abs(e.milch_tag - ev.milch_tag) / ev.milch_tag > GRENZEN.milchSprung)
      out.push({ code: 'milch-sprung', art: 'info', text: 'Grosser Sprung bei der Milch gegenüber der Vorwoche – Tage der Abrechnung prüfen.' })
  }
  if (w.fett_pct != null && w.eiweiss_pct != null) {
    let gleich = 0
    for (let i = frueher.length - 1; i >= 0; i--) {
      if (frueher[i].fett_pct === w.fett_pct && frueher[i].eiweiss_pct === w.eiweiss_pct) gleich++
      else break
    }
    if (gleich >= GRENZEN.gehalteAlterWochen)
      out.push({ code: 'gehalte-alt', art: 'info', text: `Fett und Eiweiss seit ${gleich + 1} Wochen gleich – neue Milchprüfung eintragen?` })
  }
  const herde = kueheLautHerden(s, z)
  if (herde != null && w.kuehe != null && herde !== w.kuehe)
    out.push({ code: 'kuehe-herde', art: 'info', text: `In der Herde stehen ${herde} ${TIERARTEN[z.tierart ?? 'milchkuehe'].tiere}, in der Woche ${w.kuehe} – Herde nachführen?` })
  const von = wocheVon(w.bis)
  const ohne = s
    .rows('usage_entries')
    .filter((u) => u.usage_type === 'aufwuchshoehe' && u.entry_date >= von && u.entry_date <= w.bis && !u.messart)
  if (ohne.length) out.push({ code: 'messart-fehlt', art: 'info', text: `Wuchshöhe ohne Messart (${ohne.length}×) – Herbometer, Zollstock oder Schätzung nachtragen.` })
  return out
}

/** bestätigte Hinweise einer Woche */
export function hinweiseOk(w: Pick<WeideWoche, 'hinweise_ok'>): Set<string> {
  try {
    const l = JSON.parse(w.hinweise_ok || '[]')
    return new Set(Array.isArray(l) ? l.map(String) : [])
  } catch {
    return new Set()
  }
}

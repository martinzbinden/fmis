// Schlachtwert Rindvieh (Kälber, Rinder, Muni, Ochsen, Kühe): geschätztes Schlachtgewicht (SG) × Proviande-Wochenpreis
// nach CH-TAX. Reine Rechenfunktionen; Daten holt lib/carcassData.ts, die Tierseite und das Dashboard zeigen das Ergebnis.
//
// Schlachtgewicht, in dieser Reihenfolge:
//  1. eigene Schätzung oder Wägung, die jüngste zählt (Waage = Lebendgewicht, Messband = Brustumfang → Lebendgewicht,
//     Auge = Lebend- oder Schlachtgewicht), bis zum Schlachttermin mit der Wachstumskurve fortgeschrieben;
//  2. sonst die Wachstumskurve nach Alter, Geschlecht und Rasse (Vater und Mutter, sonst Rasse des Tiers), angepasst an
//     die früheren Schlachtabrechnungen des Betriebs (Verhältnis tatsächliches SG zu Kurve).
// Lebendgewicht → SG mit der Ausbeute (A%) der Proviande-Tabelle (Preis LG / Preis SG derselben Zeile).
//
// Preis: Kategorie nach Alter, Geschlecht und Abkalbung (KV, MT, MA, OB, RG, VK), Fleischigkeit und Fettklasse aus der
// jüngsten eigenen CH-TAX-Schätzung, sonst T3. Abzüge Fettklasse und Kälber-Alter nach der Proviande-Tabelle (Stand
// Woche 48/2026, ändern selten). Nicht berücksichtigt: Gewichtszuschläge/-abzüge (MT, OB, RG), Kühe unter 450 kg LG,
// Fleischfarbe.

import type { MeatBasis, MeatValue } from './meatValue'
import { normalizeWith, parseDeviceObject, type CalcSpec } from './calcSpec'

export type Fleshiness = 'C' | 'H' | '+' | 'T' | '-' | 'A' | 'X'
export const FLESHINESS: Fleshiness[] = ['C', 'H', '+', 'T', '-', 'A', 'X']
export type FatClass = 1 | 2 | 3 | 4 | 5
export const FAT_CLASSES: FatClass[] = [1, 2, 3, 4, 5]

/** CH-TAX-Kategorien Rindvieh (Proviande) */
export type CattleCategory = 'KV' | 'MT' | 'MA' | 'OB' | 'RG' | 'VK'
export const CATEGORY_LABEL: Record<CattleCategory, string> = {
  KV: 'Kalb (bis 240 Tage)',
  MT: 'Muni (241–600 Tage)',
  MA: 'Muni (über 600 Tage)',
  OB: 'Ochse',
  RG: 'Rind (241–900 Tage, nicht gekalbt)',
  VK: 'Kuh',
}
export const CATEGORY_SHORT: Record<CattleCategory, MeatValue['kind']> = { KV: 'Kalb', MT: 'Muni', MA: 'Muni', OB: 'Ochse', RG: 'Rind', VK: 'Kuh' }

/** CH-TAX ausgeschrieben, z.B. «T3» bzw. «+T3» (Proviande schreibt + und − vor das T) */
export const chtaxLabel = (f: Fleshiness, fat: FatClass) => `${f === '+' || f === '-' ? `${f === '-' ? '−' : '+'}T` : f}${fat}`

export type Sex = 'w' | 'm' | 'k' | null

/** Kategorie am Schlachttag. k = kastriert (Ochse). Rinder über 900 Tage und gekalbte Tiere gelten als Kuh. */
export function cattleCategory(sex: Sex, ageDays: number, calved: boolean): CattleCategory {
  if (ageDays <= 240) return 'KV'
  if (sex === 'm') return ageDays <= 600 ? 'MT' : 'MA'
  if (sex === 'k') return ageDays <= 840 ? 'OB' : 'VK'
  return calved || ageDays > 900 ? 'VK' : 'RG'
}

// ---- Preise ----

/** Wochenpreise «Kategorie Fleischigkeit» → CHF/kg SG und LG (Fettklasse 3), wie lib/proviande.ts (livestock) */
export type PriceTable = Record<string, { sg: number | null; lg: number | null }>

/** Proviande Woche 48/2026, falls die Wochenpreise (noch) nicht geladen sind. */
export const FALLBACK_CATTLE_PRICES: PriceTable = (() => {
  const t: PriceTable = {}
  const rows: [CattleCategory, (number | null)[], (number | null)[]][] = [
    ['MT', [12.1, 11.9, 11.7, 11.5, 11.3, 10.9, 10.6], [7.0, 6.8, 6.45, 6.1, 5.9, 5.55, 5.2]],
    ['OB', [12.1, 11.9, 11.7, 11.5, 11.3, 10.9, 10.6], [6.9, 6.65, 6.3, 6.0, 5.75, 5.45, 5.2]],
    ['RG', [12.1, 11.9, 11.7, 11.5, 11.3, null, null], [6.8, 6.55, 6.3, 6.0, 5.75, null, null]],
    ['KV', [19.5, 19.1, 18.8, 18.3, 17.9, 17.1, 15.3], [null, null, null, null, null, null, null]],
    ['VK', [10.65, 10.4, 10.2, 10.0, 9.65, 9.1, 8.45], [5.75, 5.4, 5.1, 4.8, 4.55, 4.2, 3.8]],
    ['MA', [9.65, 9.5, 9.35, 9.2, 8.95, 8.75, 8.3], [5.8, 5.5, 5.25, 4.95, 4.75, 4.55, 4.25]],
  ]
  for (const [c, sg, lg] of rows) FLESHINESS.forEach((f, i) => (t[`${c} ${f}`] = { sg: sg[i], lg: lg[i] }))
  return t
})()

/** Abzüge Fettklasse (CHF/kg SG) je Kategorie; VK und MA unterscheiden C–T und A–X. Proviande Woche 48/2026. */
const FAT_DEDUCTION: Record<CattleCategory, { ct: number[]; ax: number[] }> = {
  MT: { ct: [-0.9, -0.3, 0, -0.3, -0.9], ax: [-0.9, -0.3, 0, -0.3, -0.9] },
  OB: { ct: [-0.9, -0.3, 0, -0.3, -0.9], ax: [-0.9, -0.3, 0, -0.3, -0.9] },
  RG: { ct: [-0.9, -0.3, 0, -0.3, -0.9], ax: [-0.9, -0.3, 0, -0.3, -0.9] },
  KV: { ct: [-1.5, -0.4, 0, -0.2, -1.0], ax: [-1.5, -0.4, 0, -0.2, -1.0] },
  VK: { ct: [-0.2, 0, 0, -0.3, -0.7], ax: [-0.4, -0.1, 0, -0.3, -0.7] },
  MA: { ct: [-0.3, 0, 0, -0.3, -0.7], ax: [-0.3, 0, 0, -0.3, -0.7] },
}

/** Altersabzug Kälber 161–240 Tage (CHF/kg SG), Proviande Woche 48/2026. */
export function calfAgeDeduction(ageDays: number): number {
  if (ageDays <= 160 || ageDays > 240) return 0
  if (ageDays <= 180) return -0.1
  if (ageDays <= 190) return -0.5
  if (ageDays <= 200) return -0.7
  if (ageDays <= 210) return -0.9
  if (ageDays <= 220) return -1.1
  if (ageDays <= 230) return -1.3
  return -1.5
}

/** Ausbeute (A%) als Anteil, wenn die Tabelle keinen LG-Preis hat (Kälber; Proviande-Spalte A% Woche 48/2026). */
const FALLBACK_YIELD: Record<CattleCategory, number> = { KV: 0.58, MT: 0.53, MA: 0.54, OB: 0.52, RG: 0.52, VK: 0.48 }

/** Ausbeute SG/LG für Kategorie und Fleischigkeit: Preis LG / Preis SG derselben Zeile (= A% der Tabelle). */
export function carcassYield(cat: CattleCategory, f: Fleshiness, prices: PriceTable): number {
  for (const t of [prices, FALLBACK_CATTLE_PRICES]) {
    const row = t[`${cat === 'RG' && (f === 'A' || f === 'X') ? 'VK' : cat} ${f}`]
    if (row?.sg && row.lg) return Math.round((row.lg / row.sg) * 100) / 100
  }
  return FALLBACK_YIELD[cat]
}

export interface CattlePrice {
  /** Grundpreis der Zeile (Fettklasse 3), CHF/kg SG */
  base: number
  fat: number
  age: number
  /** nach Abzügen, vor dem Betriebsfaktor */
  perKg: number
  /** Preis aus der Ersatztabelle (Wochenpreise nicht geladen) */
  fallback: boolean
}

export function cattlePrice(cat: CattleCategory, f: Fleshiness, fat: FatClass, ageDays: number, prices: PriceTable): CattlePrice | null {
  // Rinder A–X werden zum Preis VK A–X abgerechnet
  const key = `${cat === 'RG' && (f === 'A' || f === 'X') ? 'VK' : cat} ${f}`
  let base = prices[key]?.sg ?? null
  let fallback = false
  if (base == null) {
    base = FALLBACK_CATTLE_PRICES[key]?.sg ?? null
    fallback = true
  }
  if (base == null) return null
  const d = FAT_DEDUCTION[cat]
  const fatDed = (f === 'A' || f === 'X' ? d.ax : d.ct)[fat - 1] ?? 0
  const age = cat === 'KV' ? calfAgeDeduction(ageDays) : 0
  return { base, fat: fatDed, age, perKg: Math.round((base + fatDed + age) * 100) / 100, fallback }
}

// ---- Wachstum ----

/** Rassenprofil: ausgewachsenes Lebendgewicht einer Kuh (kg). Tageszunahmen werden damit skaliert. */
const MATURE_KG: Record<string, number> = {
  HO: 700, RH: 680, RF: 680, SF: 720, SI: 750, FV: 720, BS: 680, BV: 680, OB: 620, JE: 450, EV: 450, HR: 520, HI: 450,
  LM: 750, CH: 800, AN: 650, AA: 650, LI: 700, BD: 780, PI: 720, DX: 350, GA: 600, HE: 650, SL: 750,
}
export const DEFAULT_MATURE_KG = 650

export function matureKg(breed: string | null | undefined): number | null {
  if (!breed) return null
  return MATURE_KG[breed.trim().toUpperCase().slice(0, 2)] ?? null
}

/** Rasse aus Abstammung: Mittel aus Vater und Mutter, sonst die Rasse des Tiers, sonst Standard. */
export function breedMature(own: string | null, sire: string | null, dam: string | null): { kg: number; basis: string } {
  const s = matureKg(sire)
  const d = matureKg(dam)
  if (s && d) return { kg: Math.round((s + d) / 2), basis: `Vater ${sire} × Mutter ${dam}` }
  const o = matureKg(own)
  if (o && s && s !== o) return { kg: Math.round((s + o) / 2), basis: `${own} × Vater ${sire}` }
  if (o) return { kg: o, basis: `Rasse ${own}` }
  if (s) return { kg: Math.round((s + DEFAULT_MATURE_KG) / 2), basis: `Vater ${sire}` }
  return { kg: DEFAULT_MATURE_KG, basis: 'Rasse unbekannt' }
}

const BIRTH_KG = 42

/** Lebendgewicht nach Alter (Tage): Tageszunahmen in Stufen, skaliert nach Rasse; männlich schwerer, mit Obergrenze. */
export function modelLiveKg(ageDays: number, mature: number, sex: Sex): number {
  const scale = mature / DEFAULT_MATURE_KG
  const male = sex === 'm' || sex === 'k'
  const m = male ? (sex === 'm' ? 1.25 : 1.12) : 1
  const steps: [number, number][] = [
    [180, 0.85],
    [450, 0.85],
    [800, 0.7],
    [Infinity, 0.35],
  ]
  let kg = BIRTH_KG * scale
  let from = 0
  for (const [to, adg] of steps) {
    const d = Math.min(Math.max(ageDays, 0), to) - from
    if (d <= 0) break
    kg += d * adg * scale * m
    from = to
  }
  const cap = mature * (sex === 'm' ? 1.5 : sex === 'k' ? 1.25 : 1)
  return Math.round(Math.min(kg, cap))
}

/** Lebendgewicht aus dem Brustumfang (cm), Messband. Heinrichs et al. 1992 (Holstein-Rinder), gültig etwa 80–230 cm. */
export const GIRTH_MIN_CM = 70
export const GIRTH_MAX_CM = 260
export function girthToLiveKg(cm: number): number | null {
  if (!Number.isFinite(cm) || cm < GIRTH_MIN_CM || cm > GIRTH_MAX_CM) return null
  return Math.round(102.7 - 2.875 * cm + 0.02689 * cm * cm)
}

// ---- Schätzungen und Ergebnis ----

export type WeightMethod = 'waage' | 'messband' | 'auge'
export const METHOD_LABEL: Record<WeightMethod, string> = { waage: 'Waage', messband: 'Messband', auge: 'Auge' }

export interface WeightObs {
  date: string
  method: WeightMethod
  /** Lebendgewicht (Waage, Messband, Auge LG) */
  liveKg?: number | null
  /** Schlachtgewicht (Auge SG) */
  carcassKg?: number | null
}

export interface ChtaxObs {
  date: string
  fleshiness: Fleshiness
  fat: FatClass
}

export interface CattleInput {
  birthDate: string | null
  sex: Sex
  calved: boolean
  breed: string | null
  sireBreed: string | null
  damBreed: string | null
  weights: WeightObs[]
  chtax: ChtaxObs[]
  /** erwartete erste Abkalbung (letzte Belegung + Tragzeit, ohne «leer» danach): ab dann Kuh-Preis */
  expectedCalving?: string | null
}

export interface CattleSettings {
  /** Schlachttermin (JJJJ-MM-TT), leer = heute */
  slaughterDate: string
  /** Abzüge je Tier (Waagschein, Abgaben), Fr. */
  feePerAnimal: number
  /** Transport je Tier, Fr. */
  transportPerAnimal: number
  /** erzielter Preis im Verhältnis zum Wochenpreis */
  priceFactor: number
}

export const DEFAULT_CATTLE_SETTINGS: CattleSettings = { slaughterDate: '', feePerAnimal: 0, transportPerAnimal: 0, priceFactor: 1 }

/** Anpassung an die eigenen Abrechnungen: Faktor tatsächliches SG / Kurve, getrennt Kälber und ältere Tiere. */
export interface Calibration {
  calf: { factor: number; n: number } | null
  adult: { factor: number; n: number } | null
}

const DAY = 86_400_000
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)

export interface CattleValue {
  category: CattleCategory
  ageDays: number
  /** geschätztes Schlachtgewicht */
  kg: number
  liveKg: number | null
  /** woher das Gewicht stammt, z.B. «Messband 12.10.2026» oder «Alter + Rasse HO, Abrechnungen ×1.05 (4)» */
  weightBasis: string
  fleshiness: Fleshiness
  fat: FatClass
  /** woher die Taxierung stammt: «eigene Schätzung 12.10.2026» oder «Annahme T3» */
  chtaxBasis: string
  /** Klassierung erfasst (sonst Annahme T3) und ihr Datum */
  classified: boolean
  chtaxDate: string | null
  /** Ausbeute SG/LG (Anteil), mit der gerechnet wurde */
  yieldPct: number
  /** SG aus dem Lebendgewicht über die Ausbeute (sonst SG direkt geschätzt, Auge SG) */
  fromLive: boolean
  /** Herkunft des Gewichts: Waage, Messband, Auge oder null = Wachstumskurve (Alter + Rasse) */
  weightMethod: WeightMethod | null
  weightDate: string | null
  /** Gewicht bis zum Schlachttermin mit der Kurve fortgeschrieben */
  projected: boolean
  price: CattlePrice
  /** Preis je kg nach Betriebsfaktor */
  pricePerKg: number
  gross: number
  net: number
}

const fmt = (iso: string) => iso.split('-').reverse().join('.')

export function cattleValue(input: CattleInput, date: string, prices: PriceTable, settings: CattleSettings = DEFAULT_CATTLE_SETTINGS, calib: Calibration | null = null): CattleValue | null {
  if (!input.birthDate) return null
  const ageDays = days(input.birthDate, date)
  if (ageDays < 0) return null
  const category = cattleCategory(input.sex, ageDays, input.calved)
  const tax = [...input.chtax].filter((c) => c.date <= date).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null
  const fleshiness = tax?.fleshiness ?? 'T'
  const fat = tax?.fat ?? 3
  const price = cattlePrice(category, fleshiness, fat, ageDays, prices)
  if (!price) return null
  const yieldPct = carcassYield(category, fleshiness, prices)
  const breed = breedMature(input.breed, input.sireBreed, input.damBreed)
  const curve = (d: number) => modelLiveKg(d, breed.kg, input.sex)

  let kg: number
  let liveKg: number | null
  let weightBasis: string
  let fromLive = true
  let projected = false
  const obs = [...input.weights].filter((w) => w.date <= date && ((w.liveKg ?? 0) > 0 || (w.carcassKg ?? 0) > 0)).sort((a, b) => b.date.localeCompare(a.date))[0]
  if (obs) {
    // bis zum Schlachttermin mit der Kurve fortschreiben (Verhältnis, damit schwere Tiere schwer bleiben)
    const at = Math.max(0, days(input.birthDate, obs.date))
    const grow = curve(at) > 0 ? curve(ageDays) / curve(at) : 1
    projected = obs.date < date && Math.abs(grow - 1) > 0.01
    if (obs.carcassKg) {
      kg = obs.carcassKg * grow
      liveKg = kg / yieldPct
      fromLive = false
    } else {
      liveKg = (obs.liveKg as number) * grow
      kg = liveKg * yieldPct
    }
    weightBasis = `${METHOD_LABEL[obs.method]} ${fmt(obs.date)}${obs.carcassKg ? ' (SG)' : ''}${projected ? ', fortgeschrieben' : ''}`
  } else {
    const c = category === 'KV' ? calib?.calf : calib?.adult
    const factor = c && c.n >= 2 ? c.factor : 1
    liveKg = curve(ageDays) * factor
    kg = liveKg * yieldPct
    weightBasis = `Alter + ${breed.basis}${c && c.n >= 2 ? `, Abrechnungen ×${factor.toFixed(2)} (${c.n})` : ''}`
  }
  kg = Math.round(kg)
  liveKg = liveKg != null ? Math.round(liveKg) : null
  const pricePerKg = Math.round(price.perKg * settings.priceFactor * 100) / 100
  const gross = kg * pricePerKg
  return {
    category,
    ageDays,
    kg,
    liveKg,
    weightBasis,
    fleshiness,
    fat,
    chtaxBasis: tax ? `eigene Schätzung ${fmt(tax.date)}` : 'Annahme T3',
    classified: !!tax,
    chtaxDate: tax?.date ?? null,
    yieldPct,
    fromLive,
    weightMethod: obs ? obs.method : null,
    weightDate: obs ? obs.date : null,
    projected,
    price,
    pricePerKg,
    gross,
    net: gross - settings.feePerAnimal - settings.transportPerAnimal,
  }
}

/** Faktor aus früheren Abrechnungen: Median von tatsächlichem SG / Kurve am Schlachttag. */
export function calibrate(records: { carcassKg: number; ageDays: number; sex: Sex; calved: boolean; mature: number; yieldPct?: number }[]): Calibration {
  const ratios = (calf: boolean) =>
    records
      .filter((r) => r.carcassKg > 0 && r.ageDays > 0 && (r.ageDays <= 240) === calf)
      .map((r) => {
        const cat = cattleCategory(r.sex, r.ageDays, r.calved)
        const sg = modelLiveKg(r.ageDays, r.mature, r.sex) * (r.yieldPct ?? FALLBACK_YIELD[cat])
        return r.carcassKg / sg
      })
      .filter((x) => x > 0.4 && x < 2.5)
      .sort((a, b) => a - b)
  const pick = (xs: number[]) => (xs.length ? { factor: Math.round(Math.min(1.5, Math.max(0.6, xs[Math.floor((xs.length - 1) / 2)] / 2 + xs[Math.ceil((xs.length - 1) / 2)] / 2)) * 100) / 100, n: xs.length } : null)
  return { calf: pick(ratios(true)), adult: pick(ratios(false)) }
}

/** Preisklasse wie bei Proviande, z.B. «VK T3» oder «RG +T4» */
export const cattleClassLabel = (v: Pick<CattleValue, 'category' | 'fleshiness' | 'fat'>) => `${v.category} ${chtaxLabel(v.fleshiness, v.fat)}`

/** Zeile der Proviande-Tabelle (Fettklasse 3), aus der der Grundpreis stammt */
const priceRowLabel = (v: Pick<CattleValue, 'category' | 'fleshiness'>) => `${v.category === 'RG' && (v.fleshiness === 'A' || v.fleshiness === 'X') ? 'VK' : v.category} ${chtaxLabel(v.fleshiness, 3)}`

const signed = (x: number) => `${x < 0 ? '−' : '+'}${Math.abs(x).toFixed(2)}`

/** Grundlagen für die Herleitung auf der Karte (lib/meatValue.ts meatDerivation): Klasse, Gewicht, Preis und Preiswoche.
 * `week` = Woche der geladenen Proviande-Preise; null = noch nicht geladen (Ersatztabelle). */
export function cattleBasis(v: CattleValue, week: string | null, settings: CattleSettings = DEFAULT_CATTLE_SETTINGS): MeatBasis {
  const weightNote =
    v.weightMethod && v.weightDate
      ? `${METHOD_LABEL[v.weightMethod]} ${fmt(v.weightDate)}${v.fromLive ? '' : ' (SG von Auge)'}${v.projected ? ', bis zum Schlachttermin fortgeschrieben' : ''}`
      : `Vorgabe nach ${v.weightBasis}`
  const parts = [`${priceRowLabel(v)} ${v.price.base.toFixed(2)}`]
  if (v.price.fat) parts.push(`Fett ${signed(v.price.fat)}`)
  if (v.price.age) parts.push(`Alter ${signed(v.price.age)}`)
  const priceNote = `${parts.join(', ')}${settings.priceFactor !== 1 ? ` × ${settings.priceFactor}` : ''}`
  const priceWeek = !week
    ? 'Ersatzpreis Proviande Woche 48/2026 (Wochenpreise nicht geladen)'
    : v.price.fallback
      ? `Ersatzpreis Woche 48/2026: Proviande Woche ${week} ohne Preis ${priceRowLabel(v)}`
      : `Proviande Woche ${week}`
  return {
    classLabel: cattleClassLabel(v),
    classAssumed: !v.classified,
    classNote: v.classified && v.chtaxDate ? `klassiert ${fmt(v.chtaxDate)}` : 'nicht klassiert, Annahme T3',
    liveKg: v.fromLive ? v.liveKg : null,
    yieldPct: v.fromLive ? v.yieldPct : null,
    // gemessen ist nur die Waage am Schlachttermin selbst; Messband, Auge, Kurve und Fortschreibung sind Schätzungen
    weightMeasured: v.weightMethod === 'waage' && !v.projected,
    weightNote,
    priceNote,
    priceWeek,
    fees: settings.feePerAnimal + settings.transportPerAnimal,
  }
}

/** Für Dashboard-Karten und Spaltensummen (gleiche Form wie der Fleischwert der Schafe). Mit `basis` steht auf der Karte,
 * worauf der Wert beruht (Klasse, Gewicht, Preiswoche). */
export function asMeatValue(v: CattleValue, boundary?: CattleBoundary | null, basis?: MeatBasis): MeatValue {
  return {
    boundary: boundary ? { days: boundary.days, loss: boundary.loss, text: boundary.text } : null,
    band: v.category === 'KV' ? 'kalb' : v.category === 'VK' ? 'kuh' : 'rind',
    kind: CATEGORY_SHORT[v.category],
    ageDays: v.ageDays,
    kg: v.kg,
    pricePerKg: v.pricePerKg,
    gross: v.gross,
    net: v.net,
    ...(basis ? { basis } : {}),
  }
}

// Einstellungen: auf allen Geräten gleich, Grundwert der Tierart und Abweichung je Tiergruppe (Modul tiere,
// lib/calcSettings.ts); je Tier gelten die Werte seiner Gruppe (hooks/useCalcSet.ts).

/** Gespeicherte Werte: Schlachttermin als Datum oder leer, sonst endliche Zahlen ab 0. */
export const acceptCattleSettings = (key: string, v: unknown): boolean =>
  key === 'slaughterDate' ? typeof v === 'string' && /^(\d{4}-\d{2}-\d{2})?$/.test(v) : typeof v === 'number' && Number.isFinite(v) && v >= 0

/** Bis 12.2026 lagen die Werte je Gerät unter diesem Schlüssel; nur noch für die einmalige Übernahme gelesen. */
export const deviceCattleKey = (moduleKey: string) => `${moduleKey}_cattle_value_settings`

export function parseDeviceCattle(raw: string | null): CattleSettings | null {
  const v = parseDeviceObject(raw)
  if (!v) return null
  const out = { ...DEFAULT_CATTLE_SETTINGS }
  if (acceptCattleSettings('slaughterDate', v.slaughterDate)) out.slaughterDate = v.slaughterDate as string
  for (const k of ['feePerAnimal', 'transportPerAnimal', 'priceFactor'] as const) {
    const n = Number(v[k])
    if (v[k] != null && Number.isFinite(n) && n >= 0) out[k] = n
  }
  return out
}

export const CATTLE_VALUE_SPEC: CalcSpec<CattleSettings> = {
  kind: 'cattleValue',
  label: 'Schlachtwert',
  // nur Rindvieh; Schafe rechnen mit lib/meatValue.ts
  defaults: { sheep: DEFAULT_CATTLE_SETTINGS, cattle: DEFAULT_CATTLE_SETTINGS },
  accept: acceptCattleSettings,
  normalize: normalizeWith<CattleSettings>(acceptCattleSettings),
  deviceKey: deviceCattleKey,
  parseDevice: parseDeviceCattle,
}

// ---- Preisgrenzen ----

/** So weit voraus (Tage) warnt der Hinweis vor einer Preisgrenze, mindestens bis zum Schlachttermin. */
export const BOUNDARY_HORIZON_DAYS = 60

/** Nächste Preisgrenze: Kalb → Muni/Rind (241 Tage), Muni → Muni über 600 Tage (601), Ochse → Kuh-Preis (841),
 * Rind → Kuh-Preis (901 Tage oder erwartete Abkalbung, was früher kommt). */
export interface CattleBoundary {
  /** erster Tag in der neuen Kategorie */
  date: string
  /** Tage ab heute */
  days: number
  from: CattleCategory
  to: CattleCategory
  reason: 'alter' | 'abkalbung'
  /** Mindererlös am ersten Tag der neuen Kategorie (Fr., gleiches Schlachtgewicht) */
  loss: number
  /** ausgeschrieben, z.B. «ab 12.12.2026 Kuh-Preis (in 18 Tagen): ca. −450 Fr.» */
  text: string
}

const LIMIT_AGE: Partial<Record<CattleCategory, number>> = { KV: 241, MT: 601, OB: 841, RG: 901 }

const addDaysIso = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)

export function cattleBoundary(
  input: CattleInput,
  today: string,
  prices: PriceTable,
  settings: CattleSettings = DEFAULT_CATTLE_SETTINGS,
  calib: Calibration | null = null,
): CattleBoundary | null {
  if (!input.birthDate) return null
  const age = days(input.birthDate, today)
  if (age < 0) return null
  const from = cattleCategory(input.sex, age, input.calved)
  const limit = LIMIT_AGE[from]
  if (limit == null) return null
  let date = addDaysIso(input.birthDate, limit)
  let reason: CattleBoundary['reason'] = 'alter'
  if (from === 'RG' && input.expectedCalving && input.expectedCalving > today && input.expectedCalving < date) {
    date = input.expectedCalving
    reason = 'abkalbung'
  }
  const d = days(today, date)
  const horizon = Math.max(BOUNDARY_HORIZON_DAYS, settings.slaughterDate ? days(today, settings.slaughterDate) : 0)
  if (d <= 0 || d > horizon) return null
  const before = cattleValue(input, addDaysIso(date, -1), prices, settings, calib)
  const after = cattleValue(reason === 'abkalbung' ? { ...input, calved: true } : input, date, prices, settings, calib)
  if (!before || !after || after.category === before.category) return null
  const loss = Math.round(before.kg * (before.pricePerKg - after.pricePerKg))
  if (loss <= 0) return null
  const to = after.category
  const toLabel = to === 'MA' ? 'Preis Muni über 600 Tage' : `${CATEGORY_SHORT[to]}-Preis`
  const when = `in ${d} ${d === 1 ? 'Tag' : 'Tagen'}`
  const text =
    reason === 'abkalbung'
      ? `Abkalbung erwartet ${fmt(date)} (${when}), danach ${toLabel}: ca. −${loss.toLocaleString('de-CH')} Fr.`
      : `ab ${fmt(date)} ${toLabel} (${when}): ca. −${loss.toLocaleString('de-CH')} Fr.`
  return { date, days: d, from, to, reason, loss, text }
}

// Fleischwert (Schlachterlös) eines Schafs, geschätzt aus Alter und Proviande-Preis — für das Dashboard
// (pages/Board.tsx), um Schlachtgruppen zu vergleichen. Die Vorgaben stammen aus den Abrechnungen
// der Schlachtbetriebe: Schlachtgewicht (SG) je Altersstufe, erzielter Preis im Verhältnis zum Wochenpreis T3,
// Abzüge je Tier. Abrechnungen 2025–2026 (76 Lämmer, 62 mit Geburtsdatum): bis 120 Tage Ø 15.8 kg, 121–150 Tage
// Ø 17.0 kg; das Alter erklärt wenig, die Jahreszeit mehr (Winterlämmer 17–19 kg, August 14 kg). Ältere Lämmer:
// Annahme des Betriebs 20 kg, bis Abrechnungen anderes zeigen. Schafe nach Laktationstagen am Schlachttag:
// frisch abgelammt leichter (21 kg), ab 200 Tagen schwer (25 kg), dazwischen linear.

import { normalizeWith, parseDeviceObject, type CalcSpec } from './calcSpec'

export interface MeatSettings {
  /** Schlachttermin (JJJJ-MM-TT), leer = heute */
  slaughterDate: string
  /** Alter, ab dem ein Tier nicht mehr als Lamm zählt (Tage) */
  lambMaxDays: number
  /** Lamm: SG bis 120 Tage / bis 210 Tage / älter (kg) */
  lambKgYoung: number
  lambKgMid: number
  lambKgOld: number
  /** Schaf: SG frisch abgelammt / ab `sheepLateDays` Laktationstagen (kg); dazwischen linear, ohne Ablammung schwer */
  sheepKgFresh: number
  sheepKgLate: number
  sheepLateDays: number
  /** erzielter Preis im Verhältnis zum Wochenpreis T3 */
  lambFactor: number
  sheepFactor: number
  /** Abzüge je Tier: Waagschein 3.00 + TS-Prävention 0.40 + Proviande 0.28 */
  feePerAnimal: number
  /** Transport je Tier (150 Fr. für 20 Tiere) */
  transportPerAnimal: number
}

export const DEFAULT_MEAT_SETTINGS: MeatSettings = {
  slaughterDate: '',
  lambMaxDays: 420,
  lambKgYoung: 15.8,
  lambKgMid: 17,
  // in den Abrechnungen 2025 kaum ältere Lämmer (13.2 kg); Annahme des Betriebs ab 15.11.2026: 20 kg
  lambKgOld: 20,
  sheepKgFresh: 21,
  sheepKgLate: 25,
  sheepLateDays: 200,
  lambFactor: 0.95,
  sheepFactor: 1,
  feePerAnimal: 3.68,
  transportPerAnimal: 7.5,
}

export interface MeatPrices {
  /** Lämmer LA T3, CHF/kg SG */
  lamb: number
  /** Schafe SM T3, CHF/kg SG */
  sheep: number
  /** Lämmer LA H3 / LA C3 (Proviande), falls bekannt: für die Grenzen im Balken */
  lambH?: number | null
  lambC?: number | null
  /** Woche der Proviande-Preise (z.B. «48/2026»); null = Ersatzpreise, Wochenpreise nicht geladen */
  week?: string | null
}

/** Falls die Proviande-Preise noch nicht geladen sind (Stand Woche 47/2026). */
export const FALLBACK_MEAT_PRICES: MeatPrices = { lamb: 13.4, sheep: 6.3 }

/** Bereiche für die Grafik: Schaf (ein Bereich) und Lamm nach Alter (wie die Gewichtsstufen). */
export type MeatBand = 'lamm1' | 'lamm2' | 'lamm3' | 'schaf' | 'kalb' | 'rind' | 'kuh'
export const MEAT_BANDS: MeatBand[] = ['lamm1', 'lamm2', 'lamm3', 'schaf', 'kalb', 'rind', 'kuh']
export const MEAT_BAND_LABEL: Record<MeatBand, string> = { lamm1: 'Lamm bis 120 T.', lamm2: 'Lamm bis 210 T.', lamm3: 'Lamm älter', schaf: 'Schaf', kalb: 'Kalb', rind: 'Rind, Muni, Ochse', kuh: 'Kuh' }
/** Tailwind-Klassen je Bereich (Balken); helle bis dunkle Grüntöne für die Lämmer, Grau für Schafe */
export const MEAT_BAND_BAR: Record<MeatBand, string> = { lamm1: 'bg-lime-300', lamm2: 'bg-green-500', lamm3: 'bg-green-800', schaf: 'bg-stone-500', kalb: 'bg-lime-300', rind: 'bg-green-600', kuh: 'bg-stone-500' }
/** Rindvieh (lib/carcassValue.ts) */
export const CATTLE_BANDS: ReadonlySet<MeatBand> = new Set(['kalb', 'rind', 'kuh'])

export interface MeatValue {
  band: MeatBand
  kind: 'Lamm' | 'Schaf' | 'Kalb' | 'Rind' | 'Muni' | 'Ochse' | 'Kuh'
  ageDays: number
  kg: number
  pricePerKg: number
  /** Erlös vor Abzügen */
  gross: number
  /** nach Waagschein-Abzügen und Transport */
  net: number
  /** Rindvieh: nächste Preisgrenze (Alter, Abkalbung) bald — Hinweis auf der Karte */
  boundary?: { days: number; loss: number; text: string } | null
  /** worauf der Wert beruht (Klasse, Gewicht, Preis, Preiswoche) — für die Herleitung (meatDerivation) */
  basis?: MeatBasis
}

/** Grundlagen des Fleischwerts, damit die Karte ausweisen kann, womit gerechnet wurde. */
export interface MeatBasis {
  /** Preisklasse wie bei Proviande, z.B. «VK T3», «LA T3» */
  classLabel: string
  /** Klasse nicht erfasst, nur angenommen bzw. Vorgabe */
  classAssumed: boolean
  /** z.B. «klassiert 12.10.2026», «nicht klassiert, Annahme T3», «Vorgabe T3» */
  classNote: string
  /** SG aus dem Lebendgewicht über die Ausbeute: LG (kg) und Ausbeute (Anteil); sonst null (SG direkt) */
  liveKg: number | null
  yieldPct: number | null
  /** Gewicht gemessen (Waage, nicht fortgeschrieben); sonst Schätzung oder Vorgabe («ca.») */
  weightMeasured: boolean
  /** Herkunft des Gewichts, z.B. «Waage 12.10.2026», «Messband 03.11.2026, bis zum Schlachttermin fortgeschrieben», «Vorgabe Lamm bis 120 T.» */
  weightNote: string
  /** Preis je kg: Zeile und Zu-/Abschläge, z.B. «VK T3 10.20, Fett −0.30» oder «LA T3 13.40 × 0.95» */
  priceNote: string
  /** Preiswoche, z.B. «Proviande Woche 48/2026» oder ein Hinweis auf Ersatzpreise */
  priceWeek: string
  /** Abzüge und Transport je Tier (Fr.) */
  fees: number
}

const DAY = 86_400_000
export const ageOnDate = (birthIso: string, dateIso: string) => Math.round((Date.parse(`${dateIso}T00:00:00Z`) - Date.parse(`${birthIso}T00:00:00Z`)) / DAY)

/** Schaf: SG nach Laktationstagen am Schlachttag (frisch leichter, ab sheepLateDays schwer); ohne Ablammung schwer. */
export function sheepKg(lastBirth: string | null | undefined, date: string, s: MeatSettings): number {
  if (!lastBirth) return s.sheepKgLate
  const dim = ageOnDate(lastBirth, date)
  if (dim < 0 || dim >= s.sheepLateDays || s.sheepLateDays <= 0) return s.sheepKgLate
  return Math.round((s.sheepKgFresh + ((s.sheepKgLate - s.sheepKgFresh) * dim) / s.sheepLateDays) * 2) / 2
}

export function meatValue(birthDate: string | null, date: string, s: MeatSettings, p: MeatPrices, lastBirth: string | null = null): MeatValue | null {
  if (!birthDate) return null
  const ageDays = ageOnDate(birthDate, date)
  if (ageDays < 0) return null
  const lamb = ageDays < s.lambMaxDays
  const kg = lamb ? (ageDays <= 120 ? s.lambKgYoung : ageDays <= 210 ? s.lambKgMid : s.lambKgOld) : sheepKg(lastBirth, date, s)
  const pricePerKg = (lamb ? p.lamb * s.lambFactor : p.sheep * s.sheepFactor)
  const gross = kg * pricePerKg
  const band: MeatBand = lamb ? (ageDays <= 120 ? 'lamm1' : ageDays <= 210 ? 'lamm2' : 'lamm3') : 'schaf'
  const classLabel = lamb ? 'LA T3' : 'SM T3'
  const factor = lamb ? s.lambFactor : s.sheepFactor
  const dim = !lamb && lastBirth ? ageOnDate(lastBirth, date) : null
  const basis: MeatBasis = {
    classLabel,
    classAssumed: true,
    classNote: 'Vorgabe T3',
    liveKg: null,
    yieldPct: null,
    weightMeasured: false,
    weightNote: lamb ? `Vorgabe ${MEAT_BAND_LABEL[band]}` : `Vorgabe Schaf${dim != null && dim >= 0 ? `, ${dim} Laktationstage` : ', ohne Ablammung'}`,
    priceNote: `${classLabel} ${(lamb ? p.lamb : p.sheep).toFixed(2)}${factor !== 1 ? ` × ${factor}` : ''}`,
    priceWeek: p.week ? `Proviande Woche ${p.week}` : 'Ersatzpreis Proviande Woche 47/2026 (Wochenpreise nicht geladen)',
    fees: s.feePerAnimal + s.transportPerAnimal,
  }
  return { band, kind: lamb ? 'Lamm' : 'Schaf', ageDays, kg, pricePerKg, gross, net: gross - s.feePerAnimal - s.transportPerAnimal, basis }
}

const frDe = (v: number) => Math.round(v).toLocaleString('de-CH')
const kgDe = (v: number) => v.toLocaleString('de-CH', { maximumFractionDigits: 1 })

/** Herleitung des Fleischwerts in Zeilen, z.B.
 *   «640 kg LG × 50 % = ca. 320 kg SG»
 *   «ca. 320 kg SG × 8.40 Fr./kg = 2’688 Fr.»
 *   «− 11.18 Fr. Abzüge = 2’677 Fr.» (nur mit Abzügen)
 *   «Klasse VK T3 (nicht klassiert, Annahme T3) · Preis VK T3 8.40 · Proviande Woche 48/2026»
 *   «Gewicht: Waage 12.10.2026»
 * Schätzungen und Vorgaben tragen «ca.», gemessene Gewichte nicht. Ohne Grundlagen (basis) leer. */
export function meatDerivation(v: MeatValue): string[] {
  return [...meatCalcLines(v), ...meatBasisLines(v)]
}

/** Nur die Rechnung (LG → SG, SG × Preis, Abzüge). */
export function meatCalcLines(v: MeatValue): string[] {
  const b = v.basis
  if (!b) return []
  const out: string[] = []
  const fromLive = b.liveKg != null && b.yieldPct != null
  // SG ist nur gemessen, wenn es selbst gemessen wurde; über die Ausbeute (Tabellenwert) gerechnet bleibt es eine Schätzung
  const sgCa = fromLive || !b.weightMeasured ? 'ca. ' : ''
  if (fromLive) out.push(`${b.weightMeasured ? '' : 'ca. '}${kgDe(b.liveKg as number)} kg LG × ${Math.round((b.yieldPct as number) * 100)} % Ausbeute = ca. ${kgDe(v.kg)} kg SG`)
  out.push(`${sgCa}${kgDe(v.kg)} kg SG × ${v.pricePerKg.toFixed(2)} Fr./kg = ${frDe(v.gross)} Fr.`)
  if (b.fees > 0) out.push(`− ${b.fees.toFixed(2)} Fr. Abzüge = ${frDe(v.net)} Fr.`)
  return out
}

/** Nur die Grundlagen: Klasse mit Herkunft, Preis mit Woche, Herkunft des Gewichts. */
export function meatBasisLines(v: MeatValue): string[] {
  const b = v.basis
  if (!b) return []
  return [`Klasse ${b.classLabel} (${b.classNote}) · Preis ${b.priceNote} · ${b.priceWeek}`, `Gewicht: ${b.weightNote}`]
}

/** Kurz für die Karte: Klasse und Gewicht, z.B. «VK T3 320 kg»; nicht klassiert mit «?» («VK T3? 320 kg»). Schafe wie bisher. */
export function meatShort(v: MeatValue): string {
  if (!v.basis || !CATTLE_BANDS.has(v.band)) return `${v.kind} ${v.kg} kg`
  return `${v.basis.classLabel}${v.basis.classAssumed ? '?' : ''} ${kgDe(v.kg)} kg`
}

export interface MeatSum {
  /** Jungtiere (Lämmer, Kälber) */
  lambs: number
  /** ältere Tiere (Schafe; Rinder, Muni, Ochsen, Kühe) */
  sheep: number
  unknown: number
  gross: number
  net: number
  /** Tiere und Wert nach Bereich (für den Balken) */
  byBand: Record<MeatBand, { n: number; net: number }>
}

export function sumMeat(values: (MeatValue | null)[]): MeatSum {
  const out: MeatSum = { lambs: 0, sheep: 0, unknown: 0, gross: 0, net: 0, byBand: Object.fromEntries(MEAT_BANDS.map((b) => [b, { n: 0, net: 0 }])) as MeatSum['byBand'] }
  for (const v of values) {
    if (!v) out.unknown++
    else {
      if (v.kind === 'Lamm' || v.kind === 'Kalb') out.lambs++
      else out.sheep++
      out.gross += v.gross
      out.net += v.net
      out.byBand[v.band].n++
      out.byBand[v.band].net += v.net
    }
  }
  return out
}

// Einstellungen: auf allen Geräten gleich, Grundwert der Tierart und Abweichung je Tiergruppe (Modul tiere,
// lib/calcSettings.ts); je Tier gelten die Werte seiner Gruppe (hooks/useCalcSet.ts).
const DATE_OR_EMPTY = /^\d{4}-\d{2}-\d{2}$|^$/

/** Gespeicherte Werte: Schlachttermin als Datum oder leer, sonst endliche Zahlen ab 0. */
export const acceptMeatSettings = (key: string, v: unknown): boolean =>
  key === 'slaughterDate' ? typeof v === 'string' && DATE_OR_EMPTY.test(v) : typeof v === 'number' && Number.isFinite(v) && v >= 0

/** Alte Vorgaben auf die neuen heben (Werte, die so nie jemand eingetragen hat). */
export function liftOldMeatDefaults(s: MeatSettings): MeatSettings {
  const out = { ...s }
  // alte Vorgabe 13.2 kg (aus zu wenigen Abrechnungen) auf die neue heben
  if (out.lambKgOld === 13.2) out.lambKgOld = DEFAULT_MEAT_SETTINGS.lambKgOld
  // alte Vorgaben 14.5 / 14.8 kg (vor den Abrechnungen 2025–2026) auf die neuen heben
  if (out.lambKgYoung === 14.5) out.lambKgYoung = DEFAULT_MEAT_SETTINGS.lambKgYoung
  if (out.lambKgMid === 14.8) out.lambKgMid = DEFAULT_MEAT_SETTINGS.lambKgMid
  return out
}

/** Bis 12.2026 lagen die Werte je Gerät unter diesem Schlüssel; nur noch für die einmalige Übernahme gelesen. */
export const deviceMeatKey = (moduleKey: string) => `${moduleKey}_meat_settings`

/** Werte des Geräts (unbrauchbare Felder: Vorgabe), alte Vorgaben angehoben; null = keine oder unlesbar. */
export function parseDeviceMeat(raw: string | null): MeatSettings | null {
  const v = parseDeviceObject(raw)
  if (!v) return null
  const out = { ...DEFAULT_MEAT_SETTINGS }
  for (const k of Object.keys(out) as (keyof MeatSettings)[]) {
    if (k === 'slaughterDate') {
      if (acceptMeatSettings(k, v[k])) out[k] = v[k] as string
    } else {
      const n = Number(v[k])
      if (v[k] != null && Number.isFinite(n) && n >= 0) (out as Record<string, unknown>)[k] = n
    }
  }
  return liftOldMeatDefaults(out)
}

export const MEAT_SPEC: CalcSpec<MeatSettings> = {
  kind: 'meatValue',
  label: 'Fleischwert',
  // nur Schafe; Rindvieh rechnet mit lib/carcassValue.ts
  defaults: { sheep: DEFAULT_MEAT_SETTINGS, cattle: DEFAULT_MEAT_SETTINGS },
  accept: acceptMeatSettings,
  normalize: normalizeWith<MeatSettings>(acceptMeatSettings),
  deviceKey: deviceMeatKey,
  parseDevice: parseDeviceMeat,
}

// ---- Balken auf der Karte: feste Skala, Grenzen und Farbe nach Wert ----

/** Ende der Skala (Fr.): schweres Lamm, 21 kg SG, Klasse C3. Darüber ist der Balken voll. */
export const MEAT_BAR_MAX = 330
/** Rindvieh: schwere Kuh bzw. Muni (etwa 350 kg SG × 12 Fr.) */
export const CATTLE_BAR_MAX = 4500
export const meatBarMax = (v: Pick<MeatValue, 'band'>) => (CATTLE_BANDS.has(v.band) ? CATTLE_BAR_MAX : MEAT_BAR_MAX)
/** Schlachtgewichte der Vergleichswerte: schweres Lamm und schwere Aue (kg SG). */
export const MEAT_HEAVY_LAMB_KG = 21
export const MEAT_HEAVY_EWE_KG = 36

export interface MeatLimit {
  key: 'aue' | 't3' | 'h3' | 'c3'
  /** kurze Beschriftung */
  label: string
  /** Fleischwert nach Abzügen (Fr.) */
  net: number
  /** ausgeschrieben, z.B. für den Tooltip */
  title: string
}

/** Grenzen der Skala: schwere Aue (SM T3) sowie das schwere Lamm (21 kg SG) in den Klassen T3, H3 und C3,
 * nach denselben Abzügen wie der Fleischwert. H3 und C3 nur, wenn der Preis bekannt ist. */
export function meatLimits(s: MeatSettings, p: MeatPrices): MeatLimit[] {
  const fees = s.feePerAnimal + s.transportPerAnimal
  const lamb = (price: number) => MEAT_HEAVY_LAMB_KG * price * s.lambFactor - fees
  const out: MeatLimit[] = [
    { key: 'aue', label: 'Aue', net: MEAT_HEAVY_EWE_KG * p.sheep * s.sheepFactor - fees, title: `Schwere Aue (${MEAT_HEAVY_EWE_KG} kg SG, SM T3)` },
    { key: 't3', label: 'T3', net: lamb(p.lamb), title: `Schweres Lamm (${MEAT_HEAVY_LAMB_KG} kg SG, LA T3)` },
  ]
  if (p.lambH) out.push({ key: 'h3', label: 'H3', net: lamb(p.lambH), title: `Schweres Lamm (${MEAT_HEAVY_LAMB_KG} kg SG, LA H3)` })
  if (p.lambC) out.push({ key: 'c3', label: 'C3', net: lamb(p.lambC), title: `Schweres Lamm (${MEAT_HEAVY_LAMB_KG} kg SG, LA C3)` })
  return out
}

/** Farbe des Balkens nach Wert: von Orange (wenig) über Gelb zu Grün (viel), stufenlos auf der festen Skala. */
export function meatBarColor(net: number, max = MEAT_BAR_MAX): string {
  const t = Math.max(0, Math.min(1, net / max))
  return `hsl(${Math.round(15 + t * 125)} 65% ${Math.round(46 - t * 8)}%)`
}

/** Länge des Balkens in Prozent der festen Skala (mindestens ein Rest, damit auch kleine Werte sichtbar sind). */
export function meatBarPercent(net: number, max = MEAT_BAR_MAX): number {
  return Math.max(3, Math.min(100, (net / max) * 100))
}

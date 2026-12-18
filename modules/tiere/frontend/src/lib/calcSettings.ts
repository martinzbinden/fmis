// Rechenwerte auf allen Geräten gleich und je Tiergruppe einstellbar (schema/0011). Ein Satz Rechenwerte heisst «kind»
// (z.B. 'milkFeed' = «Milch gegen Futter», Modul dairy lib/milkFeed.ts); seine Felder und Vorgaben kennt das Modul,
// das rechnet. Auflösung je Tier, Feld für Feld:
//
//   eingebaute Vorgaben ← Grundwert der Tierart (species_settings) ← Abweichung der Tiergruppe (herd_groups)
//
// Gespeichert werden nur Felder, die vom darunterliegenden Wert abweichen (Grundwert: von den Vorgaben; Gruppe: vom
// Grundwert beim Speichern). Ändert später der Grundwert, wirkt das auf alle Gruppen, die das Feld nicht selbst setzen.
// Beide Spalten: JSON als Text { "<kind>": { feld: wert } }; null = nichts abweichend. Rein, ohne Datenbank.

import type { HerdGroup, HerdSpecies } from '../types'

/** null: Feld bewusst leer (z.B. «kein Preis»); gilt nur, wo die Vorgabe null ist oder `accept` es erlaubt */
export type CalcValue = number | boolean | string | null
/** Ein Satz Rechenwerte: nur einfache Werte (auch als interface) */
export type CalcFieldsOf<T> = { [K in keyof T]: CalcValue }
/** Inhalt einer Spalte: je kind die abweichenden Felder (noch ungeprüft) */
export type CalcSettingsMap = Record<string, Record<string, unknown>>
/** Ist dieser gespeicherte Wert für das Feld brauchbar? Ohne: gleicher Typ wie die Vorgabe, Zahlen endlich. */
export type CalcAccept<T> = (key: keyof T & string, value: unknown) => boolean

/** Name eines Satzes für «Rückgängig» und den Verlauf. */
export const CALC_KIND_LABELS: Record<string, string> = {
  milkFeed: 'Milch gegen Futter',
  lambMilk: 'Milch der Lämmer',
  meatValue: 'Fleischwert',
  cattleValue: 'Schlachtwert',
  lambValue: 'Zucht-Mehrwert',
  gainLimits: 'Ampel Tageszunahme',
  cullingThresholds: 'Schwellen der Ausmerzliste',
  stallRules: 'Stall-Regeln',
  lambSelection: 'Gewichtung der Zuchtauswahl',
  slaughterLambs: 'Preise Schlachtlämmer',
  groupCompare: 'Preise Gruppen',
}
export const calcKindLabel = (kind: string): string => CALC_KIND_LABELS[kind] ?? kind

/** Grundwert: «Alle Schafgruppen» usw. */
export const SPECIES_GROUPS_LABEL: Record<HerdSpecies, string> = {
  schafe: 'Alle Schafgruppen',
  rinder: 'Alle Rindergruppen',
  gefluegel: 'Alle Geflügelherden',
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Spalte lesen; kaputter Inhalt oder falsche Form → leer. */
export function parseCalcSettings(raw: string | null | undefined): CalcSettingsMap {
  if (!raw) return {}
  try {
    const v = JSON.parse(raw) as unknown
    if (!isPlainObject(v)) return {}
    const out: CalcSettingsMap = {}
    for (const [kind, entry] of Object.entries(v)) if (isPlainObject(entry) && Object.keys(entry).length > 0) out[kind] = entry
    return out
  } catch {
    return {}
  }
}

/** Für die Spalte: leere Einträge fallen weg, alles leer → null. Schlüssel sortiert, damit gleicher Inhalt gleich aussieht. */
export function serializeCalcSettings(m: CalcSettingsMap): string | null {
  const kinds = Object.keys(m)
    .filter((k) => isPlainObject(m[k]) && Object.keys(m[k]).length > 0)
    .sort()
  if (kinds.length === 0) return null
  const out: CalcSettingsMap = {}
  for (const k of kinds) out[k] = Object.fromEntries(Object.keys(m[k]).sort().map((f) => [f, m[k][f]]))
  return JSON.stringify(out)
}

/** Eintrag eines kind aus der Spalte (ungeprüft); null = keiner. */
export function calcEntry(raw: string | null | undefined, kind: string): Record<string, unknown> | null {
  return parseCalcSettings(raw)[kind] ?? null
}

/** Eintrag eines kind ersetzen (null oder leer = entfernen), die übrigen bleiben unverändert. */
export function setCalcEntry(raw: string | null | undefined, kind: string, partial: Record<string, unknown> | null): string | null {
  const m = parseCalcSettings(raw)
  if (partial && Object.keys(partial).length > 0) m[kind] = partial
  else delete m[kind]
  return serializeCalcSettings(m)
}

const defaultAccept = <T extends CalcFieldsOf<T>>(defaults: T): CalcAccept<T> => (key, value) =>
  value === null || defaults[key] === null
    ? value === defaults[key]
    : typeof value === typeof defaults[key] && (typeof value !== 'number' || Number.isFinite(value))

/** Nur bekannte Felder mit brauchbarem Wert. */
export function cleanCalc<T extends CalcFieldsOf<T>>(defaults: T, entry: Record<string, unknown> | null | undefined, accept?: CalcAccept<T>): Partial<T> {
  const ok = accept ?? defaultAccept(defaults)
  const out: Partial<T> = {}
  if (!entry) return out
  for (const k of Object.keys(defaults) as (keyof T & string)[]) if (k in entry && ok(k, entry[k])) out[k] = entry[k] as T[typeof k]
  return out
}

/** Geltende Werte: Vorgaben ← Grundwert ← Gruppe, Feld für Feld. */
export function resolveCalc<T extends CalcFieldsOf<T>>(
  defaults: T,
  base?: Record<string, unknown> | null,
  group?: Record<string, unknown> | null,
  accept?: CalcAccept<T>,
): T {
  return { ...defaults, ...cleanCalc(defaults, base, accept), ...cleanCalc(defaults, group, accept) }
}

/** Nur die Felder von `value`, die von `below` abweichen (leer = keine Abweichung). */
export function diffCalc<T extends CalcFieldsOf<T>>(value: T, below: T): Partial<T> {
  const out: Partial<T> = {}
  for (const k of Object.keys(below) as (keyof T)[]) if (k in value && value[k] !== below[k]) out[k] = value[k]
  return out
}

// --- feste id je Tierart -------------------------------------------------------------------------------------------

function fnv1a(text: string, seed: number): number {
  let h = seed >>> 0
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** id der Zeile in species_settings: aus der Tierart abgeleitet, auf allen Geräten gleich (nie ändern, sonst entstehen
 * zweite Zeilen). Form einer UUID Version 8 (frei bestimmt), Variante RFC 4122. */
export function speciesSettingsId(species: string): string {
  const name = `fmis:species_settings:${species}`
  const hex = [0x811c9dc5, 0x050c5d1f, 0x2b1f3c4d, 0x6a09e667].map((s) => fnv1a(name, s).toString(16).padStart(8, '0')).join('')
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  const v = `${hex.slice(0, 12)}8${hex.slice(13, 16)}${variant}${hex.slice(17)}`
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20, 32)}`
}

// --- Auflösung je Gruppe -------------------------------------------------------------------------------------------

/** Was die Auflösung braucht: Gruppen mit ihren Abweichungen und die Grundwerte je Tierart (roh, aus der Spalte). */
export interface CalcSource {
  groups: readonly Pick<HerdGroup, 'id' | 'species' | 'calc_settings'>[]
  base: ReadonlyMap<string, string | null>
}

export interface CalcResolver<T> {
  /** Grundwert der Tierart (Vorgaben ← Grundwert); gilt auch für Tiere ohne Gruppe */
  base: T
  /** Werte für eine Gruppe; null/unbekannt/andere Tierart → Grundwert */
  forGroup: (groupId: string | null | undefined) => T
  /** Felder, die die Gruppe selbst setzt */
  ownFields: (groupId: string | null | undefined) => Partial<T>
}

/** Ohne `source` (kein Leserecht, nicht lesbar): überall die eingebauten Vorgaben. */
export function calcResolver<T extends CalcFieldsOf<T>>(kind: string, defaults: T, species: HerdSpecies, source: CalcSource | null, accept?: CalcAccept<T>): CalcResolver<T> {
  const baseEntry = source ? calcEntry(source.base.get(species), kind) : null
  const base = resolveCalc(defaults, baseEntry, null, accept)
  const own = new Map<string, Partial<T>>()
  for (const g of source?.groups ?? []) {
    if (g.species !== species) continue
    const o = cleanCalc(defaults, calcEntry(g.calc_settings, kind), accept)
    if (Object.keys(o).length > 0) own.set(g.id, o)
  }
  const cache = new Map<string, T>()
  return {
    base,
    ownFields: (id) => (id ? (own.get(id) ?? {}) : {}),
    forGroup(id) {
      const o = id ? own.get(id) : undefined
      if (!id || !o) return base
      let hit = cache.get(id)
      if (!hit) cache.set(id, (hit = { ...base, ...o }))
      return hit
    },
  }
}

// --- Übernahme alter Gerätewerte -------------------------------------------------------------------------------------

/**
 * Einmalige Übernahme von Werten, die bisher nur auf diesem Gerät galten (localStorage), als Grundwert der Tierart.
 * `loaded`: Grundwerte frisch geladen (nach einem Abgleich); ohne das wird nie entschieden. `done`: auf diesem Gerät schon
 * erledigt. Ergebnis: `write` = als Grundwert speichern (nur die Abweichungen von den Vorgaben), `done` = erledigt
 * vermerken (danach den alten Schlüssel nicht mehr beachten).
 */
export function deviceAdoption<T extends CalcFieldsOf<T>>(o: {
  loaded: boolean
  done: boolean
  canWrite: boolean
  kind: string
  /** roh aus species_settings.calc_settings */
  baseRaw: string | null | undefined
  /** Werte dieses Geräts; null = keine */
  device: T | null
  defaults: T
}): { write: Partial<T> | null; done: boolean } {
  if (!o.loaded || o.done) return { write: null, done: o.done }
  // Grundwert schon gesetzt (anderes Gerät, Person): der gilt, das Gerät hat nichts mehr beizutragen
  if (calcEntry(o.baseRaw, o.kind)) return { write: null, done: true }
  if (!o.device) return { write: null, done: false }
  const diff = diffCalc(o.device, o.defaults)
  if (Object.keys(diff).length === 0) return { write: null, done: true }
  // ohne Schreibrecht nichts tun: vielleicht meldet sich später jemand mit Recht an
  if (!o.canWrite) return { write: null, done: false }
  return { write: diff, done: true }
}

/** Aufträge nacheinander ausführen; ein Fehler hält die folgenden nicht auf. */
export function serialQueue() {
  let tail: Promise<unknown> = Promise.resolve()
  return <R>(job: () => Promise<R>): Promise<R> => {
    const run = tail.then(job, job)
    tail = run.catch(() => undefined)
    return run
  }
}

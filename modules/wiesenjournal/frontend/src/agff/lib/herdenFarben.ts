// Herden unterscheidbar machen (seit 0.66, «Variante B»): Farbe je Herde aus einer festen Palette und ein Kürzel aus dem
// Namen. Die Farbe steht an der Herde (`Herde.farbe`, Schlüssel der Palette; null = automatisch), das Kürzel wird nur
// abgeleitet (2–3 Zeichen, unter den aktiven Herden eindeutig). Reine Funktionen, Tests in herdenFarben.test.ts.

import type { Herde } from '../types'

/**
 * Palette: 8 gut unterscheidbare, gesättigte Farben mittlerer Helligkeit. Weisse Schrift darauf hat mindestens 4.5:1
 * Kontrast (4.9:1 und mehr); keine fast schwarzen Töne, damit die Felder auch auf dunklem Grund erkennbar bleiben. Grün fehlt absichtlich (Farbe
 * der Weide im Raster), Rot ebenso (Laufhof «0»).
 */
export const HERDEN_FARBEN = {
  blau: { hex: '#1d4ed8', name: 'Blau' },
  orange: { hex: '#c2410c', name: 'Orange' },
  violett: { hex: '#7e22ce', name: 'Violett' },
  tuerkis: { hex: '#0e7490', name: 'Türkis' },
  magenta: { hex: '#be185d', name: 'Magenta' },
  ocker: { hex: '#a16207', name: 'Ocker' },
  schiefer: { hex: '#475569', name: 'Schiefer' },
  braun: { hex: '#7c4a1e', name: 'Braun' },
} as const
export type HerdenFarbe = keyof typeof HERDEN_FARBEN
export const FARB_SCHLUESSEL = Object.keys(HERDEN_FARBEN) as HerdenFarbe[]

export const istFarbe = (f: unknown): f is HerdenFarbe => typeof f === 'string' && f in HERDEN_FARBEN

/** Anzeigefarbe: Schlüssel der Palette oder (von aussen) eine CSS-Farbe «#rgb»/«#rrggbb»; sonst null. */
export function farbeHex(f: string | null | undefined): string | null {
  if (!f) return null
  if (istFarbe(f)) return HERDEN_FARBEN[f].hex
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(f) ? f : null
}

const ordnung = (a: Pick<Herde, 'sort_order' | 'id'>, b: Pick<Herde, 'sort_order' | 'id'>) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * Farbe je Herde: gewählte Farbe bleibt; die übrigen bekommen der Reihe nach (aktive zuerst, dann nach sort_order und id)
 * die erste noch freie Farbe der Palette. Sind alle vergeben, beginnt die Palette von vorn (wenigstens stabil).
 */
export function herdenFarben(herden: readonly Pick<Herde, 'id' | 'sort_order' | 'aktiv' | 'farbe'>[]): Map<string, HerdenFarbe> {
  const out = new Map<string, HerdenFarbe>()
  const belegt = new Set<HerdenFarbe>()
  for (const h of herden) if (istFarbe(h.farbe)) out.set(h.id, h.farbe), belegt.add(h.farbe)
  const rest = herden.filter((h) => !out.has(h.id)).sort((a, b) => Number(b.aktiv !== false) - Number(a.aktiv !== false) || ordnung(a, b))
  let n = 0
  for (const h of rest) {
    const frei = FARB_SCHLUESSEL.find((f) => !belegt.has(f))
    const f = frei ?? FARB_SCHLUESSEL[n++ % FARB_SCHLUESSEL.length]
    belegt.add(f)
    out.set(h.id, f)
  }
  return out
}

// ---------- Kürzel ----------

const gross = (s: string) => s.toLocaleUpperCase('de-CH')
const klein = (s: string) => s.toLocaleLowerCase('de-CH')

/** Wörter des Namens (nur Buchstaben und Ziffern), «Muster-Milchkühe 2» → ['Muster', 'Milchkühe', '2']. */
const woerter = (name: string) => name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** Vorschläge für ein Kürzel, der beste zuerst; alle 2–3 Zeichen lang. */
export function kuerzelVorschlaege(name: string): string[] {
  const w = woerter(name)
  if (!w.length) return []
  const out: string[] = []
  const add = (k: string) => {
    if (k.length >= 2 && k.length <= 3 && !out.includes(k)) out.push(k)
  }
  const erstes = w[0]
  const ziffern = w.slice(1).filter((x) => /^\p{N}+$/u.test(x)).join('')
  const buchstaben = w.filter((x) => !/^\p{N}+$/u.test(x))
  const anfang = gross(erstes[0])
  // «Gruppe 2» → «G2», «Kühe 12» → «K12»; «Rinder Alp 2» → «RA2»
  if (ziffern && buchstaben.length <= 1) add(anfang + ziffern.slice(0, 2))
  if (buchstaben.length >= 2) {
    const ini = buchstaben.map((x) => gross(x[0])).join('')
    if (ziffern) add(ini.slice(0, 2) + ziffern[0])
    add(ini.slice(0, 2))
    add(ini.slice(0, 3))
  }
  // ein Wort: «Milchkühe» → «Mi», dann «Mil», «Ml», «Mc» …
  const rest = klein(erstes.slice(1)).replace(/\p{N}/gu, '')
  if (rest) add(anfang + rest[0])
  if (rest.length >= 2) add(anfang + rest.slice(0, 2))
  for (const c of rest.slice(1)) add(anfang + c)
  if (buchstaben.length >= 2) for (const c of klein(buchstaben[1]).slice(1)) add(gross(erstes[0]) + gross(buchstaben[1][0]) + c)
  if (ziffern) add(anfang + ziffern.slice(0, 2))
  return out
}

/**
 * Kürzel für eine Liste (in dieser Reihenfolge; wer zuerst kommt, behält den besten Vorschlag). Eindeutig ohne
 * Rücksicht auf Gross/Klein; findet sich nichts Freies, Anfangsbuchstabe + Zahl (2, 3 …). `belegt` = schon vergebene.
 */
export function kuerzelFuer(liste: readonly { id: string; name: string }[], belegt: Iterable<string> = []): Map<string, string> {
  const vergeben = new Set([...belegt].map(klein))
  const out = new Map<string, string>()
  for (const x of liste) {
    let k = kuerzelVorschlaege(x.name).find((v) => !vergeben.has(klein(v)))
    if (!k) {
      const a = gross(woerter(x.name)[0]?.[0] ?? '?')
      for (let n = 2; !k; n++) if (!vergeben.has(klein(a + n))) k = a + n
    }
    vergeben.add(klein(k))
    out.set(x.id, k)
  }
  return out
}

// ---------- Marke (Farbe + Kürzel) ----------

/** Wie eine Herde (oder eine Gruppe von aussen) im Raster erscheint. */
export interface HerdeMarke {
  /** Herden-id bzw. «aussen:<id oder Name>» */
  key: string
  name: string
  kuerzel: string
  /** Anzeigefarbe (#rrggbb) */
  farbe: string
  /** Schlüssel der Palette, wenn die Farbe aus ihr stammt */
  farbKey: HerdenFarbe | null
  /** Farbe von Hand gewählt (sonst automatisch) */
  gewaehlt: boolean
  extern?: boolean
}

/** Marken aller Herden: Kürzel zuerst für die aktiven (nach sort_order), dann für die übrigen. */
export function herdenMarken(herden: readonly Herde[]): Map<string, HerdeMarke> {
  const farben = herdenFarben(herden)
  const sortiert = [...herden].sort((a, b) => Number(b.aktiv !== false) - Number(a.aktiv !== false) || ordnung(a, b))
  const kuerzel = kuerzelFuer(sortiert)
  const out = new Map<string, HerdeMarke>()
  for (const h of sortiert) {
    const f = farben.get(h.id)!
    out.set(h.id, { key: h.id, name: h.name, kuerzel: kuerzel.get(h.id)!, farbe: HERDEN_FARBEN[f].hex, farbKey: f, gewaehlt: istFarbe(h.farbe) })
  }
  return out
}

/**
 * Marken für Gruppen von aussen (`AuslaufVonAussen.gruppen`). Eine Gruppe mit der id einer Herde übernimmt deren Marke;
 * die übrigen (nach Name sortiert) bekommen ihre Farbe (`farbe` als Schlüssel oder #rrggbb) bzw. die nächste freie und
 * ein Kürzel, das neben den Herden eindeutig ist.
 */
export function gruppenMarken(gruppen: readonly { key: string; id?: string; name: string; farbe?: string | null }[], herden: ReadonlyMap<string, HerdeMarke>): Map<string, HerdeMarke> {
  const out = new Map<string, HerdeMarke>()
  const neu = gruppen.filter((g) => !(g.id && herden.has(g.id))).sort((a, b) => a.name.localeCompare(b.name, 'de') || (a.key < b.key ? -1 : 1))
  for (const g of gruppen) if (g.id && herden.has(g.id)) out.set(g.key, herden.get(g.id)!)
  const belegt = new Set<string>([...herden.values()].map((m) => m.farbKey).filter((f): f is HerdenFarbe => !!f))
  for (const g of neu) if (istFarbe(g.farbe)) belegt.add(g.farbe)
  const kuerzel = kuerzelFuer(
    neu.map((g) => ({ id: g.key, name: g.name })),
    [...herden.values()].map((m) => m.kuerzel),
  )
  let n = 0
  for (const g of neu) {
    let farbe = farbeHex(g.farbe)
    let farbKey: HerdenFarbe | null = istFarbe(g.farbe) ? g.farbe : null
    if (!farbe) {
      farbKey = FARB_SCHLUESSEL.find((f) => !belegt.has(f)) ?? FARB_SCHLUESSEL[n++ % FARB_SCHLUESSEL.length]
      belegt.add(farbKey)
      farbe = HERDEN_FARBEN[farbKey].hex
    }
    out.set(g.key, { key: g.key, name: g.name, kuerzel: kuerzel.get(g.key)!, farbe, farbKey, gewaehlt: !!g.farbe, extern: true })
  }
  return out
}

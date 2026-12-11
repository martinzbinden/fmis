// Fläche aus dem Luftbild (seit 0.55): Rechteck auf der Landkarte in echten Metern (LV95), Kacheln und Abbildung des gedrehten
// Ausschnitts auf ein gerades Bild. Rein rechnerisch, ohne React und ohne Leinwand (testbar); gezeichnet wird in
// lib/luftbildBild.ts, bedient in components/LuftbildWahl.tsx.
//
// Bezugssystem: Mittelpunkt (e, n) in CH1903+/LV95 (EPSG:2056, Meter), Drehung `grad` im Uhrzeigersinn gegenüber Gitternord von
// LV95. Im Plan (x nach rechts, y nach unten, Ursprung in der Mitte des Rechtecks) zeigt «oben» (−y) nach Azimut `grad`, «rechts»
// (+x) nach Azimut 90° + `grad`. Bei 0° liegt die Oberkante des Plans im Norden.
import { bereichAusParzellen } from './kacheln'
import { lv95ToWgs84, wgs84ToLv95 } from './lv95'
import { FLAECHE_MAX_M, FLAECHE_MIN_M, gradNormal, rund2 } from './lagerPlan'

export interface LuftRechteck {
  /** Mittelpunkt, LV95 Ost und Nord (m) */
  e: number
  n: number
  /** Breite (x) und Tiefe (y) in m */
  b: number
  t: number
  /** Drehung im Uhrzeigersinn (Grad) */
  grad: number
}

const rad = (g: number) => (g * Math.PI) / 180
const zw = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

/** Plan-Punkt (x, y in m vom Mittelpunkt, x rechts, y unten) → LV95 */
export function planZuLv95(r: Pick<LuftRechteck, 'e' | 'n' | 'grad'>, x: number, y: number): [number, number] {
  const c = Math.cos(rad(r.grad))
  const s = Math.sin(rad(r.grad))
  return [r.e + x * c - y * s, r.n - x * s - y * c]
}

/** LV95 → Plan-Punkt (x, y in m vom Mittelpunkt) */
export function lv95ZuPlan(r: Pick<LuftRechteck, 'e' | 'n' | 'grad'>, e: number, n: number): [number, number] {
  const c = Math.cos(rad(r.grad))
  const s = Math.sin(rad(r.grad))
  const de = e - r.e
  const dn = n - r.n
  return [de * c - dn * s, -de * s - dn * c]
}

/** Ecken in der Reihenfolge oben links, oben rechts, unten rechts, unten links (LV95) */
export function eckenLv95(r: LuftRechteck): [number, number][] {
  const hb = r.b / 2
  const ht = r.t / 2
  return [
    planZuLv95(r, -hb, -ht),
    planZuLv95(r, hb, -ht),
    planZuLv95(r, hb, ht),
    planZuLv95(r, -hb, ht),
  ]
}

export const grenzen = (v: number): number => zw(rund2(v), FLAECHE_MIN_M, FLAECHE_MAX_M)

/** Rechteck um (dE, dN) verschieben */
export const rechteckVerschieben = (r: LuftRechteck, dE: number, dN: number): LuftRechteck => ({ ...r, e: r.e + dE, n: r.n + dN })

/**
 * Eckgriff ziehen: die gegenüberliegende Ecke bleibt stehen, die gezogene folgt dem Zeiger (E, N) im Rechteck-Koordinatensystem.
 * `ecke` 0 = oben links, 1 = oben rechts, 2 = unten rechts, 3 = unten links. Breite und Tiefe 1–200 m.
 */
export function rechteckEcke(r: LuftRechteck, ecke: 0 | 1 | 2 | 3, zeigerE: number, zeigerN: number): LuftRechteck {
  const sx = ecke === 1 || ecke === 2 ? 1 : -1
  const sy = ecke === 2 || ecke === 3 ? 1 : -1
  const fix = [(-sx * r.b) / 2, (-sy * r.t) / 2]
  const [px, py] = lv95ZuPlan(r, zeigerE, zeigerN)
  // auf 0,1 m gerundet, die gegenüberliegende Ecke bleibt dabei genau stehen
  const b = zw(Math.round(sx * (px - fix[0]) * 10) / 10, FLAECHE_MIN_M, FLAECHE_MAX_M)
  const t = zw(Math.round(sy * (py - fix[1]) * 10) / 10, FLAECHE_MIN_M, FLAECHE_MAX_M)
  const [e, n] = planZuLv95(r, fix[0] + (sx * b) / 2, fix[1] + (sy * t) / 2)
  return { ...r, b, t, e, n }
}

/** Drehgriff ziehen: die Oberkante zeigt zum Zeiger (Azimut vom Mittelpunkt, Grad im Uhrzeigersinn ab Nord), auf ganze Grad */
export function rechteckDrehen(r: LuftRechteck, zeigerE: number, zeigerN: number): LuftRechteck {
  const g = (Math.atan2(zeigerE - r.e, zeigerN - r.n) * 180) / Math.PI
  return { ...r, grad: gradNormal(Math.round(g)) }
}

/** Breite oder Tiefe setzen (um den Mittelpunkt) */
export const rechteckMasse = (r: LuftRechteck, b: number, t: number): LuftRechteck => ({ ...r, b: grenzen(b), t: grenzen(t) })

/** Rechteck der Vorgabegrösse um einen Standort (WGS84 Breite, Länge) */
export function rechteckBei(lat: number, lng: number, b: number, t: number, grad = 0): LuftRechteck {
  const [e, n] = wgs84ToLv95([lng, lat])
  return { e, n, b: grenzen(b), t: grenzen(t), grad: gradNormal(grad) }
}

/** Mittelpunkt als WGS84 (Breite, Länge) */
export function mitteLatLng(r: Pick<LuftRechteck, 'e' | 'n'>): [number, number] {
  const [lng, lat] = lv95ToWgs84([r.e, r.n])
  return [lat, lng]
}

// ---------- Kacheln (Web Mercator, wie swisstopo 3857; Kachel 256 px) ----------

export const KACHEL_PX = 256
export const BILD_ZIEL_PX_JE_M = { min: 8, max: 12 }
export const ZOOM_BILD_MAX = 20
export const ZOOM_BILD_MIN = 14
/** Mehr Kacheln lädt die App für ein Luftbild nicht (sonst eine Stufe gröber) */
export const KACHELN_MAX = 150
/** Planbild: längste Seite höchstens so viele Pixel (wie PLAN_BILD.max in lagerPlan.ts) */
export const BILD_SEITE_MAX = 1400

/** Globale Pixel (Web Mercator, Zoom z) eines Punkts in LV95 */
export function lv95ZuMercatorPx(e: number, n: number, z: number): [number, number] {
  const [lng, lat] = lv95ToWgs84([e, n])
  const welt = KACHEL_PX * 2 ** z
  const x = ((lng + 180) / 360) * welt
  const sin = Math.sin(rad(lat))
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * welt
  return [x, y]
}

/** Pixel je Meter am Boden auf der Breite `lat` bei Zoom z */
export const pixelJeMeter = (lat: number, z: number): number => (KACHEL_PX * 2 ** z) / (40075016.686 * Math.cos(rad(lat)))

export interface KachelNr {
  z: number
  x: number
  y: number
}

/** Kacheln, die das gedrehte Rechteck bedecken (Hüllrechteck der Ecken in Mercator-Pixeln, ohne Doppelte) */
export function kachelnFuer(r: LuftRechteck, z: number): KachelNr[] {
  const px = eckenLv95(r).map(([e, n]) => lv95ZuMercatorPx(e, n, z))
  const n = 2 ** z
  const x0 = Math.max(0, Math.floor(Math.min(...px.map((p) => p[0])) / KACHEL_PX))
  const x1 = Math.min(n - 1, Math.floor(Math.max(...px.map((p) => p[0])) / KACHEL_PX))
  const y0 = Math.max(0, Math.floor(Math.min(...px.map((p) => p[1])) / KACHEL_PX))
  const y1 = Math.min(n - 1, Math.floor(Math.max(...px.map((p) => p[1])) / KACHEL_PX))
  const out: KachelNr[] = []
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y })
  return out
}

export interface BildPlan {
  /** Zoomstufe der Kacheln */
  zoom: number
  /** Pixel je Meter in der Quelle (bei dieser Zoomstufe) */
  quellePxJeM: number
  /** Grösse des fertigen Bildes in Pixeln */
  w: number
  h: number
  /** Pixel je Meter im fertigen Bild */
  pxJeM: number
  kacheln: KachelNr[]
}

/**
 * Zoomstufe und Bildgrösse: so grob, dass etwa 8–12 Pixel je Meter entstehen (kleinste Stufe ab 8 Pixel je Meter), höchstens
 * Zoom 20, und höchstens KACHELN_MAX Kacheln (sonst eine Stufe gröber). Das Bild hat höchstens 12 Pixel je Meter und höchstens
 * BILD_SEITE_MAX Pixel an der längsten Seite.
 */
export function bildPlanen(r: LuftRechteck): BildPlan {
  const [, lat] = lv95ToWgs84([r.e, r.n])
  let z = ZOOM_BILD_MIN
  while (z < ZOOM_BILD_MAX && pixelJeMeter(lat, z) < BILD_ZIEL_PX_JE_M.min) z++
  let kacheln = kachelnFuer(r, z)
  while (kacheln.length > KACHELN_MAX && z > ZOOM_BILD_MIN) {
    z--
    kacheln = kachelnFuer(r, z)
  }
  const quelle = pixelJeMeter(lat, z)
  let pxJeM = Math.min(quelle, BILD_ZIEL_PX_JE_M.max)
  const lang = Math.max(r.b, r.t)
  if (lang * pxJeM > BILD_SEITE_MAX) pxJeM = BILD_SEITE_MAX / lang
  return { zoom: z, quellePxJeM: quelle, w: Math.max(1, Math.round(r.b * pxJeM)), h: Math.max(1, Math.round(r.t * pxJeM)), pxJeM, kacheln }
}

/** Affine Abbildung (Leinwand: x' = a·x + c·y + e, y' = b·x + d·y + f) */
export type Matrix = [number, number, number, number, number, number]

/**
 * Abbildung von globalen Mercator-Pixeln (Zoom z) auf das gerade Bild w × h: die obere linke Ecke des Rechtecks wird (0, 0), die
 * obere rechte (w, 0), die untere linke (0, h). Über 200 m ist Mercator gegenüber LV95 eine Ähnlichkeit mit Fehlern unter
 * einem Zehntel Pixel; darum genügt eine affine Abbildung, die drei Ecken genau trifft.
 */
export function bildMatrix(r: LuftRechteck, z: number, w: number, h: number): Matrix {
  const [tl, tr, , bl] = eckenLv95(r).map(([e, n]) => lv95ZuMercatorPx(e, n, z))
  const vx = [tr[0] - tl[0], tr[1] - tl[1]]
  const vy = [bl[0] - tl[0], bl[1] - tl[1]]
  const det = vx[0] * vy[1] - vx[1] * vy[0]
  // M = diag(w, h) · [vx vy]⁻¹
  const m00 = (w * vy[1]) / det
  const m01 = (-w * vy[0]) / det
  const m10 = (-h * vx[1]) / det
  const m11 = (h * vx[0]) / det
  return [m00, m10, m01, m11, -(m00 * tl[0] + m01 * tl[1]), -(m10 * tl[0] + m11 * tl[1])]
}

/** Punkt (globale Mercator-Pixel) durch die Matrix schicken */
export const matrixAnwenden = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

/** Welcher Punkt der Quelle (globale Mercator-Pixel) liegt im fertigen Bild bei (px, py)? Umkehrung der Matrix. */
export function bildPunktQuelle(m: Matrix, px: number, py: number): [number, number] {
  const det = m[0] * m[3] - m[1] * m[2]
  const x = (m[3] * (px - m[4]) - m[2] * (py - m[5])) / det
  const y = (-m[1] * (px - m[4]) + m[0] * (py - m[5])) / det
  return [x, y]
}

/** Kachel-Adresse (swisstopo WMTS, 3857) */
export const kachelAdresse = (url: string, k: KachelNr): string => url.replace('{z}', String(k.z)).replace('{x}', String(k.x)).replace('{y}', String(k.y))

/** Mitte (Breite, Länge) aller Parzellen des Betriebs mit Umriss; null ohne Parzellen */
export function betriebsMitte(parcels: { base_geometry: string | null }[]): [number, number] | null {
  const boxen = bereichAusParzellen(parcels, 0)
  if (!boxen.length) return null
  const w = Math.min(...boxen.map((b) => b[0]))
  const s = Math.min(...boxen.map((b) => b[1]))
  const e = Math.max(...boxen.map((b) => b[2]))
  const n = Math.max(...boxen.map((b) => b[3]))
  return [(s + n) / 2, (w + e) / 2]
}

/** Zoom (auch gebrochen), bei dem die längere Seite des Rechtecks etwa `anteil` der kürzeren Kartenseite (w × h px) einnimmt; 14–22 */
export function zoomFuerRechteck(lat: number, r: Pick<LuftRechteck, 'b' | 't'>, w: number, h: number, anteil = 0.45): number {
  const wunsch = (anteil * Math.max(1, Math.min(w, h))) / Math.max(r.b, r.t) // Pixel je Meter
  const z = Math.log2((wunsch * 40075016.686 * Math.cos(rad(lat))) / KACHEL_PX)
  return zw(Math.round(z * 4) / 4, 14, 22)
}

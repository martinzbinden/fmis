// Kartenkacheln: der Service Worker (public/sw-kacheln.js) speichert nur Kacheln im Bereich des Betriebs. Die App
// rechnet diesen Bereich aus den Parzellen (je Parzelle Umriss plus Puffer, überlappende zusammengefasst), legt ihn im
// Cache META ab und meldet Änderungen. Dazu Anzeige und «leeren» für die Speicherseite und das gezielte Herunterladen
// der Betriebskarte.

import type { Store } from '../db/store'
import { bbox, toLv } from './geo'
import { lv95ToWgs84 } from './lv95'
import { BACKGROUND_LAYERS, swisstopoUrl, type BackgroundKey } from './swisstopo'
import { lokal } from './speicher'

export const CACHE = 'swisstopo-kacheln-v2'
export const ALTE_CACHES = ['swisstopo-kacheln']
export const META = 'journal-kacheln-meta'
const META_PFAD = '__kacheln-bereich'
/** Puffer um jede Parzelle (Meter). */
export const PUFFER_M = 400
/** Höchste gespeicherte Zoomstufe je Grundkarte (wie in sw-kacheln.js). */
export const MAX_ZOOM: Record<BackgroundKey, number> = { swissimage: 18, pixelkarte: 17, pixelkarte_grau: 17 }

export type Box = [number, number, number, number]

const schneidet = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]

/** Bereich des Betriebs in WGS84: je Parzelle Umriss plus Puffer, überlappende Boxen zusammengefasst. */
export function bereichAusParzellen(parcels: { base_geometry: string | null }[], pufferM = PUFFER_M): Box[] {
  let boxen: Box[] = []
  for (const p of parcels) {
    const m = toLv(p.base_geometry)
    if (!m?.length) continue
    const [x0, y0, x1, y1] = bbox(m)
    const [w, s] = lv95ToWgs84([x0 - pufferM, y0 - pufferM])
    const [e, n] = lv95ToWgs84([x1 + pufferM, y1 + pufferM])
    boxen.push([w, s, e, n])
  }
  // zusammenfassen, bis keine zwei mehr überlappen
  for (let geaendert = true; geaendert; ) {
    geaendert = false
    const neu: Box[] = []
    for (const b of boxen) {
      const i = neu.findIndex((x) => schneidet(x, b))
      if (i < 0) neu.push(b)
      else {
        const a = neu[i]
        neu[i] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
        geaendert = true
      }
    }
    boxen = neu
  }
  const r = (v: number) => Math.round(v * 1e6) / 1e6
  return boxen.map((b) => b.map(r) as Box).sort((a, b) => a[0] - b[0] || a[1] - b[1])
}

// ---------- Kachelrechnung (Web Mercator, wie swisstopo 3857) ----------

export function lngLatZuKachel(lng: number, lat: number, z: number): [number, number] {
  const n = 2 ** z
  const r = (lat * Math.PI) / 180
  const x = Math.floor(((lng + 180) / 360) * n)
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)
  return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))]
}

/** Alle Kacheln einer Grundkarte, die den Bereich schneiden, von Zoom `vonZ` bis `bisZ` (ohne Doppelte). */
export function kachelnImBereich(boxen: Box[], vonZ: number, bisZ: number): { z: number; x: number; y: number }[] {
  const out: { z: number; x: number; y: number }[] = []
  for (let z = vonZ; z <= bisZ; z++) {
    const seen = new Set<string>()
    for (const [w, s, e, n] of boxen) {
      const [x0, y0] = lngLatZuKachel(w, n, z)
      const [x1, y1] = lngLatZuKachel(e, s, z)
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const k = `${x}/${y}`
          if (!seen.has(k)) {
            seen.add(k)
            out.push({ z, x, y })
          }
        }
    }
  }
  return out
}

/** Mittlere Kachelgrösse (Byte) für die Schätzung vor dem Herunterladen (Luftbild-JPEG grösser als die Karte). */
export const KACHEL_BYTE: Record<BackgroundKey, number> = { swissimage: 30000, pixelkarte: 22000, pixelkarte_grau: 18000 }

export function kachelUrl(bg: BackgroundKey, k: { z: number; x: number; y: number }): string {
  return swisstopoUrl(bg).replace('{z}', String(k.z)).replace('{x}', String(k.x)).replace('{y}', String(k.y))
}

// ---------- Bereich ablegen und melden ----------

const metaUrl = () => new URL(`${import.meta.env.BASE_URL}${META_PFAD}`, location.origin).href
const hatCaches = () => typeof caches !== 'undefined'

function swMelden(typ: 'kacheln-bereich' | 'kacheln-aufraeumen') {
  try {
    navigator.serviceWorker?.controller?.postMessage({ typ })
  } catch {
    // ohne Service Worker nichts zu tun
  }
}

let letzterBereich = ''

/** Bereich ablegen, wenn er sich geändert hat, und den Service Worker aufräumen lassen. */
export async function bereichAblegen(boxen: Box[]): Promise<boolean> {
  if (!hatCaches()) return false
  const json = JSON.stringify({ boxen })
  if (json === letzterBereich) return false
  const c = await caches.open(META)
  const alt = await (await c.match(metaUrl()))?.text()
  letzterBereich = json
  if (alt === json) return false
  await c.put(metaUrl(), new Response(json, { headers: { 'content-type': 'application/json' } }))
  swMelden('kacheln-bereich')
  return true
}

const AUFGERAEUMT_KEY = 'journal_kacheln_aufgeraeumt'

/** Beim Start: alten Cache löschen, Bereich melden, höchstens einmal am Tag aufräumen lassen; dann bei Parzellenänderungen. */
export function kachelnBeobachten(s: Store): () => void {
  if (!hatCaches()) return () => {}
  for (const n of ALTE_CACHES) void caches.delete(n).catch(() => {})
  let schluessel = ''
  let timer: ReturnType<typeof setTimeout> | null = null
  const pruefen = () => {
    const ps = s.rows('parcels')
    const k = `${ps.length}|${ps.reduce((m, p) => (p.updated_at > m ? p.updated_at : m), '')}`
    if (k === schluessel) return
    schluessel = k
    void bereichAblegen(bereichAusParzellen(ps)).catch(() => {})
  }
  pruefen()
  try {
    const heute = new Date().toISOString().slice(0, 10)
    if (lokal.getItem(AUFGERAEUMT_KEY) !== heute) {
      lokal.setItem(AUFGERAEUMT_KEY, heute)
      swMelden('kacheln-aufraeumen')
    }
  } catch {
    // ohne localStorage: kein tägliches Aufräumen vom Start aus (der Service Worker räumt beim Aktualisieren auf)
  }
  const ab = s.subscribe(() => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(pruefen, 1500)
  })
  return () => {
    ab()
    if (timer) clearTimeout(timer)
  }
}

// ---------- Speicherseite ----------

export async function kachelnStand(): Promise<{ anzahl: number; byte: number } | null> {
  if (!hatCaches() || !(await caches.has(CACHE))) return hatCaches() ? { anzahl: 0, byte: 0 } : null
  const c = await caches.open(CACHE)
  const keys = await c.keys()
  let byte = 0
  for (const k of keys) byte += Number((await c.match(k))?.headers.get('x-groesse') ?? 0)
  return { anzahl: keys.length, byte }
}

export async function kachelnLeeren(): Promise<void> {
  if (hatCaches()) await caches.delete(CACHE)
}

/** Kacheln der Betriebskarte gezielt laden (der Service Worker speichert sie). Gibt die Zahl geladener Kacheln zurück. */
export async function betriebskarteLaden(
  boxen: Box[],
  bg: BackgroundKey,
  bisZ: number,
  onFortschritt: (fertig: number, total: number) => void,
  abbruch: AbortSignal,
): Promise<number> {
  const liste = kachelnImBereich(boxen, 8, Math.min(bisZ, MAX_ZOOM[bg], BACKGROUND_LAYERS[bg].maxZoom))
  let fertig = 0
  let i = 0
  const arbeiter = async () => {
    while (i < liste.length && !abbruch.aborted) {
      const k = liste[i++]
      try {
        await fetch(kachelUrl(bg, k), { mode: 'cors', signal: abbruch })
      } catch {
        // einzelne Fehler übergehen
      }
      onFortschritt(++fertig, liste.length)
    }
  }
  await Promise.all(Array.from({ length: 6 }, arbeiter))
  return fertig
}

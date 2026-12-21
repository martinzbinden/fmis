// Tagesmitteltemperatur am Betriebsstandort von graswachstum.ch (Weideleistung, Etappe 8; Entscheid des Betriebs E2 b,
// 22.11.2026). Gleiches Verfahren wie der Regen (regen.ts): r-grassgrowth stellt MeteoSchweiz TabsD auf dasselbe ~2-km-
// Gitter, je Jahr ein Ordner
//   ebenen/tage/temperatur_<Jahr>/index.json und <kx>_<ky>.json – Tageswerte in Zehntel-Grad Celsius ab Starttag.
// Abruf direkt aus dem Browser; an graswachstum.ch geht nur, welche Kachel gebraucht wird. Die Werte liegen nur auf dem
// Gerät (Einstellung «temperatur», nicht in der Cloud). Fehlt die Ebene auf dem Server, bleibt die Temperatur still weg.

import type { Store } from '../db/store'
import { brauchtAbruf, json, REGEN_BASIS, RegenFehler, standortFuer, zelleFuer, type Fetch, type RegenGitter, type RegenJahr, type RegenSpeicher } from './regen'

/** Geräte-Einstellung (store.ts GERAET_EINSTELLUNGEN) */
export const TEMPERATUR_KEY = 'temperatur'
export const TEMPERATUR_QUELLE = 'MeteoSchweiz TabsD (1-km-Gitter), über graswachstum.ch'

/** Zwischenspeicher je Jahr wie beim Regen; `mm10` enthält hier Zehntel-Grad */
export type TemperaturSpeicher = RegenSpeicher

/** Tageswerte eines Jahres an der Zelle des Standorts holen (Index und eine Kachel). */
export async function temperaturHolen(jahr: number, lng: number, lat: number, f: Fetch = (u) => fetch(u), jetzt = new Date()): Promise<RegenJahr> {
  const basis = `${REGEN_BASIS}temperatur_${jahr}/`
  const geholt = jetzt.toISOString()
  const leer = (gitter: RegenGitter | null = null): RegenJahr => ({ fehlt: true, gitter, zelle: null, start: null, mm10: [], geholt })
  const ix = (await json(basis + 'index.json', f)) as { x0: number; x1: number; y0: number; y1: number; ncol: number; nrow: number; kachel: number; start: string; tage: number } | null
  if (ix == null) return leer()
  if (![ix.x0, ix.x1, ix.y0, ix.y1, ix.ncol, ix.nrow, ix.kachel, ix.tage].every((v) => typeof v === 'number') || !/^\d{4}-\d{2}-\d{2}$/.test(String(ix.start)))
    throw new RegenFehler('graswachstum.ch liefert ein unbekanntes Format.')
  const gitter: RegenGitter = { x0: ix.x0, x1: ix.x1, y0: ix.y0, y1: ix.y1, ncol: ix.ncol, nrow: ix.nrow }
  const z = zelleFuer(gitter, lng, lat)
  if (!z) return leer(gitter)
  const ka = (await json(`${basis}${Math.floor(z.col / ix.kachel)}_${Math.floor(z.row / ix.kachel)}.json`, f)) as { w?: number; d?: unknown[] } | null
  let v = ka?.d && typeof ka.w === 'number' ? ka.d[(z.row % ix.kachel) * ka.w + (z.col % ix.kachel)] : null
  if (v == null) return { ...leer(gitter), zelle: `${z.col}_${z.row}` }
  if (!Array.isArray(v)) v = [v]
  // Zehntel-Grad, plausibel zwischen −50 und +50 °C
  const werte = (v as unknown[]).slice(0, ix.tage).map((x) => (typeof x === 'number' && Number.isFinite(x) && x > -500 && x < 500 ? x : null))
  return { fehlt: false, gitter, zelle: `${z.col}_${z.row}`, start: ix.start, mm10: werte, geholt }
}

const tagMs = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))

/** Tagesmittel in °C (oder null) */
export function temperaturAm(speicher: TemperaturSpeicher, iso: string): number | null {
  const e = speicher[iso.slice(0, 4)]
  if (!e || e.fehlt || !e.start) return null
  const i = Math.round((tagMs(iso) - tagMs(e.start)) / 86400_000)
  const v = i >= 0 ? e.mm10[i] : null
  return v == null ? null : v / 10
}

/** Mittel der Tage bis und mit `bis` (°C); null, wenn weniger als die Hälfte der Tage einen Wert hat. */
export function temperaturMittel(speicher: TemperaturSpeicher, bis: string, tage = 7): number | null {
  const w: number[] = []
  for (let i = 0; i < tage; i++) {
    const t = temperaturAm(speicher, new Date(tagMs(bis) - i * 86400_000).toISOString().slice(0, 10))
    if (t != null) w.push(t)
  }
  return w.length * 2 >= tage ? Math.round((w.reduce((a, b) => a + b, 0) / w.length) * 10) / 10 : null
}

const abrufe = new Map<number, Promise<void>>()
const fehlerUm = new Map<number, number>()
const PAUSE_NACH_FEHLER_MS = 10 * 60_000

/** Holt die Temperatur eines Jahres, wenn nötig. Still: ohne Netz, bei Fehlern oder fehlender Ebene bleibt alles, wie es ist. */
export function temperaturAktualisieren(s: Store, jahr: number, opts: { fetch?: Fetch; jetzt?: Date } = {}): Promise<void> {
  const offen = abrufe.get(jahr)
  if (offen) return offen
  const p = (async () => {
    const jetzt = opts.jetzt ?? new Date()
    const ort = standortFuer(s.rows('parcels'), jahr)
    if (!ort) return
    const speicher = s.getSetting<TemperaturSpeicher>(TEMPERATUR_KEY, {})
    if (!brauchtAbruf(speicher[jahr], jahr, ort, jetzt)) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    if (jetzt.getTime() - (fehlerUm.get(jahr) ?? -Infinity) < PAUSE_NACH_FEHLER_MS) return
    try {
      const e = await temperaturHolen(jahr, ort.lng, ort.lat, opts.fetch, jetzt)
      s.setSetting(TEMPERATUR_KEY, { ...s.getSetting<TemperaturSpeicher>(TEMPERATUR_KEY, {}), [jahr]: e })
      fehlerUm.delete(jahr)
    } catch {
      fehlerUm.set(jahr, jetzt.getTime())
    }
  })().finally(() => abrufe.delete(jahr))
  abrufe.set(jahr, p)
  return p
}

/** nur für Tests */
export function temperaturZuruecksetzen(): void {
  fehlerUm.clear()
}

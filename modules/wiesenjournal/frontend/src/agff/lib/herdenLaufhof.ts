// Laufhof je Herde (seit 0.66): Die Laufhof-Zeile einer Tierkategorie zeigt weiter den Kategoriewert (X/L/0, RAUS, Druck).
// Stecken mehrere Herden in der Kategorie, erscheinen darunter Punkte in den Herdenfarben; weicht eine Herde an einem
// sichtbaren Tag vom Kategoriewert ab, bekommt sie eine Unterzeile mit ihren Werten.
//
// Herkunft der Herdenwerte: die Aufenthalte der Herden (Weide → X, Stall mit Laufhof → L, ohne Auslauf → 0; Herde mit
// Wochenschema im Stall mit Laufhof: der eingetragene Laufhof der Kategorie, sonst leer). Liefert die einbettende
// Anwendung für Tag und Kategorie einen Wert von aussen, gelten dessen `gruppen`; ohne `gruppen` gibt es an dem Tag keine
// Aufschlüsselung (wie 0.65).

import type { Store } from '../db/store'
import { addDaysIso, ANIMAL_CATEGORIES, todayIso } from './format'
import { gruppenMarken, herdenMarken, type HerdeMarke } from './herdenFarben'
import { hatSchema, logWert } from './laufhofPlan'
import type { AnimalCategory, AuslaufGruppe, DailyFarmLog } from '../types'

export type HerdenWertZeichen = 'X' | 'L' | '0' | ''

/** Wert einer Herde an einem Tag; '' = im Stall mit Laufhof nach Schema, an dem Tag nichts eingetragen. */
export interface HerdeWert {
  /** Schlüssel der Marke (Herden-id bzw. «aussen:…») */
  key: string
  wert: HerdenWertZeichen
  /** «Hausmatte», «Stall mit Laufhof», «Stall ohne Auslauf»; von aussen null */
  ort: string | null
  anzahl: number | null
}

export type HerdenTage = Map<string, Map<AnimalCategory, HerdeWert[]>>

const ORT_STALL = { L: 'Stall mit Laufhof', '0': 'Stall ohne Auslauf' } as const

/** Schlüssel einer Gruppe von aussen: die id einer Journal-Herde, sonst «aussen:<id oder Name>». */
export const gruppenKey = (g: Pick<AuslaufGruppe, 'id' | 'name'>, herdenIds: ReadonlySet<string>) => (g.id && herdenIds.has(g.id) ? g.id : `aussen:${g.id ?? g.name}`)

/**
 * Herdenwerte je Tag und Kategorie von–bis (offene Aufenthalte nur bis `bisHeute`, wie die Weide aus Herden) samt Marken
 * (Farbe, Kürzel). Werte von aussen ersetzen die Herden der Kategorie an diesem Tag (mit `gruppen`) bzw. blenden sie aus.
 */
export function laufhofHerden(s: Store, von: string, bis: string, bisHeute = todayIso()): { tage: HerdenTage; marken: Map<string, HerdeMarke> } {
  const herden = s.rows('herden')
  const marken = herdenMarken(herden)
  const rang = new Map([...marken.keys()].map((k, i) => [k, i]))
  const byId = new Map(herden.map((h) => [h.id, h]))
  const parzellen = new Map(s.rows('parcels').map((p) => [p.id, p.name]))
  const logs = new Map<string, DailyFarmLog>(s.rows('daily_farm_log').map((l) => [l.entry_date, l]))
  const tage: HerdenTage = new Map()
  const beginn = new Map<string, string>() // «Tag|Herde» → Beginn des Aufenthalts, der dort gilt
  const liste = (d: string, k: AnimalCategory) => {
    const t = tage.get(d) ?? tage.set(d, new Map()).get(d)!
    return t.get(k) ?? t.set(k, []).get(k)!
  }

  for (const a of s.rows('herden_aufenthalte')) {
    const h = byId.get(a.herde_id)
    if (!h) continue
    const ende = [a.bis ?? bisHeute, bis].sort()[0]
    for (let d = a.von > von ? a.von : von; d <= ende; d = addDaysIso(d, 1)) {
      let wert: HerdenWertZeichen
      let ort: string
      if (a.ort === 'weide') {
        if (!a.parcel_id) continue
        wert = 'X'
        ort = parzellen.get(a.parcel_id) ?? 'Weide'
      } else {
        const aus = a.auslauf === '0' ? '0' : 'L'
        ort = ORT_STALL[aus]
        if (aus === 'L' && hatSchema(h)) {
          // nach Schema: zählt, was für die Kategorie eingetragen ist (L an Laufhoftagen, 0); sonst offen
          const w = logWert(logs.get(d), h.kategorie)
          wert = w === 'L' || w === '0' ? w : ''
        } else wert = aus
      }
      const l = liste(d, h.kategorie)
      // dieselbe Herde zweimal am Tag (Umzug «heute auf beiden»): der später begonnene Aufenthalt zählt
      const alt = l.findIndex((x) => x.key === h.id)
      const neu = { key: h.id, wert, ort, anzahl: h.anzahl }
      const vk = `${d}|${h.id}`
      if (alt < 0) l.push(neu)
      else if (a.von >= (beginn.get(vk) ?? '')) l[alt] = neu
      else continue
      beginn.set(vk, a.von)
    }
  }

  // von aussen
  if (s.auslaufVonAussen) {
    const ids = new Set(herden.map((h) => h.id))
    const gruppen = new Map<string, { key: string; id?: string; name: string; farbe?: string | null }>()
    for (let d = von; d <= bis; d = addDaysIso(d, 1))
      for (const k of ANIMAL_CATEGORIES) {
        const a = s.auslaufVonAussen(d, k)
        if (!a) continue
        const t = tage.get(d) ?? tage.set(d, new Map()).get(d)!
        const werte: HerdeWert[] = []
        for (const g of a.gruppen ?? []) {
          const key = gruppenKey(g, ids)
          if (!gruppen.has(key)) gruppen.set(key, { key, id: g.id, name: g.name, farbe: g.farbe })
          const h = byId.get(key)
          werte.push({ key, wert: g.wert, ort: null, anzahl: g.anzahl ?? h?.anzahl ?? null })
        }
        t.set(k, werte)
      }
    for (const [k, m] of gruppenMarken([...gruppen.values()], marken)) if (!marken.has(k)) marken.set(k, m)
  }

  // feste Reihenfolge: Herden nach sort_order, dann Gruppen von aussen nach Name
  const extern = [...marken.values()].filter((m) => m.extern).sort((a, b) => a.name.localeCompare(b.name, 'de'))
  extern.forEach((m, i) => rang.set(m.key, 10000 + i))
  for (const t of tage.values()) for (const l of t.values()) l.sort((a, b) => (rang.get(a.key) ?? 99999) - (rang.get(b.key) ?? 99999))
  return { tage, marken }
}

export interface HerdenUnterzeile {
  key: string
  /** Ort am letzten sichtbaren Tag, an dem die Herde da ist (von aussen null) */
  ort: string | null
  anzahl: number | null
  werte: Map<string, HerdeWert>
}

/**
 * Aufschlüsselung einer Kategoriezeile für die sichtbaren Tage: Punkte (an Tagen mit mehr als einer Herde) und
 * Unterzeilen (Herden, die an mindestens einem sichtbaren Tag einen anderen Wert haben als die Kategorie).
 */
export function laufhofUnterzeilen(
  tage: readonly string[],
  kategorieWert: (d: string) => string,
  herdenAm: (d: string) => readonly HerdeWert[] | undefined,
  /** Rang einer Marke (z. B. Reihenfolge der Marken); ohne: erstes Auftreten */
  rang?: (key: string) => number,
): { punkte: Map<string, readonly HerdeWert[]>; unterzeilen: HerdenUnterzeile[] } {
  const punkte = new Map<string, readonly HerdeWert[]>()
  const zeilen = new Map<string, HerdenUnterzeile & { abweichend: boolean; zuerst: number }>()
  for (const d of tage) {
    const l = herdenAm(d) ?? []
    if (l.length > 1) punkte.set(d, l)
    const kw = kategorieWert(d)
    for (const w of l) {
      const z = zeilen.get(w.key) ?? zeilen.set(w.key, { key: w.key, ort: null, anzahl: null, werte: new Map(), abweichend: false, zuerst: zeilen.size }).get(w.key)!
      z.werte.set(d, w)
      z.ort = w.ort
      z.anzahl = w.anzahl
      if (w.wert !== kw) z.abweichend = true
    }
  }
  const unterzeilen = [...zeilen.values()]
    .filter((z) => z.abweichend)
    .sort((a, b) => (rang ? rang(a.key) - rang(b.key) : 0) || a.zuerst - b.zuerst)
    .map(({ key, ort, anzahl, werte }) => ({ key, ort, anzahl, werte }))
  return { punkte, unterzeilen }
}

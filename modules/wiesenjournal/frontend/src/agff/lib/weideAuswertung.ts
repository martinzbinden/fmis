// Auswertung der Weideleistung (Konzept 5): Kennzahlen der Saison, Reihen je Woche für die Grafiken, Jahresvergleich, CSV.

import type { Store } from '../db/store'
import { REGEN_KEY, regenSumme, type RegenSpeicher } from './regen'
import { TEMPERATUR_KEY, temperaturMittel, type TemperaturSpeicher } from './temperatur'
import { flaecheVorschlag, saisonAuswerten, saisonLesen, weidebeginn, weideende, wocheVon, wochenDesJahres, type SaisonZeile } from './weideleistung'
import { parzellenUebersicht, type Herkunft } from './weideParzellen'
import { YIELD_UNIT_LABEL } from './format'

export interface SaisonKennzahlen {
  wochen: number
  weidetage: number
  weidebeginn: string | null
  /** letzter Weidetag der Weidegruppe (oder eingetragen); null, solange die Weide läuft (seit 0.37) */
  weideende: string | null
  weide_laeuft: boolean
  /** gewichtet mit den Weidetagen */
  weideanteil: number | null
  ecm_kuh: number | null
  ecm_ha_kuehe: number
  ecm_ha_alle: number
  mj_ha: number
  /** kg Kraftfutter je Kuh an den Weidetagen der Saison */
  kraftfutter_kg_kuh: number
  /** kg Kraftfutter je Kuh und Weidetag (Mittel der Saison, seit 0.60) */
  kraftfutter_kg_kuh_tag: number | null
  kraftfutter_g_je_kg_ecm: number | null
  kueh_je_ha: number | null
}

export function saisonKennzahlen(s: Store, jahr: number, zeilen: SaisonZeile[]): SaisonKennzahlen {
  let tage = 0
  let anteil = 0
  let ecmKuh = 0
  let kfKuh = 0
  let kfHerde = 0
  let ecmHerde = 0
  let besatz = 0
  let tageMitWert = 0
  let tageMitMilch = 0
  let tageBesatz = 0
  for (const { woche: w, ergebnis: e } of zeilen) {
    const d = w.weidetage
    tage += d
    if (e.weideanteil != null) {
      anteil += e.weideanteil * d
      tageMitWert += d
      kfKuh += e.stall_kg.kraft * d
      if (e.ecm_kuh != null && e.ecm_tag != null) {
        ecmKuh += e.ecm_kuh * d
        tageMitMilch += d
        kfHerde += e.stall_kg.kraft * (w.kuehe ?? 0) * d
        ecmHerde += e.ecm_tag * d
      }
    }
    if (e.kueh_je_ha != null) {
      besatz += e.kueh_je_ha * d
      tageBesatz += d
    }
  }
  const letzte = zeilen[zeilen.length - 1]
  const z = saisonLesen(s, jahr)
  const ende = weideende(s, jahr, z)
  return {
    wochen: zeilen.length,
    weidetage: tage,
    weidebeginn: weidebeginn(s, jahr, z),
    weideende: ende.datum,
    weide_laeuft: ende.laeuft,
    weideanteil: tageMitWert ? anteil / tageMitWert : null,
    ecm_kuh: tageMitMilch ? ecmKuh / tageMitMilch : null,
    ecm_ha_kuehe: letzte?.kum_ecm_ha_kuehe ?? 0,
    ecm_ha_alle: letzte?.kum_ecm_ha_alle ?? 0,
    mj_ha: letzte?.kum_mj_ha ?? 0,
    kraftfutter_kg_kuh: kfKuh,
    kraftfutter_kg_kuh_tag: tageMitWert ? kfKuh / tageMitWert : null,
    kraftfutter_g_je_kg_ecm: ecmHerde > 0 ? (kfHerde * 1000) / ecmHerde : null,
    kueh_je_ha: tageBesatz ? besatz / tageBesatz : null,
  }
}

export interface WochenReihe {
  bis: string
  /** Mittel der Wuchshöhen auf den Parzellen der Woche (cm), vor bzw. nach dem Beweiden; ohne Angabe zählt als «vor» */
  hoehe_vor: number | null
  hoehe_nach: number | null
  regen_mm: number | null
  /** Wochenmittel der Tagesmitteltemperatur (°C) von graswachstum.ch; null ohne Werte */
  temp_c: number | null
}

/** Wuchshöhe und Niederschlag je abgeschlossene Woche */
export function wochenReihen(s: Store, jahr: number, zeilen: SaisonZeile[]): WochenReihe[] {
  const z = saisonLesen(s, jahr)
  const speicher = s.getSetting<RegenSpeicher>(REGEN_KEY, {})
  const temp = s.getSetting<TemperaturSpeicher>(TEMPERATUR_KEY, {})
  const hand = new Map(s.rows('daily_farm_log').map((l) => [l.entry_date, l.niederschlag_mm]))
  const hoehen = s.rows('usage_entries').filter((u) => u.usage_type === 'aufwuchshoehe' && u.value_num != null)
  return zeilen.map(({ woche: w }) => {
    const von = wocheVon(w.bis)
    const parz = new Set(flaecheVorschlag(s, z, von, w.bis).parzellen.map((p) => p.id))
    const inWoche = hoehen.filter((u) => u.entry_date >= von && u.entry_date <= w.bis && parz.has(u.parcel_id))
    const mittel = (l: typeof inWoche) => (l.length ? l.reduce((a, u) => a + Number(u.value_num), 0) / l.length : null)
    const r = regenSumme(speicher, w.bis, 7, (iso) => hand.get(iso))
    return {
      bis: w.bis,
      hoehe_vor: mittel(inWoche.filter((u) => u.hoehe_bezug !== 'nach')),
      hoehe_nach: mittel(inWoche.filter((u) => u.hoehe_bezug === 'nach')),
      regen_mm: r.fehlen >= 7 ? null : r.mm,
      temp_c: temperaturMittel(temp, w.bis),
    }
  })
}

/** Kalenderwoche nach ISO 8601 */
export function kalenderwoche(iso: string): number {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3) // Donnerstag derselben Woche
  const donnerstag = d.getTime()
  d.setUTCMonth(0, 1)
  if (d.getUTCDay() !== 4) d.setUTCMonth(0, 1 + ((4 - d.getUTCDay() + 7) % 7)) // erster Donnerstag des Jahres
  return 1 + Math.round((donnerstag - d.getTime()) / 604800000)
}

export interface JahrZeile {
  jahr: number
  kennzahlen: SaisonKennzahlen
  /** kumuliert kg ECM/ha (Kühe) bzw. MJ NEL/ha (alle Tiere) je Kalenderwoche */
  kurve: { kw: number; wert: number; mj: number }[]
  regen_mm: number | null
}

/** Alle Jahre mit abgeschlossenen Wochen, neuestes zuerst */
export function jahresvergleich(s: Store): JahrZeile[] {
  const jahre = [...new Set(s.rows('weide_wochen').filter((w) => w.abgeschlossen).map((w) => Number(w.bis.slice(0, 4))))].sort((a, b) => b - a)
  return jahre.map((jahr) => {
    const zeilen = saisonAuswerten(s, jahr)
    const reihen = wochenReihen(s, jahr, zeilen)
    const r = reihen.filter((x) => x.regen_mm != null)
    return {
      jahr,
      kennzahlen: saisonKennzahlen(s, jahr, zeilen),
      kurve: zeilen.map((z) => ({ kw: kalenderwoche(z.woche.bis), wert: z.kum_ecm_ha_kuehe, mj: z.kum_mj_ha })),
      regen_mm: r.length ? r.reduce((a, x) => a + (x.regen_mm ?? 0), 0) : null,
    }
  })
}

const z = (v: number | null | undefined, stellen = 1) => (v == null || !Number.isFinite(v) ? '' : v.toFixed(stellen).replace('.', ','))

/** CSV (Semikolon, Dezimalkomma, für Excel in der Schweiz) aller Wochen eines Jahres, auch offene. */
export function wochenCsv(s: Store, jahr: number): string {
  const zeilen = saisonAuswerten(s, jahr)
  const reihen = new Map(wochenReihen(s, jahr, zeilen).map((r) => [r.bis, r]))
  const kopf = [
    'Woche bis', 'abgeschlossen', 'Weidetage', 'Kühe', 'Milch kg', 'Milch Tage', 'Kälbermilch kg/Tag', 'Haushaltsmilch kg/Tag', 'Fett %', 'Eiweiss %',
    'Laktose %', 'Harnstoff mg/dl', 'Zellzahl Tsd/ml', 'Weidestunden', 'Weidefläche ha', 'ECM kg/Kuh/Tag', 'Weideanteil %', 'kg ECM/ha/Tag Kühe',
    'kg ECM/ha/Tag alle Tiere', 'MJ NEL/ha/Tag', 'kumuliert kg ECM/ha Kühe', 'Kraftfutter kg/Kuh/Tag', 'Kraftfutter g/kg ECM', 'Kraftfutteranteil %',
    'Niederschlag mm', 'Temperatur °C', 'Wuchshöhe vor cm', 'Wuchshöhe nach cm',
  ]
  const ausw = new Map(zeilen.map((x) => [x.woche.bis, x]))
  const out = [kopf.join(';')]
  for (const w of wochenDesJahres(s, jahr)) {
    const a = ausw.get(w.bis)
    const e = a?.ergebnis
    const r = reihen.get(w.bis)
    out.push(
      [
        w.bis, w.abgeschlossen ? 'ja' : 'nein', w.weidetage, w.kuehe ?? '', z(w.milch_kg, 0), w.milch_tage ?? '', z(w.kaelbermilch_kg_tag), z(w.hausmilch_kg_tag),
        z(w.fett_pct, 2), z(w.eiweiss_pct, 2), z(w.laktose_pct, 2), z(w.harnstoff_mg_dl), z(w.zellzahl, 0), z(w.weidestunden), z(w.flaeche_a != null ? w.flaeche_a / 100 : null, 2),
        z(e?.ecm_kuh), z(e?.weideanteil != null ? e.weideanteil * 100 : null, 0), z(e?.ecm_ha_tag_kuehe), z(e?.ecm_ha_tag_alle), z(e?.mj_ha_tag, 0),
        z(a?.kum_ecm_ha_kuehe, 0), z(e?.stall_kg.kraft, 2), z(e?.kraftfutter_g_je_kg_ecm, 0), z(e?.kraftfutter_anteil != null ? e.kraftfutter_anteil * 100 : null, 0),
        z(r?.regen_mm), z(r?.temp_c), z(r?.hoehe_vor), z(r?.hoehe_nach),
      ].join(';'),
    )
  }
  return out.join('\r\n') + '\r\n'
}

const datumCsv = (iso: string | null) => iso ?? ''
const herkunftCsv = (q: Herkunft | null) => (q === 'eingetragen' ? 'eingetragen' : q === 'journal' ? 'Journal' : '')

/**
 * CSV der Übersicht je Parzelle (seit 0.37): eine Zeile je Parzelle mit ha, Weidebeginn und -ende, Schnitten (Datum,
 * Ertrag, letzte Beweidung davor) und der Herkunft jedes Werts; am Schluss eine Zeile mit Weidebeginn und -ende der
 * Weidegruppe (Kennzahlen der Saison).
 */
export function parzellenCsv(s: Store, jahr: number, heute?: string): string {
  const l = parzellenUebersicht(s, jahr, heute)
  const n = Math.max(1, ...l.map((p) => p.schnitte.length))
  const kopf = ['Parzelle', 'ha', 'Mähweide', 'Weidebeginn', 'Weidebeginn Herkunft', 'Weideende', 'Weideende Herkunft', 'Weidetage', 'Schnitte Herkunft']
  for (let i = 1; i <= n; i++) kopf.push(`Schnitt ${i} Datum`, `Schnitt ${i} Ertrag`, `Schnitt ${i} letzte Beweidung`, `Schnitt ${i} letzte Beweidung Herkunft`, `Schnitt ${i} Tage seit Beweidung`)
  const text = (v: string) => (/[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const out = [kopf.join(';')]
  for (const p of l) {
    const zeile: (string | number)[] = [
      text(p.name), z(p.ha, 2), p.maehweide ? 'ja' : 'nein', datumCsv(p.weidebeginn), herkunftCsv(p.weidebeginn_quelle),
      p.weide_laeuft ? 'läuft' : datumCsv(p.weideende), herkunftCsv(p.weideende_quelle), p.weidetage, p.schnitte.length ? herkunftCsv(p.schnitte_quelle) : '',
    ]
    for (let i = 0; i < n; i++) {
      const x = p.schnitte[i]
      if (!x) zeile.push('', '', '', '', '')
      else
        zeile.push(
          x.datum,
          text(x.ertraege.map((e) => `${z(e.menge, e.menge % 1 ? 1 : 0)} ${YIELD_UNIT_LABEL[e.einheit] ?? e.einheit}`).join(', ')),
          datumCsv(x.letzte_weide),
          herkunftCsv(x.letzte_weide_quelle),
          x.tage_seit_weide ?? '',
        )
    }
    out.push(zeile.join(';'))
  }
  const zs = saisonLesen(s, jahr)
  const ende = weideende(s, jahr, zs)
  const fl = zs.flaeche.map((id) => s.get('parcels', id)?.area_a ?? 0).reduce((a, b) => a + b, 0)
  const saison: (string | number)[] = [
    'Saison (Weidegruppe)', fl ? z(fl / 100, 2) : '', '', datumCsv(weidebeginn(s, jahr, zs)), zs.weidebeginn ? 'eingetragen' : 'Journal',
    ende.laeuft ? 'läuft' : datumCsv(ende.datum), ende.quelle === 'eingetragen' ? 'eingetragen' : ende.quelle === 'wochen' ? 'Wochen' : ende.quelle ? 'Journal' : '', '', '',
  ]
  out.push([...saison, ...Array(n * 5).fill('')].join(';'))
  return out.join('\r\n') + '\r\n'
}

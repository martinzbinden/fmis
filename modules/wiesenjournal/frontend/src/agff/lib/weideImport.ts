// Import alter Jahre aus einer Excel-Vorlage zum Weidemonitoring (Konzept 5.1, Etappe 6). Alles im Browser.
// Zeilen werden nach ihrer Beschriftung gefunden, nicht nach der Nummer. Übernommen werden nur Eingaben (Tage, Kühe,
// Milch, Gehalte, Fläche, Ration); gerechnet wird neu mit den Schweizer Kennwerten. Die Vorschau zeigt dazu den Wert,
// den die Datei selbst gerechnet hat.
//
// Zwei Aufbauten:
//   neu – Beschriftung in Spalte B, Zeile «Datum» mit Excel-Daten (letzter Tag der Woche), je Woche ein Block ab der
//         Datumsspalte (Futter: Spalte +0 MJ NEL/kg TM, +1 TM g/kg, +2 kg Futter je Kuh und Tag);
//   alt – Beschriftung in Spalte A und B, je Woche eine Spalte, Datum als «d.m.» (Jahr = Name des Blatts).

import type { Store } from '../db/store'
import { futterAusKatalog, rationSpeichern } from './weideEinrichten'
import { LG_KUH_STANDARD, weidezuschlagPct } from './weideleistung-kennwerte'
import { saisonLesen, saisonSchreiben, SAISON_VORGABE, wocheRechnen, wocheVon, type RationZeile } from './weideleistung'
import { excelDatum, type Blatt, type Zellwert } from './xlsx'
import type { FutterGruppe, RationPosten } from '../types'

export interface ImportFutter {
  name: string
  gruppe: FutterGruppe
  ts_pct: number | null
  nel_mj: number | null
  kg_fs: number
}

export interface ImportWoche {
  bis: string
  weidetage: number
  kuehe: number | null
  milch_kg: number | null
  milch_tage: number | null
  kaelbermilch_kg_tag: number
  hausmilch_kg_tag: number
  fett_pct: number | null
  eiweiss_pct: number | null
  zellzahl: number | null
  harnstoff_mg_dl: number | null
  laktationstage: number | null
  weidestunden: number | null
  flaeche_a: number | null
  wuchshoehe_cm: number | null
  ration: ImportFutter[]
  /** «Tägliche Weideleistung Kühe» (kg Milch/ha/Tag), wie die Datei sie gerechnet hat */
  alt_ha_tag_kuehe: number | null
}

export interface ImportJahr {
  jahr: number
  blatt: string
  aufbau: 'neu' | 'alt'
  wochen: ImportWoche[]
  hinweise: string[]
}

const norm = (v: Zellwert) =>
  typeof v === 'string'
    ? v
        .toLowerCase()
        .replace(/ß/g, 'ss')
        .replace(/\s+/g, ' ')
        .trim()
    : ''
const zahl = (v: Zellwert): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^-?\d+([.,]\d+)?$/.test(v.trim()) ? Number(v.trim().replace(',', '.')) : null)
const positiv = (v: Zellwert) => {
  const n = zahl(v)
  return n != null && n > 0 ? n : null
}
/** TM in g je kg (z.B. 860) oder in % (86) → % */
const tsProzent = (v: Zellwert) => {
  const n = positiv(v)
  return n == null ? null : n > 100 ? n / 10 : n
}
/** Harnstoff: Vorlage in ppm (mg/l), Schweiz in mg/dl */
const harnstoff = (v: Zellwert) => {
  const n = positiv(v)
  return n == null ? null : Math.round((n > 100 ? n / 10 : n) * 10) / 10
}

/** erste Zeile (bis `bisZeile`), deren Beschriftung passt */
function zeile(b: Blatt, passt: (a: string, bb: string) => boolean, bisZeile = 100): number | null {
  for (let r = 1; r <= Math.min(b.maxZeile, bisZeile); r++) if (passt(norm(b.zelle(r, 1)), norm(b.zelle(r, 2)))) return r
  return null
}

// ---------- neuer Aufbau ----------

function neuLesen(b: Blatt): ImportJahr[] {
  const rDatum = zeile(b, (_, x) => x === 'datum')
  if (!rDatum) return []
  const R = (s: string) => zeile(b, (_, x) => x === s)
  const Rs = (p: string) => zeile(b, (_, x) => x.startsWith(p))
  const r = {
    tage: Rs('anzahl tage'),
    kuehe: R('laktierende kühe'),
    tank: R('tankmilch'),
    tankTage: Rs('tankmilch von'),
    kalb: Rs('milch an alle k'),
    haus: R('haushaltsmilch'),
    fett: R('milch-fett'),
    eiw: R('milch-eiweiss'),
    zellen: R('zellzahl'),
    harn: R('harnstoff'),
    lt: Rs('laktaktionstage') ?? Rs('laktationstage'),
    tag: Rs('tagweide'),
    tagNacht: Rs('tag- & nachtweide'),
    nacht: Rs('nachtweide'),
    hoehe: Rs('wuchsh'),
    flaeche: Rs('weidegr'),
    flaeche2: Rs('ergänzende weidefl'),
    altKuehe: Rs('tägliche weideleistung k'),
  }
  // Futter zwischen «Grobfutter» und «Summe Stallfütterung», Gruppe nach Zwischentitel
  const futterZeilen: { r: number; name: string; gruppe: FutterGruppe }[] = []
  const start = Rs('grobfutter')
  const ende = Rs('summe stallf')
  if (start && ende) {
    let gruppe: FutterGruppe = 'grund'
    for (let i = start + 1; i < ende; i++) {
      const x = norm(b.zelle(i, 2))
      if (!x) continue
      if (x.startsWith('saftfutter')) gruppe = 'saft'
      else if (x.startsWith('kraftfutter')) gruppe = 'kraft'
      else futterZeilen.push({ r: i, name: String(b.zelle(i, 2)).trim(), gruppe })
    }
  }
  const v = (zr: number | null, c: number) => (zr ? b.zelle(zr, c) : null)
  const proJahr = new Map<number, ImportWoche[]>()
  for (let c = 3; c <= b.maxSpalte; c++) {
    const d = zahl(b.zelle(rDatum, c))
    if (d == null || d < 30000 || d > 80000) continue
    const kuehe = positiv(v(r.kuehe, c))
    const tank = positiv(v(r.tank, c))
    if (!kuehe && !tank) continue // Woche ohne Eingaben (Vorlage rechnet Daten im Voraus)
    const stunden = [r.tag, r.tagNacht, r.nacht].map((zr) => positiv(v(zr, c))).filter((x): x is number => x != null)
    const ha = (positiv(v(r.flaeche, c)) ?? 0) + (positiv(v(r.flaeche2, c)) ?? 0)
    const ration: ImportFutter[] = futterZeilen
      .map((f) => ({ name: f.name, gruppe: f.gruppe, nel_mj: positiv(b.zelle(f.r, c)), ts_pct: tsProzent(b.zelle(f.r, c + 1)), kg_fs: positiv(b.zelle(f.r, c + 2)) ?? 0 }))
      .filter((f) => f.kg_fs > 0)
    const bis = excelDatum(d)
    const w: ImportWoche = {
      bis,
      weidetage: Math.min(7, Math.round(positiv(v(r.tage, c)) ?? 7)),
      kuehe,
      milch_kg: tank,
      milch_tage: positiv(v(r.tankTage, c)) ?? (tank ? 7 : null),
      kaelbermilch_kg_tag: positiv(v(r.kalb, c)) ?? 0,
      hausmilch_kg_tag: positiv(v(r.haus, c)) ?? 0,
      fett_pct: positiv(v(r.fett, c)),
      eiweiss_pct: positiv(v(r.eiw, c)),
      zellzahl: positiv(v(r.zellen, c)),
      harnstoff_mg_dl: harnstoff(v(r.harn, c)),
      laktationstage: positiv(v(r.lt, c)),
      weidestunden: stunden.length ? Math.max(...stunden) : null,
      flaeche_a: ha > 0 ? Math.round(ha * 10000) / 100 : null,
      wuchshoehe_cm: positiv(v(r.hoehe, c)),
      ration,
      alt_ha_tag_kuehe: zahl(v(r.altKuehe, c)),
    }
    const j = Number(bis.slice(0, 4))
    proJahr.set(j, [...(proJahr.get(j) ?? []), w])
  }
  return [...proJahr].map(([jahr, wochen]) => ({ jahr, blatt: b.name, aufbau: 'neu' as const, wochen, hinweise: [] }))
}

// ---------- alter Aufbau ----------

/** «7.3.» (Jahr = Blatt) oder Excel-Datum desselben Jahrs */
function altDatum(v: Zellwert, jahr: number): string | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.?$/.exec(String(v ?? '').trim())
  if (m) return `${jahr}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  const n = typeof v === 'number' ? v : null
  if (n != null && n > 30000 && n < 80000) {
    const d = excelDatum(n)
    return d.startsWith(`${jahr}-`) ? d : null
  }
  return null
}

const KATALOG_ALT: Record<string, string> = { grassilage: 'gs1-3', maissilage: 'ms', heu: 'heu1-3' }

function altLesen(b: Blatt): ImportJahr[] {
  const rKuehe = zeile(b, (_, x) => x === 'anzahl melkende kühe')
  if (!rKuehe || !/^\d{4}$/.test(b.name.trim())) return []
  const jahr = Number(b.name.trim())
  // Zeile mit den Daten: über den Kühen, mit mindestens zwei «d.m.»
  let rDatum: number | null = null
  for (let r = 1; r < rKuehe && !rDatum; r++) {
    let n = 0
    for (let c = 3; c <= b.maxSpalte; c++) if (altDatum(b.zelle(r, c), jahr)) n++
    if (n >= 2) rDatum = r
  }
  if (!rDatum) return []
  const R = (a: string, x?: string) => zeile(b, (aa, bb) => aa.startsWith(a) && (x == null || bb.startsWith(x)), 105)
  const r = {
    tank: R('milch', 'tank pro tag'),
    kalb: R('milch', 'kalb pro tag'),
    zellen: R('zellen'),
    harn: R('harnstoff'),
    fett: R('fett'),
    eiw: R('eiweiss'),
    ha: zeile(b, (_, x) => x === 'ha', 105),
    hoehe: R('wuchsh'),
    tage: R('anzahl tage'),
    altKuehe: R('milch pro ha und tag', 'kühe'),
  }
  const futterZeilen: { r: number; name: string }[] = []
  for (let i = 1; i <= Math.min(105, b.maxZeile); i++) if (norm(b.zelle(i, 2)) === 'kg/tag*tier' && norm(b.zelle(i, 1))) futterZeilen.push({ r: i, name: String(b.zelle(i, 1)).trim() })
  const v = (zr: number | null, c: number) => (zr ? b.zelle(zr, c) : null)
  const wochen: ImportWoche[] = []
  for (let c = 3; c <= b.maxSpalte; c++) {
    const bis = altDatum(b.zelle(rDatum, c), jahr)
    if (!bis) continue
    const kuehe = positiv(b.zelle(rKuehe, c))
    const tank = positiv(v(r.tank, c))
    if (!kuehe && !tank) continue
    const ha = positiv(v(r.ha, c))
    wochen.push({
      bis,
      weidetage: Math.min(7, Math.round(positiv(v(r.tage, c)) ?? 7)),
      kuehe,
      milch_kg: tank != null ? Math.round(tank * 7 * 10) / 10 : null,
      milch_tage: tank != null ? 7 : null,
      kaelbermilch_kg_tag: positiv(v(r.kalb, c)) ?? 0,
      hausmilch_kg_tag: 0,
      fett_pct: positiv(v(r.fett, c)),
      eiweiss_pct: positiv(v(r.eiw, c)),
      zellzahl: positiv(v(r.zellen, c)),
      harnstoff_mg_dl: harnstoff(v(r.harn, c)),
      laktationstage: null,
      weidestunden: null,
      flaeche_a: ha != null ? Math.round(ha * 10000) / 100 : null,
      wuchshoehe_cm: positiv(v(r.hoehe, c)),
      ration: futterZeilen
        .map((f) => ({ name: f.name, gruppe: (/^kf$|kraft/i.test(f.name) ? 'kraft' : 'grund') as FutterGruppe, nel_mj: null, ts_pct: null, kg_fs: positiv(b.zelle(f.r, c)) ?? 0 }))
        .filter((f) => f.kg_fs > 0),
      alt_ha_tag_kuehe: zahl(v(r.altKuehe, c)),
    })
  }
  return wochen.length
    ? [
        {
          jahr,
          blatt: b.name,
          aufbau: 'alt',
          wochen,
          hinweise: ['Älterer Aufbau ohne Futterwerte: Gras-, Maissilage und Heu bekommen die Agroscope-Werte, für die übrigen Futtermittel NEL und TS nachtragen.'],
        },
      ]
    : []
}

/** Alle Jahre der Datei (neuer und alter Aufbau). Kommt ein Jahr doppelt vor, gilt der neuere Aufbau. */
export function excelAuswerten(blaetter: Blatt[]): ImportJahr[] {
  const out = new Map<number, ImportJahr>()
  for (const b of blaetter) for (const j of [...neuLesen(b), ...altLesen(b)]) {
    const da = out.get(j.jahr)
    if (!da || (da.aufbau === 'alt' && j.aufbau === 'neu') || (da.aufbau === j.aufbau && j.wochen.length > da.wochen.length)) out.set(j.jahr, j)
  }
  for (const j of out.values()) {
    j.wochen.sort((a, c) => (a.bis < c.bis ? -1 : 1))
    if (j.wochen.some((w) => w.wuchshoehe_cm != null)) j.hinweise.push('Wuchshöhen ohne Parzelle: in die Bemerkung der Woche übernommen, nicht in die Grafik.')
    if (j.wochen.some((w) => !w.flaeche_a)) j.hinweise.push('Wochen ohne Weidefläche: keine Flächenleistung.')
  }
  return [...out.values()].sort((a, c) => c.jahr - a.jahr)
}

// ---------- Vorschau ----------

export interface ImportVorschau {
  wochen: number
  von: string
  bis: string
  /** kg Milch je ha seit Weidebeginn, Kühe: wie die Datei rechnet (Summe Tageswert × Tage) */
  alt_kuehe: number | null
  /** neu gerechnet (Anteilsmethode, Agroscope) – mit den Futterwerten der Datei */
  neu_kuehe: number
  /** Wochen, die es schon gibt (werden nicht überschrieben) */
  schon_da: number
}

const rationZeilen = (w: ImportWoche): RationZeile[] => w.ration.map((f) => ({ name: f.name, gruppe: f.gruppe, kg_fs: f.kg_fs, ts_pct: f.ts_pct, nel_mj: f.nel_mj }))

export function importVorschau(s: Store, j: ImportJahr): ImportVorschau {
  const z = saisonLesen(s, j.jahr)
  const zuschlag = z.zuschlag_pct ?? weidezuschlagPct(z.system, z.distanz_m, z.hoehe_m)
  const da = new Set(s.rows('weide_wochen').map((w) => w.bis))
  let alt = 0
  let altDa = false
  let neu = 0
  for (const w of j.wochen) {
    if (w.alt_ha_tag_kuehe != null) {
      alt += w.alt_ha_tag_kuehe * w.weidetage
      altDa = true
    }
    const e = wocheRechnen({ ...w, laktose_pct: null, lg_kuh: z.lg_kuh ?? LG_KUH_STANDARD, zuschlag_pct: zuschlag, ration: rationZeilen(w), uebrige: [] })
    neu += e.ecm_ha_woche_kuehe ?? 0
  }
  return {
    wochen: j.wochen.length,
    von: wocheVon(j.wochen[0]?.bis ?? `${j.jahr}-01-07`),
    bis: j.wochen[j.wochen.length - 1]?.bis ?? '',
    alt_kuehe: altDa ? alt : null,
    neu_kuehe: neu,
    schon_da: j.wochen.filter((w) => da.has(w.bis)).length,
  }
}

// ---------- Übernehmen ----------

const IMPORT_NOTIZ = 'Excel-Import'

/** Futtermittel der Datei: gleicher Name und gleiche Werte → wiederverwenden; alter Aufbau ohne Werte → Agroscope-Grundliste, wenn bekannt. */
function futterId(s: Store, f: ImportFutter): string {
  const key = f.name.toLowerCase().trim()
  if (f.nel_mj == null && KATALOG_ALT[key]) return futterAusKatalog(s, KATALOG_ALT[key])
  const da = s.rows('futtermittel').find((x) => x.name === f.name && x.nel_mj === f.nel_mj && x.ts_pct === f.ts_pct && (x.notes ?? '').startsWith(IMPORT_NOTIZ))
  if (da) return da.id
  const id = crypto.randomUUID()
  s.put('futtermittel', {
    id,
    name: f.name,
    gruppe: f.gruppe,
    ts_pct: f.ts_pct,
    nel_mj: f.nel_mj,
    quelle: 'eigen',
    notes: `${IMPORT_NOTIZ}: Werte aus der Datei${f.nel_mj == null ? ' fehlen – NEL und TS nachtragen' : ' (Vorlage mit deutschen DLG-Werten) – zu prüfen'}`,
    sort_order: s.rows('futtermittel').length,
  })
  return id
}

export interface ImportErgebnis {
  jahr: number
  uebernommen: number
  uebersprungen: number
  rationen: number
  rationenAusgelassen: boolean
}

/**
 * Jahr übernehmen: Wochen (abgeschlossen, Bemerkung «Excel-Import»), Futtermittel und Rationen ab Wochenbeginn, wo sie
 * wechseln. Vorhandene Wochen bleiben; hat das Jahr schon eigene Rationen, werden keine dazugeschrieben.
 */
export function importAnwenden(s: Store, j: ImportJahr): ImportErgebnis {
  const da = new Set(s.rows('weide_wochen').map((w) => w.bis))
  const eigeneRationen = s.rows('stallrationen').some((r) => r.gilt_ab.startsWith(`${j.jahr}-`))
  let uebernommen = 0
  let rationen = 0
  s.batch(() => {
    if (!s.getSetting(`weideleistung_${j.jahr}`, null)) saisonSchreiben(s, j.jahr, { ...SAISON_VORGABE, importiert: true })
    let vorher = ''
    for (const w of j.wochen) {
      if (da.has(w.bis)) continue
      if (!eigeneRationen) {
        const posten: RationPosten[] = w.ration.map((f) => ({ futtermittel_id: futterId(s, f), kg_fs: f.kg_fs }))
        const key = JSON.stringify(posten)
        if (key !== vorher) {
          rationSpeichern(s, w === j.wochen[0] ? `${j.jahr}-01-01` : wocheVon(w.bis), posten)
          rationen++
          vorher = key
        }
      }
      s.put('weide_wochen', {
        id: crypto.randomUUID(),
        bis: w.bis,
        weidetage: w.weidetage,
        kuehe: w.kuehe,
        milch_kg: w.milch_kg,
        milch_tage: w.milch_tage,
        kaelbermilch_kg_tag: w.kaelbermilch_kg_tag,
        hausmilch_kg_tag: w.hausmilch_kg_tag,
        fett_pct: w.fett_pct,
        eiweiss_pct: w.eiweiss_pct,
        zellzahl: w.zellzahl,
        harnstoff_mg_dl: w.harnstoff_mg_dl,
        laktationstage: w.laktationstage,
        weidestunden: w.weidestunden,
        flaeche_a: w.flaeche_a,
        abgeschlossen: true,
        notes: `${IMPORT_NOTIZ}${w.wuchshoehe_cm != null ? `; Wuchshöhe ${w.wuchshoehe_cm} cm` : ''}`,
      })
      uebernommen++
    }
  })
  return { jahr: j.jahr, uebernommen, uebersprungen: j.wochen.length - uebernommen, rationen, rationenAusgelassen: eigeneRationen }
}

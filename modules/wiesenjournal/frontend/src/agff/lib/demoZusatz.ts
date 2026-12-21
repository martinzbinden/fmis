// Zusatzwerte des Demobetriebs Oberaargau (seit 0.60): Jahreskennzahlen, die das Journal nicht speichert (Fett, Eiweiss,
// Zellzahl, Harnstoff, Niederschlag und die Vergleichswerte des Excel-Blatts «Alle Jahre»). Quelle:
// public/demo/oberaargau-zusatz.json (scripts/demo-oberaargau.mjs, Herkunft je Wert Excel / berechnet / ergänzt).
//
// Laden: Die Datei liegt nicht in der Sicherung, damit diese schlank bleibt. Die Auswertung holt sie beim ersten Öffnen aus
// `public/demo/` und legt eine kleine Kurzfassung als Geräteeinstellung ab; danach geht es ohne Netz. Nur wenn der geladene
// Betrieb der Demobetrieb Oberaargau ist (Band-Einstellung `muster_hinweis`), sonst passiert nichts.
import type { Store } from '../db/store'
import { musterHinweis } from '../components/MusterBand'
import { getSetting, setSetting } from '../db/write'
import { kennzahlDef, type JahresWerte } from './jahresvergleich'

export const ZUSATZ_KEY = 'demo_zusatz_oberaargau'
export const ZUSATZ_QUELLE = 'Daten: Praxisbetrieb Region Oberaargau, anonymisiert; ergänzte Teile erfunden'
export const ZUSATZ_HINWEIS_START = 'Praxisdaten (anonymisiert, Region Oberaargau)'

export interface ZusatzJahr {
  jahr: number
  status: string
  fett_pct: number | null
  eiweiss_pct: number | null
  zellzahl: number | null
  harnstoff: number | null
  /** Anzahl Wochen mit Messwert (Zellzahl, Harnstoff) */
  messwochen: number | null
  /** Excel-Werte des Blatts «Alle Jahre» bzw. der Jahressumme */
  excel: {
    ecm_je_kuh_tag: number | null
    weidetage: number | null
    weidestunden_je_tag: number | null
    weideflaeche_ha_mittel: number | null
    weideanteil_pct: number | null
    weideleistung_kg_milch_ha: number | null
    kraftfutter_kg_kuh_tag: number | null
    niederschlag_mm: number | null
  }
}

export interface Zusatz {
  quelle: string
  annahmen: string[]
  jahre: ZusatzJahr[]
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const zahl = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const wert = (o: unknown): number | null => zahl(obj(o).wert)

/** Kurzfassung aus der Datei `oberaargau-zusatz.json` (nur, was die Auswertung zeigt) */
export function zusatzKompakt(roh: unknown): Zusatz | null {
  const r = obj(roh)
  if (r.format !== 'agff-wiesenjournal-zusatz' || !Array.isArray(r.saisons)) return null
  const vergleich = new Map((Array.isArray(r.jahresvergleich) ? r.jahresvergleich : []).map((j: unknown) => [zahl(obj(j).jahr), obj(j)] as const))
  const jahre = (r.saisons as unknown[])
    .map((x): ZusatzJahr | null => {
      const sa = obj(x)
      const jahr = zahl(sa.jahr)
      if (jahr == null) return null
      const k = obj(sa.kennzahlen)
      const milch = obj(k.milch)
      const jv = vergleich.get(jahr) ?? {}
      return {
        jahr,
        status: typeof sa.status === 'string' ? sa.status : '',
        fett_pct: wert(milch.fett_pct),
        eiweiss_pct: wert(milch.eiweiss_pct),
        zellzahl: wert(milch.zellzahl_tsd_ml),
        harnstoff: wert(milch.harnstoff_mg_dl),
        messwochen: zahl(obj(milch.zellzahl_tsd_ml).messwochen),
        excel: {
          ecm_je_kuh_tag: zahl(jv.ecm_je_kuh_tag),
          weidetage: zahl(jv.weidetage),
          weidestunden_je_tag: zahl(jv.weidestunden_je_tag),
          weideflaeche_ha_mittel: zahl(jv.weideflaeche_ha_mittel),
          weideanteil_pct: zahl(jv.weideanteil_pct_mittel),
          weideleistung_kg_milch_ha: zahl(jv.weideleistung_saison_kg_milch_ha),
          kraftfutter_kg_kuh_tag: zahl(jv.kraftfutter_je_kuh_tag_kg),
          niederschlag_mm: zahl(jv.niederschlag_mm),
        },
      }
    })
    .filter((x): x is ZusatzJahr => x != null)
    .sort((a, b) => a.jahr - b.jahr)
  if (!jahre.length) return null
  return {
    quelle: typeof r.quelle === 'string' ? r.quelle : ZUSATZ_QUELLE,
    annahmen: (Array.isArray(r.annahmen) ? r.annahmen : []).filter((a): a is string => typeof a === 'string'),
    jahre,
  }
}

/** Gilt der geladene Betrieb als Demobetrieb Oberaargau? */
export function istOberaargau(s: Store): boolean {
  return (musterHinweis(s) ?? '').startsWith(ZUSATZ_HINWEIS_START)
}

/** Abgelegte Kurzfassung oder null */
export function zusatzGespeichert(s: Store): Zusatz | null {
  if (!istOberaargau(s)) return null
  const z = getSetting<Zusatz | null>(ZUSATZ_KEY, null, s)
  return z && Array.isArray(z.jahre) ? z : null
}

/** Datei holen und ablegen (einmal; danach offline). Gibt die Kurzfassung zurück, null wenn nicht holbar. */
export async function zusatzLaden(s: Store, f: (url: string) => Promise<Response> = (u) => fetch(u)): Promise<Zusatz | null> {
  if (!istOberaargau(s)) return null
  const da = zusatzGespeichert(s)
  if (da) return da
  try {
    const r = await f(`${import.meta.env.BASE_URL}demo/oberaargau-zusatz.json`)
    if (!r.ok) return null
    const z = zusatzKompakt(await r.json())
    if (z) setSetting(ZUSATZ_KEY, z, s)
    return z
  } catch {
    return null
  }
}

/** Niederschlag aus dem Excel des Betriebs dort einsetzen, wo das Journal keinen hat (gekennzeichnet) */
export function mitZusatz(jahre: JahresWerte[], z: Zusatz | null): JahresWerte[] {
  if (!z) return jahre
  return jahre.map((j) => {
    const x = z.jahre.find((y) => y.jahr === j.jahr)
    const mm = x?.excel.niederschlag_mm
    if (j.werte.niederschlag != null || mm == null) return j
    return { ...j, werte: { ...j.werte, niederschlag: mm }, niederschlag_quelle: 'zusatz' as const }
  })
}

/** Journal-Rechnung und Excel nebeneinander (gleiche Grösse, soweit vergleichbar) */
export interface ExcelVergleichZeile {
  label: string
  einheit: string
  stellen: number
  journal: (j: JahresWerte) => number | null
  excel: (x: ZusatzJahr) => number | null
}

export const EXCEL_VERGLEICH: ExcelVergleichZeile[] = [
  { label: kennzahlDef('weideanteil').label, einheit: '%', stellen: 0, journal: (j) => j.werte.weideanteil, excel: (x) => x.excel.weideanteil_pct },
  { label: kennzahlDef('ecm_kuh').label, einheit: 'kg', stellen: 1, journal: (j) => j.werte.ecm_kuh, excel: (x) => x.excel.ecm_je_kuh_tag },
  { label: 'Weideleistung', einheit: 'kg je ha', stellen: 0, journal: (j) => j.werte.weideleistung, excel: (x) => x.excel.weideleistung_kg_milch_ha },
  { label: kennzahlDef('weidetage').label, einheit: 'Tage', stellen: 0, journal: (j) => j.werte.weidetage, excel: (x) => x.excel.weidetage },
]

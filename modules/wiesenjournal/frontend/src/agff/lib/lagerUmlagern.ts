// Umlagern und Pressen (seit 0.58): Futter aus einem Lagerort (und Behälter) in einen anderen bringen, z. B. aus einer Box zu
// Rundballen pressen. Gespeichert wird es als Entnahme (`stock_entnahmen`) mit `art: 'umgelagert'`; wer nichts davon weiss,
// liest sie wie bisher (Abzug am Quellort), die Fütterungsauswertung lässt sie aus (`istUmlagerung`).
//
// Wie gerechnet?
//   kg gesamt:   Anzahl Ballen × kg je Ballen (Frischsubstanz), wenn beides angegeben; sonst die kg der Eingabe.
//   kg TS:       kg × TS-Gehalt (wie jede Entnahme). Ohne eigenen TS gilt der TS des Ursprungsschnitts (lib/lager.ts).
//   Chargen:     mehrere Ursprungsschnitte teilen die kg TS und die Ballen gleichmässig. ANNAHME, ZU PRÜFEN: genauer wäre
//                eine Angabe je Charge; das Futter einer Box ist aber meist nicht auf den Kilo genau zu trennen.
//   Ballen im Plan: höchstens 3 Ballen übereinander (ANNAHME, ZU PRÜFEN), ein Element je Stapel und Charge, am ersten freien Platz.
// Rein auf dem Store, ohne Oberfläche (testbar).

import type { Store } from '../db/store'
import type { EntnahmeArt, StockEntnahme, UmlagerBallen } from '../types'
import { MAX_LAGEN, VORGABE_MASSE, elementNeu, freiePosition, lagerPlanSpeichern, rund2, type LagerPlan } from './lagerPlan'
import type { SchichtenRechnung } from './lagerSchichten'

export const ENTNAHME_ART_LABEL: Record<EntnahmeArt, string> = { verfuettert: 'verfüttert', umgelagert: 'umgelagert / gepresst' }

/** Ist die Entnahme eine Umlagerung (und damit keine Verfütterung)? Fehlende Art = verfüttert. */
export const istUmlagerung = (e: Pick<StockEntnahme, 'art'>): boolean => e.art === 'umgelagert'

/** höchstens so viele Ballen übereinander beim Anlegen im Plan; ANNAHME, ZU PRÜFEN (Praxis: 2–4, je nach Ballen und Lager) */
export const STAPEL_VORGABE = 3

const pos = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/** kg Frischsubstanz aller gepressten Ballen; null, wenn Anzahl oder kg je Ballen fehlen */
export function ballenKg(b: UmlagerBallen | null | undefined): number | null {
  return b && pos(b.anzahl) && pos(b.kg_je_ballen) ? b.anzahl * b.kg_je_ballen : null
}

/** Verteilt `anzahl` Stück gleichmässig auf n Chargen (grösster Rest zuerst, Summe stimmt immer) */
export function gleichVerteilen(anzahl: number, n: number): number[] {
  if (n <= 0) return []
  const basis = Math.floor(anzahl / n)
  const rest = anzahl - basis * n
  return Array.from({ length: n }, (_, i) => basis + (i < rest ? 1 : 0))
}

/** kg TS je Charge (gleichmässig); null bleibt null */
export function chargenKgTs(chargen: string[] | undefined, kgTs: number | null): { schnitt: string; kg_ts: number | null }[] {
  const c = chargen ?? []
  return c.map((schnitt) => ({ schnitt, kg_ts: kgTs != null && c.length ? kgTs / c.length : null }))
}

/** Vorschlag für die Ursprungscharge nach Entnahmeseite: oben die oberste, unten die unterste, Stirn die vorderste (zuletzt gefüllte) noch vorhandene Schicht */
export function chargeVorschlag(r: Pick<SchichtenRechnung, 'zeilen' | 'entnahme'>): string | null {
  const offen = r.zeilen.filter((z) => z.status !== 'abgetragen' && z.bekannt)
  if (!offen.length) return null
  return r.entnahme === 'unten' ? offen[0].schnitt : offen[offen.length - 1].schnitt
}

/** Masse eines gepressten Ballens im Plan (b × t, m) */
export function ballenMasse(b: UmlagerBallen): { b: number; t: number } {
  if (b.art === 'rund') {
    const d = pos(b.durchmesser_m) ? b.durchmesser_m : VORGABE_MASSE.rundballen.b
    return { b: d, t: d }
  }
  return { b: pos(b.laenge_m) ? b.laenge_m : VORGABE_MASSE.quaderballen.b, t: pos(b.breite_m) ? b.breite_m : VORGABE_MASSE.quaderballen.t }
}

export interface BallenAnlage {
  plan: LagerPlan
  /** Ballen, die als Elemente eingezeichnet wurden */
  angelegt: number
  /** Ballen ohne Platz (Plan voll oder Ballen grösser als die Fläche) */
  ohnePlatz: number
}

/**
 * Legt die gepressten Ballen im Plan an: je Charge Stapel zu höchstens `stapel` Ballen (Lagen), jeder an der ersten freien
 * Stelle; `schnitt` = Ursprungscharge, `aus_entnahme` = ID der Entnahme. Was keinen Platz findet, wird gezählt, nicht erzwungen.
 */
export function ballenAnlegen(plan: LagerPlan, ballen: UmlagerBallen, verteilung: { schnitt: string | null; anzahl: number }[], entnahmeId: string, stapel = STAPEL_VORGABE): BallenAnlage {
  const typ = ballen.art === 'rund' ? 'rundballen' : 'quaderballen'
  const m = ballenMasse(ballen)
  const hoch = Math.min(Math.max(1, Math.round(stapel)), MAX_LAGEN)
  let p = plan
  let angelegt = 0
  let ohne = 0
  for (const v of verteilung) {
    let rest = v.anzahl
    while (rest > 0) {
      const lagen = Math.min(rest, hoch)
      const platz = freiePosition(p, rund2(m.b), rund2(m.t))
      if (!platz) {
        ohne += rest
        break
      }
      const r = elementNeu(p, typ, { b: m.b, t: m.t, lagen, schnitt: v.schnitt, x: platz.x, y: platz.y })
      if (!r.id) {
        ohne += rest
        break
      }
      p = { ...r.plan, elemente: r.plan.elemente.map((e) => (e.id === r.id ? { ...e, aus_entnahme: entnahmeId } : e)) }
      angelegt += lagen
      rest -= lagen
    }
  }
  return { plan: p, angelegt, ohnePlatz: ohne }
}

/** Alle Ballen, die zu einer Entnahme gehören, aus dem Plan nehmen (beim Löschen der Umlagerung) */
export function ballenEntfernen(plan: LagerPlan, entnahmeId: string): { plan: LagerPlan; entfernt: number } {
  const weg = plan.elemente.filter((e) => e.aus_entnahme === entnahmeId)
  return { plan: { ...plan, elemente: plan.elemente.filter((e) => e.aus_entnahme !== entnahmeId) }, entfernt: weg.reduce((a, e) => a + e.lagen, 0) }
}

export interface UmlagernEingabe {
  id?: string
  datum: string
  quelle_ort: string
  /** Behälter im Plan des Quellorts; null = keiner */
  quelle_element: string | null
  chargen: string[]
  ziel_ort: string | null
  kg: number | null
  bezug: 'fs' | 'ts'
  ts_pct: number | null
  ballen: UmlagerBallen | null
  notiz?: string | null
}

export interface UmlagernErgebnis {
  id: string
  /** Ballen als Elemente im Plan des Zielorts angelegt */
  ballen_angelegt: number
  /** Ballen ohne Platz im Plan des Zielorts oder ohne Plan-Speicherung */
  ballen_ohne_platz: number
  /** Meldung, wenn der Plan nicht gespeichert werden konnte */
  meldung: string | null
}

/** Umlagerung speichern; legt bei einem Zielort mit Grundriss die Ballen im Plan an (nur beim Neuanlegen, nicht beim Ändern). */
export function umlagernSpeichern(s: Store, e: UmlagernEingabe): UmlagernErgebnis {
  const id = e.id ?? crypto.randomUUID()
  const neu = !s.get('stock_entnahmen', id)
  const ballen = e.ballen && pos(e.ballen.anzahl) ? { ...e.ballen, anzahl: Math.round(e.ballen.anzahl) } : null
  // Anzahl × kg je Ballen bestimmt die Menge, wenn beides da ist
  const aus = ballenKg(ballen)
  const kg = aus != null ? aus : e.kg
  const bezug = aus != null ? 'fs' : e.bezug
  s.put('stock_entnahmen', {
    id,
    bis: e.datum,
    tage: 1,
    futtermittel_id: null,
    kg,
    bezug,
    ts_pct: e.ts_pct,
    kuehe: null,
    lagerort_id: e.quelle_ort,
    art: 'umgelagert',
    quelle_element: e.quelle_element,
    chargen: [...new Set(e.chargen)],
    ziel_lagerort_id: e.ziel_ort,
    ballen,
    notes: e.notiz?.trim() || null,
  })
  let angelegt = 0
  let ohne = 0
  let meldung: string | null = null
  const ziel = e.ziel_ort ? s.get('lagerorte', e.ziel_ort) : null
  if (neu && ballen && ziel?.plan) {
    const verteilung = gleichVerteilen(ballen.anzahl, new Set(e.chargen).size).map((anzahl, i) => ({ schnitt: [...new Set(e.chargen)][i], anzahl }))
    const v = verteilung.length ? verteilung : [{ schnitt: null, anzahl: ballen.anzahl }]
    const r = ballenAnlegen(ziel.plan, ballen, v, id)
    ohne = r.ohnePlatz
    if (r.angelegt > 0) {
      const sp = lagerPlanSpeichern(s, ziel.id, r.plan)
      if (sp.ok) angelegt = r.angelegt
      else {
        ohne += r.angelegt
        meldung = sp.meldung
      }
    }
  }
  return { id, ballen_angelegt: angelegt, ballen_ohne_platz: ohne, meldung }
}

/** Umlagerung löschen (weich), samt den Ballen, die sie im Plan des Zielorts angelegt hat; gibt die Zahl der entfernten Ballen zurück */
export function umlagerungLoeschen(s: Store, id: string): number {
  const e = s.get('stock_entnahmen', id)
  let entfernt = 0
  s.batch(() => {
    for (const o of s.rows('lagerorte')) {
      if (!o.plan?.elemente.some((x) => x.aus_entnahme === id)) continue
      const r = ballenEntfernen(o.plan, id)
      entfernt += r.entfernt
      s.put('lagerorte', { id: o.id, plan: r.plan })
    }
    if (e) s.softDelete('stock_entnahmen', id)
  })
  return entfernt
}

/** Ganz abgetragene Schicht aus dem Behälter nehmen. `allg_kg_ts` = Anteil der Schicht, den der Pool der Entnahmen ohne Zuordnung gezählt hat. */
export function leereSchichtEntfernen(plan: LagerPlan, elementId: string, schnitt: string, allgKgTs: number): LagerPlan {
  return {
    ...plan,
    elemente: plan.elemente.map((e) => {
      if (e.id !== elementId) return e
      const schichten = (e.schichten ?? (e.schnitte ?? (e.schnitt ? [e.schnitt] : [])).map((q) => ({ schnitt: q }))).filter((q) => q.schnitt !== schnitt)
      const alt = e.abgetragen_kg_ts ?? 0
      const neu = Math.round((alt + Math.max(0, allgKgTs)) * 10) / 10
      const n = { ...e, schichten, schnitte: schichten.map((q) => q.schnitt), schnitt: schichten[0]?.schnitt ?? null }
      if (!schichten.length) {
        delete (n as { schichten?: unknown }).schichten
        delete (n as { schnitte?: unknown }).schnitte
      }
      if (neu > 0) n.abgetragen_kg_ts = neu
      return n
    }),
  }
}

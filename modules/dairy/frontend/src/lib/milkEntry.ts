/** Milchmenge je Zeile der Milchwägung eingeben: immer nur eine Zeile offen, gespeichert wird erst mit ✓.
 * Reine Übergänge, damit die Regeln (Nachfrage, Fehltipp, Auffrischen) ohne Browser prüfbar sind. */
import { roundKg } from './milkingSettings'

export interface MilkEntry {
  slotId: string
  /** ask = Zeile hat schon Milch, erst «ändern?» bestätigen; edit = − / + / ✓ */
  phase: 'ask' | 'edit'
  /** Wert in der Datenbank beim Öffnen (bzw. zuletzt aufgefrischt) */
  stored: number | null
  draft: number | null
  /** Entwurf weicht vom gespeicherten Wert ab */
  dirty: boolean
}
export type MilkEntryState = MilkEntry | null

/** Wert aus der Datenbank (numeric kommt teils als Text) */
export function kgOf(v: number | string | null | undefined): number | null {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** 0–99 kg, gerundet wie die Einstellungen */
export function clampKg(v: number | null): number | null {
  return v == null ? null : Math.max(0, Math.min(99, roundKg(v)))
}

/** Getippten Text lesen (Komma erlaubt). Leer = null, ungültig = undefined. */
export function parseKg(text: string): number | null | undefined {
  const t = text.trim().replace(',', '.')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? clampKg(n) : undefined
}

/** Anzeige: eine Stelle, zwei nur wenn nötig */
export function fmtKg(kg: number | null): string {
  return kg == null ? '' : kg.toFixed(kg * 10 === Math.round(kg * 10) ? 1 : 2)
}

/** Tipp auf eine Zeile. Ist die offene Zeile verändert, bleibt alles, wie es ist (Fehltipp). */
export function tapRow(state: MilkEntryState, slotId: string, stored: number | null): MilkEntryState {
  if (state && state.slotId === slotId) return state
  if (state?.dirty) return state
  return { slotId, phase: stored != null && stored > 0 ? 'ask' : 'edit', stored, draft: stored, dirty: false }
}

/** «Ändern» nach der Nachfrage */
export function startEdit(state: MilkEntryState): MilkEntryState {
  return state && state.phase === 'ask' ? { ...state, phase: 'edit' } : state
}

/** Neuer Entwurf (nur in der Phase edit) */
export function setDraft(state: MilkEntryState, kg: number | null): MilkEntryState {
  if (!state || state.phase !== 'edit') return state
  const draft = clampKg(kg)
  if (draft === state.draft) return state
  return { ...state, draft, dirty: !sameKg(draft, state.stored) }
}

/** leer und 0 gelten gleich (beides ungewogen) */
const sameKg = (a: number | null, b: number | null) => (a ?? 0) === (b ?? 0)

/** − / +: um `delta` ab dem Entwurf (leer zählt als 0) */
export function bumpDraft(state: MilkEntryState, delta: number): MilkEntryState {
  if (!state || state.phase !== 'edit') return state
  return setDraft(state, (state.draft ?? 0) + delta)
}

/** Was beim Schliessen (✓ oder Verlassen) zu speichern ist; undefined = nichts */
export function pendingSave(state: MilkEntryState): { slotId: string; kg: number | null } | undefined {
  return state?.dirty ? { slotId: state.slotId, kg: state.draft } : undefined
}

/** ✓: Zeile schliessen, Veränderung speichern */
export function confirmEntry(state: MilkEntryState): { state: MilkEntryState; save?: { slotId: string; kg: number | null } } {
  return { state: null, save: pendingSave(state) }
}

/** ✕: Veränderung verwerfen */
export function cancelEntry(_state: MilkEntryState): MilkEntryState {
  return null
}

/** Datenbank frisch geladen: Zeile weg = Eingabe zu. Ein veränderter Entwurf bleibt stehen,
 * sonst wird der neue Wert übernommen. */
export function syncEntry(state: MilkEntryState, rows: { id: string; kg: number | null }[]): MilkEntryState {
  if (!state) return state
  const row = rows.find((r) => r.id === state.slotId)
  if (!row) return null
  if (row.kg === state.stored) return state
  if (state.dirty) {
    // gleicher Wert kam von anderswo: nichts mehr zu speichern
    return sameKg(row.kg, state.draft) ? { ...state, stored: row.kg, dirty: false } : { ...state, stored: row.kg }
  }
  return { ...state, stored: row.kg, draft: row.kg }
}

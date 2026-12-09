/** Entwurf einer Bank der Milchwägung (core/useDraft, docs/entwuerfe.md). Bänke, Plätze und mit ✓ bestätigte Mengen
 * stehen sofort in der Datenbank; flüchtig ist nur, was gerade offen ist: die Menge der offenen Zeile vor ✓, eine
 * Notiz im Entstehen und eine umgestellte Reihenfolge vor «Fertig». Nur das wird je Bank gesichert. Reine Logik. */
import { kgOf, setDraft, startEdit, tapRow, type MilkEntryState } from './milkEntry'

export const MILK_DRAFT_VERSION = 1

export interface MilkDraft {
  /** offene Zeile mit veränderter, noch nicht bestätigter Menge */
  entry: { slotId: string; kg: number | null } | null
  /** Notiz im Entstehen (vom gespeicherten Text verschieden) */
  note: { slotId: string; text: string } | null
  /** umgestellte Reihenfolge (Platz-IDs), noch nicht mit «Fertig» gespeichert */
  order: string[] | null
}

export interface MilkDraftSlot {
  id: string
  position: number
  milk_kg?: number | string | null
  notes?: string | null
}

/** Was von der offenen Bearbeitung zu sichern ist */
export function milkDraftOf(
  slots: MilkDraftSlot[],
  state: { entry: MilkEntryState; noteFor: string | null; noteText: string; editing: boolean; order: { id: string }[] },
): MilkDraft {
  const byPos = [...slots].sort((a, b) => a.position - b.position).map((s) => s.id)
  const noteSlot = state.noteFor ? slots.find((s) => s.id === state.noteFor) : undefined
  const ids = state.order.map((s) => s.id)
  return {
    entry: state.entry?.dirty ? { slotId: state.entry.slotId, kg: state.entry.draft } : null,
    note: noteSlot && state.noteText !== (noteSlot.notes ?? '') ? { slotId: noteSlot.id, text: state.noteText } : null,
    order: state.editing && ids.join(',') !== byPos.join(',') ? ids : null,
  }
}

export const milkDraftEmpty = (d: MilkDraft): boolean => !d.entry && !d.note && !d.order

/**
 * Entwurf auf die aktuellen Plätze anwenden. Was inzwischen gespeichert ist (gleiche Menge, gleiche Notiz) oder dessen
 * Platz es nicht mehr gibt, fällt weg; null = nichts mehr übrig. Umstellen und Mengeneingabe schliessen sich aus
 * (wie auf der Seite): mit einer Reihenfolge wird keine Menge geöffnet.
 */
export function restoreMilkDraft(
  d: MilkDraft,
  slots: MilkDraftSlot[],
): { entry: MilkEntryState; note: { slotId: string; text: string } | null; order: string[] | null } | null {
  const byId = new Map(slots.map((s) => [s.id, s]))
  let order: string[] | null = null
  if (d.order) {
    const kept = d.order.filter((id) => byId.has(id))
    // dazugekommene Plätze hinten anhängen
    const added = [...slots].sort((a, b) => a.position - b.position).filter((s) => !kept.includes(s.id)).map((s) => s.id)
    const next = [...kept, ...added]
    const now = [...slots].sort((a, b) => a.position - b.position).map((s) => s.id)
    if (next.join(',') !== now.join(',')) order = next
  }
  let entry: MilkEntryState = null
  const es = d.entry && !order ? byId.get(d.entry.slotId) : undefined
  if (d.entry && es) {
    const opened = setDraft(startEdit(tapRow(null, es.id, kgOf(es.milk_kg))), d.entry.kg)
    entry = opened?.dirty ? opened : null
  }
  const ns = d.note ? byId.get(d.note.slotId) : undefined
  const note = d.note && ns && d.note.text !== (ns.notes ?? '') ? d.note : null
  return entry || note || order ? { entry, note, order } : null
}

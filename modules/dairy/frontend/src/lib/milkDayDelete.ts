// Milchwägung: ganzen Tag löschen («Wägung löschen»). Weich gelöscht (deleted_at) über den normalen Schreibweg, damit es
// synchronisiert wird, im Verlauf steht und mit «Rückgängig» als EIN Schritt zurückkommt.

import type { PGlite } from '@electric-sql/pglite'
import { undoAction } from '@fmis/core/undo'
import { softDeleteRows } from '../db/write'
import { inTransaction } from '../db/transaction'

export interface DaySlotLike {
  id: string
  milk_kg?: number | string | null
}
export interface DayBankLike {
  bank: { id: string }
  slots: DaySlotLike[]
}

export interface DaySummary {
  banks: number
  places: number
  /** Plätze mit eingetragener Milchmenge (> 0) */
  weights: number
  /** Summe der Milchmengen in kg (auf 0.1 gerundet) */
  kg: number
}

export function daySummary(banks: DayBankLike[]): DaySummary {
  const slots = banks.flatMap((b) => b.slots)
  const weighed = slots.filter((s) => s.milk_kg != null && Number(s.milk_kg) > 0)
  return {
    banks: banks.length,
    places: slots.length,
    weights: weighed.length,
    kg: Math.round(weighed.reduce((t, s) => t + Number(s.milk_kg), 0) * 10) / 10,
  }
}

const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`

/** Satz für die Rückfrage: was genau gelöscht wird. */
export function daySummaryText(s: DaySummary): string {
  const base = `${n(s.banks, 'Bank', 'Bänke')}, ${n(s.places, 'Platz', 'Plätze')}, ${n(s.weights, 'eingetragene Milchmenge', 'eingetragene Milchmengen')}`
  return s.weights > 0 ? `${base} (zusammen ${s.kg.toLocaleString('de-CH')} kg)` : base
}

/** Bänke und Plätze des Tages weich löschen, samt den ins Tierjournal kopierten Notizen. */
export async function deleteMilkDay(pg: PGlite, label: string, banks: DayBankLike[]): Promise<void> {
  const slotIds = banks.flatMap((b) => b.slots.map((s) => s.id))
  const bankIds = banks.map((b) => b.bank.id)
  await undoAction(label, () =>
    inTransaction(pg, async (tx) => {
      await softDeleteRows(tx, 'milking_slots', slotIds)
      if (slotIds.length > 0) {
        const { rows } = await tx.query<{ id: string }>('select id from animal_journal where ref_id = any($1) and deleted_at is null', [slotIds])
        await softDeleteRows(tx, 'animal_journal', rows.map((r) => r.id))
      }
      await softDeleteRows(tx, 'milking_banks', bankIds)
    }),
  )
}

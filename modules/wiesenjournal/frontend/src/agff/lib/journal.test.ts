import { describe, expect, it } from 'vitest'
import { verlaufSortieren, type JournalRow } from './journal'
import type { Parcel } from '../types'

const p = { id: 'a', name: 'Rain' } as Parcel
const z = (id: string, date: string, summary: string): JournalRow => ({ id, kind: 'nutzung', date, parcel: p, summary, detail: null, incomplete: false })
const rows = [z('1', '2026-05-01', 'Weide'), z('2', '2026-06-10', 'Silage'), z('3', '2026-04-20', 'Weide'), z('4', '2026-06-01', 'Gülle')]

describe('Verlauf im Steckbrief sortieren (Skizze B6)', () => {
  it('nach Datum: neueste zuerst, umgekehrt älteste zuerst', () => {
    expect(verlaufSortieren(rows, { nach: 'datum', ab: true }).map((r) => r.id)).toEqual(['2', '4', '1', '3'])
    expect(verlaufSortieren(rows, { nach: 'datum', ab: false }).map((r) => r.id)).toEqual(['3', '1', '4', '2'])
  })
  it('nach Was: A–Z bzw. Z–A, gleiche Tätigkeit neueste zuerst; Eingabe bleibt unverändert', () => {
    expect(verlaufSortieren(rows, { nach: 'was', ab: false }).map((r) => r.id)).toEqual(['4', '2', '1', '3'])
    expect(verlaufSortieren(rows, { nach: 'was', ab: true }).map((r) => r.id)).toEqual(['1', '3', '2', '4'])
    expect(rows.map((r) => r.id)).toEqual(['1', '2', '3', '4'])
  })
})

describe('Verlauf zusammenfassen (Befund R21)', () => {
  const q = { id: 'b', name: 'Moos' } as Parcel
  const w = (id: string, date: string, parcel = p, summary = 'Weide', detail: string | null = 'Kühe'): JournalRow => ({ id, kind: 'nutzung', date, parcel, summary, detail, incomplete: false })
  it('aufeinanderfolgende Tage gleicher Nutzung werden eine Zeile, Lücken und andere Parzellen trennen', async () => {
    const { zusammenfassen } = await import('./journal')
    const rows = [
      w('1', '2026-06-16'),
      w('x', '2026-06-16', q),
      w('2', '2026-06-15'),
      { ...w('g', '2026-06-15'), kind: 'duengung' as const, summary: 'Gü 20 m³', detail: null },
      w('3', '2026-06-14'),
      w('3b', '2026-06-14'), // zweite Herde am selben Tag
      w('4', '2026-06-10'),
      w('5', '2026-06-09', p, 'Weide', 'Rinder'),
      w('6', '2026-06-08', p, 'Weide', 'Rinder'),
    ]
    const z = zusammenfassen(rows)
    expect(z.map((r) => [r.id, r.date, r.bis, r.tage])).toEqual([
      ['1', '2026-06-14', '2026-06-16', 3],
      ['x', '2026-06-16', undefined, undefined],
      ['g', '2026-06-15', undefined, undefined],
      ['4', '2026-06-10', undefined, undefined],
      ['5', '2026-06-08', '2026-06-09', 2],
    ])
  })
})

// Kalender, Ansicht «Termine» (components/StallAgenda.tsx): alles Fällige der gewählten Tiere der nächsten 14 Tage,
// nach Dringlichkeit und Art zusammengefasst (eine Zeile je Art). Rein (testbar); die Daten kommen aus
// lib/breedingList.ts, lib/stallCalendar.ts und lib/today.ts und sind schon nach dem Stall gefiltert.

import { bigDigits } from '@fmis/core/earTag'
import { allMated, type BreedingList } from './breedingList'
import { addDays } from './format'
import type { Lamb } from './lambs'
import type { Reminder } from './reminders'
import type { HintKind, StallHint } from './stallCalendar'
import type { TodayAnimal } from './today'

export const AGENDA_DAYS = 14

export type AgendaKind = 'pendenz' | 'geburt' | 'besamen' | 'brunst' | 'untersuchen' | HintKind | 'absetzfrist'
export type AgendaSectionKey = 'ueberfaellig' | 'heute' | 'woche' | 'spaeter'

export interface AgendaItem {
  key: string
  animal: TodayAnimal | null
  /** Jungtier-Hinweise */
  lamb: Lamb | null
  due: string
  /** Pendenz: ihr Titel */
  title?: string
  /** Brunst: letzter Tag des Fensters · Geburt über einen Zeitraum: spätester Tag */
  until?: string
}

export interface AgendaGroup {
  kind: AgendaKind
  items: AgendaItem[]
}

export interface AgendaSection {
  key: AgendaSectionKey
  groups: AgendaGroup[]
}

const SECTION_ORDER: AgendaSectionKey[] = ['ueberfaellig', 'heute', 'woche', 'spaeter']
const KIND_ORDER: AgendaKind[] = ['pendenz', 'geburt', 'brunst', 'besamen', 'untersuchen', 'trockenstellen', 'eimer', 'milchzusatz', 'absetzen', 'abtraenken', 'absetzfrist']

export interface AgendaInput {
  breeding: BreedingList
  /** Hinweise mit 14 Tagen Vorlauf (buildStallHints mit lookaheadDays = AGENDA_DAYS) */
  hints: StallHint[]
  reminders: Reminder[]
  withdrawals: (TodayAnimal & { until: string })[]
}

/** Abschnitt eines Termins; null = mehr als 14 Tage voraus */
export function agendaSection(due: string, today: string): AgendaSectionKey | null {
  if (due < today) return 'ueberfaellig'
  if (due === today) return 'heute'
  if (due <= addDays(today, 7)) return 'woche'
  return due <= addDays(today, AGENDA_DAYS) ? 'spaeter' : null
}

export function buildAgenda(input: AgendaInput, today: string): AgendaSection[] {
  const sections = new Map<AgendaSectionKey, Map<AgendaKind, AgendaItem[]>>()
  const add = (kind: AgendaKind, item: AgendaItem) => {
    const key = agendaSection(item.due, today)
    if (!key) return
    const kinds = sections.get(key) ?? new Map<AgendaKind, AgendaItem[]>()
    kinds.set(kind, [...(kinds.get(kind) ?? []), item])
    sections.set(key, kinds)
  }
  // laufender Zeitraum: heute, nicht überfällig
  const running = (from: string, to: string) => (from < today && to >= today ? today : from)

  const { breeding } = input
  for (const e of [...breeding.due, ...breeding.soon]) add('besamen', { key: e.animal.id, animal: e.animal, lamb: null, due: e.target })
  const birthPassed = new Set<string>()
  for (const e of allMated(breeding)) {
    const item = { key: e.animal.id, animal: e.animal, lamb: null }
    if (e.expected && e.expectedTo) {
      add('geburt', { ...item, due: e.expectedTo < today ? e.expectedTo : running(e.expected, e.expectedTo), until: e.expectedTo !== e.expected ? e.expectedTo : undefined })
      if (e.expected < today) birthPassed.add(e.animal.id)
    }
    if (e.expectedTo && e.expectedTo < today) continue
    const heatNow = e.heat && e.heat.from <= today
    if (e.heat) add('brunst', { ...item, due: running(e.heat.from, e.heat.to), until: e.heat.to })
    // Brunst beobachten geht vor Untersuchen (wie in der Ansicht «Trächtigkeit»)
    if (e.checkDue && !heatNow) add('untersuchen', { ...item, due: e.checkDue })
  }
  for (const h of input.hints)
    for (const i of h.items) {
      // Termin der Geburt schon vorbei: Trockenstellen hilft nicht mehr
      if (h.kind === 'trockenstellen' && i.animal && birthPassed.has(i.animal.id)) continue
      add(h.kind, { key: i.key, animal: i.animal, lamb: i.lamb, due: i.due })
    }
  for (const r of input.reminders) add('pendenz', { key: r.id, animal: { id: r.animal_id, ear_tag: r.ear_tag, lauf_nr: r.lauf_nr, name: r.name }, lamb: null, due: r.due_date, title: r.title })
  for (const w of input.withdrawals) add('absetzfrist', { key: w.id, animal: w, lamb: null, due: w.until })

  return SECTION_ORDER.filter((k) => sections.has(k)).map((key) => ({
    key,
    groups: KIND_ORDER.filter((k) => sections.get(key)!.has(k)).map((kind) => ({ kind, items: sections.get(key)!.get(kind)!.sort((a, b) => a.due.localeCompare(b.due)) })),
  }))
}

/** Verschiedene Tiere, die heute fällig oder überfällig sind (Abzeichen der Ansichten); ohne `kinds` alle Arten. */
export function dueNowCount(sections: AgendaSection[], kinds?: AgendaKind[]): number {
  const ids = new Set<string>()
  for (const s of sections) {
    if (s.key !== 'ueberfaellig' && s.key !== 'heute') continue
    for (const g of s.groups) if (!kinds || kinds.includes(g.kind)) for (const i of g.items) ids.add(i.animal?.id ?? i.lamb?.animalId ?? i.key)
  }
  return ids.size
}

/** Kurze Nummer für die Vorschau: Laufnummer, sonst die vier grossen Ziffern der Ohrmarke */
const shortNr = (i: AgendaItem): string => {
  const lauf = i.animal?.lauf_nr ?? i.lamb?.lauf_nr
  return lauf?.trim() || bigDigits(i.animal?.ear_tag ?? i.lamb?.earTag) || 'ohne Ohrmarke'
}

/** «12, 34, 0130 +5» */
export function previewNumbers(numbers: string[], max = 4): string {
  const names = [...new Set(numbers)]
  return `${names.slice(0, max).join(', ')}${names.length > max ? ` +${names.length - max}` : ''}`
}
export const previewText = (items: AgendaItem[], max = 4): string => previewNumbers(items.map(shortNr), max)

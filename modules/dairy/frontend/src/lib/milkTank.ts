// Milch-Cockpit (pages/MilkTank.tsx): Tankinhalt, Tagessummen und Differenz bei der Leerung aus den Milchmeldungen
// (schema/0044_milk_tank_events.sql). Rein (testbar); das Laden steht zuunterst.

import type { PGlite } from '@electric-sql/pglite'
import { addDays, isoDate, num } from './format'

export type TankKind = 'gemolken' | 'bezug' | 'leerung'
export type TankPurpose = 'verkauf' | 'haushalt' | 'aufzucht'

export const PURPOSES: { key: TankPurpose; label: string }[] = [
  { key: 'verkauf', label: 'Verkauf' },
  { key: 'haushalt', label: 'Haushalt' },
  { key: 'aufzucht', label: 'Aufzucht' },
]
export const purposeLabel = (p: string | null) => PURPOSES.find((x) => x.key === p)?.label ?? '–'
export const KIND_LABEL: Record<TankKind, string> = { gemolken: 'Gemolken', bezug: 'Aus dem Tank bezogen', leerung: 'Tank geleert' }

/** Grenzen wie im Schema; ohne Anmeldung gilt beim Bezug PUBLIC_WITHDRAWAL_MAX (backend/app/milk_report.py). */
export const MILK_MAX = 3000
export const WITHDRAWAL_MAX = 200
export const PUBLIC_WITHDRAWAL_MAX = 10
export const DELIVERED_MAX = 20000
export const NOTES_MAX = 500
export const NAME_MIN = 2
export const NAME_MAX = 60

export interface TankEvent {
  id: string
  /** JJJJ-MM-TT */
  event_date: string
  /** ISO-Zeitpunkt, bestimmt die Reihenfolge */
  occurred_at: string
  kind: TankKind
  total_kg: number | null
  tank_kg: number | null
  withdrawn_kg: number | null
  purpose: TankPurpose | null
  delivered_kg: number | null
  reporter_name: string | null
  reporter_email: string | null
  source: 'app' | 'public'
  notes: string | null
  created_at: string
  deleted_at: string | null
}

const round2 = (v: number) => Math.round(v * 100) / 100 || 0

/** Gelöschte weg, älteste zuerst; bei gleichem Zeitpunkt nach Erfassung. */
export function sortedEvents(events: TankEvent[]): TankEvent[] {
  return events
    .filter((e) => !e.deleted_at)
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at) || Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id))
}

export interface Emptying {
  /** Inhalt laut Meldungen unmittelbar vor der Leerung; null = seit der Leerung davor nichts gemeldet */
  computed: number | null
  delivered: number | null
  /** abgegeben − berechnet; null, wenn eines von beiden fehlt */
  diff: number | null
}

export interface TankState {
  /** Anzeige, nie unter 0 */
  kg: number
  /** Es wurde mehr bezogen als eingefüllt: Angaben prüfen */
  negative: boolean
  lastEmptying: TankEvent | null
  /** Meldungen seit der letzten Leerung */
  reportsSince: number
  /** je Leerung (id) */
  emptyings: Map<string, Emptying>
}

export function tankState(events: TankEvent[]): TankState {
  let sum = 0
  let since = 0
  let last: TankEvent | null = null
  const emptyings = new Map<string, Emptying>()
  for (const e of sortedEvents(events)) {
    if (e.kind === 'leerung') {
      const computed = since > 0 ? round2(sum) : null
      emptyings.set(e.id, { computed, delivered: e.delivered_kg, diff: computed != null && e.delivered_kg != null ? round2(e.delivered_kg - computed) : null })
      sum = 0
      since = 0
      last = e
      continue
    }
    sum += e.kind === 'gemolken' ? (e.tank_kg ?? 0) : -(e.withdrawn_kg ?? 0)
    since++
  }
  const raw = round2(sum)
  return { kg: Math.max(0, raw), negative: raw < 0, lastEmptying: last, reportsSince: since, emptyings }
}

export interface TankDay {
  date: string
  /** null = an diesem Tag keine Meldung dieser Art */
  total: number | null
  tank: number | null
  withdrawn: number | null
  /** neueste zuerst */
  rows: TankEvent[]
}

/** Die letzten `days` Tage (heute eingeschlossen), neueste zuerst; Tage ohne Meldung fehlen. */
export function tankDays(events: TankEvent[], today: string, days = 7): TankDay[] {
  const from = addDays(today, 1 - days)
  const out = new Map<string, TankDay>()
  for (const e of sortedEvents(events).reverse()) {
    if (e.event_date < from) continue
    let d = out.get(e.event_date)
    if (!d) out.set(e.event_date, (d = { date: e.event_date, total: null, tank: null, withdrawn: null, rows: [] }))
    d.rows.push(e)
    if (e.kind === 'gemolken') {
      d.total = round2((d.total ?? 0) + (e.total_kg ?? 0))
      d.tank = round2((d.tank ?? 0) + (e.tank_kg ?? 0))
    } else if (e.kind === 'bezug') d.withdrawn = round2((d.withdrawn ?? 0) + (e.withdrawn_kg ?? 0))
  }
  return [...out.values()].sort((a, b) => b.date.localeCompare(a.date))
}

/** «187 kg», «4,5 kg» */
export function kgText(v: number): string {
  return `${String(round2(v)).replace('.', ',').replace('-', '−')} kg`
}

/** «berechnet 187 kg, abgegeben 183 kg, −4 kg» */
export function emptyingText(e: Emptying | undefined): string {
  if (!e) return ''
  const parts: string[] = []
  if (e.computed != null) parts.push(`berechnet ${kgText(e.computed)}`)
  if (e.delivered != null) parts.push(`abgegeben ${kgText(e.delivered)}`)
  if (e.diff != null) parts.push(e.diff > 0 ? `+${kgText(e.diff)}` : e.diff < 0 ? kgText(e.diff) : 'stimmt überein')
  return parts.join(', ')
}

// ── Eingaben ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Eingaben einer Meldung als Text, wie sie in den Feldern stehen. */
export interface TankInput {
  kind: TankKind
  total: string
  tank: string
  withdrawn: string
  purpose: TankPurpose | null
  delivered: string
  name: string
  notes: string
}

export const emptyInput = (kind: TankKind, name = ''): TankInput => ({ kind, total: '', tank: '', withdrawn: '', purpose: null, delivered: '', name, notes: '' })

export type TankValues = Pick<TankEvent, 'kind' | 'total_kg' | 'tank_kg' | 'withdrawn_kg' | 'purpose' | 'delivered_kg' | 'reporter_name' | 'notes'>

/** Zahl mit Komma oder Punkt, auf 10 g gerundet; null = leer oder keine Zahl. */
export function parseKg(text: string): number | null {
  const t = text.trim().replace(',', '.')
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return null
  return round2(Number(t))
}

/** Prüft die Eingaben; `maxWithdrawal` ist ohne Anmeldung kleiner. Beim Fehler der Text für die Anzeige. */
export function checkInput(i: TankInput, maxWithdrawal: number = WITHDRAWAL_MAX): { values: TankValues } | { error: string } {
  const values: TankValues = { kind: i.kind, total_kg: null, tank_kg: null, withdrawn_kg: null, purpose: null, delivered_kg: null, reporter_name: null, notes: null }
  if (i.kind === 'gemolken') {
    const total = parseKg(i.total)
    const tank = parseKg(i.tank)
    if (total == null || total <= 0) return { error: 'Milch gesamt in kg angeben.' }
    if (total > MILK_MAX) return { error: `Milch gesamt: höchstens ${MILK_MAX} kg.` }
    if (tank == null || tank < 0) return { error: 'Milch in Tank in kg angeben.' }
    if (tank > total) return { error: 'Milch in Tank ist mehr als Milch gesamt.' }
    values.total_kg = total
    values.tank_kg = tank
  } else if (i.kind === 'bezug') {
    const kg = parseKg(i.withdrawn)
    if (kg == null || kg <= 0) return { error: 'Bezogene Menge in kg angeben.' }
    if (kg > maxWithdrawal) return { error: `Bezug: höchstens ${maxWithdrawal} kg.` }
    if (!i.purpose) return { error: 'Zweck wählen: Verkauf, Haushalt oder Aufzucht.' }
    values.withdrawn_kg = kg
    values.purpose = i.purpose
  } else if (i.delivered.trim()) {
    const kg = parseKg(i.delivered)
    if (kg == null || kg < 0) return { error: 'Abgegebene Menge: Zahl in kg angeben oder leer lassen.' }
    if (kg > DELIVERED_MAX) return { error: `Abgegebene Menge: höchstens ${DELIVERED_MAX} kg.` }
    values.delivered_kg = kg
  }
  const name = i.name.trim().replace(/\s+/g, ' ')
  if (name.length < NAME_MIN || name.length > NAME_MAX) return { error: 'Name angeben.' }
  values.reporter_name = name
  const notes = i.notes.trim()
  if (notes.length > NOTES_MAX) return { error: `Notiz: höchstens ${NOTES_MAX} Zeichen.` }
  values.notes = notes || null
  return { values }
}

const inputText = (v: number | null) => (v == null ? '' : String(v))
/** Gespeicherte Meldung zurück in die Felder (Stift). */
export const inputOf = (e: TankEvent): TankInput => ({
  kind: e.kind,
  total: inputText(e.total_kg),
  tank: inputText(e.tank_kg),
  withdrawn: inputText(e.withdrawn_kg),
  purpose: e.purpose,
  delivered: inputText(e.delivered_kg),
  name: e.reporter_name ?? '',
  notes: e.notes ?? '',
})

/** Vorschlag für den Namen aus der Anmelde-Adresse: «test.eins@example.com» → «Test Eins». */
export function nameFromEmail(email: string | null): string {
  return (email ?? '')
    .split('@')[0]
    .split(/[._+-]+/)
    .filter(Boolean)
    .map((w) => w[0].toLocaleUpperCase('de-CH') + w.slice(1))
    .join(' ')
    .slice(0, NAME_MAX)
}

// ── Laden ────────────────────────────────────────────────────────────────────────────────────────────────────────

const isoTime = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v))

/** Meldungen der letzten `days` Tage und alles ab der letzten Leerung davor. So stimmen der Tankinhalt, auch wenn die
 * letzte Leerung länger her ist, und die Differenz jeder angezeigten Leerung. */
export async function loadTankEvents(pg: PGlite, today: string, days = 7): Promise<TankEvent[]> {
  const { rows } = await pg.query<Record<string, unknown>>(
    `select * from milk_tank_events
      where deleted_at is null and occurred_at >= coalesce(
        (select max(l.occurred_at) from milk_tank_events l where l.deleted_at is null and l.kind = 'leerung' and l.event_date < $1::date),
        '-infinity'::timestamptz)`,
    [addDays(today, 1 - days)],
  )
  return rows.map((r) => ({
    ...(r as unknown as TankEvent),
    event_date: isoDate(r.event_date)!,
    occurred_at: isoTime(r.occurred_at),
    created_at: isoTime(r.created_at),
    total_kg: num(r.total_kg),
    tank_kg: num(r.tank_kg),
    withdrawn_kg: num(r.withdrawn_kg),
    delivered_kg: num(r.delivered_kg),
  }))
}

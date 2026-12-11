// «Strukturierte Daten einfügen» für das Tagesjournal Auslauf: je Tag und Tierkategorie das Laufhof-Zeichen der
// Tagesmeldung (daily_farm_log.laufhof_<kategorie>): X Weide, L Laufhof, 0 kein Auslauf.
// Nur ergänzen (Betriebsregel «Importe löschen nie»): leere Felder werden gesetzt, gleiche bleiben, andere Werte
// werden NICHT überschrieben (Warnung). Fehlt die Zeile des Tages, wird sie angelegt. Die Notiz wird an
// bestehende Notizen angehängt. Auslauf nur rückwirkend: Daten nach heute sind ein Fehler.
// Tage und Kategorien, die die Tiergruppen bestimmen (lib/auslaufWirksam.ts, ab Stichtag), werden übersprungen
// (Warnung): ein Eintrag hätte keine Wirkung, wäre eine zweite, womöglich abweichende Erfassung desselben Tages und
// würde unbemerkt wirksam, sobald die Gruppen den Tag nicht mehr abdecken (Gruppe aufgelöst, Aufenthalt geändert).

import type { PGlite } from '@electric-sql/pglite'
import { localTodayIso } from '@fmis/core/dates'
import { readDate, readText, unknownFields, type CheckedRow, type PasteField, type PasteImporter } from '@fmis/core/pasteImport'
import { writeBatch } from '../db/write'
import { loadHerdData } from '@fmis/tiere/lib/herds'
import { ANIMAL_CATEGORIES, ANIMAL_CATEGORY_LABEL, isoDate, laufhofZeichen } from './format'
import { massgeblicheGruppen, type GruppenAuslauf } from './auslaufWirksam'

export type AuslaufKategorie = (typeof ANIMAL_CATEGORIES)[number]
export type AuslaufZeichen = 'X' | 'L' | '0'

/** Von den Tiergruppen bestimmt: Tag → Kategorie → Wert (lib/auslaufWirksam.ts) */
export type GruppenTage = Map<string, Map<string, GruppenAuslauf>>

const ZEICHEN_TEXT: Record<AuslaufZeichen, string> = { X: 'Weide', L: 'Laufhof', '0': 'kein Auslauf' }

export const AUSLAUF_FIELDS: PasteField[] = [
  { name: 'datum', required: true, type: 'Datum JJJJ-MM-TT', description: 'Tag (nicht in der Zukunft); je Tag nur eine Zeile' },
  ...ANIMAL_CATEGORIES.map(
    (c): PasteField => ({
      name: c,
      type: 'X, L oder 0',
      description: `${ANIMAL_CATEGORY_LABEL[c]}: X = Weide, L = Laufhof, 0 = kein Auslauf (auch «weide», «laufhof», «kein»); leer oder fehlend = nicht anfassen`,
    }),
  ),
  { name: 'notiz', type: 'Text', description: 'wird an die Notiz des Tages angehängt (ersetzt nichts)' },
]

/** Bestehende Tagesmeldung, soweit für den Import nötig. */
export interface ExistingDayLog {
  id: string
  entry_date: string
  notes: string | null
  /** laufhof_<kategorie> wie gespeichert (ältere Geräte: true/false) */
  [laufhof: `laufhof_${string}`]: unknown
}

export interface AuslaufValue {
  date: string
  /** Angaben aus dem Import (nur gesetzte Kategorien) */
  wanted: Partial<Record<AuslaufKategorie, AuslaufZeichen>>
  note: string | null
}

/** Was tatsächlich geschrieben wird: nur leere Felder, Notiz angehängt; null = nichts zu tun. */
export interface AuslaufPatch {
  /** bestehende Zeile oder null = neu anlegen */
  id: string | null
  set: Partial<Record<AuslaufKategorie, AuslaufZeichen>>
  /** neuer Wert für notes, undefined = unverändert */
  notes?: string
}

/** «X»/«x»/«weide» → X, «L»/«laufhof» → L, «0»/0/«kein» → 0; leer → null; sonst Fehler. */
export function readAuslauf(v: unknown): { value: AuslaufZeichen | null; error?: string } {
  if (v == null) return { value: null }
  const s = String(v).trim().toLowerCase().replace(/\s+/g, ' ')
  if (s === '') return { value: null }
  if (s === 'x' || s === 'weide') return { value: 'X' }
  if (s === 'l' || s === 'laufhof') return { value: 'L' }
  if (s === '0' || s === 'kein' || s === 'kein auslauf' || s === 'keiner') return { value: '0' }
  return { value: null, error: `«${String(v)}» ist kein Auslauf-Zeichen (X, L, 0)` }
}

const tagMonat = (iso: string) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`
const fmtDay = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`

/** Gegen den Stand der Datenbank planen: nur Leeres setzen, Abweichungen melden. */
export function planAuslauf(
  v: AuslaufValue,
  existing: ExistingDayLog | null,
  gruppen?: GruppenTage,
): { patch: AuslaufPatch | null; same: AuslaufKategorie[]; conflicts: string[]; noteKnown: boolean; byGroups: string[] } {
  const set: AuslaufPatch['set'] = {}
  const same: AuslaufKategorie[] = []
  const conflicts: string[] = []
  const byGroups: string[] = []
  for (const c of ANIMAL_CATEGORIES) {
    const want = v.wanted[c]
    if (!want) continue
    const g = gruppen?.get(v.date)?.get(c)
    if (g) {
      byGroups.push(`${c} am ${tagMonat(v.date)}: wird von den Tiergruppen bestimmt (${g.wert}), Eintrag übersprungen`)
      continue
    }
    const have = existing ? laufhofZeichen(existing[`laufhof_${c}`]) : null
    if (have == null) set[c] = want
    else if (have === want) same.push(c)
    else conflicts.push(`${c} am ${tagMonat(v.date)}: bleibt ${have}, Import wollte ${want}`)
  }
  const old = existing?.notes?.trim() || null
  const noteKnown = !!(v.note && old && old.includes(v.note))
  const notes = v.note && !noteKnown ? (old ? `${old} · ${v.note}` : v.note) : undefined
  const changes = Object.keys(set).length > 0 || notes !== undefined
  return { patch: changes ? { id: existing?.id ?? null, set, notes } : null, same, conflicts, noteKnown, byGroups }
}

export function checkAuslauf(rows: Record<string, unknown>[], existing: ExistingDayLog[], today = localTodayIso(), gruppen?: GruppenTage): CheckedRow[] {
  const byDate = new Map(existing.map((e) => [e.entry_date, e]))
  const dates = rows.map((r) => readDate(r.datum).value)
  return rows.map((row, index) => {
    const problems: string[] = []
    const warnings: string[] = []
    const info: string[] = []
    const extra = unknownFields(row, AUSLAUF_FIELDS)
    if (extra.length) warnings.push(`unbekannte Felder ignoriert: ${extra.join(', ')}`)

    const date = readDate(row.datum)
    if (date.error) problems.push(date.error)
    else if (!date.value) problems.push('datum fehlt')
    else if (date.value > today) problems.push('Datum liegt in der Zukunft (Auslauf nur rückwirkend)')
    if (date.value) {
      const others = dates.flatMap((d, i) => (d === date.value && i !== index ? [i + 1] : []))
      if (others.length) problems.push(`Datum kommt im Block mehrfach vor (auch Zeile ${others.join(', ')})`)
    }

    const wanted: AuslaufValue['wanted'] = {}
    for (const c of ANIMAL_CATEGORIES) {
      const r = readAuslauf(row[c])
      if (r.error) problems.push(`${c}: ${r.error}`)
      else if (r.value) wanted[c] = r.value
    }
    const note = readText(row.notiz)
    if (!Object.keys(wanted).length && !note && !problems.length) problems.push('keine Angaben (kuehe, rinder, kaelber, galtkuehe, schafe, legehennen oder notiz)')

    const value: AuslaufValue = { date: date.value ?? '', wanted, note }
    let status: CheckedRow['status'] = problems.length ? 'fehler' : 'neu'
    if (status === 'neu') {
      const ex = byDate.get(value.date) ?? null
      const plan = planAuslauf(value, ex, gruppen)
      warnings.push(...plan.byGroups, ...plan.conflicts)
      if (plan.same.length) info.push(`schon so eingetragen: ${plan.same.map((c) => `${c} ${value.wanted[c]}`).join(', ')}`)
      if (plan.noteKnown) info.push('notiz steht schon in der Tagesmeldung')
      if (!plan.patch) {
        status = 'doppelt'
        problems.push(
          plan.byGroups.length && !plan.conflicts.length && !plan.same.length
            ? 'nichts zu ergänzen (von den Tiergruppen bestimmt)'
            : plan.conflicts.length || plan.byGroups.length
              ? 'nichts zu ergänzen (abweichende Werte werden nicht überschrieben)'
              : 'schon so eingetragen',
        )
      } else {
        if (!ex) info.push('neue Tagesmeldung für diesen Tag')
        const set = Object.entries(plan.patch.set).map(([c, z]) => `${c} ${z}`)
        if (set.length && ex) info.push(`wird ergänzt: ${set.join(', ')}`)
        if (plan.patch.notes !== undefined && ex?.notes?.trim()) info.push('notiz wird angehängt')
      }
    }

    return {
      index,
      status,
      title: `${date.value ? fmtDay(date.value) : String(row.datum ?? '?')} · Auslauf`,
      detail: [
        ...ANIMAL_CATEGORIES.filter((c) => wanted[c]).map((c) => `${ANIMAL_CATEGORY_LABEL[c]} ${wanted[c]} (${ZEICHEN_TEXT[wanted[c]!]})`),
        note ? `Notiz: ${note}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      problems,
      warnings,
      info,
      value,
    }
  })
}

/** Tage, die die Tiergruppen bestimmen; ohne Zugriff auf die Tiere: keine. */
async function loadGruppen(today = localTodayIso()): Promise<GruppenTage> {
  try {
    return massgeblicheGruppen(await loadHerdData(), today, today)
  } catch {
    return new Map()
  }
}

async function loadExisting(db: PGlite): Promise<ExistingDayLog[]> {
  const cols = ANIMAL_CATEGORIES.map((c) => `laufhof_${c}`).join(', ')
  const { rows } = await db.query<Record<string, unknown>>(`select id, entry_date, notes, ${cols} from daily_farm_log where deleted_at is null`)
  return rows.map((r) => ({ ...r, id: String(r.id), entry_date: isoDate(r.entry_date), notes: (r.notes as string | null) ?? null }) as ExistingDayLog)
}

export const auslaufPasteImporter: PasteImporter = {
  area: 'auslauf',
  label: 'Tagesjournal Auslauf (Laufhof/Weide je Tierkategorie)',
  description:
    'Je Zeile ein Tag mit dem Auslauf je Tierkategorie: X = Weide, L = Laufhof, 0 = kein Auslauf. ' +
    'Nur ergänzen: leere Felder der Tagesmeldung werden gesetzt, abweichende Werte bleiben (Hinweis), die Notiz wird angehängt. ' +
    'Fehlt die Tagesmeldung, wird sie angelegt. Keine Daten in der Zukunft, je Tag nur eine Zeile. ' +
    'Tage, deren Auslauf die Tiergruppen bestimmen (ab 1.11.2026, Gruppe mit Aufenthalt), werden je Kategorie übersprungen.',
  permission: 'wiesenjournal:tagesmeldung:write',
  fields: AUSLAUF_FIELDS,
  example: [
    { datum: '2026-11-12', kuehe: 'X', rinder: 'X', kaelber: 'L', schafe: 'X' },
    { datum: '2026-11-13', kuehe: 'L', rinder: 'L', kaelber: 'L', schafe: '0', notiz: 'Regen, Schafe im Stall' },
  ],
  check: async (db, rows) => checkAuslauf(rows, await loadExisting(db), localTodayIso(), await loadGruppen()),
  apply: async (db, rows) => {
    // gegen den aktuellen Stand planen: inzwischen Eingetragenes nie überschreiben
    const byDate = new Map((await loadExisting(db)).map((e) => [e.entry_date, e]))
    const gruppen = await loadGruppen()
    let n = 0
    await writeBatch(async (w) => {
      for (const r of rows) {
        const v = r.value as AuslaufValue
        if (!v.date) continue
        const { patch } = planAuslauf(v, byDate.get(v.date) ?? null, gruppen)
        if (!patch) continue
        const fields = Object.fromEntries(Object.entries(patch.set).map(([c, z]) => [`laufhof_${c}`, z]))
        const notes = patch.notes !== undefined ? { notes: patch.notes } : {}
        if (patch.id) await w.upsert('daily_farm_log', { id: patch.id, ...fields, ...notes } as never)
        else {
          const id = crypto.randomUUID()
          await w.upsert('daily_farm_log', {
            id,
            entry_date: v.date,
            ...Object.fromEntries(ANIMAL_CATEGORIES.map((c) => [`laufhof_${c}`, null])),
            ...fields,
            wetter_code: null,
            niederschlag_mm: null,
            mond_phase: null,
            notes: patch.notes ?? null,
            animal_counts: null,
            wetter_quelle: 'manuell',
            deleted_at: null,
          } as never)
          byDate.set(v.date, { id, entry_date: v.date, notes: patch.notes ?? null, ...fields } as ExistingDayLog)
        }
        n++
      }
    })
    return n
  },
}

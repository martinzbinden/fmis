// Details zu einem «Rückgängig»-Schritt (core/undo.ts): WAS wurde bei WEM
// geändert — je betroffener Zeile Bereich, Art (neu/geändert/gelöscht), ein
// Text aus Nutzersicht («bei wem») und bei Änderungen «Feld: alt → neu».
//
// Der Kern kennt die Fachdaten nicht. Ein Modul kann deshalb über
// registerUndoDescriber() für seine Tabellen sagen, wie eine Zeile heisst
// (z.B. Tier mit Laufnummer, Ohrmarke und Name; beim Lamm die Mutter), wie
// Felder auf Deutsch heissen und wie Werte (auch Fremdschlüssel) lesbar
// werden. Ohne Anmeldung gilt ein allgemeiner Rückfall aus den Spalten der
// Zeile (name, ear_tag, title, date …).

import { animalText, shortEarTag } from './earTag'
import { TABLE_LABELS, type UndoChange, type UndoKind, type UndoPart } from './undo'

type Row = Record<string, unknown>

/** Eine betroffene Zeile eines Schritts — jede Zeile einmal. */
export interface UndoRowDetail {
  table: string
  id: string
  kind: UndoKind
  /** Stand vor der ersten Änderung im Schritt (null = war neu) */
  before: Row | null
  /** Stand nach der letzten Änderung; undefined = unbekannt (älterer Aufrufer) */
  after?: Row | null
}

/** Was ein Modul über seine Zeilen sagen kann (alles optional). */
export interface UndoRowDescriber {
  /** «bei wem»: Text aus Nutzersicht, optional mit Link; null = allgemeiner Rückfall */
  who?: (table: string, row: Row, id: string) => { text: string; link?: string | null } | null
  /** Feldname auf Deutsch; undefined = allgemeines Wörterbuch */
  fieldLabel?: (table: string, key: string) => string | undefined
  /** Wert lesbar machen, auch Fremdschlüssel (z.B. dam_id → Tier). undefined =
   * allgemeine Formatierung; Fremdschlüssel ohne Text werden weggelassen. */
  formatValue?: (table: string, key: string, value: unknown) => string | undefined
  /** Bereich, wenn anders als TABLE_LABELS (z.B. «Schaf» statt «Tier») */
  area?: (table: string) => string | undefined
}

/** Lädt, was das Modul zum Beschriften braucht (z.B. Tierliste), für die Zeilen eines Schritts. */
export type UndoDescriberLoader = (rows: UndoRowDetail[]) => Promise<UndoRowDescriber> | UndoRowDescriber

const describers = new Map<string, UndoDescriberLoader>()

/** Ein Modul (je Instanz, z.B. "dairy_schafe") meldet, wie seine Zeilen heissen. */
export function registerUndoDescriber(source: string, loader: UndoDescriberLoader): () => void {
  describers.set(source, loader)
  return () => {
    if (describers.get(source) === loader) describers.delete(source)
  }
}

/** Fasst die Änderungen eines Schritts je Zeile zusammen (Reihenfolge des ersten
 * Auftretens): Stand davor von der ersten, Stand danach von der letzten Änderung.
 * Art: neu, wenn die erste Änderung neu war; gelöscht schlägt alles (wie describeStep). */
export function rowsOfChanges(changes: UndoChange[]): UndoRowDetail[] {
  const byKey = new Map<string, UndoRowDetail>()
  for (const c of changes) {
    const key = `${c.table}|${c.id}`
    const prev = byKey.get(key)
    if (!prev) {
      byKey.set(key, { table: c.table, id: c.id, kind: c.kind, before: c.before, after: c.after })
      continue
    }
    if (c.kind === 'delete') prev.kind = 'delete'
    prev.after = c.after
  }
  return [...byKey.values()]
}

/** Spalten, die nie roh angezeigt werden. */
const TECHNICAL = new Set(['id', 'updated_at', 'synced_at', 'first_synced_at', 'created_at', 'created_by', 'recorded_at', 'import_key', 'added_by', 'added_at'])

function isForeignKey(key: string): boolean {
  return key.endsWith('_id')
}

/** Wörterbuch häufiger Spalten aller Module. */
export const FIELD_LABELS: Record<string, string> = {
  ear_tag: 'Ohrmarke', name: 'Name', title: 'Titel', label: 'Bezeichnung', lauf_nr: 'Laufnummer', birth_date: 'Geburtsdatum',
  sex: 'Geschlecht', weight_kg: 'Gewicht (kg)', notes: 'Notiz', note: 'Notiz', text: 'Text', date: 'Datum', status: 'Status',
  deleted_at: 'gelöscht', done_at: 'erledigt', due_date: 'fällig am', start_date: 'Beginn', end_date: 'Ende', starts_on: 'Beginn',
  ends_on: 'Ende', entry_date: 'Datum', exit_date: 'Abgang', breed_code: 'Rasse', count: 'Anzahl', amount: 'Menge', unit: 'Einheit',
  quantity: 'Menge', price: 'Preis', kind: 'Art', category: 'Kategorie', color: 'Farbe', description: 'Beschreibung', reason: 'Grund',
  source: 'Quelle', area_m2: 'Fläche (m²)', area_ha: 'Fläche (ha)', comment: 'Bemerkung', caption: 'Bildtext', archived_at: 'archiviert',
  sort_order: 'Reihenfolge', shared: 'für alle', position: 'Platz', milk_kg: 'Milch (kg)',
  wean_on_entry: 'Absetzen vorschlagen', milk_rules: 'Wägeregeln', calc_settings: 'Rechenwerte',
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function dayText(d: Date, utc: boolean): string {
  return utc ? `${d.getUTCDate()}.${d.getUTCMonth() + 1}.${d.getUTCFullYear()}` : `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`
}

function dateTimeText(d: Date): string {
  // Datum ohne Uhrzeit (pglite liefert `date`-Spalten als Mitternacht UTC)
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0) return dayText(d, true)
  return `${dayText(d, false)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

const MAX_TEXT = 60

function shorten(s: string): string {
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s
}

const EAR_TAG_KEYS = new Set(['ear_tag', 'sire_ear_tag', 'animal_key', 'sire_key', 'dam_key'])

/** Wert lesbar: Datum T.M.JJJJ, leer «–», ja/nein, lange Texte gekürzt. */
export function formatUndoValue(key: string, v: unknown): string {
  if (v == null || v === '') return '–'
  if (typeof v === 'boolean') return v ? 'ja' : 'nein'
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '–' : dateTimeText(v)
  if (typeof v === 'number') return v.toLocaleString('de-CH', { maximumFractionDigits: 3 })
  if (typeof v === 'string') {
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
    if (day) return `${Number(day[3])}.${Number(day[2])}.${day[1]}`
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v)) {
      const d = new Date(v)
      if (!Number.isNaN(d.getTime())) return dateTimeText(d)
    }
    if (EAR_TAG_KEYS.has(key)) return shortEarTag(v)
    if (key === 'sex') return v === 'w' || v === 'f' ? '♀ weiblich' : v === 'm' ? '♂ männlich' : v
    return shorten(v)
  }
  try {
    return shorten(JSON.stringify(v))
  } catch {
    return shorten(String(v))
  }
}

/** Vergleichswert: Date und ISO-Text, 4.50 und 4.5, leer und null gelten als gleich. */
function norm(v: unknown): string | null {
  if (v == null || v === '') return null
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null
    const iso = v.toISOString()
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso
  }
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v)) {
      const t = Date.parse(v)
      if (!Number.isNaN(t)) return norm(new Date(t))
    }
    if (/^-?\d+(\.\d+)?$/.test(v)) return String(Number(v))
    if (/^[[{]/.test(v)) {
      try {
        return JSON.stringify(JSON.parse(v))
      } catch {
        return v
      }
    }
    return v
  }
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  try {
    return JSON.stringify(v)
  } catch {
    return String(v)
  }
}

export function sameValue(a: unknown, b: unknown): boolean {
  return norm(a) === norm(b)
}

export interface UndoFieldChange {
  key: string
  label: string
  from: string
  to: string
}

export interface UndoFieldValue {
  key: string
  label: string
  value: string
}

function labelOf(table: string, key: string, d?: UndoRowDescriber): string {
  return d?.fieldLabel?.(table, key) ?? FIELD_LABELS[key] ?? key
}

/** Wert lesbar oder null = nicht anzeigen (Fremdschlüssel ohne Text vom Modul). */
function valueOf(table: string, key: string, v: unknown, d?: UndoRowDescriber): string | null {
  const own = d?.formatValue?.(table, key, v)
  if (own !== undefined) return own
  if (isForeignKey(key)) return null
  return formatUndoValue(key, v)
}

/** Felder, die sich wirklich unterscheiden — ohne technische Spalten, Fremdschlüssel nur mit Text vom Modul. */
export function changedFields(table: string, before: Row, after: Row, d?: UndoRowDescriber): UndoFieldChange[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  const out: UndoFieldChange[] = []
  for (const key of keys) {
    if (TECHNICAL.has(key)) continue
    // Teilzeilen: was im neuen Stand fehlt, blieb unverändert
    if (!(key in after)) continue
    if (sameValue(before[key], after[key])) continue
    const from = valueOf(table, key, before[key], d)
    const to = valueOf(table, key, after[key], d)
    if (from == null || to == null) continue
    out.push({ key, label: labelOf(table, key, d), from, to })
  }
  return out
}

/** Die ausgefüllten Angaben einer Zeile (für neu/gelöscht), ohne technische Spalten. */
export function mainFields(table: string, row: Row, d?: UndoRowDescriber): UndoFieldValue[] {
  const out: UndoFieldValue[] = []
  for (const [key, v] of Object.entries(row)) {
    if (TECHNICAL.has(key) || key === 'deleted_at') continue
    if (v == null || v === '') continue
    const value = valueOf(table, key, v, d)
    if (value == null) continue
    out.push({ key, label: labelOf(table, key, d), value })
  }
  return out
}

const NAME_KEYS = ['name', 'title', 'label', 'caption', 'description']
const DATE_KEYS = ['date', 'entry_date', 'event_date', 'start_date', 'starts_on', 'due_date']

/** Allgemeiner Rückfall für «bei wem»: Laufnummer, Ohrmarke, Name/Titel, Datum. */
export function genericWho(row: Row): string {
  const str = (v: unknown) => (v == null || v === '' ? null : String(v))
  const name = NAME_KEYS.map((k) => str(row[k])).find(Boolean) ?? null
  const tag = str(row.ear_tag)
  const base = animalText({ lauf_nr: str(row.lauf_nr), ear_tag: tag, name: name ? shorten(name) : null })
  // Geburtsdatum o.ä. nur, wenn sonst nichts Sprechendes da ist
  const dateKey = DATE_KEYS.find((k) => str(row[k])) ?? (base ? undefined : Object.keys(row).find((k) => k.endsWith('_date') && str(row[k])))
  const date = dateKey ? formatUndoValue(dateKey, row[dateKey]) : null
  if (base && date) return `${base} · ${date}`
  return base || date || ''
}

const KIND_WORD: Record<UndoKind, string> = { insert: 'neu', update: 'geändert', delete: 'gelöscht' }
const MAX_FIELDS = 8

export interface UndoRowView {
  key: string
  area: string
  kind: UndoKind
  /** «neu», «geändert», «gelöscht» oder «wiederhergestellt» */
  kindWord: string
  /** «bei wem»; leer, wenn sich nichts Sprechendes findet */
  who: string
  link: string | null
  /** bei «geändert»: Feld alt → neu */
  changes: UndoFieldChange[]
  /** bei «neu»/«gelöscht»: die wichtigsten Angaben */
  fields: UndoFieldValue[]
  /** weggelassene Angaben (zu viele für die Anzeige) */
  moreFields: number
  /** false: der neue Stand ist unbekannt (älterer Aufrufer) — dann nur Art und «bei wem» */
  known: boolean
}

/** Anzeige einer Zeile: rein, ohne Datenbank (das Modul hat ggf. schon geladen). */
export function rowView(row: UndoRowDetail, d?: UndoRowDescriber, keyPrefix = ''): UndoRowView {
  const { table, id, kind, before } = row
  const after = row.after
  const current: Row = (kind === 'delete' ? (before ?? after) : (after ?? before)) ?? {}
  let who = ''
  let link: string | null = null
  try {
    const own = d?.who?.(table, current, id)
    if (own) {
      who = own.text
      link = own.link ?? null
    }
  } catch {
    // Beschriftung darf die Liste nie verhindern
  }
  if (!who) who = genericWho(current)
  const known = after !== undefined
  let changes: UndoFieldChange[] = []
  let fields: UndoFieldValue[] = []
  let kindWord = KIND_WORD[kind]
  if (kind === 'update' && before && after) {
    if (before.deleted_at && !after.deleted_at) kindWord = 'wiederhergestellt'
    changes = changedFields(table, before, after, d)
  } else if (kind === 'insert' && after) {
    fields = mainFields(table, after, d)
  } else if (kind === 'delete') {
    const src = before ?? after
    if (src) fields = mainFields(table, src, d)
  }
  const shown = kind === 'update' ? changes.length : fields.length
  return {
    key: `${keyPrefix}${table}|${id}`,
    area: d?.area?.(table) ?? TABLE_LABELS[table] ?? table,
    kind,
    kindWord,
    who,
    link,
    changes: changes.slice(0, MAX_FIELDS * 2),
    fields: fields.slice(0, MAX_FIELDS),
    moreFields: Math.max(0, shown - (kind === 'update' ? MAX_FIELDS * 2 : MAX_FIELDS)),
    known: known || kind !== 'update',
  }
}

/** Alle betroffenen Zeilen eines Schritts mit Beschriftung der Module. */
export async function stepDetails(step: { parts: Pick<UndoPart, 'source' | 'changes'>[] }): Promise<UndoRowView[]> {
  const out: UndoRowView[] = []
  for (const part of step.parts) {
    const rows = rowsOfChanges(part.changes)
    const loader = describers.get(part.source)
    let d: UndoRowDescriber | undefined
    if (loader) {
      try {
        d = await loader(rows)
      } catch {
        d = undefined
      }
    }
    out.push(...rows.map((r) => rowView(r, d, `${part.source}|`)))
  }
  return out
}

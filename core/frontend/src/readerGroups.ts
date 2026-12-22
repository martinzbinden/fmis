// Gespeicherte Lesungen («Gruppen») vom Lesegerät holen, für «Neuste lesen» und «Gruppe lesen» der Erfassungsformulare
// (tagReader.ts, TagReaderGroupsDialog.tsx; Server: core/backend/fmis_core/reader_scan.py und reader_groups.py).
// API-Aufrufe und reine Hilfen; Auswahl und Beschriftung benutzt auch die Milchwägung (modules/dairy/…/lib/readerGroups.ts).

import { API_URL, getToken } from './auth'
import { animalKey } from './earTag'
import type { ReaderFeedback, TagRead } from './tagReader'

/** Gruppe («Lesung») im Speicher des Geräts. */
export interface DeviceGroup {
  group_id: string
  name: string | null
  /** Anzahl Lesungen laut Gerät (null = unbekannt) */
  count: number | null
}

/** Lesung vom Server, gleiche Felder wie ein Live-Ereignis des Scans. */
export interface FetchedTag {
  tag: string
  ear_tag: string
}

export interface FetchedGroup {
  group_id: string
  name: string | null
  tags: FetchedTag[]
}

/** So viele Gruppen nimmt der Server auf einmal (GROUPS_MAX bzw. FETCH_GROUPS_MAX der Milchwägung). */
export const FETCH_GROUPS_MAX = 20

// ---- Aufrufe ----

export class ReaderApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

// Mehrere Gruppen ganz zu holen dauert länger als ein gewöhnlicher Aufruf.
const SHORT_TIMEOUT_MS = 45_000
const GROUPS_TIMEOUT_MS = 180_000

async function call<T>(path: string, moduleKey: string, timeoutMs: number, body?: unknown): Promise<T> {
  const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(timeoutMs) : undefined
  const res = await fetch(`${API_URL}/core/reader/${path}?module=${encodeURIComponent(moduleKey)}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${getToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  }).catch((err: unknown) => {
    if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) throw new Error(`Lesegerät: keine Antwort innert ${timeoutMs / 1000} s`)
    throw err
  })
  if (!res.ok) {
    const detail = ((await res.json().catch(() => null)) as { detail?: unknown } | null)?.detail
    throw new ReaderApiError(typeof detail === 'string' ? detail : `Lesegerät nicht verfügbar (${res.status})`, res.status)
  }
  return (await res.json()) as T
}

/** Die letzten Lesungen (höchstens 12) der letzten Gruppe mit Inhalt; das zuletzt gelesene Tier steht am Schluss. */
export const loadRecentReads = (moduleKey: string) => call<{ group: DeviceGroup | null; tags: FetchedTag[] }>('recent', moduleKey, SHORT_TIMEOUT_MS)

/** Gruppen auf dem Gerät in Gerätereihenfolge (die letzte ist die neueste). */
export const loadReaderGroups = (moduleKey: string) => call<{ groups: DeviceGroup[] }>('groups', moduleKey, SHORT_TIMEOUT_MS).then((r) => r.groups)

/** Alle Lesungen der gewählten Gruppen, in Gerätereihenfolge. */
export const loadGroupReads = (moduleKey: string, groupIds: string[]) =>
  call<{ groups: FetchedGroup[]; missing: string[] }>('groups/tags', moduleKey, GROUPS_TIMEOUT_MS, { group_ids: groupIds })

/** Nach dem Ausschalten des Live-Lesers gibt der Server das Gerät erst frei, wenn er den Abbruch bemerkt: «belegt» (409)
 * darum `retries` Mal wiederholen. */
export async function retryBusy<T>(job: () => Promise<T>, retries: number, waitMs = 700): Promise<T> {
  for (let left = retries; ; left--) {
    try {
      return await job()
    } catch (e) {
      if (left <= 0 || !(e instanceof ReaderApiError) || e.status !== 409) throw e
      await new Promise((r) => setTimeout(r, waitMs))
    }
  }
}

// ---- Lesungen ans Formular geben ----

export const toTagRead = (t: FetchedTag): TagRead => ({ tag: t.tag, earTag: t.ear_tag, key: animalKey(t.ear_tag) })

export type ReadOutcome = { kind: 'taken' | 'duplicate' | 'rejected'; text: string }

export interface FeedResult {
  taken: number
  /** schon da (Grund sagt das Formular) */
  duplicates: string[]
  /** vom Formular abgewiesen, z.B. nicht in der Auswahl */
  rejected: string[]
}

/** Abgerufene Lesungen der Reihe nach abgeben. Dieselbe Marke zählt im selben Abruf nur einmal. */
export function feedReads(reads: readonly TagRead[], give: (read: TagRead) => ReadOutcome): FeedResult {
  const seen = new Set<string>()
  const out: FeedResult = { taken: 0, duplicates: [], rejected: [] }
  for (const read of reads) {
    const id = read.key ?? read.tag
    if (seen.has(id)) continue
    seen.add(id)
    const r = give(read)
    if (r.kind === 'taken') out.taken++
    else (r.kind === 'duplicate' ? out.duplicates : out.rejected).push(r.text)
  }
  return out
}

const animalsText = (n: number) => `${n} ${n === 1 ? 'Tier' : 'Tiere'}`

/** «5 Tiere geholt, 2 schon da, 1 nicht übernommen (CH…: nicht in der Auswahl)» */
export function feedSummary(r: FeedResult, missing = 0): ReaderFeedback {
  const parts = [`${animalsText(r.taken)} geholt`]
  if (r.duplicates.length) parts.push(`${r.duplicates.length} schon da`)
  if (r.rejected.length) parts.push(`${r.rejected.length} nicht übernommen (${r.rejected.slice(0, 3).join('; ')}${r.rejected.length > 3 ? ' …' : ''})`)
  if (missing) parts.push(`${missing} ${missing === 1 ? 'Gruppe liegt' : 'Gruppen liegen'} nicht mehr auf dem Gerät`)
  return { text: parts.join(', '), tone: r.rejected.length || missing ? 'warn' : 'ok' }
}

// ---- Auswahl im Dialog ----

/** Wählbar sind Gruppen mit mindestens einer Lesung (unbekannte Anzahl: wählbar, das Gerät weiss es). */
export function selectable(g: DeviceGroup): boolean {
  return g.count == null || g.count > 0
}

/** Anzeige: neueste zuoberst. */
export function newestFirst(groups: DeviceGroup[]): DeviceGroup[] {
  return [...groups].reverse()
}

/** Vorauswahl: die neueste wählbare Gruppe (eine leere neueste wird übersprungen). */
export function defaultSelection(groups: DeviceGroup[]): Set<string> {
  const newest = [...groups].reverse().find(selectable)
  return new Set(newest ? [newest.group_id] : [])
}

/** «Alle»: alle wählbaren (höchstens FETCH_GROUPS_MAX, die neuesten zuerst). */
export function selectAll(groups: DeviceGroup[]): Set<string> {
  return new Set(newestFirst(groups).filter(selectable).slice(0, FETCH_GROUPS_MAX).map((g) => g.group_id))
}

/** Lesungen der Auswahl (laut Gerät) — für «N Lesungen holen». */
export function selectedReadCount(groups: DeviceGroup[], selected: Set<string>): number {
  return groups.filter((g) => selected.has(g.group_id)).reduce((n, g) => n + (g.count ?? 0), 0)
}

/** Kennungen in Gerätereihenfolge (der Server ordnet ohnehin selbst, so bleibt die Anfrage lesbar). */
export function selectedIds(groups: DeviceGroup[], selected: Set<string>): string[] {
  return groups.filter((g) => selected.has(g.group_id)).map((g) => g.group_id)
}

export function groupName(g: { group_id: string; name: string | null }): string {
  return g.name?.trim() || `Gruppe ${g.group_id}`
}

export function readsLabel(n: number | null): string {
  if (n == null) return '? Lesungen'
  return `${n} ${n === 1 ? 'Lesung' : 'Lesungen'}`
}

// Milchwägung: «Lesungen auf dem Gerät auswählen» — Gruppen des APR600 abfragen, auswählen und in die Wägung holen
// (Server: modules/dairy/backend/app/reader.py, Planung reader_groups.py). API-Aufrufe und reine Hilfen für den Dialog.

import { API_URL, getToken } from '@fmis/core/auth'

/** Gruppe («Lesung») im Speicher des Geräts. */
export interface DeviceGroup {
  group_id: string
  name: string | null
  /** Anzahl Lesungen laut Gerät (null = unbekannt) */
  count: number | null
}

export interface FetchGroupResult {
  group_id: string
  name: string | null
  found: number
  added: number
  already_there: number
}

export interface FetchGroupsResult {
  groups: FetchGroupResult[]
  added: number
  already_there: number
  banks_opened: number
  /** gewählte Kennungen, die es am Gerät nicht mehr gibt */
  missing: string[]
}

/** So viele Gruppen nimmt der Server auf einmal (FETCH_GROUPS_MAX). */
export const FETCH_GROUPS_MAX = 20

// Mehrere Gruppen ganz zu holen dauert länger als ein gewöhnlicher Aufruf (Seite: 45 s).
const LIST_TIMEOUT_MS = 45_000
const FETCH_TIMEOUT_MS = 180_000

async function call<T>(path: string, timeoutMs: number, method = 'GET', body?: unknown): Promise<T> {
  const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(timeoutMs) : undefined
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  }).catch((err: unknown) => {
    if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) throw new Error(`keine Antwort innert ${timeoutMs / 1000} s`)
    throw err
  })
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { detail?: unknown } | null
    throw new Error(typeof data?.detail === 'string' ? data.detail : `Fehler (${res.status})`)
  }
  return (await res.json()) as T
}

/** Gruppen auf dem Gerät in Gerätereihenfolge (die letzte ist die neueste). */
export async function loadDeviceGroups(moduleKey: string): Promise<DeviceGroup[]> {
  const r = await call<{ groups: DeviceGroup[] }>(`/${moduleKey}/reader/session/groups`, LIST_TIMEOUT_MS)
  return r.groups
}

/** Gewählte Gruppen in die Wägung des Tages holen. */
export function fetchDeviceGroups(moduleKey: string, body: { session_date: string; capacity: number; group_ids: string[] }): Promise<FetchGroupsResult> {
  return call<FetchGroupsResult>(`/${moduleKey}/reader/session/fetch-groups`, FETCH_TIMEOUT_MS, 'POST', body)
}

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

/** «Name: 12 neu, 0 schon da» */
export function groupResultLine(r: FetchGroupResult): string {
  return `${groupName(r)}: ${r.added} neu, ${r.already_there} schon da`
}

/** Summenzeile nach dem Holen. */
export function resultSummary(r: FetchGroupsResult): string {
  const parts = [`Zusammen ${r.added} neu, ${r.already_there} schon da`]
  if (r.banks_opened > 0) parts.push(r.banks_opened === 1 ? '1 neue Bank' : `${r.banks_opened} neue Bänke`)
  let text = parts.join(', ') + '.'
  if (r.missing.length > 0) text += ` ${r.missing.length === 1 ? '1 Lesung gibt' : `${r.missing.length} Lesungen gibt`} es am Gerät nicht mehr.`
  return text
}

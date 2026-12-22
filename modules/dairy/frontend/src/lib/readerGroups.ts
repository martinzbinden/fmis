// Milchwägung: «Lesungen auf dem Gerät auswählen» — Gruppen des APR600 abfragen, auswählen und in die Wägung holen
// (Server: modules/dairy/backend/app/reader.py, Planung reader_groups.py). API-Aufrufe und reine Hilfen für den Dialog.

import { API_URL, getToken } from '@fmis/core/auth'
import { groupName, type DeviceGroup } from '@fmis/core/readerGroups'

// Auswahl und Beschriftung sind dieselben wie beim Dialog der Erfassungsformulare
export { defaultSelection, FETCH_GROUPS_MAX, groupName, newestFirst, readsLabel, selectable, selectAll, selectedIds, selectedReadCount, type DeviceGroup } from '@fmis/core/readerGroups'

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

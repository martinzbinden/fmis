// KI-Zugang im Profil (core/backend/fmis_core/ki/verwaltung.py, docs/ki-schnittstelle.md): persönliche Schlüssel für
// die KI-Schnittstelle /mcp, nur Admins, nur persönliche Anmeldung. Der Schlüssel selbst lebt nur im Zustand der
// offenen Ansicht: nie in localStorage, Logs oder Fehlermeldungen.

import { API_URL, getToken } from './auth'

export interface KiSchluessel {
  id: string
  name: string
  angelegt: string
  ablauf: string
  zuletzt: string | null
  widerrufen: string | null
  gilt: boolean
}

export interface KiZugriff {
  zeit: string
  schluessel: string
  werkzeug: string
  zeilen: number | null
  dauer_ms: number | null
  ok: boolean
  fehler: string | null
  abfrage: string | null
}

export interface KiUebersicht {
  aktiv: boolean
  grund: string | null
  max_tage: number
  vorgabe_tage: number
  schluessel: KiSchluessel[]
  zugriffe: KiZugriff[]
}

export interface NeuerKiSchluessel {
  id: string
  name: string
  ablauf: string
  schluessel: string
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}`, ...(init.headers ?? {}) },
  })
  if (!res.ok) {
    // nur die Meldung des Servers, nie die Anfrage (könnte einen Schlüssel enthalten)
    const d = (await res.json().catch(() => null)) as { detail?: unknown } | null
    throw new Error(typeof d?.detail === 'string' ? d.detail : `Fehler (${res.status})`)
  }
  return (await res.json()) as T
}

export const loadKiZugang = () => call<KiUebersicht>('/core/ki-zugang')

export const createKiSchluessel = (name: string, tage: number) =>
  call<NeuerKiSchluessel>('/core/ki-zugang', { method: 'POST', body: JSON.stringify({ name, tage }) })

export const revokeKiSchluessel = (id: string) => call<{ widerrufen: number }>(`/core/ki-zugang/${encodeURIComponent(id)}/widerrufen`, { method: 'POST' })

/** Adresse der Schnittstelle zu dieser Instanz (gleicher Host wie die App). */
export function mcpUrl(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/mcp`
}

/** Fertige Zeilen zum Kopieren: Claude Code (Befehl), Gemini CLI (Befehl und Eintrag in ~/.gemini/settings.json). */
export function setupLines(origin: string, key: string): { claude: string; geminiCommand: string; geminiSettings: string } {
  const url = mcpUrl(origin)
  return {
    claude: `claude mcp add --transport http fmis ${url} --header "Authorization: Bearer ${key}"`,
    geminiCommand: `gemini mcp add --transport http --header "Authorization: Bearer ${key}" fmis ${url}`,
    geminiSettings: JSON.stringify({ mcpServers: { fmis: { httpUrl: url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2),
  }
}

/** Datum/Zeit kurz, Schweizer Schreibweise (19.12.2026, 14:05). */
export function shortDateTime(iso: string | null | undefined): string {
  if (!iso) return '–'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '–'
  return d.toLocaleString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

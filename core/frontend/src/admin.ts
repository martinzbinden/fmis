import { API_URL, getToken } from './auth'

export interface AdminUser {
  id: string
  email: string
  status: 'pending' | 'active' | 'disabled'
  role_id: string | null
  role_name: string | null
  /** per Authelia-Gruppe verwaltet */
  sso_managed: boolean
  /** zuletzt gesehene Authelia-Gruppen */
  sso_groups: string | null
}

export interface AdminRole {
  id: string
  name: string
  permissions: string[]
}

// Muss mit core/backend/fmis_core/schema/0001_core.sql (Seed-Rollen) und den
// TABLE_AREA-Werten in modules/<name>/backend/app/tables.py übereinstimmen.
// Rein für die Rollen-Erstellungs-UI. Modul-präfixiert seit dem Merge zu
// einer App — deckt alle drei Module plus die Core-Berechtigungen ab.
export const ALL_PERMISSIONS = [
  'livestock:animals:read', 'livestock:animals:write',
  'livestock:groups:read', 'livestock:groups:write',
  'livestock:weighings:read', 'livestock:weighings:write',
  'livestock:medications:read', 'livestock:medications:write',
  'livestock:feed:read', 'livestock:feed:write',
  'livestock:expenses:read', 'livestock:expenses:write',
  'livestock:slaughter:read', 'livestock:slaughter:write',
  'livestock:economics:read',
  'livestock:history:read',
  'dairy:animals:read', 'dairy:animals:write',
  'dairy:milk:read', 'dairy:milk:write',
  'dairy:history:read',
  'dairy_schafe:animals:read', 'dairy_schafe:animals:write',
  'dairy_schafe:milk:read', 'dairy_schafe:milk:write',
  'dairy_schafe:history:read',
  'fields:fields:read', 'fields:fields:write',
  'fields:history:read',
  'wiesenjournal:parcels:read', 'wiesenjournal:parcels:write',
  'wiesenjournal:weide:read', 'wiesenjournal:weide:write',
  'wiesenjournal:nutzung:read', 'wiesenjournal:nutzung:write',
  'wiesenjournal:duengung:read', 'wiesenjournal:duengung:write',
  'wiesenjournal:tagesmeldung:read', 'wiesenjournal:tagesmeldung:write',
  // seit Betrieb/Tiere nur noch Unkraut-Meldungen
  'wiesenjournal:tracking:read', 'wiesenjournal:tracking:write',
  'wiesenjournal:history:read',
  'tiere:herden:read', 'tiere:herden:write',
  'tiere:history:read',
  'betrieb:dienste:read', 'betrieb:dienste:write',
  'betrieb:wuensche:read', 'betrieb:wuensche:write',
  'betrieb:tracking:read', 'betrieb:tracking:write',
  'betrieb:history:read',
  'bau:projekte:read', 'bau:projekte:write',
  'bau:history:read',
  'core:korrektur:write', // Einträge auch nach 10 Minuten noch ändern/stornieren
  'core:import:write', // Daten importieren
  'core:users:manage',
  'core:modules:manage',
] as const

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${getToken()}` }
}

/** Die Verwaltung verlangt eine frische Portal-Prüfung (403 mit Kopf X-Fmis-Portal, auth.py ensure_portal_fresh). */
export class PortalRequiredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PortalRequiredError'
  }
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: string } | null
    const text = body?.detail ?? `Fehler ${res.status}`
    if (res.status === 403 && res.headers.get('X-Fmis-Portal') === 'required') throw new PortalRequiredError(text)
    throw new Error(text)
  }
  return (await res.json()) as T
}

export async function listUsers(): Promise<AdminUser[]> {
  return handle(await fetch(`${API_URL}/admin/users`, { headers: authHeaders() }))
}

/** Person vorab erfassen (vor dem ersten Login). Ohne Rolle gilt beim ersten Portal-Login die Rolle der Authelia-Gruppe. */
export async function createUser(email: string, roleId: string | null): Promise<AdminUser> {
  return handle(
    await fetch(`${API_URL}/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ email, role_id: roleId }),
    }),
  )
}

export async function listRoles(): Promise<AdminRole[]> {
  return handle(await fetch(`${API_URL}/admin/roles`, { headers: authHeaders() }))
}

export async function assignRole(userId: string, roleId: string): Promise<void> {
  await handle(
    await fetch(`${API_URL}/admin/users/${userId}/role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ role_id: roleId }),
    }),
  )
}

export async function setUserEnabled(userId: string, enabled: boolean): Promise<void> {
  await handle(
    await fetch(`${API_URL}/admin/users/${userId}/${enabled ? 'enable' : 'disable'}`, {
      method: 'POST',
      headers: authHeaders(),
    }),
  )
}

export async function createRole(name: string, permissions: string[]): Promise<AdminRole> {
  return handle(
    await fetch(`${API_URL}/admin/roles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ name, permissions }),
    }),
  )
}

/** Rechte eines Nutzers für «Ansicht wechseln» (nur Admins). */
export async function fetchUserView(userId: string): Promise<{ email: string; role: string | null; permissions: string[] }> {
  return handle(await fetch(`${API_URL}/admin/users/${userId}/view`, { headers: authHeaders() }))
}

export interface SsoGroupRole {
  group_name: string
  role_id: string
}

export async function listSsoGroups(): Promise<SsoGroupRole[]> {
  return handle(await fetch(`${API_URL}/admin/sso-groups`, { headers: authHeaders() }))
}

export async function saveSsoGroups(groups: SsoGroupRole[]): Promise<SsoGroupRole[]> {
  return handle(
    await fetch(`${API_URL}/admin/sso-groups`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(groups),
    }),
  )
}

// Milchmeldung ohne Anmeldung (pages/MilkReport.tsx, backend/app/milk_public.py) und die Verwaltung ihres Links.
// Die öffentliche Seite kennt nur diesen einen Schreibweg; gemerkt werden Name und «heute schon gemeldet» allein im
// Browser, der Server verrät nichts über andere Meldungen.

import { API_URL, getToken } from '@fmis/core/auth'
import { addDays } from './format'
import type { TankValues } from './milkTank'

export const PUBLIC_BACK_DAYS = 2

/** /milchmeldung/<instanz>/<token> → Teile; null = andere Seite. Ein unvollständiger Link gehört auch zur Seite. */
export function parseReportPath(pathname: string): { moduleKey: string; token: string } | null {
  const m = /^\/milchmeldung(?:\/([^/]*))?(?:\/([^/]*))?\/?$/.exec(pathname)
  if (!m) return null
  const ok = (m[1] === 'dairy' || m[1] === 'dairy_schafe') && /^[A-Za-z0-9_-]{16,100}$/.test(m[2] ?? '')
  return ok ? { moduleKey: m[1], token: m[2] } : { moduleKey: '', token: '' }
}

type Store = Pick<Storage, 'getItem' | 'setItem'>
interface Memory {
  name: string
  /** selbst gemeldet: «JJJJ-MM-TT|name» */
  milked: string[]
}
const storageKey = (moduleKey: string) => `fmis_milchmeldung_${moduleKey}`
const mark = (date: string, name: string) => `${date}|${name.trim().toLocaleLowerCase('de-CH')}`

export function readMemory(moduleKey: string, store: Store = localStorage): Memory {
  try {
    const m = JSON.parse(store.getItem(storageKey(moduleKey)) ?? '{}') as Partial<Memory>
    return { name: typeof m.name === 'string' ? m.name : '', milked: Array.isArray(m.milked) ? m.milked.filter((x) => typeof x === 'string') : [] }
  } catch {
    return { name: '', milked: [] }
  }
}

/** Nach dem Senden: Name für das nächste Mal, bei «gemolken» auch der Tag (nur so lange, wie man ihn melden kann). */
export function rememberReport(moduleKey: string, r: { kind: string; date: string; name: string }, today: string, store: Store = localStorage): void {
  const oldest = addDays(today, -PUBLIC_BACK_DAYS)
  const milked = readMemory(moduleKey, store).milked.filter((x) => x.slice(0, 10) >= oldest)
  if (r.kind === 'gemolken') milked.push(mark(r.date, r.name))
  try {
    store.setItem(storageKey(moduleKey), JSON.stringify({ name: r.name.trim(), milked: [...new Set(milked)] }))
  } catch {
    // ohne Speicher: Name beim nächsten Mal wieder eingeben
  }
}

export const alreadyMilked = (moduleKey: string, date: string, name: string, store: Store = localStorage): boolean =>
  readMemory(moduleKey, store).milked.includes(mark(date, name))

/** Meldung senden. `id` bleibt bei einem neuen Versuch mit denselben Angaben gleich (keine doppelte Meldung). */
export async function sendReport(link: { moduleKey: string; token: string }, id: string, date: string, v: TankValues): Promise<void> {
  let res: Response
  try {
    res = await fetch(`${API_URL}/${link.moduleKey}/sync/milch/public/${link.token}`, {
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, date, kind: v.kind, total_kg: v.total_kg, tank_kg: v.tank_kg, withdrawn_kg: v.withdrawn_kg, purpose: v.purpose, name: v.reporter_name, notes: v.notes }),
    })
  } catch {
    throw new Error('Keine Verbindung. Die Angaben bleiben stehen, bitte nochmals senden.')
  }
  if (res.ok) return
  if (res.status === 404) throw new Error('Dieser Link gilt nicht (mehr). Bitte im Büro melden.')
  const d = (await res.json().catch(() => null)) as { detail?: unknown } | null
  throw new Error((res.status === 422 || res.status === 429) && typeof d?.detail === 'string' ? d.detail : 'Nicht gespeichert. Bitte nochmals versuchen.')
}

// ── Link verwalten (Admins) ──────────────────────────────────────────────────────────────────────────────────────

export interface ReportLink {
  enabled: boolean
  path: string | null
}

async function linkCall(moduleKey: string, method: 'GET' | 'PUT' | 'POST', suffix = '', body?: unknown): Promise<ReportLink> {
  const res = await fetch(`${API_URL}/${moduleKey}/sync/milch/link${suffix}`, {
    method,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    const d = (await res.json().catch(() => null)) as { detail?: unknown } | null
    throw new Error(typeof d?.detail === 'string' ? d.detail : `Fehler (${res.status})`)
  }
  return (await res.json()) as ReportLink
}
export const loadReportLink = (moduleKey: string) => linkCall(moduleKey, 'GET')
export const setReportLinkEnabled = (moduleKey: string, enabled: boolean) => linkCall(moduleKey, 'PUT', '', { enabled })
export const renewReportLink = (moduleKey: string) => linkCall(moduleKey, 'POST', '/renew')

import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { fetchUserView, listUsers, PortalRequiredError, type AdminUser } from './admin'
import { useAuthUser, useRealPermission, useRealUser } from './AuthContext'
import { notifyError, errorText } from './toast'
import { startViewAs, useViewAs } from './viewAs'
import { usePageSettingsEntry } from './pageSettings'
import { openPanel } from './headerPanel'
import { MenuItem } from './HeaderMenu'
import SidePanel from './SidePanel'

export type AdminEntry = 'einstellungen' | 'module' | 'benutzer' | 'ansicht'

/** Welche Einträge des früheren Zahnrads im Profil-Menü stehen: Einstellungen nur, wenn die offene Seite welche hat;
 * Verwaltung nur mit dem Recht. Im Stallmodus keine (wie früher das Zahnrad). */
export function adminEntries(o: { pageSettings: boolean; canModules: boolean; canUsers: boolean; canViewAs: boolean; stall: boolean }): AdminEntry[] {
  if (o.stall) return []
  const out: AdminEntry[] = []
  if (o.pageSettings) out.push('einstellungen')
  if (o.canModules) out.push('module')
  if (o.canUsers) out.push('benutzer')
  if (o.canViewAs) out.push('ansicht')
  return out
}

/** Einträge im Profil-Menü (früher Zahnrad der Kopfzeile): Einstellungen der offenen Seite, Verwaltung (Module,
 * Benutzer) und schneller Wechsel in die Ansicht eines anderen Nutzers. Steht nur im offenen Menü. */
export default function AdminMenuEntries({ close, stall }: { close: () => void; stall: boolean }) {
  const shown = useAuthUser()
  const real = useRealUser()
  const canViewAs = useRealPermission('core:users:manage')
  const canUsers = shown?.permissions.includes('core:users:manage') ?? false
  const canModules = shown?.permissions.includes('core:modules:manage') ?? false
  const view = useViewAs()
  const navigate = useNavigate()
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // «Ansicht wechseln» gehört zur Verwaltung: ohne frische Portal-Prüfung antwortet der Server mit 403
  const [needsPortal, setNeedsPortal] = useState(false)
  const pageSettings = usePageSettingsEntry()
  const entries = adminEntries({ pageSettings: !!pageSettings, canModules, canUsers, canViewAs, stall })
  const loadUsers = entries.includes('ansicht')

  // Benutzerliste erst laden, wenn das Menü offen ist (die Einträge stehen nur im offenen Menü)
  useEffect(() => {
    if (!loadUsers) return
    let alive = true
    listUsers()
      .then((u) => alive && setUsers(u))
      .catch((e) => {
        if (!alive) return
        // kein Fehlerhinweis bei jedem Öffnen des Menüs: nur der Eintrag unten
        if (e instanceof PortalRequiredError) setNeedsPortal(true)
        else notifyError(errorText(e))
      })
    return () => {
      alive = false
    }
  }, [loadUsers])

  if (entries.length === 0) return null

  async function viewAs(u: AdminUser) {
    setBusy(u.id)
    try {
      startViewAs(await fetchUserView(u.id))
      close()
      navigate('/dashboard')
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(null)
    }
  }
  const candidates = (users ?? [])
    .filter((u) => u.status === 'active' && u.role_id && u.email.toLowerCase() !== (real?.email ?? '').toLowerCase())
    .sort((a, b) => a.email.localeCompare(b.email))

  return (
    <>
      <div className="my-1 border-t" />
      {pageSettings && entries.includes('einstellungen') && (
        <MenuItem onSelect={() => (close(), openPanel('einstellungen'))}>
          <span aria-hidden>⚙️</span> Einstellungen {pageSettings.title}
        </MenuItem>
      )}
      {entries.includes('module') && (
        <MenuItem onSelect={() => (close(), navigate('/verwaltung/module'))}>
          <span aria-hidden>🧩</span> Module
        </MenuItem>
      )}
      {entries.includes('benutzer') && (
        <MenuItem onSelect={() => (close(), navigate('/verwaltung/benutzer'))}>
          <span aria-hidden>👥</span> Benutzer
        </MenuItem>
      )}
      {entries.includes('ansicht') && (
        <>
          <div className="mt-1 border-t px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Ansicht wechseln</div>
          {view && <div className="px-3 pb-1 text-xs text-red-700">Gerade: {view.email} — zurück über den roten Balken</div>}
          {needsPortal && (
            <MenuItem onSelect={() => (close(), navigate('/verwaltung/benutzer'))}>
              <span aria-hidden>🔒</span> Zuerst im Portal bestätigen
            </MenuItem>
          )}
          {users == null && !needsPortal && <div className="px-3 py-2 text-xs text-gray-500">Lädt…</div>}
          {users != null && candidates.length === 0 && <div className="px-3 py-2 text-xs text-gray-500">Keine anderen aktiven Nutzer.</div>}
          {candidates.map((u) => (
            <MenuItem key={u.id} disabled={busy != null} onSelect={() => void viewAs(u)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{u.email}</span>
                <span className="block text-xs text-gray-500">{u.role_name}</span>
              </span>
              <span aria-hidden>{busy === u.id ? '…' : '👁'}</span>
            </MenuItem>
          ))}
        </>
      )}
    </>
  )
}

/** Einstellungen der offenen Seite im Seitenfenster (einmal in der App). Hat die Seite keine, bleibt es zu. */
export function PageSettingsPanel() {
  const pageSettings = usePageSettingsEntry()
  if (!pageSettings) return null
  return (
    <SidePanel panel="einstellungen" title={`Einstellungen ${pageSettings.title}`}>
      {pageSettings.render()}
    </SidePanel>
  )
}

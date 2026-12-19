import { useAuthUser, useRealPermission, useRealUser } from './AuthContext'
import KiZugang from './KiZugang'
import HeaderMenu, { MenuItem } from './HeaderMenu'
import AdminMenuEntries from './AdminMenu'
import SidePanel from './SidePanel'
import Switch from './Switch'
import { logout } from './auth'
import { clockText, endDevice, extendDevice, hardLimit, isReadonlyLevel, openReapproval, useDeviceState, useIsSharedSession } from './deviceSession'
import { openPanel } from './headerPanel'
import { cachedModules } from './modulesApi'
import { setNotifyEmail, useNotifications } from './notifications'
import { errorText, notifyError, notifyInfo } from './toast'
import { useViewAs } from './viewAs'
import { useEffect, useState } from 'react'
import { addMyLink, refreshMyLinks, removeMyLink, useMyLinks } from './myLinks'
import { setStallMode, useStallMode } from './stallMode'
import AppIcon from './AppIcon'
import SettingsEditor from './SettingsEditor'
import { openSessionUndoList } from './UndoBar'
import { useUndoSteps } from './undo'
import { AWAKE_OPTIONS, setAwakeSetting, useAwakeSetting } from './wakeLock'

/** Nur lesend verlängern, nach Rückfrage (device_sessions.py extend). */
async function extendReadonly(): Promise<void> {
  if (!window.confirm('Nur lesend verlängern?\n\nDas Gerät bleibt länger freigegeben (bis 7 Tage nach dem Scan), aber nur zum Ansehen. Eingeben und Ändern geht danach erst nach einem neuen Scan.')) return
  const r = await extendDevice()
  if (r.ok) notifyInfo('Verlängert, nur lesend.')
  else notifyError(r.message)
}

/** Anfangsbuchstabe der E-Mail im runden Symbol (ohne Namen im Konto) */
function initial(email: string | undefined): string {
  return (email ?? '?').trim().charAt(0).toUpperCase() || '?'
}

/** 👤 in der Kopfzeile: nur ein Menü (öffnet selbst nichts) mit Profil und Abmelden, dazu die Einstellungen der offenen
 * Seite und die Verwaltung (früher Zahnrad der Kopfzeile, AdminMenu.tsx). */
export default function ProfileMenu({ onLoggedOut, onHistory }: { onLoggedOut: () => void; /** Verlauf des Moduls öffnen (Seitenfenster) */ onHistory?: () => void }) {
  const user = useAuthUser()
  const stall = useStallMode()
  const unread = useNotifications()?.unread ?? 0
  const undoCount = useUndoSteps().length
  const historyEntry = onHistory ?? (undoCount > 0 ? openSessionUndoList : undefined)
  const shared = useIsSharedSession()
  const device = useDeviceState()
  return (
    <HeaderMenu
      panel="profilmenue"
      label={user ? `Benutzer ${user.email}${stall && unread ? `, ${unread} ungelesene Benachrichtigungen` : ''}` : 'Benutzer'}
      icon={
        <span aria-hidden className="relative grid h-8 w-8 place-items-center rounded-full bg-brand-700 text-sm font-bold text-white">
          {initial(user?.email)}
          {/* im Stallmodus steht die Glocke hier im Menü: ungelesene als Punkt am Symbol */}
          {stall && unread > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[11px] font-bold">{unread}</span>}
        </span>
      }
      width="w-64"
    >
      {(close) => (
        <>
          {shared && device ? (
            <div className="border-b px-3 pb-2 pt-1.5">
              <div className="truncate text-sm font-semibold text-gray-900">{device.name}</div>
              <div className="text-xs text-gray-600">Freigegeben bis {clockText(isReadonlyLevel(device.level, device.readonly) ? device.local_until : Math.min(device.local_until, hardLimit(Date.parse(device.approved_at), device.level, device.readonly)))}</div>
              <div className="truncate text-xs text-gray-600">von {user?.email ?? '…'}</div>
            </div>
          ) : (
            user && (
              <div className="border-b px-3 pb-2 pt-1.5">
                <div className="truncate text-sm font-semibold text-gray-900">{user.email}</div>
                {user.role && <div className="text-xs text-gray-600">{user.role}</div>}
              </div>
            )
          )}
          <MenuItem onSelect={() => setStallMode(!stall)}>
            <span aria-hidden>🧤</span> Stallmodus: {stall ? 'an' : 'aus'}
            <span className="ml-auto text-xs text-gray-600">{stall ? 'ausschalten' : 'grösser, schlanker'}</span>
          </MenuItem>
          {stall && !shared && (
            <MenuItem onSelect={() => (close(), openPanel('benachrichtigungen'))}>
              <span aria-hidden>🔔</span> Benachrichtigungen{unread > 0 ? ` (${unread})` : ''}
            </MenuItem>
          )}
          {historyEntry && (
            // immer auffindbar (auch wenn die Rückgängig-Leiste weg ist); ohne Verlauf im Modul: Schritte dieser Sitzung
            <MenuItem onSelect={() => (close(), historyEntry())}>
              <AppIcon icon="verlauf" size={22} /> Verlauf
            </MenuItem>
          )}
          <MenuItem onSelect={() => (close(), openPanel('profil'))}>
            <span aria-hidden>👤</span> Profil
          </MenuItem>
          <MenuItem onSelect={() => (close(), openPanel('status'))}>
            <span aria-hidden>🩺</span> Status und Version
          </MenuItem>
          <AdminMenuEntries close={close} stall={stall} />
          <div className="my-1 border-t" />
          {shared ? (
            <>
              {device && !isReadonlyLevel(device.level, device.readonly) && (
                <MenuItem onSelect={() => (close(), void extendReadonly())}>
                  <span aria-hidden>⏱️</span> Nur lesend verlängern
                </MenuItem>
              )}
              <MenuItem onSelect={() => (close(), openReapproval())}>
                <span aria-hidden>📷</span> Neu freigeben (QR)
              </MenuItem>
              <MenuItem
                danger
                onSelect={() => {
                  close()
                  void endDevice().then((ended) => {
                    if (!ended) notifyInfo('Gesperrt. Die Freigabe auf dem Server läuft von selbst ab (kein Netz).')
                  })
                }}
              >
                <span aria-hidden>🔒</span> Sperren / Person wechseln
              </MenuItem>
            </>
          ) : (
            <>
              <MenuItem onSelect={() => (close(), openPanel('geraete'))}>
                <span aria-hidden>🔑</span> Gerät freigeben
              </MenuItem>
              <MenuItem
                danger
                onSelect={() => {
                  close()
                  logout({ forgetDrafts: true })
                  onLoggedOut()
                }}
              >
                <span aria-hidden>🚪</span> Abmelden
              </MenuItem>
            </>
          )}
        </>
      )}
    </HeaderMenu>
  )
}

const AREA_LABEL: Record<string, string> = { core: 'Allgemein' }
// Fachbegriffe der Rechte (core/backend/fmis_core/schema/0001_core.sql) in Worten
const WHAT_LABEL: Record<string, string> = {
  history: 'Verlauf', animals: 'Tiere', import: 'Daten importieren', korrektur: 'Korrekturen nach Frist', 'modules:manage': 'Module verwalten',
  'users:manage': 'Benutzer verwalten', milk: 'Milch', groups: 'Gruppen', feed: 'Futter', expenses: 'Kosten', medications: 'Medikamente',
  weighings: 'Wägungen', slaughter: 'Schlachtungen', economics: 'Wirtschaftlichkeit', projekte: 'Projekte', dienste: 'Dienstplan',
  tracking: 'Erfassung', wuensche: 'Wünsche', fields: 'Flächen', dz: 'Direktzahlungen', herden: 'Herden',
}
const LEVEL_LABEL: Record<string, string> = { read: 'ansehen', write: 'ändern' }

/** Profil im Seitenfenster: Konto, Rolle, Benachrichtigungen per E-Mail, Rechte je Modul in Worten. */
export function ProfilePanel() {
  const user = useAuthUser()
  const real = useRealUser()
  const view = useViewAs()
  const n = useNotifications()
  const shared = useIsSharedSession()
  // KI-Zugang: nur Admins (wie die Verwaltung), nur persönliche Anmeldung; der Server prüft beides nochmals
  const isAdmin = useRealPermission('core:users:manage')
  const titles: Record<string, string> = Object.fromEntries((cachedModules() ?? []).map((m) => [m.key, m.title]))
  // Bereich → Recht → Stufen (ansehen, ändern)
  const byArea = new Map<string, Map<string, Set<string>>>()
  for (const p of user?.permissions ?? []) {
    const [area, ...rest] = p.split(':')
    const last = rest[rest.length - 1]
    const level = LEVEL_LABEL[last] ? last : null
    const what = (level ? rest.slice(0, -1) : rest).join(':')
    const m = byArea.get(area) ?? new Map<string, Set<string>>()
    const set = m.get(what) ?? new Set<string>()
    if (level) set.add(LEVEL_LABEL[level])
    m.set(what, set)
    byArea.set(area, m)
  }
  const areaName = (a: string) => titles[a] ?? AREA_LABEL[a] ?? a
  const rightsText = (m: Map<string, Set<string>>) =>
    [...m.entries()]
      .map(([what, levels]) => `${WHAT_LABEL[what] ?? what}${levels.size ? `: ${[...levels].sort((a, b) => (a === 'ansehen' ? -1 : b === 'ansehen' ? 1 : 0)).join(', ')}` : ''}`)
      .sort((a, b) => a.localeCompare(b, 'de'))
  const h = 'mb-1 mt-4 text-sm font-bold text-gray-800 first:mt-0'
  return (
    <SidePanel panel="profil" title="Profil">
      {!user ? (
        <p className="text-sm text-gray-700">Nicht angemeldet.</p>
      ) : (
        <>
          <h3 className={h}>Konto</h3>
          <dl className="text-sm">
            <div className="flex justify-between gap-3 py-0.5">
              <dt className="text-gray-600">E-Mail</dt>
              <dd className="truncate font-medium text-gray-900">{real?.email ?? user.email}</dd>
            </div>
            <div className="flex justify-between gap-3 py-0.5">
              <dt className="text-gray-600">Rolle</dt>
              <dd className="font-medium text-gray-900">{real?.role ?? user.role ?? '–'}</dd>
            </div>
          </dl>
          {view && <p className="mt-2 rounded bg-red-50 p-2 text-sm text-red-800">Du siehst die App gerade als {view.email}. Zurück über den roten Balken.</p>}

          {!shared && <h3 className={h}>Benachrichtigungen</h3>}
          {shared ? null : n ? (
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="text-gray-700">Auch per E-Mail</span>
              <Switch checked={n.notifyEmail} onChange={(v) => void setNotifyEmail(v).catch((e) => notifyError(errorText(e)))} label="Benachrichtigungen auch per E-Mail" />
            </div>
          ) : (
            <p className="text-sm text-gray-600">Nur mit Verbindung zum Server.</p>
          )}

          <AwakeSettings />

          {!shared && <MyLinksEditor />}

          {!shared && isAdmin && <KiZugang />}

          <h3 className={h}>Rechte{view ? ' (in dieser Ansicht)' : ''}</h3>
          <ul className="space-y-1.5 text-sm">
            {[...byArea.entries()]
              .sort((a, b) => areaName(a[0]).localeCompare(areaName(b[0]), 'de'))
              .map(([area, m]) => (
                <li key={area}>
                  <span className="font-semibold text-gray-900">{areaName(area)}</span>
                  <span className="block text-sm text-gray-700">{rightsText(m).join(' · ')}</span>
                </li>
              ))}
          </ul>
        </>
      )}
    </SidePanel>
  )
}

/** Meine Links im Profil: anzeigen, löschen, hinzufügen (erscheinen auf der Startseite, nur für dich). */
function MyLinksEditor() {
  const links = useMyLinks()
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void refreshMyLinks()
  }, [])
  async function add() {
    setBusy(true)
    try {
      await addMyLink({ title: title.trim(), url: url.trim() })
      setTitle('')
      setUrl('')
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const input = 'min-h-11 w-full rounded-lg border border-gray-300 px-3 text-base'
  return (
    <>
      <h3 className="mb-1 mt-4 text-sm font-bold text-gray-800">Meine Links</h3>
      <p className="mb-2 text-xs text-gray-600">Erscheinen auf der Startseite, nur für dich.</p>
      <ul className="mb-2 divide-y rounded-lg bg-white text-sm">
        {(links ?? []).map((l) => (
          <li key={l.id} className="flex items-center gap-2 px-3 py-1">
            <span aria-hidden>{l.icon || '🔗'}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-gray-900">{l.title}</span>
              <span className="block truncate text-xs text-gray-600">{l.url}</span>
            </span>
            <button type="button" onClick={() => void removeMyLink(l.id).catch((e) => notifyError(errorText(e)))} aria-label={`Link ${l.title} entfernen`} className="grid h-11 w-11 place-items-center rounded-full text-gray-600 active:bg-gray-100">
              ✕
            </button>
          </li>
        ))}
        {links && links.length === 0 && <li className="px-3 py-2 text-gray-600">Noch keine.</li>}
      </ul>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <label className="block text-xs text-gray-700">
          Titel
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} className={input} />
        </label>
        <label className="block text-xs text-gray-700">
          Adresse (https://…)
          <input value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" type="url" className={input} />
        </label>
        <button type="submit" disabled={busy || !title.trim() || !url.trim().startsWith('https://')} className="min-h-11 rounded-lg bg-brand-700 px-4 font-semibold text-white disabled:bg-gray-400">
          Link hinzufügen
        </button>
      </form>
    </>
  )
}

/** «Bildschirm an lassen» im Profil (je Person, auf diesem Gerät): erst Stift, dann wählen, ✕/✓ (SettingsEditor). */
function AwakeSettings() {
  const value = useAwakeSetting()
  const label = AWAKE_OPTIONS.find((o) => o.value === value)?.label ?? value
  return (
    <>
      <h3 className="mb-1 mt-4 text-sm font-bold text-gray-800">Bildschirm</h3>
      <SettingsEditor value={value} onSave={setAwakeSetting} label="Bildschirm an lassen" title={<span>Bildschirm an lassen: <strong className="text-gray-900">{label}</strong></span>}>
        {({ value: v, set, editing }) =>
          editing ? (
            <fieldset className="mt-2 space-y-1">
              <legend className="sr-only">Bildschirm an lassen</legend>
              {AWAKE_OPTIONS.map((o) => (
                <label key={o.value} className="flex min-h-11 items-center gap-2 rounded-lg bg-white px-3 text-sm text-gray-900">
                  <input type="radio" name="awake" checked={v === o.value} onChange={() => set(o.value)} />
                  {o.label}
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="mt-1 text-xs text-gray-600">Nach der gewählten Zeit ohne Bedienung gilt wieder die Zeit des Telefons. Gilt nur für dich auf diesem Gerät.</p>
          )
        }
      </SettingsEditor>
    </>
  )
}

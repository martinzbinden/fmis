// Register der zuletzt geöffneten Programmteile in der Kopfzeile, nur am PC (ab lg). FMIS läuft nur in einem
// Browser-Tab (dbLock.ts); mit den Registern springt man trotzdem schnell z.B. zwischen Milchkühen, Milchschafen und
// Mastplaner hin und her und landet wieder auf der Seite (samt Filtern in der Adresse und Scrollhöhe), wo man war.
// Es läuft immer nur die sichtbare Seite: ein Register ist nur ein gemerkter Ort, kein verstecktes Modul.
// Reine Logik in moduleTabs.ts; hier der Speicher (localStorage), das Mitschreiben im Layout und die Anzeige.

import { useEffect, useSyncExternalStore, type MouseEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import AppIcon from './AppIcon'
import { useStallMode } from './stallMode'
import { useDraftModules } from './useDraft'
import {
  MODULE_TABS_KEY,
  closeModuleTab,
  parseModuleTabs,
  pathInModule,
  setModuleTabScroll,
  visibleModuleTabs,
  visitModuleTab,
  type ModuleTab,
} from './moduleTabs'

// ---- Eingeschaltete Module (wie registerAnimalProviders: App.tsx meldet sie bei jedem Rendern) ----

interface ModuleTabInfo {
  key: string
  title: string
  icon: string
}

let modules: ModuleTabInfo[] = []

/** Eingeschaltete Module mit Titel und Symbol; Register anderer Module werden nicht gezeigt. */
export function registerModuleTabs(entries: { key: string; title: string; icon: string }[]): void {
  modules = entries.map(({ key, title, icon }) => ({ key, title, icon }))
}

// ---- Speicher ----

let tabs: ModuleTab[] | null = null
const listeners = new Set<() => void>()
let saveTimer: ReturnType<typeof setTimeout> | null = null

function current(): ModuleTab[] {
  if (!tabs) {
    try {
      tabs = parseModuleTabs(localStorage.getItem(MODULE_TABS_KEY))
    } catch {
      tabs = []
    }
  }
  return tabs
}

function save(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  try {
    localStorage.setItem(MODULE_TABS_KEY, JSON.stringify(current()))
  } catch {
    // ohne Speicher: Register gelten nur bis zum Neuladen
  }
}

function update(next: ModuleTab[], notify = true): void {
  if (next === tabs) return
  tabs = next
  if (notify) {
    save()
    listeners.forEach((l) => l())
  } else if (!saveTimer) {
    // Scrollhöhe: nicht bei jedem Scroll-Ereignis schreiben
    saveTimer = setTimeout(save, 500)
  }
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', () => saveTimer && save())

// ---- Scrollhöhe wiederherstellen ----

/** Beim Klick auf ein Register gesetzt; das Layout des Ziels stellt die Scrollhöhe wieder her, sobald die Seite da ist. */
let pendingRestore: { key: string; path: string; y: number } | null = null
/** solange wiederhergestellt wird (oder es gleich wird), zählt Scrollen nicht als neue Höhe */
let restoring = false

/**
 * Inhalte laden asynchron: die Höhe einige Male über gut eine Sekunde setzen, bis sie zweimal hintereinander stimmt.
 * Scrollt oder tippt der Benutzer selbst, hört es sofort auf.
 */
function restoreScroll(y: number): () => void {
  restoring = true
  const started = Date.now()
  let hits = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  const stop = () => {
    restoring = false
    if (timer) clearTimeout(timer)
    timer = null
    for (const ev of USER_EVENTS) window.removeEventListener(ev, stop)
  }
  const step = () => {
    window.scrollTo(0, y)
    hits = Math.abs(window.scrollY - y) <= 2 ? hits + 1 : 0
    if (hits >= 2 || Date.now() - started > 1200) stop()
    else timer = setTimeout(step, 100)
  }
  for (const ev of USER_EVENTS) window.addEventListener(ev, stop, { passive: true })
  timer = setTimeout(step, 0)
  return stop
}
const USER_EVENTS = ['wheel', 'touchstart', 'mousedown', 'keydown'] as const

const here = () => window.location.pathname + window.location.search

/**
 * Im Layout eines Moduls: offene Seite und Scrollhöhe ins Register dieses Moduls schreiben und nach einem Klick auf
 * ein Register die gemerkte Scrollhöhe wiederherstellen. Auch am Handy (die Register selbst sieht man nur am PC);
 * das kostet nur einen Eintrag in localStorage je Seitenwechsel.
 */
export function useModuleTabTracking(moduleKey: string): void {
  const { pathname, search } = useLocation()
  const path = pathname + search

  useEffect(() => {
    const known = modules.length ? new Set(modules.map((m) => m.key)) : undefined
    update(visitModuleTab(current(), moduleKey, path, Date.now(), known))
    const p = pendingRestore
    if (!p || p.key !== moduleKey) return
    pendingRestore = null
    if (p.path !== path || p.y <= 0) {
      restoring = false
      return
    }
    return restoreScroll(p.y)
  }, [moduleKey, path])

  useEffect(() => {
    const onScroll = () => {
      // erst die Adresse, dann der Inhalt: nach einem Wechsel gehört Scrollen nicht mehr zur alten Seite
      const at = here()
      if (restoring || !pathInModule(at, moduleKey)) return
      update(setModuleTabScroll(current(), moduleKey, at, window.scrollY), false)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [moduleKey])
}

// ---- Anzeige ----

/**
 * Reihe der Register zwischen Titel und Symbolen der Kopfzeile, nur ab lg und nicht im Stallmodus. `activeKey`: Modul
 * der offenen Seite (auf der Übersicht keines). Ist nur das aktive Register da, bleibt die Reihe leer (der Modultitel
 * steht schon links).
 */
export default function ModuleTabs({ activeKey, className = '' }: { activeKey?: string; className?: string }) {
  const all = useSyncExternalStore(subscribe, current)
  const stall = useStallMode()
  // Punkt am Symbol: in diesem Programmteil liegt ein ungespeicherter Entwurf (useDraft.ts)
  const drafts = useDraftModules()
  const byKey = new Map(modules.map((m) => [m.key, m]))
  const shown = visibleModuleTabs(all, new Set(byKey.keys()))
  if (stall || !shown.some((t) => t.key !== activeKey)) return null

  const open = (tab: ModuleTab) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (tab.key === activeKey) {
      // aktives Register: nichts (zur Startseite des Moduls führt der Modultitel links)
      e.preventDefault()
      return
    }
    // neues Fenster (Strg/Mittelklick): Link machen lassen, nichts wiederherstellen
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    // Höhe beim Verlassen festhalten und für das Ziel vormerken; bis dahin zählt Scrollen nicht (Seite wird ersetzt)
    const leaving = activeKey ? current().find((t) => t.key === activeKey) : undefined
    if (leaving && leaving.path === here()) update(setModuleTabScroll(current(), leaving.key, leaving.path, window.scrollY))
    const pending = { key: tab.key, path: tab.path, y: tab.scrollY }
    pendingRestore = pending
    restoring = true
    // kommt das Ziel nie an (Fehler, anderer Weg), nicht für immer aufs Mitschreiben verzichten
    setTimeout(() => {
      if (pendingRestore !== pending) return
      pendingRestore = null
      restoring = false
    }, 10_000)
  }

  return (
    <nav aria-label="Zuletzt geöffnete Programmteile" className={`hidden min-w-0 flex-1 items-center gap-1 overflow-hidden lg:flex ${className}`}>
      {shown.map((tab) => {
        const mod = byKey.get(tab.key)!
        const active = tab.key === activeKey
        const draft = drafts.has(tab.key)
        return (
          <div
            key={tab.key}
            // bei Platzmangel kürzen sich die anderen bis aufs Symbol; das aktive behält seinen Titel
            className={`group flex max-w-48 items-center rounded-lg ${active ? 'shrink-0 bg-brand-50 text-brand-700' : 'min-w-[2.125rem] shrink text-gray-600 hover:bg-gray-100 xl:min-w-[3.25rem]'}`}
          >
            <Link
              to={tab.path}
              onClick={open(tab)}
              aria-current={active ? 'page' : undefined}
              title={draft ? `${mod.title} · ungespeicherter Entwurf` : mod.title}
              className={`flex min-h-10 min-w-0 flex-1 items-center gap-1.5 rounded-lg py-1 text-sm ${active ? 'pl-2 pr-2.5 font-semibold' : 'px-1.5 xl:pr-0'}`}
            >
              {/* der Punkt sitzt am Symbol: das bleibt auch bei gekürzten Registern sichtbar */}
              <span className="relative flex shrink-0">
                <AppIcon icon={mod.icon} size={22} className="shrink-0" />
                {draft && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-amber-500" />}
              </span>
              <span className="truncate">{mod.title}</span>
              {draft && <span className="sr-only">, ungespeicherter Entwurf</span>}
            </Link>
            {/* Schliessen nur bei den anderen (das aktive käme beim nächsten Seitenwechsel im Modul gleich wieder).
                Eigener Platz neben dem Titel, nie über dem Register: sonst schliesst ein Klick auf ein schmales
                Register es statt hinzuspringen. Sichtbar beim Darüberfahren oder mit der Tastatur; erst ab xl, darunter
                reicht der Platz für sechs Register nur als Symbol (ältere fallen ohnehin von selbst weg) */}
            {!active && (
              <button
                type="button"
                onClick={() => update(closeModuleTab(current(), tab.key))}
                title="Register schliessen"
                aria-label={`Register «${mod.title}» schliessen`}
                className="mr-0.5 hidden h-6 w-5 shrink-0 place-items-center rounded text-base leading-none text-gray-500 opacity-0 hover:bg-gray-200 hover:text-gray-800 focus-visible:opacity-100 group-hover:opacity-100 xl:grid"
              >
                <span aria-hidden>×</span>
              </button>
            )}
          </div>
        )
      })}
    </nav>
  )
}

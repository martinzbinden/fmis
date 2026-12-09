// Register der zuletzt geöffneten Programmteile (Module) in der Kopfzeile am PC (ModuleTabs.tsx).
//
// FMIS läuft nur in einem Browser-Tab (dbLock.ts); die Register ersetzen das Springen zwischen Tabs: jedes merkt sich
// die zuletzt offene Seite seines Moduls (Pfad samt Suchteil, Filter stehen teils in der Adresse) und wie weit
// hinuntergescrollt war. Hier nur die reine Logik (Liste führen, verdrängen, lesen/schreiben), ohne React und DOM.

export interface ModuleTab {
  /** Modul-Key, z.B. 'dairy' */
  key: string
  /** zuletzt offene Seite des Moduls: pathname + search, beginnt immer mit /<key> */
  path: string
  /** Scrollhöhe auf dieser Seite beim Verlassen (Pixel) */
  scrollY: number
  /** zuletzt benutzt (ms seit 1970): wer am längsten nicht benutzt wurde, fällt beim siebten Register weg */
  usedAt: number
}

export const MAX_MODULE_TABS = 6
export const MODULE_TABS_KEY = 'fmis_module_tabs'

/** Gehört der Pfad zum Modul? /dairy, /dairy/…, /dairy?… – nicht /dairy_schafe, kein fremdes Ziel (//…). */
export function pathInModule(path: string, key: string): boolean {
  if (!key || !path.startsWith(`/${key}`)) return false
  const next = path.charAt(key.length + 1)
  return next === '' || next === '/' || next === '?' || next === '#'
}

/** Modul-Key einer Adresse aus den bekannten Keys (längster passender, damit dairy_schafe nicht als dairy gilt). */
export function moduleKeyOfPath(pathname: string, keys: readonly string[]): string | null {
  let best: string | null = null
  for (const k of keys) if (pathInModule(pathname, k) && (!best || k.length > best.length)) best = k
  return best
}

/** Gespeicherte Liste lesen; kaputte Einträge fallen weg, nie mehr als MAX_MODULE_TABS, jeder Key nur einmal. */
export function parseModuleTabs(raw: string | null | undefined): ModuleTab[] {
  if (!raw) return []
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const out: ModuleTab[] = []
  for (const t of data as unknown[]) {
    if (!t || typeof t !== 'object') continue
    const { key, path, scrollY, usedAt } = t as Record<string, unknown>
    if (typeof key !== 'string' || !/^[a-z][a-z0-9_]*$/.test(key)) continue
    if (typeof path !== 'string' || !pathInModule(path, key)) continue
    if (out.some((o) => o.key === key)) continue
    out.push({
      key,
      path,
      scrollY: typeof scrollY === 'number' && Number.isFinite(scrollY) && scrollY > 0 ? Math.round(scrollY) : 0,
      usedAt: typeof usedAt === 'number' && Number.isFinite(usedAt) ? usedAt : 0,
    })
  }
  return out.length > MAX_MODULE_TABS ? dropLeastUsed(out, MAX_MODULE_TABS, null) : out
}

/** Die am längsten nicht benutzten wegnehmen, bis höchstens `max` bleiben; `keep` (das aktive) nie. Reihenfolge bleibt. */
function dropLeastUsed(tabs: ModuleTab[], max: number, keep: string | null): ModuleTab[] {
  let list = tabs
  while (list.length > max) {
    const victim = list
      .filter((t) => t.key !== keep)
      .reduce<ModuleTab | null>((old, t) => (!old || t.usedAt < old.usedAt ? t : old), null)
    if (!victim) break
    list = list.filter((t) => t !== victim)
  }
  return list
}

/**
 * Eine Seite eines Moduls ist offen: Register anlegen (hinten anhängen, die übrigen bleiben an ihrem Platz) oder
 * dessen Seite nachführen. Wechselt die Seite, gilt die gemerkte Scrollhöhe nicht mehr. `known`: Keys der
 * eingeschalteten Module; Register anderer Module (inzwischen ausgeschaltet) fallen dabei weg.
 */
export function visitModuleTab(tabs: ModuleTab[], key: string, path: string, now: number, known?: ReadonlySet<string>): ModuleTab[] {
  if (!pathInModule(path, key)) return tabs
  const list = known ? tabs.filter((t) => t.key === key || known.has(t.key)) : tabs
  const i = list.findIndex((t) => t.key === key)
  if (i >= 0) {
    const old = list[i]
    const next = { ...old, path, usedAt: now, scrollY: old.path === path ? old.scrollY : 0 }
    return list.map((t, j) => (j === i ? next : t))
  }
  return dropLeastUsed([...list, { key, path, scrollY: 0, usedAt: now }], MAX_MODULE_TABS, key)
}

/** Scrollhöhe der gemerkten Seite eines Registers setzen (nur wenn der Pfad noch derselbe ist). */
export function setModuleTabScroll(tabs: ModuleTab[], key: string, path: string, scrollY: number): ModuleTab[] {
  const y = Number.isFinite(scrollY) && scrollY > 0 ? Math.round(scrollY) : 0
  const i = tabs.findIndex((t) => t.key === key && t.path === path)
  if (i < 0 || tabs[i].scrollY === y) return tabs
  return tabs.map((t, j) => (j === i ? { ...t, scrollY: y } : t))
}

/** Register schliessen. */
export function closeModuleTab(tabs: ModuleTab[], key: string): ModuleTab[] {
  return tabs.filter((t) => t.key !== key)
}

/** Was angezeigt wird: nur Register eingeschalteter Module. */
export function visibleModuleTabs(tabs: ModuleTab[], enabled: ReadonlySet<string>): ModuleTab[] {
  return tabs.filter((t) => enabled.has(t.key))
}

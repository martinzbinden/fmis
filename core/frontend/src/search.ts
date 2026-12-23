// Suche über den ganzen Betrieb (core/frontend/src/GlobalSearch.tsx): Tiere aller Tiermodule, Funktionen (Seiten) aller
// Module und weitere Treffer, die ein Modul selbst liefert (ModuleDescriptor.search: Tiergruppen, Merklisten,
// Parzellen, Maschinen, Personen, Bauprojekte …). Alles läuft auf der lokalen Datenbank, also auch ohne Empfang.

import type { ModuleDescriptor } from './ModuleDescriptor'
import { animalProviders, type AnimalRef } from './animals'
import { animalKey, animalText, earTagEndsWith } from './earTag'
import { nameAndBirthMatch, parseAnimalQuery } from './animalQuery'

/** Reihenfolge der Gruppen in der Trefferliste */
export const SEARCH_GROUPS = {
  tiere: 'Tiere',
  erfassen: 'Erfassen',
  funktionen: 'Funktionen',
  gruppen: 'Tiergruppen und Merklisten',
  flaechen: 'Parzellen',
  maschinen: 'Maschinen',
  personen: 'Personen',
  bau: 'Bauprojekte',
} as const
export type SearchGroup = keyof typeof SEARCH_GROUPS

/** kurze Beschriftung der Bereichs-Chips unter dem Suchfeld */
export const SEARCH_GROUP_SHORT: Record<SearchGroup, string> = {
  tiere: 'Tiere',
  erfassen: 'Erfassen',
  funktionen: 'Funktionen',
  gruppen: 'Gruppen',
  flaechen: 'Parzellen',
  maschinen: 'Maschinen',
  personen: 'Personen',
  bau: 'Bau',
}

/** gewählter Bereich der Suche: alles oder eine Gruppe */
export type SearchScope = 'alles' | SearchGroup
export const SEARCH_SCOPES: { key: SearchScope; label: string }[] = [
  { key: 'alles', label: 'Alles' },
  ...(Object.keys(SEARCH_GROUPS) as SearchGroup[]).map((key) => ({ key, label: SEARCH_GROUP_SHORT[key] })),
]

/** Treffer auf den gewählten Bereich beschränken. */
export function filterScope<T extends { group: SearchGroup }>(groups: T[], scope: SearchScope): T[] {
  return scope === 'alles' ? groups : groups.filter((g) => g.group === scope)
}

export interface SearchAction {
  label: string
  icon: string
  to: string
  /** weitere Suchwörter, z.B. «medikament spritze» (Tier + Erfassung in einem Begriff) */
  keywords?: string
}

export interface SearchHit {
  /** eindeutig über alle Gruppen */
  key: string
  group: SearchGroup
  title: string
  subtitle?: string
  /** Tier-Treffer: Laufnummer, Ohrmarke und Name; die Trefferliste zeigt sie als AnimalTag statt `title` */
  animal?: { ear_tag: string; lauf_nr: string | null; name: string | null }
  icon?: string
  /** Ziel in der App (absolut, z.B. /dairy_schafe/tierinfo?tier=…) */
  to: string
  /** Direktknöpfe unter dem Treffer, z.B. Behandlung für ein Tier */
  actions?: SearchAction[]
  /** Tier-Treffer: alle Erfassungen für dieses Tier (erst beim Aufklappen geladen) */
  captures?: () => SearchAction[] | Promise<SearchAction[]>
  /** kleiner = weiter oben (0 = genau, 1 = Anfang, 2 = enthalten) */
  rank: number
}

/** Seite eines Moduls für die Gruppe «Funktionen». */
export interface FunctionEntry {
  /** Pfad im Modul (ohne Modul), z.B. 'geburt' oder 'laemmer?aktion=absetzen' */
  to: string
  label: string
  icon?: string
  /** weitere Suchwörter, z.B. «ablammen, abkalben» für Geburt */
  keywords?: string
  /** Seite, auf der man etwas erfasst (Gruppe «Erfassen» statt «Funktionen») */
  kind?: 'erfassen'
  /** nur Spielart einer Erfassung (Art oder Methode vorgewählt): keine Kachel in der Startansicht */
  variant?: boolean
}

/** Kleinbuchstaben, Umlaute und Akzente vereinfacht, Satzzeichen zu Leerzeichen. */
export function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Wie gut passt `q` zu den Texten? null = gar nicht. Jedes Suchwort muss vorkommen; Rang nach dem besten Wort. */
export function textRank(q: string, ...texts: (string | null | undefined)[]): number | null {
  const words = norm(q).split(' ').filter(Boolean)
  if (words.length === 0) return null
  const hay = texts.filter(Boolean).map((t) => norm(t!))
  const all = hay.join(' ')
  if (!words.every((w) => all.includes(w))) return null
  const joined = words.join(' ')
  if (hay.some((h) => h === joined)) return 0
  if (hay.some((h) => h.startsWith(joined) || h.split(' ').some((part) => part.startsWith(words[0])))) return 1
  return 2
}

/** Funktionen eines Moduls: eigene Liste (functions) oder aus Fussleiste und Seitentiteln abgeleitet. */
export function moduleFunctions(m: Pick<ModuleDescriptor, 'key' | 'title' | 'navItems' | 'pageTitles' | 'functions'>): (FunctionEntry & { moduleKey: string; moduleTitle: string })[] {
  const out = new Map<string, FunctionEntry>()
  for (const f of m.functions ?? []) out.set(f.to, f)
  for (const n of m.navItems) if (!out.has(n.to) && !n.resolve) out.set(n.to, { to: n.to, label: n.label, icon: n.icon })
  for (const [path, label] of Object.entries(m.pageTitles ?? {})) {
    if (path.includes(':') || out.has(path)) continue
    if ([...out.values()].some((f) => f.label === label)) continue
    out.set(path, { to: path, label })
  }
  return [...out.values()].map((f) => ({ ...f, moduleKey: m.key, moduleTitle: m.title }))
}

/** Pfad einer Funktion: relative Ziele unter dem Modul, absolute (beginnt mit «/») unverändert. */
export function functionPath(moduleKey: string, to: string): string {
  if (to.startsWith('/')) return to
  return `/${moduleKey}${to ? `/${to}` : ''}`
}

type FnModule = Pick<ModuleDescriptor, 'key' | 'title' | 'icon' | 'navItems' | 'pageTitles' | 'functions'>

const fnHit = (m: FnModule, f: FunctionEntry, rank = 0): SearchHit => ({
  key: `f:${m.key}:${f.to}`,
  group: f.kind === 'erfassen' ? 'erfassen' : 'funktionen',
  title: f.label,
  subtitle: m.title,
  icon: f.icon ?? m.icon,
  to: functionPath(m.key, f.to),
  rank,
})

export function functionHits(modules: FnModule[], q: string): SearchHit[] {
  const hits: SearchHit[] = []
  for (const m of modules) {
    for (const f of moduleFunctions(m)) {
      const r = textRank(q, f.label, f.keywords, m.title)
      // nur der Modulname passt: schwächer
      const own = textRank(q, f.label, f.keywords)
      if (r == null) continue
      hits.push(fnHit(m, f, own == null ? 3 : r))
    }
  }
  return hits
}

/** Ziffern der Nummer (Laufnummer oder Ohrmarke ohne CH/Punkte). */
const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')

/** Wie gut passt `q` zu einem Tier? Ziffern: Laufnummer genau/Anfang, Ohrmarke Ende (grosse Ziffern, bei Rindern ohne
 * Prüfziffer: earTagEndsWith)/enthalten; Buchstaben: Name. */
export function animalRank(q: string, a: Pick<AnimalRef, 'ear_tag' | 'lauf_nr' | 'name'> & { birth_date?: string | null }): number | null {
  const t = q.trim()
  if (!t) return null
  // Geburtsdatum (auch mit Name oder Nummer kombiniert): «12.3.2021», «12.3.», «3.2021»
  const parsed = parseAnimalQuery(t)
  if (parsed.dates.length > 0 || (parsed.words.length > 0 && parsed.number)) {
    if (!nameAndBirthMatch(parsed, { name: a.name, birth_date: a.birth_date ?? null })) return null
    if (!parsed.number) return 1
    const r = animalRank(parsed.number, a)
    return r == null ? null : r
  }
  const qd = digits(t)
  if (qd && qd.length === t.replace(/[\s.]/g, '').length) {
    const lauf = digits(a.lauf_nr)
    const ear = digits(animalKey(a.ear_tag) ?? a.ear_tag)
    if (lauf && lauf === qd) return 0
    if (qd.length >= 4 && earTagEndsWith(a.ear_tag, qd)) return qd.length >= 8 ? 0 : 1
    if (lauf.startsWith(qd)) return 1
    if (qd.length >= 4 && ear.includes(qd)) return 2
    return null
  }
  // Ohrmarke mit Buchstaben (CH…)
  const key = animalKey(t)
  if (key && key === animalKey(a.ear_tag)) return 0
  return textRank(t, a.name, a.lauf_nr)
}

// Tierlisten kurz zwischenspeichern: die Suche fragt bei jedem Tastendruck
let animalCache: { at: number; list: Promise<{ moduleKey: string; title: string; animals: AnimalRef[] }[]> } | null = null
export function clearSearchCache(): void {
  animalCache = null
}

function allAnimals(): Promise<{ moduleKey: string; title: string; animals: AnimalRef[] }[]> {
  if (!animalCache || Date.now() - animalCache.at > 60_000) {
    animalCache = {
      at: Date.now(),
      list: Promise.all(animalProviders().map(async ([moduleKey, p]) => ({ moduleKey, title: p.title, animals: await p.listAnimals().catch(() => []) }))),
    }
  }
  return animalCache.list
}

export async function animalHits(q: string): Promise<SearchHit[]> {
  const lists = await allAnimals()
  const providers = new Map(animalProviders())
  const several = lists.filter((l) => l.animals.length > 0).length > 1
  const hits: SearchHit[] = []
  for (const { moduleKey, title, animals } of lists) {
    const p = providers.get(moduleKey)
    for (const a of animals) {
      const rank = animalRank(q, a)
      if (rank == null) continue
      const link = p?.searchLinks?.(a)
      hits.push({
        key: `a:${moduleKey}:${a.id}`,
        group: 'tiere',
        title: animalText(a) || a.label,
        animal: { ear_tag: a.ear_tag, lauf_nr: a.lauf_nr, name: a.name },
        subtitle: [a.sex === 'm' ? '♂' : a.sex === 'w' ? '♀' : null, a.birth_date ? `geb. ${a.birth_date.slice(8, 10)}.${a.birth_date.slice(5, 7)}.${a.birth_date.slice(0, 4)}` : null, several ? title : null].filter(Boolean).join(' · '),
        icon: a.species === 'schafe' ? 'schaf' : 'kuh',
        to: link?.to ?? `/${moduleKey}`,
        actions: link?.actions,
        captures: p?.captureLinks ? () => p.captureLinks!(a) : undefined,
        rank,
      })
    }
  }
  return hits
}

/** Teile eines Begriffs: eine zusammenhängende Wortfolge als Tier, der Rest als Erfassung («101 behandlung»,
 * «behandlung 101», «berta klauen»). Höchstens 6 Wörter. */
export function animalTermSplits(q: string): { animal: string; rest: string }[] {
  const words = q.trim().split(/\s+/).filter(Boolean)
  if (words.length < 2 || words.length > 6) return []
  const out: { animal: string; rest: string }[] = []
  for (let i = 0; i < words.length; i++)
    for (let j = i + 1; j <= words.length; j++) {
      if (j - i === words.length) continue
      out.push({ animal: words.slice(i, j).join(' '), rest: [...words.slice(0, i), ...words.slice(j)].join(' ') })
    }
  return out
}

export interface AnimalCaptureSource {
  moduleKey: string
  /** Modulname (bei mehreren Tiermodulen im Untertitel) */
  title: string
  animals: AnimalRef[]
  captureLinks?: (a: AnimalRef) => SearchAction[] | Promise<SearchAction[]>
}

const animalTitle = (a: Pick<AnimalRef, 'ear_tag' | 'lauf_nr' | 'name' | 'label'>) => animalText(a) || a.label

/** Tier + Erfassung in einem Begriff: Treffer «Behandlung / Medikament · 101 Berta», die direkt in die Erfassung mit
 * vorgewähltem Tier führen. Nur die besten `maxAnimals` Tiere (von höchstens `maxTried` geprüften). */
export async function animalCaptureHits(q: string, sources: AnimalCaptureSource[], maxAnimals = 3, maxTried = 10): Promise<SearchHit[]> {
  const splits = animalTermSplits(q)
  if (splits.length === 0) return []
  const several = sources.filter((s) => s.animals.length > 0).length > 1
  // je Tier die Teilungen mit dem besten Rang
  const cands: { src: AnimalCaptureSource; a: AnimalRef; rank: number; rests: string[] }[] = []
  for (const src of sources) {
    if (!src.captureLinks) continue
    for (const a of src.animals) {
      let best: { rank: number; rests: string[] } | null = null
      for (const sp of splits) {
        const r = animalRank(sp.animal, a)
        if (r == null) continue
        if (!best || r < best.rank) best = { rank: r, rests: [sp.rest] }
        else if (r === best.rank) best.rests.push(sp.rest)
      }
      if (best) cands.push({ src, a, ...best })
    }
  }
  cands.sort((x, y) => x.rank - y.rank || animalTitle(x.a).localeCompare(animalTitle(y.a), 'de', { numeric: true }))
  const hits: SearchHit[] = []
  let found = 0
  for (const c of cands.slice(0, maxTried)) {
    if (found >= maxAnimals) break
    const links = await Promise.resolve(c.src.captureLinks!(c.a)).catch(() => [] as SearchAction[])
    const match = links.filter((l) => c.rests.some((rest) => textRank(rest, l.label, l.keywords) != null))
    if (match.length === 0) continue
    found++
    const t = animalTitle(c.a)
    for (const l of match)
      hits.push({
        key: `c:${c.src.moduleKey}:${c.a.id}:${l.to}:${l.label}`,
        group: 'erfassen',
        title: `${l.label} · ${t}`,
        subtitle: ['Erfassen für dieses Tier', several ? c.src.title : null].filter(Boolean).join(' · '),
        icon: l.icon,
        to: l.to,
        // zuoberst in «Erfassen», Reihenfolge der Tiere beibehalten
        rank: -1 + hits.length / 1000,
      })
  }
  return hits
}

/** Modul aus dem Pfad (erster Teil), z.B. «dairy_schafe» aus /dairy_schafe/geburt. */
export const moduleOfPath = (pathname: string) => pathname.split('/')[1] ?? ''

/** Zum Stöbern ohne Suchbegriff: alle Erfassungen bzw. Funktionen, je Modul, das Modul der aktuellen Seite zuerst. */
export function browseFunctions(modules: FnModule[], group: 'erfassen' | 'funktionen', currentKey = ''): { moduleKey: string; title: string; hits: SearchHit[] }[] {
  const out = modules
    .map((m) => ({ moduleKey: m.key, title: m.title, hits: moduleFunctions(m).map((f) => fnHit(m, f)).filter((h) => h.group === group) }))
    .filter((g) => g.hits.length > 0)
  const here = out.findIndex((g) => g.moduleKey === currentKey)
  if (here > 0) out.unshift(...out.splice(here, 1))
  return out
}

/** Kacheln «Erfassen» der Startansicht: die Haupt-Erfassungen (ohne Spielarten) des Moduls der aktuellen Seite, kürzlich
 * benutzte zuerst. Ausserhalb solcher Module: zuletzt benutzte Erfassungen, aufgefüllt mit denen des ersten Tiermoduls. */
export function startCaptures(modules: (FnModule & { group?: ModuleDescriptor['group'] })[], pathname: string, recent: Pick<RecentPage, 'path'>[], max = 8): SearchHit[] {
  const main = (m: FnModule) => moduleFunctions(m).filter((f) => f.kind === 'erfassen' && !f.variant).map((f) => fnHit(m, f))
  const base = (p: string) => p.split('?')[0]
  const recentIndex = (h: SearchHit) => {
    const i = recent.findIndex((r) => base(r.path) === base(h.to))
    return i < 0 ? Infinity : i
  }
  const here = modules.find((m) => m.key === moduleOfPath(pathname))
  const own = here ? main(here) : []
  if (own.length > 0) {
    // stabil sortieren: zuletzt benutzte zuerst, sonst Reihenfolge des Moduls
    return own
      .map((h, i) => ({ h, i, r: recentIndex(h) }))
      .sort((x, y) => x.r - y.r || x.i - y.i)
      .slice(0, max)
      .map((x) => x.h)
  }
  const all = modules.flatMap(main)
  const used = all.filter((h) => recentIndex(h) < Infinity).sort((x, y) => recentIndex(x) - recentIndex(y))
  const animalModule = modules.find((m) => m.group === 'tiere' && main(m).length > 0) ?? modules.find((m) => main(m).length > 0)
  const fill = animalModule ? main(animalModule) : []
  const seen = new Set<string>()
  return [...used, ...fill].filter((h) => !seen.has(h.key) && !!seen.add(h.key)).slice(0, max)
}

/** Tier + Erfassung über alle Tiermodule (animalCaptureHits mit den Tierlisten der Suche). */
async function captureComboHits(q: string): Promise<SearchHit[]> {
  if (animalTermSplits(q).length === 0) return []
  const lists = await allAnimals()
  const providers = new Map(animalProviders())
  return animalCaptureHits(
    q,
    lists.map((l) => {
      const p = providers.get(l.moduleKey)
      return { ...l, captureLinks: p?.captureLinks ? (a: AnimalRef) => p.captureLinks!(a) : undefined }
    }),
  )
}

const byRank = (a: SearchHit, b: SearchHit) => a.rank - b.rank || a.title.localeCompare(b.title, 'de', { numeric: true })

/** Wie byRank; bei gleichem Rang zuerst die Treffer des Moduls, in dem man gerade ist (z.B. «Behandlung» bei den
 * Milchschafen vor derselben Erfassung der Milchkühe). */
export function byRankHere(here: string | null | undefined): (a: SearchHit, b: SearchHit) => number {
  const own = (h: SearchHit) => (here && (h.to === `/${here}` || h.to.startsWith(`/${here}/`) || h.to.startsWith(`/${here}?`)) ? 0 : 1)
  return (a, b) => a.rank - b.rank || own(a) - own(b) || a.title.localeCompare(b.title, 'de', { numeric: true })
}

/** Alle Treffer, nach Gruppe in fester Reihenfolge, innerhalb nach Rang; `here` = Modul der aktuellen Seite. */
export async function searchAll(modules: ModuleDescriptor[], q: string, here?: string | null): Promise<{ group: SearchGroup; hits: SearchHit[] }[]> {
  if (!q.trim()) return []
  const parts = await Promise.all([
    animalHits(q).catch(() => []),
    captureComboHits(q).catch(() => []),
    Promise.resolve(functionHits(modules, q)),
    ...modules.filter((m) => m.search).map((m) => m.search!(q).catch(() => [] as SearchHit[])),
  ])
  const all = parts.flat()
  return (Object.keys(SEARCH_GROUPS) as SearchGroup[])
    .map((group) => ({ group, hits: all.filter((h) => h.group === group).sort(here ? byRankHere(here) : byRank) }))
    .filter((g) => g.hits.length > 0)
}

// ---- zuletzt geöffnet (für die leere Suche und «Mehr») ----

export interface RecentPage {
  /** Pfad mit Suchteil, z.B. /dairy_schafe/geburt */
  path: string
  title: string
  /** z.B. Modul («Milchschafe») */
  sub?: string
  icon?: string
  at: number
}

const RECENT_KEY = 'fmis_recent_pages'
const RECENT_MAX = 30

export function readRecent(): RecentPage[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as RecentPage[]
    return Array.isArray(v) ? v.filter((r) => r && typeof r.path === 'string' && typeof r.title === 'string') : []
  } catch {
    return []
  }
}

/** Seite oder Treffer als zuletzt benutzt merken (neueste zuerst, jeder Pfad einmal). */
export function recordRecent(page: Omit<RecentPage, 'at'>): void {
  try {
    const list = [{ ...page, at: Date.now() }, ...readRecent().filter((r) => r.path !== page.path)].slice(0, RECENT_MAX)
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {
    // ohne Speicher: nichts merken
  }
}

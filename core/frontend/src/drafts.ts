// Entwürfe von Eingabemasken (Anleitung: docs/entwuerfe.md). Ungespeicherte Eingaben überstehen damit den Wechsel
// des Registers, das Neuladen, einen Absturz und das Wegtippen am Handy: Die Maske legt ihre Eingabewerte verzögert in
// localStorage ab und bekommt sie beim nächsten Öffnen zurück. Hier nur Speicher und reine Logik ohne React (getestet in
// drafts.test.ts); den Hook dazu gibt es in useDraft.ts, die Leiste in DraftBar.tsx.
//
// Speicher: localStorage reicht – es sind kleine JSON-Objekte, Lesen geht synchron (die Maske ist beim ersten Zeichnen
// schon gefüllt), und FMIS läuft nur in einem Browser-Tab (dbLock.ts), es gibt also keinen Wettlauf zwischen Fenstern.
// Schlüssel: fmis_draft:<Nutzer-ID>:<Modul>:<Maske>[:<Objekt>]. Die Nutzer-ID kommt aus dem Anmelde-Token (wie
// wakeLock.ts), damit am gemeinsamen Gerät niemand den Entwurf eines anderen sieht. Die Instanz trennt der Browser
// selbst (localStorage gilt je Adresse); bekommt die Testumgebung einen neuen Datenstand, löscht instance.ts die
// Entwürfe mit der lokalen Datenbank, weil sie auf Zeilen verweisen können, die es nicht mehr gibt.

export const DRAFT_PREFIX = 'fmis_draft:'
/** Ältere Entwürfe gelten als vergessen und werden weggeräumt. */
export const DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000
/** So lange nach der letzten Änderung wird geschrieben (beim Verlassen sofort). */
export const DRAFT_DELAY_MS = 400

export interface StoredDraft<T> {
  /** Version der Maske: ändert die Maske ihre Felder, zählt sie hoch, und alte Entwürfe fallen weg */
  v: number
  /** zuletzt geändert, Zeit des Browsers (ms seit 1970) */
  at: number
  data: T
}

export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

/** Teil des Schlüssels für eine Maske: zuerst immer der Modul-Key (für den Punkt am Register), dann die Maske, wo
 * nötig das Objekt (z.B. die Bank der Milchwägung). Doppelpunkte im Objekt sind erlaubt, im Modul-Key nicht. */
export function draftScope(moduleKey: string, form: string, object?: string | null): string {
  return object ? `${moduleKey}:${form}:${object}` : `${moduleKey}:${form}`
}

/** Vollständiger Schlüssel in localStorage. Die Nutzer-ID ist codiert, damit ein Doppelpunkt darin nichts verschiebt. */
export function draftStorageKey(user: string, scope: string): string {
  return `${DRAFT_PREFIX}${encodeURIComponent(user)}:${scope}`
}

/** Gespeicherten Entwurf lesen: null bei kaputtem Inhalt, anderer Version oder wenn er abgelaufen ist. */
export function parseDraft<T>(raw: string | null | undefined, version: number, now: number): StoredDraft<T> | null {
  const d = parseAny(raw, now)
  return d && d.v === version ? (d as StoredDraft<T>) : null
}

function parseAny(raw: string | null | undefined, now: number): StoredDraft<unknown> | null {
  if (!raw) return null
  let d: unknown
  try {
    d = JSON.parse(raw)
  } catch {
    return null
  }
  if (!d || typeof d !== 'object') return null
  const { v, at, data } = d as Record<string, unknown>
  if (typeof v !== 'number' || typeof at !== 'number' || !Number.isFinite(at) || data === undefined) return null
  if (now - at > DRAFT_MAX_AGE_MS) return null
  return { v, at, data }
}

function draftKeys(storage: DraftStorage, prefix = DRAFT_PREFIX): string[] {
  const out: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i)
    if (k?.startsWith(prefix)) out.push(k)
  }
  return out
}

// ---- Änderungen melden (Punkt am Register) ----

const listeners = new Set<() => void>()

export function onDraftsChanged(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

function notify(): void {
  listeners.forEach((l) => l())
}

function remove(storage: DraftStorage, key: string): void {
  try {
    if (storage.getItem(key) == null) return
    storage.removeItem(key)
  } catch {
    return
  }
  notify()
}

/** Entwürfe einer Person löschen (bewusstes Abmelden); ohne Person alle (neuer Datenstand der Testumgebung). */
export function forgetDrafts(storage: DraftStorage, user?: string | null): void {
  const prefix = user ? `${DRAFT_PREFIX}${encodeURIComponent(user)}:` : DRAFT_PREFIX
  let keys: string[] = []
  try {
    keys = draftKeys(storage, prefix)
    for (const k of keys) storage.removeItem(k)
  } catch {
    // ohne Speicher gibt es auch keine Entwürfe
  }
  if (keys.length) notify()
}

/** Abgelaufene und kaputte Entwürfe aller Personen wegräumen (die Version kennt nur die Maske selbst). */
export function pruneDrafts(storage: DraftStorage, now: number): void {
  try {
    for (const k of draftKeys(storage)) if (!parseAny(storage.getItem(k), now)) storage.removeItem(k)
  } catch {
    // egal
  }
}

/** Modul-Keys, in denen die Person einen gültigen Entwurf hat (sortiert). */
export function draftModules(storage: DraftStorage, user: string, now: number): string[] {
  const prefix = `${DRAFT_PREFIX}${encodeURIComponent(user)}:`
  const out = new Set<string>()
  try {
    for (const k of draftKeys(storage, prefix)) {
      const moduleKey = k.slice(prefix.length).split(':')[0]
      if (moduleKey && parseAny(storage.getItem(k), now)) out.add(moduleKey)
    }
  } catch {
    // ohne Speicher keine
  }
  return [...out].sort()
}

/** «14:32» heute, «gestern 14:32», sonst «07.12. 14:32» (Ortszeit des Browsers). */
export function draftTimeText(at: number, now: number): string {
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const day = (t: Date) => `${t.getFullYear()}-${t.getMonth()}-${t.getDate()}`
  const today = new Date(now)
  if (day(d) === day(today)) return time
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (day(d) === day(yesterday)) return `gestern ${time}`
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}. ${time}`
}

// ---- Ablauf einer offenen Maske ----

export type DraftOpenResult<T> = { kind: 'none' } | { kind: 'restore' | 'parked'; at: number; data: T }

export interface DraftController<T> {
  /**
   * Maske geöffnet: gespeicherten Entwurf lesen. `current` ist der Ausgangszustand (leer oder vorbelegt); erst was davon
   * abweicht, wird gespeichert. Lehnt `accept` den Entwurf ab (er gehört z.B. zu einem anderen Tier als die
   * Vorbelegung), bleibt er unangetastet liegen («parked»), und die Eingabe wird nicht gesichert, bis entschieden ist.
   */
  open(current: T, accept?: (data: T) => boolean): DraftOpenResult<T>
  /** Neuer Stand der Eingabe: verzögert speichern; leer (isEmpty) löscht den Entwurf. */
  change(value: T): void
  /** Ausstehendes Speichern sofort erledigen (Seite verlassen, App im Hintergrund). */
  flush(): void
  /** Nach erfolgreichem Speichern: eigenen Entwurf löschen (ein liegengelassener fremder bleibt). */
  clear(): void
  /** «Verwerfen»: eigenen Entwurf löschen; die Maske setzt sich selbst auf leer. */
  discard(): void
  /** Liegengelassenen Entwurf übernehmen: ab jetzt ist er der eigene. */
  takeParked(): T | null
  /** Liegengelassenen Entwurf löschen und ab jetzt die aktuelle Eingabe sichern. */
  dropParked(): void
}

export function createDraftController<T>(o: {
  storage: DraftStorage | null
  key: string
  version: number
  isEmpty: (value: T) => boolean
  delay?: number
  now?: () => number
}): DraftController<T> {
  const now = o.now ?? Date.now
  const delay = o.delay ?? DRAFT_DELAY_MS
  let ready = false
  let lastSeen: string | null = null
  let latest: { value: T } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let parked: StoredDraft<T> | null = null

  const cancel = () => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  const removeStored = () => {
    if (o.storage) remove(o.storage, o.key)
  }
  const save = () => {
    cancel()
    if (!ready || !latest || !o.storage) return
    if (o.isEmpty(latest.value)) return removeStored()
    const entry: StoredDraft<T> = { v: o.version, at: now(), data: latest.value }
    try {
      const had = o.storage.getItem(o.key) != null
      o.storage.setItem(o.key, JSON.stringify(entry))
      if (!had) notify()
    } catch {
      // Speicher voll oder gesperrt: dann eben ohne Entwurf
    }
  }
  const schedule = () => {
    cancel()
    timer = setTimeout(save, delay)
  }

  return {
    open(current, accept) {
      cancel()
      parked = null
      latest = { value: current }
      let found: StoredDraft<T> | null = null
      if (o.storage) {
        try {
          const raw = o.storage.getItem(o.key)
          found = parseDraft<T>(raw, o.version, now())
          // andere Version, abgelaufen oder kaputt: weg damit, nie falsch einspielen
          if (raw != null && !found) removeStored()
        } catch {
          found = null
        }
      }
      if (found && accept && !accept(found.data)) {
        parked = found
        ready = false
        return { kind: 'parked', at: found.at, data: found.data }
      }
      ready = true
      lastSeen = JSON.stringify(found ? found.data : current)
      return found ? { kind: 'restore', at: found.at, data: found.data } : { kind: 'none' }
    },
    change(value) {
      latest = { value }
      if (!ready) return
      const json = JSON.stringify(value)
      if (json === lastSeen) return
      lastSeen = json
      schedule()
    },
    flush() {
      if (timer) save()
    },
    clear() {
      if (!ready) return
      cancel()
      removeStored()
    },
    discard() {
      if (!ready) return
      cancel()
      removeStored()
    },
    takeParked() {
      if (!parked) return null
      const d = parked
      parked = null
      ready = true
      lastSeen = JSON.stringify(d.data)
      latest = { value: d.data }
      return d.data
    },
    dropParked() {
      if (!parked) return
      parked = null
      removeStored()
      ready = true
      // was inzwischen eingegeben wurde, gleich sichern
      lastSeen = null
      if (latest) schedule()
    },
  }
}

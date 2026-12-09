// Hook zu drafts.ts: Eingaben einer Maske als Entwurf sichern und beim Öffnen wiederherstellen (docs/entwuerfe.md).
// Gespeichert wird 400 ms nach der letzten Änderung und sofort, wenn die Seite verlassen wird, die App in den
// Hintergrund geht (Handy) oder das Fenster zugeht.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { getToken, jwtSub } from './auth'
import { createDraftController, draftModules, draftStorageKey, onDraftsChanged, parseDraft, pruneDrafts, type DraftStorage } from './drafts'

function storage(): DraftStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Nutzer-ID aus dem Anmelde-Token (wie wakeLock.ts), nicht die E-Mail */
export const draftUser = (): string => jwtSub(getToken()) ?? 'gast'

let pruned = false

/** Liegt für die angemeldete Person unter `scope` ein gültiger Entwurf (diese Version, nicht abgelaufen)? Synchron,
 * z.B. um beim Öffnen gleich die Unter-Maske zu zeigen, in der der Entwurf liegt (Journal → Behandlung). */
export function hasDraft(scope: string | null, version: number): boolean {
  const s = scope ? storage() : null
  if (!s || !scope) return false
  try {
    return parseDraft(s.getItem(draftStorageKey(draftUser(), scope)), version, Date.now()) != null
  } catch {
    return false
  }
}

export interface UseDraftOptions<T> {
  /** draftScope(moduleKey, maske, objekt?); null = (noch) kein Entwurf, z.B. Objekt nicht geladen oder nur lesen */
  scope: string | null
  /** hochzählen, wenn sich die Form von `value` ändert: alte Entwürfe werden dann verworfen statt falsch eingespielt */
  version: number
  /** nur Eingabewerte, JSON-tauglich: nichts Abgeleitetes, keine Fotos/Blobs, keine Geheimnisse */
  value: T
  /** true = nichts eingegeben, was sich zu sichern lohnt (der Entwurf wird dann gelöscht) */
  isEmpty: (value: T) => boolean
  /** gespeicherte Werte in die Maske setzen (beim Öffnen und bei «Öffnen» eines liegengelassenen Entwurfs). `false`
   * zurückgeben, wenn nichts mehr davon gilt (z.B. inzwischen gespeichert): der Entwurf wird dann still gelöscht. */
  restore: (data: T) => void | boolean
  /** Maske leeren («Verwerfen») */
  reset: () => void
  /** false = Entwurf passt nicht zur Vorbelegung (anderes Tier): liegen lassen und in der Leiste anbieten */
  accept?: (data: T) => boolean
}

export interface Draft<T> {
  /** Zeit des wiederhergestellten Entwurfs, solange die Leiste steht */
  restoredAt: number | null
  /** liegengelassener Entwurf, der nicht zur Vorbelegung passt */
  parked: { at: number; data: T } | null
  /** Entwurf löschen und Maske leeren */
  discard: () => void
  /** Leiste ausblenden, Entwurf behalten */
  hideBar: () => void
  /** nach erfolgreichem Speichern aufrufen */
  clear: () => void
  /** liegengelassenen Entwurf in die Maske holen (ersetzt die Vorbelegung) */
  openParked: () => void
  /** liegengelassenen Entwurf löschen, die aktuelle Eingabe gilt */
  discardParked: () => void
}

export function useDraft<T>(o: UseDraftOptions<T>): Draft<T> {
  const opts = useRef(o)
  opts.current = o
  const key = o.scope ? draftStorageKey(draftUser(), o.scope) : null
  const ctl = useMemo(
    () => (key ? createDraftController<T>({ storage: storage(), key, version: o.version, isEmpty: (v) => opts.current.isEmpty(v) }) : null),
    [key, o.version],
  )
  const [restoredAt, setRestoredAt] = useState<number | null>(null)
  const [parked, setParked] = useState<{ at: number; data: T } | null>(null)

  // vor dem ersten Zeichnen: die Maske erscheint gleich mit dem Entwurf
  useLayoutEffect(() => {
    setRestoredAt(null)
    setParked(null)
    if (!ctl) return
    if (!pruned) {
      pruned = true
      const s = storage()
      if (s) pruneDrafts(s, Date.now())
    }
    const r = ctl.open(opts.current.value, opts.current.accept)
    if (r.kind === 'restore') {
      if (opts.current.restore(r.data) === false) ctl.discard()
      else setRestoredAt(r.at)
    } else if (r.kind === 'parked') {
      setParked({ at: r.at, data: r.data })
    }
    const flush = () => ctl.flush()
    const onVisibility = () => document.visibilityState === 'hidden' && ctl.flush()
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      // Seite verlassen (Register, Link, Zurück) oder anderes Objekt: sofort schreiben
      ctl.flush()
    }
  }, [ctl])

  const json = JSON.stringify(o.value)
  useEffect(() => {
    ctl?.change(opts.current.value)
  }, [ctl, json])

  return {
    restoredAt,
    parked,
    discard: () => {
      ctl?.discard()
      setRestoredAt(null)
      opts.current.reset()
    },
    hideBar: () => setRestoredAt(null),
    clear: () => {
      ctl?.clear()
      setRestoredAt(null)
    },
    openParked: () => {
      const data = ctl?.takeParked()
      setParked(null)
      if (data == null) return
      if (opts.current.restore(data) === false) ctl?.discard()
      else setRestoredAt(parked?.at ?? null)
    },
    discardParked: () => {
      ctl?.dropParked()
      setParked(null)
    },
  }
}

// ---- Punkt am Register (ModuleTabs.tsx) ----

function subscribe(cb: () => void): () => void {
  const off = onDraftsChanged(cb)
  window.addEventListener('storage', cb)
  return () => {
    off()
    window.removeEventListener('storage', cb)
  }
}

function snapshot(): string {
  const s = storage()
  return s ? draftModules(s, draftUser(), Date.now()).join(',') : ''
}

/** Modul-Keys, in denen die angemeldete Person einen Entwurf hat. */
export function useDraftModules(): ReadonlySet<string> {
  const s = useSyncExternalStore(subscribe, snapshot)
  return useMemo(() => new Set(s ? s.split(',') : []), [s])
}

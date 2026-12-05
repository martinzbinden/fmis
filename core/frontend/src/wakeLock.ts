// Bildschirm während der Benützung anlassen (je Person und Gerät einstellbar, Profil → «Bildschirm»).
//
// Solange die App sichtbar ist, hält sie `navigator.wakeLock.request('screen')`. Einstellung: «immer» (Vorgabe),
// nach 1/3/5/10 Minuten ohne Bedienung (dann gilt wieder die Zeit des Telefons) oder «aus». Jede Bedienung (Antippen,
// Taste, Lesegerät) holt die Sperre zurück und startet die Zeit neu. Stallmodus (stallMode.ts) und Tracking halten
// ihre eigene Sperre; hier wird nur die eigene freigegeben.

import { useEffect, useState, useSyncExternalStore } from 'react'
import { getToken, jwtSub } from './auth'
import { READER_FEEDBACK_EVENT } from './tagReader'

export type AwakeSetting = 'immer' | '1' | '3' | '5' | '10' | 'aus'

export const AWAKE_OPTIONS: { value: AwakeSetting; label: string }[] = [
  { value: 'immer', label: 'immer' },
  { value: '1', label: 'nach 1 Minute' },
  { value: '3', label: 'nach 3 Minuten' },
  { value: '5', label: 'nach 5 Minuten' },
  { value: '10', label: 'nach 10 Minuten' },
  { value: 'aus', label: 'aus (Telefon entscheidet)' },
]

export const DEFAULT_AWAKE: AwakeSetting = 'immer'

export function isAwakeSetting(v: unknown): v is AwakeSetting {
  return AWAKE_OPTIONS.some((o) => o.value === v)
}

/** Wartezeit ohne Bedienung in ms; null = nie (immer), 0 = gar nicht halten (aus). */
export function idleLimitMs(s: AwakeSetting): number | null {
  if (s === 'immer') return null
  if (s === 'aus') return 0
  return Number(s) * 60_000
}

/** Bedienungen näher beieinander als so lang zählen als eine (Antippen löst viele Ereignisse aus). */
export const INTERACTION_THROTTLE_MS = 1000

export interface AwakeController {
  /** Bedienung (Antippen, Taste, Lesegerät) */
  interaction(): void
  setSetting(s: AwakeSetting): void
  /** App sichtbar oder im Hintergrund */
  setVisible(v: boolean): void
  stop(): void
}

/** Entscheidet, wann die Sperre gehalten wird; `hold(true/false)` setzt oder löst sie. Rein (nur Zeitgeber), mit
 * Fake-Timern testbar. Ruft `hold` nur bei einer Änderung. */
export function createAwakeController(setting: AwakeSetting, hold: (on: boolean) => void, visible = true): AwakeController {
  let current = setting
  let vis = visible
  let idle = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastInteraction = -Infinity
  let held: boolean | null = null

  const apply = () => {
    const want = vis && !idle && current !== 'aus'
    if (want !== held) {
      held = want
      hold(want)
    }
  }
  const restart = () => {
    if (timer) clearTimeout(timer)
    timer = null
    const ms = idleLimitMs(current)
    if (ms && ms > 0) {
      timer = setTimeout(() => {
        timer = null
        idle = true
        apply()
      }, ms)
    }
  }
  restart()
  apply()

  return {
    interaction() {
      const now = Date.now()
      if (now - lastInteraction < INTERACTION_THROTTLE_MS) return
      lastInteraction = now
      idle = false
      restart()
      apply()
    },
    setSetting(s) {
      current = s
      idle = false
      restart()
      apply()
    },
    setVisible(v) {
      vis = v
      // wieder sichtbar: zählt wie eine Bedienung
      if (v) {
        idle = false
        restart()
      }
      apply()
    },
    stop() {
      if (timer) clearTimeout(timer)
      timer = null
      if (held) hold(false)
      held = false
    },
  }
}

// ---- Einstellung (je Person, auf diesem Gerät) ----

const EVENT = 'fmis-awake-setting'
// Schlüssel mit der Nutzer-ID aus dem Anmelde-Token (nicht mit der E-Mail)
const keyFor = (): string => `fmis_awake_${jwtSub(getToken()) ?? 'gast'}`

export function getAwakeSetting(): AwakeSetting {
  try {
    const v = localStorage.getItem(keyFor())
    return isAwakeSetting(v) ? v : DEFAULT_AWAKE
  } catch {
    return DEFAULT_AWAKE
  }
}

export function setAwakeSetting(s: AwakeSetting): void {
  try {
    if (s === DEFAULT_AWAKE) localStorage.removeItem(keyFor())
    else localStorage.setItem(keyFor(), s)
  } catch {
    // ohne Speicher: gilt bis zum Neuladen nicht
  }
  window.dispatchEvent(new Event(EVENT))
}

const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb)
  return () => {
    window.removeEventListener(EVENT, cb)
    window.removeEventListener('storage', cb)
  }
}

export function useAwakeSetting(): AwakeSetting {
  return useSyncExternalStore(subscribe, getAwakeSetting)
}

// ---- Sperre des Browsers ----

type Sentinel = { release(): Promise<void>; released?: boolean }

/** Eigene Sperre dieser Datei (unabhängig von stallMode.ts und Tracking). */
function createHolder() {
  let sentinel: Sentinel | null = null
  let wanted = false
  const acquire = async () => {
    if (!wanted || (sentinel && !sentinel.released)) return
    try {
      const wl = (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<Sentinel> } }).wakeLock
      if (!wl || document.visibilityState !== 'visible') return
      const s = await wl.request('screen')
      if (wanted) sentinel = s
      else void s.release().catch(() => undefined)
    } catch {
      // nicht erlaubt (Energiesparmodus) oder nicht unterstützt: Bildschirm geht wie gewohnt aus
    }
  }
  return {
    set(on: boolean) {
      wanted = on
      if (on) void acquire()
      else {
        void sentinel?.release().catch(() => undefined)
        sentinel = null
      }
    },
    /** nach Rückkehr in den Vordergrund neu holen (der Browser gibt die Sperre im Hintergrund frei) */
    reacquire: acquire,
  }
}

const INTERACTION_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const
/** Ereignis, das ein Lesegerät-Scan auslösen darf (window.dispatchEvent(new Event(AWAKE_POKE_EVENT))). */
export const AWAKE_POKE_EVENT = 'fmis-awake-poke'

/** Einmal im Layout (nur angemeldet): hält den Bildschirm gemäss Einstellung. */
export function useAppWakeLock(enabled = true): void {
  const setting = useAwakeSetting()
  // Einstellung ändert sich, ohne die Sperre neu aufzubauen: Controller lebt, Einstellung wird nachgeführt
  const [ctl, setCtl] = useState<AwakeController | null>(null)
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return
    const holder = createHolder()
    const c = createAwakeController(getAwakeSetting(), holder.set, document.visibilityState === 'visible')
    const poke = () => c.interaction()
    const vis = () => {
      c.setVisible(document.visibilityState === 'visible')
      if (document.visibilityState === 'visible') void holder.reacquire()
    }
    for (const e of INTERACTION_EVENTS) window.addEventListener(e, poke, { passive: true, capture: true })
    window.addEventListener(AWAKE_POKE_EVENT, poke)
    // Lesegerät: jede Lesung zählt als Bedienung
    window.addEventListener(READER_FEEDBACK_EVENT, poke)
    document.addEventListener('visibilitychange', vis)
    setCtl(c)
    return () => {
      for (const e of INTERACTION_EVENTS) window.removeEventListener(e, poke, { capture: true })
      window.removeEventListener(AWAKE_POKE_EVENT, poke)
      window.removeEventListener(READER_FEEDBACK_EVENT, poke)
      document.removeEventListener('visibilitychange', vis)
      c.stop()
      setCtl(null)
    }
  }, [enabled])
  useEffect(() => {
    ctl?.setSetting(setting)
  }, [ctl, setting])
}

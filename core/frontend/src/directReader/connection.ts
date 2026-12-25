// Direkte Verbindung zum Lesegerät, ohne Server: EINE für die ganze App (das Gerät lässt nur eine zu). Sie liegt auf
// Modul-Ebene und überlebt den Wechsel der Seite.
//
// - Offen gehalten wird sie, solange jemand zuhört (`onRead`: Maske mit «Leser ein») oder ein Abruf läuft. Danach bleibt
//   sie noch IDLE_MS stehen, damit die nächste Maske ohne neues Verbinden weitermacht, und wird dann getrennt.
// - Bricht sie ab, während jemand zuhört, wird sie mit wachsender Pause neu aufgebaut, bei wieder sichtbarer Seite sofort.
// - Alle KEEPALIVE_MS eine Anfrage: bleiben zwei Antworten aus, gilt die Verbindung als tot.
// - Lesungen gehen nur an die Maske, die zuletzt eingeschaltet wurde: sonst nähme die Suche über einem Formular dem
//   Formular im Hintergrund ein Tier hinein.

import { useSyncExternalStore } from 'react'
import type { DeviceGroup, FetchedGroup, FetchedTag } from '../readerGroups'
import { getReaderWay, subscribeReaderWay, type DirectWay, type ReaderWay } from './choice'
import { fetchGroupList, fetchGroupTags, fetchRecent, ReaderSession, type SendCommand } from './protocol'
import { bluetoothSource, helperSource, NeedsPersonError, type OpenTransport, type Transport, type TransportSource } from './transports'

export type DirectPhase = 'off' | 'connecting' | 'ready' | 'error'

export interface DirectState {
  phase: DirectPhase
  /** Weg der Verbindung (null: noch nie verbunden) */
  way: DirectWay | null
  /** deutsche Meldung für die Anzeige, null bei «off» */
  message: string | null
  /** bei «error»: es folgt von selbst ein neuer Versuch */
  retrying: boolean
}

export interface DirectConnection {
  /** vorab nachsehen, welche Geräte der Browser kennt; beim Erscheinen einer Maske oder des Dialogs aufrufen */
  prepare(): void
  /** Verbinden (Weg aus choice.ts). Direkt im Antippen aufrufen, vor jedem `await`: der Browser zeigt die
   * Geräteauswahl sonst nicht. Steht die Verbindung, passiert nichts. `choose`: Gerät neu auswählen.
   * Wirft beim ersten misslungenen Versuch; hört jemand zu, geht es im Hintergrund trotzdem weiter. */
  connect(opts?: { choose?: boolean }): Promise<void>
  disconnect(): Promise<void>
  getState(): DirectState
  /** meldet jeden Zustandswechsel */
  subscribe(cb: () => void): () => void
  /** Live-Lesungen bekommen und die Verbindung halten. Nur einer hört zu: `onTaken` meldet, dass ein anderer übernommen
   * hat. Verbindet nicht selbst. */
  onRead(cb: (read: FetchedTag) => void, onTaken?: () => void): () => void
  /** wie loadRecentReads */
  readRecent(): Promise<{ group: DeviceGroup | null; tags: FetchedTag[] }>
  /** wie loadReaderGroups */
  readGroups(): Promise<DeviceGroup[]>
  /** wie loadGroupReads */
  readGroupTags(groupIds: string[]): Promise<{ groups: FetchedGroup[]; missing: string[] }>
}

export const RETRY_MS = [2_000, 5_000, 10_000, 20_000]
export const KEEPALIVE_MS = 20_000
/** nach einer ausgebliebenen Antwort nicht nochmals so lange warten */
const RECHECK_MS = 5_000
export const IDLE_MS = 5 * 60_000

export const READY_TEXT = 'Bereit: Ohrmarke lesen'
const OFF: DirectState = { phase: 'off', way: null, message: null, retrying: false }

export interface ConnectionDeps {
  sources: Record<DirectWay, TransportSource>
  getWay: () => ReaderWay
  subscribeWay: (cb: () => void) => unknown
  /** ruft `cb` auf, wenn die Seite wieder sichtbar wird */
  onVisible: (cb: () => void) => unknown
}

/** Ein Verbindungsversuch und, wenn er gelingt, die Verbindung */
interface Attempt {
  way: DirectWay
  /** erfüllt, sobald das Gerät geantwortet hat */
  done: Promise<void>
  abort: AbortController
  transport: Transport | null
  session: ReaderSession
}

const asError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)))

export function createDirectConnection({ sources, getWay, subscribeWay, onVisible }: ConnectionDeps): DirectConnection {
  let state = OFF
  const listeners = new Set<() => void>()
  /** laufender oder fertiger Versuch; alles, was zu einem älteren gehört, zählt nicht mehr */
  let attempt: Attempt | null = null
  /** die vorige Verbindung ist ganz geschlossen: erst dann eine neue öffnen */
  let closed: Promise<void> = Promise.resolve()
  let failures = 0
  /** der letzte Fehler braucht eine Person (nicht von selbst wiederholen) */
  let finalError = false
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let pingTimer: ReturnType<typeof setTimeout> | undefined
  const holders = new Set<symbol>()
  let reader: { cb: (read: FetchedTag) => void; taken: () => void } | null = null

  function setState(next: DirectState): void {
    if (next.phase === state.phase && next.way === state.way && next.message === state.message && next.retrying === state.retrying) return
    state = next
    ;[...listeners].forEach((l) => l())
  }

  /** Versuch oder Verbindung beenden, ohne den Zustand zu ändern. */
  function drop(reason: Error): void {
    clearTimeout(retryTimer)
    retryTimer = undefined
    clearTimeout(pingTimer)
    const old = attempt
    attempt = null
    if (!old) return
    old.abort.abort()
    old.session.fail(reason)
    const { transport } = old
    if (transport) closed = closed.then(() => transport.close())
  }

  /** Niemand braucht die Verbindung mehr: nach einer Weile trennen. */
  function watchIdle(): void {
    clearTimeout(idleTimer)
    idleTimer = undefined
    if (!holders.size && attempt) idleTimer = setTimeout(() => void disconnect(), IDLE_MS)
  }

  function hold(): () => void {
    const me = Symbol('leser')
    holders.add(me)
    watchIdle()
    // der Versuch aus demselben Antippen ist schon gescheitert, bevor die Maske zuhörte
    if (state.phase === 'error' && !state.retrying && !attempt && !finalError) retryLater(state.message ?? '')
    return () => {
      if (!holders.delete(me) || holders.size) return
      if (state.phase === 'error') {
        clearTimeout(retryTimer)
        retryTimer = undefined
        setState(OFF)
      }
      watchIdle()
    }
  }
  function retryLater(reason: string): void {
    const wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]
    failures++
    setState({ phase: 'error', way: state.way, message: `${reason} – neuer Versuch in ${wait / 1000} s`, retrying: true })
    clearTimeout(retryTimer)
    retryTimer = setTimeout(retryNow, wait)
  }

  function retryNow(): void {
    clearTimeout(retryTimer)
    retryTimer = undefined
    const way = getWay()
    if (attempt || !holders.size || way === 'server') return
    start(way, sources[way].pick({ gesture: false })).catch(() => undefined)
  }

  function failed(e: Error): void {
    finalError = e instanceof NeedsPersonError
    if (holders.size && !finalError) retryLater(e.message)
    else setState({ phase: 'error', way: state.way, message: e.message, retrying: false })
  }

  function start(way: DirectWay, picked: Promise<OpenTransport>): Promise<void> {
    drop(new Error('Neu verbunden'))
    const abort = new AbortController()
    const session: ReaderSession = new ReaderSession(
      (bytes) => (me.transport ? me.transport.send(bytes) : Promise.reject(new Error('Keine Verbindung zum Lesegerät'))),
      (read) => {
        if (attempt === me) reader?.cb(read)
      },
    )
    const me: Attempt = { way, abort, session, transport: null, done: Promise.resolve() }
    attempt = me
    finalError = false
    setState({ phase: 'connecting', way, message: 'Verbinde mit dem Lesegerät …', retrying: false })

    /** Ende dieses Versuchs bzw. dieser Verbindung durch einen Fehler (nicht durch Trennen) */
    const end = (e: Error) => {
      if (attempt !== me) return
      drop(e)
      failed(e)
    }
    const run = async () => {
      let lost: Error | null = null
      const open = await picked
      await closed
      if (attempt !== me) throw new Error('Abgebrochen')
      const timer = setTimeout(() => abort.abort(), sources[way].openTimeoutMs)
      try {
        me.transport = await open(
          {
            onBytes: (bytes) => session.push(bytes),
            onClose: (reason) => {
              lost = reason
              session.fail(reason)
              // während des Aufbaus meldet es die Anfrage unten
              if (state.phase === 'ready') end(reason)
            },
          },
          abort.signal,
        )
      } catch (e) {
        if (attempt === me && abort.signal.aborted) throw new Error(`Lesegerät nicht erreichbar (keine Verbindung innert ${sources[way].openTimeoutMs / 1000} s)`)
        throw e
      } finally {
        clearTimeout(timer)
      }
      if (attempt !== me) {
        const { transport } = me
        closed = closed.then(() => transport.close())
        throw new Error('Abgebrochen')
      }
      // offen heisst noch nicht verbunden: erst die Antwort des Geräts zählt
      await session.send('XGMEMINFO')
      if (lost) throw lost
      if (attempt !== me) throw new Error('Abgebrochen')
      failures = 0
      setState({ phase: 'ready', way, message: READY_TEXT, retrying: false })
      ping(me, KEEPALIVE_MS, 0)
      watchIdle()
    }
    me.done = run().catch((e: unknown) => {
      end(asError(e))
      throw e
    })
    me.done.catch(() => undefined) // Fehler steht auch im Zustand
    return me.done
  }

  /** Nach `wait` nachfragen, ob das Gerät noch da ist. */
  function ping(me: Attempt, wait: number, missed: number): void {
    clearTimeout(pingTimer)
    pingTimer = setTimeout(() => {
      // läuft gerade ein Abruf, prüft der die Verbindung selbst
      if (me.session.busy) return ping(me, KEEPALIVE_MS, missed)
      const before = me.session.received
      me.session.send('XGMEMINFO').then(
        () => attempt === me && ping(me, KEEPALIVE_MS, 0),
        () => {
          if (attempt !== me) return
          // eine Lesung in der Zwischenzeit ist auch ein Lebenszeichen
          const count = me.session.received > before ? 0 : missed + 1
          if (count < 2) return ping(me, RECHECK_MS, count)
          const e = new Error('Das Lesegerät antwortet nicht mehr')
          drop(e)
          failed(e)
        },
      )
    }, wait)
  }

  function connect({ choose = false } = {}): Promise<void> {
    const way = getWay()
    if (way === 'server') return Promise.reject(new Error('Kein direkter Weg zum Lesegerät gewählt'))
    if (!choose && attempt?.way === way) return attempt.done
    // sofort, solange das Antippen gilt; vor allem anderen
    const picked = sources[way].pick({ gesture: true, choose })
    failures = 0
    if (!choose || !attempt) return start(way, picked)
    // anderes Gerät wählen: die bestehende Verbindung erst ablösen, wenn wirklich eines gewählt ist
    return picked.then((open) => start(way, Promise.resolve(open)))
  }

  async function disconnect(): Promise<void> {
    clearTimeout(idleTimer)
    idleTimer = undefined
    failures = 0
    drop(new Error('Verbindung zum Lesegerät getrennt'))
    setState(OFF)
    await closed
  }

  /** Abruf: verbindet bei Bedarf und hält die Verbindung so lange. */
  async function fetchWith<T>(job: (send: SendCommand) => Promise<T>): Promise<T> {
    const connected = connect()
    const release = hold()
    try {
      await connected
      if (!attempt) throw new Error('Verbindung zum Lesegerät getrennt')
      return await job(attempt.session.send)
    } finally {
      release()
    }
  }

  subscribeWay(() => {
    const way = state.way
    if (state.phase !== 'off' && way !== getWay()) void disconnect()
  })
  onVisible(() => {
    if (retryTimer !== undefined) retryNow()
    else if (attempt && state.phase === 'ready') ping(attempt, 0, 0)
  })

  return {
    prepare() {
      const way = getWay()
      if (way !== 'server') sources[way].prepare()
    },
    connect,
    disconnect,
    getState: () => state,
    subscribe(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    onRead(cb, onTaken) {
      const release = hold()
      const before = reader
      const me = { cb, taken: () => (release(), onTaken?.()) }
      reader = me
      before?.taken()
      return () => {
        if (reader === me) reader = null
        release()
      }
    },
    readRecent: () => fetchWith(fetchRecent),
    readGroups: () => fetchWith(fetchGroupList),
    readGroupTags: (groupIds) => fetchWith((send) => fetchGroupTags(send, groupIds)),
  }
}

/** Die Verbindung der App. */
export const directReader: DirectConnection = createDirectConnection({
  sources: { bluetooth: bluetoothSource(), wlan: helperSource() },
  getWay: getReaderWay,
  subscribeWay: subscribeReaderWay,
  onVisible: (cb) => {
    if (typeof document === 'undefined') return
    document.addEventListener?.('visibilitychange', () => {
      if (document.visibilityState === 'visible') cb()
    })
  },
})

export function useDirectState(): DirectState {
  return useSyncExternalStore(directReader.subscribe, directReader.getState)
}

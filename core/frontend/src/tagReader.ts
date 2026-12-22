import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { API_URL, getToken } from './auth'
import { animalKey } from './earTag'
import { feedReads, feedSummary, groupName, loadGroupReads, loadReaderGroups, loadRecentReads, retryBusy, toTagRead, type DeviceGroup, type FeedResult, type FetchedTag, type ReadOutcome } from './readerGroups'
import { errorText } from './toast'
import { useKeepAwake } from './stallMode'

// Zentrale Leser-Funktion (APR600 über den Server, core/backend/fmis_core/reader_scan.py)
// für alle Stellen, an denen Tiernummern eingegeben werden. Das Formular bekommt jede
// Lesung über onRead und entscheidet selbst, was damit passiert (Tier wählen, in eine
// Liste aufnehmen, Ohrmarke eintragen). Darstellung: TagReaderButton.tsx.
//
// Doppelte Lesungen:
// - Das Gerät meldet dieselbe Marke beim Festhalten mehrmals → innert BOUNCE_MS still verworfen.
// - Ob eine Lesung im Zusammenhang doppelt ist (schon in der Liste, im Durchgang schon
//   erfasst), sagt das Formular über `duplicate` — so zählt ein Tier, das wieder aus der
//   Liste gelöscht wurde, beim nächsten Lesen wieder. Orte ohne eigene Liste können mit
//   `rememberSeen` den Leser selbst merken lassen; ein Wechsel von `context` (neue Gruppe,
//   neuer Durchgang) setzt dieses Gedächtnis zurück.
// - Ignorierte Lesungen lassen sich einzeln «trotzdem übernehmen», oder für die Sitzung
//   «Doppelte zulassen».
//
// Aus dem Speicher des Geräts (readerGroups.ts): «Neuste lesen» (`fetchNewest`) und, in Masken für mehrere Tiere
// (`multi`), «Gruppe lesen» (`loadGroups`/`fetchGroups`). Jede geholte Lesung geht denselben Weg wie eine Live-Lesung.
// Das Gerät lässt nur eine Verbindung zu: ein laufender Live-Leser wird dafür ausgeschaltet und bleibt aus.

export interface TagRead {
  /** Rohform vom Gerät, z.B. CH000900000103 */
  tag: string
  /** anzeigbare Ohrmarke (bei Schafen die TVD-Kurzform CH90000210) */
  earTag: string
  /** Vergleichsschlüssel wie animalKey(animals.ear_tag) */
  key: string | null
}

/** Ereignis mit der letzten Leser-Meldung (detail: ReaderFeedback & { reads }) für die Sperre im Stallmodus */
export const READER_FEEDBACK_EVENT = 'fmis-reader-feedback'

export type ReaderTone = 'ok' | 'warn' | 'error'
export interface ReaderFeedback {
  text: string
  tone?: ReaderTone
}

export interface TagReaderOptions {
  /** Modul der Seite (bestimmt das Lesegerät); leer = kein Leser an dieser Stelle */
  moduleKey: string
  /** Lesung verarbeiten. Rückgabe = Meldung im Leser-Feld (Text = ok). */
  onRead: (read: TagRead, info: { forced: boolean }) => ReaderFeedback | string | void
  /** Grund, falls die Lesung im aktuellen Zusammenhang doppelt ist (sonst null). */
  duplicate?: (read: TagRead) => string | null | undefined | false
  /** Wechselt der Zusammenhang, vergisst der Leser die schon gelesenen Marken. */
  context?: string
  /** Gelesene Marken selbst merken (für Orte ohne eigene Liste). */
  rememberSeen?: boolean
  /** Die Maske nimmt mehrere Tiere: «Neuste lesen» gibt alle letzten Lesungen (sonst nur die allerletzte), dazu «Gruppe lesen». */
  multi?: boolean
}

export type ReaderPhase = 'off' | 'connecting' | 'ready' | 'error'

export interface TagReader {
  available: boolean
  on: boolean
  setOn: (on: boolean) => void
  phase: ReaderPhase
  /** Leser-Meldung (Verbindung) bzw. Ergebnis der letzten Lesung */
  message: ReaderFeedback | null
  reads: number
  ignored: { read: TagRead; reason: string } | null
  /** zuletzt ignorierte Lesung doch übernehmen */
  takeIgnored: () => void
  allowDuplicates: boolean
  setAllowDuplicates: (v: boolean) => void
  /** Maske für mehrere Tiere (Option `multi`) */
  multi: boolean
  /** ein Abruf aus dem Gerätespeicher läuft */
  fetching: boolean
  /** letzte Lesungen vom Gerät holen; Ergebnis oder Fehler steht in `message` */
  fetchNewest: () => Promise<void>
  /** Gruppen auf dem Gerät (die letzte ist die neueste); wirft bei Gerätefehlern */
  loadGroups: () => Promise<DeviceGroup[]>
  /** gewählte Gruppen holen und jede Lesung ans Formular geben; wirft bei Gerätefehlern */
  fetchGroups: (groupIds: string[]) => Promise<GroupsResult>
}

export interface GroupsResult extends FeedResult {
  /** Zusammenfassung, dieselbe wie in `message` */
  summary: ReaderFeedback
}

const BOUNCE_MS = 5000
/** so oft auf das Freigeben des Geräts warten, wenn der Live-Leser eben noch lief (je 0,7 s) */
const RELEASE_RETRIES = 8
const STOPPED_TEXT = 'Live-Lesen ist jetzt aus, bei Bedarf «📡 Leser» wieder einschalten'

const availability = new Map<string, Promise<boolean>>()
function readerAvailable(moduleKey: string): Promise<boolean> {
  let p = availability.get(moduleKey)
  if (!p) {
    p = fetch(`${API_URL}/core/reader/status?module=${encodeURIComponent(moduleKey)}`, { headers: { Authorization: `Bearer ${getToken()}` } })
      .then((r) => (r.ok ? (r.json() as Promise<{ enabled: boolean }>) : { enabled: false }))
      .then((r) => r.enabled)
      .catch(() => {
        availability.delete(moduleKey) // offline: beim nächsten Mal neu fragen
        return false
      })
    availability.set(moduleKey, p)
  }
  return p
}

/** Lange Ohrmarke vom Gerät («CH» + 12 Ziffern, auch aus gespeicherten Datenpools) → Ohrmarke wie in der
 * App: bei Schafen «CH» + 8 Ziffern (Gerät liefert 4 Nullen davor bzw. die Langform «CH113…» mit Prüfziffer),
 * alles andere unverändert. Gegenstück zu agrident.py:reader_tag_candidates (Live-Lesungen). */
export function readerTagToEarTag(long: string): string {
  const padded = /^CH0000(\d{8})$/.exec(long)
  if (padded) return `CH${padded[1]}`
  const sheep = /^CH113(\d{8})\d$/.exec(long)
  if (sheep) return `CH${sheep[1]}`
  return long
}

/** Ohrmarke wie in der App → 15-stellige ISO-Nummer fürs Lesegerät (Ländercode 756 + 12 Ziffern), wie AgriLink sie in
 * Link-Listen liest. Schafe: «CH» + 8 Ziffern → vier Nullen davor; Rinder: «CH» + 12 Ziffern. Sonst null. */
export function earTagToReaderIso(earTag: string): string | null {
  const key = animalKey(earTag)
  if (!key) return null
  const sheep = /^CH(\d{8})$/.exec(key)
  if (sheep) return `7560000${sheep[1]}`
  const long = /^CH(\d{12})$/.exec(key)
  return long ? `756${long[1]}` : null
}

/** Lesung → Tier aus einer Liste (Vergleich über animalKey, Kurz- und Langform). */
export function matchRead<T extends { ear_tag: string }>(read: Pick<TagRead, 'key'>, animals: readonly T[]): T | undefined {
  if (!read.key) return undefined
  return animals.find((a) => animalKey(a.ear_tag) === read.key)
}

/** Ziffern, die auf der Marke stehen (Schafe 8, Rinder 9) — z.B. für Nummernfelder. */
export function readDigits(read: Pick<TagRead, 'earTag'>): string {
  const key = animalKey(read.earTag) ?? read.earTag
  const cattle = /^CH120(\d{9})$/.exec(key)
  if (cattle) return cattle[1]
  return key.replace(/\D/g, '')
}

function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    // ohne Vibration
  }
}

export function useTagReader(opts: TagReaderOptions): TagReader {
  const { moduleKey, context, rememberSeen = false } = opts
  const [available, setAvailable] = useState(false)
  const [on, setOn] = useState(false)
  const [phase, setPhase] = useState<ReaderPhase>('off')
  const [message, setMessage] = useState<ReaderFeedback | null>(null)
  const [reads, setReads] = useState(0)
  const [ignored, setIgnored] = useState<{ read: TagRead; reason: string } | null>(null)
  const [allowDuplicates, setAllowDuplicates] = useState(false)

  const optsRef = useRef(opts)
  optsRef.current = opts
  const allowRef = useRef(allowDuplicates)
  allowRef.current = allowDuplicates
  const seen = useRef(new Set<string>())
  const lastRaw = useRef<{ tag: string; at: number } | null>(null)
  const [fetching, setFetching] = useState(false)
  const busy = useRef(false)
  const onRef = useRef(on)
  onRef.current = on
  /** ein Abruf hat den Live-Leser ausgeschaltet (bis jemand ihn wieder bedient) */
  const stopped = useRef(false)
  const listing = useRef<Promise<DeviceGroup[]> | null>(null)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    if (!moduleKey) return // Leser an dieser Stelle nicht vorgesehen
    void readerAvailable(moduleKey).then((ok) => alive && setAvailable(ok))
    return () => {
      alive = false
    }
  }, [moduleKey])

  useEffect(() => {
    seen.current = new Set()
    setIgnored(null)
  }, [context])

  /** Lesung ans Formular geben. `quiet`: Teil eines Abrufs mit eigener Zusammenfassung (ohne Meldung und Vibration). */
  const deliver = useCallback((read: TagRead, forced: boolean, quiet = false): ReaderFeedback => {
    const result = optsRef.current.onRead(read, { forced })
    if (rememberSeen && read.key) seen.current.add(read.key)
    setIgnored(null)
    setReads((n) => n + 1)
    const fb: ReaderFeedback = typeof result === 'string' ? { text: result, tone: 'ok' } : (result ?? { text: `Gelesen: ${read.earTag}`, tone: 'ok' })
    if (!quiet) {
      setMessage(fb)
      vibrate(fb.tone === 'error' ? [40, 80, 40] : 60)
    }
    return fb
  }, [rememberSeen])

  /** Lesung prüfen (doppelt?) und abgeben — gemeinsamer Weg für Live-Lesungen und Abrufe. */
  const accept = useCallback((read: TagRead, quiet = false): ReadOutcome => {
    if (!allowRef.current) {
      const reason = optsRef.current.duplicate?.(read) || (rememberSeen && read.key && seen.current.has(read.key) ? 'schon gelesen' : null)
      if (reason) {
        if (!quiet) {
          setIgnored({ read, reason })
          setMessage({ text: `${read.earTag}: ${reason} – ignoriert`, tone: 'warn' })
          vibrate([40, 80, 40])
        }
        return { kind: 'duplicate', text: reason }
      }
    }
    const fb = deliver(read, false, quiet)
    return { kind: fb.tone === 'error' ? 'rejected' : 'taken', text: fb.text }
  }, [deliver, rememberSeen])

  const handle = useCallback((read: TagRead) => {
    const now = Date.now()
    if (lastRaw.current && lastRaw.current.tag === read.tag && now - lastRaw.current.at < BOUNCE_MS) return
    lastRaw.current = { tag: read.tag, at: now }
    accept(read)
  }, [accept])

  useEffect(() => {
    if (!on) {
      setPhase((p) => (p === 'error' ? p : 'off'))
      return
    }
    const controller = new AbortController()
    setPhase('connecting')
    setMessage({ text: 'Verbinde mit dem Lesegerät …', tone: 'ok' })
    ;(async () => {
      try {
        const res = await fetch(`${API_URL}/core/reader/scan?module=${encodeURIComponent(moduleKey)}`, {
          headers: { Authorization: `Bearer ${getToken()}` },
          signal: controller.signal,
        })
        if (!res.ok || !res.body) {
          const detail = ((await res.json().catch(() => null)) as { detail?: string } | null)?.detail
          throw new Error(detail ?? `Lesegerät nicht verfügbar (${res.status})`)
        }
        const body = res.body.getReader()
        const decoder = new TextDecoder()
        let buf = ''
        while (true) {
          const { done, value } = await body.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          const parts = buf.split('\n\n')
          buf = parts.pop() ?? ''
          for (const part of parts) {
            const line = part.split('\n').find((l) => l.startsWith('data: '))
            if (!line) continue
            const ev = JSON.parse(line.slice(6)) as { ready?: boolean; error?: string; closed?: boolean; tag?: string; ear_tag?: string }
            if (ev.ready) {
              setPhase('ready')
              setMessage({ text: 'Bereit: Ohrmarke lesen', tone: 'ok' })
            }
            if (ev.error) throw new Error(ev.error)
            if (ev.tag) {
              const earTag = ev.ear_tag ?? ev.tag
              handle({ tag: ev.tag, earTag, key: animalKey(earTag) })
            }
          }
        }
        throw new Error('Verbindung zum Lesegerät beendet')
      } catch (e) {
        if (controller.signal.aborted) return
        setPhase('error')
        setMessage({ text: errorText(e), tone: 'error' })
        setOn(false)
      }
    })()
    return () => controller.abort()
  }, [on, moduleKey, handle])

  const takeIgnored = useCallback(() => {
    if (ignored) deliver(ignored.read, true)
  }, [ignored, deliver])

  const setOnPublic = useCallback((v: boolean) => {
    stopped.current = false
    setOn(v)
    setIgnored(null)
    if (v) {
      setReads(0)
    } else {
      setPhase('off')
      setMessage(null)
    }
  }, [])

  // ---- Abrufe aus dem Speicher des Geräts ----

  /** Gerät für einen Abruf benutzen: Live-Leser aus, dann `job` (kurz wiederholt, bis der Server das Gerät freigegeben hat). */
  const withDevice = useCallback(async <T,>(job: () => Promise<T>): Promise<T> => {
    if (busy.current) throw new Error('Das Lesegerät wird gerade abgefragt')
    busy.current = true
    const wasOn = onRef.current
    if (wasOn) stopped.current = true
    setFetching(true)
    setOn(false)
    setPhase('off')
    setIgnored(null)
    setMessage({ text: 'Gerät wird abgefragt …', tone: 'ok' })
    try {
      return await retryBusy(job, wasOn ? RELEASE_RETRIES : 0)
    } finally {
      busy.current = false
      setFetching(false)
    }
  }, [])

  /** Meldung nach einem Abruf; lief vorher der Live-Leser, steht dabei, dass er jetzt aus ist. */
  const report = useCallback((fb: ReaderFeedback | null) => {
    if (!stopped.current) return setMessage(fb)
    setMessage(fb ? { ...fb, text: `${fb.text}. ${STOPPED_TEXT}.` } : { text: `${STOPPED_TEXT}.`, tone: 'warn' })
  }, [])

  /** Mehrere Lesungen nacheinander abgeben. flushSync: die Formulare rechnen in onRead/duplicate mit ihrem gezeichneten
   * Stand («[...gewählt, neu]»), jede Lesung muss darum die vorherige schon sehen. */
  const feed = useCallback((tags: readonly FetchedTag[]): FeedResult => {
    const r = feedReads(tags.map(toTagRead), (read) => flushSync(() => accept(read, true)))
    vibrate(r.rejected.length || !r.taken ? [40, 80, 40] : 60)
    return r
  }, [accept])

  const fetchNewest = useCallback(async () => {
    try {
      const { group, tags } = await withDevice(() => loadRecentReads(moduleKey))
      if (!mounted.current) return
      const last = tags[tags.length - 1]
      if (!group || !last) return report({ text: 'Auf dem Gerät ist keine Gruppe mit Lesungen', tone: 'warn' })
      if (optsRef.current.multi) {
        const fb = feedSummary(feed(tags))
        return report({ ...fb, text: `Aus «${groupName(group)}»: ${fb.text}` })
      }
      // Maske für ein Tier: nur die allerletzte Lesung, mit derselben Rückmeldung wie live
      accept(toTagRead(last))
      if (stopped.current) setMessage((m) => m && { ...m, text: `${m.text}. ${STOPPED_TEXT}.` })
    } catch (e) {
      if (mounted.current) report({ text: errorText(e), tone: 'error' })
    }
  }, [moduleKey, withDevice, report, feed, accept])

  const loadGroups = useCallback((): Promise<DeviceGroup[]> => {
    // läuft die Abfrage schon (Dialog zweimal aufgebaut), dieselbe Antwort geben
    listing.current ??= withDevice(() => loadReaderGroups(moduleKey)).finally(() => {
      listing.current = null
      report(null) // Fehler zeigt der Dialog
    })
    return listing.current
  }, [moduleKey, withDevice, report])

  const fetchGroups = useCallback(async (groupIds: string[]): Promise<GroupsResult> => {
    let r
    try {
      r = await withDevice(() => loadGroupReads(moduleKey, groupIds))
    } catch (e) {
      report(null)
      throw e
    }
    // Maske inzwischen verlassen: nichts mehr abgeben
    const fed = mounted.current ? feed(r.groups.flatMap((g) => g.tags)) : { taken: 0, duplicates: [], rejected: [] }
    const summary = feedSummary(fed, r.missing.length)
    report(summary)
    return { ...fed, summary }
  }, [moduleKey, withDevice, report, feed])

  // Bildschirm bleibt an, solange der Leser ein ist; die Sperre (StallLock.tsx) zeigt die letzte Lesung
  useKeepAwake(on)
  useEffect(() => {
    if (on && message) window.dispatchEvent(new CustomEvent(READER_FEEDBACK_EVENT, { detail: { ...message, reads } }))
  }, [on, message, reads])
  return { available, on, setOn: setOnPublic, phase, message, reads, ignored, takeIgnored, allowDuplicates, setAllowDuplicates, multi: !!opts.multi, fetching, fetchNewest, loadGroups, fetchGroups }
}

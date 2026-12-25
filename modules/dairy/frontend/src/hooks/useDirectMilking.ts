// Milchwägung auf dem direkten Weg (Bluetooth, WLAN direkt): verbinden, Live-Lesungen aufnehmen (lib/directMilking.ts).
// Anders als die Sitzung am Server endet die Aufnahme beim Verlassen der Seite.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { PGlite } from '@electric-sql/pglite'
import { directReader } from '@fmis/core/directReader/connection'
import type { FetchedTag } from '@fmis/core/readerGroups'
import { useKeepAwake } from '@fmis/core/stallMode'
import { errorText, notifyError } from '@fmis/core/toast'
import { createDirectMilking, type DirectMilking, type MilkingTarget, type RecentResult } from '../lib/directMilking'
import type { DeviceGroup, FetchGroupsResult } from '../lib/readerGroups'

export interface DirectMilkingState {
  /** die Seite nimmt Live-Lesungen auf */
  listening: boolean
  /** aufgenommen seit dem Verbinden */
  reads: number
  /** letzte Lesung, falls übersprungen */
  skipped: string | null
  /** Fehler der Verbindung oder eines Abrufs */
  error: string | null
  /** nicht gespeicherte Lesungen, bis jemand sie wegtippt */
  failed: string[]
  clearFailed: () => void
  /** direkt im Antippen aufrufen: der Browser zeigt sonst keine Geräteauswahl */
  start: () => void
  stop: () => void
  fetchRecent: () => Promise<RecentResult & { group: DeviceGroup | null }>
  fetchGroups: (groupIds: string[]) => Promise<FetchGroupsResult>
  nextBank: () => Promise<void>
  /** Aufnahme beenden und warten, bis alles Gelesene gespeichert ist */
  finish: () => Promise<void>
  closeDay: () => Promise<void>
}

/** `active`: direkter Weg gewählt, Schreibrecht da und keine laufende Sitzung am Server. `target`: Tag der Seite. */
export function useDirectMilking(pg: PGlite, active: boolean, target: MilkingTarget): DirectMilkingState {
  const [listening, setListening] = useState(false)
  const [reads, setReads] = useState(0)
  const [skipped, setSkipped] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const targetRef = useRef(target)
  targetRef.current = target
  const milking = useRef<DirectMilking | null>(null)
  const current = () => {
    if (!milking.current) throw new Error('Die Milchwägung wurde verlassen.')
    return milking.current
  }

  useEffect(() => {
    const m = createDirectMilking(pg)
    milking.current = m
    return () => {
      m.stop()
      milking.current = null
    }
  }, [pg])

  // anderer Weg, kein Schreibrecht mehr oder der Server liest: nichts mehr aufnehmen
  useEffect(() => {
    if (active) return directReader.prepare()
    setListening(false)
    setError(null)
  }, [active])

  const onRead = useCallback(async (tag: FetchedTag) => {
    const r = await milking.current?.read(tag, targetRef.current)
    if (!r) return
    if (r.kind === 'added') setReads((n) => n + 1)
    setSkipped(r.kind === 'skipped' ? r.text : null)
    if (r.kind === 'closed') notifyError(r.text)
    if (r.kind === 'failed') {
      notifyError(r.text)
      setFailed((f) => [...f, r.text])
    }
  }, [])

  useEffect(() => {
    if (!listening || !active) return
    const check = () => {
      const s = directReader.getState()
      if (s.phase === 'error' && !s.retrying) setError(s.message)
      if (s.phase === 'off' || (s.phase === 'error' && !s.retrying)) setListening(false)
    }
    const stopReads = directReader.onRead(
      (tag) => void onRead(tag),
      () => {
        setError('Leser aus: er läuft jetzt an einer anderen Stelle')
        setListening(false)
      },
    )
    check()
    const stopState = directReader.subscribe(check)
    return () => {
      stopState()
      stopReads()
    }
  }, [listening, active, onRead])
  useKeepAwake(listening)

  const start = () => {
    // zuerst verbinden, solange das Antippen gilt; Fehler meldet der Zustand
    void directReader.connect().catch(() => undefined)
    setError(null)
    setSkipped(null)
    setReads(0)
    setListening(true)
  }
  const stop = () => {
    setListening(false)
    setError(null)
    setSkipped(null)
    void directReader.disconnect()
  }
  /** Abruf vom Gerät; ein Fehler steht auch in der Statuszeile */
  const fetching = async <T,>(job: () => Promise<T>): Promise<T> => {
    setError(null)
    try {
      return await job()
    } catch (e) {
      setError(errorText(e))
      throw e
    }
  }

  return {
    listening, reads, skipped, error, failed, start, stop,
    clearFailed: () => setFailed([]),
    fetchRecent: () =>
      fetching(async () => {
        const { group, tags } = await directReader.readRecent()
        return { group, ...(await current().addRecent(tags, targetRef.current)) }
      }),
    fetchGroups: (groupIds) =>
      fetching(async () => {
        const { groups, missing } = await directReader.readGroupTags(groupIds)
        return { ...(await current().addGroups(groups, targetRef.current)), missing }
      }),
    nextBank: () => current().nextBank(targetRef.current),
    async finish() {
      const m = current()
      if (listening) stop()
      await m.idle()
    },
    closeDay: () => current().closeDay(targetRef.current.date),
  }
}

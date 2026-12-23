import { useEffect, useRef } from 'react'
import { useQuery } from '../../hooks/useQuery'
import { useSelectionSettings } from '../../hooks/useSelectionSettings'
import { subscribeDataChanged } from '../../db/write'
import { localTodayIso } from '../../lib/format'
import type { Species } from '../../lib/fertility'
import { loadInfo, type InfoData } from './data'

/** Daten der Tier-Info für ein Blatt, das auf- und zugeht (Dashboard): geladen beim ersten Öffnen, danach behalten.
 * Offen lädt es nach jeder Änderung neu; bei geschlossenem Blatt erst beim nächsten Öffnen (bis dahin der alte Stand). */
export function useInfoData(moduleKey: string, species: Species, open: boolean): InfoData | undefined {
  const selection = useSelectionSettings(moduleKey, species)
  const kept = useRef<{ data: InfoData; key: string; settings: unknown } | null>(null)
  const stale = useRef(false)
  const run = useRef(0)
  // vor useQuery angemeldet: dessen Neuladen sieht die Marke schon
  useEffect(() => subscribeDataChanged(() => (stale.current = true)), [])
  const { data } = useQuery<InfoData | undefined>(
    async (pg) => {
      const k = kept.current
      if (!open || !selection.ready) return k?.data
      const key = `${species} ${localTodayIso()}`
      if (k && !stale.current && k.key === key && k.settings === selection.settings) return k.data
      const mine = ++run.current
      stale.current = false
      try {
        const next = await loadInfo(pg, species, selection.settings)
        if (mine === run.current) kept.current = { data: next, key, settings: selection.settings }
        return next
      } catch (e) {
        stale.current = true
        throw e
      }
    },
    [species, open, selection.ready, selection.settings],
  )
  return data
}

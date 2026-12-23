// Quellen der Rechenwerte (lib/calcSettings.ts) für eine Seite: Gruppen mit ihren Abweichungen, Grundwerte je Tierart
// und auf Wunsch die heutige Gruppe je Tier samt den heutigen Aufenthalten der Gruppen. Liest neu nach jeder Schreibung und jedem Abgleich der Ablage Tiere
// (subscribeDataChanged) und nach «Rückgängig»; ohne Leserecht oder bei Fehlern: status 'none' (dann gelten die Vorgaben).

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useHasPermission } from '@fmis/core/AuthContext'
import { useOnUndo } from '@fmis/core/undo'
import { localTodayIso } from '@fmis/core/dates'
import { getSyncedDb } from '../db/access'
import { subscribeDataChanged } from '../db/write'
import { activeAt } from '../lib/herdModel'
import { loadHerdData, loadSpeciesSettings } from '../lib/herds'
import type { CalcSource } from '../lib/calcSettings'
import type { HerdGroup, HerdLocation, HerdStay } from '../types'

export interface HerdCalc {
  status: 'loading' | 'ok' | 'none'
  /** null solange nicht 'ok' */
  source: CalcSource | null
  /** alle Gruppen (auch inaktive), für die Auswahl im Editor */
  groups: HerdGroup[]
  /** heutige Gruppe je Tier (nur mit `members`) */
  groupToday: ReadonlyMap<string, string> | null
  /** heutige Aufenthalte der Gruppen und alle Orte (nur mit `members`) */
  places?: HerdPlaces | null
  reload: () => void
}

export interface HerdPlaces {
  stays: HerdStay[]
  locations: HerdLocation[]
}

interface Loaded {
  stamp: string
  source: CalcSource
  groups: HerdGroup[]
  groupToday: ReadonlyMap<string, string> | null
  places: HerdPlaces | null
}

async function load(members: boolean, date: string): Promise<Loaded> {
  const [base, herd] = await Promise.all([
    loadSpeciesSettings(),
    members
      ? loadHerdData(undefined, false)
      : getSyncedDb().then(async (pg) => ({ groups: (await pg.query<HerdGroup>('select * from herd_groups where deleted_at is null order by sort_order, name')).rows, members: null })),
  ])
  let groupToday: Map<string, string> | null = null
  if (herd.members) {
    groupToday = new Map()
    for (const m of herd.members) if (activeAt(m, date)) groupToday.set(m.animal_id, m.group_id)
  }
  const places: HerdPlaces | null = 'stays' in herd ? { stays: herd.stays.filter((s) => activeAt(s, date)), locations: herd.locations } : null
  const groups = herd.groups
  // Stempel: nur bei echter Änderung neuen Zustand setzen (sonst rechnet die Seite bei jeder Schreibung neu)
  const stamp = JSON.stringify([
    [...base].sort(),
    groups.map((g) => [g.id, g.name, g.species, g.active, g.sort_order, g.calc_settings ?? null]),
    groupToday ? [...groupToday].sort() : null,
    places ? [places.stays.map((s) => [s.id, s.group_id, s.slot, s.location_id, s.parcel_id, s.day_only]), places.locations.map((l) => [l.id, l.name, l.kind, l.sort_order])] : null,
  ])
  return { stamp, source: { groups, base }, groups, groupToday, places }
}

export function useHerdCalc(opts: { members?: boolean; date?: string } = {}): HerdCalc {
  const members = !!opts.members
  const date = opts.date ?? localTodayIso()
  const canRead = useHasPermission('tiere:herden:read')
  const [state, setState] = useState<Loaded | null | undefined>(undefined)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((t) => t + 1), [])
  useEffect(() => {
    if (!canRead) {
      setState(null)
      return
    }
    let live = true
    load(members, date)
      .then((next) => live && setState((prev) => (prev && prev.stamp === next.stamp ? prev : next)))
      .catch((e) => {
        console.error('Rechenwerte', e)
        if (live) setState(null)
      })
    return () => {
      live = false
    }
  }, [canRead, members, date, tick])
  useEffect(() => subscribeDataChanged(reload), [reload])
  useOnUndo(reload)
  return useMemo<HerdCalc>(() => {
    if (state === undefined) return { status: 'loading', source: null, groups: [], groupToday: null, reload }
    if (state === null) return { status: 'none', source: null, groups: [], groupToday: null, reload }
    return { status: 'ok', source: state.source, groups: state.groups, groupToday: state.groupToday, places: state.places, reload }
  }, [state, reload])
}

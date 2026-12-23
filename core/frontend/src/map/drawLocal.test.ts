import { describe, expect, it, vi } from 'vitest'

// leaflet-draw braucht einen Browser; geprüft wird nur, welche Knöpfe am Handy übrig bleiben
vi.mock('leaflet', () => ({ default: { EditToolbar: { prototype: { getActions: () => [] } } } }))
vi.mock('leaflet-draw', () => ({}))

import { withoutClearAll } from './drawLocal'

describe('withoutClearAll', () => {
  const save = () => {}
  const clearAll = () => {}
  const actions = [{ callback: save }, { callback: clearAll }]
  it('lässt «Alle löschen» am Handy weg', () => expect(withoutClearAll(actions, clearAll, true)).toEqual([{ callback: save }]))
  it('behält am PC alle Knöpfe', () => expect(withoutClearAll(actions, clearAll, false)).toHaveLength(2))
})

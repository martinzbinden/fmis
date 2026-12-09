import { describe, expect, it } from 'vitest'
import {
  MAX_MODULE_TABS,
  closeModuleTab,
  moduleKeyOfPath,
  parseModuleTabs,
  pathInModule,
  setModuleTabScroll,
  visibleModuleTabs,
  visitModuleTab,
  type ModuleTab,
} from './moduleTabs'

const tab = (key: string, usedAt: number, path = `/${key}`, scrollY = 0): ModuleTab => ({ key, path, scrollY, usedAt })

describe('Register der Module', () => {
  it('erkennt, ob ein Pfad zum Modul gehört', () => {
    expect(pathInModule('/dairy', 'dairy')).toBe(true)
    expect(pathInModule('/dairy/gruppen?ansicht=karten', 'dairy')).toBe(true)
    expect(pathInModule('/dairy?x=1', 'dairy')).toBe(true)
    expect(pathInModule('/dairy_schafe/gruppen', 'dairy')).toBe(false)
    expect(pathInModule('//boese.example/dairy', 'dairy')).toBe(false)
    expect(pathInModule('/dashboard', 'dairy')).toBe(false)
    expect(pathInModule('/x', '')).toBe(false)
  })

  it('findet das Modul einer Adresse, dairy_schafe vor dairy', () => {
    const keys = ['dairy', 'dairy_schafe', 'livestock']
    expect(moduleKeyOfPath('/dairy_schafe/stall', keys)).toBe('dairy_schafe')
    expect(moduleKeyOfPath('/dairy/stall', keys)).toBe('dairy')
    expect(moduleKeyOfPath('/verwaltung', keys)).toBeNull()
  })

  it('legt beim ersten Besuch ein Register hinten an und führt danach die Seite nach', () => {
    let tabs = visitModuleTab([], 'dairy', '/dairy', 1)
    tabs = visitModuleTab(tabs, 'livestock', '/livestock/planer', 2)
    expect(tabs.map((t) => t.key)).toEqual(['dairy', 'livestock'])
    tabs = visitModuleTab(tabs, 'dairy', '/dairy/gruppen?g=2', 3)
    // Platz bleibt, Seite und Zeit sind neu
    expect(tabs.map((t) => t.key)).toEqual(['dairy', 'livestock'])
    expect(tabs[0]).toEqual({ key: 'dairy', path: '/dairy/gruppen?g=2', scrollY: 0, usedAt: 3 })
  })

  it('vergisst die Scrollhöhe, wenn die Seite wechselt, nicht aber beim Zurückkehren auf dieselbe Seite', () => {
    let tabs = [tab('dairy', 1, '/dairy/gruppen', 500)]
    expect(visitModuleTab(tabs, 'dairy', '/dairy/gruppen', 2)[0].scrollY).toBe(500)
    tabs = visitModuleTab(tabs, 'dairy', '/dairy/stall', 3)
    expect(tabs[0].scrollY).toBe(0)
  })

  it('verdrängt beim siebten das am längsten nicht benutzte, nie das neue', () => {
    let tabs: ModuleTab[] = []
    const keys = ['a', 'b', 'c', 'd', 'e', 'f']
    keys.forEach((k, i) => (tabs = visitModuleTab(tabs, k, `/${k}`, 10 + i)))
    tabs = visitModuleTab(tabs, 'a', '/a/x', 20) // a wieder benutzt: jetzt ist b das älteste
    tabs = visitModuleTab(tabs, 'g', '/g', 21)
    expect(tabs).toHaveLength(MAX_MODULE_TABS)
    expect(tabs.map((t) => t.key)).toEqual(['a', 'c', 'd', 'e', 'f', 'g'])
  })

  it('verdrängt das aktive auch dann nicht, wenn seine Zeit kaputt (0) ist', () => {
    const tabs = ['a', 'b', 'c', 'd', 'e', 'f'].map((k, i) => tab(k, 10 + i))
    const next = visitModuleTab(tabs, 'g', '/g', 0)
    expect(next.map((t) => t.key)).toEqual(['b', 'c', 'd', 'e', 'f', 'g'])
  })

  it('nimmt Register ausgeschalteter Module beim nächsten Besuch weg und zeigt sie nie', () => {
    const tabs = [tab('alt', 1), tab('dairy', 2)]
    expect(visibleModuleTabs(tabs, new Set(['dairy'])).map((t) => t.key)).toEqual(['dairy'])
    const next = visitModuleTab(tabs, 'livestock', '/livestock', 3, new Set(['dairy', 'livestock']))
    expect(next.map((t) => t.key)).toEqual(['dairy', 'livestock'])
  })

  it('übernimmt keine fremden Pfade', () => {
    const tabs = [tab('dairy', 1)]
    expect(visitModuleTab(tabs, 'dairy', '/dashboard', 2)).toBe(tabs)
  })

  it('merkt die Scrollhöhe nur für die gemerkte Seite', () => {
    const tabs = [tab('dairy', 1, '/dairy/gruppen')]
    expect(setModuleTabScroll(tabs, 'dairy', '/dairy/gruppen', 812.4)[0].scrollY).toBe(812)
    expect(setModuleTabScroll(tabs, 'dairy', '/dairy/stall', 300)).toBe(tabs)
    expect(setModuleTabScroll(tabs, 'dairy', '/dairy/gruppen', -5)[0].scrollY).toBe(0)
    expect(setModuleTabScroll(tabs, 'dairy', '/dairy/gruppen', 0)).toBe(tabs)
  })

  it('schliesst ein Register', () => {
    expect(closeModuleTab([tab('a', 1), tab('b', 2)], 'a').map((t) => t.key)).toEqual(['b'])
  })

  it('liest gespeicherte Listen robust', () => {
    expect(parseModuleTabs(null)).toEqual([])
    expect(parseModuleTabs('kaputt{')).toEqual([])
    expect(parseModuleTabs('{"key":"dairy"}')).toEqual([])
    const raw = JSON.stringify([
      null,
      'text',
      { key: 'dairy', path: '/dairy/gruppen?g=1', scrollY: 120, usedAt: 5 },
      { key: 'dairy', path: '/dairy', scrollY: 0, usedAt: 6 }, // doppelt
      { key: 'livestock', path: '//fremd.example/livestock', usedAt: 1 }, // fremdes Ziel
      { key: 'fields', path: '/livestock', usedAt: 1 }, // Pfad passt nicht zum Modul
      { key: 'Böse Taste', path: '/Böse Taste', usedAt: 1 },
      { key: 'bau', path: '/bau', scrollY: 'viel', usedAt: 'gestern' },
    ])
    expect(parseModuleTabs(raw)).toEqual([
      { key: 'dairy', path: '/dairy/gruppen?g=1', scrollY: 120, usedAt: 5 },
      { key: 'bau', path: '/bau', scrollY: 0, usedAt: 0 },
    ])
  })

  it('kürzt zu lange gespeicherte Listen auf die zuletzt benutzten', () => {
    const raw = JSON.stringify(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((k, i) => tab(k, 100 - i)))
    expect(parseModuleTabs(raw).map((t) => t.key)).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  })
})

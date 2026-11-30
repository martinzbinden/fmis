import { beforeEach, describe, expect, it } from 'vitest'
import { closePanel, currentPanel, escapePanel, openPanel, panelNavigated, togglePanel } from './headerPanel'
import { closeImport, importHasDraft, openImport, setImportDraft } from './importModal'
import { getSearchState, searchHasDraft, setSearchQuery, setSearchScope } from './searchState'

// Kopfzeile: immer nur ein Menü oder Fenster offen, ein anderes Symbol wechselt direkt, dasselbe nochmals schliesst.
describe('Kopfzeile: ein Feld zur Zeit', () => {
  beforeEach(() => closePanel())

  it('ein anderes Symbol wechselt direkt, auch bei offener Suche oder offenem Import', () => {
    togglePanel('suche')
    expect(currentPanel()).toBe('suche')
    togglePanel('import')
    expect(currentPanel()).toBe('import')
    togglePanel('profilmenue')
    expect(currentPanel()).toBe('profilmenue')
    togglePanel('benachrichtigungen')
    expect(currentPanel()).toBe('benachrichtigungen')
  })

  it('zweiter Tipp auf dasselbe Symbol schliesst', () => {
    togglePanel('import')
    togglePanel('import')
    expect(currentPanel()).toBeNull()
    togglePanel('profilmenue')
    togglePanel('profilmenue')
    expect(currentPanel()).toBeNull()
  })

  it('Esc schliesst das offene Feld, ohne offenes Feld tut es nichts', () => {
    openPanel('suche')
    expect(escapePanel()).toBe(true)
    expect(currentPanel()).toBeNull()
    expect(escapePanel()).toBe(false)
    openPanel('profilmenue')
    expect(escapePanel()).toBe(true)
    expect(currentPanel()).toBeNull()
  })

  it('closePanel(key) schliesst nur dieses Feld (ein inzwischen geöffnetes bleibt offen)', () => {
    openPanel('suche')
    openPanel('import')
    closePanel('suche')
    expect(currentPanel()).toBe('import')
  })

  it('Seitenwechsel schliesst das offene Feld, ausser es soll ihn überstehen', () => {
    openPanel('suche')
    panelNavigated()
    expect(currentPanel()).toBeNull()
    openPanel('import', { survivesNavigation: true })
    panelNavigated()
    expect(currentPanel()).toBe('import')
    panelNavigated()
    expect(currentPanel()).toBeNull()
  })
})

describe('Zustand bleibt beim Wechseln und Schliessen', () => {
  beforeEach(() => closePanel())

  it('Suche: Begriff und Bereich bleiben nach Wechsel, Schliessen und Seitenwechsel', () => {
    openPanel('suche')
    setSearchQuery('4711')
    setSearchScope('tiere')
    openPanel('import')
    openPanel('profilmenue')
    closePanel()
    panelNavigated()
    openPanel('suche')
    expect(getSearchState().q).toBe('4711')
    expect(getSearchState().scope).toBe('tiere')
    expect(searchHasDraft()).toBe(true)
  })

  it('Import: Angefangenes bleibt nach Wechsel und Schliessen, bis es ausdrücklich verworfen wird', () => {
    openImport()
    setImportDraft('einfuegen', true)
    openPanel('suche')
    closeImport()
    closePanel()
    panelNavigated()
    expect(importHasDraft()).toBe(true)
    setImportDraft('dateien', true)
    setImportDraft('einfuegen', false)
    expect(importHasDraft()).toBe(true)
    setImportDraft('dateien', false)
    expect(importHasDraft()).toBe(false)
  })
})

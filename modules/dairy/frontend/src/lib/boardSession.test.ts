import { describe, expect, it } from 'vitest'
import { EMPTY_SESSION, isAnimalPath, parseBoardSession, readBoardSession, sessionToRestore, writeBoardSession, type BoardSession } from './boardSession'

function memoryStore() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), raw: m }
}

const saved: BoardSession = {
  text: 'ZZ > 200',
  sortOverridden: 'zz:d',
  toolsOpen: true,
  open: ['group:g1:t1'],
  selected: ['t1', 't2'],
  scrollY: 640,
  scrollX: 300,
  leftToAnimal: true,
}

describe('parseBoardSession', () => {
  it('leer, kaputt oder falscher Typ → Vorgabe', () => {
    expect(parseBoardSession(null)).toEqual(EMPTY_SESSION)
    expect(parseBoardSession('{kaputt')).toEqual(EMPTY_SESSION)
    expect(parseBoardSession('[1,2]')).toEqual(EMPTY_SESSION)
    expect(parseBoardSession('null')).toEqual(EMPTY_SESSION)
  })
  it('einzelne falsche Felder fallen auf die Vorgabe, der Rest bleibt', () => {
    const p = parseBoardSession(JSON.stringify({ text: 5, open: ['a', 3, null, 'b'], selected: 'x', scrollY: -10, scrollX: 12.6, toolsOpen: 'ja', leftToAnimal: true }))
    expect(p).toEqual({ ...EMPTY_SESSION, open: ['a', 'b'], scrollX: 13, leftToAnimal: true })
    expect(parseBoardSession(JSON.stringify({ scrollY: Number.NaN, sortOverridden: 1 })).scrollY).toBe(0)
  })
})

describe('readBoardSession / writeBoardSession', () => {
  it('schreibt Teile und behält den Rest, je Modul getrennt', () => {
    const s = memoryStore()
    writeBoardSession('dairy_schafe', { text: 'Laktierende' }, s)
    writeBoardSession('dairy_schafe', { scrollY: 100 }, s)
    writeBoardSession('dairy', { text: 'Kuh' }, s)
    expect(readBoardSession('dairy_schafe', s)).toEqual({ ...EMPTY_SESSION, text: 'Laktierende', scrollY: 100 })
    expect(readBoardSession('dairy', s).text).toBe('Kuh')
    expect([...s.raw.keys()].sort()).toEqual(['dairy_board_session', 'dairy_schafe_board_session'])
  })
  it('ohne Ablage oder mit Fehlern: Vorgabe, kein Absturz', () => {
    expect(readBoardSession('dairy', null)).toEqual(EMPTY_SESSION)
    writeBoardSession('dairy', { text: 'x' }, null)
    const broken = {
      getItem: () => {
        throw new Error('gesperrt')
      },
      setItem: () => {
        throw new Error('voll')
      },
    }
    expect(readBoardSession('dairy', broken)).toEqual(EMPTY_SESSION)
    expect(() => writeBoardSession('dairy', { text: 'x' }, broken)).not.toThrow()
  })
})

describe('sessionToRestore', () => {
  it('Sprung aus der Adresse hat Vorrang: nichts Gemerktes', () => {
    expect(sessionToRestore(saved, { addressJump: true, navigationPop: true })).toEqual(EMPTY_SESSION)
  })
  it('zurück von einer Tier-Seite: alles, auch Scroll-Positionen und Auswahl', () => {
    expect(sessionToRestore(saved, { addressJump: false, navigationPop: false })).toEqual({ ...saved, leftToAnimal: false })
  })
  it('Browser-Zurück: ebenso alles', () => {
    expect(sessionToRestore({ ...saved, leftToAnimal: false }, { addressJump: false, navigationPop: true })).toEqual({ ...saved, leftToAnimal: false })
  })
  it('neu geöffnet (Menü, anderswoher): Suchtext, Werkzeuge, Aufgeklapptes ja; oben beginnen, keine Auswahl', () => {
    const r = sessionToRestore({ ...saved, leftToAnimal: false }, { addressJump: false, navigationPop: false })
    expect(r).toEqual({ ...saved, selected: [], scrollY: 0, scrollX: 0, leftToAnimal: false })
  })
})

describe('isAnimalPath', () => {
  it('Tier-Info und Tierdetail des Moduls', () => {
    expect(isAnimalPath('/dairy_schafe/tierinfo', 'dairy_schafe')).toBe(true)
    expect(isAnimalPath('/dairy_schafe/tiere/abc', 'dairy_schafe')).toBe(true)
    expect(isAnimalPath('/dairy_schafe/tiere', 'dairy_schafe')).toBe(false)
    expect(isAnimalPath('/dairy/tierinfo', 'dairy_schafe')).toBe(false)
    expect(isAnimalPath('/dairy_schafe/milchwaegung', 'dairy_schafe')).toBe(false)
  })
})

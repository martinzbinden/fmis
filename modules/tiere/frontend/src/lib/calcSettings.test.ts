import { describe, expect, it } from 'vitest'
import {
  calcEntry,
  calcResolver,
  deviceAdoption,
  diffCalc,
  parseCalcSettings,
  resolveCalc,
  serializeCalcSettings,
  setCalcEntry,
  speciesSettingsId,
} from './calcSettings'

const D = { price: 2, perDay: 1.5, count: 3 }

describe('Spalte lesen und schreiben', () => {
  it('kaputter Inhalt oder falsche Form gilt als leer', () => {
    expect(parseCalcSettings(null)).toEqual({})
    expect(parseCalcSettings('{nicht json')).toEqual({})
    expect(parseCalcSettings('[1,2]')).toEqual({})
    expect(parseCalcSettings('{"a":5,"b":[1],"c":{}}')).toEqual({})
    expect(parseCalcSettings('{"a":{"x":1}}')).toEqual({ a: { x: 1 } })
  })
  it('leere Einträge fallen weg, alles leer → null; Schlüssel sortiert', () => {
    expect(serializeCalcSettings({})).toBeNull()
    expect(serializeCalcSettings({ a: {} })).toBeNull()
    expect(serializeCalcSettings({ b: { y: 1, x: 2 }, a: { z: true } })).toBe('{"a":{"z":true},"b":{"x":2,"y":1}}')
  })
  it('Eintrag ersetzen lässt andere kinds unverändert', () => {
    const raw = '{"other":{"x":1},"milkFeed":{"price":3}}'
    expect(calcEntry(raw, 'milkFeed')).toEqual({ price: 3 })
    expect(setCalcEntry(raw, 'milkFeed', { price: 4 })).toBe('{"milkFeed":{"price":4},"other":{"x":1}}')
    expect(setCalcEntry(raw, 'milkFeed', null)).toBe('{"other":{"x":1}}')
    expect(setCalcEntry(raw, 'milkFeed', {})).toBe('{"other":{"x":1}}')
    expect(setCalcEntry('{"milkFeed":{"price":3}}', 'milkFeed', null)).toBeNull()
    expect(setCalcEntry(null, 'milkFeed', { count: 5 })).toBe('{"milkFeed":{"count":5}}')
  })
})

describe('resolveCalc und diffCalc', () => {
  it('Vorgaben ← Grundwert ← Gruppe, Feld für Feld', () => {
    expect(resolveCalc(D)).toEqual(D)
    expect(resolveCalc(D, { price: 3 })).toEqual({ ...D, price: 3 })
    expect(resolveCalc(D, { price: 3, count: 4 }, { count: 7 })).toEqual({ price: 3, perDay: 1.5, count: 7 })
  })
  it('unbekannte Felder und Werte falschen Typs zählen nicht', () => {
    expect(resolveCalc(D, { price: 'teuer', foo: 1, perDay: Number.NaN }, { count: null })).toEqual(D)
  })
  it('eigene Prüfung je Feld', () => {
    const accept = (_k: string, v: unknown) => typeof v === 'number' && v >= 0
    expect(resolveCalc(D, { price: -1, count: 0 }, null, accept)).toEqual({ ...D, count: 0 })
  })
  it('nur Abweichungen', () => {
    expect(diffCalc(D, D)).toEqual({})
    expect(diffCalc({ ...D, price: 2.5 }, D)).toEqual({ price: 2.5 })
  })
  it('Gruppe speichert die Abweichung vom Grundwert; spätere Änderung des Grundwerts wirkt auf übrige Felder', () => {
    const base1 = resolveCalc(D, { price: 3 })
    const group = diffCalc({ ...base1, count: 9 }, base1)
    expect(group).toEqual({ count: 9 })
    expect(resolveCalc(D, { price: 3.5 }, group)).toEqual({ price: 3.5, perDay: 1.5, count: 9 })
  })
})

describe('calcResolver', () => {
  const source = {
    groups: [
      { id: 'g1', species: 'schafe' as const, calc_settings: '{"k":{"count":5}}' },
      { id: 'g2', species: 'schafe' as const, calc_settings: null },
      { id: 'g3', species: 'rinder' as const, calc_settings: '{"k":{"count":8}}' },
    ],
    base: new Map([['schafe', '{"k":{"price":4},"anderes":{"price":9}}']]),
  }
  it('Gruppe, Gruppe ohne eigene Werte, ohne Gruppe, andere Tierart', () => {
    const r = calcResolver('k', D, 'schafe', source)
    expect(r.base).toEqual({ ...D, price: 4 })
    expect(r.forGroup('g1')).toEqual({ ...D, price: 4, count: 5 })
    expect(r.forGroup('g2')).toBe(r.base)
    expect(r.forGroup(null)).toBe(r.base)
    expect(r.forGroup('g3')).toBe(r.base)
    expect(r.forGroup('unbekannt')).toBe(r.base)
    expect(r.ownFields('g1')).toEqual({ count: 5 })
    expect(r.ownFields('g2')).toEqual({})
  })
  it('ohne Quelle: Vorgaben', () => {
    const r = calcResolver('k', D, 'schafe', null)
    expect(r.base).toEqual(D)
    expect(r.forGroup('g1')).toEqual(D)
  })
})

describe('speciesSettingsId', () => {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  it('fest, UUID-Form, je Tierart verschieden', () => {
    const a = speciesSettingsId('schafe')
    expect(a).toMatch(uuid)
    expect(speciesSettingsId('schafe')).toBe(a)
    expect(speciesSettingsId('rinder')).toMatch(uuid)
    expect(speciesSettingsId('rinder')).not.toBe(a)
    expect(speciesSettingsId('gefluegel')).not.toBe(a)
  })
  it('ändert sich nie (sonst entstünden zweite Zeilen)', () => {
    expect(speciesSettingsId('schafe')).toBe('c122cf1a-0a5a-8870-9c5d-2df2ddc75be8')
    expect(speciesSettingsId('rinder')).toBe('20f685e6-8738-8b64-9c18-e02e93fc4c4c')
  })
})

describe('deviceAdoption', () => {
  const base = { loaded: true, done: false, canWrite: true, kind: 'k', baseRaw: null, device: { ...D, price: 3 }, defaults: D }
  it('übernimmt die Abweichungen von den Vorgaben', () => {
    expect(deviceAdoption(base)).toEqual({ write: { price: 3 }, done: true })
  })
  it('nie ohne geladene Grundwerte, nie zweimal', () => {
    expect(deviceAdoption({ ...base, loaded: false })).toEqual({ write: null, done: false })
    expect(deviceAdoption({ ...base, done: true })).toEqual({ write: null, done: true })
  })
  it('Grundwert schon gesetzt: nichts schreiben, erledigt', () => {
    expect(deviceAdoption({ ...base, baseRaw: '{"k":{"count":1}}' })).toEqual({ write: null, done: true })
    // ein anderer kind zählt nicht
    expect(deviceAdoption({ ...base, baseRaw: '{"x":{"count":1}}' }).write).toEqual({ price: 3 })
  })
  it('keine oder gleiche Gerätewerte, ohne Schreibrecht', () => {
    expect(deviceAdoption({ ...base, device: null })).toEqual({ write: null, done: false })
    expect(deviceAdoption({ ...base, device: { ...D } })).toEqual({ write: null, done: true })
    expect(deviceAdoption({ ...base, canWrite: false })).toEqual({ write: null, done: false })
  })
})

describe('null als Wert (z.B. «kein Preis»)', () => {
  const N = { price: null as number | null, weight: 20 as number | null, own: false }
  const acceptN = (k: keyof typeof N, v: unknown) => (k === 'own' ? typeof v === 'boolean' : v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0))
  it('ohne accept: null nur, wo die Vorgabe null ist; ein Objekt gilt nie', () => {
    expect(resolveCalc(N, { price: null, weight: null }, null)).toEqual(N)
    expect(resolveCalc(N, { price: 5 }, null)).toEqual(N)
    expect(resolveCalc(N, { price: {} }, null)).toEqual(N)
  })
  it('mit accept: Zahl statt null und null statt Zahl, gespeichert und zurückgelesen', () => {
    const v = { price: 12.5, weight: null, own: true }
    const diff = diffCalc(v, N)
    expect(diff).toEqual({ price: 12.5, weight: null, own: true })
    const raw = setCalcEntry(null, 'k', diff)
    expect(raw).toBe('{"k":{"own":true,"price":12.5,"weight":null}}')
    expect(resolveCalc(N, calcEntry(raw, 'k'), null, acceptN)).toEqual(v)
    expect(diffCalc(N, N)).toEqual({})
  })
})

describe('serialQueue', () => {
  it('führt Aufträge nacheinander aus, auch nach einem Fehler', async () => {
    const { serialQueue } = await import('./calcSettings')
    const q = serialQueue()
    const log: string[] = []
    const job = (name: string, ms: number, fail = false) => () =>
      new Promise<string>((res, rej) => {
        log.push(`${name} an`)
        setTimeout(() => {
          log.push(`${name} aus`)
          if (fail) rej(new Error(name))
          else res(name)
        }, ms)
      })
    const a = q(job('a', 20, true))
    const b = q(job('b', 1))
    await expect(a).rejects.toThrow('a')
    await expect(b).resolves.toBe('b')
    expect(log).toEqual(['a an', 'a aus', 'b an', 'b aus'])
  })
})

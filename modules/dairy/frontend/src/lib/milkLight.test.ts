import { describe, expect, it } from 'vitest'
import { lightText, milkLight, skipsWeighing, type LightInput } from './milkLight'

const rules = { fromDay: 5, fromDayNursing: 40, lightTo: 187 }
const run = (x: Partial<LightInput>) => milkLight({ noWeigh: false, dry: false, day: 85, nursing: 0, ...x }, rules)

describe('Ampel der Milchwägung', () => {
  it('grün zwischen Tag 40 und 187, beide eingeschlossen', () => {
    expect([39, 40, 187, 188].map((day) => run({ day })?.light)).toEqual(['gelb', 'gruen', 'gruen', 'gelb'])
  })
  it('mit saugenden Lämmern und zu früh: rot, ab Tag 40 grün, nach Tag 187 gelb', () => {
    expect([10, 39, 40, 188].map((day) => run({ day, nursing: 2 })?.light)).toEqual(['rot', 'rot', 'gruen', 'gelb'])
    expect(lightText(run({ day: 39, nursing: 2 })!)).toBe('Nicht wägen: Tag 39, 2 Lämmer saugen, noch vor Tag 40')
  })
  it('galt ist rot, von Hand geht vor', () => {
    expect(run({ dry: true })).toMatchObject({ light: 'rot', reason: 'galt', manual: false })
    expect(run({ dry: true, noWeigh: true })).toMatchObject({ light: 'rot', manual: true })
    expect(run({ noWeigh: true })?.light).toBe('rot')
  })
  it('ohne saugendes Lamm nicht grün vor «wägen ab Tag», wenn dieser später liegt', () => {
    const late = { fromDay: 50, fromDayNursing: 40, lightTo: 187 }
    expect([45, 50].map((day) => milkLight({ noWeigh: false, dry: false, day, nursing: 0 }, late)?.light)).toEqual(['gelb', 'gruen'])
    expect(milkLight({ noWeigh: false, dry: false, day: 45, nursing: 1 }, late)?.light).toBe('gruen')
  })
  it('ohne bekannte Ablammung: gelb', () => {
    expect(run({ day: null })?.light).toBe('gelb')
  })
  it('Kühe: keine Farbe nach Laktationstag, nur galt und von Hand', () => {
    const cow = { noWeigh: false, dry: false, day: 85, nursing: 0 }
    expect(milkLight(cow, null)).toBeNull()
    expect(milkLight({ ...cow, dry: true }, null)?.light).toBe('rot')
  })
  it('rote Tiere ohne Milch gelten nicht als fehlend, mit Milch als gewogen', () => {
    const red = run({ dry: true })
    expect(skipsWeighing(null, red)).toBe(true)
    expect(skipsWeighing(0, red)).toBe(true)
    expect(skipsWeighing('1.20', red)).toBe(false)
    expect(skipsWeighing(null, run({}))).toBe(false)
    expect(skipsWeighing(null, null)).toBe(false)
  })
})

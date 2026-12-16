import { describe, expect, it } from 'vitest'
import { DEFAULT_MILK_RULES, groupMilkRules, normalizeMilkRules, parseMilkRules, serializeMilkRules } from './milkRules'

describe('Wägeregeln je Tiergruppe', () => {
  it('Vorgaben: ohne saugendes Lamm ab Tag 5, mit ab Tag 40, grün bis 187, 200 Tage', () => {
    expect(DEFAULT_MILK_RULES).toEqual({ fromDay: 5, fromDayNursing: 40, lightTo: 187, removeLambs: true, standardDays: 200 })
    expect(groupMilkRules(null)).toEqual(DEFAULT_MILK_RULES)
    expect(groupMilkRules({ milk_rules: null })).toEqual(DEFAULT_MILK_RULES)
  })

  it('liest gespeicherte Regeln und ersetzt Unbrauchbares durch die Vorgaben', () => {
    expect(parseMilkRules(null)).toEqual(DEFAULT_MILK_RULES)
    expect(parseMilkRules('kaputt')).toEqual(DEFAULT_MILK_RULES)
    expect(parseMilkRules('[1,2]')).toEqual(DEFAULT_MILK_RULES)
    expect(parseMilkRules('{"fromDay":10.4,"fromDayNursing":-3,"lightTo":"x","removeLambs":false,"standardDays":0}')).toEqual({
      fromDay: 10,
      fromDayNursing: 40,
      lightTo: 187,
      removeLambs: false,
      standardDays: 0,
    })
  })

  it('«grün bis» nie vor «grün ab»', () => {
    expect(parseMilkRules('{"fromDayNursing":60,"lightTo":50}')).toMatchObject({ fromDayNursing: 60, lightTo: 60 })
    expect(normalizeMilkRules({ ...DEFAULT_MILK_RULES, fromDayNursing: 90, lightTo: 10 }).lightTo).toBe(90)
  })

  it('speichert Vorgaben als null, sonst als JSON, das wieder gleich gelesen wird', () => {
    expect(serializeMilkRules({ ...DEFAULT_MILK_RULES })).toBeNull()
    const r = { ...DEFAULT_MILK_RULES, fromDayNursing: 36, removeLambs: false }
    const raw = serializeMilkRules(r)
    expect(raw).not.toBeNull()
    expect(parseMilkRules(raw)).toEqual(r)
  })
})

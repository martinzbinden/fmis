import { matchesQuery as engineMatches, parseQuery as engineParse } from '@fmis/core/query/engine'
import { describe, expect, it } from 'vitest'
import type { BoardCard } from './board'
import { suggest as engineSuggest } from '@fmis/core/query/engine'
import { boardExamples, boardPresets as presetsOf, boardQueryFields, describeCondition, matchesQuery, parseQuery, suggest, type QueryContext } from './boardQuery'

const card = (p: Partial<BoardCard>): BoardCard =>
  ({
    id: 'x', laufNr: '101', earTag: 'CH113999990017', shortTag: '9999.9001', name: null, sex: 'w', birthDate: '2019-01-01', ageMonths: 84, groupId: null, listIds: [], dry: false, nursing: 0,
    pregnancy: null, expectedBirth: null, lastBirth: null, daysSinceBirth: 100, parity: 3, lactationNumber: 3, litterMean: 2, lastLitterSize: 2, litterAlive: 2, litterDead: 0, ltlMilk: 0.8, performanceRel: 1.05,
    idxPerformance: 100, scc12m: 250, idxScc: 100, sccRelPeers: 120, levels: [], sccLevels: [], intervalDays: 365, lambMilk: null, breedingValue: 110, breedingEstimate: null, reasons: [], reasonScore: 0, healthDays12m: 0, ...p,
  }) as BoardCard
const ctx: QueryContext = { today: '2026-11-14', groupName: (c) => (c.groupId === 'g1' ? 'galt' : null), listNames: (c) => (c.listIds.includes('l1') ? ['Prüfen'] : []), meat: () => 159 }
const hits = (q: string, c: BoardCard) => matchesQuery(c, parseQuery(q), ctx)

describe('parseQuery', () => {
  it('Belegungen: Tage seit Belegung, belegt, KB, Vatertier', () => {
    const served = card({ lastService: { date: '2026-10-25', to: null, kind: 'kb', sire: 'Testbock', daysAgo: 20 }, servicesSinceBirth: 2 })
    const open = card({ lastService: null, servicesSinceBirth: 0 })
    expect(hits('Tage seit Belegung < 30', served)).toBe(true)
    expect(hits('Tage seit Belegung < 30', open)).toBe(false)
    expect(hits('belegt', served)).toBe(true)
    expect(hits('nicht belegt', open)).toBe(true)
    expect(hits('Belegungen >= 2 und KB', served)).toBe(true)
    expect(hits('Natursprung', served)).toBe(false)
    expect(hits('Bock = test', served)).toBe(true)
    expect(hits('Bock = anderer', served)).toBe(false)
  })
  it('Zahlenvergleich mit Alias: ZZ > 200', () => {
    const q = parseQuery('ZZ > 200')
    expect(q.conditions).toHaveLength(1)
    expect(q.errors).toHaveLength(0)
    expect(hits('ZZ > 200', card({ scc12m: 250 }))).toBe(true)
    expect(hits('ZZ > 200', card({ scc12m: 150 }))).toBe(false)
    expect(hits('ZZ > 200', card({ scc12m: null }))).toBe(false)
  })
  it('Zellzahl auch in Zellen je ml: 200000', () => {
    expect(hits('Zellzahl > 200000', card({ scc12m: 250 }))).toBe(true)
    expect(hits('Zellzahl > 200000', card({ scc12m: 150 }))).toBe(false)
  })
  it('Alter mit Einheit: Jahre, Monate, Tage', () => {
    expect(hits('Alter > 6 J', card({ ageMonths: 84 }))).toBe(true)
    expect(hits('Alter > 8 J', card({ ageMonths: 84 }))).toBe(false)
    expect(hits('Alter < 12 Mt', card({ ageMonths: 6 }))).toBe(true)
    expect(hits('Alter > 6', card({ ageMonths: 84 }))).toBe(true)
  })
  it('Wörter statt Zeichen: über, unter, ab, bis', () => {
    expect(hits('Laktation ab 3', card({ lactationNumber: 3 }))).toBe(true)
    expect(hits('Laktation unter 3', card({ lactationNumber: 3 }))).toBe(false)
    expect(hits('ZZ über 200', card({ scc12m: 250 }))).toBe(true)
  })
  it('mehrere Bedingungen mit und, & und ;', () => {
    expect(hits('ZZ > 200 und leer', card({ pregnancy: { result: 'nein' } as never }))).toBe(true)
    expect(hits('ZZ > 200 & leer', card({ pregnancy: { result: 'ja' } as never }))).toBe(false)
    expect(hits('ZZ > 200; Laktation >= 3', card({}))).toBe(true)
  })
  it('Merkmale ohne Wert und Freitext', () => {
    expect(hits('trächtig', card({ pregnancy: { result: 'ja' } as never }))).toBe(true)
    expect(hits('101', card({}))).toBe(true)
    expect(hits('999', card({}))).toBe(true)
    expect(hits('zzz', card({}))).toBe(false)
    expect(hits('101 und ZZ > 300', card({}))).toBe(false)
  })
  it('Auswahlfelder: Gruppe und Liste, auch nur der Anfang', () => {
    expect(hits('Gruppe = galt', card({ groupId: 'g1' }))).toBe(true)
    expect(hits('Gruppe = ga', card({ groupId: 'g1' }))).toBe(true)
    expect(hits('Gruppe != galt', card({ groupId: 'g1' }))).toBe(false)
    expect(hits('Liste = Prüfen', card({ listIds: ['l1'] }))).toBe(true)
  })
  it('Fleischwert über den Kontext', () => {
    expect(hits('Fleischwert > 150', card({}))).toBe(true)
    expect(hits('Fleischwert > 200', card({}))).toBe(false)
  })
  it('unbekanntes Feld oder falscher Wert: Fehler statt stiller Wirkung', () => {
    expect(parseQuery('Foo > 3').errors[0].reason).toMatch(/kein bekanntes Feld/)
    expect(parseQuery('ZZ > viel').errors[0].reason).toMatch(/keine Zahl/)
    expect(parseQuery('Gruppe > galt').errors[0].reason).toMatch(/nur = und !=/)
  })
  it('Komma als Dezimalzeichen', () => {
    expect(hits('Wurfmittel > 1,5', card({ litterMean: 2 }))).toBe(true)
  })
})

describe('describeCondition und suggest', () => {
  it('lesbare Beschreibung mit Einheit', () => {
    expect(describeCondition(parseQuery('ZZ > 200').conditions[0])).toBe('Zellzahl Ø 12 Monate > 200 Tsd./ml')
    expect(describeCondition(parseQuery('Alter > 6 J').conditions[0])).toBe('Alter > 6 J')
  })
  it('Vorschläge: leer → Beispiele, Feldanfang → Felder, Feld → Operatoren', () => {
    expect(suggest('').length).toBeGreaterThan(3)
    expect(suggest('zel').some((s) => /Zellzahl/.test(s.label))).toBe(true)
    expect(suggest('ZZ').map((s) => s.insert)).toContain('ZZ > ')
    expect(suggest('ZZ > 200 und lak').some((s) => /Laktation/.test(s.label))).toBe(true)
  })
})

describe('Vorgefertigte Filtervorschläge sind Formeln', () => {
  it('jede Formel wird erkannt (keine Fehler, mindestens eine Bedingung)', async () => {
    const { boardPresets } = await import('./boardQuery')
    for (const sheep of [true, false]) {
      for (const p of boardPresets(sheep)) {
        // mit den Feldern der Tierart, wie das Dashboard (pages/Board.tsx)
        const q = engineParse(boardQueryFields(sheep), p.formula)
        expect(q.errors, p.name).toHaveLength(0)
        expect(q.conditions.length, p.name).toBeGreaterThan(0)
      }
    }
  })
  it('Zuletzt abgelammt / abgekalbt: Tage seit der letzten Geburt <= 14', async () => {
    const { boardPresets } = await import('./boardQuery')
    const sheep = boardPresets(true).find((p) => p.id === 'p-recent')!
    const cattle = boardPresets(false).find((p) => p.id === 'p-recent')!
    expect(sheep.name).toBe('Zuletzt abgelammt')
    expect(cattle.name).toBe('Zuletzt abgekalbt')
    for (const f of [sheep.formula, cattle.formula]) {
      expect(hits(f, card({ daysSinceBirth: 0 }))).toBe(true)
      expect(hits(f, card({ daysSinceBirth: 14 }))).toBe(true)
      expect(hits(f, card({ daysSinceBirth: 15 }))).toBe(false)
      expect(hits(f, card({ daysSinceBirth: null }))).toBe(false)
    }
  })
  it('Geburt in 30 Tagen: Tage bis zur erwarteten Geburt', () => {
    expect(hits('Tage bis Geburt <= 30', card({ expectedBirth: '2026-12-01' }))).toBe(true)
    expect(hits('Tage bis Geburt <= 30', card({ expectedBirth: '2027-02-01' }))).toBe(false)
    expect(hits('Tage bis Geburt <= 30', card({ expectedBirth: null }))).toBe(false)
  })
})

describe('Gewicht und Tageszunahme (nur Rindvieh)', () => {
  const card = (kg: number, gain: number | null) => ({ weight: { latest: { kg }, gain: gain == null ? null : { gain } } }) as unknown as BoardCard
  const cattle = (q: string, c: BoardCard) => engineMatches(c, engineParse(boardQueryFields(false), q), ctx, () => [])

  it('vergleicht letzte Messung und Zunahme, ohne Messung kein Treffer', () => {
    expect(cattle('Gewicht > 350', card(360, null))).toBe(true)
    expect(cattle('Gewicht > 350 kg', card(340, null))).toBe(false)
    expect(cattle('Zunahme < 600 g', card(300, 550))).toBe(true)
    expect(cattle('Zunahme < 600', card(300, null))).toBe(false)
    expect(cattle('Gewicht > 100', {} as BoardCard)).toBe(false)
  })

  it('bei den Schafen unbekannt', () => {
    expect(engineParse(boardQueryFields(true), 'Gewicht > 40').errors[0].reason).toMatch(/kein bekanntes Feld/)
  })
})

describe('Zu besamen (nur Rindvieh)', () => {
  const fields = boardQueryFields(false)
  const cattle = (q: string, c: BoardCard, x: QueryContext = ctx) => engineMatches(c, engineParse(fields, q), x, () => [])
  const key = (q: string) => engineParse(fields, q).conditions.map((c) => c.field.key)
  /** Rind ohne Geburt, 16 Monate, nie belegt */
  const heifer = (p: Partial<BoardCard> = {}) => card({ earTag: 'CH120900000203', birthDate: '2025-07-10', ageMonths: 16, parity: 0, lastBirth: null, daysSinceBirth: null, lastService: null, servicesSinceBirth: 0, ...p })
  const service = { date: '2026-10-25', to: null, kind: 'kb' as const, sire: 'Teststier', daysAgo: 20 }

  it('Namen: zu besamen, besamen, zu belegen, belegen', () => {
    for (const q of ['zu besamen', 'Zu Besamen', 'zubesamen', 'besamen', 'zu belegen', 'belegen']) expect(key(q), q).toEqual(['zubesamen'])
  })
  it('die ähnlichen Namen bleiben, was sie waren', () => {
    expect(key('besamt')).toEqual(['belegt'])
    expect(key('belegt')).toEqual(['belegt'])
    expect(key('nicht belegt')).toEqual(['nichtbelegt'])
    expect(key('Besamung')).toEqual(['kb'])
    expect(key('Besamungen >= 2')).toEqual(['belegungen'])
    expect(key('Tage seit Besamung < 30')).toEqual(['tagebel'])
    expect(key('Belegt mit = Teststier')).toEqual(['vater'])
    // ein Merkmal nimmt keinen Wert: Fehler statt stiller Wirkung
    expect(engineParse(fields, 'besamen > 2').errors).toHaveLength(1)
  })
  it('Vorgaben Rindvieh ohne Regeln im Kontext: Rind nach Erstkalbealter 24 Monate, Kuh ab Tag 45', () => {
    expect(cattle('zu besamen', heifer())).toBe(true)
    expect(cattle('zu besamen', heifer({ birthDate: '2025-11-10', ageMonths: 12 }))).toBe(false)
    expect(cattle('zu besamen', heifer({ lastService: service, servicesSinceBirth: 1 }))).toBe(false)
    expect(cattle('besamt', heifer({ lastService: service, servicesSinceBirth: 1 }))).toBe(true)
    expect(cattle('zu besamen', card({ lastBirth: '2026-09-01', daysSinceBirth: 74, servicesSinceBirth: 0 }))).toBe(true)
    expect(cattle('zu besamen', card({ lastBirth: '2026-10-20', daysSinceBirth: 25, servicesSinceBirth: 0 }))).toBe(false)
    expect(cattle('zu besamen', heifer({ sex: 'm' }))).toBe(false)
  })
  it('Regeln der Gruppe des Tiers aus dem Kontext', () => {
    const x: QueryContext = { ...ctx, serviceRules: (c) => (c.groupId === 'g1' ? { erstkalbenMonate: 27, besamenAbTage: 60 } : { erstkalbenMonate: 24, besamenAbTage: 45 }) }
    expect(cattle('zu besamen', heifer(), x)).toBe(true)
    expect(cattle('zu besamen', heifer({ groupId: 'g1' }), x)).toBe(false)
    expect(cattle('zu besamen', heifer({ groupId: 'g1', birthDate: '2025-05-10', ageMonths: 18 }), x)).toBe(true)
  })
  it('kombinierbar mit Gewicht und Gruppe', () => {
    const heavy = heifer({ groupId: 'g1', weight: { latest: { kg: 400 }, gain: null } as never })
    expect(cattle('zu besamen und Gewicht > 380', heavy)).toBe(true)
    expect(cattle('zu besamen und Gewicht > 380', heifer({ weight: { latest: { kg: 360 }, gain: null } as never }))).toBe(false)
    expect(cattle('zu besamen und Gruppe = galt', heavy)).toBe(true)
    expect(cattle('zu besamen und Gruppe = galt', heifer())).toBe(false)
  })
  it('Vorschläge beim Tippen', () => {
    const labels = (typed: string) => engineSuggest(fields, typed).map((s) => s.label)
    for (const typed of ['zu b', 'zub', 'besam', 'beleg']) expect(labels(typed).some((l) => l.startsWith('zu besamen')), typed).toBe(true)
    expect(labels('besam')).toContain('belegt seit der letzten Geburt')
    expect(engineSuggest(fields, 'zub')[0].insert).toBe('zubesamen')
  })
  it('Vorgabe «Zu besamen» und Beispiel nur beim Rindvieh', () => {
    const p = presetsOf(false).find((x) => x.id === 'p-service')!
    expect(p).toMatchObject({ name: 'Zu besamen', short: 'Besam.', formula: 'zu besamen', builtin: true })
    expect(key(p.formula)).toEqual(['zubesamen'])
    expect(presetsOf(true).some((x) => x.id === 'p-service')).toBe(false)
    expect(new Set(presetsOf(false).map((x) => x.id)).size).toBe(presetsOf(false).length)
    expect(boardExamples(false).some((e) => e.q === 'zu besamen')).toBe(true)
    expect(boardExamples(true).some((e) => e.q === 'zu besamen')).toBe(false)
  })
  it('bei den Schafen unbekannt: Freitext, kein Merkmal', () => {
    expect(engineParse(boardQueryFields(true), 'zu besamen').conditions).toHaveLength(0)
    expect(parseQuery('zu besamen').free).toBe('zu besamen')
  })
})

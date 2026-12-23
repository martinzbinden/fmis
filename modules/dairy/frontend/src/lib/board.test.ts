import { describe, expect, it } from 'vitest'
import { applyFilters, matchesFilter } from '@fmis/core/filters/filterModel'
import { boardFields, boardPresets, boardSorts, breedingBadge, buildColumns, cardsInColumn, columnKey, serviceDue, serviceTarget, sortCards, type BoardCard } from './board'
import { clearTargets, draftSize, effectiveGroup, groupByTarget, pruneDraft, setTargets, summarizeDraft } from './boardDraft'

const card = (p: Partial<BoardCard> = {}): BoardCard => ({
  id: 'a',
  laufNr: '101',
  earTag: 'CH 000.0000.0101',
  shortTag: '0000.0101',
  name: null,
  sex: 'w',
  birthDate: '2020-01-01',
  ageMonths: 82,
  groupId: null,
  listIds: [],
  dry: false,
  nursing: 0,
  pregnancy: null,
  expectedBirth: null,
  lastBirth: null,
  daysSinceBirth: null,
  parity: 3,
  lactationNumber: 3,
  litterMean: null,
  lastLitterSize: null,
  litterAlive: null,
  litterDead: null,
  ltlMilk: null,
  performanceRel: null,
  idxPerformance: null,
  scc12m: null,
  idxScc: null,
  sccRelPeers: null,
  levels: [],
  sccLevels: [],
  trend: null,
  weighings: 0,
  intervalDays: null,
  lambMilk: null,
  breedingValue: null,
  breedingEstimate: null,
  reasons: [],
  reasonScore: 0,
  healthDays12m: 0,
  ...p,
})

const refs = { groups: [{ id: 'g1', name: 'Melkgruppe' }, { id: 'g2', name: 'Galtgruppe' }], lists: [{ id: 'l1', name: 'Ausmerzen prüfen' }] }
const ctx = { today: '2026-11-10' }

describe('Felder und Vorlagen', () => {
  const fields = boardFields('dairy_schafe', 'sheep', refs)

  it('alle mitgelieferten Filter beziehen sich auf vorhandene Felder', () => {
    for (const p of boardPresets('sheep')) for (const c of p.conditions) expect(fields.some((f) => f.key === c.field), `${p.name}: ${c.field}`).toBe(true)
  })

  it('Vorlagen erkennen Trächtigkeit, Alter und Geburtstermin', () => {
    const presets = new Map(boardPresets('sheep').map((p) => [p.id, p]))
    const preg = card({ pregnancy: { result: 'ja', date: '2026-10-01', examiner: null, method: null, weeks: null } })
    expect(matchesFilter(preg, presets.get('p-pregnant')!, fields, ctx)).toBe(true)
    expect(matchesFilter(card(), presets.get('p-pregnant')!, fields, ctx)).toBe(false)
    expect(matchesFilter(card({ ageMonths: 80 }), presets.get('p-old')!, fields, ctx)).toBe(true)
    expect(matchesFilter(card({ ageMonths: 70 }), presets.get('p-old')!, fields, ctx)).toBe(false)
    expect(matchesFilter(card({ expectedBirth: '2026-11-25' }), presets.get('p-soon')!, fields, ctx)).toBe(true)
    expect(matchesFilter(card({ expectedBirth: '2027-02-01' }), presets.get('p-soon')!, fields, ctx)).toBe(false)
  })

  it('Gruppe ohne Zuordnung heisst «none»; Merklisten sind mehrwertig', () => {
    const g = fields.find((f) => f.key === 'group')!
    expect(g.get(card())).toBe('none')
    expect(g.get(card({ groupId: 'g1' }))).toBe('g1')
    const l = fields.find((f) => f.key === 'list')!
    expect(l.get(card({ listIds: ['l1', 'l2'] }))).toEqual(['l1', 'l2'])
  })

  it('Ausmerzbereiche aus den Gründen, ohne Doppel', () => {
    const area = fields.find((f) => f.key === 'area')!
    const reasons = [
      { area: 'euter' as const, weight: 2, text: 'x' },
      { area: 'euter' as const, weight: 1, text: 'y' },
      { area: 'alter' as const, weight: 0, text: 'z' },
    ]
    expect(area.get(card({ reasons }))).toEqual(['euter', 'alter'])
  })

  it('Einfärben und Ausblenden auf Karten', () => {
    const presets = boardPresets('sheep')
    const modes = { 'p-old': 'only' as const, 'p-dry': 'color' as const }
    expect(applyFilters(card({ ageMonths: 10 }), presets, modes, fields, ctx).visible).toBe(false)
    expect(applyFilters(card({ ageMonths: 90, dry: true }), presets, modes, fields, ctx)).toMatchObject({ visible: true, colors: ['grau'] })
  })

  it('Rinder: Begriffe passen zur Tierart', () => {
    const cattle = boardFields('dairy', 'cattle', refs)
    expect(cattle.find((f) => f.key === 'lastBirth')!.label).toBe('Letzte Abkalbung')
    expect(cattle.find((f) => f.key === 'litter')).toBeUndefined()
    expect(fields.find((f) => f.key === 'lastBirth')!.label).toBe('Letzte Ablammung')
  })
})

describe('Sortierung', () => {
  const a = card({ id: 'a', laufNr: '9', ageMonths: 30, lastBirth: '2026-03-01', expectedBirth: '2027-01-01', reasonScore: 1 })
  const b = card({ id: 'b', laufNr: '10', ageMonths: 100, lastBirth: '2026-06-01', expectedBirth: '2026-12-01', reasonScore: 5 })
  const c = card({ id: 'c', laufNr: null, earTag: 'CH 1', ageMonths: null, lastBirth: null, expectedBirth: null, reasonScore: 0 })

  it('nach Nummer natürlich, ohne Nummer am Ende', () => {
    expect(sortCards([c, b, a], 'nr').map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })
  it('Alter: älteste zuerst, unbekannt am Ende', () => {
    expect(sortCards([a, c, b], 'age').map((x) => x.id)).toEqual(['b', 'a', 'c'])
  })
  it('letzte Geburt: jüngste zuerst', () => {
    expect(sortCards([a, c, b], 'birth').map((x) => x.id)).toEqual(['b', 'a', 'c'])
  })
  it('erwartete Geburt: früheste zuerst', () => {
    expect(sortCards([a, c, b], 'expected').map((x) => x.id)).toEqual(['b', 'a', 'c'])
  })
  it('Ausmerz-Punkte: meiste zuerst', () => {
    expect(sortCards([a, c, b], 'score').map((x) => x.id)).toEqual(['b', 'a', 'c'])
  })
  it('letzte Belegung: jüngste zuerst, ohne am Ende', () => {
    const s = (date: string) => ({ date, to: null, kind: 'kb' as const, sire: null, daysAgo: 0 })
    const x = { ...a, lastService: s('2026-09-01') }
    const y = { ...b, lastService: s('2026-10-15') }
    expect(sortCards([c, x, y], 'service').map((v) => v.id)).toEqual(['b', 'a', 'c'])
  })
  it('Zucht-Mehrwert: höchster zuerst, ohne Wert am Ende', () => {
    const v = new Map([['a', 120], ['b', -40]])
    expect(sortCards([b, c, a], 'lambValue', (k) => v.get(k.id) ?? null).map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('Spalten', () => {
  const lists = [
    { id: 'l1', name: 'Ausmerzen prüfen', color: null, notes: null, created_by: null, created_at: '', archived_at: null },
    { id: 'l2', name: 'Alt', color: null, notes: null, created_by: null, created_at: '', archived_at: '2026-01-01' },
  ]
  const cols = buildColumns(refs.groups, lists)

  it('Gruppen, «Ohne Gruppe», dann nicht archivierte Merklisten', () => {
    expect(cols.map((c) => c.key)).toEqual(['g:g1', 'g:g2', 'g:none', 'l:l1'])
    expect(columnKey('group', null)).toBe('g:none')
  })

  it('Karten je Spalte; Gruppe mit Entwurf', () => {
    const cards = [card({ id: 'a', groupId: 'g1', listIds: ['l1'] }), card({ id: 'b', groupId: null })]
    const groupOf = (id: string) => (id === 'b' ? 'g2' : 'g1')
    expect(cardsInColumn(cols[0], cards, groupOf).map((c) => c.id)).toEqual(['a'])
    expect(cardsInColumn(cols[1], cards, groupOf).map((c) => c.id)).toEqual(['b'])
    expect(cardsInColumn(cols[2], cards, groupOf)).toEqual([])
    expect(cardsInColumn(cols[3], cards, groupOf).map((c) => c.id)).toEqual(['a'])
  })
})

describe('Entwurf Gruppenwechsel', () => {
  const current = new Map<string, string | null>([
    ['a', 'g1'],
    ['b', 'g1'],
    ['c', null],
  ])

  it('setzt Ziele und lässt Tiere in ihrer Gruppe unberührt', () => {
    const d = setTargets({}, ['a', 'b', 'c'], 'g1', current)
    expect(d).toEqual({ c: 'g1' })
    expect(draftSize(d)).toBe(1)
  })

  it('zurück in die ursprüngliche Gruppe löscht den Eintrag', () => {
    let d = setTargets({}, ['a'], 'g2', current)
    expect(d).toEqual({ a: 'g2' })
    d = setTargets(d, ['a'], 'g1', current)
    expect(d).toEqual({})
  })

  it('«ohne Gruppe» ist ein gültiges Ziel', () => {
    const d = setTargets({}, ['a'], null, current)
    expect(d).toEqual({ a: null })
    expect(effectiveGroup(d, 'a', current)).toBeNull()
    expect(effectiveGroup(d, 'b', current)).toBe('g1')
  })

  it('fasst nach Herkunft und Ziel zusammen', () => {
    const d = setTargets({}, ['a', 'b', 'c'], 'g2', current)
    const names: Record<string, string> = { g1: 'Melk', g2: 'Galt' }
    const lines = summarizeDraft(d, current, (id) => (id ? names[id] : 'Ohne Gruppe'))
    // alphabetisch nach Herkunft: «Melk» vor «Ohne Gruppe»
    expect(lines).toEqual([
      { from: 'g1', to: 'g2', ids: ['a', 'b'] },
      { from: null, to: 'g2', ids: ['c'] },
    ])
  })

  it('gruppiert nach Ziel und räumt einzelne Tiere ab', () => {
    const d = setTargets({}, ['a', 'c'], 'g2', current)
    expect([...groupByTarget(d).entries()]).toEqual([['g2', ['a', 'c']]])
    expect(clearTargets(d, ['a'])).toEqual({ c: 'g2' })
  })

  it('streicht Überholtes', () => {
    const d = { a: 'g2', b: 'g1', c: 'weg', zzz: 'g2' } as Record<string, string | null>
    const pruned = pruneDraft(d, current, (id) => id !== 'weg')
    expect(pruned).toEqual({ a: 'g2' })
  })
})

describe('Zwischenablammzeit', () => {
  it('Mittel der Abstände, null unter zwei Geburten', async () => {
    const { birthInterval } = await import('./board')
    const b = (d: string) => ({ birth_date: d }) as never
    expect(birthInterval({ births: [b('2025-01-01')] })).toBeNull()
    expect(birthInterval({ births: [b('2025-01-01'), b('2025-12-27'), b('2026-12-22')] })).toBe(360)
  })
})

describe('Abgesetzte Lämmer letzter Wurf', () => {
  it('lebend geboren minus saugend, nie negativ, 0 ohne Geburt', async () => {
    const { weanedOfLastLitter } = await import('./board')
    expect(weanedOfLastLitter({ litterAlive: 3, nursing: 0 })).toBe(3)
    expect(weanedOfLastLitter({ litterAlive: 3, nursing: 2 })).toBe(1)
    expect(weanedOfLastLitter({ litterAlive: 1, nursing: 2 })).toBe(0)
    expect(weanedOfLastLitter({ litterAlive: null, nursing: 0 })).toBe(0)
  })

  it('litterOfCard: Wurf als Lamm-Symbole', async () => {
    const { litterOfCard } = await import('./board')
    expect(litterOfCard({ litterAlive: 3, litterDead: 1, nursing: 1, bucketLambs: 1 })?.young).toEqual(['saugt', 'eimer', 'weg', 'tot'])
    expect(litterOfCard({ litterAlive: 2, litterDead: null, nursing: 5, bucketLambs: 0 })?.young).toEqual(['saugt', 'saugt'])
    expect(litterOfCard({ litterAlive: null, litterDead: null, nursing: 2 })?.young).toEqual(['saugt', 'saugt'])
    expect(litterOfCard({ litterAlive: null, litterDead: null, nursing: 0 })).toBeNull()
  })
})

describe('Badge Belegung / Trächtigkeit', () => {
  const today = '2026-11-19'
  const svc = (date: string) => ({ date, to: null, kind: 'natursprung' as const, sire: 'Testbock', daysAgo: 0 })
  const preg = (result: 'ja' | 'nein' | 'unsicher', date: string) => ({ result, date, examiner: null, method: null, weeks: null })
  it('belegt seit der letzten Geburt: Herz mit Tagen', () => {
    expect(breedingBadge({ lastService: svc('2026-11-01'), lastBirth: '2026-03-01', pregnancy: null }, today)).toMatchObject({ kind: 'belegt', days: 18 })
  })
  it('Belegung vor der letzten Geburt zählt nicht', () => {
    expect(breedingBadge({ lastService: svc('2025-10-01'), lastBirth: '2026-03-01', pregnancy: null }, today)).toBeNull()
  })
  it('trächtig: Tage seit der Meldung', () => {
    expect(breedingBadge({ lastService: svc('2026-09-01'), lastBirth: null, pregnancy: preg('ja', '2026-10-20') }, today)).toMatchObject({ kind: 'traechtig', days: 79 })
  })
  it('leer nur, wenn nach der Belegung festgestellt', () => {
    expect(breedingBadge({ lastService: svc('2026-09-01'), lastBirth: null, pregnancy: preg('nein', '2026-10-20') }, today)).toMatchObject({ kind: 'leer' })
    expect(breedingBadge({ lastService: svc('2026-11-01'), lastBirth: null, pregnancy: preg('nein', '2026-10-20') }, today)).toMatchObject({ kind: 'belegt', days: 18 })
  })
})

describe('Zu besamen (Rindvieh)', () => {
  const today = '2026-11-19'
  const rules = { erstkalbenMonate: 24, besamenAbTage: 45 }
  const svc = (date: string) => ({ date, to: null, kind: 'kb' as const, sire: 'Teststier', daysAgo: 0 })
  const preg = (result: 'ja' | 'nein' | 'unsicher', date: string) => ({ result, date, examiner: null, method: null, weeks: null })
  /** Rind ohne Geburt, 16 Monate */
  const heifer = (p: Partial<BoardCard> = {}) => card({ birthDate: '2025-07-19', ageMonths: 16, parity: 0, lactationNumber: null, lastBirth: null, daysSinceBirth: null, ...p })
  /** Kuh, vor 60 Tagen abgekalbt */
  const cow = (p: Partial<BoardCard> = {}) => card({ lastBirth: '2026-09-20', daysSinceBirth: 60, ...p })
  const due = (c: BoardCard, r = rules) => serviceDue(c, r, today)

  it('Solldatum: Erstkalbealter minus Tragzeit bzw. Tage nach der Abkalbung', () => {
    // 24 Monate = 30.08.2026, minus 283 Tage
    expect(serviceTarget({ birthDate: '2024-08-30', lastBirth: null }, rules)).toBe('2025-11-20')
    // Monatsende: 31.08. + 30 Monate = 28.02.
    expect(serviceTarget({ birthDate: '2024-08-31', lastBirth: null }, { ...rules, erstkalbenMonate: 30 })).toBe('2026-05-21')
    expect(serviceTarget({ birthDate: '2020-01-01', lastBirth: '2026-09-20' }, rules)).toBe('2026-11-04')
    expect(serviceTarget({ birthDate: null, lastBirth: null }, rules)).toBeNull()
  })
  it('Rind ohne Geburt: ab dem Solldatum, ohne Geburtsdatum nie', () => {
    expect(due(heifer())).toBe(true)
    // 24 Monate = 29.08.2027, minus 283 Tage = 19.11.2026
    expect(due(heifer({ birthDate: '2025-08-29' }))).toBe(true)
    expect(due(heifer({ birthDate: '2025-08-30' }))).toBe(false)
    expect(due(heifer({ birthDate: null }))).toBe(false)
  })
  it('Kuh: ab der Wartezeit nach der Abkalbung, das Alter zählt nicht', () => {
    expect(due(cow())).toBe(true)
    expect(due(cow({ lastBirth: '2026-10-05' }))).toBe(true)
    expect(due(cow({ lastBirth: '2026-10-06' }))).toBe(false)
  })
  it('belegt, trächtig oder unsicher: nicht zu besamen', () => {
    // Rind ohne Geburt: jede Belegung zählt als «belegt»
    expect(due(heifer({ lastService: svc('2026-11-01'), servicesSinceBirth: 1 }))).toBe(false)
    expect(due(cow({ lastService: svc('2026-11-01'), servicesSinceBirth: 1 }))).toBe(false)
    expect(due(heifer({ lastService: svc('2026-09-01'), pregnancy: preg('ja', '2026-10-20') }))).toBe(false)
    expect(due(heifer({ lastService: svc('2026-09-01'), pregnancy: preg('unsicher', '2026-10-20') }))).toBe(false)
    expect(due(cow({ pregnancy: preg('ja', '2026-11-10') }))).toBe(false)
  })
  it('leer nach der Belegung: wieder zu besamen; neu belegt nach «leer»: nicht', () => {
    expect(due(heifer({ lastService: svc('2026-09-01'), pregnancy: preg('nein', '2026-10-20') }))).toBe(true)
    expect(due(heifer({ lastService: svc('2026-11-01'), pregnancy: preg('nein', '2026-10-20') }))).toBe(false)
    expect(due(cow({ pregnancy: preg('nein', '2026-11-10') }))).toBe(true)
  })
  it('Belegung vor der letzten Abkalbung zählt nicht', () => {
    expect(due(cow({ lastService: svc('2025-12-10'), servicesSinceBirth: 0 }))).toBe(true)
  })
  it('männlich, kastriert und zur Mast gewählt: nie', () => {
    expect(due(heifer({ sex: 'm' }))).toBe(false)
    expect(due(heifer({ sex: 'k' }))).toBe(false)
    expect(due(heifer({ choice: 'mast' }))).toBe(false)
    expect(due(heifer({ choice: 'zucht' }))).toBe(true)
    expect(due(heifer({ choice: 'eher_nein' }))).toBe(true)
  })
  it('Ausmerzliste: «schlachten» nie, «leben» wie ohne', () => {
    expect(due(cow({ cullMark: 'schlachten' }))).toBe(false)
    expect(due(cow({ cullMark: 'leben' }))).toBe(true)
  })
  it('Regel 0 schaltet aus (Vorgabe Schafe); eigene Grenzen gelten', () => {
    expect(due(heifer(), { erstkalbenMonate: 0, besamenAbTage: 45 })).toBe(false)
    expect(due(cow(), { erstkalbenMonate: 24, besamenAbTage: 0 })).toBe(false)
    expect(due(heifer({ birthDate: '2025-10-19' }), { erstkalbenMonate: 22, besamenAbTage: 45 })).toBe(true)
    expect(due(cow(), { erstkalbenMonate: 24, besamenAbTage: 70 })).toBe(false)
  })
})

describe('Sortieren nach Gewicht und Tageszunahme', () => {
  const c = (id: string, kg: number | null, gain: number | null) =>
    ({ id, laufNr: id, earTag: id, weight: kg == null ? null : { latest: { kg }, gain: gain == null ? null : { gain } } }) as unknown as BoardCard
  const cards = [c('1', null, null), c('2', 300, 900), c('3', 450, null), c('4', 380, 600)]

  it('schwerste bzw. höchste Zunahme zuerst, ohne Wert ans Ende', () => {
    expect(sortCards(cards, 'weight').map((x) => x.id)).toEqual(['3', '4', '2', '1'])
    expect(sortCards(cards, 'gain').map((x) => x.id)).toEqual(['2', '4', '1', '3'])
  })

  it('nur beim Rindvieh wählbar', () => {
    expect(boardSorts(false).map((s) => s.key)).toContain('gain')
    expect(boardSorts(true).map((s) => s.key)).not.toContain('weight')
  })
})

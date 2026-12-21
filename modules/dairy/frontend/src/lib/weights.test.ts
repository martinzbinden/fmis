import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { SYNC_TABLES } from '../db/tables'
import { gainText, weightText, weightTip } from './cardInfo'
import { draftKey, entryFor, loadCalvedIds, measureList, previousWeight, readMeasureSession, writeMeasureSession } from './messen'
import { buildWeights, loadWeights, parseWeightInput, saveWeight, type WeightData } from './weights'
import type { Animal } from '../types'

// Alle Ohrmarken und Werte erfunden.
const A = '00000000-0000-4000-8000-000000000001'
const OFF = '00000000-0000-4000-8000-000000000002'
const TODAY = '2026-12-01'

describe('parseWeightInput', () => {
  it('Messband: Lebendgewicht aus dem Brustumfang, Komma erlaubt', () => {
    expect(parseWeightInput('messband', '160')).toEqual({ value: 160, kg: 331, girthCm: 160 })
    expect(parseWeightInput('messband', ' 160,5 ')).toMatchObject({ value: 160.5, girthCm: 160.5 })
  })
  it('ausserhalb der Formel oder keine Zahl: mit Grund', () => {
    expect(parseWeightInput('messband', '60')).toEqual({ error: 'Brustumfang 70–260 cm' })
    expect(parseWeightInput('messband', '300')).toEqual({ error: 'Brustumfang 70–260 cm' })
    expect(parseWeightInput('waage', '5')).toEqual({ error: 'Gewicht 15–2000 kg' })
    expect(parseWeightInput('auge', '12a')).toEqual({ error: 'Keine Zahl' })
    expect(parseWeightInput('waage', '-300')).toEqual({ error: 'Keine Zahl' })
    expect(parseWeightInput('waage', '')).toBeNull()
  })
})

const data = (p: Partial<WeightData>): WeightData => ({ animals: [{ id: A, ear_tag: 'CH120999900001', birth_date: '2025-10-01', sex: 'w' }], births: [], offspring: [], weights: [], estimates: [], ...p })
const scale = (weigh_date: string, weight_kg: number) => ({ animal_id: A, offspring_id: null, weigh_date, weight_kg, updated_at: `${weigh_date}T10:00:00Z` })
const tape = (estimate_date: string, weight_kg: number, extra: Partial<WeightData['estimates'][number]> = {}) => ({ animal_id: A, estimate_date, method: 'messband' as const, basis: 'lg' as const, weight_kg, girth_cm: 150, updated_at: `${estimate_date}T10:00:00Z`, ...extra })
const one = (d: Partial<WeightData>) => buildWeights(data(d), TODAY).get(A)

describe('buildWeights: letztes Gewicht und Tageszunahme', () => {
  it('jüngste Messung aller Methoden, Schlachtgewicht und Zukunft zählen nicht', () => {
    const w = one({ weights: [scale('2026-10-01', 300), scale('2027-01-01', 999)], estimates: [tape('2026-11-01', 330), tape('2026-11-20', 180, { method: 'auge', basis: 'sg' })] })!
    expect(w.latest).toMatchObject({ date: '2026-11-01', method: 'messband', kg: 330 })
    expect(w.measurements).toHaveLength(2)
  })
  it('am selben Tag gilt die Waage', () => {
    const w = one({ weights: [scale('2026-11-01', 340)], estimates: [tape('2026-11-01', 330), tape('2026-11-01', 300, { method: 'auge' })] })!
    expect(w.latest).toMatchObject({ method: 'waage', kg: 340 })
  })
  it('ohne Lebendgewicht kein Eintrag', () => {
    expect(one({ estimates: [tape('2026-11-01', 180, { basis: 'sg' })] })).toBeUndefined()
  })
  it('Zunahme seit erfasstem Geburtsgewicht (Wägung am Geburtstag)', () => {
    const w = one({ weights: [scale('2025-10-01', 40), scale('2026-10-01', 405)] })!
    expect(w.gain).toMatchObject({ basis: 'geburt', gain: 1000 })
    expect(gainText(w.gain!, TODAY)).toBe('1000 g/Tag seit Geburt')
  })
  it('Geburtsgewicht vom Nachkommen, auch Wägungen vor der Ohrmarke', () => {
    const w = one({
      births: [{ id: 'b', birth_date: '2025-10-01' }],
      offspring: [{ id: OFF, birth_id: 'b', animal_key: 'CH120999900001', sex: 'w', stillborn: false, birth_weight_kg: 40 }],
      weights: [{ ...scale('2026-10-01', 405), animal_id: null, offspring_id: OFF }],
    })!
    expect(w.birthWeight).toBe(40)
    expect(w.gain).toMatchObject({ basis: 'geburt', gain: 1000 })
  })
  it('ohne Geburtsgewicht: aus zwei Messungen, ab der ersten', () => {
    const w = one({ weights: [scale('2026-11-01', 360)], estimates: [tape('2026-10-02', 330)] })!
    expect(w.gain).toMatchObject({ basis: 'waegung', gain: 1000, fromDate: '2026-10-02' })
    expect(gainText(w.gain!, TODAY)).toBe('1000 g/Tag seit 02.10.')
  })
  it('eine Messung ohne jede Grundlage: keine Zunahme (keine Vorgabe)', () => {
    expect(one({ weights: [scale('2026-11-01', 360)] })!.gain).toBeNull()
  })
  it('eine Messung, Geburtsgewichte anderer erfasst: geschätzt mit «≈»', () => {
    const w = one({
      offspring: [{ id: OFF, birth_id: 'x', animal_key: null, sex: 'w', stillborn: false, birth_weight_kg: 40 }],
      weights: [scale('2026-10-01', 405)],
    })!
    expect(w.gain).toMatchObject({ basis: 'geschaetzt', gain: 1000 })
    expect(gainText(w.gain!, TODAY)).toBe('≈ 1000 g/Tag seit Geburt')
    expect(weightTip(w, TODAY).note).toContain('≈ Geburtsgewicht nicht erfasst')
  })
  it('Karte und Info', () => {
    const w = one({ estimates: [tape('2026-11-28', 330.5)] })!
    expect(weightText(w.latest, TODAY)).toBe('330.5 kg · Messband · vor 3 T.')
    expect(weightTip(w, TODAY).rows).toEqual([{ label: '28.11.2026', value: '330.5 kg · Messband 150 cm' }])
  })
})

let pg: PGlite

beforeAll(async () => {
  // Testumgebung ohne Browser: wer erfasst hat, steht im localStorage
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
  pg = new PGlite()
  // nur die Spalten, die gebraucht werden; alle Spalten der Sync-Tabellen (db/tables.ts), Typen wie im Schema
  const types: Record<string, string> = { id: 'uuid primary key', animal_id: 'uuid', offspring_id: 'uuid', weigh_date: 'date', estimate_date: 'date', weight_kg: 'numeric(6,1)', girth_cm: 'numeric(5,1)', fat_class: 'smallint', updated_at: 'timestamptz', deleted_at: 'timestamptz', changed_at: 'timestamptz' }
  const table = (name: 'animal_weights' | 'carcass_estimates' | 'data_history') => `create table ${name} (${SYNC_TABLES[name].map((c) => `"${c}" ${types[c] ?? 'text'}`).join(', ')});`
  await pg.exec(`
    ${table('animal_weights')} ${table('carcass_estimates')} ${table('data_history')}
    create table animals (id uuid primary key, ear_tag text, birth_date date, sex text, deleted_at timestamptz);
    create table births (id uuid primary key, dam_id uuid, birth_date date, deleted_at timestamptz);
    create table birth_offspring (id uuid primary key, birth_id uuid, animal_key text, sex text, stillborn boolean, birth_weight_kg numeric(5,1), deleted_at timestamptz);
    create table lactations (animal_id uuid, deleted_at timestamptz);
    create table milk_tests (animal_id uuid, calving_date date, lactation_number int, deleted_at timestamptz);
    insert into animals (id, ear_tag, birth_date, sex) values ('${A}', 'CH120999900001', '2025-10-01', 'w');
  `)
}, 60_000)
afterAll(async () => {
  await pg.close()
})

describe('saveWeight: nochmals speichern ändert den Eintrag', () => {
  beforeEach(async () => {
    await pg.exec('truncate animal_weights, carcass_estimates')
  })
  const rows = async (t: string) => (await pg.query<Record<string, unknown>>(`select * from ${t} where deleted_at is null order by 1`)).rows

  it('Messband: ein Eintrag je Tag, Brustumfang und Gewicht zusammen', async () => {
    expect(await saveWeight(pg, { animalId: A, date: TODAY, method: 'messband', value: 160 })).toEqual({ kg: 331, updated: false })
    expect(await saveWeight(pg, { animalId: A, date: TODAY, method: 'messband', value: 170 })).toEqual({ kg: 391, updated: true })
    const r = await rows('carcass_estimates')
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ kind: 'gewicht', method: 'messband', basis: 'lg' })
    expect([Number(r[0].weight_kg), Number(r[0].girth_cm)]).toEqual([391, 170])
    await saveWeight(pg, { animalId: A, date: '2026-11-30', method: 'messband', value: 169 })
    expect(await rows('carcass_estimates')).toHaveLength(2)
  })
  it('Auge: lebend und Schlachtgewicht bleiben getrennt', async () => {
    await saveWeight(pg, { animalId: A, date: TODAY, method: 'auge', value: 300 })
    await saveWeight(pg, { animalId: A, date: TODAY, method: 'auge', value: 160, basis: 'sg' })
    expect((await saveWeight(pg, { animalId: A, date: TODAY, method: 'auge', value: 310 })).updated).toBe(true)
    expect((await rows('carcass_estimates')).map((r) => `${r.basis} ${Number(r.weight_kg)}`).sort()).toEqual(['lg 310', 'sg 160'])
  })
  it('Waage: ändert auch eine Wägung vor der Ohrmarke, statt zu verdoppeln', async () => {
    await pg.query('insert into birth_offspring (id, animal_key, stillborn) values ($1, $2, false)', [OFF, 'CH120999900001'])
    await pg.query("insert into animal_weights (id, offspring_id, weigh_date, weight_kg, notes, updated_at) values ($1, $2, $3, 300, 'früh', now())", ['00000000-0000-4000-8000-000000000003', OFF, TODAY])
    expect(await saveWeight(pg, { animalId: A, date: TODAY, method: 'waage', value: 305.5 })).toEqual({ kg: 305.5, updated: true })
    const r = await rows('animal_weights')
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ animal_id: A, offspring_id: OFF, notes: 'früh' })
    expect((await loadWeights(pg, TODAY)).get(A)!.latest).toMatchObject({ date: TODAY, kg: 305.5, method: 'waage' })
    await pg.query('delete from birth_offspring')
  })
  it('ungültig: nichts gespeichert', async () => {
    await expect(saveWeight(pg, { animalId: A, date: TODAY, method: 'messband', value: 20 })).rejects.toThrow('Brustumfang')
    expect(await rows('carcass_estimates')).toHaveLength(0)
  })
})

describe('Maske «Rinder messen»', () => {
  const animal = (id: string, lauf_nr: string, sex: 'w' | 'm' = 'w') => ({ id, lauf_nr, sex, ear_tag: `CH1209999${lauf_nr}` }) as Animal
  const animals = [animal('k', '12'), animal('r', '9'), animal('s', '10', 'm'), animal('j', '2')]
  const base = { group: '', calved: new Set(['k']), groupOf: (id: string) => (id === 'k' || id === 's' ? 'g' : null), extra: [] as string[] }

  it('Vorgabe: weiblich ohne Abkalbung nach Laufnummer; Gruppe: alle darin; Dazugenommene zuoberst', () => {
    expect(measureList(animals, base).map((a) => a.id)).toEqual(['j', 'r'])
    expect(measureList(animals, { ...base, group: 'g' }).map((a) => a.id)).toEqual(['s', 'k'])
    expect(measureList(animals, { ...base, extra: ['s', 'r', 'gibtsnicht'] }).map((a) => a.id)).toEqual(['s', 'r', 'j'])
  })
  it('abgekalbt: Geburt, Laktation oder Milchprüfung', async () => {
    await pg.exec(`
      insert into births (id, dam_id) values ('${OFF}', '${A}');
      insert into lactations (animal_id) values ('00000000-0000-4000-8000-00000000000a');
      insert into milk_tests (animal_id, lactation_number) values ('00000000-0000-4000-8000-00000000000b', 1);
      insert into milk_tests (animal_id) values ('00000000-0000-4000-8000-00000000000c');
    `)
    expect([...(await loadCalvedIds(pg))].map((x) => x.slice(-1)).sort()).toEqual(['1', 'a', 'b'])
  })
  it('Eintrag des Tags und letztes anderes Gewicht', () => {
    const w = one({ weights: [scale('2026-11-01', 340)], estimates: [tape('2026-12-01', 350)] })!
    expect(entryFor(w.measurements, TODAY, 'messband')?.kg).toBe(350)
    expect(entryFor(w.measurements, TODAY, 'waage')).toBeNull()
    expect(previousWeight(w.measurements, TODAY, 'messband')?.kg).toBe(340)
    expect(previousWeight(w.measurements, TODAY, 'waage')?.kg).toBe(350)
  })
  it('merkt sich den Stand nur für heute', () => {
    const m = new Map<string, string>()
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
    const s = { date: '2026-11-30', method: 'waage' as const, group: 'g', extra: ['a'], drafts: { [draftKey('2026-11-30', 'waage', 'a')]: '4' } }
    writeMeasureSession('dairy', TODAY, s, store)
    expect(readMeasureSession('dairy', TODAY, store)).toEqual(s)
    expect(readMeasureSession('dairy', '2026-12-02', store)).toEqual({ date: '2026-12-02', method: 'messband', group: '', extra: [], drafts: {} })
  })
})

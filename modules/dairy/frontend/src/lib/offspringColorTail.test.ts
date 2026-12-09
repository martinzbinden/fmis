import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Farbe und Schwanzlänge je Lamm (schema/0042): Geburt erfassen, bearbeiten, TVD-Seite.
// Schreiben direkt in die Testdatenbank (ohne Verlauf, Sync, Rückgängig); Teilzeilen ergänzen wie upsertRow.
vi.mock('../db/write', () => ({
  upsertRow: async (pg: PGlite, table: string, row: Record<string, unknown>) => {
    const cols = Object.keys(row)
    await pg.query(
      `insert into "${table}" (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
       on conflict (id) do update set ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`,
      cols.map((c) => row[c]),
    )
  },
  softDeleteRow: async () => {},
}))
vi.mock('./sireCheck', () => ({ loadSireDoubts: async () => new Set<string>() }))

import { recordBirth, type BirthInput, type OffspringInput } from './recordBirth'
import { loadBirthForEdit, saveBirthEdit } from './editBirth'
import { loadTvdBirths } from './tvdBirths'
import type { Animal } from '../types'

const DAM: Animal = {
  id: '11111111-1111-4111-8111-111111111111', ear_tag: 'CH12399000001', name: null, breed_code: 'MIL', birth_date: null, sex: 'w', status: 'aktiv',
  entry_date: null, exit_date: null, notes: null, updated_at: '', deleted_at: null, lauf_nr: '901',
}

let pg: PGlite

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(`
    create table animals (id uuid primary key, ear_tag text, lauf_nr text, name text, breed_code text, deleted_at timestamptz);
    create table pedigree (id uuid primary key, animal_key text, ear_tag text, sire_key text, dam_key text, breed_code text, name text,
      birth_date date, sex text, source text, deleted_at timestamptz);
    create table births (id uuid primary key, dam_id uuid, birth_date date, parity integer, sire_key text, sire_ear_tag text, sire_name text,
      sire_chosen boolean, ease integer, conception_date date, source text, import_key text, notes text, updated_at timestamptz, deleted_at timestamptz);
    create table birth_offspring (id uuid primary key, birth_id uuid, ear_tag text, animal_key text, sex text, stillborn boolean, died_24h boolean,
      died_on date, import_key text, loss_cause text, birth_weight_kg numeric(5,1), tvd_reported_on date,
      color text check (color in ('andere', 'braun', 'braunweiss', 'elb', 'farbig', 'gämsfarbig', 'gescheckt', 'grau', 'schwarz', 'schwarzweiss', 'weiss')),
      tail_length_cm numeric(4,1) check (tail_length_cm > 0), deleted_at timestamptz);
    create table animal_journal (id uuid primary key, offspring_id uuid, deleted_at timestamptz);
    insert into animals (id, ear_tag, lauf_nr, breed_code) values ('${DAM.id}', '${DAM.ear_tag}', '901', 'MIL');
  `)
}, 60_000) // pglite startet im vollen Testlauf langsam
beforeEach(async () => {
  await pg.exec('truncate birth_offspring, births, pedigree')
})
afterAll(async () => {
  await pg.close()
})

const lamb = (p: Partial<OffspringInput> = {}): OffspringInput => ({ ear_tag: '', sex: 'w', fate: 'lebend', birth_weight_kg: null, tag_later: true, ...p })
const input = (offspring: OffspringInput[]): BirthInput => ({
  dam: DAM, birth_date: '2027-01-20', sire: { key: null, ear_tag: '', name: '' }, ease: null, conception_date: null, parity: 1, notes: null, offspring,
})
const stored = async () =>
  (await pg.query<{ color: string | null; tail: string | null; kg: string | null }>('select color, tail_length_cm::text as tail, birth_weight_kg::text as kg from birth_offspring order by import_key')).rows

describe('recordBirth: Farbe und Schwanzlänge', () => {
  it('speichert Farbe, Schwanzlänge (eine Nachkommastelle) und Gewicht je Lamm', async () => {
    await recordBirth(pg, input([lamb({ color: 'weiss', tail_length_cm: 22.54, birth_weight_kg: 4.9 }), lamb({ sex: 'm', color: 'schwarz' })]))
    expect(await stored()).toEqual([
      { color: 'weiss', tail: '22.5', kg: '4.9' },
      { color: 'schwarz', tail: null, kg: null },
    ])
  })
  it('ohne Angaben (Rinder) bleiben beide Felder leer', async () => {
    await recordBirth(pg, input([lamb()]))
    expect(await stored()).toEqual([{ color: null, tail: null, kg: null }])
  })
})

describe('saveBirthEdit: Farbe und Schwanzlänge', () => {
  it('lädt, ändert und lässt Unverändertes stehen', async () => {
    const { birthId } = await recordBirth(pg, input([lamb({ color: 'braun', tail_length_cm: 20 }), lamb({ sex: 'm' })]))
    const before = (await loadBirthForEdit(pg, birthId, [DAM]))!
    expect(before.offspring.map((o) => [o.color, o.tail_length_cm])).toEqual([['braun', 20], [null, null]])
    const edit = { ...before, offspring: [{ ...before.offspring[0] }, { ...before.offspring[1], color: 'grau' as const, tail_length_cm: 23.5 }] }
    await saveBirthEdit(pg, edit, before, [DAM])
    expect(await stored()).toEqual([
      { color: 'braun', tail: '20.0', kg: null },
      { color: 'grau', tail: '23.5', kg: null },
    ])
  })
  it('Schwanzlänge lässt sich wieder leeren', async () => {
    const { birthId } = await recordBirth(pg, input([lamb({ color: 'weiss', tail_length_cm: 21 })]))
    const before = (await loadBirthForEdit(pg, birthId, [DAM]))!
    await saveBirthEdit(pg, { ...before, offspring: [{ ...before.offspring[0], tail_length_cm: null }] }, before, [DAM])
    expect(await stored()).toEqual([{ color: 'weiss', tail: null, kg: null }])
  })
})

describe('loadTvdBirths: Farbe, Gewicht, Schwanzlänge', () => {
  it('Schafe: ohne Farbe gilt weiss; Gewicht und Schwanzlänge wie erfasst', async () => {
    await recordBirth(pg, input([lamb({ ear_tag: '', birth_weight_kg: 4.6, tail_length_cm: 22.5, color: 'gämsfarbig' }), lamb({ sex: 'm' })]))
    const [b] = await loadTvdBirths(pg, '2027-01-01', 'sheep')
    expect(b.offspring.map((l) => [l.color, l.birthWeightKg, l.tailLengthCm])).toEqual([
      ['gämsfarbig', 4.6, 22.5],
      ['weiss', null, null],
    ])
  })
  it('Rinder: keine Farbe und Schwanzlänge, Gewicht bleibt', async () => {
    await recordBirth(pg, input([lamb({ birth_weight_kg: 41 })]))
    const [b] = await loadTvdBirths(pg, '2027-01-01', 'cattle')
    expect(b.offspring.map((l) => [l.color, l.birthWeightKg, l.tailLengthCm])).toEqual([[null, 41, null]])
  })
})

import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Soft-Delete direkt in der Testdatenbank (ohne Verlauf, Sync, Rückgängig)
vi.mock('../db/write', () => ({
  softDeleteRow: async (pg: PGlite, table: string, id: string) => {
    await pg.query(`update "${table}" set deleted_at = now() where id = $1`, [id])
  },
}))

const { ANIMAL_REFS, OFFSPRING_REFS, animalEdits, planBirthRemoval, planOffspringRemoval, removeBirth, removeOffspring, summarizeRefs } = await import('./removeBirth')

const DAM = '11111111-1111-4111-8111-111111111111'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let pg: PGlite
let next = 1

/** Geburt der Mutter Berta (CH99990001) mit Nachkommen; lebende mit Ohrmarke bekommen ein Tier und einen Stammbaum-Eintrag wie bei recordBirth. */
async function birth(source: 'manual' | 'import', offspring: { ear_tag?: string; stillborn?: boolean }[]) {
  const birthId = uuid(next++)
  await pg.query(`insert into births (id, dam_id, birth_date, source, import_key) values ($1, $2, '2027-02-10', $3, 'CH99990001|2027-02-10')`, [birthId, DAM, source])
  const out: { id: string; animalId: string | null }[] = []
  for (const [i, o] of offspring.entries()) {
    const id = uuid(next++)
    await pg.query(
      `insert into birth_offspring (id, birth_id, ear_tag, animal_key, sex, stillborn, died_24h, import_key) values ($1, $2, $3, $3, 'w', $4, false, $5)`,
      [id, birthId, o.ear_tag ?? null, o.stillborn ?? false, `CH99990001|2027-02-10|#${i}`],
    )
    let animalId: string | null = null
    if (o.ear_tag && !o.stillborn) {
      animalId = uuid(next++)
      await pg.query(`insert into animals (id, ear_tag, birth_date, entry_date, status) values ($1, $2, '2027-02-10', '2027-02-10', 'aktiv')`, [animalId, o.ear_tag])
      await pg.query(`insert into pedigree (id, animal_key, dam_key, birth_date, source) values ($1, $2, 'CH99990001', '2027-02-10', 'manual')`, [uuid(next++), o.ear_tag])
    }
    out.push({ id, animalId })
  }
  return { birthId, offspring: out }
}

const alive = async (table: string, id: string) => (await pg.query(`select 1 from "${table}" where id = $1 and deleted_at is null`, [id])).rows.length === 1

beforeAll(async () => {
  pg = new PGlite()
  const refTables = new Map<string, Set<string>>()
  for (const [t, c] of [...ANIMAL_REFS, ...OFFSPRING_REFS]) refTables.set(t, (refTables.get(t) ?? new Set()).add(c))
  refTables.delete('births')
  let sql = `
    create table animals (id uuid primary key, ear_tag text, name text, lauf_nr text, notes text, status text, birth_date date, entry_date date, exit_date date, deleted_at timestamptz);
    create table births (id uuid primary key, dam_id uuid, birth_date date, source text, import_key text, sire_key text, deleted_at timestamptz);
    create table birth_offspring (id uuid primary key, birth_id uuid, ear_tag text, animal_key text, sex text, stillborn boolean, died_24h boolean,
      died_on date, import_key text, tvd_reported_on date, deleted_at timestamptz);
    create table pedigree (id uuid primary key, animal_key text, sire_key text, dam_key text, birth_date date, source text, deleted_at timestamptz);
    create table lamb_selection (id uuid primary key, animal_key text, offspring_id uuid, deleted_at timestamptz);
    create table movement_docs (id uuid primary key, animals text, deleted_at timestamptz);
    create table yogurt_batches (id uuid primary key, cows text, deleted_at timestamptz);
    insert into animals (id, ear_tag, status) values ('${DAM}', 'CH99990001', 'aktiv');
  `
  for (const t of ['pedigree_breeding_values', 'pedigree_info', 'conformation_scores', 'pedigree_performance']) sql += `create table ${t} (id uuid primary key, animal_key text, deleted_at timestamptz);\n`
  for (const [t, cols] of refTables) {
    if (t === 'matings') cols.add('sire_key')
    sql += `create table ${t} (id uuid primary key, ${[...cols].map((c) => `${c} ${c === 'sire_key' ? 'text' : 'uuid'}`).join(', ')}, deleted_at timestamptz);\n`
  }
  await pg.exec(sql)
}, 60_000) // pglite startet im vollen Testlauf langsam
beforeEach(async () => {
  await pg.exec(`delete from birth_offspring; delete from births; delete from pedigree; delete from lamb_selection; delete from animal_weights; delete from animal_journal;
    delete from animals where id <> '${DAM}'`)
})
afterAll(async () => {
  await pg.close()
})

describe('Hilfen', () => {
  it('zählt Bezüge je Art, eine Zeile nur einmal', () => {
    expect(summarizeRefs([{ label: 'Gewichte', id: 'a' }, { label: 'Gewichte', id: 'a' }, { label: 'Gewichte', id: 'b' }, { label: 'Absetzen', id: 'c' }])).toEqual(['Gewichte (2)', 'Absetzen (1)'])
  })
  it('erkennt ein inzwischen bearbeitetes Tier', () => {
    expect(animalEdits({ status: 'aktiv', exit_date: null, name: null, lauf_nr: null, notes: null })).toEqual([])
    expect(animalEdits({ status: 'abgang', exit_date: '2027-03-01', name: 'Berta', lauf_nr: null, notes: null })).toHaveLength(2)
  })
})

describe('Nachkommen entfernen', () => {
  it('entfernt Nachkomme, Tier, eigenen Stammbaum-Eintrag und Vorauswahl', async () => {
    const { offspring } = await birth('manual', [{ ear_tag: 'CH99990011' }, { ear_tag: 'CH99990012' }])
    await pg.query(`insert into lamb_selection (id, animal_key, offspring_id) values ($1, 'CH99990011', $2)`, [uuid(next++), offspring[0].id])
    const plan = await planOffspringRemoval(pg, offspring[0].id)
    expect(plan.blockers).toEqual([])
    expect(plan.animal?.id).toBe(offspring[0].animalId)
    expect(plan.deletes.map((d) => d.table).sort()).toEqual(['animals', 'birth_offspring', 'lamb_selection', 'pedigree'])
    await removeOffspring(pg, offspring[0].id)
    expect(await alive('birth_offspring', offspring[0].id)).toBe(false)
    expect(await alive('animals', offspring[0].animalId!)).toBe(false)
    expect(await alive('birth_offspring', offspring[1].id)).toBe(true)
    expect(await alive('animals', offspring[1].animalId!)).toBe(true)
    expect((await pg.query(`select 1 from pedigree where animal_key = 'CH99990012' and deleted_at is null`)).rows).toHaveLength(1)
  })

  it('verweigert, wenn am Tier etwas hängt, und nennt es', async () => {
    const { offspring } = await birth('manual', [{ ear_tag: 'CH99990011' }, { stillborn: true }])
    await pg.query(`insert into animal_weights (id, animal_id, offspring_id) values ($1, $2, $3)`, [uuid(next++), offspring[0].animalId, offspring[0].id])
    const plan = await planOffspringRemoval(pg, offspring[0].id)
    expect(plan.blockers).toEqual(['Gewichte (1)'])
    expect(plan.todo).toMatch(/Abgang auf der Tierseite/)
    await expect(removeOffspring(pg, offspring[0].id)).rejects.toThrow(/Gewichte/)
    expect(await alive('animals', offspring[0].animalId!)).toBe(true)
  })

  it('verweigert nach der TVD-Meldung und bei Einträgen zum Lamm ohne Ohrmarke', async () => {
    const { offspring } = await birth('manual', [{}, {}])
    await pg.query(`update birth_offspring set tvd_reported_on = '2027-02-12' where id = $1`, [offspring[0].id])
    await pg.query(`insert into animal_journal (id, offspring_id) values ($1, $2)`, [uuid(next++), offspring[1].id])
    expect((await planOffspringRemoval(pg, offspring[0].id)).blockers[0]).toMatch(/TVD/)
    expect((await planOffspringRemoval(pg, offspring[1].id)).blockers).toEqual(['Journal-Einträge (1)'])
  })

  it('lässt ein Tier mit anderem Geburtsdatum und einen Stammbaum-Eintrag aus dem Import stehen', async () => {
    const { offspring } = await birth('manual', [{ ear_tag: 'CH99990011' }, { stillborn: true }])
    await pg.query(`update animals set birth_date = '2026-01-01' where id = $1`, [offspring[0].animalId])
    await pg.query(`update pedigree set source = 'import' where animal_key = 'CH99990011'`)
    const plan = await planOffspringRemoval(pg, offspring[0].id)
    expect(plan.animal).toBeNull()
    expect(plan.deletes.map((d) => d.table)).toEqual(['birth_offspring'])
  })

  it('der letzte Nachkomme bleibt', async () => {
    const { offspring } = await birth('manual', [{ ear_tag: 'CH99990011' }])
    await expect(removeOffspring(pg, offspring[0].id)).rejects.toThrow(/letzte Nachkomme/)
  })
})

describe('Ganze Geburt entfernen', () => {
  it('entfernt Geburt, Nachkommen und ihre Tiere; Mutter bleibt', async () => {
    const { birthId, offspring } = await birth('manual', [{ ear_tag: 'CH99990011' }])
    await removeBirth(pg, birthId)
    expect(await alive('births', birthId)).toBe(false)
    expect(await alive('birth_offspring', offspring[0].id)).toBe(false)
    expect(await alive('animals', offspring[0].animalId!)).toBe(false)
    expect(await alive('animals', DAM)).toBe(true)
  })

  it('nicht bei einer Geburt aus dem Herdebuch-Import und nicht, wenn an einem Nachkommen etwas hängt', async () => {
    const imported = await birth('import', [{}])
    expect((await planBirthRemoval(pg, imported.birthId)).blockers).toEqual(['aus dem Herdebuch-Import: dort korrigieren'])
    const manual = await birth('manual', [{ ear_tag: 'CH99990013' }])
    await pg.query(`insert into animal_journal (id, animal_id) values ($1, $2)`, [uuid(next++), manual.offspring[0].animalId])
    expect((await planBirthRemoval(pg, manual.birthId)).blockers).toEqual(['CH99990013: Journal-Einträge (1)'])
    await expect(removeBirth(pg, manual.birthId)).rejects.toThrow(/Journal/)
    expect(await alive('births', manual.birthId)).toBe(true)
  })
})

import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getUndoSteps } from '@fmis/core/undo'
import { SYNC_TABLES } from '../db/tables'
import { createDirectMilking, planGroupImport, type DirectMilking } from './directMilking'

const tags = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `CH${prefix}${String(i + 1).padStart(4, '0')}`)

// gleiche Fälle wie backend/app/test_reader_groups.py
describe('planGroupImport', () => {
  const plan = (groups: string[][], seen: string[], open: number | null) => planGroupImport(groups.map((t, i) => ({ group_id: String(i + 1), tags: t })), new Set(seen), open, 12)
  const A = tags('00009991', 12)
  const B = tags('00009992', 12)

  it('füllt zuerst die offene Bank', () => {
    const p = plan([tags('00009999', 3)], [], 9)
    expect(p).toMatchObject({ banks_opened: 0, groups: [{ tags: tags('00009999', 3), new_bank: false }] })
  })
  it('volle Bank: die nächste', () => {
    const p = plan([tags('00009999', 5)], [], 10)
    expect(p.groups[0].tags).toHaveLength(5)
    expect(p.banks_opened).toBe(1)
  })
  it('keine offene Bank', () => {
    expect(plan([tags('00009999', 13)], [], null)).toMatchObject({ banks_opened: 2, groups: [{ new_bank: false }] })
  })
  it('jede weitere Gruppe beginnt eine neue Bank', () => {
    expect(plan([A.slice(0, 11), B], [], null)).toMatchObject({ banks_opened: 2, groups: [{ new_bank: false }, { new_bank: true }] })
  })
  it('weitere Gruppe nach voller Bank öffnet nur eine', () => {
    expect(plan([A, B.slice(0, 2)], [], 0)).toMatchObject({ banks_opened: 1, groups: [{}, { new_bank: true }] })
  })
  it('leere offene Bank wird benutzt', () => {
    expect(plan([A.slice(0, 3)], [], 0)).toMatchObject({ banks_opened: 0, groups: [{ new_bank: false }] })
  })
  it('erste Gruppe bringt nichts Neues, offene Bank leer: die zweite beginnt dort', () => {
    expect(plan([A.slice(0, 2), B.slice(0, 2)], A.slice(0, 2), 0)).toMatchObject({ banks_opened: 0, groups: [{}, { new_bank: false }] })
  })
  it('erste Gruppe schon da und Bank belegt: die zweite beginnt neu', () => {
    expect(plan([A.slice(0, 4), B.slice(0, 2)], A.slice(0, 4), 4)).toMatchObject({ banks_opened: 1, groups: [{ already_there: 4 }, { new_bank: true }] })
  })
  it('Doppelte innerhalb des Abrufs', () => {
    const [a, b, c] = tags('00009999', 3)
    expect(plan([[a, b, a], [b, c]], [], null).groups).toMatchObject([{ tags: [a, b], already_there: 1 }, { tags: [c], already_there: 1, found: 2 }])
  })
  it('schon Vorhandenes übersprungen', () => {
    const t = tags('00009999', 4)
    expect(plan([t], [t[0], t[2]], null).groups[0]).toMatchObject({ tags: [t[1], t[3]], already_there: 2, found: 4 })
  })
  it('leere Gruppe zählt nicht als erste', () => {
    expect(plan([[], B.slice(0, 1)], [], 5)).toMatchObject({ banks_opened: 0, groups: [{ found: 0, tags: [] }, { new_bank: false }] })
  })
  it('`seen` bleibt unverändert', () => {
    const seen = new Set(['CH000099990009'])
    planGroupImport([{ group_id: '1', tags: tags('00009999', 2) }], seen, null, 12)
    expect([...seen]).toEqual(['CH000099990009'])
  })
})

const DAY = '2026-06-10'
const T0 = Date.parse('2026-06-10T16:00:00Z')
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
/** Lesung wie vom Gerät: lange Form mit Nullen, dazu die kurze Ohrmarke */
const read = (n: number) => ({ tag: `CH00009999${String(n).padStart(4, '0')}`, ear_tag: `CH9999${String(n).padStart(4, '0')}` })
const reads = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => read(from + i))

let pg: PGlite
let now = T0
let milking: DirectMilking
const target = { date: DAY, capacity: 12 }

beforeAll(async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
  pg = new PGlite()
  const sql = (f: string) => readFileSync(new URL(`../../../schema/${f}`, import.meta.url), 'utf8')
  await pg.exec(`
    create table animals (id uuid primary key, ear_tag text, name text, status text, deleted_at timestamptz);
    ${sql('0005_milking.sql')} ${sql('0034_slot_milk.sql')} ${sql('0043_slot_no_weigh.sql')}
    create table data_history (${SYNC_TABLES.data_history.map((c) => `"${c}" ${c === 'id' ? 'uuid primary key' : 'text'}`).join(', ')});
  `)
}, 60_000)
afterAll(() => pg.close())
beforeEach(async () => {
  await pg.exec('truncate milking_slots, milking_banks, animal_journal, animals')
  // 1: Kurzform, 2: Langform mit Prüfziffer, 3: gleiche Marke zweimal, 4: gelöscht
  await pg.exec(`
    insert into animals (id, ear_tag, lauf_nr, status, deleted_at) values
      ('${uuid(1)}', 'CH9999.0001', '11', 'aktiv', null),
      ('${uuid(2)}', 'CH113999900025', '12', 'aktiv', null),
      ('${uuid(30)}', 'CH99990003', null, 'abgang', null),
      ('${uuid(31)}', 'CH113999900033', '13', 'aktiv', null),
      ('${uuid(4)}', 'CH99990004', '14', 'aktiv', now());
  `)
  now = T0
  milking = createDirectMilking(pg, () => now)
})

interface Slot { bank: number; position: number; original_position: number; transponder: string | null; ear_tag: string; animal_id: string | null; read_at: Date }
const slots = async (date = DAY) =>
  (await pg.query<Slot>('select b.bank_number as bank, s.* from milking_slots s join milking_banks b on b.id = s.bank_id where b.session_date = $1 and s.deleted_at is null and b.deleted_at is null order by b.bank_number, s.position', [date])).rows
const places = async () => (await slots()).map((s) => `${s.bank}/${s.position}`)
const banks = async (date = DAY) =>
  (await pg.query<{ id: string; bank_number: number; closed: boolean; capacity: number }>('select id, bank_number, capacity, closed_at is not null as closed from milking_banks where session_date = $1 and deleted_at is null order by bank_number', [date])).rows
const readAll = async (list: { tag: string; ear_tag: string }[]) => {
  for (const r of list) await milking.read(r, target)
}
/** Platz von Hand, wie addManual der Seite */
const byHand = async (animal: number | null, position: number, earTag = `CH9999000${animal}`) => {
  const [open] = (await banks()).filter((b) => !b.closed)
  await pg.query('insert into milking_slots (id, bank_id, position, original_position, ear_tag, animal_id, read_at) values (gen_random_uuid(), $1, $2, $2, $3, $4, $5)', [open.id, position, earTag, animal && uuid(animal), new Date(now).toISOString()])
}

describe('Live-Lesung', () => {
  it('öffnet die erste Bank, ordnet Kurz- und Langform zu, Uhr des Handys', async () => {
    expect(await milking.read(read(1), target)).toEqual({ kind: 'added', bank: 1, place: 1 })
    expect(await milking.read(read(2), target)).toEqual({ kind: 'added', bank: 1, place: 2 })
    expect(await banks()).toMatchObject([{ bank_number: 1, capacity: 12, closed: false }])
    const rows = await slots()
    expect(rows).toMatchObject([
      { position: 1, original_position: 1, transponder: 'CH000099990001', ear_tag: 'CH9999.0001', animal_id: uuid(1) },
      { position: 2, original_position: 2, transponder: 'CH000099990002', ear_tag: 'CH113999900025', animal_id: uuid(2) },
    ])
    expect(rows[0].read_at.getTime()).toBe(T0)
  })
  it('ohne «Rückgängig»-Schritt, ein Abruf dagegen schon', async () => {
    const before = getUndoSteps().length
    await milking.read(read(1), target)
    expect(getUndoSteps()).toHaveLength(before)
    await milking.addRecent([read(2)], target)
    expect(getUndoSteps().length).toBeGreaterThan(before)
  })
  it('geht in den Sync', async () => {
    await milking.read(read(1), target)
    const [bank] = await banks()
    const { rows } = await pg.query<{ table_name: string }>('select table_name from sync_outbox where row_id = $1 or row_id = (select id from milking_slots) order by 1', [bank.id])
    expect(rows.map((r) => r.table_name)).toEqual(['milking_banks', 'milking_slots'])
  })
  it('gleiche Marke zweimal: das aktive Tier; unbekannt oder gelöscht: ohne Tier', async () => {
    await readAll([read(3), read(4), read(77)])
    expect(await slots()).toMatchObject([{ animal_id: uuid(31) }, { animal_id: null, ear_tag: 'CH99990004' }, { animal_id: null, ear_tag: 'CH99990077' }])
  })
  it('Bank voll: schliessen und die nächste öffnen', async () => {
    await readAll(reads(101, 113))
    expect(await banks()).toMatchObject([{ bank_number: 1, closed: true }, { bank_number: 2, closed: false }])
    expect((await places()).slice(-2)).toEqual(['1/12', '2/1'])
  })
  it('gleichzeitige Lesungen: verschiedene Plätze, nur eine neue Bank', async () => {
    const r = await Promise.all([read(101), read(102)].map((t) => milking.read(t, target)))
    expect(r).toEqual([{ kind: 'added', bank: 1, place: 1 }, { kind: 'added', bank: 1, place: 2 }])
    await Promise.all(reads(103, 113).map((t) => milking.read(t, target)))
    expect(await banks()).toHaveLength(2)
    // gleicher Transponder doppelt gemeldet
    const twice = await Promise.all([milking.read(read(120), target), milking.read(read(120), target)])
    expect(twice.map((x) => x?.kind)).toEqual(['added', 'skipped'])
  })
  it('schon in der offenen Bank: übersprungen, auch nach 60 s', async () => {
    await milking.read(read(1), target)
    now += 120_000
    expect(await milking.read(read(1), target)).toEqual({ kind: 'skipped', text: '11 · 9999.0001 (schon auf Platz 1)' })
  })
  it('innert 60 s auch in der nächsten Bank nicht; jede Lesung beginnt die Frist neu', async () => {
    await milking.read(read(1), target)
    await milking.nextBank(target)
    now += 50_000
    expect(await milking.read(read(1), target)).toEqual({ kind: 'skipped', text: '11 · 9999.0001 (Wiederholung)' })
    now += 50_000
    expect(await milking.read(read(1), target)).toMatchObject({ kind: 'skipped' })
    now += 60_000
    expect(await milking.read(read(1), target)).toEqual({ kind: 'added', bank: 2, place: 1 })
  })
  it('dasselbe Tier schon von Hand in der Bank: Platz nennen', async () => {
    await milking.nextBank(target)
    await byHand(1, 1)
    await byHand(null, 2, '9999.0077')
    expect(await milking.read(read(1), target)).toEqual({ kind: 'skipped', text: '11 · 9999.0001 (schon auf Platz 1)' })
    expect(await milking.read(read(77), target)).toEqual({ kind: 'skipped', text: '9999.0077 (schon auf Platz 2)' })
  })
  it('Platz nach dem höchsten, auch nach Entfernen und Verschieben', async () => {
    await readAll(reads(101, 103))
    await pg.query("update milking_slots set deleted_at = now() where transponder = 'CH000099990102'")
    await pg.query("update milking_slots set position = 5 where transponder = 'CH000099990101'")
    expect(await milking.read(read(104), target)).toMatchObject({ place: 6 })
    expect(await places()).toEqual(['1/3', '1/5', '1/6'])
  })
  it('von Hand überbelegt: nächste Bank; gewählte Plätze je Bank gelten', async () => {
    await milking.nextBank({ date: DAY, capacity: 2 })
    await byHand(1, 1)
    await byHand(2, 2)
    await byHand(31, 3, 'CH113999900033')
    expect(await milking.read(read(101), { date: DAY, capacity: 2 })).toEqual({ kind: 'added', bank: 2, place: 1 })
  })
  it('Banknummer: höchste des Tages + 1, gelöschte zählen nicht (wie am Server)', async () => {
    for (let i = 0; i < 3; i++) await milking.nextBank(target)
    await pg.exec('update milking_banks set deleted_at = now() where bank_number = 1')
    await milking.nextBank(target)
    expect((await banks()).map((b) => b.bank_number)).toEqual([2, 3, 4])
    await pg.exec('update milking_banks set deleted_at = now() where bank_number = 4')
    await milking.nextBank(target)
    expect((await banks()).map((b) => b.bank_number)).toEqual([2, 3, 4])
  })
  it('Datum der Seite; ein anderer Tag stört nicht', async () => {
    await milking.read(read(1), target)
    expect(await milking.read(read(2), { date: '2026-06-11', capacity: 12 })).toEqual({ kind: 'added', bank: 1, place: 1 })
    expect(await slots('2026-06-11')).toHaveLength(1)
  })
  it('abgeschlossener Tag: Meldung statt neuer Bank; nach dem Öffnen geht dieselbe Marke sofort', async () => {
    await milking.read(read(1), target)
    await milking.closeDay(DAY)
    const r = await milking.read(read(2), target)
    expect(r).toMatchObject({ kind: 'closed' })
    expect(r).toHaveProperty('text', expect.stringContaining('9999.0002'))
    expect(await banks()).toMatchObject([{ closed: true }])
    await pg.exec('update milking_banks set closed_at = null')
    expect(await milking.read(read(2), target)).toEqual({ kind: 'added', bank: 1, place: 2 })
  })
  it('Fehler: Meldung mit Ohrmarke, die nächste läuft weiter, nochmals lesen geht sofort', async () => {
    await pg.exec("alter table milking_slots add constraint test_fail check (transponder <> 'CH000099990101')")
    const r = await Promise.all([read(101), read(102)].map((t) => milking.read(t, target)))
    await pg.exec('alter table milking_slots drop constraint test_fail')
    expect(r[0]).toMatchObject({ kind: 'failed', text: expect.stringContaining('9999.0101') })
    expect(r[1]).toEqual({ kind: 'added', bank: 1, place: 1 })
    expect(await banks()).toHaveLength(1)
    expect(await milking.read(read(101), target)).toMatchObject({ kind: 'added', place: 2 })
  })
  it('nach dem Verlassen: Eingetroffenes wird gespeichert, Neues nicht', async () => {
    const early = milking.read(read(1), target)
    milking.stop()
    expect(await milking.read(read(2), target)).toBeNull()
    expect(await early).toMatchObject({ kind: 'added' })
    await expect(milking.addRecent([read(3)], target)).rejects.toThrow('verlassen')
    expect(await slots()).toHaveLength(1)
  })
  it('Abschliessen wartet auf schon eingetroffene Lesungen', async () => {
    void milking.read(read(1), target)
    await milking.closeDay(DAY)
    expect(await slots()).toHaveLength(1)
    expect(await banks()).toMatchObject([{ closed: true }])
  })
})

describe('Neuste holen', () => {
  it('nur bis zu den freien Plätzen, der Rest wartet', async () => {
    await readAll(reads(101, 110))
    expect(await milking.addRecent(reads(109, 113), target)).toEqual({ found: 5, added: 2, already_there: 2, waiting: 1, by_hand: [] })
    expect(await banks()).toHaveLength(1)
    expect((await places()).slice(-2)).toEqual(['1/11', '1/12'])
    // Bank voll: alles Neue wartet
    expect(await milking.addRecent([read(120)], target)).toMatchObject({ added: 0, waiting: 1 })
  })
  it('ohne offene Bank eine neue', async () => {
    expect(await milking.addRecent(reads(101, 103), target)).toMatchObject({ added: 3, waiting: 0 })
    expect(await places()).toEqual(['1/1', '1/2', '1/3'])
  })
  it('schon da: letzte 3 h, auch von Hand entfernt oder von einem anderen Tag; nicht aus gelöschter Bank', async () => {
    await readAll(reads(101, 102))
    await pg.query("update milking_slots set deleted_at = now() where transponder = 'CH000099990101'")
    now += 2 * 3_600_000
    expect(await milking.addRecent(reads(101, 102), { date: '2026-06-11', capacity: 12 })).toMatchObject({ added: 0, already_there: 2 })
    await pg.exec('update milking_banks set deleted_at = now()')
    expect(await milking.addRecent(reads(101, 102), target)).toMatchObject({ added: 2, already_there: 0 })
  })
  it('älter als 3 h zählt wieder als neu', async () => {
    await milking.read(read(101), target)
    await milking.nextBank(target)
    now += 3 * 3_600_000 + 1
    expect(await milking.addRecent([read(101)], target)).toMatchObject({ added: 1, already_there: 0 })
  })
  it('Tier von Hand in der offenen Bank: schon da, mit Platz', async () => {
    await milking.nextBank(target)
    await byHand(1, 1)
    expect(await milking.addRecent([read(1), read(2)], target)).toEqual({ found: 2, added: 1, already_there: 1, waiting: 0, by_hand: ['11 · 9999.0001 (schon auf Platz 1)'] })
  })
})

describe('Gruppen holen', () => {
  const group = (id: string, list: ReturnType<typeof reads>) => ({ group_id: id, name: `Gruppe ${id}`, tags: list })
  it('jede weitere Gruppe in einer neuen Bank, Ergebnis je Gruppe', async () => {
    const r = await milking.addGroups([group('1', reads(101, 111)), group('2', [read(111), ...reads(201, 212)])], target)
    expect(r).toEqual({
      groups: [
        { group_id: '1', name: 'Gruppe 1', found: 11, added: 11, already_there: 0 },
        { group_id: '2', name: 'Gruppe 2', found: 13, added: 12, already_there: 1 },
      ],
      added: 23, already_there: 1, banks_opened: 2,
    })
    expect(await banks()).toMatchObject([{ bank_number: 1, closed: true }, { bank_number: 2, closed: false }])
    const p = await places()
    expect([p[10], p[11], p[22]]).toEqual(['1/11', '2/1', '2/12'])
  })
  it('über die volle Bank hinaus: weitere Bänke wie geplant', async () => {
    await readAll(reads(101, 110))
    const r = await milking.addGroups([group('1', reads(201, 215))], target)
    expect(r.banks_opened).toBe(2)
    expect((await banks()).map((b) => b.closed)).toEqual([true, true, false])
    expect((await places()).pop()).toBe('3/1')
  })
  it('nur von Hand Aufgenommenes: keine neue Bank', async () => {
    await milking.nextBank(target)
    await byHand(1, 1)
    expect(await milking.addGroups([group('1', [read(1)]), group('2', [read(1)])], target)).toMatchObject({ added: 0, already_there: 2, banks_opened: 0 })
    expect(await banks()).toHaveLength(1)
  })
  it('Fehler unterwegs: nichts gespeichert', async () => {
    await pg.exec("alter table milking_slots add constraint test_fail check (transponder <> 'CH000099990102')")
    await expect(milking.addGroups([group('1', reads(101, 103))], target)).rejects.toThrow()
    await pg.exec('alter table milking_slots drop constraint test_fail')
    expect(await banks()).toHaveLength(0)
    expect(await milking.addGroups([group('1', reads(101, 103))], target)).toMatchObject({ added: 3 })
  })
})

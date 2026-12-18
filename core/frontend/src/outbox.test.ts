import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { clearSent, describeRejected, readOutbox, revertRejected } from './outbox'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'

let pg: PGlite
const put = (table: string, id: string, at: string) =>
  pg.query(
    `insert into sync_outbox (table_name, row_id, updated_at) values ($1, $2, $3)
     on conflict (table_name, row_id) do update set updated_at = excluded.updated_at`,
    [table, id, at],
  )
const ids = async () => (await readOutbox(pg)).map((e) => e.id).sort()

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(`create table sync_outbox (
    table_name text not null, row_id uuid not null, updated_at timestamptz not null default now(),
    primary key (table_name, row_id))`)
}, 60_000) // pglite startet im vollen Testlauf langsam
beforeEach(async () => {
  await pg.exec('delete from sync_outbox')
})
afterAll(async () => {
  await pg.close()
})

describe('clearSent', () => {
  it('entfernt gesendete Einträge', async () => {
    await put('usage_entries', A, '2026-10-18T10:00:00.123Z')
    await put('usage_entries', B, '2026-10-18T10:00:01.456Z')
    const sent = await readOutbox(pg)
    expect(await clearSent(pg, sent)).toBe(2)
    expect(await ids()).toEqual([])
  })

  it('B2: eine während des Sendens erneut gespeicherte Zeile bleibt in der Outbox', async () => {
    await put('usage_entries', A, '2026-10-18T10:00:00.000Z')
    await put('usage_entries', B, '2026-10-18T10:00:00.500Z')
    const sent = await readOutbox(pg)
    // … Push läuft, in der Zwischenzeit wird A nochmals gespeichert (upsertRow)
    await put('usage_entries', A, '2026-10-18T10:00:02.000Z')
    expect(await clearSent(pg, sent)).toBe(1)
    expect(await ids()).toEqual([A])
  })

  it('stimmt auf die Mikrosekunde genau', async () => {
    await pg.query(`insert into sync_outbox values ('tracks', $1, '2026-10-18 10:00:00.123456+00')`, [A])
    const sent = await readOutbox(pg)
    expect(await clearSent(pg, sent)).toBe(1)
  })

  it('B3: abgelehnte Zeilen bleiben stehen, der Rest wird entfernt', async () => {
    await put('usage_entries', A, '2026-10-18T10:00:00.000Z')
    await put('usage_entries', B, '2026-10-18T10:00:00.000Z')
    await put('tracks', C, '2026-10-18T10:00:00.000Z')
    const sent = await readOutbox(pg)
    const n = await clearSent(pg, sent, [{ table: 'usage_entries', id: B, reason: 'invalid', detail: 'x' }])
    expect(n).toBe(2)
    expect(await ids()).toEqual([B])
  })

  it('gleiche id in anderer Tabelle wird nicht mit abgelehnt', async () => {
    await put('usage_entries', A, '2026-10-18T10:00:00.000Z')
    await put('tracks', A, '2026-10-18T10:00:00.000Z')
    const sent = await readOutbox(pg)
    await clearSent(pg, sent, [{ table: 'tracks', id: A, reason: 'invalid', detail: 'x' }])
    expect((await readOutbox(pg)).map((e) => e.table)).toEqual(['tracks'])
  })

  it('leere Liste: nichts zu tun', async () => {
    expect(await clearSent(pg, [])).toBe(0)
  })
})

describe('describeRejected', () => {
  it('nennt Anzahl, Tabelle und Grund', () => {
    const t = describeRejected([
      { table: 'usage_entries', id: A, reason: 'invalid', detail: 'violates check constraint' },
      { table: 'usage_entries', id: B, reason: 'invalid', detail: 'x' },
    ])
    expect(t).toContain('2 Einträge wurden vom Server abgelehnt')
    expect(t).toContain('usage_entries: violates check constraint')
  })

  it('Schreibrecht wird verständlich benannt', () => {
    expect(describeRejected([{ table: 'tracks', id: A, reason: 'forbidden', detail: 'Keine Schreibrechte für tracks' }])).toContain(
      '1 Eintrag wurde vom Server abgelehnt — alle anderen Änderungen sind gesichert. tracks: fehlendes Schreibrecht',
    )
  })
})

describe('revertRejected (Korrekturfrist)', () => {
  const tables = { weighings: ['id', 'weight_kg', 'updated_at', 'deleted_at'] }
  beforeAll(async () => {
    await pg.exec('create table weighings (id uuid primary key, weight_kg numeric, updated_at timestamptz, deleted_at timestamptz)')
  })

  it('überschreibt die lokale Fassung mit dem Serverstand und leert den Outbox-Eintrag', async () => {
    await pg.query("insert into weighings values ($1, 61, '2026-10-23T10:20:00Z', '2026-10-23T10:20:00Z')", [A])
    await put('weighings', A, '2026-10-23T10:20:00Z')
    const done = await revertRejected(
      pg,
      [{ table: 'weighings', id: A, reason: 'frist', detail: 'zu spät', current: { id: A, weight_kg: 58, updated_at: '2026-10-23T10:00:00Z', deleted_at: null } }],
      tables,
    )
    expect(done).toHaveLength(1)
    const { rows } = await pg.query<{ weight_kg: string; deleted_at: string | null }>('select weight_kg::text, deleted_at::text from weighings where id = $1', [A])
    expect(rows[0]).toEqual({ weight_kg: '58', deleted_at: null })
    expect(await ids()).toEqual([])
  })

  it('lässt andere Ablehnungen unberührt', async () => {
    await put('weighings', B, '2026-10-23T10:20:00Z')
    const done = await revertRejected(pg, [{ table: 'weighings', id: B, reason: 'forbidden', detail: 'x' }], tables)
    expect(done).toEqual([])
    expect(await ids()).toEqual([B])
  })

  it('fehlendes Recht: neue Zeile verschwindet samt Verlauf, bestehende bekommt den Serverstand', async () => {
    await pg.exec(`create table if not exists data_history (id uuid primary key, table_name text, row_id uuid)`)
    const H = '44444444-4444-4444-8444-444444444444'
    await pg.query("insert into weighings values ($1, 70, now(), null)", [C])
    await put('weighings', C, '2026-10-23T10:20:00Z')
    await pg.query("insert into data_history values ($1, 'weighings', $2)", [H, C])
    await put('data_history', H, '2026-10-23T10:20:00Z')
    await pg.query("update weighings set weight_kg = 99 where id = $1", [A])
    await put('weighings', A, '2026-10-23T10:30:00Z')
    const t = { ...tables, data_history: ['id', 'table_name', 'row_id'] }
    const done = await revertRejected(
      pg,
      [
        { table: 'weighings', id: C, reason: 'forbidden', detail: 'x', current: null, revert: true },
        { table: 'weighings', id: A, reason: 'forbidden', detail: 'x', current: { id: A, weight_kg: 58, updated_at: '2026-10-23T10:00:00Z', deleted_at: null }, revert: true },
      ],
      t,
    )
    expect(done).toHaveLength(2)
    expect((await pg.query('select 1 from weighings where id = $1', [C])).rows).toHaveLength(0)
    expect((await pg.query('select 1 from data_history where id = $1', [H])).rows).toHaveLength(0)
    expect((await pg.query<{ w: string }>('select weight_kg::text as w from weighings where id = $1', [A])).rows[0].w).toBe('58')
    expect(await ids()).toEqual([])
  })

  it('Antwort des Servers ohne Auftrag (revert false, current null) wirft nichts weg', async () => {
    await pg.query("insert into weighings values ($1, 70, now(), null)", [B])
    await put('weighings', B, '2026-10-23T10:20:00Z')
    const done = await revertRejected(pg, [{ table: 'weighings', id: B, reason: 'forbidden', detail: 'x', current: null, revert: false }], tables)
    expect(done).toEqual([])
    expect((await pg.query('select 1 from weighings where id = $1', [B])).rows).toHaveLength(1)
    expect(await ids()).toEqual([B])
  })

  it('misslingt das Zurücknehmen einer Zeile, bleibt sie stehen und die übrigen laufen weiter', async () => {
    await pg.exec('create table marks (id uuid primary key, mark text unique, updated_at timestamptz)')
    const t = { ...tables, marks: ['id', 'mark', 'updated_at'] }
    // Stand des Servers für A stösst an das eindeutige Feld der lokalen Zeile B
    await pg.query("insert into marks values ($1, 'eins', now()), ($2, 'zwei', now())", [A, B])
    await pg.query("insert into weighings values ($1, 70, now(), null) on conflict (id) do nothing", [C])
    await put('marks', A, '2026-10-23T10:20:00Z')
    await put('weighings', C, '2026-10-23T10:20:00Z')
    const rejected = [
      { table: 'marks', id: A, reason: 'forbidden', detail: 'x', current: { id: A, mark: 'zwei', updated_at: '2026-10-23T10:00:00Z' }, revert: true },
      { table: 'weighings', id: C, reason: 'forbidden', detail: 'x', current: null, revert: true },
    ]
    const done = await revertRejected(pg, rejected, t)
    expect(done.map((r) => r.table)).toEqual(['weighings'])
    expect((await pg.query<{ mark: string }>('select mark from marks where id = $1', [A])).rows[0].mark).toBe('eins')
    expect(await ids()).toEqual([A])
    // gemeldet als abgelehnt, nicht als verworfen
    expect(describeRejected([rejected[0]])).toContain('1 Eintrag wurde vom Server abgelehnt')
  })

  it('verständliche Meldung bei verworfener Eingabe', () => {
    expect(describeRejected([{ table: 'field_declarations', id: A, reason: 'forbidden', detail: 'x', revert: true }])).toContain('Dafür fehlt dir das Recht')
  })

  it('meldet die Frist verständlich', () => {
    expect(describeRejected([{ table: 'weighings', id: A, reason: 'frist', detail: 'Nach 10 Minuten nur das Büro' }])).toContain('zurückgenommen')
  })
})

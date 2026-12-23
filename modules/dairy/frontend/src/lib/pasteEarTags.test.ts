import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Schreiben direkt in die Testdatenbank (ohne Verlauf, Sync, Rückgängig)
vi.mock('../db/write', () => ({
  upsertRow: async (pg: PGlite, table: string, row: Record<string, unknown>) => {
    const cols = Object.keys(row)
    await pg.query(
      `insert into "${table}" (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
       on conflict (id) do update set ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`,
      cols.map((c) => row[c]),
    )
  },
  softDeleteRow: async (pg: PGlite, table: string, id: string) => {
    await pg.query(`update "${table}" set deleted_at = now() where id = $1`, [id])
  },
}))

const { applyEarTags, earTagPasteImporter, findMother } = await import('./pasteEarTags')
const { loadPendingOffspring } = await import('./earTagPending')
type EarTagValue = import('./pasteEarTags').EarTagValue

// erfundene Tiere: zwei Mütter mit gleichen letzten Ziffern
const DAM = '11111111-1111-4111-8111-111111111111'
const DAM2 = '22222222-2222-4222-8222-222222222222'
const DATE = '2026-03-14'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let pg: PGlite
let next = 1
const importer = earTagPasteImporter('dairy_schafe')

/** Geburt mit lebenden Lämmern ohne Ohrmarke (Geschlecht je Lamm), wie «später» bei der Geburtserfassung. */
async function birth(sexes: ('w' | 'm' | null)[], dam = DAM, damTag = 'CH99990130', date = DATE) {
  const birthId = uuid(next++)
  await pg.query(`insert into births (id, dam_id, birth_date, source, import_key) values ($1, $2, $3, 'manual', $4)`, [birthId, dam, date, `${damTag}|${date}`])
  const ids: string[] = []
  for (const [i, sex] of sexes.entries()) {
    const id = uuid(next++)
    ids.push(id)
    await pg.query(
      `insert into birth_offspring (id, birth_id, sex, stillborn, died_24h, import_key) values ($1, $2, $3, false, false, $4)`,
      [id, birthId, sex, `${damTag}|${date}|#${i}`],
    )
  }
  return ids
}

const row = (ohrmarke: string, geschlecht: string, extra: Record<string, unknown> = {}) => ({ mutter: '501', geburt: DATE, ohrmarke, geschlecht, ...extra })
const lambOf = (r: { value: unknown }) => (r.value as EarTagValue | null)?.offspring_id

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(`
    create table animals (id uuid primary key, ear_tag text, name text, breed_code text, birth_date date, sex text, status text,
      entry_date date, exit_date date, notes text, lauf_nr text, updated_at timestamptz default now(), deleted_at timestamptz);
    create table births (id uuid primary key, dam_id uuid, birth_date date, sire_key text, sire_ear_tag text, sire_name text,
      source text, import_key text, updated_at timestamptz not null default now(), deleted_at timestamptz);
    create table birth_offspring (id uuid primary key, birth_id uuid, ear_tag text, animal_key text, sex text, stillborn boolean, died_24h boolean,
      died_on date, import_key text, loss_cause text, birth_weight_kg numeric(5,1), deleted_at timestamptz);
    create table pedigree (id uuid primary key, animal_key text, ear_tag text, sire_key text, dam_key text, breed_code text, name text,
      birth_date date, sex text, source text, deleted_at timestamptz);
    create table lamb_selection (id uuid primary key, animal_key text, offspring_id uuid, purpose text, leaning text, deleted_at timestamptz);
    create table animal_weights (id uuid primary key, animal_id uuid, offspring_id uuid, weigh_date date not null, weight_kg numeric(5,1) not null, notes text, created_by text, updated_at timestamptz not null default now(), deleted_at timestamptz);
    create table animal_journal (id uuid primary key, animal_id uuid, offspring_id uuid, ear_tag text, entry_date date, last_date date,
      release_milk_date date, release_meat_date date, corrects_id uuid, deleted_at timestamptz);
  `)
}, 60_000) // pglite startet im vollen Testlauf langsam
beforeEach(async () => {
  await pg.exec('delete from birth_offspring; delete from births; delete from pedigree; delete from lamb_selection; delete from animal_journal; delete from animals')
  await pg.query(
    `insert into animals (id, ear_tag, breed_code, sex, status, lauf_nr) values ($1, 'CH99990130', 'XX', 'w', 'aktiv', '501'), ($2, 'CH99980130', 'XX', 'w', 'aktiv', null)`,
    [DAM, DAM2],
  )
})
afterAll(async () => {
  await pg.close()
})

describe('Ohrmarken einfügen: Prüfung', () => {
  it('teilt eine Ohrmarke dem offenen Lamm zu', async () => {
    const [lamb] = await birth(['w'])
    const [r] = await importer.check(pg, [row('CH 9999.0411', 'w', { bemerkung: 'Erstling' })])
    expect(r.status).toBe('neu')
    expect(r.title).toBe('14.3.2026 · Mutter 501 · 9999.0411 w')
    expect(r.detail).toBe('Lamm Nr. 1 im Wurf von 1 (prov. 501-1), erfasst: w · Erstling')
    expect(lambOf(r)).toBe(lamb)
    expect(r.warnings).toEqual([])
  })

  it('findet die Mutter über die letzten Ziffern, wenn eindeutig', async () => {
    await birth(['w'])
    const [r] = await importer.check(pg, [row('CH99990411', 'w', { mutter: '9990130' })])
    expect(r.status).toBe('neu')
  })

  it('verteilt zwei Lämmer gleichen Geschlechts in der Reihenfolge des Wurfs', async () => {
    const [m1, w1, m2] = await birth(['m', 'w', 'm'])
    const rows = await importer.check(pg, [row('CH99990411', 'm'), row('CH99990412', 'w'), row('CH99990413', 'm')])
    expect(rows.map((r) => r.status)).toEqual(['neu', 'neu', 'neu'])
    expect(rows.map(lambOf)).toEqual([m1, w1, m2])
    expect(rows.flatMap((r) => r.warnings)).toEqual([])
  })

  it('nimmt zuerst ein Lamm ohne Geschlecht, sonst korrigiert es das Geschlecht mit Warnung', async () => {
    const [w1, open] = await birth(['w', null])
    const [w2, w3] = await birth(['w', 'w'], DAM2, 'CH99980130')
    const rows = await importer.check(pg, [
      row('CH99990411', 'm'),
      row('CH99990412', 'w'),
      row('CH99980411', 'w', { mutter: 'CH 9998.0130' }),
      row('CH99980412', 'm', { mutter: 'CH 9998.0130' }),
    ])
    expect(rows.map((r) => r.status)).toEqual(['neu', 'neu', 'neu', 'neu'])
    expect(rows.map(lambOf)).toEqual([open, w1, w2, w3])
    expect(rows[0].warnings).toEqual([])
    expect(rows[3].warnings).toEqual(['Geschlecht wird von w auf m korrigiert'])
    expect(rows[3].detail).toMatch(/Nr\. 2 im Wurf von 2 .*erfasst: w/)
  })

  it('meldet einen Fehler, wenn mehr Ohrmarken als offene Lämmer kommen', async () => {
    await birth(['w'])
    const rows = await importer.check(pg, [row('CH99990411', 'w'), row('CH99990412', 'w')])
    expect(rows.map((r) => r.status)).toEqual(['neu', 'fehler'])
    expect(rows[1].problems[0]).toMatch(/kein offenes Lamm mehr/)
  })

  it('Ohrmarke schon bei einem anderen Tier', async () => {
    await birth(['w'])
    await pg.query(`insert into animals (id, ear_tag, birth_date, sex, status, lauf_nr) values ($1, 'CH99990999', '2024-02-01', 'w', 'aktiv', '77')`, [uuid(next++)])
    const [r] = await importer.check(pg, [row('CH 9999.0999', 'w')])
    expect(r.status).toBe('fehler')
    expect(r.problems).toEqual(['Ohrmarke CH 9999.0999 gibt es schon (77).'])
  })

  it('Mutter mehrdeutig oder unbekannt, Geburt nicht gefunden', async () => {
    await birth(['w'])
    const rows = await importer.check(pg, [row('CH99990411', 'w', { mutter: '0130' }), row('CH99990412', 'w', { mutter: '4444' }), row('CH99990413', 'w', { geburt: '2026-03-12' })])
    expect(rows.map((r) => r.status)).toEqual(['fehler', 'fehler', 'fehler'])
    expect(rows[0].problems[0]).toBe('Mutter «0130» nicht eindeutig: 501 (9999.0130), 9998.0130 — mehr Ziffern angeben')
    expect(rows[1].problems[0]).toBe('Mutter «4444» nicht gefunden')
    expect(rows[2].problems[0]).toBe('keine Geburt von 501 am 12.3.2026 (erfasst: 14.3.2026)')
  })

  it('zwei Datensätze mit derselben Ohrmarke sind beide Fehler', async () => {
    await birth(['w', 'w'])
    const rows = await importer.check(pg, [row('CH99990411', 'w'), row('CH 9999.0411', 'w')])
    expect(rows.map((r) => r.status)).toEqual(['fehler', 'fehler'])
    expect(rows[0].problems[0]).toBe('Ohrmarke kommt mehrmals vor (Datensätze 1, 2)')
  })

  it('Pflichtfelder und Geschlecht', async () => {
    await birth(['w'])
    const [r] = await importer.check(pg, [{ mutter: '501', geburt: DATE, ohrmarke: '0411', geschlecht: 'x', farbe: 'rot' }])
    expect(r.status).toBe('fehler')
    expect(r.problems.join(' | ')).toMatch(/Geschlecht «x» unbekannt/)
    expect(r.problems.join(' | ')).toMatch(/unvollständig/)
    expect(r.warnings).toEqual(['unbekannte Felder ignoriert: farbe'])
  })
})

describe('Ohrmarken einfügen: Schreiben', () => {
  it('legt das Tier an, schliesst die Pendenz, korrigiert das Geschlecht; zweites Einfügen ist doppelt', async () => {
    const [w1, w2] = await birth(['w', 'w'])
    const data = [row('CH 9999.0411', 'w'), row('CH99990412', 'm')]
    const checked = await importer.check(pg, data)
    expect(checked.map((r) => r.status)).toEqual(['neu', 'neu'])
    expect(await applyEarTags(pg, checked)).toBe(2)

    expect(await loadPendingOffspring(pg)).toEqual([])
    const { rows: off } = await pg.query<{ id: string; ear_tag: string; animal_key: string; sex: string }>('select id, ear_tag, animal_key, sex from birth_offspring order by import_key')
    expect(off.map((o) => [o.id, o.ear_tag, o.sex])).toEqual(
      expect.arrayContaining([
        [w1, 'CH99990411', 'w'],
        [w2, 'CH99990412', 'm'],
      ]),
    )
    const { rows: animals } = await pg.query<{ ear_tag: string; sex: string; status: string; birth_date: Date }>(`select ear_tag, sex, status, birth_date from animals where ear_tag like 'CH9999041%' order by ear_tag`)
    expect(animals.map((a) => [a.ear_tag, a.sex, a.status])).toEqual([
      ['CH99990411', 'w', 'aktiv'],
      ['CH99990412', 'm', 'aktiv'],
    ])
    const { rows: ped } = await pg.query<{ animal_key: string; dam_key: string }>('select animal_key, dam_key from pedigree order by animal_key')
    expect(ped).toEqual([
      { animal_key: 'CH99990411', dam_key: 'CH99990130' },
      { animal_key: 'CH99990412', dam_key: 'CH99990130' },
    ])

    const again = await importer.check(pg, data)
    expect(again.map((r) => r.status)).toEqual(['doppelt', 'doppelt'])
    expect(again[0].problems).toEqual(['Ohrmarke ist bei dieser Geburt schon eingetragen'])
    // auch eine veraltete Prüfung schreibt nichts mehr
    expect(await applyEarTags(pg, checked)).toBe(0)
  })
})

describe('Mutter finden: Ende der Ohrmarke', () => {
  // erfundene Nummern: Rinder 9000.0020.3 und 9000.0021.5, Schaf 9000.0130
  const m = (id: string, ear_tag: string, lauf_nr: string | null = null, sex = 'w') => ({ id, ear_tag, lauf_nr, sex }) as Parameters<typeof findMother>[1][number]
  const herde = [m('r1', 'CH120900000203'), m('r2', 'CH120900000215'), m('s1', 'CH90000130')]
  const idOf = (input: string) => {
    const r = findMother(input, herde)
    return 'animal' in r ? r.animal.id : null
  }
  it('Rind: die vier grossen Ziffern (vor der Prüfziffer) und die ganze Nummer samt Prüfziffer', () => {
    expect(idOf('0020')).toBe('r1')
    expect(idOf('0021')).toBe('r2')
    expect(idOf('9000.0020.3')).toBe('r1')
    expect(idOf('120900000215')).toBe('r2')
    expect(idOf('0203')).toBeNull()
  })
  it('Schaf unverändert', () => {
    expect(idOf('0130')).toBe('s1')
    expect(idOf('9000.0130')).toBe('s1')
    expect(idOf('130')).toBeNull()
  })
})

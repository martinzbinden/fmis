// «Strukturierte Daten einfügen» für Ohrmarken, die bei der Geburt noch fehlten:
// je Datensatz Mutter, Geburtsdatum, Ohrmarke und Geschlecht. Die Prüfung sucht
// das offene Jungtier dieser Geburt (wie lib/earTagPending.ts:loadPendingOffspring),
// das Schreiben geht ausschliesslich über assignEarTag — genau wie «Ohrmarke
// nachtragen» in der App (Tier und Abstammung anlegen, Vorauswahl und Journal
// übernehmen, Herdebuch-Doppel zusammenführen). Nur ergänzen: eine schon gesetzte
// Ohrmarke wird nie überschrieben, ein zweites Einfügen derselben Daten ändert nichts.

import type { PGlite } from '@electric-sql/pglite'
import { readDate, readText, unknownFields, type CheckedRow, type PasteField, type PasteImporter } from '@fmis/core/pasteImport'
import { animalKey, shortEarTag } from '@fmis/core/earTag'
import { inTransaction } from '../db/transaction'
import { assignEarTag, checkEarTag, loadPendingOffspring, type PendingOffspring } from './earTagPending'
import { fmtDate, isoDate } from './format'
import { notifyInfo } from '@fmis/core/toast'
import { placeTaggedYoung, type LambForGroup } from './lambToDamGroup'
import { provisionalNr } from './lambs'
import { speciesOf } from './species'
import type { Animal } from '../types'

type Sex = 'w' | 'm'

export const EAR_TAG_FIELDS: PasteField[] = [
  {
    name: 'mutter',
    required: true,
    type: 'Text',
    description: 'Ohrmarke oder Tierschlüssel der Mutter, z.B. "CH 9999.0130"; auch Laufnummer oder nur die letzten Ziffern der Ohrmarke (mind. 4), sofern eindeutig',
  },
  { name: 'geburt', required: true, type: 'Datum JJJJ-MM-TT', description: 'Tag der Geburt, wie bei der Geburt erfasst' },
  { name: 'ohrmarke', required: true, type: 'Text', description: 'ganze Ohrmarke des Jungtiers, z.B. "CH99990411" oder "CH 9999.0411"' },
  { name: 'geschlecht', required: true, type: 'm oder w', description: 'm = männlich, w = weiblich' },
  { name: 'bemerkung', type: 'Text', description: 'nur zur Anzeige in der Prüfung, wird nicht gespeichert' },
]

const EXAMPLE = [
  { mutter: '9999.0130', geburt: '2026-03-14', ohrmarke: 'CH 9999.0411', geschlecht: 'w' },
  { mutter: '0130', geburt: '2026-03-14', ohrmarke: 'CH99990412', geschlecht: 'm', bemerkung: 'Zwilling' },
]

/** Tagged Nachkomme (irgendeiner Geburt), für «schon vergeben». */
interface TaggedOffspring {
  key: string
  dam_id: string
  birth_date: string
}

export interface EarTagContext {
  animals: Animal[]
  pending: PendingOffspring[]
  tagged: TaggedOffspring[]
  /** Geburten je Mutter (Datum), für «Geburt nicht gefunden» */
  births: { dam_id: string; birth_date: string }[]
  /** Mutter laut Abstammung (pedigree.dam_key) je Tierschlüssel */
  pedigreeDam: Map<string, string | null>
}

export interface EarTagValue {
  offspring_id: string
  dam_id: string
  birth_date: string
  ear_tag: string
  sex: Sex
}

const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')
const damLabel = (a: Animal) => a.lauf_nr ?? shortEarTag(a.ear_tag)
const damShort = (a: Animal) => a.lauf_nr ?? `…${digits(animalKey(a.ear_tag) ?? a.ear_tag).slice(-4)}`
const sexWord = (s: Sex | null) => (s === 'w' ? 'w' : s === 'm' ? 'm' : 'ohne Geschlecht')

/** Mutter wie in der App-Suche: ganze Ohrmarke bzw. Tierschlüssel, sonst nur Ziffern =
 * Laufnummer genau oder Ende der Ohrmarke (mind. 4 Ziffern). Böcke/Stiere zählen nicht. */
export function findMother(input: string, animals: Animal[]): { animal: Animal } | { error: string } {
  const t = input.trim()
  const compact = t.replace(/[\s.]/g, '')
  const females = animals.filter((a) => a.sex !== 'm')
  let hits: Animal[]
  if (/^\d+$/.test(compact)) {
    const key = animalKey(compact)
    hits = females.filter((a) => {
      const ear = digits(animalKey(a.ear_tag) ?? a.ear_tag)
      return (a.lauf_nr != null && digits(a.lauf_nr) === compact) || (compact.length >= 4 && ear.endsWith(compact)) || (key != null && animalKey(a.ear_tag) === key)
    })
  } else {
    const key = animalKey(t)
    hits = key ? females.filter((a) => animalKey(a.ear_tag) === key) : []
  }
  if (hits.length === 1) return { animal: hits[0] }
  if (hits.length === 0) {
    return { error: /^\d{1,3}$/.test(compact) ? `Mutter «${t}» nicht gefunden — mindestens 4 Ziffern der Ohrmarke oder die Laufnummer angeben` : `Mutter «${t}» nicht gefunden` }
  }
  const names = hits.slice(0, 6).map((a) => (a.lauf_nr ? `${a.lauf_nr} (${shortEarTag(a.ear_tag)})` : shortEarTag(a.ear_tag)))
  return { error: `Mutter «${t}» nicht eindeutig: ${names.join(', ')}${hits.length > 6 ? ' …' : ''} — mehr Ziffern angeben` }
}

/** Prüft eingefügte Datensätze und teilt sie den offenen Jungtieren zu (rein bis auf den übergebenen Stand). */
export function checkEarTagRows(rows: Record<string, unknown>[], ctx: EarTagContext, young = 'Lamm'): CheckedRow[] {
  const byId = new Map(ctx.animals.map((a) => [a.id, a]))
  // Ohrmarken, die im Block mehrmals vorkommen
  const tagRows = new Map<string, number[]>()
  rows.forEach((r, i) => {
    const k = animalKey(readText(r.ohrmarke))
    if (k) tagRows.set(k, [...(tagRows.get(k) ?? []), i])
  })

  interface Pre {
    index: number
    problems: string[]
    warnings: string[]
    info: string[]
    dam: Animal | null
    date: string | null
    earTag: string | null
    key: string | null
    sex: Sex | null
    note: string | null
    doppelt: boolean
    lamb: PendingOffspring | null
  }

  const pre: Pre[] = rows.map((row, index) => {
    const problems: string[] = []
    const warnings: string[] = []
    const info: string[] = []
    const extra = unknownFields(row, EAR_TAG_FIELDS)
    if (extra.length) warnings.push(`unbekannte Felder ignoriert: ${extra.join(', ')}`)

    const mutterRaw = readText(row.mutter)
    let dam: Animal | null = null
    if (!mutterRaw) problems.push('Mutter fehlt')
    else {
      const m = findMother(mutterRaw, ctx.animals)
      if ('error' in m) problems.push(m.error)
      else dam = m.animal
    }

    const d = readDate(row.geburt)
    if (d.error) problems.push(d.error)
    else if (!d.value) problems.push('Geburtsdatum fehlt')

    const earTag = readText(row.ohrmarke)
    const key = animalKey(earTag)
    if (!earTag) problems.push('Ohrmarke fehlt')

    const sexRaw = readText(row.geschlecht)?.toLowerCase() ?? null
    const sex: Sex | null = sexRaw === 'w' || sexRaw === 'm' ? sexRaw : null
    if (!sexRaw) problems.push('Geschlecht fehlt (m oder w)')
    else if (!sex) problems.push(`Geschlecht «${readText(row.geschlecht)}» unbekannt — m oder w`)

    const same = key ? (tagRows.get(key) ?? []) : []
    if (same.length > 1) problems.push(`Ohrmarke kommt mehrmals vor (Datensätze ${same.map((i) => i + 1).join(', ')})`)

    let doppelt = false
    if (dam && d.value && earTag && key && same.length <= 1) {
      const date = d.value
      const own = ctx.tagged.find((o) => o.key === key)
      const thisBirth = ctx.tagged.some((o) => o.key === key && o.dam_id === dam!.id && o.birth_date === date)
      if (thisBirth) {
        doppelt = true
        problems.push(`Ohrmarke ist bei dieser Geburt schon eingetragen`)
        if (ctx.pending.some((p) => p.dam_id === dam!.id && p.birth_date === date)) {
          info.push(`im Wurf ist noch ein ${young} ohne Ohrmarke offen — falls es dasselbe Tier ist (z.B. aus dem Herdebuch), in der App unter «Ohrmarken nachtragen» zusammenführen`)
        }
      } else if (own) {
        const other = byId.get(own.dam_id)
        problems.push(`Ohrmarke ist schon bei einem Nachkommen von ${other ? damLabel(other) : 'einer anderen Mutter'} (Geburt ${fmtDate(own.birth_date)})`)
      } else {
        const c = checkEarTag({ birth_date: date }, earTag, ctx.animals)
        if ('error' in c) problems.push(c.error)
        else if (c.existing) {
          const pedDam = ctx.pedigreeDam.get(key)
          const damKey = animalKey(dam.ear_tag)
          if (pedDam && damKey && pedDam !== damKey) problems.push(`Ohrmarke ${earTag} gibt es schon — laut Abstammung von einer anderen Mutter (${shortEarTag(pedDam)})`)
          else info.push(`Tier ${shortEarTag(c.existing.ear_tag)} gibt es schon (gleicher Geburtstag) — wird mit dem ${young} verknüpft`)
        }
      }
      if (!problems.length && !ctx.births.some((b) => b.dam_id === dam!.id && b.birth_date === date)) {
        const near = ctx.births
          .filter((b) => b.dam_id === dam!.id && Math.abs(Date.parse(b.birth_date) - Date.parse(date)) <= 14 * 86_400_000)
          .map((b) => fmtDate(b.birth_date))
        problems.push(`keine Geburt von ${damLabel(dam)} am ${fmtDate(date)}${near.length ? ` (erfasst: ${near.join(', ')})` : ''}`)
      }
    }
    return { index, problems, warnings, info, dam, date: d.value, earTag, key, sex, note: readText(row.bemerkung), doppelt, lamb: null }
  })

  // Zuteilung je Geburt: zuerst gleiches Geschlecht, dann ohne Geschlecht, zuletzt anderes (wird korrigiert)
  const groups = new Map<string, Pre[]>()
  for (const p of pre) {
    if (p.problems.length || !p.dam || !p.date) continue
    const g = `${p.dam.id}|${p.date}`
    groups.set(g, [...(groups.get(g) ?? []), p])
  }
  for (const [g, list] of groups) {
    const [damId, date] = g.split('|')
    const free = ctx.pending.filter((p) => p.dam_id === damId && p.birth_date === date).sort((a, b) => a.litterIndex - b.litterIndex || a.birth_id.localeCompare(b.birth_id))
    const take = (p: Pre, fits: (l: PendingOffspring) => boolean) => {
      if (p.lamb) return
      const i = free.findIndex(fits)
      if (i >= 0) p.lamb = free.splice(i, 1)[0]
    }
    for (const p of list) take(p, (l) => l.sex === p.sex)
    for (const p of list) take(p, (l) => l.sex == null)
    for (const p of list) take(p, () => true)
    for (const p of list) {
      if (!p.lamb) {
        const all = ctx.pending.filter((l) => l.dam_id === damId && l.birth_date === date).length
        p.problems.push(all ? `kein offenes ${young} mehr bei dieser Geburt (${all} offen, alle schon zugeteilt)` : `kein ${young} ohne Ohrmarke bei dieser Geburt`)
      } else if (p.lamb.sex && p.lamb.sex !== p.sex) {
        p.warnings.push(`Geschlecht wird von ${p.lamb.sex} auf ${p.sex} korrigiert`)
      }
    }
  }

  return pre.map((p) => {
    const lamb = p.lamb
    const status: CheckedRow['status'] = p.doppelt ? 'doppelt' : p.problems.length ? 'fehler' : 'neu'
    const title = [p.date ? fmtDate(p.date) : '?', p.dam ? `Mutter ${damShort(p.dam)}` : `Mutter ${readText(rows[p.index].mutter) ?? '?'}`, `${p.earTag ? shortEarTag(p.earTag) : '?'} ${p.sex ?? '?'}`].join(' · ')
    const detail = [
      lamb && p.dam
        ? `${young} Nr. ${lamb.litterIndex} im Wurf von ${lamb.litter} (prov. ${provisionalNr(damLabel(p.dam), lamb.litterIndex)}), erfasst: ${sexWord(lamb.sex)}`
        : null,
      p.note,
    ]
      .filter(Boolean)
      .join(' · ')
    const value: EarTagValue | null = lamb && p.dam && p.date && p.earTag && p.sex ? { offspring_id: lamb.id, dam_id: p.dam.id, birth_date: p.date, ear_tag: p.earTag, sex: p.sex } : null
    return { index: p.index, status, title, detail: detail || undefined, problems: p.problems, warnings: p.warnings, info: p.info, value }
  })
}

export async function loadEarTagContext(db: PGlite, keys: string[]): Promise<EarTagContext> {
  const [animals, pending, tagged, births, pedigree] = await Promise.all([
    db.query<Animal>('select * from animals where deleted_at is null'),
    loadPendingOffspring(db),
    db.query<{ ear_tag: string; animal_key: string | null; dam_id: string; birth_date: unknown }>(
      `select o.ear_tag, o.animal_key, b.dam_id, b.birth_date from birth_offspring o join births b on b.id = o.birth_id
       where o.deleted_at is null and b.deleted_at is null and o.ear_tag is not null`,
    ),
    db.query<{ dam_id: string; birth_date: unknown }>('select dam_id, birth_date from births where deleted_at is null'),
    db.query<{ animal_key: string; dam_key: string | null }>('select animal_key, dam_key from pedigree where deleted_at is null and animal_key = any($1::text[])', [keys]),
  ])
  return {
    animals: animals.rows,
    pending,
    tagged: tagged.rows.flatMap((o) => {
      const key = o.animal_key ?? animalKey(o.ear_tag)
      return key ? [{ key, dam_id: String(o.dam_id), birth_date: isoDate(o.birth_date)! }] : []
    }),
    births: births.rows.map((b) => ({ dam_id: String(b.dam_id), birth_date: isoDate(b.birth_date)! })),
    pedigreeDam: new Map(pedigree.rows.map((p) => [p.animal_key, p.dam_key ? (animalKey(p.dam_key) ?? p.dam_key) : null])),
  }
}

/** Schreibt die bestätigten Zuteilungen über assignEarTag, alle in einer Transaktion.
 * Was inzwischen schon eine Ohrmarke hat, wird übersprungen (nie überschrieben). */
export async function applyEarTags(db: PGlite, rows: CheckedRow[]): Promise<number> {
  return (await writeEarTags(db, rows)).n
}

async function writeEarTags(db: PGlite, rows: CheckedRow[]): Promise<{ n: number; lambs: LambForGroup[] }> {
  const values = rows.map((r) => r.value as EarTagValue | null).filter((v): v is EarTagValue => v != null)
  return inTransaction(db, async (tx) => {
    const pending = new Map((await loadPendingOffspring(tx)).map((p) => [p.id, p]))
    let n = 0
    const lambs: LambForGroup[] = []
    for (const v of values) {
      const p = pending.get(v.offspring_id)
      if (!p) continue
      const key = animalKey(v.ear_tag)
      const { rows: taken } = await tx.query<{ n: number }>(
        `select count(*)::int as n from birth_offspring where deleted_at is null and (animal_key = $1 or upper(replace(replace(ear_tag, ' ', ''), '.', '')) = $1)`,
        [key],
      )
      if (taken[0]?.n) continue
      const { rows: animals } = await tx.query<Animal>('select * from animals where deleted_at is null')
      const dam = animals.find((a) => a.id === v.dam_id)
      if (!dam) throw new Error('Muttertier nicht gefunden.')
      const res = await assignEarTag(tx, p, { earTag: v.ear_tag, sex: v.sex }, dam, animals)
      lambs.push({ animalId: res.animalId, damId: dam.id, offspringId: p.id })
      pending.delete(p.id)
      n++
    }
    return { n, lambs }
  })
}

/** Wie applyEarTags, danach (einmal je Stapel, nach der Transaktion, best effort) Lämmer in die Gruppe der Mutter,
 * Kälber in die Kälbergruppe (lib/lambToDamGroup.ts placeTaggedYoung). */
async function applyEarTagsWithGroups(db: PGlite, moduleKey: string, rows: CheckedRow[]): Promise<number> {
  const { n, lambs } = await writeEarTags(db, rows)
  const placed = await placeTaggedYoung(db, moduleKey, lambs)
  if (placed.size > 0) {
    const byGroup = new Map<string, number>()
    for (const name of placed.values()) byGroup.set(name, (byGroup.get(name) ?? 0) + 1)
    notifyInfo(`${speciesOf(moduleKey) === 'sheep' ? 'In die Gruppe der Mutter' : 'In die Kälbergruppe'} gekommen: ${[...byGroup].map(([name, c]) => `${c} nach «${name}»`).join(', ')}`)
  }
  return n
}

export function earTagPasteImporter(moduleKey: string): PasteImporter {
  const sheep = speciesOf(moduleKey) === 'sheep'
  const young = sheep ? 'Lamm' : 'Kalb'
  return {
    area: 'ohrmarken',
    label: 'Ohrmarken nachtragen',
    description:
      `Ohrmarken für ${sheep ? 'Lämmer' : 'Kälber'}, die bei der Geburt noch keine hatten (gleich wie «Ohrmarken nachtragen» in der App). ` +
      'Je Jungtier ein Datensatz mit Mutter, Geburtsdatum, Ohrmarke und Geschlecht. Die Geburt muss erfasst sein. ' +
      'Zugeteilt wird zuerst ein offenes Jungtier mit gleichem Geschlecht, dann eines ohne Geschlecht, zuletzt eines mit anderem Geschlecht (das Geschlecht wird dann korrigiert). ' +
      'Schon eingetragene Ohrmarken werden erkannt und übersprungen, nie überschrieben.',
    permission: `${moduleKey}:animals:write`,
    fields: EAR_TAG_FIELDS,
    example: EXAMPLE,
    check: async (db, rows) => {
      const keys = rows.map((r) => animalKey(readText(r.ohrmarke))).filter((k): k is string => !!k)
      return checkEarTagRows(rows, await loadEarTagContext(db, keys), young)
    },
    apply: (db, rows) => applyEarTagsWithGroups(db, moduleKey, rows),
  }
}

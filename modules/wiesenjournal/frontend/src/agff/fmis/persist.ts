// FMIS: Speicher hinter dem AGFF-Store (agff/db/store.ts) ist pglite statt IndexedDB.
// Laden: alle Zeilen der Journal-Tabellen und die Herden aus dem Modul Tiere (abbildung.ts). Schreiben: über den
// gemeinsamen Schreibweg des FMIS (core/frontend/src/writer.ts), also mit Outbox, Sync, Verlauf und «Rückgängig».
// Ändern sich die Daten von aussen (Sync, andere FMIS-Seite, Rückgängig), lädt die Brücke neu und gibt dem Store
// nur, was neuer ist als sein Stand (Zeilen mit laufender Schreibung bleiben unberührt).
// Laufhof: ab dem Stichtag bestimmen die Tiergruppen den Wert (Erweiterungspunkt Store.auslaufVonAussen, auslaufAussen.ts);
// das AGFF-Journal zeigt ihn und schreibt diese Felder nicht.

import type { PGlite } from '@electric-sql/pglite'
import type { Change, Persist, Row, Snapshot, Store, Table } from '../db/store'
import { emptySnapshot, SCHEMA } from '../db/store'
import { getDb as getWjDb } from '../../db/pglite'
import { subscribeDataChanged, writeBatch as wjBatch } from '../../db/write'
import { SYNC_TABLES as WJ_SPALTEN } from '../../db/tables'
import { getSyncedDb as getTiereDb } from '@fmis/tiere/db/access'
import { writeBatch as tiereBatch } from '@fmis/tiere/db/write'
import { compositionAt, journalCategory } from '@fmis/tiere/lib/herdModel'
import { localTodayIso } from '@fmis/core/dates'
import { errorText, notifyError } from '@fmis/core/toast'
import { flockRow, loadHerdData } from '@fmis/tiere/lib/herds'
import { derivedCounts } from '@fmis/tiere/lib/flock'
import { massgeblicheGruppen } from '../../lib/auslaufWirksam'
import { auslaufAusGruppen, gleicheGruppen, type GruppenJeTag } from './auslaufAussen'
import type { AnimalCategory } from '../types'
import {
  aufenthalteVonTiere,
  einstellungsId,
  einstellungVonFmis,
  herdeWeideNachFmis,
  herdenVonTiere,
  type HerdeWeide,
  nachFmis,
  TIERE_KATEGORIE,
  vonFmis,
  WJ_TABELLEN,
  type TiereDaten,
  type WjTabelle,
} from './abbildung'

const GERAET_KEY = 'wiesenjournal_agff_geraet'
/** Herdengruppen, die es im Modul Tiere schon gibt (neue bekommen Tierart und Bestand) */
const geladeneHerden = new Set<string>()
/** gespeicherte Weidewerte der Herden (herden_weide, Weideleistung) */
const herdenWeide = new Map<string, HerdeWeide>()

// pglite liefert numeric als Text, date/timestamptz als Date
const NUMERIC = 1700
const DATE = 1082
const TIMESTAMPS = new Set([1114, 1184])

async function lesen(pg: PGlite, sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const r = await pg.query<Record<string, unknown>>(sql, params)
  const art = new Map(r.fields.map((f) => [f.name, f.dataTypeID]))
  return r.rows.map((row) => {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(row)) {
      const t = art.get(k)
      if (v == null) out[k] = null
      else if (t === NUMERIC) out[k] = Number(v)
      else if (t === DATE) out[k] = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)
      else if (t != null && TIMESTAMPS.has(t)) out[k] = v instanceof Date ? v.toISOString() : String(v)
      else out[k] = v
    }
    return out
  })
}

function geraetLesen(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(GERAET_KEY) ?? '{}') as Record<string, unknown>
  } catch {
    return {}
  }
}

function geraetSchreiben(key: string, value: unknown) {
  try {
    const s = geraetLesen()
    if (value === undefined) delete s[key]
    else s[key] = value
    localStorage.setItem(GERAET_KEY, JSON.stringify(s))
  } catch {
    // Speicher voll oder gesperrt: nur Gerätewerte (Regen), die App holt sie wieder
  }
}

async function tiereLaden(): Promise<TiereDaten> {
  const pg = await getTiereDb()
  const [groups, stays, members, gespeichert, locations, flock] = await Promise.all([
    lesen(pg, 'select * from herd_groups where deleted_at is null'),
    lesen(pg, 'select * from herd_stays where deleted_at is null'),
    lesen(pg, 'select * from herd_members where deleted_at is null'),
    lesen(pg, 'select * from herd_counts where deleted_at is null'),
    lesen(pg, 'select id, laufhof from locations where deleted_at is null'),
    lesen(pg, 'select * from flock_events where deleted_at is null order by event_date'),
  ])
  // Geflügel: Bestand nur aus den Ein-/Ausstallungen (wie loadHerdData im Modul Tiere), gespeicherte Anzahlen gelten nicht
  const gefluegel = new Set(groups.filter((g) => g.species === 'gefluegel').map((g) => String(g.id)))
  const counts = [
    ...gespeichert.filter((c) => !gefluegel.has(String(c.group_id))),
    ...derivedCounts(groups as never, flock.map((e) => flockRow(e as never))),
  ]
  const heute = localTodayIso()
  const bestand = new Map<string, Map<AnimalCategory, number>>()
  for (const g of groups) {
    const c = compositionAt(String(g.id), members as never, counts as never, heute)
    const m = new Map<AnimalCategory, number>()
    for (const [k, v] of c.byCategory) {
      const j = journalCategory(k) as AnimalCategory
      m.set(j, (m.get(j) ?? 0) + v.identified + v.anonymous)
    }
    bestand.set(String(g.id), m)
  }
  return { groups: groups as never, stays: stays as never, locations: locations as never, bestand }
}

export async function snapshotLaden(): Promise<Snapshot> {
  const pg = await getWjDb()
  const snap = emptySnapshot()
  const s = snap as unknown as Record<string, Row[]>
  for (const t of WJ_TABELLEN) {
    const rows = await lesen(pg, `select * from "${t}"`)
    s[t] = rows.map((r) => vonFmis(t, r as never)).filter((r): r is NonNullable<typeof r> => r != null) as Row[]
  }
  // Anteile nur zu Gaben, die im Journal stehen (geplante Gaben bleiben draussen)
  const gaben = new Set(s.fertilization_entries.map((e) => e.id))
  s.fertilization_shares = s.fertilization_shares.filter((x) => gaben.has(String((x as Record<string, unknown>).entry_id)))
  s.einstellungen = (await lesen(pg, 'select * from journal_einstellungen')).map((r) => einstellungVonFmis(r as never)) as Row[]
  herdenWeide.clear()
  for (const r of await lesen(pg, 'select id, bedarf_mj, stallanteil_pct from herden_weide where deleted_at is null'))
    herdenWeide.set(String(r.id), { bedarf_mj: (r.bedarf_mj as number | null) ?? null, stallanteil_pct: (r.stallanteil_pct as number | null) ?? 0 })
  const weide = new Map(herdenWeide)
  try {
    const tiere = { ...(await tiereLaden()), weide }
    s.herden = herdenVonTiere(tiere) as unknown as Row[]
    for (const g of tiere.groups) geladeneHerden.add(g.id)
    s.herden_aufenthalte = aufenthalteVonTiere(tiere) as unknown as Row[]
  } catch (e) {
    // ohne Recht auf die Tiere: Journal ohne Herden
    console.warn('Herden aus dem Modul Tiere nicht geladen', e)
  }
  snap.settings = { ...geraetLesen(), schema: SCHEMA }
  return snap
}

// ---------- Schreiben ----------

type Z = Record<string, unknown> & { id: string }
let warteschlange: Promise<void> = Promise.resolve()
const laufend = new Map<string, number>()
const schluessel = (table: string, id: string) => `${table}|${id}`

function markieren(changes: Change[], d: number) {
  for (const c of changes) {
    if (c.table === 'settings') continue
    const k = schluessel(c.table, c.row.id)
    const n = (laufend.get(k) ?? 0) + d
    if (n > 0) laufend.set(k, n)
    else laufend.delete(k)
  }
}

async function schreiben(changes: Change[], store: () => Store | null): Promise<void> {
  const wj: { table: string; row: Z; loeschen: boolean }[] = []
  const tiere: { table: string; row: Z; loeschen: boolean }[] = []
  for (const c of changes) {
    if (c.table === 'settings') {
      if (c.key !== 'schema') geraetSchreiben(c.key, c.value)
      continue
    }
    const r = c.row as Z
    const loeschen = !!r.deleted_at
    if ((WJ_TABELLEN as readonly string[]).includes(c.table)) {
      const t = c.table as WjTabelle
      wj.push({ table: t, row: nachFmis(t, r, WJ_SPALTEN[t] as readonly string[]), loeschen })
    } else if (c.table === 'einstellungen') {
      wj.push({
        table: 'journal_einstellungen',
        row: { id: await einstellungsId(r.id), schluessel: r.id, wert: r.wert === undefined ? null : JSON.stringify(r.wert), deleted_at: r.deleted_at ?? null },
        loeschen,
      })
    } else if (c.table === 'herden_aufenthalte') {
      // Nur Weide-Aufenthalte gehen zurück (Stall und Alp führt das Modul Tiere); ein neuer Stall-Aufenthalt
      // («einstallen») heisst im FMIS: die Weide endet – das hat umziehen() schon geschrieben.
      const vorher = c.row.id ? (store()?.rows('herden_aufenthalte', true).find((a) => a.id === r.id) as Z | undefined) : undefined
      const slot = (vorher?.fmis_slot ?? r.fmis_slot) as string | undefined
      if (r.ort !== 'weide' || (slot && slot !== 'weide')) continue
      tiere.push({
        table: 'herd_stays',
        row: { id: r.id, group_id: r.herde_id, slot: 'weide', location_id: null, parcel_id: r.parcel_id, day_only: !!r.tagweide, from_date: r.von, to_date: r.bis ?? null, deleted_at: r.deleted_at ?? null },
        loeschen,
      })
    } else if (c.table === 'herden') {
      // Weidewerte der übrigen Herden (Weideleistung): eigene Tabelle des Wiesenjournals, nur wenn eigene Werte da sind
      const w = herdeWeideNachFmis(r as never, herdenWeide.get(r.id))
      if (w) {
        if (loeschen) herdenWeide.delete(r.id)
        else herdenWeide.set(r.id, { bedarf_mj: w.bedarf_mj, stallanteil_pct: w.stallanteil_pct })
        wj.push({ table: 'herden_weide', row: w, loeschen })
      }
      const k = TIERE_KATEGORIE[r.kategorie as AnimalCategory]
      if (!k) continue
      // neu = noch nicht im Modul Tiere (beim letzten Laden nicht dabei)
      const neu = !geladeneHerden.has(r.id)
      if (neu) geladeneHerden.add(r.id)
      tiere.push({
        table: 'herd_groups',
        row: {
          id: r.id,
          name: r.name,
          active: r.aktiv !== false,
          sort_order: r.sort_order ?? 0,
          notes: r.notes ?? null,
          deleted_at: r.deleted_at ?? null,
          // Farbe im Raster (AGFF 0.66): nur wenn die Zeile das Feld trägt, sonst bleibt herd_groups.color
          ...('farbe' in r ? { color: typeof r.farbe === 'string' && r.farbe ? r.farbe : null } : {}),
          ...(neu ? { species: k.species, milking: false } : {}),
        },
        loeschen,
      })
      // neue Herde mit Anzahl: Bestand ohne Nummern ab heute (Geflügel nicht: dort zählen nur Ein-/Ausstallungen)
      if (neu && k.species !== 'gefluegel' && typeof r.anzahl === 'number' && r.anzahl > 0 && !loeschen)
        tiere.push({ table: 'herd_counts', row: { id: crypto.randomUUID(), group_id: r.id, category: k.category, count: r.anzahl, from_date: localTodayIso(), to_date: null, notes: null }, loeschen: false })
    } else if (c.table !== 'trips') {
      // trips: im FMIS sind Fahrten GPS-Spuren des Moduls Betrieb; nichts zu schreiben. Jede andere AGFF-Tabelle
      // hat im FMIS keine Migration: lieber ein Speicherfehler als stiller Verlust. Lager (schema/0031) und
      // Weideleistung (schema/0032) gehen über WJ_TABELLEN oben.
      throw new Error(`«${c.table}» gibt es im FMIS-Wiesenjournal nicht (AGFF-Funktion ohne FMIS-Tabelle, docs/wiesenjournal-agff.md)`)
    }
  }
  if (wj.length)
    await wjBatch(async (w) => {
      for (const x of wj) await w.upsert(x.table as never, x.row as never, x.loeschen ? { action: 'delete' } : undefined)
    })
  if (tiere.length)
    await tiereBatch(async (w) => {
      for (const x of tiere) await w.upsert(x.table as never, x.row as never, x.loeschen ? { action: 'delete' } : undefined)
    })
}

// ---------- Persist ----------

let gebunden: Store | null = null

export function pglitePersist(): Persist {
  return {
    name: 'fmis-pglite',
    load: snapshotLaden,
    write(changes) {
      markieren(changes, 1)
      const p = warteschlange.then(() => schreiben(changes, () => gebunden)).catch((e: unknown) => {
        console.error('Journal: Speichern fehlgeschlagen', e)
        notifyError(`Speichern fehlgeschlagen: ${errorText(e)}`)
        throw e
      })
      warteschlange = p.catch(() => undefined)
      return p.finally(() => markieren(changes, -1))
    },
    async replace() {
      throw new Error('Im FMIS gibt es keine Sicherungsdatei des Journals; die Daten liegen auf dem Server.')
    },
  }
}

const gleich = (a: unknown, b: unknown) => JSON.stringify({ ...(a as object), updated_at: 0 }) === JSON.stringify({ ...(b as object), updated_at: 0 })

/** Nach Änderungen von aussen neu laden und dem Store geben, was sich geändert hat. */
export async function abgleichen(store: Store): Promise<void> {
  const snap = await snapshotLaden()
  const changes: Change[] = []
  const tabellen = Object.keys(snap).filter((t) => t !== 'settings') as Table[]
  for (const t of tabellen) {
    const neu = new Map(((snap as unknown as Record<string, Row[]>)[t] ?? []).map((r) => [r.id, r]))
    for (const alt of store.rows(t, true) as unknown as Row[]) {
      if (laufend.has(schluessel(t, alt.id))) continue
      const n = neu.get(alt.id)
      if (!n) {
        // nicht mehr da (abgeleitete Stall-Stücke, nie gespeicherte Zeilen): als gelöscht führen
        if (!alt.deleted_at) changes.push({ table: t, row: { ...alt, deleted_at: new Date().toISOString() } as Row })
        continue
      }
      neu.delete(alt.id)
      if (!gleich(alt, n) && String(n.updated_at ?? '') >= String(alt.updated_at ?? '')) changes.push({ table: t, row: n })
      else if (!gleich(alt, n) && (t === 'herden' || t === 'herden_aufenthalte')) changes.push({ table: t, row: n })
    }
    for (const n of neu.values()) if (!laufend.has(schluessel(t, n.id))) changes.push({ table: t, row: n })
  }
  if (changes.length) store.applyRemote(changes)
  await auslaufSetzen(store)
}

// ---------- Auslauf aus den Tiergruppen (Erweiterungspunkt «Auslauf von aussen») ----------

let auslaufGesetzt: GruppenJeTag | null = null

/** Tagesmeldung je Tag aus dem Store, neu aufgebaut, wenn sich der Store geändert hat (die Funktion wird sehr oft gefragt). */
function tagesmeldungen(store: Store): (datum: string) => Record<string, unknown> | undefined {
  let stand = -1
  let je = new Map<string, Record<string, unknown>>()
  return (datum) => {
    if (store.version !== stand) {
      stand = store.version
      je = new Map(store.rows('daily_farm_log').map((l) => [l.entry_date, l as unknown as Record<string, unknown>]))
    }
    return je.get(datum)
  }
}

/** Laufhof ab Stichtag aus den Tiergruppen (lib/auslaufWirksam.ts) in den Store; nur neu setzen, wenn sich etwas geändert hat. */
export async function auslaufSetzen(store: Store): Promise<void> {
  try {
    const heute = localTodayIso()
    const gruppen: GruppenJeTag = massgeblicheGruppen(await loadHerdData(), heute, heute)
    if (store.auslaufVonAussen && gleicheGruppen(auslaufGesetzt, gruppen)) return
    auslaufGesetzt = gruppen
    store.auslaufVonAussenSetzen(auslaufAusGruppen(gruppen, tagesmeldungen(store)))
  } catch (e) {
    // ohne Recht auf die Tiere: Tagesjournal wie in der AGFF-App
    console.warn('Auslauf aus den Tiergruppen nicht geladen', e)
  }
}

let abo: (() => void) | null = null

/** Store an die Brücke hängen: Auslauf aus den Tiergruppen setzen, Änderungen von aussen übernehmen (Sync, andere Seiten,
 * Rückgängig, Herdendaten). Fertig, sobald der Auslauf gesetzt ist (vor der ersten Seite, damit kein Tagesjournal-Wert aufblitzt). */
export async function binden(store: Store): Promise<void> {
  gebunden = store
  auslaufGesetzt = null
  abo?.()
  let timer: ReturnType<typeof setTimeout> | null = null
  let laeuft = false
  let nochmal = false
  const los = () => {
    if (laeuft) {
      nochmal = true
      return
    }
    laeuft = true
    abgleichen(store)
      .catch((e) => console.warn('Abgleich Journal', e))
      .finally(() => {
        laeuft = false
        if (nochmal) {
          nochmal = false
          los()
        }
      })
  }
  abo = subscribeDataChanged(() => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(los, 200)
  })
  await auslaufSetzen(store)
}

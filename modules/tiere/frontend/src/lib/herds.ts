// Herdengruppen und Standorte laden und ändern (schema/0017_herds.sql).
// Änderungen schliessen den bisherigen Zustand ab dem Vortag ab und öffnen
// einen neuen ab dem gewählten Tag — so bleibt der Verlauf erhalten ("wer
// stand wann wo"). Am selben Tag ersetzt eine Änderung die vorherige.
// Jede Aktion läuft als EINE Transaktion (writeBatch): bricht sie ab oder wird
// die App geschlossen, steht keine Gruppe halb umgestellt da, und
// «Rückgängig» nimmt immer die ganze Aktion zurück.

import type { PGlite } from '@electric-sql/pglite'
import type { AnimalRef } from '@fmis/core/animals'
import { animalProvider, type HerdLocator } from '@fmis/core/animals'
import { animalText } from '@fmis/core/earTag'
import { getSyncedDb } from '../db/access'
import { getSyncedDb as getWiesenjournalDb } from '@fmis/wiesenjournal/db/access'
import type { BatchWriter } from '@fmis/core/writer'
import { undoAction } from '@fmis/core/undo'
import { writeBatch } from '../db/write'
import type { SYNC_TABLES } from '../db/tables'
import { addDaysIso, isoDate } from './format'
import { activeAt, defaultCategory, doubleMemberships, locateAnimal } from './herdModel'
import { planCompanions, type CompanionPlan } from './companions'
import { planSave } from './groupScan'
import type { FlockEvent, HerdCount, HerdGroup, HerdLaufhof, HerdLocation, HerdMember, HerdSpecies, HerdStay, SpeciesSettings, StaySlot } from '../types'
import { derivedCounts } from './flock'
import { serializeMilkRules, type MilkRules } from './milkRules'
import { calcKindLabel, setCalcEntry, speciesSettingsId, SPECIES_GROUPS_LABEL } from './calcSettings'

const dates = <T extends { from_date: unknown; to_date: unknown }>(r: T) => ({
  ...r,
  from_date: isoDate(r.from_date as string),
  to_date: r.to_date == null ? null : isoDate(r.to_date as string),
})

export interface HerdData {
  locations: HerdLocation[]
  groups: HerdGroup[]
  stays: HerdStay[]
  members: HerdMember[]
  /** Tiere ohne Nummer; bei Geflügelgruppen aus flock_events gerechnet (derived, nie zurückschreiben) */
  counts: HerdCount[]
  /** Ereignisse der Geflügelherden (schema/0007) */
  flockEvents: FlockEvent[]
  /** Laufhofgänge (schema/0018) */
  laufhof: HerdLaufhof[]
  parcels: { id: string; name: string; season_year: number }[]
}

/** Liest aus der Tiere-Ablage — auch von anderen Modulen aus aufrufbar
 * (Wiesenjournal leitet daraus die Weidebelegung ab). Ohne `seasonYear` kommen
 * die Parzellen aller Jahre (für die Namen früherer Aufenthalte); die Auswahl
 * eines Jahres filtert der Aufrufer über `season_year`. Mit `withParcels: false` ohne Parzellen
 * (öffnet dann die Ablage des Wiesenjournals nicht, z.B. für die Erinnerung auf der Startseite). */
export async function loadHerdData(seasonYear?: number, withParcels = true): Promise<HerdData> {
  const pg = await getSyncedDb()
  const [locations, groups, stays, members, counts, laufhof, flock, parcels] = await Promise.all([
    pg.query<HerdLocation>('select * from locations where deleted_at is null order by sort_order, name'),
    pg.query<HerdGroup>('select * from herd_groups where deleted_at is null order by sort_order, name'),
    pg.query<HerdStay>('select * from herd_stays where deleted_at is null order by from_date'),
    pg.query<HerdMember>('select * from herd_members where deleted_at is null order by from_date'),
    pg.query<HerdCount>('select * from herd_counts where deleted_at is null order by from_date'),
    pg.query<HerdLaufhof>('select * from herd_laufhof where deleted_at is null order by entry_date'),
    pg.query<FlockEvent>('select * from flock_events where deleted_at is null order by event_date'),
    // Parzellen gehören dem Wiesenjournal (eigenes Schema/Sync).
    withParcels
      ? getWiesenjournalDb().then((wj) => wj.query<{ id: string; name: string; season_year: number }>(
          `select id, name, season_year from parcels where deleted_at is null ${seasonYear ? 'and season_year = $1' : ''} order by name`,
          seasonYear ? [seasonYear] : [],
        ))
      : Promise.resolve({ rows: [] as { id: string; name: string; season_year: number }[] }),
  ])
  const groupRows = groups.rows.map((g) => ({ ...g, laufhof_checked_until: g.laufhof_checked_until == null ? null : isoDate(g.laufhof_checked_until) }))
  const flockEvents = flock.rows.map(flockRow)
  return {
    locations: locations.rows,
    groups: groupRows,
    stays: stays.rows.map(dates),
    members: members.rows.map(dates),
    // Geflügel: Bestand nur aus den Ereignissen (gespeicherte Anzahlen dieser Gruppen gelten nicht)
    counts: [
      ...counts.rows.map((c) => ({ ...dates(c), count: Number(c.count) })).filter((c) => !groupRows.some((g) => g.id === c.group_id && g.species === 'gefluegel')),
      ...derivedCounts(groupRows, flockEvents),
    ],
    flockEvents,
    laufhof: laufhof.rows.map((l) => ({ ...l, entry_date: isoDate(l.entry_date) })),
    parcels: parcels.rows,
  }
}

/** Zeile aus flock_events mit Datum als YYYY-MM-DD und Zahlen als number. */
export function flockRow(e: FlockEvent): FlockEvent {
  return {
    ...e,
    event_date: isoDate(e.event_date),
    count: e.count == null ? null : Number(e.count),
    age_days: e.age_days == null ? null : Number(e.age_days),
    updated_at: String(e.updated_at),
  }
}

/** Gespeicherte Anzahlen (ohne die aus Geflügel-Ereignissen gerechneten). */
const stored = (c: HerdCount) => !c.derived

/** Bisherige Zeile ab `date` beenden: am selben Tag begonnen → entfernen,
 * sonst Ende auf den Vortag setzen. */
type W = BatchWriter<typeof SYNC_TABLES>

async function closeFrom<T extends 'herd_stays' | 'herd_members' | 'herd_counts'>(
  w: W,
  table: T,
  row: { id: string; from_date: string; to_date: string | null },
  date: string,
) {
  if (row.from_date >= date) await w.softDelete(table, row.id)
  else await w.upsert(table, { ...row, to_date: addDaysIso(date, -1) } as never)
}

export async function saveGroup(group: HerdGroup): Promise<void> {
  await writeBatch((w) => w.upsert('herd_groups', group as never))
}

/** Früheren Aufenthalt korrigieren (Ort, von/bis, Tagweide) — ohne Folgen für andere Zeilen;
 * Überschneidungen prüft der Aufrufer vorher (herdModel stayProblem). */
export async function updateStay(stay: HerdStay): Promise<void> {
  await writeBatch((w) => w.upsert('herd_stays', stay as never))
}

/** Aufenthalt entfernen (Soft-Delete, bleibt im Verlauf). */
export async function deleteStay(id: string): Promise<void> {
  await writeBatch((w) => w.softDelete('herd_stays', id))
}

/** Stall oder Weide einer Gruppe ab `date` wechseln (target null = keine). */
export async function changeStay(
  data: HerdData,
  groupId: string,
  slot: StaySlot,
  target: { location_id: string | null; parcel_id: string | null; day_only?: boolean } | null,
  date: string,
): Promise<void> {
  await writeBatch((w) => changeStayIn(w, data, groupId, slot, target, date))
}

async function changeStayIn(
  w: W,
  data: HerdData,
  groupId: string,
  slot: StaySlot,
  target: { location_id: string | null; parcel_id: string | null; day_only?: boolean } | null,
  date: string,
): Promise<void> {
  for (const s of data.stays.filter((x) => x.group_id === groupId && x.slot === slot && (x.to_date == null || x.to_date >= date))) {
    await closeFrom(w, 'herd_stays', s, date)
  }
  if (!target) return
  await w.upsert('herd_stays', {
    id: crypto.randomUUID(),
    group_id: groupId,
    slot,
    location_id: target.location_id,
    parcel_id: target.parcel_id,
    day_only: target.day_only ?? false,
    from_date: date,
    to_date: null,
    notes: null,
  })
}

/** Tiere ohne Nummer einer Kategorie ab `date` auf `count` setzen. */
export async function setCount(data: HerdData, groupId: string, category: string, count: number, date: string): Promise<void> {
  await writeBatch((w) => setCountIn(w, data, groupId, category, count, date))
}

async function setCountIn(w: W, data: HerdData, groupId: string, category: string, count: number, date: string): Promise<void> {
  for (const c of data.counts.filter((x) => stored(x) && x.group_id === groupId && x.category === category && (x.to_date == null || x.to_date >= date))) {
    await closeFrom(w, 'herd_counts', c, date)
  }
  if (count > 0) {
    await w.upsert('herd_counts', {
      id: crypto.randomUUID(),
      group_id: groupId,
      category,
      count,
      from_date: date,
      to_date: null,
      notes: null,
    })
  }
}

export function countAt(data: HerdData, groupId: string, category: string, date: string): number {
  return data.counts.filter((c) => c.group_id === groupId && c.category === category && activeAt(c, date)).reduce((s, c) => s + c.count, 0)
}

/** Wo steht ein Einzeltier am Tag `date`? */
export function memberAt(data: HerdData, animalId: string, date: string): HerdMember | undefined {
  return data.members.find((m) => m.animal_id === animalId && activeAt(m, date))
}

export interface MoveInput {
  toGroup: HerdGroup
  fromGroup: HerdGroup | null
  date: string
  animals: AnimalRef[]
  /** Tiere ohne Nummer je Kategorie, die mitkommen */
  counts: Record<string, number>
  /** Kategorie je Einzeltier (sonst Vorschlag) */
  categories?: Record<string, string>
  /** ganz überführte Gruppen (ihre Tiere stehen in `animals`): Anzahlen ohne Nummer
   * kommen mit; mit `dissolve` wird die Gruppe danach aufgelöst (Stall/Weide enden) */
  groups?: { group: HerdGroup; dissolve: boolean }[]
  dryOff: boolean
  /** ziehen nicht als saugende Jungtiere mit ihrer Mutter mit (lib/companions.ts), z.B. weil sie im selben
   * Schritt eigens zugeteilt werden oder bewusst abgewählt sind */
  exclude?: string[]
}

export interface MoveResult {
  /** saugende Jungtiere, die mit ihren Müttern mitgezogen sind (lib/companions.ts) */
  companions: AnimalRef[]
}

/** Saugende Jungtiere je Muttertier aus den Tiermodulen (AnimalProvider.companionsOf). Ohne Anbieter oder bei
 * einem Fehler: keine — der Wechsel der Mutter geht trotzdem. */
export async function loadCompanions(animals: readonly AnimalRef[], date: string): Promise<Map<string, AnimalRef[]>> {
  const byModule = new Map<string, string[]>()
  for (const a of animals) byModule.set(a.moduleKey, [...(byModule.get(a.moduleKey) ?? []), a.id])
  const out = new Map<string, AnimalRef[]>()
  await Promise.all(
    [...byModule].map(async ([key, ids]) => {
      const provider = animalProvider(key)
      if (!provider?.companionsOf) return
      const found = await provider.companionsOf(ids, date).catch(() => new Map<string, AnimalRef[]>())
      for (const [dam, young] of found) out.set(dam, young)
    }),
  )
  return out
}

/** Wer zieht mit, wenn `animals` ab `date` nach `toGroupId` kommen? Für Vorschauen und zum Schreiben. */
export async function companionPlan(
  data: HerdData,
  animals: readonly AnimalRef[],
  toGroupId: string,
  date: string,
  exclude?: Iterable<string>,
): Promise<CompanionPlan<AnimalRef>> {
  const companions = await loadCompanions(animals, date)
  return planCompanions({ members: data.members, moves: animals.map((a) => ({ animalId: a.id, toGroupId })), companions, date, exclude })
}

/** Tiere zügeln: Einzeltiere verlassen ihre bisherige Gruppe (welche auch
 * immer) und kommen ab `date` in die Zielgruppe; Tiere ohne Nummer werden
 * in der Herkunft abgezogen und im Ziel dazugezählt. Optional werden
 * Einzeltiere aus einer gemolkenen Gruppe trockengestellt. Saugende Jungtiere
 * der Mütter ziehen im selben Schritt mit (lib/companions.ts), nie trockengestellt. */
export async function moveAnimals(data: HerdData, input: MoveInput): Promise<MoveResult> {
  const { move } = await companionPlan(data, input.animals, input.toGroup.id, input.date, input.exclude)
  const companions = move.map((m) => m.animal)
  await writeBatch((w) => moveIn(w, data, input, companions))
  if (input.dryOff) {
    // Milchschafe/-kühe haben ihre eigene Ablage — eigene Transaktion danach
    const byModule = new Map<string, string[]>()
    for (const a of input.animals) byModule.set(a.moduleKey, [...(byModule.get(a.moduleKey) ?? []), a.id])
    for (const [key, ids] of byModule) {
      await animalProvider(key)?.dryOff?.(ids, input.date, `trockengestellt, gezügelt nach «${input.toGroup.name}»`)
    }
  }
  return { companions }
}

async function moveIn(w: W, data: HerdData, input: MoveInput, companions: readonly AnimalRef[] = []): Promise<void> {
  const { toGroup, fromGroup, date } = input
  const moved = new Set<string>()
  const place = async (a: AnimalRef, category: string) => {
    for (const m of data.members.filter((x) => x.animal_id === a.id && (x.to_date == null || x.to_date >= date))) {
      await closeFrom(w, 'herd_members', m, date)
    }
    await w.upsert('herd_members', {
      id: crypto.randomUUID(),
      group_id: toGroup.id,
      module_key: a.moduleKey,
      animal_id: a.id,
      label: animalText(a),
      category,
      from_date: date,
      to_date: null,
    })
    moved.add(a.id)
  }
  for (const a of input.animals) await place(a, input.categories?.[a.id] ?? defaultCategory({ ...a, dry: a.dry || input.dryOff }, toGroup.milking, date))
  // mitziehende Jungtiere: nie trockengestellt
  for (const a of companions) if (!moved.has(a.id)) await place(a, defaultCategory(a, toGroup.milking, date))
  // Anzahlen ohne Nummer: je Kategorie einmal setzen (setCountIn liest den alten Stand)
  const add = new Map<string, number>()
  for (const [cat, n] of Object.entries(input.counts)) {
    if (!n) continue
    if (fromGroup) await setCountIn(w, data, fromGroup.id, cat, Math.max(0, countAt(data, fromGroup.id, cat, date) - n), date)
    add.set(cat, (add.get(cat) ?? 0) + n)
  }
  // ganze Gruppen: die Tiere kommen über input.animals (Kategorie, Trockenstellen); hier noch
  // allfällige Anzahlen ohne Nummer und das Auflösen. Wer sonst noch in der Gruppe steht (z.B.
  // im Tiermodul nicht mehr aktiv), verlässt sie beim Auflösen und wird nicht mitgenommen.
  for (const { group, dissolve } of input.groups ?? []) {
    if (group.id === toGroup.id) continue
    const open = <T extends { group_id: string; to_date: string | null }>(r: T) => r.group_id === group.id && (r.to_date == null || r.to_date >= date)
    if (dissolve) for (const m of data.members.filter((x) => open(x) && !moved.has(x.animal_id))) await closeFrom(w, 'herd_members', m, date)
    for (const c of data.counts.filter((x) => stored(x) && open(x) && x.from_date <= date)) {
      await closeFrom(w, 'herd_counts', c, date)
      add.set(c.category, (add.get(c.category) ?? 0) + c.count)
    }
    if (dissolve) {
      for (const st of data.stays.filter(open)) await closeFrom(w, 'herd_stays', st, date)
      await w.upsert('herd_groups', { ...group, active: false } as never)
    }
  }
  for (const [cat, n] of add) await setCountIn(w, data, toGroup.id, cat, countAt(data, toGroup.id, cat, date) + n, date)
}

/** Doppelte Zugehörigkeiten bereinigen (herdModel doubleMemberships): die zuletzt
 * begonnene bleibt, die anderen enden am Vortag ihres Beginns. Ein Schritt. */
export async function resolveDoubleMemberships(data: HerdData, date: string): Promise<number> {
  const doubles = doubleMemberships(data.members, date)
  await writeBatch(async (w) => {
    for (const d of doubles) for (const m of d.extra) await closeFrom(w, 'herd_members', m, d.keep.from_date)
  })
  return doubles.length
}

/** Einzeltiere aus der Gruppe nehmen (Abgang, Verkauf …) ab `date`. */
export async function removeMembers(data: HerdData, memberIds: string[], date: string): Promise<void> {
  await writeBatch(async (w) => {
    for (const m of data.members.filter((x) => memberIds.includes(x.id))) await closeFrom(w, 'herd_members', m, date)
  })
}

/** Gruppe ab `date` neu zusammenstellen: die genannten Tiere kommen hinein (und
 * verlassen ihre bisherige Gruppe); mit `replace` verlassen alle anderen
 * Einzeltiere die Gruppe und stehen danach «ohne Gruppe». Tiere ohne Nummer
 * (Anzahlen) bleiben unberührt. Saugende Jungtiere der genannten Mütter kommen
 * mit bzw. bleiben in der Gruppe, auch wenn sie selbst nicht genannt (gescannt)
 * sind (lib/companions.ts). Regeln samt Vorschau: lib/groupScan.ts planSave.
 * Gibt zurück, wie viele dazukamen bzw. gingen und welche Jungtiere mitkamen
 * (`companions`) bzw. nur wegen ihrer Mutter in der Gruppe blieben (`kept`). */
export async function constituteGroup(
  data: HerdData,
  input: { group: HerdGroup; animals: AnimalRef[]; date: string; replace: boolean; exclude?: string[] },
): Promise<{ added: number; left: number; companions: AnimalRef[]; kept: AnimalRef[] }> {
  const { group, date } = input
  const plan = planSave(data, group, input.animals, date, input.replace, await loadCompanions(input.animals, date), input.exclude)
  await writeBatch(async (w) => {
    // die Gruppe selbst mit (neu oder wieder aktiviert): alles ein Schritt
    await w.upsert('herd_groups', { ...group, active: true } as never)
    for (const m of plan.leaving) await closeFrom(w, 'herd_members', m, date)
    if (plan.add.length || plan.companions.length) {
      await moveIn(w, data, { toGroup: group, fromGroup: null, date, animals: plan.add, counts: {}, dryOff: false }, plan.companions)
    }
  })
  return { added: plan.add.length, left: plan.leaving.length, companions: plan.companions, kept: plan.kept }
}

/** Gruppe ab `date` auflösen: alle Tiere verlassen sie (Einzeltiere → «ohne
 * Gruppe», Anzahlen ohne Nummer enden), Stall und Weide enden, die Gruppe wird
 * inaktiv. Der Verlauf bleibt erhalten; sie lässt sich später wieder aktivieren. */
export async function dissolveGroup(data: HerdData, group: HerdGroup, date: string): Promise<number> {
  const open = <T extends { group_id: string; to_date: string | null }>(r: T) => r.group_id === group.id && (r.to_date == null || r.to_date >= date)
  const members = data.members.filter(open)
  await writeBatch(async (w) => {
    for (const m of members) await closeFrom(w, 'herd_members', m, date)
    for (const c of data.counts.filter((x) => stored(x) && open(x))) await closeFrom(w, 'herd_counts', c, date)
    for (const st of data.stays.filter(open)) await closeFrom(w, 'herd_stays', st, date)
    await w.upsert('herd_groups', { ...group, active: false } as never)
  })
  return members.length
}

/** Laufhofgang einer Gruppe an `date` setzen oder entfernen. */
export async function setLaufhof(data: HerdData, groupId: string, date: string, on: boolean): Promise<void> {
  const existing = data.laufhof.filter((l) => l.group_id === groupId && l.entry_date === date)
  await writeBatch(async (w) => {
    if (on && existing.length === 0) {
      await w.upsert('herd_laufhof', { id: crypto.randomUUID(), group_id: groupId, entry_date: date, notes: null })
    }
    if (!on) for (const l of existing) await w.softDelete('herd_laufhof', l.id)
  })
}

/** Laufhof-Schema der Gruppe setzen (Format lib/laufhofPlan.ts formatDays); nur diese zwei Spalten. */
export async function saveLaufhofSchedule(groupId: string, days: string | null, extraDays: string | null): Promise<void> {
  await writeBatch((w) => w.upsert('herd_groups', { id: groupId, laufhof_days: days, laufhof_extra_days: extraDays } as never))
}

/** Farbe der Gruppe im Journal-Raster setzen (Schlüssel der Palette, null = automatisch); nur diese Spalte, mit «Rückgängig». */
export async function saveGroupColor(group: HerdGroup, color: string | null): Promise<void> {
  if ((group.color ?? null) === color) return
  await undoAction(`Farbe «${group.name}»`, () => writeBatch((w) => w.upsert('herd_groups', { id: group.id, color } as never)))
}

/** Absetzgruppe ein- oder ausschalten (lib/weaning.ts); nur diese Spalte, mit «Rückgängig». */
export async function saveGroupWean(group: HerdGroup, on: boolean): Promise<void> {
  if (!!group.wean_on_entry === on) return
  await undoAction(`Absetzen vorschlagen «${group.name}»`, () => writeBatch((w) => w.upsert('herd_groups', { id: group.id, wean_on_entry: on } as never)))
}

/** Wägeregeln der Milchschafe setzen (lib/milkRules.ts); nur diese Spalte, mit «Rückgängig». Vorgaben werden als null gespeichert. */
export async function saveGroupMilkRules(group: HerdGroup, rules: MilkRules): Promise<void> {
  const milk_rules = serializeMilkRules(rules)
  if ((group.milk_rules ?? null) === milk_rules) return
  await undoAction(`Wägeregeln «${group.name}»`, () => writeBatch((w) => w.upsert('herd_groups', { id: group.id, milk_rules } as never)))
}

/** Grundwerte der Rechenwerte je Tierart (lib/calcSettings.ts): Tierart → Spalte calc_settings (roh). Zählt nur die
 * Zeile mit der festen id der Tierart. */
export async function loadSpeciesSettings(): Promise<Map<string, string | null>> {
  const pg = await getSyncedDb()
  const { rows } = await pg.query<SpeciesSettings>('select * from species_settings where deleted_at is null')
  const out = new Map<string, string | null>()
  for (const r of rows) if (r.id === speciesSettingsId(r.species)) out.set(r.species, r.calc_settings ?? null)
  return out
}

/** Abweichung einer Gruppe für einen Satz Rechenwerte setzen (null/leer = entfernen, zurück zum Grundwert); nur diese
 * Spalte, die übrigen Sätze darin bleiben, mit «Rückgängig». Liest die Spalte frisch, nicht aus `group`. */
export async function saveGroupCalc(group: Pick<HerdGroup, 'id' | 'name'>, kind: string, partial: Record<string, unknown> | null): Promise<void> {
  const pg = await getSyncedDb()
  const { rows } = await pg.query<{ calc_settings: string | null }>('select calc_settings from herd_groups where id = $1', [group.id])
  if (!rows[0]) throw new Error(`Gruppe «${group.name}» nicht gefunden`)
  const before = rows[0].calc_settings ?? null
  const calc_settings = setCalcEntry(before, kind, partial)
  if (calc_settings === before) return
  await undoAction(`${calcKindLabel(kind)} «${group.name}»`, () => writeBatch((w) => w.upsert('herd_groups', { id: group.id, calc_settings } as never)))
}

/** Grundwert einer Tierart für einen Satz Rechenwerte setzen (null/leer = eingebaute Vorgaben); legt die Zeile mit der
 * festen id an, falls es sie noch nicht gibt. `label` ersetzt den Titel für «Rückgängig». */
export async function saveSpeciesCalc(species: HerdSpecies, kind: string, partial: Record<string, unknown> | null, label?: string): Promise<void> {
  const pg = await getSyncedDb()
  const id = speciesSettingsId(species)
  const { rows } = await pg.query<{ calc_settings: string | null; deleted_at: string | null }>('select calc_settings, deleted_at from species_settings where id = $1', [id])
  const before = rows[0] && !rows[0].deleted_at ? (rows[0].calc_settings ?? null) : null
  const calc_settings = setCalcEntry(before, kind, partial)
  if (rows[0] && !rows[0].deleted_at && calc_settings === before) return
  if (!rows[0] && calc_settings == null) return
  await undoAction(label ?? `${calcKindLabel(kind)}: ${SPECIES_GROUPS_LABEL[species]}`, () =>
    writeBatch((w) => w.upsert('species_settings', { id, species, calc_settings, deleted_at: null })),
  )
}

/** Laufhofgänge an den Tagen `dates` nachtragen — nur wo noch keiner steht, bestehende bleiben
 * unberührt — und mit `checkedUntil` festhalten, bis wann die Gruppe erfasst ist (nie zurück).
 * Ein Schritt, ein «Rückgängig». Gibt die Zahl neuer Laufhofgänge zurück. */
export async function addLaufhofDays(data: HerdData, group: HerdGroup, dates: readonly string[], checkedUntil?: string): Promise<number> {
  const have = new Set(data.laufhof.filter((l) => l.group_id === group.id).map((l) => l.entry_date))
  const add = [...new Set(dates)].filter((d) => !have.has(d)).sort()
  const moveChecked = checkedUntil != null && (!group.laufhof_checked_until || group.laufhof_checked_until < checkedUntil)
  if (!add.length && !moveChecked) return 0
  const label = `Laufhof «${group.name}»: ${add.length} ${add.length === 1 ? 'Tag' : 'Tage'}`
  await undoAction(label, () =>
    writeBatch(async (w) => {
      for (const d of add) await w.upsert('herd_laufhof', { id: crypto.randomUUID(), group_id: group.id, entry_date: d, notes: null })
      if (moveChecked) await w.upsert('herd_groups', { id: group.id, laufhof_checked_until: checkedUntil } as never)
    }),
  )
  return add.length
}

export async function saveLocation(loc: HerdLocation): Promise<void> {
  await writeBatch((w) => w.upsert('locations', loc as never))
}

/** Standort eines Tiers für das Tierdetail anderer Module (core animals.ts). */
export const herdLocator: HerdLocator = {
  herdsPath: '/tiere',
  async locate(_moduleKey, animalId, date) {
    const data = await loadHerdData()
    return locateAnimal(data, animalId, date)
  },
  async groupNames(animalIds, date) {
    const data = await loadHerdData()
    const ids = new Set(animalIds)
    const names = new Map<string, string>()
    for (const m of data.members) {
      if (!ids.has(m.animal_id) || !activeAt(m, date)) continue
      const g = data.groups.find((x) => x.id === m.group_id)
      if (g) names.set(m.animal_id, g.name)
    }
    return names
  },
  async groups(date) {
    const data = await loadHerdData()
    return data.groups
      .filter((g) => g.active)
      .map((g) => ({ id: g.id, name: g.name, animalIds: data.members.filter((m) => m.group_id === g.id && activeAt(m, date)).map((m) => m.animal_id) }))
  },
}

/** Bestand klären: Einzeltiere ab `date` in der Gruppe führen (aus einer
 * allfälligen anderen Gruppe heraus) und — weil sie dort bisher als Anzahl
 * ohne Nummer gezählt waren — diese Anzahl je Kategorie entsprechend
 * verringern. Tiere, die schon in der Gruppe sind, bleiben unverändert.
 * Saugende Jungtiere der Mütter ziehen mit (lib/companions.ts); sie verringern
 * die Anzahlen nicht — gezählt wird nur, wer ausdrücklich gewählt ist. */
export async function identifyAnimals(
  data: HerdData,
  group: HerdGroup,
  animals: AnimalRef[],
  categories: Record<string, string>,
  date: string,
  reduceCounts: boolean,
  exclude?: string[],
): Promise<MoveResult> {
  const { move } = await companionPlan(data, animals, group.id, date, exclude)
  const companions = move.map((m) => m.animal)
  await writeBatch(async (w) => {
    await identifyIn(w, data, group, animals, categories, date, reduceCounts)
    if (companions.length) await identifyIn(w, data, group, companions, {}, date, false)
  })
  return { companions }
}

async function identifyIn(
  w: W,
  data: HerdData,
  group: HerdGroup,
  animals: AnimalRef[],
  categories: Record<string, string>,
  date: string,
  reduceCounts: boolean,
): Promise<void> {
  const perCategory = new Map<string, number>()
  for (const a of animals) {
    const open = data.members.filter((m) => m.animal_id === a.id && (m.to_date == null || m.to_date >= date))
    if (open.some((m) => m.group_id === group.id && m.from_date <= date)) continue
    for (const m of open) await closeFrom(w, 'herd_members', m, date)
    const category = categories[a.id] ?? defaultCategory(a, group.milking, date)
    await w.upsert('herd_members', {
      id: crypto.randomUUID(),
      group_id: group.id,
      module_key: a.moduleKey,
      animal_id: a.id,
      label: animalText(a),
      category,
      from_date: date,
      to_date: null,
    })
    perCategory.set(category, (perCategory.get(category) ?? 0) + 1)
  }
  if (!reduceCounts) return
  for (const [cat, n] of perCategory) {
    const before = countAt(data, group.id, cat, date)
    if (before > 0) await setCountIn(w, data, group.id, cat, Math.max(0, before - n), date)
  }
}

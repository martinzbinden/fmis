// Beschriftung von Zeilen aus Nutzersicht («Geburt: 12 Berta am 3.4.2026»,
// «Nachkomme ♀ 9999.0001 · Mutter …») — für die Verlaufsseite (pages/History.tsx)
// und die Liste «Rückgängig (diese Sitzung)» (lib/undoDescriber.ts).

import type { PGlite } from '@electric-sql/pglite'
import { animalText, shortEarTag } from '@fmis/core/earTag'
import { tierInfoPath } from './animalLinks'
import { fmtDate } from './format'
import { purposeLabel } from './milkTank'
import { RESULT_LABEL } from './pregnancy'
import type { DataHistory } from '../types'

/** Was der Verlauf zum Beschriften braucht: Tiere (Laufnummer/Ohrmarke/Name), Bänke, Geburten (Mutter). */
export interface Lookup {
  animal: Map<string, { lauf_nr: string | null; ear_tag: string; name: string | null }>
  bank: Map<string, { bank_number: number; session_date: string }>
  birth: Map<string, { dam_id: string; birth_date: string }>
}

export async function loadLookup(db: Pick<PGlite, 'query'>): Promise<Lookup> {
  const [a, b, br] = await Promise.all([
    db.query<{ id: string; lauf_nr: string | null; ear_tag: string; name: string | null }>('select id, lauf_nr, ear_tag, name from animals'),
    db.query<{ id: string; bank_number: number; session_date: unknown }>('select id, bank_number, session_date from milking_banks'),
    db.query<{ id: string; dam_id: string; birth_date: unknown }>('select id, dam_id, birth_date from births'),
  ])
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10))
  return {
    animal: new Map(a.rows.map((r) => [r.id, r])),
    bank: new Map(b.rows.map((r) => [r.id, { bank_number: r.bank_number, session_date: iso(r.session_date) }])),
    birth: new Map(br.rows.map((r) => [r.id, { dam_id: r.dam_id, birth_date: iso(r.birth_date) }])),
  }
}

export const JOURNAL_LABEL: Record<string, string> = { notiz: 'Notiz', beobachtung: 'Beobachtung', krankheit: 'Krankheit', behandlung: 'Behandlung', brunst: 'Brunst', klauen: 'Klauen', trocken: 'Trockengestellt', fuetterung: 'Fütterung' }

/** Extrahiert eine sprechende Kurzbeschreibung + optionalen Detail-Link aus dem Snapshot. Tiere überall gleich
 * (animalText): Laufnummer, TVD-Nummer, Name; Link zur Tier-Info. */
export function describeEntry(entry: DataHistory, moduleKey: string, lk?: Lookup): { label: string; link: string | null } {
  let snap: Record<string, unknown> = {}
  try {
    snap = JSON.parse(entry.snapshot)
  } catch {
    // Snapshot sollte immer valides JSON sein (schreibt nur write.ts) — falls
    // doch nicht, einfach ohne Detaillabel weitermachen.
  }
  return describeRow(entry.table_name, snap, entry.row_id, moduleKey, lk)
}

/** Wie describeEntry, aber aus einer Zeile (Werte als Text, Datum JJJJ-MM-TT). Unbekannte Tabelle: label = rowId.
 * `opts.full` bleibt für Aufrufer erhalten; Tiere erscheinen jetzt immer mit Laufnummer und TVD-Nummer. */
export function describeRow(
  table: string,
  snap: Record<string, unknown>,
  rowId: string,
  moduleKey: string,
  lk?: Lookup,
  _opts: { full?: boolean } = {},
): { label: string; link: string | null } {
  const s = (v: unknown) => (v == null ? null : String(v))
  const day = (v: unknown) => (v ? fmtDate(String(v).slice(0, 10)) : '?')
  /** Tier aus der Liste (Laufnummer · TVD-Nummer Name), sonst kurze Ohrmarke aus dem Snapshot */
  const tier = (id: unknown, earTag?: unknown): string => {
    const a = id ? lk?.animal.get(String(id)) : undefined
    if (a) return animalText(a)
    return earTag ? shortEarTag(String(earTag)) : 'Tier ?'
  }
  const tierLink = (id: unknown) => (id ? tierInfoPath(moduleKey, String(id)) : null)
  const kg = (v: unknown) => (v == null || v === '' ? null : `${Number(v).toLocaleString('de-CH', { maximumFractionDigits: 2 })} kg`)

  switch (table) {
    case 'milking_banks':
      return { label: `Bank ${s(snap.bank_number) ?? '?'} vom ${day(snap.session_date)}${snap.closed_at ? ' · abgeschlossen' : ' · offen'}`, link: `/${moduleKey}/milchwaegung` }
    case 'milking_slots': {
      const b = snap.bank_id ? lk?.bank.get(String(snap.bank_id)) : undefined
      const where = b ? `Bank ${b.bank_number} vom ${fmtDate(b.session_date)}, Platz ${s(snap.position) ?? '?'}` : `Platz ${s(snap.position) ?? '?'}`
      return { label: [tier(snap.animal_id, snap.ear_tag), where, kg(snap.milk_kg), snap.no_weigh ? 'nicht wägen' : null].filter(Boolean).join(' · '), link: tierLink(snap.animal_id) }
    }
    case 'births':
      return { label: `Geburt: ${tier(snap.dam_id)} am ${day(snap.birth_date)}`, link: tierLink(snap.dam_id) }
    case 'birth_offspring': {
      const br = snap.birth_id ? lk?.birth.get(String(snap.birth_id)) : undefined
      const sex = snap.sex === 'w' ? '♀' : snap.sex === 'm' ? '♂' : ''
      const dead = snap.stillborn ? ' † tot geboren' : snap.died_24h ? ' † verendet' : snap.died_on ? ` † ${day(snap.died_on)}` : ''
      return { label: `Nachkomme ${sex} ${snap.ear_tag ? shortEarTag(String(snap.ear_tag)) : 'ohne Ohrmarke'}${dead}${br ? ` · Mutter ${tier(br.dam_id)}, ${fmtDate(br.birth_date)}` : ''}`.replace(/\s+/g, ' '), link: br ? tierLink(br.dam_id) : null }
    }
    case 'matings':
      return { label: `Belegung: ${tier(snap.animal_id)} am ${day(snap.service_date)}${snap.sire_name ? ` mit ${s(snap.sire_name)}` : ''}`, link: tierLink(snap.animal_id) }
    case 'pregnancy_checks':
      return { label: `Trächtigkeit: ${tier(snap.animal_id)} ${RESULT_LABEL[snap.result as keyof typeof RESULT_LABEL] ?? s(snap.result) ?? ''} am ${day(snap.check_date)}`, link: tierLink(snap.animal_id) }
    case 'animal_journal':
      return { label: `${JOURNAL_LABEL[s(snap.category) ?? ''] ?? 'Journal'}: ${tier(snap.animal_id, snap.ear_tag)}${snap.diagnosis ? ` · ${s(snap.diagnosis)}` : snap.text ? ` · ${String(snap.text).slice(0, 60)}` : ''}`, link: tierLink(snap.animal_id) }
    case 'weanings':
      return { label: `Absetzen: ${tier(snap.animal_id)} am ${day(snap.wean_date)}`, link: tierLink(snap.animal_id) }
    case 'animal_weights':
      return { label: `Gewicht: ${tier(snap.animal_id)} ${kg(snap.weight_kg) ?? ''} am ${day(snap.weigh_date)}`, link: tierLink(snap.animal_id) }
    case 'carcass_estimates':
      return { label: `Schlachtwert: ${tier(snap.animal_id)} ${snap.kind === 'chtax' ? `CH-TAX ${s(snap.fleshiness) ?? ''}${s(snap.fat_class) ?? ''}` : `${kg(snap.weight_kg) ?? ''} ${snap.basis === 'sg' ? 'SG' : 'lebend'} (${s(snap.method) ?? ''})`} am ${day(snap.estimate_date)}`, link: tierLink(snap.animal_id) }
    case 'watchlists':
      return { label: `Merkliste «${s(snap.name) ?? '?'}»`, link: `/${moduleKey}/merklisten` }
    case 'watchlist_entries':
      return { label: `Auf Merkliste: ${tier(snap.animal_id)}${snap.reason ? ` · ${s(snap.reason)}` : ''}`, link: tierLink(snap.animal_id) }
    case 'stall_decisions': {
      const what = snap.step === 'milchzusatz' ? 'Milchzusatz' : 'Eimer'
      const dec: Record<string, string> = { eimer: 'am Eimer', mutter: 'wieder bei der Mutter', spaeter: 'später', erledigt: 'erledigt' }
      return { label: `${what}: ${tier(snap.animal_id)} ${dec[s(snap.decision) ?? ''] ?? s(snap.decision) ?? ''} ab ${day(snap.decided_on)}`, link: tierLink(snap.animal_id) }
    }
    case 'culling_marks':
      return { label: `Ausmerzliste: ${tier(snap.animal_id)} ${snap.mark === 'leben' ? '👍 bleibt' : snap.mark === 'schlachten' ? '👎 schlachten' : ''}`, link: tierLink(snap.animal_id) }
    case 'yogurt_batches':
      return { label: `Joghurt-Milch ${day(snap.batch_date)}: ${kg(snap.milk_kg) ?? '?'}`, link: `/${moduleKey}/leistung?ansicht=joghurt` }
    case 'milk_tank_events': {
      const what =
        snap.kind === 'leerung'
          ? `Tank geleert${snap.delivered_kg != null ? `, abgegeben ${kg(snap.delivered_kg)}` : ''}`
          : snap.kind === 'bezug'
            ? `Bezug ${kg(snap.withdrawn_kg) ?? '?'} ${purposeLabel(s(snap.purpose))}`
            : `gemolken ${kg(snap.total_kg) ?? '?'}, in Tank ${kg(snap.tank_kg) ?? '?'}`
      return { label: `Milch ${day(snap.event_date)}: ${what}${snap.reporter_name ? ` · ${s(snap.reporter_name)}` : ''}`, link: `/${moduleKey}/milch` }
    }
    case 'board_views':
      return { label: `Dashboard-Ansicht «${s(snap.name) ?? '?'}»${snap.shared ? ' (für alle)' : ''}`, link: `/${moduleKey}/dashboard` }
    case 'movement_docs':
      return { label: `Begleitdokument ${day(snap.doc_date)}: ${s(snap.animal_count) ?? '?'} Tiere${snap.destination ? ` → ${s(snap.destination)}` : ''}${snap.tvd_reported_on ? ' · TVD gemeldet' : ''}`, link: `/${moduleKey}/tvd` }
    case 'animals':
      return {
        label: snap.ear_tag ? animalText({ lauf_nr: s(snap.lauf_nr), ear_tag: String(snap.ear_tag), name: s(snap.name) }) : rowId,
        link: tierInfoPath(moduleKey, rowId),
      }
    case 'milk_tests':
      return {
        label: `${s(snap.milk_kg) ?? '?'} kg am ${s(snap.test_date) ?? '?'}`,
        link: tierLink(snap.animal_id),
      }
    default:
      return { label: rowId, link: null }
  }
}

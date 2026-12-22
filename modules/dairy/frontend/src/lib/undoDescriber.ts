// Beschriftung der Liste «Rückgängig (diese Sitzung)» (core/undoDetails.ts) für
// die Milchmodule: bei wem (Tier mit Laufnummer, Ohrmarke und Name; beim Lamm
// die Mutter), deutsche Feldnamen rund um Geburten und lesbare Werte, auch für
// Verweise wie Mutter/Tier/Geburt. Gleiche Texte wie die Verlaufsseite
// (lib/historyLabels.ts).

import type { PGlite } from '@electric-sql/pglite'
import { animalText, shortEarTag } from '@fmis/core/earTag'
import { TABLE_LABELS } from '@fmis/core/undo'
import type { UndoRowDescriber, UndoRowDetail } from '@fmis/core/undoDetails'
import { fmtDate } from './format'
import { describeRow, JOURNAL_LABEL, loadLookup, type Lookup } from './historyLabels'
import { KIND_LABEL, purposeLabel } from './milkTank'
import { METHOD_LABEL, RESULT_LABEL } from './pregnancy'

/** Deutsche Feldnamen der Tabellen rund um Geburten (sonst gilt das Wörterbuch im Kern). */
export const DAIRY_FIELD_LABELS: Record<string, Record<string, string>> = {
  animals: { lauf_nr: 'Laufnummer', breed_code: 'Rasse', entry_date: 'Zugang', exit_date: 'Abgang' },
  births: {
    birth_date: 'Geburtsdatum', dam_id: 'Mutter', parity: 'Laktation', sire_key: 'Vater (Nummer)', sire_ear_tag: 'Vater (Ohrmarke)',
    sire_name: 'Vater', ease: 'Geburtsverlauf', conception_date: 'Belegdatum', sire_chosen: 'Vater ausgewählt',
  },
  birth_offspring: {
    birth_id: 'Geburt', animal_key: 'Tiernummer', stillborn: 'tot geboren', died_24h: 'verendet (24 h)', birth_weight_kg: 'Geburtsgewicht (kg)',
    died_on: 'gestorben am', loss_cause: 'Abgangsursache', defects: 'Missbildungen', loss_note: 'Notiz zum Abgang', tvd_reported_on: 'TVD gemeldet am',
    color: 'Farbe', tail_length_cm: 'Schwanzlänge (cm)',
  },
  milking_slots: { animal_id: 'Tier', milk_kg: 'Milch (kg)', weighed: 'gewogen', position: 'Platz', no_weigh: 'nicht wägen' },
  animal_weights: { animal_id: 'Tier', weigh_date: 'Wägedatum' },
  milk_tank_events: {
    event_date: 'Datum', occurred_at: 'Zeitpunkt', total_kg: 'Milch gesamt (kg)', tank_kg: 'Milch in Tank (kg)', withdrawn_kg: 'Bezug (kg)', purpose: 'Zweck',
    delivered_kg: 'abgegeben (kg)', reporter_name: 'Name', reporter_email: 'Konto', created_at: 'erfasst am',
  },
  pedigree: { animal_key: 'Tiernummer', sire_key: 'Vater', dam_key: 'Mutter', breed_code: 'Rasse' },
  weanings: { animal_id: 'Tier', wean_date: 'Absetzdatum', herd_group: 'Gruppe' },
  matings: {
    animal_id: 'Tier', service_date: 'Belegdatum', service_to: 'belegt bis', seq: 'Nr.', sire_key: 'Vater (Nummer)', sire_ear_tag: 'Vater (Ohrmarke)',
    sire_name: 'Vater', sire_breed: 'Rasse Vater', marker_color: 'Farbe',
  },
  pregnancy_checks: { animal_id: 'Tier', check_date: 'Datum', result: 'Befund', weeks: 'Dauer', examiner: 'untersucht von', method: 'Methode', duration_unit: 'Einheit' },
  animal_journal: {
    animal_id: 'Tier', entry_date: 'Datum', category: 'Art', diagnosis: 'Diagnose', diagnosis_code: 'Diagnose-Code', medication: 'Medikament', dose: 'Dosis',
    withdrawal_milk_days: 'Absetzfrist Milch (Tage)', withdrawal_meat_days: 'Absetzfrist Fleisch (Tage)', administered_by: 'verabreicht von',
    animal_name: 'Name', treatment_time: 'Zeit', last_date: 'letzte Gabe', applications: 'Anwendungen', supplier: 'Lieferant', body_system: 'Organsystem',
    release_milk_date: 'Milch frei ab', release_meat_date: 'Fleisch frei ab', critical_antibiotic: 'kritisches Antibiotikum', antibiogram: 'Antibiogramm',
  },
}

/** Datum als JJJJ-MM-TT (pglite liefert `date`-Spalten als Date um Mitternacht UTC) — so wie im Verlauf-Snapshot. */
function plain(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) {
      const iso = v.toISOString()
      out[k] = iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso
    } else out[k] = v
  }
  return out
}

/** Zeilen des Schritts in die Nachschlagelisten übernehmen (neue Tiere/Geburten, auch wenn schon zurückgenommen). */
function withStepRows(lk: Lookup, rows: UndoRowDetail[]): Lookup {
  for (const r of rows) {
    const row = r.after ?? r.before
    if (!row) continue
    const p = plain(row)
    if (r.table === 'animals' && p.ear_tag) {
      lk.animal.set(r.id, { lauf_nr: (p.lauf_nr as string | null) ?? null, ear_tag: String(p.ear_tag), name: (p.name as string | null) ?? null })
    } else if (r.table === 'births' && p.dam_id) {
      lk.birth.set(r.id, { dam_id: String(p.dam_id), birth_date: String(p.birth_date ?? '').slice(0, 10) })
    }
  }
  return lk
}

/** Beschriftung aus geladenen Nachschlagelisten — rein, testbar. */
export function dairyUndoDescriber(moduleKey: string, lk: Lookup): UndoRowDescriber {
  const tier = (id: unknown): string | undefined => {
    if (id == null || id === '') return '–'
    const a = lk.animal.get(String(id))
    return a ? animalText(a) : 'Tier ?'
  }
  return {
    who: (table, row, id) => {
      const { label, link } = describeRow(table, plain(row), id, moduleKey, lk, { full: true })
      if (label === id) return null
      // «Geburt: 12 Berta am …» → «12 Berta am …» (der Bereich steht schon daneben)
      const prefix = `${TABLE_LABELS[table] ?? ''}: `
      return { text: label.startsWith(prefix) ? label.slice(prefix.length) : label, link }
    },
    fieldLabel: (table, key) => DAIRY_FIELD_LABELS[table]?.[key],
    formatValue: (table, key, value) => {
      if (key === 'animal_id' || key === 'dam_id') return tier(value)
      if (key === 'birth_id') {
        const b = value ? lk.birth.get(String(value)) : undefined
        return b ? `Mutter ${tier(b.dam_id)}, ${fmtDate(b.birth_date)}` : undefined
      }
      if (value == null || value === '') return undefined
      if (key === 'source' && value === 'manual') return 'von Hand erfasst'
      if (table === 'pregnancy_checks' && key === 'result') return RESULT_LABEL[value as keyof typeof RESULT_LABEL] ?? String(value)
      if (table === 'pregnancy_checks' && key === 'method') return METHOD_LABEL[value as keyof typeof METHOD_LABEL] ?? String(value)
      if (table === 'milk_tank_events') {
        if (key === 'kind') return KIND_LABEL[value as keyof typeof KIND_LABEL] ?? String(value)
        if (key === 'purpose') return purposeLabel(String(value))
        if (key === 'source') return value === 'public' ? 'ohne Anmeldung' : 'App'
      }
      if (table === 'animal_journal' && key === 'category') return JOURNAL_LABEL[String(value)] ?? String(value)
      return undefined
    },
  }
}

/** Für registerUndoDescriber: lädt Tiere/Geburten der Modul-Datenbank. */
export function createDairyUndoDescriber(moduleKey: string, getDb: () => Promise<Pick<PGlite, 'query'>>) {
  return async (rows: UndoRowDetail[]): Promise<UndoRowDescriber> => {
    const lk = await loadLookup(await getDb())
    return dairyUndoDescriber(moduleKey, withStepRows(lk, rows))
  }
}

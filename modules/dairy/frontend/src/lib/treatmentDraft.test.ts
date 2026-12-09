import { describe, expect, it } from 'vitest'
import { isProvisional, offspringIdOf } from './provisional'
import {
  acceptDraftAnimals,
  draftAnimalIds,
  formDraftScope,
  journalDraftEmpty,
  parkedDraftText,
  sameAnimals,
  treatmentDraftEmpty,
  type JournalDraft,
  type TreatmentDraft,
} from './treatmentDraft'

const blankItem = { medication: '', dose: '', applications: 1, days: 1, milk_days: null, meat_days: null }

const fresh: TreatmentDraft = {
  date: '2026-03-04',
  time: '07:15',
  diagnosis: '',
  diagnosisCode: null,
  bodySystem: '',
  items: [blankItem],
  by: 'Testperson',
  supplier: 'Tierarztpraxis Muster',
  factor: 2,
  notes: '',
  templateId: null,
  favorite: { on: false, title: '' },
  followup: { on: false, date: '', title: '' },
  animals: ['a1'],
}

describe('Entwurf Behandlung: was zählt als Eingabe', () => {
  it('Vorbelegungen allein sind kein Entwurf', () => {
    expect(treatmentDraftEmpty(fresh)).toBe(true)
    expect(treatmentDraftEmpty({ ...fresh, date: '2026-03-01', time: '18:00', by: 'Jemand', supplier: '', factor: 1 })).toBe(true)
    // nur Menge ohne Präparat
    expect(treatmentDraftEmpty({ ...fresh, items: [{ ...blankItem, dose: '5 ml' }] })).toBe(true)
  })

  it('eigene Eingaben zählen', () => {
    expect(treatmentDraftEmpty({ ...fresh, diagnosis: 'Fieber' })).toBe(false)
    expect(treatmentDraftEmpty({ ...fresh, diagnosisCode: 'mastitis' })).toBe(false)
    expect(treatmentDraftEmpty({ ...fresh, bodySystem: 'Klaue VR' })).toBe(false)
    expect(treatmentDraftEmpty({ ...fresh, notes: 'x' })).toBe(false)
    expect(treatmentDraftEmpty({ ...fresh, items: [blankItem, { ...blankItem, medication: 'Präparat A' }] })).toBe(false)
    expect(treatmentDraftEmpty({ ...fresh, followup: { on: true, date: '', title: '' } })).toBe(false)
    expect(treatmentDraftEmpty({ ...fresh, favorite: { on: true, title: '' } })).toBe(false)
    // nur Leerzeichen
    expect(treatmentDraftEmpty({ ...fresh, diagnosis: '  ', notes: ' ' })).toBe(true)
  })

  it('Korrektur: leer, solange alles wie im korrigierten Eintrag ist', () => {
    const base: TreatmentDraft = { ...fresh, diagnosis: 'Lahmheit', items: [{ ...blankItem, medication: 'Präparat B', milk_days: 0, meat_days: 4 }] }
    expect(treatmentDraftEmpty(base, base)).toBe(true)
    expect(treatmentDraftEmpty({ ...base, date: '2026-03-03' }, base)).toBe(false)
    expect(treatmentDraftEmpty({ ...base, items: [{ ...base.items[0], meat_days: 6 }] }, base)).toBe(false)
    expect(treatmentDraftEmpty({ ...base, by: 'Andere Person' }, base)).toBe(false)
  })
})

describe('Entwurf Journal', () => {
  const j: JournalDraft = { category: 'beobachtung', date: '2026-03-04', text: '', diagnosis: '', diagnosisCode: null, animals: ['a1'] }
  it('Vorgabetext und Art allein sind kein Entwurf', () => {
    expect(journalDraftEmpty(j, '')).toBe(true)
    expect(journalDraftEmpty({ ...j, category: 'klauen', date: '2026-03-01' }, '')).toBe(true)
    expect(journalDraftEmpty({ ...j, category: 'fuetterung', text: 'Schoppen' }, 'Schoppen')).toBe(true)
  })
  it('Bemerkung, Befund oder Code zählen', () => {
    expect(journalDraftEmpty({ ...j, text: 'hinkt' }, '')).toBe(false)
    expect(journalDraftEmpty({ ...j, text: 'Schoppen 2 dl' }, 'Schoppen')).toBe(false)
    expect(journalDraftEmpty({ ...j, diagnosis: 'Mastitis' }, '')).toBe(false)
    expect(journalDraftEmpty({ ...j, diagnosisCode: 'mastitis' }, '')).toBe(false)
  })
  it('Korrektur gegen den korrigierten Eintrag', () => {
    const base = { ...j, text: 'alt' }
    expect(journalDraftEmpty(base, '', base)).toBe(true)
    expect(journalDraftEmpty({ ...base, date: '2026-03-02' }, '', base)).toBe(false)
  })
})

describe('Tiere des Entwurfs', () => {
  it('Tier-Ids und Jungtiere ohne Ohrmarke, sortiert, im Format des Tier-Wählers', () => {
    const ids = draftAnimalIds(['b2', 'a1'], [{ offspringId: 'y9' }])
    expect(ids).toEqual(['a1', 'b2', 'o:y9'])
    // Rückweg wie in JournalEntry: provisorische Kennung → offspring_id
    expect(ids.filter(isProvisional).map(offspringIdOf)).toEqual(['y9'])
    expect(ids.filter((id) => !isProvisional(id))).toEqual(['a1', 'b2'])
  })

  it('Vergleich ohne Reihenfolge', () => {
    expect(sameAnimals(['a1', 'b2'], ['b2', 'a1'])).toBe(true)
    expect(sameAnimals(['a1'], ['a1', 'b2'])).toBe(false)
    expect(sameAnimals([], [])).toBe(true)
  })

  it('freie Auswahl ohne Tier nimmt jeden Entwurf, sonst nur dieselben Tiere', () => {
    expect(acceptDraftAnimals(['a1'], [], true)).toBe(true)
    expect(acceptDraftAnimals(['a1'], ['a1'], true)).toBe(true)
    expect(acceptDraftAnimals(['a1'], ['b2'], true)).toBe(false)
    expect(acceptDraftAnimals(['a1'], ['b2'], false)).toBe(false)
    expect(acceptDraftAnimals(['a1', 'b2'], ['b2', 'a1'], false)).toBe(true)
  })
})

describe('Schlüssel', () => {
  it('ohne draftKey nie, ohne Tier nur bei freier Auswahl', () => {
    expect(formDraftScope('dairy', 'behandlung', undefined, ['a1'], false)).toBeNull()
    expect(formDraftScope('dairy', 'behandlung', 'tier-a1', [], false)).toBeNull()
    expect(formDraftScope('dairy', 'behandlung', 'tier-a1', ['a1'], false)).toBe('dairy:behandlung:tier-a1')
    expect(formDraftScope('dairy_schafe', 'journal', 'neu', [], true)).toBe('dairy_schafe:journal:neu')
  })
})

describe('Leiste für einen liegengelassenen Entwurf', () => {
  it('nennt das Tier oder die Anzahl', () => {
    const label = (id: string) => (id === 'a1' ? '12 · 3456' : undefined)
    expect(parkedDraftText('Entwurf', ['a1'], label)).toBe('Entwurf für 12 · 3456')
    expect(parkedDraftText('Entwurf', ['zz'], label)).toBe('Entwurf für ein anderes Tier')
    expect(parkedDraftText('Behandlungs-Entwurf', ['a1', 'b2'], label)).toBe('Behandlungs-Entwurf für 2 Tiere')
    expect(parkedDraftText('Entwurf', [])).toBe('Entwurf ohne Tier')
  })
})

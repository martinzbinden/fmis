import { describe, expect, it } from 'vitest'
import { addDays } from './format'
import { gestationBySireBreed, gestationShift, likelyBirth, serviceShift, shiftShort, shiftText, sireBreedOf, type GestationBirth, type GestationMating } from './gestationHint'

const BASE = 283
let nr = 0
/** eine Abkalbung `days` Tage nach der Belegung mit einem Stier der Rasse `breed` (je Aufruf eine neue Kuh) */
function calving(days: number, breed: string | null, service = '2024-03-01'): { births: GestationBirth[]; matings: GestationMating[] } {
  const dam = `kuh${++nr}`
  return { births: [{ dam_id: dam, birth_date: addDays(service, days) }], matings: [{ animal_id: dam, service_date: service, service_to: null, sire_breed: breed }] }
}
const herd = (...cs: ReturnType<typeof calving>[]) => ({ births: cs.flatMap((c) => c.births), matings: cs.flatMap((c) => c.matings) })
const stats = (...cs: ReturnType<typeof calving>[]) => {
  const h = herd(...cs)
  return gestationBySireBreed(h.births, h.matings)
}

describe('gestationBySireBreed', () => {
  it('Mittel und Anzahl je Vaterrasse', () => {
    const s = stats(calving(289, '60'), calving(290, '60'), calving(290, '60'), calving(291, '60'), calving(277, 'JE'), calving(279, 'JE'))
    expect(s.get('60')).toEqual({ breed: '60', mean: 290, n: 4 })
    expect(s.get('je')).toEqual({ breed: 'JE', mean: 278, n: 2 })
  })

  it('Fenster 255 bis 305 Tage: ausserhalb zählt die Belegung nicht', () => {
    const s = stats(calving(254, '60'), calving(255, '60'), calving(305, '60'), calving(306, '60'))
    expect(s.get('60')).toEqual({ breed: '60', mean: 280, n: 2 })
  })

  it('die letzte Belegung im Fenster zählt, auch mit anderer Rasse', () => {
    const births = [{ dam_id: 'k', birth_date: '2025-01-10' }]
    const matings = [
      { animal_id: 'k', service_date: '2024-03-12', sire_breed: 'JE' }, // 304 Tage davor
      { animal_id: 'k', service_date: '2024-04-02', sire_breed: '60' }, // 283 Tage davor: zählt
      { animal_id: 'k', service_date: '2024-06-01', sire_breed: 'JE' }, // 223 Tage davor: zu spät
      { animal_id: 'andere', service_date: '2024-04-05', sire_breed: 'JE' },
    ]
    const s = gestationBySireBreed(births, matings)
    expect([...s.values()]).toEqual([{ breed: '60', mean: 283, n: 1 }])
  })

  it('gemeldetes Belegdatum geht vor, wenn eine Belegung im Fenster dazu passt', () => {
    const births = [{ dam_id: 'k', birth_date: '2025-01-10', conception_date: '2024-03-12' }]
    const matings = [
      { animal_id: 'k', service_date: '2024-03-12', sire_breed: 'JE' },
      { animal_id: 'k', service_date: '2024-04-02', sire_breed: '60' },
    ]
    expect([...gestationBySireBreed(births, matings).values()]).toEqual([{ breed: 'JE', mean: 304, n: 1 }])
    // Belegdatum ohne passende Belegung: wieder die letzte im Fenster
    expect([...gestationBySireBreed([{ ...births[0], conception_date: '2024-03-20' }], matings).values()]).toEqual([{ breed: '60', mean: 283, n: 1 }])
  })

  it('ohne Rasse, mit Zeitraum oder ohne Belegung zählt die Abkalbung nicht; Mehrlinge sind eine Abkalbung', () => {
    const twins = calving(280, '60')
    const range = calving(285, '60')
    range.matings[0].service_to = addDays(range.matings[0].service_date, 20)
    const s = stats(calving(290, null), calving(290, '  '), range, { births: [...twins.births, ...twins.births], matings: twins.matings }, { births: [{ dam_id: 'ohne', birth_date: '2025-02-01' }], matings: [] })
    expect([...s.values()]).toEqual([{ breed: '60', mean: 280, n: 1 }])
  })

  it('letzte Belegung ohne Rasse: keine ältere mit Rasse nehmen', () => {
    const births = [{ dam_id: 'k', birth_date: '2025-01-10' }]
    const matings = [
      { animal_id: 'k', service_date: '2024-03-12', sire_breed: 'JE' },
      { animal_id: 'k', service_date: '2024-04-02', sire_breed: null },
    ]
    expect(gestationBySireBreed(births, matings).size).toBe(0)
  })
})

describe('gestationShift', () => {
  const s = stats(
    calving(289, '60'), calving(290, '60'), calving(290, '60'), calving(291, '60'), // Ø 290
    calving(277, 'JE'), calving(278, 'JE'), calving(279, 'JE'), // Ø 278
    calving(284, 'BS'), calving(285, 'BS'), calving(286, 'BS'), // Ø 285: nur 2 Tage daneben
    calving(292, 'LM'), calving(293, 'LM'), // nur 2 Abkalbungen
  )
  it('länger und kürzer', () => {
    expect(gestationShift('60', s, BASE)).toEqual({ breed: '60', days: 7, mean: 290, n: 4 })
    expect(gestationShift('JE', s, BASE)).toEqual({ breed: 'JE', days: -5, mean: 278, n: 3 })
    expect(gestationShift(' je ', s, BASE)).toMatchObject({ days: -5 })
  })
  it('weniger als 3 Abkalbungen: kein Hinweis', () => {
    expect(gestationShift('LM', s, BASE)).toBeNull()
  })
  it('weniger als 3 Tage Abweichung: kein Hinweis', () => {
    expect(gestationShift('BS', s, BASE)).toBeNull()
  })
  it('gerundetes Mittel zählt: 285.67 → 286 = 3 Tage', () => {
    const t = stats(calving(285, 'SI'), calving(286, 'SI'), calving(286, 'SI'))
    expect(gestationShift('SI', t, BASE)).toEqual({ breed: 'SI', days: 3, mean: 286, n: 3 })
  })
  it('unbekannte oder leere Rasse, keine Statistik: kein Hinweis', () => {
    expect(gestationShift('HO', s, BASE)).toBeNull()
    expect(gestationShift(null, s, BASE)).toBeNull()
    expect(gestationShift('', s, BASE)).toBeNull()
    expect(gestationShift('60', null, BASE)).toBeNull()
  })
  it('serviceShift: Belegung über einen Zeitraum ohne Hinweis', () => {
    expect(serviceShift({ service_date: '2026-03-30', service_to: null, sire_breed: '60' }, s, BASE)).toMatchObject({ days: 7 })
    expect(serviceShift({ service_date: '2026-03-30', service_to: '2026-03-30', sire_breed: '60' }, s, BASE)).toMatchObject({ days: 7 })
    expect(serviceShift({ service_date: '2026-03-30', service_to: '2026-04-20', sire_breed: '60' }, s, BASE)).toBeNull()
    expect(serviceShift(null, s, BASE)).toBeNull()
  })
})

describe('Texte', () => {
  const longer = { breed: '60', days: 7, mean: 290, n: 4 }
  const shorter = { breed: 'JE', days: -5, mean: 278, n: 3 }
  const dmy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
  it('Termin nach der Vaterrasse', () => {
    expect(likelyBirth('2027-01-07', longer)).toBe('2027-01-14')
    expect(likelyBirth('2027-01-03', shorter)).toBe('2026-12-29')
  })
  it('kurz und ausgeschrieben', () => {
    expect(shiftShort(longer)).toBe('+7 T.')
    expect(shiftShort(shorter)).toBe('−5 T.')
    expect(shiftText(longer, '2027-01-07', dmy)).toBe('Vaterrasse 60: bisher Ø 290 Tage Tragzeit (4 Abkalbungen) – eher um den 14.01.2027')
    expect(shiftText(shorter, '2027-01-03', dmy)).toBe('Vaterrasse JE: bisher Ø 278 Tage Tragzeit (3 Abkalbungen) – eher um den 29.12.2026')
  })
})

describe('sireBreedOf', () => {
  const pedigree = new Map([['120900000203', '60']])
  it('wie gespeichert, sonst aus dem Stammbaum des Vaters', () => {
    expect(sireBreedOf({ sire_breed: 'JE', sire_key: '120900000203' }, pedigree)).toBe('JE')
    expect(sireBreedOf({ sire_breed: null, sire_key: '120900000203' }, pedigree)).toBe('60')
    expect(sireBreedOf({ sire_breed: ' ', sire_key: '120900000999' }, pedigree)).toBeNull()
    expect(sireBreedOf({ sire_breed: null, sire_key: null }, pedigree)).toBeNull()
  })
})

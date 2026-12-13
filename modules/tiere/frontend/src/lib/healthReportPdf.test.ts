import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import type { HealthReport } from './flock'
import { AVET_FIELDS, avetValues, buildHealthReportPdf, isHealthReportForm } from './healthReportPdf'

const report: HealthReport = {
  holder: { name: 'Muster Hans', phone: '000 000 00 00', address: 'Testweg 1', place: '9999 Musterdorf', tvd: '1000002', internal: '' },
  category: 'legehennen',
  destination: 'Testschlachterei, 9999 Musterdorf (TVD 1000001)',
  slaughterDate: '20.05.2026',
  count: '25',
  age: '81 Wochen (1.6 Jahre)',
  placedCount: '40',
  placedDate: '01.03.2025',
  partial: false,
  partialDates: '05.10.2025',
  mortality: '7.5',
  salmonella: true,
  salmonellaDate: '01.09.2025',
  salmonellaResult: 'negativ',
  diseases: '',
  injuries: false,
  injuriesText: 'nicht drucken',
  remarks: 'weniger Eier im März',
  diseaseFree: true,
  healthy: true,
  withdrawal: true,
  noResidues: false,
  reason: 'Behandlung 10.05.',
  departure: '07:00',
  arrival: '07:30',
  duration: '30 Min.',
  signedAt: 'Musterdorf, 19.05.2026',
}

const CHECKS = [
  'Masthühner', 'Legehennen', 'Truten', 'Andere', 'Ja', 'Nein', 'Ja_2', 'Nein_2', 'Ja_3', 'Nein_3',
  'Der Herkunftsbetrieb ist keinen seuchenpolizeilichen Massnahmen unterworfen',
  'Die unter Punkt 2 aufgeführte Herde ist gesund und in den letzten 10 Tagen nicht krank gewesen',
  'Alle Absetzfristen nach einer allfälligen Behandlung mit Arzneimitteln sind abgelaufen',
  'Die unter Punkt 2 aufgeführte Herde hat keine MedikamenteFuttermittel mit Wirkstoffen erhalten die im Fleisch Rückstände',
]

/** Nachbau mit denselben Feldnamen wie das Formular (keine Kopie des Formulars im Repo). */
async function fakeForm(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([595, 842])
  const form = doc.getForm()
  Object.values(AVET_FIELDS).forEach((name, i) => form.createTextField(name).addToPage(page, { x: 20, y: 800 - i * 18, width: 300, height: 14 }))
  form.createTextField('Text24').addToPage(page, { x: 340, y: 20, width: 200, height: 14 })
  CHECKS.forEach((name, i) => form.createCheckBox(name).addToPage(page, { x: 400, y: 800 - i * 18, width: 10, height: 10 }))
  const bytes = await doc.save()
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

describe('Formular 820x37', () => {
  it('erkennt das Formular am Feldmuster', () => {
    expect(isHealthReportForm(new Set(CHECKS))).toBe(true)
    expect(isHealthReportForm(new Set(['Total Tiere', 'Name in Blockschrift']))).toBe(false)
  })

  it('ordnet die Angaben den Feldern zu', () => {
    const { texts, checks } = avetValues(report)
    expect(texts.Text1).toBe('Muster Hans')
    expect(texts.Text5).toBe('1000002')
    expect(texts.Text9).toBe('25')
    expect(texts.Text14).toBe('7.5')
    // Teilausstallung «Nein»: kein Datum; Verletzungen «Nein»: kein Text; leere Felder fehlen
    expect(texts.Text13).toBeUndefined()
    expect(texts.Text18).toBeUndefined()
    expect(texts.Text6).toBeUndefined()
    expect(texts.Text19).toBe('Behandlung 10.05.')
    // Teilausstallung nicht angegeben: weder Ja noch Nein
    const none = avetValues({ ...report, partial: null })
    expect(none.checks).not.toContain('Ja')
    expect(none.checks).not.toContain('Nein')
    expect(none.texts.Text13).toBeUndefined()
    expect(checks).toEqual([
      'Legehennen',
      'Ja_2',
      'Nein',
      'Nein_3',
      CHECKS[10],
      CHECKS[11],
      CHECKS[12],
    ])
  })

  it('füllt ein Formular mit diesen Feldern aus', async () => {
    const bytes = await buildHealthReportPdf(report, await fakeForm())
    const doc = await PDFDocument.load(bytes)
    // flach: keine Felder mehr, eine Seite
    expect(doc.getForm().getFields()).toHaveLength(0)
    expect(doc.getPageCount()).toBe(1)
  })

  it('druckt ohne Formular ein eigenes Blatt', async () => {
    const doc = await PDFDocument.load(await buildHealthReportPdf(report, null))
    expect(doc.getPageCount()).toBe(1)
    expect(doc.getTitle()).toContain('Gesundheitsmeldung')
  })
})

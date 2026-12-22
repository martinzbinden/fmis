import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import type { HealthReport } from './flock'
import { BLV_BOXES, BLV_SLOTS, blvPlacements, isBlvLayout, toWinAnsi, type PdfLabel } from './healthReportBlv'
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
    const { bytes, used } = await buildHealthReportPdf(report, await fakeForm())
    expect(used).toBe('avet')
    const doc = await PDFDocument.load(bytes)
    // flach: keine Felder mehr, eine Seite
    expect(doc.getForm().getFields()).toHaveLength(0)
    expect(doc.getPageCount()).toBe(1)
  })

  it('druckt ohne Formular ein eigenes Blatt', async () => {
    const { bytes, used } = await buildHealthReportPdf(report, null)
    expect(used).toBe('eigen')
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBe(1)
    expect(doc.getTitle()).toContain('Gesundheitsmeldung')
  })
})

describe('flaches Formular des BLV', () => {
  const at = (r: HealthReport, slot: keyof typeof BLV_SLOTS) => {
    const s = BLV_SLOTS[slot]
    const ys = 'two' in s && s.two ? [s.y, s.two.y1, s.two.y2] : [s.y]
    return blvPlacements(r).texts.filter((t) => t.x === s.x && ys.includes(t.y))
  }
  const crossed = (r: HealthReport) => {
    const { crosses } = blvPlacements(r)
    return Object.entries(BLV_BOXES).filter(([, b]) => crosses.some((c) => c.x === b.x && c.y === b.y)).map(([k]) => k)
  }
  const empty: HealthReport = {
    ...report,
    holder: { name: '', phone: '', address: '', place: '', tvd: '', internal: ' ' },
    destination: '', slaughterDate: '', count: '', age: '', placedCount: '', placedDate: '', partial: null, mortality: '',
    salmonella: false, diseases: '', injuries: null, remarks: '', reason: '', departure: '', arrival: '', duration: '', signedAt: '',
    diseaseFree: false, healthy: false, withdrawal: false, noResidues: false,
  }

  it('kreuzt Tierart, Ja/Nein und nur die gesetzten Bestätigungen an', () => {
    expect(crossed(report)).toEqual(['legehennen', 'partialNo', 'salmonellaYes', 'injuriesNo', 'diseaseFree', 'healthy', 'withdrawal'])
    expect(crossed({ ...report, category: 'masthuehner', partial: true, salmonella: false, injuries: null, diseaseFree: false, healthy: false, withdrawal: false })).toEqual(['masthuehner', 'partialYes', 'salmonellaNo'])
    expect(crossed({ ...empty, noResidues: true })).toEqual(['legehennen', 'salmonellaNo', 'noResidues'])
  })

  it('Truten und anderes Geflügel sind «Andere»', () => {
    expect(crossed({ ...empty, category: 'truten' })).toContain('andere')
    expect(at({ ...empty, category: 'truten' }, 'otherKind')[0].text).toBe('(Truten)')
    expect(crossed({ ...empty, category: 'andere_gefluegel' })).toContain('andere')
    expect(at({ ...empty, category: 'andere_gefluegel' }, 'otherKind')).toEqual([])
  })

  it('leere Felder erzeugen nichts, Angaben zu «Nein» fallen weg', () => {
    expect(blvPlacements(empty).texts).toEqual([])
    expect(at(report, 'partialDates')).toEqual([])
    expect(at(report, 'injuriesText')).toEqual([])
    expect(at({ ...report, salmonella: false }, 'salmonellaResult')).toEqual([])
    expect(at({ ...report, partial: true }, 'partialDates')[0].text).toBe('05.10.2025')
  })

  it('verkleinert lange Texte bis 6 pt und kürzt dann', () => {
    expect(at(report, 'name')[0]).toMatchObject({ text: 'Muster Hans', size: 9 })
    const smaller = at({ ...report, holder: { ...report.holder, name: 'M'.repeat(60) } }, 'name')[0]
    expect(smaller.text).toBe('M'.repeat(60))
    expect(smaller.size).toBeLessThan(9)
    const cut = at({ ...report, holder: { ...report.holder, name: 'M'.repeat(200) } }, 'name')
    expect(cut).toHaveLength(1)
    expect(cut[0].size).toBe(6)
    expect(cut[0].text).toMatch(/^M+…$/)
  })

  it('bricht Krankheiten, Bemerkungen und Grund auf zwei Zeilen um', () => {
    const long = Array.from({ length: 24 }, (_, i) => `Wort${i}`).join(' ')
    for (const [slot, r] of [
      ['diseases', { ...report, diseases: long.slice(0, 120) }],
      ['remarks', { ...report, remarks: long }],
      ['reason', { ...report, reason: long }],
    ] as const) {
      const lines = at(r, slot)
      expect(lines).toHaveLength(2)
      expect(lines[0].y).toBeGreaterThan(lines[1].y)
      expect(lines.map((l) => l.text).join(' ')).toBe(r[slot])
    }
    const lines = at({ ...report, remarks: long.repeat(5) }, 'remarks')
    expect(lines).toHaveLength(2)
    expect(lines[1].text.endsWith('…')).toBe(true)
  })

  it('ersetzt Zeichen, die Helvetica nicht kennt', () => {
    expect(toWinAnsi('Käserei «Bühl» é –\nč 🐔')).toBe('Käserei «Bühl» é – c ?')
  })

  const LABELS: PdfLabel[] = [
    { text: 'Name, Vorname', x: 76.1, y: 679 },
    { text: 'Legehennen', x: 194.3, y: 591.5 },
    { text: 'Schlachtbetrieb', x: 76.1, y: 561 },
    { text: 'Befund:', x: 450, y: 456.4 },
    { text: 'Grund falls diese Angaben', x: 70.95, y: 299.6 },
    { text: 'Fahrtdauer:', x: 368.65, y: 111.2 },
  ]
  const flat = async (size: [number, number], pages = 1): Promise<ArrayBuffer> => {
    const doc = await PDFDocument.create()
    for (let i = 0; i < pages; i++) doc.addPage(size)
    return new Uint8Array(await doc.save()).buffer
  }

  it('beschriftet nur ein flaches PDF mit passender Lage, sonst eigenes Blatt', async () => {
    const used = async (pdf: ArrayBuffer, labels: () => Promise<PdfLabel[]>) => (await buildHealthReportPdf(report, pdf, labels)).used
    const A4: [number, number] = [595.3, 841.89]
    expect(isBlvLayout(LABELS)).toBe(true)
    expect(await used(await flat(A4), async () => LABELS)).toBe('blv')
    expect((await buildHealthReportPdf({ ...report, remarks: 'Zeichen č 🐔' }, await flat(A4), async () => LABELS)).used).toBe('blv')
    // Beschriftungen an anderer Stelle: andere Fassung
    expect(await used(await flat(A4), async () => LABELS.map((l) => ({ ...l, y: l.y - 12 })))).toBe('eigen')
    expect(await used(await flat(A4), async () => [])).toBe('eigen')
    // Lage nicht lesbar (ohne Netz): Zuordnung und Format genügen
    expect(await used(await flat(A4), async () => Promise.reject(new Error('offline')))).toBe('blv')
    expect(await used(await flat(A4, 2), async () => LABELS)).toBe('eigen')
    expect(await used(await flat([420, 595]), async () => LABELS)).toBe('eigen')
  })
})

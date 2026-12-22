// Gesundheitsmeldung für Hausgeflügel als PDF (pages/HealthReport.tsx).
//
// Liegt das kantonale Formular (AVET Bern 820x37, ausfüllbar) in den Merkblättern (form_key GESUNDHEITSMELDUNG_FORM),
// füllt FMIS dessen Felder. Die Fassung des BLV ist ein flaches PDF ohne Felder: Dort schreibt FMIS die Angaben an die
// ausgemessenen Stellen (lib/healthReportBlv.ts). Sonst druckt es ein eigenes A4-Blatt mit denselben Angaben.
// Das Formular selbst liegt nur auf der Instanz, nie im Repo.

import type { HealthReport } from './flock'
import { flockCategoryLabel } from './flock'
import { blvPlacements, isBlvLayout, type PdfLabel } from './healthReportBlv'
import { readLabels } from './pdfText'

export const GESUNDHEITSMELDUNG_FORM = 'gesundheitsmeldung_gefluegel'

/** Feldnamen des Formulars 820x37 (Stand V200430), von oben nach unten. Die Textfelder heissen dort nur «TextN». */
export const AVET_FIELDS = {
  name: 'Text1',
  phone: 'Text2',
  address: 'Text3',
  place: 'Text4',
  tvd: 'Text5',
  internal: 'Text6',
  destination: 'Text7',
  slaughterDate: 'Text8',
  count: 'Text9',
  age: 'Text10',
  placedCount: 'Text11',
  placedDate: 'Text12',
  partialDates: 'Text13',
  mortality: 'Text14',
  salmonellaDate: 'Text15',
  salmonellaResult: 'Text16',
  diseases: 'Text17',
  injuriesText: 'Text18',
  reason: 'Text19',
  departure: 'Text20',
  arrival: 'Text21',
  duration: 'Text22',
  signedAt: 'Text23',
} as const

const CATEGORY_BOX: Record<string, string> = { legehennen: 'Legehennen', masthuehner: 'Masthühner', truten: 'Truten', andere_gefluegel: 'Andere' }
const CONFIRM_BOX = {
  diseaseFree: 'Der Herkunftsbetrieb ist keinen seuchenpolizeilichen Massnahmen unterworfen',
  healthy: 'Die unter Punkt 2 aufgeführte Herde ist gesund und in den letzten 10 Tagen nicht krank gewesen',
  withdrawal: 'Alle Absetzfristen nach einer allfälligen Behandlung mit Arzneimitteln sind abgelaufen',
  noResidues: 'Die unter Punkt 2 aufgeführte Herde hat keine MedikamenteFuttermittel mit Wirkstoffen erhalten die im Fleisch Rückstände',
} as const

/** Erkennung am Feldmuster (lib/docMeta.ts FORM_TYPES). */
export const isHealthReportForm = (f: Set<string>) =>
  f.has('Masthühner') && f.has('Legehennen') && f.has('Truten') && f.has('Nein_3') && f.has(CONFIRM_BOX.diseaseFree)

/** Werte je Formularfeld: Textfelder und Häkchen (pur, getestet). */
export function avetValues(r: HealthReport): { texts: Record<string, string>; checks: string[] } {
  const v: Record<keyof typeof AVET_FIELDS, string> = {
    name: r.holder.name,
    phone: r.holder.phone,
    address: r.holder.address,
    place: r.holder.place,
    tvd: r.holder.tvd,
    internal: r.holder.internal,
    destination: r.destination,
    slaughterDate: r.slaughterDate,
    count: r.count,
    age: r.age,
    placedCount: r.placedCount,
    placedDate: r.placedDate,
    partialDates: r.partial === true ? r.partialDates : '',
    mortality: r.mortality,
    salmonellaDate: r.salmonella ? r.salmonellaDate : '',
    salmonellaResult: r.salmonella ? r.salmonellaResult : '',
    diseases: r.diseases,
    injuriesText: r.injuries ? r.injuriesText : '',
    reason: r.reason,
    departure: r.departure,
    arrival: r.arrival,
    duration: r.duration,
    signedAt: r.signedAt,
  }
  const texts: Record<string, string> = {}
  for (const [k, field] of Object.entries(AVET_FIELDS)) {
    const t = v[k as keyof typeof AVET_FIELDS].trim()
    if (t) texts[field] = t
  }
  const checks: string[] = [CATEGORY_BOX[r.category] ?? 'Andere', r.salmonella ? 'Ja_2' : 'Nein_2']
  if (r.partial != null) checks.push(r.partial ? 'Ja' : 'Nein')
  if (r.injuries != null) checks.push(r.injuries ? 'Ja_3' : 'Nein_3')
  for (const k of Object.keys(CONFIRM_BOX) as (keyof typeof CONFIRM_BOX)[]) if (r[k]) checks.push(CONFIRM_BOX[k])
  return { texts, checks }
}

type Lib = typeof import('pdf-lib')

/** Bemerkungen zu Auffälligkeiten: im Formular ohne Feld — eine Zeile unter der Überschrift (oben links 68/530 pt). */
function drawRemarks(lib: Lib, page: import('pdf-lib').PDFPage, font: import('pdf-lib').PDFFont, text: string) {
  if (!text.trim()) return
  const width = 498
  let size = 8
  while (size > 6 && font.widthOfTextAtSize(text, size) > width) size -= 0.5
  let t = text
  while (t.length > 1 && font.widthOfTextAtSize(t, size) > width) t = t.slice(0, -2) + '…'
  page.drawText(t, { x: 68, y: page.getHeight() - 530, size, font, color: lib.rgb(0, 0, 0) })
}

async function fillAvet(lib: Lib, r: HealthReport, doc: import('pdf-lib').PDFDocument): Promise<Uint8Array> {
  const form = doc.getForm()
  const { texts, checks } = avetValues(r)
  const fields = new Map(form.getFields().map((f) => [f.getName(), f]))
  for (const [name, value] of Object.entries(texts)) {
    const f = fields.get(name)
    if (!f || !('setText' in f)) continue
    const tf = f as import('pdf-lib').PDFTextField
    tf.acroField.setDefaultAppearance(`/Helv ${value.length > 70 ? 7 : 9} Tf 0 g`)
    tf.setText(value)
  }
  for (const name of checks) {
    const f = fields.get(name)
    if (f && 'check' in f) (f as import('pdf-lib').PDFCheckBox).check()
  }
  const font = await doc.embedFont(lib.StandardFonts.Helvetica)
  drawRemarks(lib, doc.getPage(0), font, r.remarks)
  form.updateFieldAppearances(font)
  form.flatten()
  return doc.save()
}

/** Flaches PDF, das die Fassung des BLV sein kann: genau eine Seite A4 hoch, nicht gedreht. */
function isFlatA4(doc: import('pdf-lib').PDFDocument): boolean {
  if (doc.getPageCount() !== 1) return false
  const page = doc.getPage(0)
  const { width, height } = page.getSize()
  return Math.abs(width - 595.3) < 2 && Math.abs(height - 841.9) < 2 && page.getRotation().angle === 0
}

/** Angaben und Kreuze auf das flache Formular des BLV zeichnen. */
async function fillBlv(lib: Lib, r: HealthReport, doc: import('pdf-lib').PDFDocument): Promise<Uint8Array> {
  const font = await doc.embedFont(lib.StandardFonts.Helvetica)
  const page = doc.getPage(0)
  const color = lib.rgb(0, 0, 0)
  const { texts, crosses } = blvPlacements(r, (t, size) => font.widthOfTextAtSize(t, size))
  for (const t of texts) page.drawText(t.text, { x: t.x, y: t.y, size: t.size, font, color })
  const d = 2.7
  for (const { x, y } of crosses) {
    page.drawLine({ start: { x: x - d, y: y - d }, end: { x: x + d, y: y + d }, thickness: 1.2, color })
    page.drawLine({ start: { x: x - d, y: y + d }, end: { x: x + d, y: y - d }, thickness: 1.2, color })
  }
  return doc.save()
}

/** Eigenes Blatt mit denselben Angaben, wenn das Formular nicht in den Merkblättern liegt. */
async function ownSheet(lib: Lib, r: HealthReport): Promise<Uint8Array> {
  const doc = await lib.PDFDocument.create()
  doc.setTitle('Gesundheitsmeldung für Hausgeflügel zur Schlachtung')
  const page = doc.addPage([595.28, 841.89])
  const font = await doc.embedFont(lib.StandardFonts.Helvetica)
  const bold = await doc.embedFont(lib.StandardFonts.HelveticaBold)
  const black = lib.rgb(0, 0, 0)
  const grey = lib.rgb(0.35, 0.35, 0.35)
  const L = 56
  const R = 540
  let y = 790

  const text = (t: string, x: number, size = 9.5, f = font, color = black) => page.drawText(t, { x, y, size, font: f, color })
  const fit = (t: string, maxW: number, size = 9.5) => {
    let s = t
    while (s.length > 1 && font.widthOfTextAtSize(s, size) > maxW) s = s.slice(0, -2) + '…'
    return s
  }
  const box = (on: boolean, x: number, label: string) => {
    page.drawRectangle({ x, y: y - 1, width: 8, height: 8, borderColor: black, borderWidth: 0.8 })
    if (on) {
      page.drawLine({ start: { x: x + 1.5, y: y + 3 }, end: { x: x + 3.5, y: y + 0.5 }, thickness: 1.2, color: black })
      page.drawLine({ start: { x: x + 3.5, y: y + 0.5 }, end: { x: x + 7, y: y + 6.5 }, thickness: 1.2, color: black })
    }
    text(label, x + 12)
  }
  const heading = (t: string) => {
    y -= 22
    text(t, L, 11, bold)
    y -= 4
  }
  const row = (cells: [string, string][], gap = 17) => {
    y -= gap
    const w = (R - L) / cells.length
    cells.forEach(([label, value], i) => {
      const x = L + i * w
      text(label, x, 8, font, grey)
      const lw = Math.max(font.widthOfTextAtSize(label, 8) + 6, 0)
      text(fit(value, w - lw - 8), x + lw)
      page.drawLine({ start: { x: x + lw, y: y - 3 }, end: { x: x + w - 8, y: y - 3 }, thickness: 0.4, color: grey })
    })
  }

  text('Gesundheitsmeldung für Hausgeflügel zur Schlachtung', L, 15, bold)
  y -= 17
  text('in Schlachtbetrieben mit geringer Kapazität (24 h bis 72 h vor der Schlachtung)', L, 10.5, font, grey)

  heading('1. Herkunftsbetrieb')
  row([['Name, Vorname', r.holder.name], ['Telefon/Mobile', r.holder.phone]])
  row([['Adresse', r.holder.address], ['PLZ, Ort', r.holder.place]])
  row([['TVD/BUR-Nr.', r.holder.tvd], ['Interne Nr.', r.holder.internal]])

  heading('2. Tierart')
  y -= 15
  ;[['masthuehner', 'Masthühner'], ['legehennen', 'Legehennen'], ['truten', 'Truten'], ['andere_gefluegel', 'Andere']].forEach(([k, l], i) =>
    box(r.category === k, L + i * 120, l),
  )

  heading('3. Bestimmungsort')
  row([['Schlachtbetrieb', r.destination]])
  row([['Vorgesehenes Datum der Schlachtung', r.slaughterDate]])
  row([['Anzahl Tiere zur Schlachtung', r.count], ['Alter', r.age]])

  heading('4. Informationen zur Lebensmittelkette')
  row([['Anzahl Tiere eingestallt', r.placedCount], ['Datum', r.placedDate]])
  y -= 17
  text('Teilausstallung', L, 8, font, grey)
  box(r.partial === true, L + 140, 'Ja')
  box(r.partial === false, L + 200, 'Nein')
  text(`Datum  ${r.partial === true ? r.partialDates : ''}`, L + 270)
  row([['Sterblichkeit während der Mast/Legezeit in %', r.mortality]])
  y -= 17
  text('Salmonellenuntersuchung', L, 8, font, grey)
  box(r.salmonella, L + 140, 'Ja')
  box(!r.salmonella, L + 200, 'Nein')
  text(fit(r.salmonella ? `Datum  ${r.salmonellaDate}   Befund  ${r.salmonellaResult}` : '', R - L - 270), L + 270)
  row([['Krankheiten während der Mast/Legezeit', r.diseases]])
  if (r.injuries != null) {
    y -= 17
    text('Legehühner: Verletzungen', L, 8, font, grey)
    box(r.injuries, L + 140, 'Ja')
    box(!r.injuries, L + 200, 'Nein')
    text(fit(r.injuries ? r.injuriesText : '', R - L - 270), L + 270)
  }
  row([['Bemerkungen zu Auffälligkeiten', r.remarks]])

  heading('5. Bestätigung der Seuchenfreiheit')
  y -= 15
  box(r.diseaseFree, L, 'Der Herkunftsbetrieb ist keinen seuchenpolizeilichen Massnahmen unterworfen.')

  heading('6. Bestätigung über Medikamenteneinsatz/Futtermittel mit Wirkstoffen und Tiergesundheit')
  y -= 15
  box(r.healthy, L, 'Die unter Punkt 2 aufgeführte Herde ist gesund und in den letzten 10 Tagen nicht krank gewesen.')
  y -= 15
  box(r.withdrawal, L, 'Alle Absetzfristen nach einer allfälligen Behandlung mit Arzneimitteln sind abgelaufen.')
  y -= 15
  box(r.noResidues, L, 'Die Herde hat keine Medikamente/Futtermittel mit Wirkstoffen erhalten, die im Fleisch Rückstände')
  y -= 11
  text('in unzulässigen Konzentrationen verursachen können.', L + 12)
  row([['Grund, falls nicht bestätigt', r.reason]])

  heading('7. Transport')
  row([['Abfahrtszeit', r.departure], ['Ankunftszeit', r.arrival], ['Fahrtdauer', r.duration]])

  heading('8. Unterschrift verantwortliche/r Tierhalter/in und ev. verantwortliche/r Fahrer/in')
  row([['Ort, Datum, Zeit', r.signedAt], ['Unterschrift', '']], 26)

  y = 40
  text(`${flockCategoryLabel(r.category)} · erstellt mit FMIS nach dem Formular 820x37 des Amts für Veterinärwesen Bern`, L, 7, font, grey)
  return doc.save()
}

export interface HealthReportPdf {
  bytes: Uint8Array
  /** womit gedruckt: Formularfelder (AVET), flaches Formular (BLV) oder eigenes Blatt */
  used: 'avet' | 'blv' | 'eigen'
}

/** `template` ist das in den Merkblättern zugeordnete Formular (form_key GESUNDHEITSMELDUNG_FORM). Ohne Formularfelder
 * gilt es nur als BLV-Fassung, wenn Format und Lage der Beschriftungen stimmen; sonst entsteht das eigene Blatt. */
export async function buildHealthReportPdf(
  r: HealthReport,
  template: ArrayBuffer | null,
  labels: (pdf: ArrayBuffer) => Promise<PdfLabel[]> = readLabels,
): Promise<HealthReportPdf> {
  const lib: Lib = await import('pdf-lib')
  if (template) {
    const doc = await lib.PDFDocument.load(template)
    if (doc.getForm().getFields().length > 0) return { bytes: await fillAvet(lib, r, doc), used: 'avet' }
    if (isFlatA4(doc)) {
      // pdf.js kann ohne Netz fehlen (Worker nicht im Service-Worker-Cache): dann genügen Zuordnung und Format
      const found = await labels(template).catch(() => null)
      if (!found || isBlvLayout(found)) return { bytes: await fillBlv(lib, r, doc), used: 'blv' }
    }
  }
  return { bytes: await ownSheet(lib, r), used: 'eigen' }
}

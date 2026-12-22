// PDF mit pdf.js öffnen (Text lesen): lib/docMeta.ts beim Hochladen, lib/healthReportPdf.ts zum Prüfen der Vorlage.

import type { PdfLabel } from './healthReportBlv'

export async function openPdf(data: Uint8Array) {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  return pdfjs.getDocument({ data }).promise
}

/** Textstücke der ersten Seite mit Lage (pt, Ursprung unten links). */
export async function readLabels(pdf: ArrayBuffer): Promise<PdfLabel[]> {
  // Kopie: pdf.js gibt den Puffer an den Worker ab
  const doc = await openPdf(new Uint8Array(pdf.slice(0)))
  try {
    const content = await (await doc.getPage(1)).getTextContent()
    return content.items.flatMap((it) => ('str' in it && it.str.trim() ? [{ text: it.str, x: it.transform[4] as number, y: it.transform[5] as number }] : []))
  } finally {
    void doc.cleanup()
  }
}

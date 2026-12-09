/** Datei im Browser herunterladen (Blob, a.download). */
export function downloadFile(name: string, data: string | Uint8Array, type: string): void {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  // manche Browser lesen die Datei erst nach dem Klick: Adresse noch eine Weile gültig lassen
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export const CSV_TYPE = 'text/csv;charset=utf-8'
export const PDF_TYPE = 'application/pdf'

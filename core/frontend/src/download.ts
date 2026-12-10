// Dateien im Browser herunterladen (Exporte als CSV usw.) — gemeinsam für alle Module.

export const CSV_TYPE = 'text/csv;charset=utf-8'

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

const csvCell = (v: string | number | null | undefined) => {
  const s = v == null ? '' : String(v)
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** CSV für Excel (Schweiz): Trennzeichen «;», Zeilenende CRLF, UTF-8 mit BOM. */
export function csvText(rows: (string | number | null | undefined)[][]): string {
  return '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n'
}

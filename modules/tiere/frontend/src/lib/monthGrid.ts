/** Kalenderraster eines Monats (YYYY-MM) mit Wochen ab Montag: Tage als
 * ISO-Datum, null für leere Felder vor dem 1. und nach dem Monatsende.
 * Länge immer ein Vielfaches von 7. */
export function monthGrid(month: string): (string | null)[] {
  const y = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7 // Montag = 0
  const cells: (string | null)[] = Array.from({ length: lead }, () => null)
  for (let d = 1; d <= days; d++) cells.push(`${month}-${String(d).padStart(2, '0')}`)
  while (cells.length % 7) cells.push(null)
  return cells
}

export const WEEKDAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] as const

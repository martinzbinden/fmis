// Info-Tafel zu Minigrafiken (ChartTip.tsx): Inhalt und Lage, rein und testbar.

export interface ChartTipRow {
  label: string
  value: string
}

export interface ChartTipData {
  title: string
  /** die wichtigsten Zahlen, wenige Zeilen «Bezeichnung – Wert» */
  rows: ChartTipRow[]
  /** kurzer Satz unter den Zeilen (z.B. «≈ geschätzt») */
  note?: string
}

/** Derselbe Inhalt als Satz für Vorleseprogramme (aria-label). */
export function chartTipLabel(d: ChartTipData): string {
  const rows = d.rows.map((r) => `${r.label} ${r.value}`).join(', ')
  return [d.title, rows, d.note].filter((x) => x && x.trim() !== '').join('. ')
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** Lage der Tafel (fixiert): unter der Grafik, mittig; passt es unten nicht, darüber; immer ganz im Bild mit `margin`
 * Abstand zum Rand. Ist die Tafel höher als das Bild, beginnt sie oben. */
export function placeTip(anchor: Box, tip: { width: number; height: number }, view: { width: number; height: number }, gap = 6, margin = 8): { left: number; top: number } {
  const maxLeft = view.width - tip.width - margin
  const left = Math.max(margin, Math.min(anchor.left + anchor.width / 2 - tip.width / 2, maxLeft))
  const below = anchor.top + anchor.height + gap
  const above = anchor.top - gap - tip.height
  let top: number
  if (below + tip.height <= view.height - margin) top = below
  else if (above >= margin) top = above
  else top = view.height - margin - tip.height
  return { left, top: Math.max(margin, top) }
}

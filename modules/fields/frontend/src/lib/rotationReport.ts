// Fruchtfolgerapport (Export CSV und Druckansicht der Seite Fruchtfolge):
// je Betrieb eine Zeile je Parzelle, Spalten = Jahre (gewähltes Jahr und die
// fünf Vorjahre, dazu Folgejahre mit Planung), Zelle = Hauptkultur und
// allenfalls Zwischenfutter, dahinter die Hinweise (Anbaupausen nach KIP,
// schlechte Vorfruchtwerte nach AGRIDEA) der gezeigten Jahre.
//
// Erwartet die Deklarationen OHNE überholte Planungen (lib/rotationYears.ts).

import { csvText } from '@fmis/core/download'
import { isPrecropWarning, type PrecropNote } from './precropValues'
import type { PauseHint } from './rotationRules'

export interface ReportDecl {
  lineage_id: string
  farm_id: string
  jahr: number
  sequence_in_year: number
  kultur_code: string
  kultur_name_de: string | null
  source: 'import' | 'plan'
  area_a: number | null
}

export interface ReportLineage {
  lineage_id: string
  farm_id: string
  flurname: string | null
  kultur_code: string
  kultur_name_de: string | null
}

export interface ReportRow {
  lineage_id: string
  flurname: string
  area_a: number | null
  /** je Jahr aus `years` */
  cells: string[]
  hints: string[]
}

export interface ReportFarm {
  farm_id: string
  name: string
  rows: ReportRow[]
}

export interface RotationReport {
  year: number
  years: number[]
  farms: ReportFarm[]
}

/** Gezeigte Jahre: gewähltes Jahr und bis zu 5 Vorjahre (soweit Daten), dazu Folgejahre bis zur letzten Planung. */
export function reportYears(year: number, decls: { jahr: number; source: 'import' | 'plan' }[], back = 5): number[] {
  const min = Math.min(year, ...decls.map((d) => d.jahr))
  const lastPlan = Math.max(year, ...decls.filter((d) => d.source === 'plan' && d.jahr > year).map((d) => d.jahr))
  const out: number[] = []
  for (let y = Math.max(year - back, min); y <= lastPlan; y++) out.push(y)
  return out
}

const cropText = (d: ReportDecl) => `${d.kultur_name_de ?? d.kultur_code}${d.source === 'plan' ? ' (Plan)' : ''}`

/** Zelleninhalt: «Winterweizen», «Hafer (Plan) / ZF: Sommerwicke» */
export function reportCell(decls: ReportDecl[]): string {
  const sorted = [...decls].sort((a, b) => a.sequence_in_year - b.sequence_in_year)
  const main = sorted.find((d) => d.sequence_in_year === 1)
  const zf = sorted.filter((d) => d.sequence_in_year > 1)
  const parts: string[] = []
  if (main) parts.push(cropText(main))
  if (zf.length) parts.push(`ZF: ${zf.map(cropText).join(', ')}`)
  return parts.join(' / ')
}

export function rotationReport({
  year,
  lineages,
  declarations,
  farmNames,
  pauseHints,
  precrop,
}: {
  year: number
  /** gezeigte Parzellen (Filter der Seite) */
  lineages: ReportLineage[]
  declarations: ReportDecl[]
  farmNames: Map<string, string>
  pauseHints: PauseHint[]
  precrop: PrecropNote[]
}): RotationReport {
  const shown = new Set(lineages.map((l) => l.lineage_id))
  const own = declarations.filter((d) => shown.has(d.lineage_id))
  const years = reportYears(year, own)
  const inYears = new Set(years)
  const byLineage = new Map<string, ReportDecl[]>()
  for (const d of own) byLineage.set(d.lineage_id, [...(byLineage.get(d.lineage_id) ?? []), d])

  const farms = new Map<string, ReportFarm>()
  for (const l of lineages) {
    const decls = byLineage.get(l.lineage_id) ?? []
    const cells = years.map((y) => reportCell(decls.filter((d) => d.jahr === y)))
    if (cells.every((c) => !c)) continue
    const latest = [...decls].sort((a, b) => b.jahr - a.jahr || a.sequence_in_year - b.sequence_in_year)[0]
    const notes: { jahr: number; text: string }[] = [
      ...pauseHints.filter((h) => h.lineage_id === l.lineage_id && inYears.has(h.jahr)).map((h) => ({ jahr: h.jahr, text: `⚠ ${h.text}` })),
      ...precrop.filter((n) => n.lineage_id === l.lineage_id && inYears.has(n.jahr) && isPrecropWarning(n.result)).map((n) => ({ jahr: n.jahr, text: n.text })),
    ]
    const hints = notes.sort((a, b) => a.jahr - b.jahr).map((n) => `${n.jahr}: ${n.text}`)
    const farm = farms.get(l.farm_id) ?? { farm_id: l.farm_id, name: farmNames.get(l.farm_id) ?? 'Betrieb unbekannt', rows: [] }
    farm.rows.push({
      lineage_id: l.lineage_id,
      flurname: l.flurname ?? l.kultur_name_de ?? l.kultur_code,
      area_a: latest?.area_a ?? null,
      cells,
      hints: [...new Set(hints)],
    })
    farms.set(l.farm_id, farm)
  }
  const list = [...farms.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'))
  for (const f of list) f.rows.sort((a, b) => a.flurname.localeCompare(b.flurname, 'de', { numeric: true }))
  return { year, years, farms: list }
}

const area = (a: number | null) => (a == null ? '' : String(Math.round(a * 100) / 100))

/** CSV für Excel (Trennzeichen «;», UTF-8 mit BOM). */
export function reportCsv(report: RotationReport): string {
  return csvText([
    ['Betrieb', 'Flurname', 'Fläche (a)', ...report.years.map(String), 'Hinweise'],
    ...report.farms.flatMap((f) => f.rows.map((r) => [f.name, r.flurname, area(r.area_a), ...r.cells, r.hints.join(' · ')])),
  ])
}

import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useDb } from '@fmis/core/DbContext'
import { errorText, notifyError } from '@fmis/core/toast'
import { undoAction } from '@fmis/core/undo'
import HoldButton from '../components/HoldButton'
import { buildPlan, isValuable, valueScores, type Mark, type PlanEntry, type PlanState } from '../lib/cullingPlan'
import { clearCullingMarks, loadCullingMarks, setCullingMark } from '../lib/cullingMarks'
import { useQuery } from '../hooks/useQuery'
import { useJumpTarget, useJumpTo } from '../hooks/useJumpTo'
import { cullingInput, litterSummary, loadHerdContext, latestValues, type LitterSummary, type SccLevel } from '../lib/herdContext'
import TrendBadge from '../components/TrendBadge'
import LactationSpark from '../components/LactationSpark'
import ChartTip from '@fmis/core/ChartTip'
import { sparkTip } from '../lib/cardInfo'
import type { LactationTrend } from '../lib/lactationTrend'
import { cullingReasons, fmtCells, reasonScore, type CullingReason, type CullingThresholds } from '../lib/culling'
import { CULLING_SPEC } from '../lib/cullingSettings'
import { daysBetween, fmtDate, todayIso } from '../lib/format'
import { RESULT_LABEL, type PregnancyStatus } from '../lib/pregnancy'
import { speciesOf, speciesTerms } from '../lib/species'
import { ReasonChips } from './AnimalDetail'
import { animalText } from '@fmis/core/earTag'
import AnimalTag from '@fmis/core/AnimalTag'
import { tierInfoPath } from '../lib/animalLinks'
import { loadMilkFeedData, withSuckling, milkFeed, milkFeedInputFor, milkFeedPoints, type MilkFeed, type MilkFeedSettings } from '../lib/milkFeed'
import { useMilkFeed } from '../hooks/useMilkFeed'
import { LAMB_MILK_SPEC } from '../lib/lambMilk'
import { STALL_RULES_SPEC } from '../lib/stallRules'
import { useHerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { useCalcSet } from '../hooks/useCalcSet'
import CalcPanel, { CalcNumberRow } from '../components/CalcPanel'
import { MilkFeedChip, MilkFeedSettingsPanel } from '../components/MilkFeedChip'
import TapInfo from '../components/TapInfo'
import NumberInput from '@fmis/core/NumberInput'
import { loadCattleData, useCattlePrices } from '../lib/carcassData'
import { CATTLE_VALUE_SPEC, cattleBoundary, type CattleBoundary } from '../lib/carcassValue'
import PageTitle from '@fmis/core/PageTitle'

const THRESHOLD_FIELDS: { key: keyof CullingThresholds; label: string; step?: number }[] = [
  { key: 'intervalDays', label: 'Zwischengeburtszeit über (Tage)' },
  { key: 'services', label: 'Belegungen bis Trächtigkeit ab' },
  { key: 'daysWithoutService', label: 'Tage ohne Belegung über (0 = aus)' },
  { key: 'sccGeo12m', label: "Zellzahl Ø 12 Mt. über ('000)" },
  { key: 'sccHighTest', label: "Hohe Einzelprobe über ('000)" },
  { key: 'sccHighCount', label: 'Anzahl hohe Proben je Laktation' },
  { key: 'sccIgnoreDays', label: 'Proben in den ersten … Laktationstagen nicht zählen (0 = alle)' },
  { key: 'sccLateDay', label: 'Höhere Grenze ab Laktationstag (0 = aus)' },
  { key: 'sccLateFactor', label: 'Faktor auf die Grenze ab diesem Tag', step: 0.1 },
  { key: 'performanceRel', label: 'Leistung ggü. Gleichaltrigen unter', step: 0.01 },
  { key: 'totalBreedingValue', label: 'Gesamtzuchtwert unter' },
  { key: 'udderBreedingValue', label: 'ZW Zellzahl/Mastitis unter (0 = aus)' },
  { key: 'lactationNumber', label: 'Hinweis ab Laktation' },
  { key: 'offspringLossShare', label: 'Anteil tote Nachkommen ab (0 = aus)', step: 0.05 },
  { key: 'healthEvents12m', label: 'Krankheits-/Behandlungstage in 12 Mt. ab (0 = aus)' },
  { key: 'trendFalling', label: 'Leistung fällt seit … Laktationen in Folge (0 = aus)' },
  { key: 'runningBelowOwn', label: 'Laufende Laktation Punkte unter eigenem Mittel ab (0 = aus)' },
  { key: 'emptyAgeMonths', label: 'Leer, noch nie geboren, älter als … Monate (0 = aus)' },
  { key: 'emptyOldLactation', label: 'Leer und Leistung abnehmend ab Laktation (0 = aus)' },
  { key: 'emptyFirstPerfRel', label: 'Leer in 1. Laktation, Leistung unter (0 = aus)', step: 0.05 },
]

interface Row {
  id: string
  label: string
  laufNr: string | null
  earTag: string
  name: string | null
  lactation: number | null
  reasons: CullingReason[]
  score: number
  sccGeo12m: number | null
  performanceRel: number | null
  totalBv: number | null
  trend: LactationTrend | undefined
  pregnancy: PregnancyStatus | null
  litter: LitterSummary
  /** Wert des Tiers (Mittel 100) für den Schutz wertvoller Tiere */
  value: number | null
  sex: 'w' | 'm' | null
  birthDate: string | null
  /** letzte Geburt/Ablammung (Datum) */
  lastBirth: string | null
  /** Milch gegen Futter bis zur nächsten Geburt (lib/milkFeed.ts) */
  milkFeed: MilkFeed
  /** Werte der Rechnung für dieses Tier (Gruppe heute, sonst Grundwert der Tierart) */
  milkFeedSettings: MilkFeedSettings
  /** Punkte daraus für den Vorschlag */
  milkFeedPoints: number
  /** Zellzahl je Laktation (rote Linie in der Minigrafik) */
  sccLevels: SccLevel[]
  limit: CattleBoundary | null
}

/** «2·1·3 (Ø 2.0)» – die letzten vier Würfe, Mittel über alle. */
function fmtLitters(l: LitterSummary): string | null {
  if (l.sizes.length === 0) return null
  const last = l.sizes.slice(-4).join('·')
  return `Würfe ${l.sizes.length > 4 ? '…' : ''}${last}${l.sizes.length > 1 ? ` (Ø ${l.mean!.toFixed(1)})` : ''}`
}

/** «6 J. 3 Mt.» aus Geburtsdatum und heute. */
function ageText(birthIso: string, todayIso: string): string {
  const months = (Number(todayIso.slice(0, 4)) - Number(birthIso.slice(0, 4))) * 12 + Number(todayIso.slice(5, 7)) - Number(birthIso.slice(5, 7)) - (todayIso.slice(8, 10) < birthIso.slice(8, 10) ? 1 : 0)
  const y = Math.floor(months / 12)
  const m = months % 12
  return y > 0 ? `${y} J.${m > 0 ? ` ${m} Mt.` : ''}` : `${m} Mt.`
}

const round2 = (v: number | null) => (v == null ? null : Math.round(v * 100) / 100)

function csvEscape(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export default function Culling({ moduleKey }: { moduleKey: string }) {
  const species = speciesOf(moduleKey)
  const terms = speciesTerms(moduleKey)
  // Rechenwerte je Tier: Werte seiner heutigen Gruppe, ohne Gruppe der Grundwert der Tierart (hooks/useCalcSet.ts)
  const calc = useHerdCalc({ members: true })
  const thresholdSet = useCalcSet(CULLING_SPEC, moduleKey, species, calc)
  const jumpTo = useJumpTarget()
  // Sprung aus der Tier-Info: auch ein Tier ohne Hinweis muss sichtbar sein
  const [showAll, setShowAll] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showMilkFeed, setShowMilkFeed] = useState(false)
  const milkFeedSrc = useMilkFeed(moduleKey, species, calc)
  const lambMilkSet = useCalcSet(LAMB_MILK_SPEC, moduleKey, species, calc)
  const stallSet = useCalcSet(STALL_RULES_SPEC, moduleKey, species, calc)
  const cattleSet = useCalcSet(CATTLE_VALUE_SPEC, moduleKey, species, calc)
  const milkRaw = useQuery((pg) => loadMilkFeedData(pg, todayIso()), [moduleKey]).data
  // saugende Lämmer je Mutter mit den Werten «Milch der Lämmer» der Gruppe der Mutter
  const milkData = useMemo(() => (milkRaw ? withSuckling(milkRaw, lambMilkSet.forAnimal) : undefined), [milkRaw, lambMilkSet])
  const [params, setParams] = useSearchParams()
  // Vorschlag für die nächste Schlachtung ist die Startansicht; der Sprung aus der Tier-Info zeigt die ganze Liste
  const view: 'vorschlag' | 'alle' = params.get('ansicht') === 'alle' || jumpTo ? 'alle' : 'vorschlag'
  const marks = useQuery(loadCullingMarks).data
  const [planN, setPlanN] = useStoredNumber(`${moduleKey}_culling_n`, 5)
  const [valueThreshold, setValueThreshold] = useStoredNumber(`${moduleKey}_culling_value`, 110)
  const { data, loading } = useQuery((pg) => loadHerdContext(pg, species, todayIso()), [species])
  // Rindvieh: Preisgrenze bald (Rind → Kuh-Preis bei Abkalbung oder 900 Tagen, Muni, Ochse)
  const cattlePrices = useCattlePrices()
  const cattle = useQuery((pg) => (species === 'cattle' ? loadCattleData(pg, cattlePrices.prices) : Promise.resolve(null)), [species, cattlePrices.prices]).data

  const rows = useMemo<Row[]>(() => {
    if (!data) return []
    const limitOf = (id: string, expectedBirth: string | null): CattleBoundary | null => {
      const input = cattle?.inputs.get(id)
      return input ? cattleBoundary({ ...input, expectedCalving: input.calved ? null : expectedBirth }, todayIso(), cattlePrices.prices, cattleSet.forAnimal(id), cattle?.calibration) : null
    }
    // Rinder ohne Laktation nur, wenn sie zum Schlachten vorgemerkt sind (Tier-Info, components/SlaughterBox.tsx)
    const contexts = [...data.values()].filter((c) => c.animal.status === 'aktiv' && c.animal.sex !== 'm' && ((c.lactationNumber ?? 0) > 0 || c.pregnancy != null || marks?.get(c.animal.id) === 'schlachten'))
    const totalBvOf = (c: (typeof contexts)[number]) => {
      const bv = latestValues(c.breedingValues)
      return species === 'sheep' ? (bv.gzw ?? null) : (bv.iset ?? null)
    }
    // Wert je Tier: Leistungs-/Zellzahlindex, Gesamtzuchtwert, (Schafe) Wurfgrösse — alle herdenweit auf Mittel 100
    const values = valueScores(
      contexts.map((c) => {
        const lit = litterSummary(c.births)
        return {
          id: c.animal.id,
          idxPerformance: c.performance?.idx_performance ?? null,
          idxScc: c.performance?.idx_scc ?? null,
          totalBv: totalBvOf(c),
          litterMean: species === 'sheep' && lit.sizes.length >= 2 ? lit.mean : null,
        }
      }),
    )
    return contexts
      .map((c) => {
        const reasons = cullingReasons(cullingInput(c, species), thresholdSet.forAnimal(c.animal.id))
        const mfs = milkFeedSrc.forAnimal(c.animal.id)
        return {
          id: c.animal.id,
          label: animalText(c.animal),
          laufNr: c.animal.lauf_nr,
          earTag: c.animal.ear_tag,
          name: c.animal.name,
          lactation: c.lactationNumber,
          reasons,
          score: reasonScore(reasons),
          sccGeo12m: c.performance?.scc_geo_12m ?? null,
          performanceRel: c.performance?.performance_rel_stage ?? c.performance?.performance_rel ?? null,
          totalBv: totalBvOf(c),
          trend: c.trend,
          pregnancy: c.pregnancy,
          litter: litterSummary(c.births),
          value: values.get(c.animal.id) ?? null,
          sex: c.animal.sex,
          birthDate: c.animal.birth_date ? String(c.animal.birth_date).slice(0, 10) : null,
          lastBirth: c.births.map((b) => b.birth_date).sort().at(-1) ?? null,
          sccLevels: c.sccByLactation,
          limit: limitOf(c.animal.id, c.fertility.expected_birth),
          milkFeedSettings: mfs,
          milkFeed: milkFeed(
            milkData
              ? milkFeedInputFor(milkData, { id: c.animal.id, lastBirth: c.fertility.last_birth, expectedBirth: c.fertility.expected_birth, pregnancy: c.pregnancy }, species, todayIso(), stallSet.forAnimal(c.animal.id).absetzenDay)
              : { species, today: todayIso(), sample: null, lastBirth: c.fertility.last_birth, dry: false, expectedBirth: c.fertility.expected_birth, pregnancy: c.pregnancy },
            mfs,
          ),
        }
      })
      .map((r) => ({ ...r, milkFeedPoints: milkFeedPoints(r.milkFeed.balance, r.milkFeedSettings.frPerPoint) }))
      .sort((a, b) => b.score - a.score || b.reasons.length - a.reasons.length || a.label.localeCompare(b.label))
  }, [data, thresholdSet, species, milkData, milkFeedSrc, stallSet, cattle, cattlePrices.prices, cattleSet, marks])

  const flagged = rows.filter((r) => r.reasons.some((x) => x.weight > 0) || marks?.get(r.id) === 'schlachten')
  const visible = showAll || (jumpTo && !flagged.some((r) => r.id === jumpTo)) ? rows : flagged
  useJumpTo(!!data, jumpTo ? `tier-${jumpTo}` : null)

  function exportCsv() {
    const header = ['Nr', 'Name/Ohrmarke', 'Ohrmarke', 'Laktation', 'Punkte', 'Zellzahl 12Mt', 'Leistung rel', 'Gesamtzuchtwert', 'Tendenz je Lakt.', 'Trächtigkeit', 'Geburt erwartet', 'Milch bis Geburt kg', 'Milch Fr.', 'Futter Fr.', 'Milch − Futter Fr.', ...(species === 'sheep' ? ['Würfe', 'Wurfgrösse Ø', 'lebend geboren Ø'] : []), 'Gründe']
    const lines = visible.map((r) =>
      [
        r.laufNr,
        r.label,
        r.earTag,
        r.lactation,
        r.score,
        r.sccGeo12m,
        r.performanceRel,
        r.totalBv,
        r.trend?.slope != null ? Math.round(r.trend.slope * 100) : null,
        r.pregnancy ? `${RESULT_LABEL[r.pregnancy.result]} ${r.pregnancy.date}` : null,
        r.milkFeed.birth,
        r.milkFeed.balance == null ? null : Math.round(r.milkFeed.milkKg),
        r.milkFeed.balance == null ? null : Math.round(r.milkFeed.milkValue),
        Math.round(r.milkFeed.feedCost),
        r.milkFeed.balance == null ? null : Math.round(r.milkFeed.balance),
        ...(species === 'sheep'
          ? [r.litter.sizes.join('-') || null, round2(r.litter.mean), round2(r.litter.aliveMean)]
          : []),
        r.reasons.map((x) => x.text).join(' | '),
      ]
        .map(csvEscape)
        .join(';'),
    )
    const blob = new Blob(['﻿' + [header.join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `ausmerzliste-${moduleKey}-${todayIso()}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle icon="ausmerzen">Ausmerzliste</PageTitle>
        <div className="flex flex-wrap gap-2 print:hidden">
          <Link to="../gruppen" relative="path" className="link-btn rounded border border-brand-700 px-2 py-1 text-xs font-medium text-brand-700">
            📊 Gruppen vergleichen
          </Link>
          {species === 'sheep' && (
            <Link to="laemmer" className="link-btn rounded border border-brand-700 px-2 py-1 text-xs font-medium text-brand-700">
              🐑 Lämmer zum Schlachttermin
            </Link>
          )}
          <button type="button" onClick={() => setShowSettings((v) => !v)} className="link-btn rounded border border-gray-300 px-2 py-1 text-xs text-gray-600">
            ⚙️ Schwellen
          </button>
          <button type="button" onClick={() => setShowMilkFeed((v) => !v)} aria-expanded={showMilkFeed} className="link-btn rounded border border-gray-300 px-2 py-1 text-xs text-gray-600">
            🥛−🌾 Milch/Futter
          </button>
          <button type="button" onClick={exportCsv} className="link-btn hidden rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 sm:inline-flex">
            CSV
          </button>
          <button type="button" onClick={() => window.print()} className="link-btn hidden rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 sm:inline-flex">
            Drucken
          </button>
        </div>
      </div>
      <details className="text-xs text-gray-600">
        <summary className="link-btn cursor-pointer font-medium text-gray-700">ⓘ Wie wird gerechnet?</summary>
        <p className="mt-1">
          {terms.plural} mit Hinweisen auf Fruchtbarkeit, Eutergesundheit, Leistung oder Zuchtwert — nach Gewicht der
          Gründe sortiert. Leistung im Vergleich mit Gleichaltrigen (gleiche Laktationszahl; bei laufender Laktation
          stadienunabhängig: abgeschlossene Laktationen geteilt durch die Lebenstage bis zur letzten {terms.calving}),
          Zellzahl als geometrisches Mittel; hohe Einzelproben zählen stadienabhängig (die ersten Tage nach der Geburt
          nicht, ab dem eingestellten Tag gilt eine höhere Grenze, ⚙️ Schwellen). Tendenz: Niveau je Laktation im Vergleich mit den Herdengenossinnen am gleichen Wägungstag (wie unter
          Leistung → Laktationsleistung), ↘ = fällt über die letzten Laktationen. Die Liste entscheidet nichts; sie zeigt,
          wo sich ein genauer Blick lohnt.
        </p>
        <p className="mt-1">
          🥛−🌾 Milch gegen Futter bis zur nächsten {terms.calving}: letzte Wägung dieser Laktation (Milchwägung mal
          Melkungen pro Tag, oder Milchprüfung) mit monatlichem Rückgang fortgeschrieben bis zum Trockenstellen, mal
          Milchpreis; davon ab Grundfutter je Tag bis zur Geburt und Kraftfutter je kg Milch. Die Geburt kommt aus der
          gemeldeten Belegung, sonst aus der Trächtigkeitsuntersuchung (Wochen), sonst aus der Annahme «Belegung in …
          Tagen». Grün = die Milch deckt das Futter, rot = nicht. Im Vorschlag Schlachtung gibt ein Verlust Punkte
          (1 Punkt je eingestellten Betrag, höchstens +3), ein deutlicher Gewinn zieht ab (höchstens −2). Werte unter
          🥛−🌾 Milch/Futter.
        </p>
      </details>

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-gray-200 p-1 print:hidden" role="tablist">
        {(['vorschlag', 'alle'] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => setParams(v === 'alle' ? { ansicht: 'alle' } : {}, { replace: true })}
            className={`min-h-11 rounded-lg font-semibold ${view === v ? 'bg-white text-brand-800 shadow-sm' : 'text-gray-700'}`}
          >
            {v === 'vorschlag' ? 'Vorschlag Schlachtung' : 'Alle mit Hinweis'}
          </button>
        ))}
      </div>

      {showSettings && (
        <CalcPanel spec={CULLING_SPEC} species={species} calc={calc} label="Schwellen" className="rounded-lg bg-white p-4 shadow-sm print:hidden" title="Schwellen für die Gründe der Ausmerzliste">
          {({ value, set, editing, marked }) => (
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {THRESHOLD_FIELDS.map((f) => (
                <CalcNumberRow key={f.key} label={f.label} value={value[f.key]} editing={editing} marked={marked(f.key)} step={f.step ?? 1} negative onChange={(v) => set({ ...value, [f.key]: v })} />
              ))}
            </div>
          )}
        </CalcPanel>
      )}

      {showMilkFeed && <MilkFeedSettingsPanel species={species} calc={milkFeedSrc.calc} className="print:hidden" />}

      {loading && !data && <p className="text-center text-gray-500">Lädt…</p>}

      {view === 'vorschlag' && data && marks && (
        <CullingPlanView rows={rows} marks={marks} n={planN} onN={setPlanN} valueThreshold={valueThreshold} onValueThreshold={setValueThreshold} species={species} moduleKey={moduleKey} />
      )}

      {view === 'alle' && data && (
        <label className="flex items-center gap-2 text-xs text-gray-600 print:hidden">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          Auch {terms.plural} ohne Hinweis zeigen ({flagged.length} von {rows.length} mit Hinweis)
        </label>
      )}

      {view === 'alle' && (
      <ul className="space-y-2">
        {visible.map((r) => (
          <li key={r.id} id={`tier-${r.id}`} className={`scroll-mt-20 rounded-lg bg-white p-3 shadow-sm ${r.id === jumpTo ? 'ring-2 ring-brand-700' : ''}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="-my-2 flex min-h-10 min-w-0 items-center font-semibold text-gray-800">
                <AnimalTag animal={{ lauf_nr: r.laufNr, ear_tag: r.earTag, name: r.name }} to={tierInfoPath(moduleKey, r.id)} />
              </div>
              {r.score > 0 && (
                <span className="shrink-0 rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">{r.score}</span>
              )}
            </div>
            <div className="mt-1 text-xs text-gray-500">
              {r.lactation ? `${r.lactation}. Laktation` : 'noch nicht gemolken'}
              {r.pregnancy ? ` · ${RESULT_LABEL[r.pregnancy.result]}${r.pregnancy.weeks != null && r.pregnancy.result === 'ja' ? ` (${Math.round(r.pregnancy.weeks)} Wo.)` : ''} am ${fmtDate(r.pregnancy.date)}` : ''}
              {species === 'sheep' && fmtLitters(r.litter) ? ` · ${fmtLitters(r.litter)}` : ''}
              {r.sccGeo12m != null ? ` · Zellzahl Ø ${fmtCells(r.sccGeo12m)}` : ''}
              {r.performanceRel != null ? ` · Leistung ${Math.round(r.performanceRel * 100)} %` : ''}
              {r.totalBv != null ? ` · ${species === 'sheep' ? 'GZW' : 'ISET'} ${r.totalBv}` : ''}{' '}
              <TrendBadge trend={r.trend} />
            </div>
            <div className="mt-1 text-xs">
              <MilkFeedChip m={r.milkFeed} s={r.milkFeedSettings} />
            </div>
            {r.reasons.length > 0 && (
              <div className="mt-2">
                <ReasonChips reasons={r.reasons} />
              </div>
            )}
            {r.limit && <LimitNote limit={r.limit} />}
          </li>
        ))}
      </ul>
      )}
      {view === 'alle' && data && visible.length === 0 && <p className="text-center text-sm text-gray-500">Keine {terms.plural} mit Hinweis.</p>}
    </div>
  )
}

/** Zahl, die auf diesem Gerät gemerkt wird (localStorage). */
function useStoredNumber(key: string, fallback: number): [number, (n: number) => void] {
  const [value, setValue] = useState(() => {
    try {
      const v = Number(localStorage.getItem(key))
      return localStorage.getItem(key) != null && Number.isFinite(v) ? v : fallback
    } catch {
      return fallback
    }
  })
  return [
    value,
    (n) => {
      setValue(n)
      try {
        localStorage.setItem(key, String(n))
      } catch {
        // nur bis zum Neuladen
      }
    },
  ]
}

const STATE_TEXT: Record<PlanState, { label: string; chip: string }> = {
  vorschlag: { label: 'Vorschlag', chip: 'bg-rose-600 text-white' },
  fix: { label: 'Fest zum Schlachten', chip: 'bg-red-800 text-white' },
  leben: { label: 'Bleibt', chip: 'bg-green-700 text-white' },
  chance: { label: 'Wertvoll: noch eine Chance', chip: 'bg-sky-700 text-white' },
}

function pregnancyChip(p: PregnancyStatus | null): { text: string; cls: string } {
  if (!p) return { text: 'Trächtigkeit: keine Untersuchung', cls: 'bg-gray-100 text-gray-700' }
  const days = Math.round((Date.parse(todayIso()) - Date.parse(p.date)) / 86_400_000)
  const when = `${fmtDate(p.date)}${days >= 0 ? `, vor ${days} T.` : ''}`
  if (p.result === 'nein') return { text: `leer (${when})`, cls: 'bg-red-100 font-semibold text-red-900' }
  if (p.result === 'ja') return { text: `trächtig (${when})`, cls: 'bg-green-100 text-green-900' }
  return { text: `unsicher (${when})`, cls: 'bg-amber-100 text-amber-900' }
}

/** Vorschlag für die nächste Schlachtung: N Tiere nach Dringlichkeit (Gründe, aktuelles Trächtigkeitsergebnis,
 * Wert). Daumen hoch = bleibt (ausgegraut, das nächste rückt nach), Daumen runter = fest auf der Liste. */
function CullingPlanView({
  rows,
  marks,
  n,
  onN,
  valueThreshold,
  onValueThreshold,
  species,
  moduleKey,
}: {
  moduleKey: string
  rows: Row[]
  marks: Map<string, Mark>
  n: number
  onN: (n: number) => void
  valueThreshold: number
  onValueThreshold: (n: number) => void
  species: 'cattle' | 'sheep'
}) {
  const db = useDb()
  const today = todayIso()
  const plan = useMemo(() => buildPlan(rows, marks, { n, today, valueThreshold }), [rows, marks, n, today, valueThreshold])
  const protectedCount = plan.shown.filter((e) => e.state === 'chance').length
  const kept = plan.shown.filter((e) => e.state === 'leben').length
  const fixed = plan.shown.filter((e) => e.state === 'fix').length

  const mark = (e: PlanEntry<Row>, next: Mark) => {
    // nochmals derselbe Daumen nimmt die Markierung wieder weg
    const current = marks.get(e.row.id) ?? null
    const target = current === next ? null : next
    void undoAction(`${e.row.label}: ${target === 'leben' ? 'bleibt' : target === 'schlachten' ? 'zum Schlachten' : 'Markierung weg'}`, () => setCullingMark(db, e.row.id, target, today)).catch((err) => notifyError(errorText(err)))
  }

  return (
    <div className="space-y-3">
      <section className="space-y-3 rounded-xl bg-white p-4 shadow-sm print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="font-semibold text-gray-800">Wie viele {species === 'sheep' ? 'Schafe' : 'Kühe'} sollen als Nächstes geschlachtet werden?</span>
          <span className="flex items-center gap-1">
            <button type="button" onClick={() => onN(Math.max(0, n - 1))} aria-label="Eines weniger" className="grid h-12 w-12 place-items-center rounded-lg border-2 border-gray-400 text-xl font-bold active:bg-gray-100">
              −
            </button>
            <NumberInput value={n} step={1} onChange={(e) => onN(Math.max(0, Math.round(Number(e.target.value))))} aria-label="Anzahl zum Schlachten" className="h-12 w-16 rounded-lg border-2 border-gray-400 text-center text-xl font-bold" />
            <button type="button" onClick={() => onN(n + 1)} aria-label="Eines mehr" className="grid h-12 w-12 place-items-center rounded-lg border-2 border-gray-400 text-xl font-bold active:bg-gray-100">
              +
            </button>
          </span>
        </div>
        <label className="flex items-center justify-between gap-2 text-sm text-gray-700">
          <span>Wertvolle Tiere schonen ab Wert (Herdenmittel 100, 0 = nicht schonen)</span>
          <NumberInput value={valueThreshold} step={1} onChange={(e) => onValueThreshold(Math.max(0, Number(e.target.value)))} className="h-11 w-20 rounded-lg border-2 border-gray-300 px-2 text-right" />
        </label>
        <p className="text-sm text-gray-700">
          <b>{plan.active}</b> zum Schlachten
          {fixed > 0 ? ` (${fixed} fest)` : ''}
          {kept > 0 ? ` · ${kept} bleiben (👍)` : ''}
          {protectedCount > 0 ? ` · ${protectedCount} wertvoll geschont` : ''}
          {plan.waiting > 0 ? ` · ${plan.waiting} weitere würden nachrücken` : ''}
        </p>
        {marks.size > 0 && (
          <HoldButton
            label="Gedrückt halten: neue Runde (alle Markierungen weg)"
            onDone={() => void undoAction('Neue Runde: Markierungen gelöscht', () => clearCullingMarks(db)).catch((err) => notifyError(errorText(err)))}
          />
        )}
      </section>

      {plan.shown.length === 0 && <p className="rounded-xl bg-white p-4 text-sm text-gray-700 shadow-sm">Keine Tiere mit Hinweis. 👍</p>}

      <ul className="space-y-2">
        {plan.shown.map((e) => {
          const r = e.row
          const grey = e.state === 'leben' || e.state === 'chance'
          const pc = pregnancyChip(r.pregnancy)
          const m = marks.get(r.id) ?? null
          return (
            <li key={r.id} className={`rounded-lg bg-white shadow-sm ${e.state === 'fix' ? 'ring-2 ring-red-700' : ''} ${grey ? 'opacity-50' : ''}`}>
              <div className="flex items-stretch gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="-my-2 flex min-h-10 min-w-0 items-center font-semibold text-gray-800">
                      <AnimalTag animal={{ lauf_nr: r.laufNr, ear_tag: r.earTag, name: r.name }} to={tierInfoPath(moduleKey, r.id)} />
                    </div>
                    <span aria-label={r.sex === 'm' ? 'männlich' : 'weiblich'} title={r.sex === 'm' ? 'männlich' : 'weiblich'} className="text-base font-bold text-gray-600">
                      {r.sex === 'm' ? '♂' : '♀'}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATE_TEXT[e.state].chip}`}>{STATE_TEXT[e.state].label}</span>
                    {r.value != null && (
                      <TapInfo
                        info="Wert: Leistung, Zuchtwert, Wurfgrösse (Herdenmittel 100)"
                        title="Wert: Leistung, Zuchtwert, Wurfgrösse (Herdenmittel 100)"
                        className={`min-h-8 touch:min-h-12 rounded-full px-2 text-xs font-semibold ${isValuable(r.value, valueThreshold) ? 'bg-sky-100 text-sky-900' : 'bg-gray-100 text-gray-700'}`}
                      >
                        💎 {Math.round(r.value)}
                      </TapInfo>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-gray-600">
                    {r.birthDate ? `geb. ${fmtDate(r.birthDate)} (${ageText(r.birthDate, today)})` : 'Geburtsdatum unbekannt'}
                    {r.lastBirth ? ` · ${species === 'sheep' ? 'letzte Ablammung' : 'letzte Abkalbung'} ${fmtDate(r.lastBirth)} · Laktationstag ${daysBetween(r.lastBirth, today)}` : ''}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className={`rounded px-1.5 py-0.5 ${pc.cls}`}>{pc.text}</span>
                    <MilkFeedChip m={r.milkFeed} s={r.milkFeedSettings} points={r.milkFeedPoints} />
                    <span className="text-gray-500">
                      {r.lactation ? `${r.lactation}. Laktation` : 'noch nicht gemolken'}
                      {r.performanceRel != null ? ` · Leistung ${Math.round(r.performanceRel * 100)} %` : ''}
                      {r.totalBv != null ? ` · ${species === 'sheep' ? 'GZW' : 'ISET'} ${r.totalBv}` : ''}
                    </span>
                  </div>
                  {r.reasons.length > 0 && (
                    <div className="mt-2">
                      <ReasonChips reasons={r.reasons} />
                    </div>
                  )}
                  {r.limit && <LimitNote limit={r.limit} />}
                </div>
                {species === 'sheep' && ((r.trend?.levels.length ?? 0) > 0 || r.sccLevels.length > 0) && (
                  <ChartTip data={sparkTip(r.trend?.levels ?? [], r.sccLevels)} className="flex shrink-0">
                    <LactationSpark levels={r.trend?.levels ?? []} scc={r.sccLevels} />
                  </ChartTip>
                )}
              </div>
              <div className="flex gap-2 border-t px-3 py-2 print:hidden">
                <button
                  type="button"
                  aria-pressed={m === 'leben'}
                  onClick={() => mark(e, 'leben')}
                  className={`min-h-12 flex-1 rounded-lg border-2 text-xl ${m === 'leben' ? 'border-green-700 bg-green-700 text-white' : 'border-gray-300 bg-white'}`}
                  aria-label={`${r.label} leben lassen`}
                >
                  👍 <span className="text-sm font-semibold">bleibt</span>
                </button>
                <button
                  type="button"
                  aria-pressed={m === 'schlachten'}
                  onClick={() => mark(e, 'schlachten')}
                  className={`min-h-12 flex-1 rounded-lg border-2 text-xl ${m === 'schlachten' ? 'border-red-800 bg-red-800 text-white' : 'border-gray-300 bg-white'}`}
                  aria-label={`${r.label} zum Schlachten`}
                >
                  👎 <span className="text-sm font-semibold">schlachten</span>
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Rindvieh: Preisgrenze in den nächsten Wochen (lib/carcassValue.ts, cattleBoundary). */
function LimitNote({ limit }: { limit: CattleBoundary }) {
  return <p className="mt-2 rounded bg-amber-100 px-2 py-1 text-xs font-medium text-amber-950">⏳ Preisgrenze: {limit.text}</p>
}

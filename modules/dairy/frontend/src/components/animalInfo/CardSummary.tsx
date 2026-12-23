import { memo, type ReactNode } from 'react'
import ChartTip, { type ChartTipData } from '@fmis/core/ChartTip'
import type { CardSummaryModel } from '../../lib/cardSummary'
import { DEFAULT_GAIN_LIMITS, LEVEL_CLASS, type GainLimits } from '../../lib/lambGainLimits'
import { TREND_ARROW } from '../../lib/lactationTrend'
import { CHOICE_TONE } from '../choiceTone'
import LambCurve from '../LambCurve'
import MilkCurveSpark from '../MilkCurveSpark'
import { LitterLambs } from '../NursingLambs'
import { TONE_TEXT, TREND_CLASS } from './parts'

// Kurzfassung der Tier-Info auf der Karte (Modell: lib/cardSummary.ts). Feste Breiten statt Messung, denn im Dashboard
// stehen Hunderte davon. Ein Tipp gehört immer der Karte (öffnet die Tier-Info), die Zahlen zu den Grafiken zeigt nur die Maus.

const Tip = ({ data, className, children }: { data: ChartTipData | null; className?: string; children: ReactNode }) =>
  data ? (
    <ChartTip data={data} hoverOnly className={className}>
      {children}
    </ChartTip>
  ) : (
    <span className={className}>{children}</span>
  )

const LAB_SHORT = { scc: 'ZZ', fat: 'F', protein: 'E', urea: 'H' } as const
const LEVEL_SIGN = { gut: '▲', mittel: '●', tief: '▼' } as const

/** Zunahme ausgewachsener Tiere neben dem Gewicht, wenn dort kein Index steht */
const gainOnTop = (m: CardSummaryModel) => !!m.gain && !m.gain.level && !m.index

/** Grosse Zahl im Kopf der Karte, neben Griff und ⇄; rechts der Index. */
export const SummaryTop = memo(function SummaryTop({ model: m }: { model: CardSummaryModel }) {
  const { figure: f, index } = m
  const gain = gainOnTop(m) ? m.gain : null
  if (!f && !m.missing && !index) return null
  return (
    <span className="mt-0.5 flex min-h-7 flex-wrap items-center justify-between gap-x-1.5">
      {f ? (
        <Tip data={f.tip} className="flex min-w-0 items-center gap-1.5">
          <b className={`shrink-0 text-xl leading-none tabular-nums ${TONE_TEXT[f.tone]}`}>{f.text}</b>
          <span className="min-w-0 text-[11px] leading-[1.15] tabular-nums text-gray-600">
            {f.lines.map((l) => (
              <span key={l} className="block truncate">
                {l}
              </span>
            ))}
          </span>
        </Tip>
      ) : (
        <span className="text-xs text-gray-600">{m.missing}</span>
      )}
      {index && (
        <Tip data={index.tip} className="shrink-0 text-right leading-none">
          <span className="block text-[11px] text-gray-600">Index</span>
          <b className={`text-base leading-none tabular-nums ${TONE_TEXT[index.tone]}`}>{index.value ?? '–'}</b>
          {index.trend && (
            <b role="img" aria-label={`Tendenz ${index.trend}`} className={`ml-0.5 leading-none ${TREND_CLASS[index.trend]}`}>
              {TREND_ARROW[index.trend]}
              {'\uFE0E'}
            </b>
          )}
        </Tip>
      )}
      {gain && (
        <span className="text-[11px] leading-[1.15] tabular-nums text-gray-600">
          <b className="block text-xs text-gray-900">{gain.text}</b>
          {gain.since}
        </span>
      )}
    </span>
  )
})

/** Zeilen unter dem Kopf, über die ganze Kartenbreite. */
export const SummaryRows = memo(function SummaryRows({ model: m, sheep, limits }: { model: CardSummaryModel; sheep: boolean; limits?: GainLimits }) {
  const { curve, lab, growth, gain, young, repro } = m
  const line = [
    young && (
      <span key="junge" className="flex items-center gap-1 text-gray-900">
        {young.litter && <LitterLambs litter={young.litter} sheep={sheep} />}
        {young.text}
      </span>
    ),
    // Jungtiere: Zunahme steht neben der Kurve
    gain && !growth && !gainOnTop(m) && (
      <span key="zunahme" className={gain.level ? `rounded px-1 ${LEVEL_CLASS[gain.level]}` : 'text-gray-900'}>
        {gain.level && <span aria-label={`Zunahme ${gain.level}`}>{LEVEL_SIGN[gain.level]} </span>}
        <b>{gain.text}</b> {gain.since}
      </span>
    ),
    repro && (
      <span key="fortpflanzung" className="text-gray-600">
        <b className={TONE_TEXT[repro.tone]}>{repro.text}</b>
        {repro.sub && ` · ${repro.sub}`}
      </span>
    ),
    ...(growth ? [] : m.facts.map((f) => <span key={f}>{f}</span>)),
    !growth && m.choice && <Choice key="zuchtauswahl" choice={m.choice} />,
  ].filter(Boolean)
  if (!curve && !lab && !growth && line.length === 0) return null
  return (
    <div className="mt-1 space-y-0.5 text-[0.73rem] leading-tight tabular-nums text-gray-700">
      {(curve || lab) && (
        <div className="flex items-center gap-2">
          {curve && (
            <Tip data={curve.tip} className="shrink-0">
              <MilkCurveSpark points={curve.points} width={104} height={28} />
            </Tip>
          )}
          {lab && (
            <Tip data={lab.tip} className="min-w-0 flex-1">
              <span className="flex flex-wrap gap-x-2">
                {lab.values.map((v) => (
                  <span key={v.key} className="whitespace-nowrap">
                    {LAB_SHORT[v.key]}{' '}
                    <b className={v.high ? 'text-red-700' : 'text-gray-900'}>
                      {v.high && <span aria-label="hoch">▲</span>}
                      {v.value.replace(' %', '')}
                    </b>
                  </span>
                ))}
              </span>
              <span className="block text-[11px] text-gray-600">Prüfung {lab.when}</span>
            </Tip>
          )}
        </div>
      )}
      {growth && (
        <div className="flex items-center gap-2">
          <Tip data={growth.tip} className="w-20 shrink-0">
            <LambCurve lamb={growth.curve} limits={limits ?? DEFAULT_GAIN_LIMITS[sheep ? 'sheep' : 'cattle']} compact showGain={false} height={30} className="w-full" />
          </Tip>
          {gain && (
            <span className={`shrink-0 rounded px-1 text-[11px] ${gain.level ? LEVEL_CLASS[gain.level] : ''}`}>
              <b className="block text-xs">
                {gain.level && <span aria-label={`Zunahme ${gain.level}`}>{LEVEL_SIGN[gain.level]} </span>}
                {gain.text}
              </b>
              {gain.since}
            </span>
          )}
          <span className="flex min-w-0 flex-1 flex-col items-end gap-0.5 text-right">
            {m.facts.map((f) => (
              <span key={f} className="max-w-full truncate">
                {f}
              </span>
            ))}
            {m.choice && <Choice choice={m.choice} />}
          </span>
        </div>
      )}
      {line.length > 0 && <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">{line}</div>}
    </div>
  )
})

/** Zuchtauswahl als Marke; geändert wird sie in der Tier-Info */
const Choice = ({ choice }: { choice: { key: string; label: string } }) => <span className={`whitespace-nowrap rounded font-medium ${choice.key === 'offen' ? '' : 'px-1.5'} ${CHOICE_TONE[choice.key] ?? ''}`}>{choice.label}</span>

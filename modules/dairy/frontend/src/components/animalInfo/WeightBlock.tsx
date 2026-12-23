import type { ReactNode } from 'react'
import ChartTip from '@fmis/core/ChartTip'
import type { WeightModel } from '../../lib/animalSummary'
import { LEVEL_CLASS, type GainLimits } from '../../lib/lambGainLimits'
import LambCurve from '../LambCurve'
import { Block, type BlockSize } from './parts'

const LEVEL_SIGN = { gut: '▲', mittel: '●', tief: '▼' } as const

/** Gewicht mit Kurve und Tageszunahme. Die Ampel (Farbe je Abschnitt) gilt nur für Jungtiere. */
export default function WeightBlock({ weight: w, limits, young, extra, height = 104, size = 'full' }: { weight: WeightModel | null; limits: GainLimits; young: boolean; /** rechts, z.B. Index */ extra?: ReactNode; height?: number; size?: BlockSize }) {
  return (
    <Block label="Gewicht">
      <div className="flex items-baseline justify-between gap-2">
        {w ? (
          <p className="min-w-0 truncate text-xs text-gray-600">
            <b className="mr-1 text-2xl leading-tight tabular-nums text-gray-900">{w.kg}</b>
            {w.when}
          </p>
        ) : (
          <p className="text-sm text-gray-600">⚖ noch nicht gewogen</p>
        )}
        {w?.gain && (
          <span className={`shrink-0 text-right text-xs tabular-nums ${w.gain.level ? `rounded px-1.5 ${LEVEL_CLASS[w.gain.level]}` : 'text-gray-600'}`}>
            <b className="block text-sm leading-tight">
              {w.gain.level && <span aria-label={`Zunahme ${w.gain.level}`}>{LEVEL_SIGN[w.gain.level]} </span>}
              {w.gain.text}
            </b>
            {w.gain.since}
          </span>
        )}
        {extra}
      </div>
      {w?.curve && (
        <ChartTip data={w.tip} className="block w-full">
          <LambCurve lamb={w.curve} limits={limits} compact={size === 'card'} height={height} showGain={young} color={young ? undefined : '#0369a1'} />
        </ChartTip>
      )}
    </Block>
  )
}

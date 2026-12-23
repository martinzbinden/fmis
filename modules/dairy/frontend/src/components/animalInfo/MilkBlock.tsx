import ChartTip from '@fmis/core/ChartTip'
import type { IndexInfo, LactationsModel, MilkModel } from '../../lib/animalSummary'
import LactationSpark from '../LactationSpark'
import MilkCurveSpark from '../MilkCurveSpark'
import { Block, IndexChip, type BlockSize } from './parts'

const kg = (v: number) => String(Math.round(v * 10) / 10)

/** Laufende Laktation: letzte Wägung, Index, Milchkurve und die Werte der letzten Prüfung mit Labor. */
export default function MilkBlock({ milk, index, lactations, size = 'full' }: { milk: MilkModel; index: IndexInfo | null; lactations: LactationsModel | null; size?: BlockSize }) {
  const { last, curve, lab } = milk
  return (
    <Block label="Milch">
      <div className="flex items-baseline justify-between gap-2">
        {last ? (
          <p className="min-w-0 truncate text-xs text-gray-600">
            <b className="mr-1 text-2xl leading-tight tabular-nums text-gray-900">{kg(last.kg)} kg</b>
            {last.perMilking ? 'je Melkung · ' : 'je Tag · '}
            {last.when}
          </p>
        ) : (
          <p className="text-sm text-gray-600">🥛 noch nicht gewogen</p>
        )}
        {index && <IndexChip index={index} />}
      </div>
      {curve ? (
        <ChartTip data={curve.tip} className="block w-full">
          <MilkCurveSpark points={curve.points} size={size} untilDay={curve.untilDay} />
        </ChartTip>
      ) : (
        lactations && <PastLactations lactations={lactations} size={size} />
      )}
      {lab && (
        <ChartTip data={lab.tip} className="mt-0.5 flex min-h-11 w-full items-center gap-1 border-t border-gray-100 text-center">
          {lab.values.map((v) => (
            <span key={v.key} className="min-w-0 flex-1 leading-tight">
              <span className={`block text-base font-bold tabular-nums ${v.high ? 'text-red-700' : 'text-gray-900'}`}>
                {v.high && <span aria-label="hoch">▲</span>}
                {v.value}
              </span>
              <span className="block text-[11px] text-gray-600">{v.label}</span>
            </span>
          ))}
          <span className="shrink-0 text-[11px] text-gray-600">{lab.when}</span>
        </ChartTip>
      )}
    </Block>
  )
}

/** Säulen je Laktation und daneben die letzte Laktation in kg */
function PastLactations({ lactations: l, size }: { lactations: LactationsModel; size: BlockSize }) {
  const bars = l.levels.length > 0 || l.scc.length > 0
  if (!bars && !l.last && !l.scc12m) return null
  return (
    <div className="flex min-h-11 items-center gap-4 py-0.5">
      {bars && (
        <ChartTip data={l.tip} className="shrink-0">
          <LactationSpark levels={l.levels} scc={l.scc} large={size === 'full'} />
        </ChartTip>
      )}
      <div className="min-w-0 text-xs leading-snug tabular-nums text-gray-700">
        {l.last && (
          <p>
            {l.last.number}. Lakt. <b className="text-sm text-gray-900">{Math.round(l.last.milkKg).toLocaleString('de-CH')} kg</b>
            {l.last.days && !bars ? ` in ${l.last.days} T.` : ''}
          </p>
        )}
        {l.scc12m && <p>Zellzahl Ø {l.scc12m}</p>}
      </div>
    </div>
  )
}

/** Galte Tiere: die Laktationen in Kürze */
export function LactationsBlock({ lactations, index, size = 'full' }: { lactations: LactationsModel; index: IndexInfo | null; size?: BlockSize }) {
  return (
    <Block label="Laktationen" className="flex items-center justify-between gap-2">
      <PastLactations lactations={lactations} size={size} />
      {index && <IndexChip index={index} />}
    </Block>
  )
}

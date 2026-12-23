import type { ReactNode } from 'react'
import type { LitterInfo } from '../../lib/milkRowInfo'
import { LitterLambs } from '../NursingLambs'
import { Block, Panel, type BlockSize } from './parts'

/** Junge auf einer Zeile: letzter Wurf als Symbole, wer noch saugt, und das Total. Antippen klappt die Liste auf. */
export default function YoungBlock({
  label,
  litter,
  text,
  total,
  sheep,
  open,
  onToggle,
  children,
  size = 'full',
}: {
  label: string
  litter: LitterInfo | null
  text: string
  total: string | null
  sheep: boolean
  open: boolean
  onToggle: () => void
  /** Liste der Nachkommen */
  children: ReactNode
  size?: BlockSize
}) {
  return (
    <Block label={label} className="!py-0">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-11 w-full items-center gap-2 text-left text-sm">
        {litter && <LitterLambs litter={litter} sheep={sheep} width={size === 'full' ? 26 : 17} />}
        <span className="min-w-0 flex-1 leading-tight text-gray-900">{text}</span>
        {total && <span className="shrink-0 text-xs tabular-nums text-gray-600">{total}</span>}
        <span aria-hidden className="shrink-0 text-gray-500">
          {open ? '▴' : '▾'}
        </span>
      </button>
      {open && <Panel id="tierinfo-junge">{children}</Panel>}
    </Block>
  )
}

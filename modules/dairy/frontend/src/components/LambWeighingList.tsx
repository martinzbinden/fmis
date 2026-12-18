import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { animalProvider } from '@fmis/core/animals'
import { useHasPermission } from '@fmis/core/AuthContext'
import NumberInput from '@fmis/core/NumberInput'
import { fmtDate, localTodayIso } from '../lib/format'
import { damListName, damsOf, weighingDates, weighingsOfDay, sortWeighings, atLeastKg, summarize, segBasisText, type WeighingSort } from '../lib/lambWeighings'
import type { Lamb } from '../lib/lambs'
import { DamTag, LambTag, type DamRef } from './LambTag'
import LambCurve from './LambCurve'
import ChartTip from '@fmis/core/ChartTip'
import { chartTipLabel } from '@fmis/core/chartTip'
import { lambCurveTip } from '../lib/cardInfo'
import GainLimitsEditor from './GainLimitsEditor'
import type { HerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { gainLevel, LEVEL_CLASS, type GainLimits, type GainSpecies } from '../lib/lambGainLimits'
import { ActionPanel, LIST_ACTIONS, ToWatchlist, type ListAction } from './ListActions'

/** Wägungen eines Tages (Aktion «Wägen» der Jungtiere): Tageszunahme (geschätzt, wenn keine Grundlage erfasst ist),
 * sortieren, «ab … kg», Tiere markieren und in eine Tiergruppe oder Merkliste übernehmen (ListActions). */
export default function LambWeighingList({
  moduleKey,
  lambs,
  damRefs,
  word,
  date,
  onDate,
  limits,
  limitsOf,
  species,
  calc,
  highlight,
}: {
  moduleKey: string
  lambs: (Lamb & { title: string; /** in der Zeile, ohne die Mutter (steht daneben als Link) */ shown?: string })[]
  damRefs: Map<string, DamRef>
  word: { one: string; many: string }
  date: string
  onDate: (d: string) => void
  /** Grenzen der Ampel (g/Tag): Grundwert der Tierart (Durchschnitt aller) und je Jungtier (Gruppe) */
  limits: GainLimits
  limitsOf: (l: Lamb) => GainLimits
  species: GainSpecies
  /** Quellen der Rechenwerte (Editor der Grenzen) */
  calc: HerdCalc
  /** eben gespeicherte Tiere (Schlüssel): Zeile kurz hervorgehoben */
  highlight?: ReadonlySet<string>
}) {
  const today = localTodayIso()
  const canHerd = useHasPermission('tiere:herden:write') && !!animalProvider(moduleKey)
  const [sort, setSort] = useState<WeighingSort>('recent')
  const [desc, setDesc] = useState(true)
  const [minKg, setMinKg] = useState('')
  const [sortOpen, setSortOpen] = useState(false)
  // Zeilen mit aufgeklappter grosser Verlaufsgrafik
  const [openCurve, setOpenCurve] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [action, setAction] = useState<Extract<ListAction, 'merkliste' | 'gruppe'> | 'muetter' | ''>('')

  const dates = useMemo(() => weighingDates(lambs), [lambs])
  const all = useMemo(() => weighingsOfDay(lambs, date), [lambs, date])
  const rows = useMemo(() => sortWeighings(atLeastKg(all, minKg.trim() === '' ? null : Number(minKg)), sort, desc), [all, minKg, sort, desc])
  const sum = summarize(rows)
  const marked = rows.filter((r) => selected.has(r.lamb.key))
  // Tiergruppe und Merkliste brauchen die Ohrmarke (Tier); die Mütter sind über die Geburt auch ohne bekannt
  const chosen = marked.filter((r) => r.lamb.animalId)
  const untaggedMarked = marked.length - chosen.length
  const dams = damsOf(marked.map((r) => r.lamb))
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.lamb.key))
  const prev = dates.find((d) => d < date)
  const next = [...dates].reverse().find((d) => d > date)

  function toggle(key: string) {
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })
  }
  function toggleCurve(key: string) {
    setOpenCurve((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })
  }
  function setSortBy(by: WeighingSort) {
    if (by === sort) setDesc((d) => !d)
    else {
      setSort(by)
      setDesc(true)
    }
  }
  const chip = (on: boolean) => `min-h-11 rounded-full border px-3 text-sm ${on ? 'border-brand-700 bg-brand-700 font-semibold text-white' : 'border-gray-300 bg-white text-gray-800'}`
  const nav = 'flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-gray-300 bg-white text-xl disabled:opacity-30'
  const arrow = desc ? '↓' : '↑'

  return (
    <section className="space-y-2 rounded-lg bg-white p-3 shadow-sm" aria-label="Wägungen">
      <div className="flex items-center gap-1.5">
        <h2 className="shrink-0 text-base font-bold text-gray-900">Wägungen</h2>
        <button type="button" disabled={!prev} onClick={() => prev && onDate(prev)} className={nav} aria-label="Vorheriger Wägetag">
          ‹
        </button>
        <input type="date" value={date} max={today} onChange={(e) => e.target.value && onDate(e.target.value)} className="min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-1.5 text-sm" aria-label="Tag der Wägungen" />
        <button type="button" disabled={!next} onClick={() => next && onDate(next)} className={nav} aria-label="Nächster Wägetag">
          ›
        </button>
      </div>

      {all.length === 0 && <GainLimitsEditor species={species} calc={calc} />}
      {all.length === 0 ? (
        <p className="text-sm text-gray-600">
          Keine Wägungen am {fmtDate(date)}.{prev ? ` Letzte davor: ${fmtDate(prev)}.` : ''}
        </p>
      ) : (
        <>
          <p className="text-sm text-gray-800">
            <b>{sum.n}</b> {sum.n === 1 ? 'Wägung' : 'Wägungen'}
            {sum.avgKg != null && <> · Ø {String(sum.avgKg).replace('.', ',')} kg</>}
            {' · '}
            {sum.avgGain != null ? (
              <span title={`${sum.nGain} ${sum.nGain === 1 ? 'Tier' : 'Tiere'} mit Zunahme${sum.nEstimated > 0 ? `, davon ${sum.nEstimated} geschätzt` : ''}`}>
                Ø{' '}
                <b className={`rounded px-1.5 ${LEVEL_CLASS[gainLevel(sum.avgGain, limits)]}`}>
                  {sum.nEstimated > 0 ? '≈ ' : ''}
                  {sum.avgGain} g/Tag
                </b>
                {sum.nEstimated > 0 && <span className="text-xs text-gray-600"> ({sum.nEstimated} geschätzt)</span>}
              </span>
            ) : (
              'keine Zunahme berechenbar'
            )}
          </p>
          <GainLimitsEditor species={species} calc={calc} />
          <div className="flex items-center gap-x-2">
            <button type="button" onClick={() => setSortOpen((v) => !v)} aria-expanded={sortOpen} aria-label="Sortieren" className="ml-auto min-h-11 shrink-0 rounded-lg border border-gray-300 bg-white px-2.5 text-sm text-gray-800">
              {({ recent: 'Zuletzt', kg: 'Gewicht', gain: 'Zunahme' } as const)[sort]}
              {minKg.trim() !== '' ? ` · ab ${minKg}` : ''} {sortOpen ? '▴' : '▾'}
            </button>
          </div>
          {sortOpen && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={() => setSortBy('recent')} aria-pressed={sort === 'recent'} className={chip(sort === 'recent')}>
                Zuletzt {sort === 'recent' ? arrow : ''}
              </button>
              <button type="button" onClick={() => setSortBy('kg')} aria-pressed={sort === 'kg'} className={chip(sort === 'kg')}>
                Gewicht {sort === 'kg' ? arrow : ''}
              </button>
              <button type="button" onClick={() => setSortBy('gain')} aria-pressed={sort === 'gain'} className={chip(sort === 'gain')}>
                Zunahme {sort === 'gain' ? arrow : ''}
              </button>
              <label className="ml-auto flex items-center gap-1.5 text-sm text-gray-700">
                ab
                <NumberInput min={0} step={0.1} value={minKg} placeholder="kg" onChange={(e) => setMinKg(e.target.value)} className="min-h-11 w-20 rounded-lg border border-gray-300 px-2 text-right" aria-label="nur ab Gewicht in kg" />
                kg
              </label>
            </div>
          )}

          <div className="rounded-lg border">
            <label className="flex min-h-12 items-center gap-3 border-b px-3 text-sm text-gray-700">
              <input type="checkbox" checked={allSelected} disabled={rows.length === 0} onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.lamb.key)))} className="h-5 w-5" aria-label="alle markieren" />
              alle {rows.length} {rows.length === 1 ? word.one : word.many}
              {marked.length > 0 && <b className="ml-auto text-brand-800">{marked.length} markiert</b>}
            </label>
            {rows.length === 0 && <p className="p-3 text-sm text-gray-600">Keine Wägung ab {minKg} kg.</p>}
            <ul className="divide-y">
              {rows.map((r) => {
                const l = r.lamb
                const tagged = !!l.animalId
                const g = r.seg
                const lvl = g ? gainLevel(g.gain, limitsOf(l)) : null
                const sinceBirth = r.gain && g && r.gain.gain !== g.gain ? r.gain : null
                const fresh = highlight?.has(l.key)
                return (
                  <li key={l.key} className={`${selected.has(l.key) ? 'bg-brand-50' : ''} ${fresh ? 'animate-pulse bg-green-50 ring-2 ring-inset ring-green-400' : ''}`}>
                    <label className="flex cursor-pointer items-start gap-2 px-3 py-2">
                      <input type="checkbox" checked={selected.has(l.key)} onChange={() => toggle(l.key)} className="mt-1 h-5 w-5 shrink-0" aria-label={`${l.title} markieren`} />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-baseline gap-x-2">
                          <b className={`min-w-0 ${tagged ? 'text-gray-900' : 'font-semibold text-gray-700'}`}>
                            <LambTag lamb={l} title={l.shown ?? l.title} moduleKey={moduleKey} />
                          </b>
                          <span className="text-gray-700">{l.sex === 'w' ? '♀' : l.sex === 'm' ? '♂' : ''}</span>
                          <span className="text-sm text-gray-700">{r.ageDays} T.</span>
                          <b className="ml-auto text-gray-900">{String(r.kg).replace('.', ',')} kg</b>
                          <span className={`rounded px-1.5 text-sm ${lvl ? LEVEL_CLASS[lvl] : 'text-gray-700'} ${g?.estimated ? 'opacity-70' : 'font-semibold'}`}>{g ? `${g.estimated ? '≈ ' : ''}${g.gain} g/Tag` : '– g/Tag'}</span>
                        </span>
                        <span className="block text-xs text-gray-600">
                          {!tagged && 'ohne Ohrmarke · '}
                          {l.damId ? (
                            <>
                              Mutter <DamTag damId={l.damId} dams={damRefs} moduleKey={moduleKey} className="font-medium text-gray-800" />
                            </>
                          ) : (
                            'Mutter unbekannt'
                          )}
                          {' · '}
                          <span title={g ? segBasisText(g, fmtDate) : undefined}>
                            {g ? (g.from.kind === 'geburt' ? (g.estimated ? 'seit Geburt (geschätzt)' : 'seit Geburt') : `seit ${Number(g.from.date.slice(8, 10))}.${Number(g.from.date.slice(5, 7))}.`) : l.birthWeight == null ? 'keine Grundlage (kein Geburtsgewicht, keine frühere Wägung)' : 'am Geburtstag gewogen'}
                          </span>
                          {sinceBirth && ` · ${sinceBirth.basis === 'waegung' ? 'seit erster Wägung' : 'seit Geburt'} ${sinceBirth.basis === 'geschaetzt' ? '≈ ' : ''}${sinceBirth.gain} g/Tag`}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleCurve(l.key)}
                        aria-expanded={openCurve.has(l.key)}
                        aria-label={`Verlauf ${l.title} ${openCurve.has(l.key) ? 'einklappen' : 'aufklappen'}. ${chartTipLabel(lambCurveTip(l, today))}`}
                        className="flex min-h-11 w-20 shrink-0 items-center rounded-lg"
                      >
                        {/* Info nur beim Überfahren mit der Maus: Antippen klappt wie bisher die grosse Grafik auf */}
                        <ChartTip data={lambCurveTip(l, today)} hoverOnly className="flex w-full items-center">
                          <LambCurve lamb={l} limits={limitsOf(l)} compact showGain={false} className="w-full" />
                        </ChartTip>
                      </button>
                      {l.animalId && (
                        <Link to={`../tiere/${l.animalId}`} relative="path" className="flex min-h-11 min-w-9 items-center justify-center text-xl text-brand-700" aria-label="Zum Tier">
                          ›
                        </Link>
                      )}
                    </label>
                    {openCurve.has(l.key) && (
                      <div className="px-3 pb-2">
                        <LambCurve lamb={l} limits={limitsOf(l)} height={118} />
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {LIST_ACTIONS.filter((a) => a.key === 'merkliste' || (a.key === 'gruppe' && canHerd)).map((a) => (
              <button key={a.key} type="button" onClick={() => setAction(action === a.key ? '' : (a.key as 'merkliste' | 'gruppe'))} className={chip(action === a.key)}>
                {a.icon} {a.label}
              </button>
            ))}
            <button type="button" onClick={() => setAction(action === 'muetter' ? '' : 'muetter')} className={chip(action === 'muetter')}>
              🔖 Mütter auf Merkliste
            </button>
          </div>
          {action && untaggedMarked > 0 && action !== 'muetter' && (
            <p className="text-xs text-amber-800">
              {untaggedMarked} markierte ohne Ohrmarke: nicht dabei, in Tiergruppe und Merkliste nur {word.many} mit Ohrmarke.
            </p>
          )}
          {action === 'muetter' &&
            (marked.length === 0 ? (
              <p className="text-sm text-gray-700">{word.many} oben markieren, dann kommen ihre Mütter auf die Merkliste.</p>
            ) : dams.length === 0 ? (
              <p className="text-sm text-amber-800">Von den markierten {word.many} ist keine Mutter bekannt.</p>
            ) : (
              <>
                <p className="text-sm text-gray-800">
                  {dams.length} {dams.length === 1 ? 'Mutter' : 'Mütter'} von {marked.length} {marked.length === 1 ? word.one : word.many}
                  {marked.length - marked.filter((r) => r.lamb.damId).length > 0 ? ` (${marked.length - marked.filter((r) => r.lamb.damId).length} ohne bekannte Mutter übersprungen)` : ''}
                </p>
                <ToWatchlist
                  key={damListName(date, word.many)}
                  ids={dams}
                  defaultName={damListName(date, word.many)}
                  onDone={() => {
                    setSelected(new Set())
                    setAction('')
                  }}
                />
              </>
            ))}
          {(action === 'merkliste' || action === 'gruppe') && (
            <ActionPanel
              moduleKey={moduleKey}
              action={action}
              ids={chosen.map((r) => r.lamb.animalId!)}
              onDone={() => {
                setSelected(new Set())
                setAction('')
              }}
            />
          )}
        </>
      )}
    </section>
  )
}

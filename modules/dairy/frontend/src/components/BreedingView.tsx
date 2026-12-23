import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import AnimalTag from '@fmis/core/AnimalTag'
import { animalText } from '@fmis/core/earTag'
import SelectAllBox from '@fmis/core/SelectAllBox'
import { mod } from './StallToolLink'
import { breedingSummary, openText, restText, type BreedingAnimal, type BreedingList, type MatedEntry } from '../lib/breedingList'
import type { Species } from '../lib/fertility'
import { daysBetween, fmtDate } from '../lib/format'
import { shiftText } from '../lib/gestationHint'

/** Kalender, Ansicht «Trächtigkeit» (lib/breedingList.ts): wer ist zu besamen, zu beobachten, zu untersuchen, überfällig?
 * Offenes steht oben, was nur zum Nachschauen ist, ist eingeklappt. */
export default function BreedingView({ list, species, today, tier, onFocus }: { list: BreedingList; species: Species; today: string; tier: string | null; onFocus: (id: string | null) => void }) {
  const sheep = species === 'sheep'
  const word = sheep ? { birth: 'Ablammung', service: 'Belegung', toServe: 'Zu belegen', soon: 'Bald zu belegen' } : { birth: 'Abkalbung', service: 'Besamung', toServe: 'Zu besamen', soon: 'Bald zu besamen' }
  // begonnene Auswahl bleibt, auch wenn man zwischendurch eine andere Seite öffnet (nur diese Sitzung)
  const [picked, setPicked] = useState<Set<string>>(() => readPicked(species))
  const [picking, setPicking] = useState(() => list.due.some((e) => picked.has(e.animal.id)))
  useEffect(() => writePicked(species, picked), [species, picked])
  // nur Tiere, die noch in der Liste stehen (anderer Stall, inzwischen belegt)
  const chosen = list.due.filter((e) => picked.has(e.animal.id)).map((e) => e.animal.id)
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const row = (animal: BreedingAnimal, text: ReactNode, opts: { action?: ReactNode; below?: ReactNode; urgent?: boolean; box?: boolean } = {}) => (
    <li key={animal.id} className={tier === animal.id ? 'bg-brand-50' : ''}>
      <div className="flex items-center">
        {opts.box && (
          <label className="grid h-14 w-12 shrink-0 cursor-pointer place-items-center">
            <input type="checkbox" checked={picked.has(animal.id)} onChange={() => toggle(animal.id)} className="h-5 w-5 accent-brand-700" aria-label={`${animalText(animal)} wählen`} />
          </label>
        )}
        <button type="button" onClick={() => onFocus(animal.id)} className={`min-h-14 min-w-0 flex-1 py-2 pr-2 text-left ${opts.box ? '' : 'pl-4'}`}>
          <span className="block min-w-0 font-medium text-gray-900">
            <AnimalTag animal={animal} />
          </span>
          <span className={`block text-sm ${opts.urgent ? 'text-red-700' : 'text-gray-600'}`}>{text}</span>
        </button>
        {opts.action && <div className="shrink-0 pr-3">{opts.action}</div>}
      </div>
      {opts.below}
    </li>
  )
  const small = 'flex min-h-11 items-center justify-center rounded-lg border-2 border-brand-700 px-3 text-sm font-semibold text-brand-800 active:bg-brand-50'
  const serve = (a: BreedingAnimal) => (
    <Link {...mod(`belegung?tier=${a.id}`)} className={small} aria-label={`${animalText(a)}: ${word.service} erfassen`}>
      Belegt …
    </Link>
  )
  const service = (e: MatedEntry) => (e.serviceDate ? `belegt ${fmtDate(e.serviceDate)}${e.serviceTo ? ` – ${fmtDate(e.serviceTo)}` : ''}${e.sire ? ` mit ${e.sire}` : ''}` : 'ohne erfasste Belegung')
  const matedText = (e: MatedEntry) => (
    <>
      {[
        e.expected ? `Termin ${fmtDate(e.expected)}${e.expectedTo && e.expectedTo !== e.expected ? ` – ${fmtDate(e.expectedTo)}` : ''}` : 'Termin unbekannt',
        e.day != null ? `Tag ${e.day}` : null,
        e.status === 'traechtig' ? 'trächtig' : e.status === 'unsicher' ? 'unsicher' : 'nicht untersucht',
        e.checkedOn && !e.expected ? `untersucht am ${fmtDate(e.checkedOn)}` : null,
      ]
        .filter(Boolean)
        .join(' · ')}
      {e.expected && e.shift && <span className="block text-xs">{shiftText(e.shift, e.expected, fmtDate)}</span>}
    </>
  )
  const nothingOpen = list.total > 0 && !list.due.length && !list.soon.length && !list.heat.length && !list.overdue.length
  const rest = restText(list.rest, species)

  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-gray-800">{breedingSummary(list)}</p>
      {nothingOpen && <p className="rounded-xl bg-white p-4 text-sm text-gray-700 shadow-sm">{sheep ? 'Keine Ablammung überfällig. 👍' : 'Kein Tier zu besamen oder zu beobachten. 👍'}</p>}

      {list.due.length > 0 && (
        <Section
          title={word.toServe}
          count={list.due.length}
          tone="bg-red-700"
          head={
            list.due.length > 1 && (
              <button
                type="button"
                aria-pressed={picking}
                onClick={() => {
                  setPicking(!picking)
                  setPicked(new Set())
                }}
                className="min-h-11 shrink-0 rounded-lg px-2 text-sm font-semibold text-brand-800 underline underline-offset-2"
              >
                {picking ? 'Abbrechen' : 'Mehrere wählen'}
              </button>
            )
          }
        >
          {picking && (
            <div className="border-t px-3.5">
              <SelectAllBox total={list.due.length} selected={chosen.length} onChange={(all) => setPicked(all ? new Set(list.due.map((e) => e.animal.id)) : new Set())} label={`${chosen.length} von ${list.due.length} gewählt`} />
            </div>
          )}
          <ul className="divide-y border-t">{list.due.map((e) => row(e.animal, openText(e, species, fmtDate), { box: picking, action: picking ? undefined : serve(e.animal), urgent: e.daysDue > 0 }))}</ul>
          {picking && (
            <div className="border-t p-3">
              <Link
                {...mod(`belegung?tier=${chosen.join(',')}`)}
                aria-disabled={chosen.length === 0}
                tabIndex={chosen.length === 0 ? -1 : undefined}
                className={`flex min-h-12 items-center justify-center rounded-lg bg-brand-700 px-3 font-semibold text-white ${chosen.length ? '' : 'pointer-events-none opacity-50'}`}
              >
                Belegung erfassen ({chosen.length}) …
              </Link>
            </div>
          )}
        </Section>
      )}

      {list.soon.length > 0 && (
        <Section title={word.soon} count={list.soon.length}>
          <ul className="divide-y border-t">{list.soon.map((e) => row(e.animal, openText(e, species, fmtDate), { action: serve(e.animal) }))}</ul>
        </Section>
      )}

      {list.heat.length > 0 && (
        <Section title="Brunst beobachten" count={list.heat.length} tone="bg-amber-700">
          <ul className="divide-y border-t">{list.heat.map((e) => row(e.animal, `Tag ${e.day} nach ${word.service}: rindert sie um?`, { action: serve(e.animal) }))}</ul>
        </Section>
      )}

      {list.overdue.length > 0 && (
        <Section title={`${word.birth} überfällig`} count={list.overdue.length} tone="bg-red-700">
          <ul className="divide-y border-t">
            {list.overdue.map((e) => {
              const late = daysBetween(e.expectedTo!, today)
              return row(
                e.animal,
                <>
                  Termin {fmtDate(e.expectedTo)}, {late} {late === 1 ? 'Tag' : 'Tage'} überfällig: Geburt erfassen oder untersuchen
                  {e.shift && <span className="block text-xs text-gray-600">{shiftText(e.shift, e.expected!, fmtDate)}</span>}
                </>,
                {
                  urgent: true,
                  below: (
                    <div className="grid grid-cols-2 gap-2 px-4 pb-3">
                      <Link {...mod(`geburt?tier=${e.animal.id}`)} className={small}>
                        {word.birth} …
                      </Link>
                      <Link {...mod(`traechtigkeit?tier=${e.animal.id}`)} className={small}>
                        Untersuchung …
                      </Link>
                    </div>
                  ),
                },
              )
            })}
          </ul>
        </Section>
      )}

      {list.check.length > 0 && (
        <Folded title="Trächtigkeit untersuchen" count={list.check.length}>
          <ul className="divide-y border-t">{list.check.map((e) => row(e.animal, `${service(e)} · Tag ${e.day}${e.status === 'unsicher' ? ' · zuletzt unsicher' : ''}`))}</ul>
          <div className="border-t p-3">
            <Link {...mod('traechtigkeit')} className={small}>
              🤰 Untersuchung erfassen …
            </Link>
          </div>
        </Folded>
      )}

      {list.mated.length > 0 && (
        <Folded title="Belegt und trächtig" count={list.mated.length}>
          <ul className="divide-y border-t">{list.mated.map((e) => row(e.animal, matedText(e)))}</ul>
        </Folded>
      )}

      {list.excluded.length > 0 && (
        <Folded title="Nicht vorgesehen" count={list.excluded.length}>
          <ul className="divide-y border-t">{list.excluded.map((e) => row(e.animal, `${e.excluded === 'mast' ? 'zur Mast gewählt' : 'Ausmerzliste: schlachten'} · ${openText(e, species, fmtDate)}`))}</ul>
        </Folded>
      )}

      {rest && <p className="px-1 text-sm text-gray-600">Dazu {rest}.</p>}
    </div>
  )
}

const pickedKey = (species: Species) => `fmis_belegen_auswahl_${species}`

function readPicked(species: Species): Set<string> {
  try {
    return new Set((sessionStorage.getItem(pickedKey(species)) ?? '').split(',').filter(Boolean))
  } catch {
    return new Set()
  }
}

function writePicked(species: Species, picked: ReadonlySet<string>) {
  try {
    if (picked.size) sessionStorage.setItem(pickedKey(species), [...picked].join(','))
    else sessionStorage.removeItem(pickedKey(species))
  } catch {
    // Auswahl gilt dann nur, solange die Ansicht offen ist
  }
}

function Badge({ count, tone = 'bg-gray-600' }: { count: number; tone?: string }) {
  return <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-sm font-bold text-white ${tone}`}>{count}</span>
}

function Section({ title, count, tone, head, children }: { title: string; count: number; tone?: string; head?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl bg-white shadow-sm">
      <div className="flex min-h-12 items-center gap-2 px-4">
        <h2 className="min-w-0 flex-1 text-base font-bold text-gray-900">{title}</h2>
        {head}
        <Badge count={count} tone={tone} />
      </div>
      {children}
    </section>
  )
}

function Folded({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="rounded-xl bg-white shadow-sm">
      <h2>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center gap-2 px-4 text-left text-base font-bold text-gray-900">
          <span className="min-w-0 flex-1">{title}</span>
          <Badge count={count} />
          <span className="shrink-0 text-gray-500" aria-hidden>
            {open ? '▴' : '▾'}
          </span>
        </button>
      </h2>
      {open && children}
    </section>
  )
}

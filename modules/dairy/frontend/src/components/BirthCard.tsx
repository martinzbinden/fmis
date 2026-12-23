// Eine erfasste Geburt als Karte (pages/BirthEntry.tsx, «Letzte …»): Kopf = Mutter, Datum, Vater; darin je
// Nachkomme eine Unterbox. Der Stift öffnet die Bearbeitung (components/BirthEdit.tsx) in der Karte, dort auch
// weiteres Jungtier, Entfernen eines Nachkommen oder der ganzen Geburt.

import { Link } from 'react-router-dom'
import { animalKey, animalText } from '@fmis/core/earTag'
import AnimalTag, { TvdNr } from '@fmis/core/AnimalTag'
import type { Animal } from '../types'
import { tierInfoPath } from '../lib/animalLinks'
import type { RecentBirth } from '../lib/earTagPending'
import { lossLabel } from '../lib/lambLoss'
import { preselectionLabel } from '../lib/lambRecommendation'
import { fmtDate } from '../lib/format'
import { PenButton } from './AnimalRecords'
import BirthEdit from './BirthEdit'

export interface BirthWords {
  event: string
  young: string
  youngPl: string
  mother: string
}

export default function BirthCard({
  b,
  word,
  moduleKey,
  doubt,
  animalByKey,
  editing,
  onToggleEdit,
  onFollowUp,
}: {
  b: RecentBirth
  word: BirthWords
  moduleKey: string
  /** Vater ohne passende Belegung zur Tragzeit (lib/sireCheck.ts) */
  doubt: boolean
  /** Tiere im Bestand nach Ohrmarken-Schlüssel (für die Links der Jungen und des Vaters) */
  animalByKey: Map<string | null, Animal>
  editing: boolean
  onToggleEdit: () => void
  onFollowUp: () => void
}) {
  const dam = { ear_tag: b.dam_ear_tag ?? '', lauf_nr: b.dam_lauf_nr, name: b.dam_name }
  const damLabel = animalText(dam)
  const sire = b.sire_ear_tag ? animalByKey.get(animalKey(b.sire_ear_tag)) : undefined
  const n = b.offspring.length
  return (
    <article className={`rounded-lg border bg-white p-3 ${editing ? 'border-brand-700' : 'border-gray-200'}`} aria-label={`${word.event} ${damLabel} ${fmtDate(b.birth_date)}`}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-gray-500">
            <span className="tabular-nums">{fmtDate(b.birth_date)}</span> · {n} {n === 1 ? word.young : word.youngPl}
            {b.source === 'import' && ' · aus dem Herdebuch'}
          </div>
          <div className="flex min-h-10 items-center gap-1 font-semibold text-gray-900">
            <AnimalTag animal={dam} to={tierInfoPath(moduleKey, b.dam_id)} />
            <Link to={`../tiere/${b.dam_id}`} relative="path" aria-label={`${damLabel} – Tierdetail`} className="flex min-h-10 min-w-10 shrink-0 items-center justify-center text-brand-700 touch:ml-2 touch:min-h-12 touch:min-w-12">
              ›
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-gray-600">
            <span className="flex min-w-0 items-baseline gap-1">
              Vater
              {b.sire_ear_tag && <TvdNr earTag={b.sire_ear_tag} to={sire ? tierInfoPath(moduleKey, sire.id) : null} />}
              {b.sire_name ? <span className="min-w-0 truncate">{b.sire_name}</span> : !b.sire_ear_tag && 'nicht erfasst'}
            </span>
            {doubt && <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900">⚠ Vater unklar: keine passende Belegung zur Tragzeit</span>}
          </div>
        </div>
        <PenButton open={editing} onClick={onToggleEdit} label={`${word.event} ${damLabel} bearbeiten`} />
      </div>

      {editing ? (
        <div className="mt-2">
          <BirthEdit birthId={b.id} moduleKey={moduleKey} onClose={onToggleEdit} />
        </div>
      ) : (
        <>
          <ul className="mt-2 space-y-1.5" aria-label={`${word.youngPl} von ${damLabel}`}>
            {b.offspring.map((o, i) => {
              const young = o.ear_tag ? animalByKey.get(animalKey(o.ear_tag)) : undefined
              const sex = o.sex === 'w' ? '♀' : o.sex === 'm' ? '♂' : '?'
              return (
                <li key={o.id} className={`rounded-lg border px-3 py-1.5 text-sm ${o.death ? 'border-gray-200 bg-gray-100' : 'border-gray-200 bg-gray-50'}`}>
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className="w-14 shrink-0 text-xs text-gray-500">
                      {word.young} {i + 1}
                    </span>
                    <span className="text-base font-semibold text-gray-800" aria-label={o.sex === 'w' ? 'weiblich' : o.sex === 'm' ? 'männlich' : 'Geschlecht offen'}>
                      {sex}
                    </span>
                    {o.ear_tag ? (
                      <span className="inline-flex min-h-10 min-w-0 items-center font-medium text-gray-800">
                        <AnimalTag animal={{ ear_tag: o.ear_tag, lauf_nr: young?.lauf_nr, name: young?.name }} to={young ? tierInfoPath(moduleKey, young.id) : null} />
                      </span>
                    ) : o.untagged ? (
                      <>
                        <span className={b.source === 'manual' ? 'text-amber-800' : 'text-gray-600'}>{b.source === 'manual' ? 'Ohrmarke offen' : 'ohne Ohrmarke (Import)'}</span>
                        <Link to={`../ohrmarken?lamm=${o.id}`} relative="path" className="inline-flex min-h-10 items-center font-semibold text-brand-700 touch:min-h-12">
                          nachtragen ›
                        </Link>
                      </>
                    ) : (
                      <span className="inline-flex min-h-10 items-center text-gray-500">ohne Ohrmarke</span>
                    )}
                    {o.birth_weight_kg != null && <span className="tabular-nums text-gray-700">{o.birth_weight_kg} kg</span>}
                    {/* Farbe nur, wenn nicht die Vorgabe «weiss» (Schafe) */}
                    {o.color && o.color !== 'weiss' && <span className="text-gray-700">{o.color}</span>}
                    {o.tail_length_cm != null && <span className="tabular-nums text-gray-700">Schwanz {o.tail_length_cm} cm</span>}
                  </div>
                  <div className="text-xs text-gray-600">
                    {o.death ? <span className="font-medium text-gray-800">† {o.death}</span> : 'lebend'}
                    {o.loss_cause && ` · ${lossLabel(o.loss_cause)}`}
                    {o.preselection && ` · ${preselectionLabel(o.preselection)}`}
                  </div>
                </li>
              )
            })}
          </ul>
          <button type="button" onClick={onFollowUp} className="mt-1 min-h-11 text-sm font-medium text-brand-700">
            Eltern und Entscheid ›
          </button>
        </>
      )}
    </article>
  )
}

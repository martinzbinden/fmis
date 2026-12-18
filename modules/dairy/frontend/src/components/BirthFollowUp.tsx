import { useEffect, useRef, useState } from 'react'
import { animalKey } from '@fmis/core/earTag'
import AnimalTag, { TvdNr } from '@fmis/core/AnimalTag'
import { tierInfoPath } from '../lib/animalLinks'
import { useDb } from '@fmis/core/DbContext'
import { errorText } from '@fmis/core/toast'
import { useQuery } from '../hooks/useQuery'
import { fmtCells } from '../lib/culling'
import { localTodayIso } from '../lib/format'
import { loadFollowUpLambs, loadFollowUpParents, savePreselection, saveLoss, type FollowUpLamb, type FollowUpParents, type TraitValue } from '../lib/birthFollowUp'
import type { LambSelectionData } from '../lib/lambSelectionData'
import { ABORT_MONTHS, DEFECTS, isAbort, LOSS_GROUPS, parseDefects, toggleDefect } from '../lib/lambLoss'
import { preselectionLabel, recommendLamb, type Preselection, type Recommendation } from '../lib/lambRecommendation'
import { speciesOf } from '../lib/species'
import { useSelectionSettings } from '../hooks/useSelectionSettings'
import { InbreedingBadge } from '../pages/AnimalDetail'
import TrendBadge from './TrendBadge'
import ChoiceScale from './ChoiceScale'

const num = (v: number) => v.toLocaleString('de-CH', { maximumFractionDigits: 1 })

function Traits({ values, empty }: { values: TraitValue[]; empty: string }) {
  if (values.length === 0) return <p className="text-sm text-gray-600">{empty}</p>
  return (
    <p className="text-sm text-gray-800">
      {values.slice(0, 5).map((t, i) => (
        <span key={t.label}>
          {i > 0 && <span className="text-gray-400"> · </span>}
          <span className="whitespace-nowrap">
            {t.label} <b>{num(t.value)}</b>
          </span>
        </span>
      ))}
    </p>
  )
}

type LossPatch = Parameters<typeof saveLoss>[2]

/** Eingaben im Dialog (components/BreedingChoiceDialog.tsx): erst mit «Speichern» geschrieben. */
export interface FollowUpDraft {
  choices: Record<string, Preselection | null>
  losses: Record<string, LossPatch>
}
export const EMPTY_DRAFT: FollowUpDraft = { choices: {}, losses: {} }
export const draftSize = (d: FollowUpDraft) => Object.keys(d.choices).length + Object.keys(d.losses).length

/** Leistung und Zuchtwert beider Eltern, je Jungtier Empfehlung und Zuchtauswahl, bei toten Jungtieren die Ursache.
 * Mit `draft` sammelt die Ansicht die Eingaben (Dialog mit «Speichern»), ohne speichert jeder Tipp sofort
 * (Tierseite). `only`: nur diese Nachkommen (Nummerierung bleibt die des Wurfs). */
export default function BirthFollowUp({
  birthId,
  moduleKey,
  only,
  draft,
  onDraft,
  base,
  title,
  id,
}: {
  /** Überschrift in der Box (Tierseite) */
  title?: string
  id?: string
  birthId: string
  moduleKey: string
  only?: string[]
  draft?: FollowUpDraft
  onDraft?: (change: (d: FollowUpDraft) => FollowUpDraft) => void
  base?: Promise<LambSelectionData>
}) {
  const db = useDb()
  const species = speciesOf(moduleKey)
  const young = species === 'sheep' ? 'Lamm' : 'Kalb'
  const today = localTodayIso()
  const { data, error } = useQuery((pg) => loadFollowUpLambs(pg, birthId, today), [birthId])
  // Jungtiere im Bestand (Laufnummer, Name, Link zur Tier-Info) nach Ohrmarken-Schlüssel
  const { data: stock } = useQuery(async (pg) => new Map((await pg.query<{ id: string; ear_tag: string; lauf_nr: string | null; name: string | null }>('select id, ear_tag, lauf_nr, name from animals where deleted_at is null')).rows.map((a) => [animalKey(a.ear_tag), a])), [])
  // Der Herdenvergleich dauert; einmal rechnen, damit die Knöpfe bei jedem Tipp sofort reagieren
  const [parents, setParents] = useState<FollowUpParents | null | undefined>(undefined)
  // Gewichtung der Zuchtauswahl (Grundwert der Tierart): erst rechnen, wenn gelesen
  const selection = useSelectionSettings(moduleKey, species)
  useEffect(() => {
    let current = true
    setParents(undefined)
    if (!selection.ready) return
    loadFollowUpParents(db, species, birthId, today, selection.settings, base)
      .then((p) => current && setParents(p))
      .catch(() => current && setParents(null))
    return () => {
      current = false
    }
  }, [db, species, birthId, today, selection.ready, selection.settings, base])
  if (error) return <p className="text-sm text-red-600">{error}</p>
  return (
    <div id={id} className="scroll-mt-32 space-y-3 rounded-lg border border-gray-200 bg-white p-3 text-sm shadow-sm">
      {title && <h2 className="text-sm font-semibold text-gray-700">{title}</h2>}
      {parents === undefined && <p className="text-gray-600">Lade Daten zu den Eltern …</p>}
      {parents === null && <p className="text-gray-600">Daten zu den Eltern nicht verfügbar.</p>}
      {parents && <Parents p={parents} moduleKey={moduleKey} />}
      {data?.lambs.length === 0 && <p className="text-gray-600">Keine Nachkommen erfasst.</p>}
      {data?.lambs.map((lamb, i) =>
        only && !only.includes(lamb.id) ? null : lamb.dead ? (
          <DeadLamb
            key={lamb.id}
            lamb={lamb}
            nr={i + 1}
            young={young}
            abortsRecent={data.abortsRecent}
            draft={draft && onDraft ? { patch: draft.losses[lamb.id], set: (p) => onDraft((d) => ({ ...d, losses: { ...d.losses, [lamb.id]: { ...d.losses[lamb.id], ...p } } })) } : undefined}
          />
        ) : (
          <LiveLamb
            key={lamb.id}
            lamb={lamb}
            nr={i + 1}
            young={young}
            moduleKey={moduleKey}
            animal={lamb.ear_tag ? stock?.get(animalKey(lamb.ear_tag)) : undefined}
            recommendation={parents ? recommendLamb({ sex: lamb.sex, ...parents.basis }) : null}
            draft={draft && onDraft ? { value: draft.choices[lamb.id], has: lamb.id in draft.choices, set: (v) => onDraft((d) => ({ ...d, choices: { ...d.choices, [lamb.id]: v } })) } : undefined}
          />
        ),
      )}
    </div>
  )
}

function Parents({ p: { dam, sire, inbreeding }, moduleKey }: { p: FollowUpParents; moduleKey: string }) {
  const p = dam.performance
  const scc = p?.scc_geo ?? null
  return (
    <>
      <section className="space-y-0.5">
        <h3 className="font-semibold text-gray-900">
          Mutter{' '}
          {dam.id ? <AnimalTag animal={dam} to={tierInfoPath(moduleKey, dam.id)} className="align-bottom text-brand-700" /> : 'unbekannt'}
        </h3>
        {p ? (
          <p className="text-gray-800">
            {p.lactation_group}. Laktation · Leistung <b>{p.performance_rel != null ? `${Math.round(p.performance_rel * 100)} %` : '–'}</b> der Herde · Zellzahl <b>{scc != null ? fmtCells(scc) : '–'}</b>
            {dam.index != null && (
              <>
                {' '}
                · Index <b>{num(dam.index)}</b>
              </>
            )}{' '}
            {dam.trend && <TrendBadge trend={dam.trend} compact />}
          </p>
        ) : (
          <p className="text-gray-600">Noch keine Leistungsdaten.</p>
        )}
        <Traits values={dam.values} empty="Keine Zuchtwerte." />
      </section>

      <section className="space-y-0.5">
        <h3 className="font-semibold text-gray-900">
          Vater{' '}
          {sire.ear_tag ? (
            <>
              <TvdNr earTag={sire.ear_tag} to={sire.id ? tierInfoPath(moduleKey, sire.id) : null} className="text-brand-700" />
              {sire.name && <span className="ml-1.5">{sire.name}</span>}
            </>
          ) : (
            'unbekannt'
          )}
        </h3>
        <Traits values={sire.values} empty="Keine Zuchtwerte." />
        {sire.fromParents && <p className="text-xs text-gray-600">Gesamtzuchtwert als Mittel seiner Eltern.</p>}
      </section>

      <p className="flex items-center gap-2 text-gray-700">
        Inzucht der Nachkommen <InbreedingBadge f={inbreeding} />
      </p>
    </>
  )
}

const sexSign = (s: 'w' | 'm' | null) => (s === 'w' ? '♀ ' : s === 'm' ? '♂ ' : '')

function LiveLamb({
  lamb,
  nr,
  young,
  moduleKey,
  animal,
  recommendation: rec,
  draft,
}: {
  lamb: FollowUpLamb
  nr: number
  young: string
  moduleKey: string
  /** das Jungtier im Bestand, falls schon angelegt */
  animal?: { id: string; lauf_nr: string | null; name: string | null }
  recommendation: Recommendation | null
  draft?: { value: Preselection | null | undefined; has: boolean; set: (v: Preselection | null) => void }
}) {
  const db = useDb()
  const today = localTodayIso()
  const [error, setError] = useState<string | null>(null)
  // sofort anzeigen, gespeichert wird im Hintergrund
  const [saved, setShown] = useState(lamb.preselection)
  useEffect(() => setShown(lamb.preselection), [lamb.preselection])
  const shown = draft?.has ? (draft.value ?? null) : saved
  const rowId = useRef(lamb.selection?.id ?? crypto.randomUUID())
  function choose(next: Preselection | null) {
    if (draft) return draft.set(next)
    setShown(next)
    savePreselection(db, lamb, rowId.current, next, today).catch((e) => {
      setShown(lamb.preselection)
      setError(errorText(e, 'Speichern fehlgeschlagen'))
    })
  }
  return (
    <section className="space-y-1.5 border-t border-gray-200 pt-2">
      <h3 className="font-semibold text-gray-900">
        {sexSign(lamb.sex)}
        {young} {nr}
        <span className="ml-1 font-normal text-gray-600">
          {lamb.ear_tag ? <AnimalTag animal={{ ear_tag: lamb.ear_tag, lauf_nr: animal?.lauf_nr, name: animal?.name }} to={animal ? tierInfoPath(moduleKey, animal.id) : null} className="align-bottom" /> : 'Ohrmarke offen'}
        </span>
      </h3>
      {rec && (
        <p className="text-gray-800">
          Empfehlung: <b>{preselectionLabel(rec.choice)}</b>
          {rec.reasons.length > 0 && <span className="text-gray-600"> ({rec.reasons.join(', ')})</span>}
        </p>
      )}
      {draft && lamb.preselection && !draft.has && <p className="text-xs text-gray-600">Bisher gewählt: {preselectionLabel(lamb.preselection)}</p>}
      <ChoiceScale value={shown} recommended={rec?.choice} onChoose={choose} label={`Vorauswahl ${young} ${nr}`} />
      {error && <p className="text-red-600">{error}</p>}
    </section>
  )
}

function DeadLamb({
  lamb,
  nr,
  young,
  abortsRecent,
  draft,
}: {
  lamb: FollowUpLamb
  nr: number
  young: string
  abortsRecent: number
  draft?: { patch: LossPatch | undefined; set: (p: LossPatch) => void }
}) {
  const db = useDb()
  const start = { ...{ loss_cause: lamb.loss_cause, defects: lamb.defects.join(',') || null, loss_note: lamb.loss_note }, ...draft?.patch }
  const [note, setNote] = useState(start.loss_note ?? '')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => setNote(lamb.loss_note ?? ''), [lamb.loss_note])
  // sofort anzeigen, gespeichert wird im Hintergrund
  const [cause, setCause] = useState(start.loss_cause ?? null)
  useEffect(() => setCause(lamb.loss_cause), [lamb.loss_cause])
  const savedDefects = lamb.defects.join(',')
  const [defects, setDefects] = useState(parseDefects(start.defects ?? null))
  useEffect(() => setDefects(parseDefects(savedDefects)), [savedDefects])
  // nacheinander: saveLoss liest die Zeile und schreibt sie ganz, parallel ginge eine Änderung verloren
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const save = (patch: LossPatch) => {
    if (draft) return draft.set(patch)
    queue.current = queue.current.then(() => saveLoss(db, lamb.id, patch)).catch((e) => setError(errorText(e, 'Speichern fehlgeschlagen')))
  }
  return (
    <section className="space-y-1.5 border-t border-gray-200 pt-2">
      <h3 className="font-semibold text-gray-900">
        {sexSign(lamb.sex)}
        {young} {nr} <span className="font-normal text-gray-600">† Ursache</span>
      </h3>
      <select
        value={cause ?? ''}
        aria-label={`Ursache ${young} ${nr}`}
        onChange={(e) => {
          setCause(e.target.value || null)
          save({ loss_cause: e.target.value || null })
        }}
        className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-2 text-base"
      >
        <option value="">Bitte wählen</option>
        {LOSS_GROUPS.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.items.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {isAbort(cause) && (
        <p role="alert" className="rounded-lg bg-amber-50 p-2 text-amber-900">
          Jeden sichtbaren Abort der Tierärztin oder dem Tierarzt melden (TSV Art. 129).
          {abortsRecent > 1 && <b> {abortsRecent} Aborte in den letzten {ABORT_MONTHS} Monaten erfasst: Bei mehr als einem nimmt die Tierarztpraxis Proben.</b>}
        </p>
      )}
      {cause === 'gebrechen' && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Gebrechen">
          {DEFECTS.map((d) => {
            const on = defects.includes(d.key)
            return (
              <button
                key={d.key}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  const next = toggleDefect(defects, d.key)
                  setDefects(parseDefects(next))
                  save({ defects: next || null })
                }}
                className={`min-h-11 rounded-lg px-2 text-sm ${on ? 'bg-gray-700 text-white' : 'bg-gray-100 text-gray-800'}`}
              >
                {d.label}
              </button>
            )
          })}
        </div>
      )}
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note !== (start.loss_note ?? '') && save({ loss_note: note.trim() || null })}
        placeholder="Bemerkung"
        aria-label={`Bemerkung ${young} ${nr}`}
        className="min-h-11 w-full rounded-lg border border-gray-300 px-2 text-base"
      />
      {error && <p className="text-red-600">{error}</p>}
    </section>
  )
}

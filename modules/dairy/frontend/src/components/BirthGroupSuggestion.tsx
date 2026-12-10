// Gruppe nach der Geburt: Mutter (und Jungtiere mit Ohrmarke) in die Melkgruppe oder eine Absonderungsgruppe
// stellen. Vorschlag: zuletzt nach einer Geburt gewählte Gruppe, sonst die erste Melkgruppe (lib/birthGroupSuggestion.ts).
// Rinder: Kälber saugen nie — sie kommen nicht mit der Kuh, sondern in die Kälbergruppe (eigene Wahl «Kalb nach»,
// lib/calfGroup.ts); die Kuh kann auch bleiben, wo sie ist.
// Fehlt das Tiere-Modul, keine Gruppen oder die Herden lassen sich nicht lesen, bleibt die Karte weg.

import { useEffect, useMemo, useState } from 'react'
import { animalProvider, refreshHerdData, type AnimalRef } from '@fmis/core/animals'
import { errorText, notifyError } from '@fmis/core/toast'
import { undoAction } from '@fmis/core/undo'
import { loadHerdData, memberAt, moveAnimals, type HerdData } from '@fmis/tiere/lib/herds'
import { birthMovePlan, birthTargets, groupsOfSpecies, suggestBirthGroup } from '../lib/birthGroupSuggestion'
import { cattleBirthMoves, cattleMoveText, pickCalfGroup, rememberCalfGroup, rememberedCalfGroupId, type BirthMove } from '../lib/calfGroup'

/** Kuh bleibt, wo sie ist (nur Rinder) */
const STAY = '-'

const storageKey = (moduleKey: string) => `fmis_${moduleKey}_birth_group`
const remembered = (moduleKey: string): string | null => {
  try {
    return localStorage.getItem(storageKey(moduleKey))
  } catch {
    return null
  }
}

export default function BirthGroupSuggestion({
  moduleKey,
  sheep,
  damId,
  date,
  offspringIds,
  untagged,
  onHide,
}: {
  moduleKey: string
  sheep: boolean
  damId: string
  date: string
  /** neu angelegte Jungtiere (mit Ohrmarke) */
  offspringIds: string[]
  /** Jungtiere ohne Ohrmarke (noch keine Tiere) */
  untagged: number
  onHide: () => void
}) {
  const [herd, setHerd] = useState<HerdData | null>(null)
  const [refs, setRefs] = useState<AnimalRef[]>([])
  const [failed, setFailed] = useState(false)
  const [to, setTo] = useState('')
  /** Rinder: gewählte Kälbergruppe; null = Vorschlag, '' = ohne Gruppe */
  const [calfTo, setCalfTo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [moved, setMoved] = useState<string | null>(null)

  const species = sheep ? 'schafe' : 'rinder'
  useEffect(() => {
    let live = true
    void refreshHerdData()
      .catch(() => false)
      .then(() => Promise.all([loadHerdData(), animalProvider(moduleKey)?.listAnimals() ?? Promise.resolve([])]))
      .then(([h, r]) => {
        if (!live) return
        setHerd(h)
        setRefs(r)
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [moduleKey, damId])

  const member = herd ? memberAt(herd, damId, date) : undefined
  const motherGroupId = member?.group_id ?? null
  const current = herd?.groups.find((g) => g.id === motherGroupId) ?? null
  const suggested = useMemo(
    // Rinder: die Kälber zählen für die Kuh nicht (sie kommen in die Kälbergruppe)
    () => (herd ? suggestBirthGroup({ groups: herd.groups, species, rememberedId: remembered(moduleKey), motherGroupId, offspringCount: sheep ? offspringIds.length : 0 }) : null),
    [herd, species, sheep, moduleKey, motherGroupId, offspringIds.length],
  )
  const targets = useMemo(() => (herd ? birthTargets(herd.groups, species, motherGroupId, suggested?.id ?? null) : []), [herd, species, motherGroupId, suggested])
  const chosenId = to === STAY ? '' : to || suggested?.id || ''
  const target = targets.find((g) => g.id === chosenId) ?? null
  const plan = target ? birthMovePlan({ targetId: target.id, motherId: damId, motherGroupId, offspringIds }) : null

  // Rinder: Kälbergruppe (gemerkte Wahl, sonst «Kälber» im Namen), wählbar unter allen Rindergruppen
  const cattleGroups = useMemo(() => (herd && !sheep ? groupsOfSpecies(herd.groups, 'rinder') : []), [herd, sheep])
  const calfSuggested = useMemo(() => (herd && !sheep ? pickCalfGroup(herd.groups, rememberedCalfGroupId(moduleKey)) : null), [herd, sheep, moduleKey])
  const calfChosenId = calfTo ?? calfSuggested?.id ?? ''
  const calfTarget = cattleGroups.find((g) => g.id === calfChosenId) ?? null
  const showCalf = !sheep && offspringIds.length + untagged > 0
  const groupName = (id: string) => herd?.groups.find((g) => g.id === id)?.name ?? '?'
  const moves: BirthMove[] = sheep
    ? plan && target
      ? [{ groupId: target.id, mother: plan.moveMother, youngIds: offspringIds }]
      : []
    : cattleBirthMoves({ motherTargetId: target?.id ?? null, calfTargetId: calfTarget?.id ?? null, motherGroupId, offspringIds })
  const cattleText = sheep ? '' : cattleMoveText(moves, groupName)

  function chooseCalf(id: string) {
    setCalfTo(id)
    rememberCalfGroup(moduleKey, id)
  }

  async function run() {
    if (!herd || moves.length === 0) return
    const plans = moves.map((m) => ({
      move: m,
      group: herd.groups.find((g) => g.id === m.groupId)!,
      ids: [...(m.mother ? [damId] : []), ...m.youngIds],
    }))
    const animalsOf = (ids: string[]) => ids.map((id) => refs.find((r) => r.id === id)).filter((r): r is AnimalRef => !!r)
    if (plans.some((p) => !p.group || animalsOf(p.ids).length !== p.ids.length)) return notifyError('Tier nicht gefunden – Gruppe bitte über die Tier-Info setzen.')
    setBusy(true)
    try {
      await undoAction(sheep ? `Gruppenwechsel nach «${plans[0].group.name}»` : `Gruppenwechsel: ${cattleText}`, async () => {
        for (const [i, p] of plans.entries()) {
          // ab dem zweiten Wechsel den Stand nach dem ersten lesen
          const data = i === 0 ? herd : await loadHerdData()
          // Rinder: die Kälber ziehen nie als Begleiter mit der Kuh mit
          await moveAnimals(data, { toGroup: p.group, fromGroup: null, date, animals: animalsOf(p.ids), counts: {}, dryOff: false, exclude: sheep ? undefined : offspringIds })
        }
      })
      if (target && (sheep || plans.some((p) => p.move.mother))) {
        try {
          localStorage.setItem(storageKey(moduleKey), target.id)
        } catch {
          /* Merker ist nur eine Hilfe */
        }
      }
      if (sheep && plan && target)
        setMoved(`Gezügelt nach «${target.name}»: ${plan.moveMother ? 'Aue' : ''}${plan.moveMother && offspringIds.length ? ' und ' : ''}${offspringIds.length ? `${offspringIds.length} ${offspringIds.length === 1 ? 'Lamm' : 'Lämmer'}` : ''}.`)
      else setMoved(`Gezügelt: ${cattleText}.`)
    } catch (e) {
      notifyError(errorText(e))
      setBusy(false)
    }
  }

  if (failed || !herd || (targets.length === 0 && !(showCalf && cattleGroups.length > 0))) return null
  if (moved) return <p className="rounded-lg bg-green-50 p-3 text-sm text-green-900">{moved}</p>
  const young = sheep ? (offspringIds.length === 1 ? 'Lamm' : 'Lämmer') : offspringIds.length === 1 ? 'Kalb' : 'Kälber'
  const onlyYoung = plan && !plan.moveMother
  return (
    <section className="space-y-2 rounded-lg border-2 border-brand-700 bg-white p-3 text-sm shadow-sm" aria-label="Gruppe nach der Geburt">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold text-gray-800">Gruppe</h2>
        <button type="button" onClick={onHide} className="link-btn min-h-11 px-1 text-gray-600 underline">
          nicht wechseln
        </button>
      </div>
      <p className="text-gray-700">
        Jetzt: <span className="font-semibold text-gray-900">{current?.name ?? 'ohne Gruppe'}</span>
        {offspringIds.length > 0 && ` · mit ${offspringIds.length} ${young} (Ohrmarke)`}
      </p>
      {sheep && untagged > 0 && <p className="text-xs text-amber-900">{untagged} ohne Ohrmarke kommen beim Nachtragen dazu.</p>}
      {!sheep && <div className="text-xs font-medium text-gray-600">Kuh nach</div>}
      <div className="grid grid-cols-2 gap-1.5">
        {targets.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-pressed={chosenId === g.id}
            onClick={() => setTo(g.id)}
            className={`min-h-11 rounded-lg border-2 px-2 text-left font-medium ${chosenId === g.id ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-900'}`}
          >
            {g.name}
            {g.id === suggested?.id && <span className={`block text-xs font-normal ${chosenId === g.id ? 'text-white' : 'text-brand-700'}`}>Vorschlag</span>}
          </button>
        ))}
        {!sheep && (
          <button
            type="button"
            aria-pressed={!target}
            onClick={() => setTo(STAY)}
            className={`min-h-11 rounded-lg border-2 px-2 text-left font-medium ${!target ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 bg-white text-gray-900'}`}
          >
            {current ? 'bleibt' : 'ohne Gruppe lassen'}
            {current && <span className={`block text-xs font-normal ${!target ? 'text-white' : 'text-gray-600'}`}>in «{current.name}»</span>}
          </button>
        )}
      </div>
      {showCalf && (
        <label className="flex items-center gap-2">
          <span className="shrink-0 text-xs font-medium text-gray-600">{offspringIds.length + untagged === 1 ? 'Kalb' : 'Kälber'} nach</span>
          <select value={calfChosenId} onChange={(e) => chooseCalf(e.target.value)} className="min-h-11 w-full rounded-lg border-2 border-gray-300 bg-white px-2 font-medium text-gray-900">
            <option value="">ohne Gruppe</option>
            {cattleGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!sheep && untagged > 0 && (
        <p className="text-xs text-amber-900">
          {untagged} ohne Ohrmarke {calfTarget ? `kommen beim Nachtragen nach «${calfTarget.name}».` : 'bleiben beim Nachtragen ohne Gruppe.'}
        </p>
      )}
      {sheep && onlyYoung && <p className="text-xs text-gray-600">{sheep ? 'Die Aue' : 'Die Kuh'} steht schon in dieser Gruppe – nur {offspringIds.length === 1 ? `das ${young}` : `die ${young}`} kommen dazu.</p>}
      <button type="button" disabled={moves.length === 0 || busy} onClick={() => void run()} className="min-h-12 w-full rounded-lg bg-brand-700 font-semibold text-white disabled:opacity-40">
        {busy
          ? 'Speichert…'
          : !sheep
            ? moves.length
              ? `${cattleText} wechseln`
              : 'Nichts zu wechseln'
            : target
              ? onlyYoung
                ? `${young} nach «${target.name}» wechseln`
                : `Nach «${target.name}» wechseln`
              : 'Gruppe wählen'}
      </button>
    </section>
  )
}

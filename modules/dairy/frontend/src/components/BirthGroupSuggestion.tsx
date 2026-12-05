// Gruppe nach der Geburt: Mutter (und Jungtiere mit Ohrmarke) in die Melkgruppe oder eine Absonderungsgruppe
// stellen. Vorschlag: zuletzt nach einer Geburt gewählte Gruppe, sonst die erste Melkgruppe (lib/birthGroupSuggestion.ts).
// Fehlt das Tiere-Modul, keine Gruppen oder die Herden lassen sich nicht lesen, bleibt die Karte weg.

import { useEffect, useMemo, useState } from 'react'
import { animalProvider, refreshHerdData, type AnimalRef } from '@fmis/core/animals'
import { errorText, notifyError } from '@fmis/core/toast'
import { undoAction } from '@fmis/core/undo'
import { loadHerdData, memberAt, moveAnimals, type HerdData } from '@fmis/tiere/lib/herds'
import { birthMovePlan, birthTargets, suggestBirthGroup } from '../lib/birthGroupSuggestion'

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
    () => (herd ? suggestBirthGroup({ groups: herd.groups, species, rememberedId: remembered(moduleKey), motherGroupId, offspringCount: offspringIds.length }) : null),
    [herd, species, moduleKey, motherGroupId, offspringIds.length],
  )
  const targets = useMemo(() => (herd ? birthTargets(herd.groups, species, motherGroupId, suggested?.id ?? null) : []), [herd, species, motherGroupId, suggested])
  const chosenId = to || suggested?.id || ''
  const target = targets.find((g) => g.id === chosenId) ?? null
  const plan = target ? birthMovePlan({ targetId: target.id, motherId: damId, motherGroupId, offspringIds }) : null

  async function run() {
    if (!herd || !target || !plan) return
    const animals = plan.animalIds.map((id) => refs.find((r) => r.id === id)).filter((r): r is AnimalRef => !!r)
    if (animals.length !== plan.animalIds.length) return notifyError('Tier nicht gefunden – Gruppe bitte über die Tier-Info setzen.')
    setBusy(true)
    try {
      await undoAction(`Gruppenwechsel nach «${target.name}»`, () => moveAnimals(herd, { toGroup: target, fromGroup: null, date, animals, counts: {}, dryOff: false }))
      try {
        localStorage.setItem(storageKey(moduleKey), target.id)
      } catch {
        /* Merker ist nur eine Hilfe */
      }
      setMoved(`Gezügelt nach «${target.name}»: ${plan.moveMother ? (sheep ? 'Aue' : 'Kuh') : ''}${plan.moveMother && offspringIds.length ? ' und ' : ''}${offspringIds.length ? `${offspringIds.length} ${offspringIds.length === 1 ? (sheep ? 'Lamm' : 'Kalb') : sheep ? 'Lämmer' : 'Kälber'}` : ''}.`)
    } catch (e) {
      notifyError(errorText(e))
      setBusy(false)
    }
  }

  if (failed || !herd || targets.length === 0) return null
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
      {untagged > 0 && <p className="text-xs text-amber-900">{untagged} ohne Ohrmarke kommen beim Nachtragen dazu.</p>}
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
      </div>
      {onlyYoung && <p className="text-xs text-gray-600">{sheep ? 'Die Aue' : 'Die Kuh'} steht schon in dieser Gruppe – nur {offspringIds.length === 1 ? `das ${young}` : `die ${young}`} kommen dazu.</p>}
      <button type="button" disabled={!target || busy} onClick={() => void run()} className="min-h-12 w-full rounded-lg bg-brand-700 font-semibold text-white disabled:opacity-40">
        {busy ? 'Speichert…' : target ? (onlyYoung ? `${young} nach «${target.name}» wechseln` : `Nach «${target.name}» wechseln`) : 'Gruppe wählen'}
      </button>
    </section>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '../hooks/useQuery'
import AnimalPicker from '../components/AnimalPicker'
import JournalForm from '../components/JournalForm'
import { speciesTerms } from '../lib/species'
import { JOURNAL_CATEGORIES } from '../lib/journal'
import type { Animal } from '../types'
import { asPickerAnimal, isProvisional, loadProvisionalYoung, offspringIdOf } from '../lib/provisional'
import { useOnUndo } from '@fmis/core/undo'
import PageTitle from '@fmis/core/PageTitle'
import { animalText } from '@fmis/core/earTag'

/** Beobachtung/Krankheit/Behandlung für ein oder mehrere Tiere erfassen. */
export default function JournalEntry({ moduleKey }: { moduleKey: string }) {
  const terms = speciesTerms(moduleKey)
  // Tiere und Jungtiere, die noch auf die Ohrmarke warten (provisorische Nummer, z.B. «101-2» = Mutter 101)
  const { data: all } = useQuery(async (pg) => {
    const [animals, young] = await Promise.all([
      pg.query<Animal>("select * from animals where deleted_at is null and status = 'aktiv' order by lauf_nr nulls last, ear_tag").then((r) => r.rows),
      loadProvisionalYoung(pg),
    ])
    return { animals, young }
  })
  const data = useMemo(() => (all ? [...all.animals, ...all.young.map(asPickerAnimal)] : undefined), [all])
  // ?tier=<id> (Aktionen auf der Tierseite) wählt das Tier vor
  const [ids, setIds] = useState<string[]>(() => {
    const t = new URLSearchParams(window.location.search).get('tier')
    return t ? [t] : []
  })
  // ?art=<Kategorie> (Menü «Erfassen» in der Tier-Info) wählt die Art vor, z.B. behandlung
  const [art] = useState(() => {
    const k = new URLSearchParams(window.location.search).get('art')
    return JOURNAL_CATEGORIES.find((c) => c.key === k)?.key
  })
  const [saved, setSaved] = useState<string[] | null>(null)
  // Tiere aus einem wiederhergestellten Entwurf: was es inzwischen nicht mehr gibt (abgegangen, Jungtier hat die
  // Ohrmarke), fällt weg, sobald die Tiere geladen sind
  const fromDraft = useRef<string[] | null>(null)
  const [draftTick, setDraftTick] = useState(0)
  useEffect(() => {
    if (!data || !fromDraft.current) return
    const known = new Set(data.map((a) => a.id))
    const gone = fromDraft.current.filter((id) => !known.has(id))
    fromDraft.current = null
    if (gone.length) setIds((cur) => cur.filter((id) => !gone.includes(id)))
  }, [data, draftTick])
  // nach «↶ Rückgängig» stimmt «Gespeichert» nicht mehr
  useOnUndo(() => setSaved(null))

  return (
    <div className="mx-auto max-w-lg space-y-4 p-4 pb-24">
      <div className="flex items-baseline justify-between gap-2">
        <PageTitle icon="behandlung">Beobachtung / Behandlung</PageTitle>
        <Link to="../behandlungen" relative="path" className="link-btn text-sm text-brand-700">
          Behandlungsjournal →
        </Link>
      </div>
      {saved && (
        <div className="rounded-lg bg-green-50 p-3 text-sm text-green-900">
          Gespeichert.{' '}
          {saved.length === 1 && !isProvisional(saved[0]) && (
            <Link to={`../tiere/${saved[0]}`} relative="path" className="link-btn font-medium text-brand-700">
              Zum Tier
            </Link>
          )}
        </div>
      )}
      <div className="rounded-lg bg-white p-4 shadow-sm">
        <div className="mb-1 text-sm text-gray-600">{terms.plural} (eines oder mehrere)</div>
        <p className="mb-1 text-xs text-gray-600">Jungtiere ohne Ohrmarke unter der provisorischen Nummer «Mutter-Nummer im Wurf», z.B. 101-2. Mit der Ohrmarke gehen die Einträge ans Tier.</p>
        <AnimalPicker animals={data ?? []} selected={ids} onChange={setIds} multiple readerModule={moduleKey} />
      </div>
      <div className="rounded-lg bg-white p-4 shadow-sm">
        <JournalForm
          defaultCategory={art}
          draftKey="neu"
          onDraftAnimals={(draftIds) => {
            fromDraft.current = draftIds
            setIds(draftIds)
            setSaved(null)
            setDraftTick((t) => t + 1)
          }}
          animalLabel={(id) => {
            const a = data?.find((x) => x.id === id)
            return a ? animalText(a) : undefined
          }}
          animalIds={ids.filter((id) => !isProvisional(id))}
          unmarked={ids.filter(isProvisional).map((id) => {
            const y = all?.young.find((x) => x.offspringId === offspringIdOf(id))
            return { offspringId: offspringIdOf(id), label: `ohne Ohrmarke, prov. ${y?.nr ?? '?'}${y?.damLabel ? `, Mutter ${y.damLabel}` : ''}` }
          })}
          onSaved={() => {
            setSaved(ids)
            setIds([])
          }}
        />
      </div>
    </div>
  )
}

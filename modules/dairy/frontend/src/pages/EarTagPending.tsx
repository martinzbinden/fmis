import { useEffect, useMemo, useState } from 'react'
import { openImport } from '@fmis/core/importModal'
import { Link } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import { animalKey, animalText, shortEarTag } from '@fmis/core/earTag'
import AnimalTag from '@fmis/core/AnimalTag'
import { tierInfoPath } from '../lib/animalLinks'
import { provisionalNr } from '../lib/lambs'
import { useTagReader } from '@fmis/core/tagReader'
import TagReaderButton from '@fmis/core/TagReaderButton'
import { useDb } from '@fmis/core/DbContext'
import { getCurrentUserEmail } from '@fmis/core/auth'
import { upsertRow } from '../db/write'
import { useQuery } from '../hooks/useQuery'
import { inTransaction } from '../db/transaction'
import { addSibling, assignEarTag, checkEarTag, daysSince, loadPendingOffspring, loadPendingWeights, markDied, saveWeightOnly, type PendingWeight, MARKING_DAYS, setOffspringSex, type LitterMember, type PendingOffspring } from '../lib/earTagPending'
import BreedingChoiceDialog from '../components/BreedingChoiceDialog'
import EarTagSuggestions from '../components/EarTagSuggestions'
import { undoAction } from '@fmis/core/undo'
import { loadTagStock } from '../lib/earTagStock'
import { placeTaggedYoung } from '../lib/lambToDamGroup'
import { fmtDate, localTodayIso } from '../lib/format'
import { speciesOf } from '../lib/species'
import type { Animal } from '../types'
import { errorText } from '@fmis/core/toast'
import PageTitle from '@fmis/core/PageTitle'

async function loadData(pg: PGlite, requestedId: string | null) {
  const [pending, animals, stock, weights] = await Promise.all([loadPendingOffspring(pg, requestedId), pg.query<Animal>('select * from animals where deleted_at is null'), loadTagStock(pg), loadPendingWeights(pg)])
  return { pending, animals: animals.rows, stock, weights }
}

/** Lebende Nachkommen ohne Ohrmarke (bei der Geburt als «später» erfasst) nachtragen. */
export default function EarTagPending({ moduleKey }: { moduleKey: string }) {
  const species = speciesOf(moduleKey)
  const word = species === 'sheep' ? { young: 'Lamm', youngPl: 'Lämmer', event: 'Ablammung' } : { young: 'Kalb', youngPl: 'Kälber', event: 'Abkalbung' }
  // ?lamm=<id> (Liste der letzten Geburten auf der Erfassungsseite) stellt dieses Lamm zuoberst
  const [requestedId] = useState(() => new URLSearchParams(window.location.search).get('lamm'))
  const { data } = useQuery((pg) => loadData(pg, requestedId))
  const byId = useMemo(() => new Map((data?.animals ?? []).map((a) => [a.id, a])), [data])
  const idByKey = useMemo(() => {
    const m = new Map<string, string>()
    for (const a of data?.animals ?? []) {
      const k = a.ear_tag ? animalKey(a.ear_tag) : null
      if (k) m.set(k, a.id)
    }
    return m
  }, [data])
  const [saved, setSaved] = useState<{ earTag: string; animalId: string; created: boolean; group?: string }[]>([])
  // Eingaben aller Karten: eine Marke, die eine Karte schon hat, schlägt keine andere mehr vor
  const [typed, setTyped] = useState<Record<string, string>>({})
  const today = localTodayIso()
  const pending = data?.pending ?? []
  // Lesegerät: die Lesung geht an das gewählte (sonst das oberste) Lamm
  const [activeId, setActiveId] = useState<string | null>(requestedId)
  const active = pending.find((p) => p.id === activeId) ?? pending[0]
  const [scanned, setScanned] = useState<{ id: string; earTag: string; n: number } | null>(null)
  const reader = useTagReader({
    moduleKey,
    duplicate: (read) => (saved.some((s) => animalKey(s.earTag) === read.key) ? 'eben eingetragen' : null),
    onRead: (read) => {
      if (!active) return { text: `Keine offenen ${word.youngPl}`, tone: 'error' }
      setScanned((prev) => ({ id: active.id, earTag: read.earTag, n: (prev?.n ?? 0) + 1 }))
      return `${shortEarTag(read.earTag)} → ${word.young} von ${data && byId.get(active.dam_id) ? animalText(byId.get(active.dam_id)!) : '?'}: Geschlecht prüfen, Speichern`
    },
  })

  return (
    <div className="mx-auto max-w-lg space-y-3 p-4 pb-24">
      <div className="flex items-center justify-between gap-2">
        <PageTitle icon="ohrmarke">Ohrmarken nachtragen</PageTitle>
        <Link to="../geburt" relative="path" className="min-h-11 shrink-0 content-center rounded-lg border-2 border-gray-300 bg-white px-3 text-sm font-medium text-gray-800">
          + {word.event}
        </Link>
      </div>
      <p className="text-sm text-gray-600">
        {word.youngPl}, die bei der {word.event} noch keine Ohrmarke hatten. Markierfrist {MARKING_DAYS[species]} Tage nach der Geburt.
      </p>

      {saved.length > 0 && (
        <div className="rounded-lg bg-green-50 p-3 text-sm text-green-900">
          Eingetragen:{' '}
          {saved.map((s, i) => (
            <span key={s.animalId}>
              {i > 0 && ', '}
              <AnimalTag animal={byId.get(s.animalId) ?? { ear_tag: s.earTag }} to={tierInfoPath(moduleKey, s.animalId)} name={false} className="font-medium text-brand-700" />
              {!s.created && ' (schon im Bestand, verknüpft)'}
              {s.group && ` – kommt in Gruppe «${s.group}»${species === 'sheep' ? ' der Mutter' : ''}`}
            </span>
          ))}
          <div className="mt-1 text-xs text-green-800">Die Meldung an die TVD bleibt wie bisher separat.</div>
        </div>
      )}

      {data && (
        <p className="text-sm text-gray-600">
          {data.stock.date ? (
            `Vorrat: ${data.stock.free.length} ${data.stock.free.length === 1 ? 'Marke' : 'Marken'} frei, Stand ${fmtDate(data.stock.date)}.`
          ) : (
            <>
              Vorrat noch nicht eingelesen:{' '}
              <button type="button" onClick={openImport} className="link-btn font-medium text-brand-700">
                TVD-Lagerbestand importieren
              </button>
            </>
          )}
        </p>
      )}

      {pending.length > 0 && <TagReaderButton reader={reader} hint={`Lesung geht an das markierte ${word.young}`} />}

      {data && pending.length === 0 && <p className="rounded-lg bg-white p-4 text-sm text-gray-700 shadow-sm">Keine offenen Ohrmarken. 👍</p>}

      {pending.map((p, i) => (
        <PendingCard
          nr={i + 1}
          key={p.id}
          p={p}
          weights={data?.weights.get(p.id) ?? []}
          dam={byId.get(p.dam_id)}
          idByKey={idByKey}
          moduleKey={moduleKey}
          animals={data?.animals ?? []}
          today={today}
          deadline={MARKING_DAYS[species]}
          young={word.young}
          youngPl={word.youngPl}
          free={data?.stock.free ?? []}
          slots={pending.map((x) => typed[x.id] ?? '')}
          onTagChange={(t) => setTyped((prev) => (prev[p.id] === t ? prev : { ...prev, [p.id]: t }))}
          active={reader.on && active?.id === p.id}
          onActivate={() => setActiveId(p.id)}
          scanned={scanned?.id === p.id ? scanned : null}
          onSaved={(s) => setSaved((prev) => [...prev, s])}
        />
      ))}
    </div>
  )
}

function PendingCard({
  nr,
  p,
  weights,
  dam,
  idByKey,
  moduleKey,
  animals,
  today,
  deadline,
  young,
  youngPl,
  free,
  slots,
  onTagChange,
  active,
  onActivate,
  scanned,
  onSaved,
}: {
  nr: number
  p: PendingOffspring
  /** schon gespeicherte Gewichte dieses Lamms (ohne Ohrmarke), älteste zuerst */
  weights: PendingWeight[]
  dam: Animal | undefined
  /** Tier-ID je Ohrmarken-Schlüssel (Link auf markierte Geschwister) */
  idByKey: Map<string, string>
  moduleKey: string
  animals: Animal[]
  today: string
  deadline: number
  young: string
  youngPl: string
  /** freie Marken aus dem Vorrat in Vorschlagsreihenfolge */
  free: string[]
  /** Eingaben aller Karten (Reihenfolge wie angezeigt), für die Vorschläge */
  slots: string[]
  onTagChange: (earTag: string) => void
  active: boolean
  onActivate: () => void
  scanned: { earTag: string; n: number } | null
  onSaved: (s: { earTag: string; animalId: string; created: boolean; group?: string }) => void
}) {
  const db = useDb()
  const [earTag, setEarTag] = useState('')
  const [sex, setSexState] = useState<'w' | 'm' | null>(p.sex)
  const [openBirth, setOpenBirth] = useState(false)
  // Geschlecht gilt sofort (auch ohne Ohrmarke), damit Wurf und TVD-Meldung stimmen
  const setSex = (next: 'w' | 'm') => {
    setSexState(next)
    void setOffspringSex(db, p.id, next).catch((err) => setError(errorText(err, 'Speichern fehlgeschlagen')))
  }
  const [dying, setDying] = useState(false)
  const [diedOn, setDiedOn] = useState(today)
  // Gewicht beim Ohrmarkensetzen (optional): Startgewicht für die Milchschätzung (lib/lambMilk.ts)
  const [weight, setWeight] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (scanned) setEarTag(scanned.earTag)
  }, [scanned])
  useEffect(() => onTagChange(earTag), [earTag]) // eslint-disable-line react-hooks/exhaustive-deps
  const age = daysSince(p.birth_date, today)
  const tone = age > deadline ? 'border-red-500' : age > deadline - 7 ? 'border-amber-400' : 'border-transparent'
  const check = earTag.trim() ? checkEarTag(p, earTag, animals) : null
  const input = 'w-full rounded-lg border border-gray-300 px-3 py-3 text-base'

  async function save() {
    if (!dam) return setError('Muttertier nicht gefunden.')
    if (!earTag.trim()) return setError('Ohrmarke eingeben.')
    setBusy(true)
    setError(null)
    try {
      const kg = Number(weight)
      const r = await inTransaction(db, async (tx) => {
        const res = await assignEarTag(tx, p, { earTag, sex }, dam, animals)
        if (kg > 0) {
          await upsertRow(tx, 'animal_weights', {
            id: crypto.randomUUID(),
            animal_id: res.animalId,
            offspring_id: p.id,
            weigh_date: today,
            weight_kg: Math.round(kg * 10) / 10,
            notes: 'beim Ohrmarkensetzen',
            created_by: getCurrentUserEmail(),
          })
        }
        return res
      })
      // nach der Transaktion, best effort: ein Fehler lässt die Ohrmarke bestehen
      const group = (await placeTaggedYoung(db, moduleKey, [{ animalId: r.animalId, damId: dam.id, offspringId: p.id }])).get(r.animalId)
      onSaved({ earTag, ...r, group })
    } catch (err) {
      setError(errorText(err, 'Speichern fehlgeschlagen'))
      setBusy(false)
    }
  }

  // Gewicht ohne Ohrmarke speichern; bis 1 Tag nach der Geburt gilt es als Geburtsgewicht (Datum = Geburtstag)
  async function saveWeightAlone() {
    const kg = Number(weight)
    if (!(kg > 0)) return setError('Gewicht eingeben.')
    setBusy(true)
    setError(null)
    try {
      await undoAction(`Gewicht ${young} ${nr}: ${Math.round(kg * 10) / 10} kg`, () => saveWeightOnly(db, p.id, kg, age <= 1 ? p.birth_date : today, getCurrentUserEmail()))
      setWeight('')
    } catch (err) {
      setError(errorText(err, 'Speichern fehlgeschlagen'))
    } finally {
      setBusy(false)
    }
  }

  async function died() {
    setBusy(true)
    setError(null)
    try {
      await markDied(db, p, diedOn)
    } catch (err) {
      setError(errorText(err, 'Speichern fehlgeschlagen'))
      setBusy(false)
    }
  }

  return (
    <div id={`lamm-${p.id}`} className={`scroll-mt-20 space-y-2 rounded-lg border-2 bg-white p-3 shadow-sm ${tone} ${active ? 'ring-4 ring-green-600' : ''}`} onClickCapture={onActivate} onFocusCapture={onActivate}>
      <div className="flex items-baseline justify-between gap-2">
        {dam ? (
          <span className="flex min-w-0 items-baseline gap-1.5 font-semibold text-brand-800">
            Mutter
            <AnimalTag animal={dam} to={tierInfoPath(moduleKey, dam.id)} />
            <Link to={`../tiere/${dam.id}`} relative="path" className="-my-2 inline-flex min-h-11 min-w-8 items-center justify-center" aria-label="Tierdetail der Mutter" title="Tierdetail der Mutter">
              ›
            </Link>
          </span>
        ) : (
          <span className="font-semibold text-gray-900">Mutter ?</span>
        )}
        <span className="text-right text-xs text-gray-600">
          {/* provisorische Nummer (lib/lambs.ts provisionalNr): unter ihr stehen Einträge vor der Ohrmarke */}
          <span className="mr-1 rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">prov. {provisionalNr(dam ? (dam.lauf_nr ?? shortEarTag(dam.ear_tag)) : null, p.litterIndex)}</span>
          {p.litter > 1 ? `${p.litter} ${youngPl} im Wurf${p.dead > 0 ? `, ${p.dead} tot` : ''}` : 'Einling'}
        </span>
      </div>
      <LitterList p={p} self={p.id} sex={sex} idByKey={idByKey} animals={animals} moduleKey={moduleKey} youngPl={youngPl} onError={setError} />
      <p className={`text-sm ${age > deadline ? 'font-semibold text-red-700' : age > deadline - 7 ? 'text-amber-800' : 'text-gray-700'}`}>
        geboren {fmtDate(p.birth_date)} · {age} {age === 1 ? 'Tag' : 'Tage'} alt
        {age > deadline ? ` – Markierfrist (${deadline} T.) überschritten` : age > deadline - 7 ? ` – Frist in ${deadline - age} T.` : ''}
      </p>
      <div className="flex gap-2">
        {(['w', 'm'] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSex(s)}
            className={`flex-1 rounded-lg py-2.5 text-base ${sex === s ? 'bg-brand-700 text-white' : 'bg-gray-100 text-gray-700'}`}
          >
            {s === 'w' ? '♀ weiblich' : '♂ männlich'}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          value={earTag}
          onChange={(e) => setEarTag(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
          placeholder="Ohrmarke"
          aria-label={`Ohrmarke ${young} ${nr}`}
          inputMode="numeric"
          autoComplete="off"
          className={input}
        />
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || !earTag.trim() || (check != null && 'error' in check)}
          className="shrink-0 rounded-lg bg-brand-700 px-4 text-base font-semibold text-white disabled:opacity-50"
        >
          Speichern
        </button>
      </div>
      <div className="flex items-center gap-2 text-sm text-gray-700">
        <span className="shrink-0">Gewicht kg</span>
        <input value={weight} onChange={(e) => setWeight(e.target.value.replace(',', '.'))} inputMode="decimal" placeholder="z.B. 4.8" aria-label={`Gewicht ${young} ${nr}`} className="min-h-11 w-20 rounded-lg border border-gray-300 px-2 text-right" />
        <button type="button" onClick={() => void saveWeightAlone()} disabled={busy || !(Number(weight) > 0)} className="min-h-11 min-w-0 flex-1 rounded-lg border-2 border-brand-700 px-2 text-sm font-semibold text-brand-700 disabled:opacity-50" title="Gewicht ohne Ohrmarke speichern; die Marke kann später folgen">
          nur Gewicht speichern
        </button>
      </div>
      {weights.length > 0 && (
        <p className="text-sm text-gray-800">
          {weights.map((w, i) => (
            <span key={i}>
              {i > 0 && ' · '}
              {w.date === p.birth_date ? 'Geburtsgewicht' : 'Gewicht'} {w.kg} kg{w.date === p.birth_date ? '' : ` am ${fmtDate(w.date)}`}
            </span>
          ))}
        </p>
      )}
      <EarTagSuggestions free={free} slots={slots} index={nr - 1} value={earTag} onPick={setEarTag} label={`${young} ${nr}`} />
      {check && 'error' in check && <p className="text-sm text-red-600">{check.error}</p>}
      {check && 'existing' in check && check.existing && (
        <p className="text-sm text-gray-700">Schon im Bestand (z.B. aus dem TVD-Import) – wird mit dieser {young === 'Lamm' ? 'Ablammung' : 'Abkalbung'} verknüpft.</p>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {dying ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-gray-50 p-2 text-sm">
          <label className="flex items-center gap-2">
            verendet am
            <input type="date" value={diedOn} min={p.birth_date} max={today} onChange={(e) => setDiedOn(e.target.value)} className="rounded-lg border border-gray-300 px-2 py-2" />
          </label>
          <button type="button" onClick={() => void died()} disabled={busy} className="min-h-11 rounded-lg bg-gray-700 px-3 font-semibold text-white">
            Bestätigen
          </button>
          <button type="button" onClick={() => setDying(false)} className="min-h-11 px-2 text-gray-700">
            Abbrechen
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setDying(true)} className="link-btn text-sm text-gray-600 underline">
          † vor dem Markieren verendet
        </button>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 text-sm">
        <button type="button" onClick={() => setOpenBirth(true)} className="link-btn font-medium text-brand-700">
          Wurf: Eltern, Verluste, Entscheid ›
        </button>
        <button
          type="button"
          onClick={() => void undoAction(`Geschwister zum Wurf von ${dam ? animalText(dam) : '?'} nachgetragen`, () => addSibling(db, p.birth_id, null)).catch((err) => setError(errorText(err, 'Speichern fehlgeschlagen')))}
          className="link-btn text-gray-700"
          title={`Ein bei der Geburt vergessenes ${young} nachtragen: erscheint als eigene Karte`}
        >
          + Geschwister nachtragen
        </button>
      </div>
      {openBirth && <BreedingChoiceDialog moduleKey={moduleKey} births={[{ birthId: p.birth_id }]} title="Wurf: Eltern und Zuchtauswahl" onClose={() => setOpenBirth(false)} />}
    </div>
  )
}

/** Der ganze Wurf: markierte Geschwister verlinkt (Tier-Info), offene springen zu ihrer Karte, bei toten lässt
 * sich das Geschlecht antippen (♀ → ♂ → ?). Dieses Tier steht fett. */
function LitterList({ p, self, sex, idByKey, animals, moduleKey, youngPl, onError }: { p: PendingOffspring; self: string; sex: 'w' | 'm' | null; idByKey: Map<string, string>; animals: Animal[]; moduleKey: string; youngPl: string; onError: (t: string) => void }) {
  const db = useDb()
  if (p.members.length <= 1) return null
  const sym = (s: 'w' | 'm' | null) => (s === 'w' ? '♀' : s === 'm' ? '♂' : '?')
  const cycle = (m: LitterMember) => {
    const next = m.sex === 'w' ? 'm' : m.sex === 'm' ? null : 'w'
    void setOffspringSex(db, m.id, next).catch((err) => onError(errorText(err, 'Speichern fehlgeschlagen')))
  }
  return (
    <ul className="flex flex-wrap gap-1.5 text-xs" aria-label={`Wurf: ${p.members.length} ${youngPl}`}>
      {p.members.map((m) => {
        const isSelf = m.id === self
        const s = isSelf ? sex : m.sex
        const key = m.ear_tag ? animalKey(m.ear_tag) : null
        const animalId = key ? idByKey.get(key) : undefined
        const cls = `inline-flex min-h-9 items-center gap-1 rounded-full border px-2.5 ${isSelf ? 'border-brand-700 bg-brand-50 font-semibold text-brand-900' : m.death ? 'border-gray-300 bg-gray-50 text-gray-600' : 'border-gray-300 bg-white text-gray-800'}`
        return (
          <li key={m.id}>
            {isSelf ? (
              <span className={cls}>{sym(s)} dieses</span>
            ) : m.ear_tag ? (
              <span className={cls}>
                {sym(s)}{' '}
                <AnimalTag animal={{ ear_tag: m.ear_tag, lauf_nr: animals.find((a) => a.id === animalId)?.lauf_nr }} to={animalId ? tierInfoPath(moduleKey, animalId) : null} name={false} className="text-brand-700" />
              </span>
            ) : m.pending ? (
              <a href={`#lamm-${m.id}`} className={`${cls} text-amber-900`} title="Zur Karte dieses Geschwisters">
                {sym(s)} 🏷️ offen ↓
              </a>
            ) : (
              <button type="button" onClick={() => cycle(m)} className={cls} title={`${m.death}: Geschlecht antippen zum Ändern`}>
                {sym(s)}† {m.death}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

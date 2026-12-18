import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDb } from '@fmis/core/DbContext'
import { animalKey } from '@fmis/core/earTag'
import AnimalTag, { TvdNr } from '@fmis/core/AnimalTag'
import { tierInfoPath } from '../lib/animalLinks'
import { errorText, notifyError, notifySuccess } from '@fmis/core/toast'
import { useJumpTo } from '../hooks/useJumpTo'
import { useQuery } from '../hooks/useQuery'
import { fmtDate, localTodayIso } from '../lib/format'
import { speciesOf, speciesTerms } from '../lib/species'
import { STALL_RULES_SPEC } from '../lib/stallRules'
import { useHerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { useCalcSet } from '../hooks/useCalcSet'
import MovementReports from '../components/MovementReports'
import { ageDays, deadlineDays, deadlineTone, lambDetails, lambState, lambTabText, loadTvdBirths, markReported, reportable, toCsv, toTabText, tvdColumns, type TvdBirth } from '../lib/tvdBirths'
import type { Species } from '../lib/fertility'
import PageTitle from '@fmis/core/PageTitle'

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    notifySuccess(`${what} kopiert`)
  } catch {
    notifyError('Kopieren nicht möglich (Browser-Berechtigung)')
  }
}

type StockAnimal = { id: string; ear_tag: string; lauf_nr: string | null; name: string | null }

const TONE = { over: 'border-red-500', soon: 'border-amber-400', ok: 'border-transparent' } as const

/** Geburtsmeldungen an die TVD vorbereiten: je Nachkomme die Angaben für das Agate-Portal, zum Kopieren oder als CSV,
 * dazu Abhaken nach dem Melden. FMIS sendet nichts an die TVD. */
export default function TvdBirths({ moduleKey }: { moduleKey: string }) {
  const species = speciesOf(moduleKey)
  const terms = speciesTerms(moduleKey)
  const young = species === 'sheep' ? 'Lamm' : 'Kalb'
  const youngPl = species === 'sheep' ? 'Lämmer' : 'Kälber'
  const db = useDb()
  const today = localTodayIso()
  const deadline = deadlineDays(species)
  const [tab, setTab] = useState<'offen' | 'gemeldet'>('offen')
  // gemeldete der letzten 120 Tage, ältere auf Wunsch (je ein Jahr mehr)
  const [days, setDays] = useState(120)
  // Stall-Regel «gewählter Vater gilt als belegt»: Grundwert der Tierart (lib/stallRules.ts)
  const sireCounts = useCalcSet(STALL_RULES_SPEC, moduleKey, species, useHerdCalc()).base.vaterGewaehlt === 1
  const { data } = useQuery((pg) => loadTvdBirths(pg, addDays(today, -days), species, sireCounts), [days, sireCounts])
  // Tiere im Bestand nach Ohrmarken-Schlüssel (Laufnummer, Name, Link zur Tier-Info; die Meldedaten führen sie nicht)
  const { data: stockRows } = useQuery(async (pg) => (await pg.query<StockAnimal>('select id, ear_tag, lauf_nr, name from animals where deleted_at is null')).rows)
  const stock = useMemo(() => new Map((stockRows ?? []).map((a) => [animalKey(a.ear_tag), a])), [stockRows])
  // #abgaenge (Begleitdokument, Pendenz «Abgang melden»): React Router springt nicht selbst
  useJumpTo(!!data)

  const { open, done } = useMemo(() => {
    const all = data ?? []
    return {
      open: all.filter((b) => b.offspring.some((l) => ['offen', 'ohne_marke'].includes(lambState(l)))),
      done: all.filter((b) => !b.offspring.some((l) => ['offen', 'ohne_marke'].includes(lambState(l)))),
    }
  }, [data])
  const ready = open.reduce((n, b) => n + reportable(b).length, 0)

  async function mark(ids: string[], date: string | null) {
    try {
      await markReported(db, ids, date)
      notifySuccess(date ? 'Als gemeldet abgehakt' : 'Markierung zurückgenommen')
    } catch (e) {
      notifyError(errorText(e, 'Speichern fehlgeschlagen'))
    }
  }

  const list = tab === 'offen' ? open : done
  return (
    <div className="mx-auto max-w-2xl space-y-3 p-4 pb-24">
      <div className="flex items-center justify-between gap-2">
        <PageTitle icon="tvd">TVD-Geburtsmeldungen</PageTitle>
        <Link to="../geburt" relative="path" className="min-h-11 shrink-0 content-center rounded-lg border-2 border-gray-300 bg-white px-3 text-sm font-medium text-gray-800">
          + {terms.calving}
        </Link>
      </div>
      <p className="text-sm text-gray-600">
        FMIS meldet nicht selbst an die TVD. Hier stehen die Angaben je {young} für die Meldung im Agate-Portal (Neue Meldung → Geburtsmeldung). Danach «Gemeldet» abhaken. Frist {deadline} Tage nach der Geburt.{' '}
        {species === 'sheep'
          ? 'Rasse wie im Bestand erfasst; Farbe, Geburtsgewicht und Schwanzlänge wie bei der Geburt erfasst (Farbe ohne Eintrag: weiss). Was fehlt, ergänzt du im Portal.'
          : 'Rasse wie im Bestand erfasst; Farbe und Abzeichen trägst du im Portal ein.'}
      </p>

      <MovementReports moduleKey={moduleKey} />

      <div className="flex gap-2" role="tablist">
        {(
          [
            ['offen', `Offen (${open.length})`],
            ['gemeldet', `Gemeldet (${done.length})`],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`min-h-11 rounded-lg px-4 text-sm font-medium ${tab === k ? 'bg-brand-700 text-white' : 'border border-gray-300 bg-white text-gray-800'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'offen' && ready > 0 && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void copy(toTabText(open, species), `${ready} Zeilen`)} className="min-h-11 rounded-lg border-2 border-brand-700 bg-white px-3 text-sm font-medium text-brand-800">
            Alle offenen kopieren ({ready})
          </button>
          <button type="button" onClick={() => download(`TVD-Geburten-${today}.csv`, toCsv(open, species))} className="min-h-11 rounded-lg border-2 border-gray-300 bg-white px-3 text-sm font-medium text-gray-800">
            CSV herunterladen
          </button>
        </div>
      )}

      {data && list.length === 0 && (
        <p className="rounded-lg bg-white p-4 text-sm text-gray-700 shadow-sm">{tab === 'offen' ? 'Nichts zu melden. 👍' : 'Noch nichts als gemeldet abgehakt.'}</p>
      )}

      {list.map((b) => (
        <BirthCard key={b.id} b={b} species={species} moduleKey={moduleKey} stock={stock} today={today} deadline={deadline} young={young} youngPl={youngPl} onMark={mark} />
      ))}
      {tab === 'gemeldet' && data && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
          <span>Gemeldete der letzten {days} Tage</span>
          <button type="button" onClick={() => setDays((d) => d + 365)} className="min-h-11 rounded-lg border-2 border-gray-300 bg-white px-3 font-medium text-gray-800">
            Ältere laden
          </button>
        </div>
      )}
      <p className="text-xs text-gray-500">
        Es erscheinen nur {terms.calving}en, die hier in FMIS erfasst wurden (nicht der Herdebuch-Import), der letzten {days} Tage und alles, was noch offen ist. Spalten der Kopie: {tvdColumns(species).join(', ')}.
      </p>
    </div>
  )
}

function BirthCard({
  b,
  species,
  moduleKey,
  stock,
  today,
  deadline,
  young,
  youngPl,
  onMark,
}: {
  b: TvdBirth
  species: Species
  moduleKey: string
  stock: Map<string | null, StockAnimal>
  today: string
  deadline: number
  young: string
  youngPl: string
  onMark: (ids: string[], date: string | null) => Promise<void>
}) {
  const age = ageDays(b.birth_date, today)
  const dam = b.dam_ear_tag ? stock.get(animalKey(b.dam_ear_tag)) : undefined
  const sire = b.sire ? stock.get(animalKey(b.sire)) : undefined
  const link = (a: StockAnimal | undefined) => (a ? tierInfoPath(moduleKey, a.id) : null)
  const ready = reportable(b)
  const reportedIds = b.offspring.filter((l) => lambState(l) === 'gemeldet').map((l) => l.id)
  const noTag = b.offspring.filter((l) => lambState(l) === 'ohne_marke').length
  const tone = ready.length > 0 ? TONE[deadlineTone(age, deadline)] : 'border-transparent'
  return (
    <div className={`space-y-2 rounded-lg border-2 bg-white p-3 shadow-sm ${tone}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold text-gray-900">
          {fmtDate(b.birth_date)} · Mutter{' '}
          <AnimalTag animal={{ ear_tag: b.dam_ear_tag, lauf_nr: b.dam_lauf_nr, name: b.dam_name }} to={link(dam)} fallback="unbekannt" className="align-bottom" />
        </span>
        <span className="text-xs text-gray-600">
          {b.litter > 1 ? `${b.litter} ${youngPl} im Wurf` : 'Einling'} · Vater {b.sire ? <TvdNr earTag={b.sire} to={link(sire)} className="text-gray-800" /> : 'unbekannt'}
          {b.sireDoubt && (
            <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900" title="Keine passende Belegung zur Tragzeit erfasst: Vater wird als «unbekannt» gemeldet">
              ⚠ Vater unklar, wird als «unbekannt» gemeldet
            </span>
          )}
        </span>
      </div>
      {ready.length > 0 && (
        <p className={`text-xs ${age > deadline ? 'font-semibold text-red-700' : 'text-gray-600'}`}>
          {age > deadline ? `Frist überschritten (${age} Tage seit der Geburt)` : `Tag ${age} von ${deadline}`}
        </p>
      )}
      <ul className="divide-y divide-gray-100 text-sm">
        {b.offspring.map((l) => {
          const st = lambState(l)
          return (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <span className="text-gray-900">
                {l.ear_tag ? (
                  <AnimalTag animal={{ ear_tag: l.ear_tag, lauf_nr: stock.get(animalKey(l.ear_tag))?.lauf_nr, name: stock.get(animalKey(l.ear_tag))?.name }} to={link(stock.get(animalKey(l.ear_tag)))} className="align-bottom" />
                ) : (
                  `${young} ohne Ohrmarke`
                )}{' '}
                · {l.sex === 'w' ? '♀' : l.sex === 'm' ? '♂' : '?'}
                {l.breed && <span className="ml-1 text-xs text-gray-600">{l.breed}</span>}
                {lambDetails(l, species) && <span className="ml-1 text-xs text-gray-600">· {lambDetails(l, species)}</span>}
                {l.stillborn && <span className="ml-1 rounded bg-gray-200 px-1.5 text-xs">Totgeburt</span>}
              </span>
              <span className="text-xs text-gray-600">
                {st === 'gemeldet' && `gemeldet ${fmtDate(l.reportedOn)}`}
                {st === 'ohne_marke' && (
                  <Link to="../ohrmarken" relative="path" className="-my-3.5 inline-flex min-h-11 items-center font-medium text-brand-700">
                    Ohrmarke nachtragen →
                  </Link>
                )}
                {st === 'nicht_noetig' && 'vor der Ohrmarke verendet, meist keine Meldung'}
                {st === 'offen' && (
                  <button type="button" onClick={() => void copy(lambTabText(b, l, species), 'Zeile')} className="min-h-11 rounded border border-gray-300 px-2 text-gray-800">
                    Zeile kopieren
                  </button>
                )}
              </span>
            </li>
          )
        })}
      </ul>
      {noTag > 0 && ready.length > 0 && <p className="text-xs text-amber-800">{noTag} {noTag === 1 ? young : youngPl} ohne Ohrmarke: erst nach dem Nachtragen meldbar.</p>}
      <div className="flex flex-wrap gap-2">
        {ready.length > 0 && (
          <>
            <button type="button" onClick={() => void copy(toTabText([b], species), `${ready.length} ${ready.length === 1 ? 'Zeile' : 'Zeilen'}`)} className="min-h-11 rounded-lg border-2 border-gray-300 bg-white px-3 text-sm font-medium text-gray-800">
              Wurf kopieren
            </button>
            <button type="button" onClick={() => void onMark(ready.map((l) => l.id), today)} className="min-h-11 rounded-lg bg-brand-700 px-3 text-sm font-medium text-white">
              Als gemeldet abhaken
            </button>
          </>
        )}
        {ready.length === 0 && reportedIds.length > 0 && (
          <button type="button" onClick={() => void onMark(reportedIds, null)} className="min-h-11 rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-700">
            Abhaken zurücknehmen
          </button>
        )}
      </div>
    </div>
  )
}

// Parzellen-Steckbrief (Etappe 2, B): «Was lief hier?» in zwei Tipps. Kennzahlen des Jahres, Jahresband, Verlauf; von
// hier zum Tag, ins Raster, auf die Karte oder zum Bearbeiten. Eigene Seite (/parzelle/:id) und am breiten Bildschirm
// rechts neben der Parzellenliste (Skizze B6); dort der Verlauf als Tabelle, sortierbar und druckbar.
import { useState } from 'react'
import { Link, useNavigate } from '../fmis/router'
import { Stern } from './Finder'
import { useGemeinsamerTag } from './Ansicht'
import { Feld, Legende } from './Jahresband'
import ParzelleBearbeiten from './ParzelleBearbeiten'
import Maske, { MASKEN_TITEL, type MaskenArt } from './Masken'
import { RueckgaengigToast } from './KuerzelLeiste'
import { db } from '../db/db'
import { useQuery } from '../hooks/useQuery'
import { useBreit } from '../hooks/useBreit'
import { gemeinsamerTagSetzen, montag } from '../lib/ansicht'
import { fmtDate, fmtNum, fmtSpanne, PARCEL_CATEGORY_LABEL, todayIso } from '../lib/format'
import { jahresband, vorTagen } from '../lib/jahresband'
import { loadJournalRows, verlaufSortieren, zusammenfassen, type Sortierung } from '../lib/journal'
import { useRegen } from '../hooks/useRegen'
import { fmtRegen, regenAusStore, REGEN_QUELLE } from '../lib/regen'

export default function Steckbrief({ id, eingebettet = false, onKarte }: { id: string | undefined; eingebettet?: boolean; onKarte?: () => void }) {
  const navigate = useNavigate()
  const tag = useGemeinsamerTag()
  const breit = useBreit()
  const tabelle = eingebettet || breit
  const [bearbeiten, setBearbeiten] = useState(false)
  const [maske, setMaske] = useState<MaskenArt | null>(null)
  const [sortierung, setSortierung] = useState<Sortierung>({ nach: 'datum', ab: true })
  const [toast, setToast] = useState<{ text: string; rueck: () => void; n: number } | null>(null)
  const { data } = useQuery(
    (s) => {
      const p = s.get('parcels', id)
      if (!p) return null
      const band = jahresband(s, p.season_year, [p])
      // aufeinanderfolgende Tage gleicher Nutzung als eine Zeile (Befund R21)
      const verlauf = zusammenfassen(loadJournalRows(s, p.season_year).rows.filter((r) => r.parcel.id === p.id))
      // Regen (für den ganzen Betrieb): seit der letzten Nutzung bzw. Düngung, und nach jeder Düngung im Verlauf
      const regen = regenAusStore(s)
      return { p, band, verlauf, regen }
    },
    [id],
  )
  useRegen(data?.p.season_year ?? new Date().getFullYear())
  if (!data) {
    return (
      <div className="p-4 text-sm text-gray-600">
        Parzelle nicht gefunden. <Link to="/parzellen" className="text-brand-700 underline">Zu den Parzellen</Link>
      </div>
    )
  }
  const { p, band, verlauf, regen } = data
  const heute = todayIso()
  const regenSeit = (d: string | undefined) => (regen && d ? <span className="font-normal text-gray-600"> · Regen seither: {regen.nach(d, heute)}</span> : null)
  const regenNachGabe = (d: string) => {
    if (!regen) return null
    const am = regen.am(d)
    return `Regen ${am != null ? `${fmtRegen(am)} mm` : '–'} am Tag, ${regen.nach(d, regen.plus(d, 3))} in den 3 Tagen danach`
  }
  const k = band.kennzahlen.get(p.id)!
  const wochen = band.baender.get(p.id) ?? []
  const aktuell = band.wochen.indexOf(montag(tag))
  const heuteW = band.wochen.indexOf(montag(todayIso()))
  const spalten = { gridTemplateColumns: `repeat(${band.wochen.length}, minmax(0, 1fr))` }
  const zumTag = (d: string) => {
    gemeinsamerTagSetzen(d)
    navigate(`/tag/${d}`)
  }
  const zahlen: [string, string][] = [
    ['Nutzungen', String(k.nutzungen)],
    ['Schnitte', String(k.schnitte)],
    ['Weidetage', String(k.weidetage)],
    ['Düngungen', String(k.duengungen)],
    ['N gesamt', k.n_kg_ha != null ? `${fmtNum(k.n_kg_ha, 0)} kg/ha` : '–'],
  ]
  const Titel = eingebettet ? 'h2' : 'h1'
  const sortiert = verlaufSortieren(verlauf, sortierung)
  const kopf = (nach: Sortierung['nach'], text: string) => {
    const an = sortierung.nach === nach
    return (
      <th className="px-2 py-1 font-semibold" aria-sort={an ? (sortierung.ab ? 'descending' : 'ascending') : 'none'}>
        <button
          type="button"
          className="inline-flex min-h-8 items-center gap-1 hover:text-brand-800 print:min-h-0"
          onClick={() => setSortierung((s) => (s.nach === nach ? { nach, ab: !s.ab } : { nach, ab: nach === 'datum' }))}
        >
          {text}
          <span aria-hidden className={an ? '' : 'text-gray-300 print:hidden'}>
            {an && !sortierung.ab ? '▲' : '▼'}
          </span>
        </button>
      </th>
    )
  }

  return (
    <div className={eingebettet ? 'space-y-3' : 'mx-auto max-w-3xl space-y-3 p-3'} data-testid="steckbrief" data-parzelle={p.name}>
      <div className="flex items-start gap-2">
        {!eingebettet && (
          <button type="button" className="btn h-11 w-11 shrink-0 p-0 text-lg print:hidden" aria-label="Zurück" onClick={() => navigate(-1)}>
            ‹
          </button>
        )}
        <div className="min-w-0 flex-1">
          <Titel className="text-lg font-bold leading-tight text-gray-800 sm:text-xl">{p.name}</Titel>
          <p className="text-xs text-gray-600">
            {[p.area_a != null ? `${fmtNum(p.area_a, 0)} a` : null, p.kultur_name_de, PARCEL_CATEGORY_LABEL[p.category], p.season_year].filter(Boolean).join(' · ')}
          </p>
          {p.name_import && <p className="text-xs text-gray-500">Name im Import: {p.name_import}</p>}
        </div>
        <span className="print:hidden">
          <Stern parcel={p} gross />
        </span>
      </div>

      <section className="card p-3 print:shadow-none print:ring-1 print:ring-gray-300" aria-label="Kennzahlen">
        <dl className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {zahlen.map(([t, v]) => (
            <div key={t}>
              <dt className="text-xs text-gray-600">{t}</dt>
              <dd className="text-base font-semibold text-gray-800">{v}</dd>
            </div>
          ))}
        </dl>
        <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
          <div>
            <dt className="inline text-gray-600">Zuletzt genutzt: </dt>
            <dd className="inline font-medium text-gray-800" data-testid="zuletzt-genutzt">
              {k.letzteNutzung ? `${k.letzteNutzung.text}, ${fmtDate(k.letzteNutzung.datum)} (${vorTagen(k.letzteNutzung.datum)})` : '–'}
              {regenSeit(k.letzteNutzung?.datum)}
            </dd>
          </div>
          <div>
            <dt className="inline text-gray-600">Zuletzt gedüngt: </dt>
            <dd className="inline font-medium text-gray-800" data-testid="zuletzt-geduengt">
              {k.letzteDuengung ? `${k.letzteDuengung.text}, ${fmtDate(k.letzteDuengung.datum)} (${vorTagen(k.letzteDuengung.datum)})` : '–'}
              {regenSeit(k.letzteDuengung?.datum)}
            </dd>
          </div>
        </dl>
        {regen && (
          <p className="mt-1 text-xs text-gray-500">
            Regen für den ganzen Betrieb: {REGEN_QUELLE}; von Hand eingetragene Tage (Tagesmeldung) gehen vor.
          </p>
        )}
      </section>

      <section className="card space-y-1 p-3 print:shadow-none print:ring-1 print:ring-gray-300" aria-label="Jahresband">
        <h2 className="text-sm font-semibold text-gray-700">Jahr {p.season_year}</h2>
        <div
          className="grid h-8"
          style={spalten}
          aria-hidden
          onClick={(e) => {
            const i = Number((e.target as HTMLElement).closest<HTMLElement>('[data-w]')?.dataset.w)
            const d = Number.isInteger(i) ? (wochen[i]?.ersterTag ?? band.wochen[i]) : null
            if (d) zumTag(d)
          }}
        >
          {wochen.map((w, i) => (
            <Feld key={i} w={w} i={i} aktuell={i === aktuell} heute={i === heuteW} />
          ))}
        </div>
        <div className="print:hidden">
          <Legende />
        </div>
      </section>

      <section className="card p-3 print:hidden" aria-label="Eintragen">
        <h2 className="mb-2 text-sm font-semibold text-gray-700">Eintragen auf {p.name}</h2>
        <div className="grid grid-cols-4 gap-2">
          {(['weide', 'schnitt', 'duengen', 'pflege'] as MaskenArt[]).map((a) => (
            <button key={a} type="button" className="btn min-h-11 px-1 text-sm" onClick={() => setMaske(a)} data-steckbrief-maske={a}>
              {MASKEN_TITEL[a]}
            </button>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap gap-2 print:hidden">
        <Link className="btn" to="/raster" onClick={() => verlauf[0] && gemeinsamerTagSetzen(verlauf[0].bis ?? verlauf[0].date)}>
          📅 In der Übersicht
        </Link>
        {onKarte ? (
          <button type="button" className="btn" onClick={onKarte}>
            🗺️ Karte
          </button>
        ) : (
          <Link className="btn" to={`/karte?parzelle=${p.id}`}>
            🗺️ Karte
          </Link>
        )}
        <Link className="btn" to={`/liste?parzelle=${p.id}`}>
          📋 Journal als Liste
        </Link>
        <button type="button" className="btn" onClick={() => setBearbeiten(true)} data-testid="steckbrief-bearbeiten">
          ✏️ Bearbeiten
        </button>
        <button type="button" className="btn" onClick={() => window.print()} title="Steckbrief mit Verlauf drucken (A4)">
          🖨 Parzellenblatt
        </button>
      </div>

      <section className="card p-3 print:shadow-none print:ring-1 print:ring-gray-300" aria-label="Verlauf">
        <h2 className="mb-1 text-sm font-semibold text-gray-700">
          Verlauf {p.season_year}
          {verlauf.length > 0 && <span className="font-normal text-gray-600"> · {verlauf.length} {verlauf.length === 1 ? 'Zeile' : 'Zeilen'}</span>}
        </h2>
        {verlauf.length === 0 ? (
          <p className="text-sm text-gray-600">Noch keine Einträge.</p>
        ) : tabelle ? (
          <table className="w-full text-sm" data-testid="verlauf-tabelle">
            <thead>
              <tr className="border-b text-left text-xs text-gray-600">
                {kopf('datum', 'Datum')}
                {kopf('was', 'Was')}
                <th className="px-2 py-1 font-semibold">Einzelheiten</th>
                {regen && <th className="px-2 py-1 font-semibold">Regen nach Düngung</th>}
              </tr>
            </thead>
            <tbody>
              {sortiert.map((r) => (
                <tr
                  key={`${r.kind}-${r.id}`}
                  className="cursor-pointer border-b align-top last:border-b-0 hover:bg-brand-50"
                  onClick={() => zumTag(r.bis ?? r.date)}
                  title="Zum Tag"
                >
                  <td className="whitespace-nowrap px-2 py-1.5 text-gray-600">
                    <button type="button" className="text-left hover:underline" onClick={(e) => (e.stopPropagation(), zumTag(r.bis ?? r.date))}>
                      {fmtSpanne(r.date, r.bis)}
                    </button>
                  </td>
                  <td className="px-2 py-1.5 font-medium text-gray-800">
                    {r.kind === 'duengung' ? '▲ ' : ''}
                    {r.summary}
                    {r.tage ? <span className="font-normal text-gray-600"> ({r.tage} Tage)</span> : null}
                  </td>
                  <td className="px-2 py-1.5 text-xs text-gray-600">{r.detail ?? ''}</td>
                  {regen && (
                    <td className="px-2 py-1.5 text-xs text-sky-800" data-testid={r.kind === 'duengung' ? 'regen-verlauf' : undefined}>
                      {r.kind === 'duengung' ? regenNachGabe(r.date) : ''}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <ul className="divide-y">
            {verlauf.map((r) => (
              <li key={`${r.kind}-${r.id}`}>
                <button type="button" className="flex min-h-11 w-full items-baseline gap-3 py-1.5 text-left text-sm hover:bg-brand-50" onClick={() => zumTag(r.bis ?? r.date)}>
                  <span className="w-24 shrink-0 text-gray-600">{fmtSpanne(r.date, r.bis)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="font-medium text-gray-800">
                      {r.kind === 'duengung' ? '▲ ' : ''}
                      {r.summary}
                    {r.tage ? <span className="font-normal text-gray-600"> ({r.tage} Tage)</span> : null}
                    </span>
                    {r.detail && <span className="block truncate text-xs text-gray-600">{r.detail}</span>}
                    {r.kind === 'duengung' && regen && (
                      <span className="block text-xs text-sky-800" data-testid="regen-verlauf">
                        {regenNachGabe(r.date)}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {maske && (
        <Maske
          art={maske}
          datum={tag}
          parcels={db().rows('parcels').filter((x) => x.season_year === p.season_year)}
          vorwahl={[p]}
          onClose={() => setMaske(null)}
          onErfasst={(text, rueck) => setToast((t) => ({ text, rueck, n: (t?.n ?? 0) + 1 }))}
        />
      )}
      {toast && (
        <RueckgaengigToast
          key={toast.n}
          text={toast.text}
          onWeg={() => setToast(null)}
          onRueckgaengig={() => {
            toast.rueck()
            setToast(null)
          }}
        />
      )}
      {bearbeiten && <ParzelleBearbeiten parcel={p} year={p.season_year} onClose={() => setBearbeiten(false)} />}
    </div>
  )
}

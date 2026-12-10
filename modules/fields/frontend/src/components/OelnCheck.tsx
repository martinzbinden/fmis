import { useState } from 'react'
import { KIP_RICHTLINIEN, type YearCheck } from '../lib/rotationRules'

const ha = (x: number) => x.toLocaleString('de-CH', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

const badge = (applies: boolean, ok: boolean) =>
  `shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${!applies ? 'bg-gray-100 text-gray-600' : ok ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`

/** ÖLN-Fruchtfolge je Betrieb und Jahr nach KIP (lib/rotationRules.ts): Variante 2 (Anzahl
 * Kulturen, Höchstanteile) und ob Variante 1 (Anbaupausen aller Parzellen) eingehalten ist.
 * Standardmässig nur das gewählte Jahr, ausgeklappt; «alle Jahre» zeigt die ganze Liste.
 * Jahre mit geplanten Kulturen sind mitgerechnet, deklarierte Jahre (Import aus GELAN) mit 🔒. */
export default function OelnCheck({
  farms,
  year,
  plannedYears,
  lockedYears,
  parcelName,
}: {
  farms: { id: string; name: string; checks: YearCheck[] }[]
  /** gewähltes Jahr der Seite */
  year: number | null
  /** Jahre mit Planung je Betrieb, `${farm_id}|${jahr}` */
  plannedYears: Set<string>
  /** deklarierte Jahre je Betrieb, `${farm_id}|${jahr}` (lib/rotationYears.ts) */
  lockedYears: Set<string>
  /** Anzeigename einer Parzelle für die Pausen-Hinweise */
  parcelName: (lineageId: string) => string
}) {
  const [showAll, setShowAll] = useState(false)
  const [openYear, setOpenYear] = useState<string | null>(null)
  // im Einzeljahr ausgeklappt; zugeklappt bleibt nur das zugeklappte Jahr
  const [closedSingle, setClosedSingle] = useState<string | null>(null)
  if (farms.every((f) => f.checks.length === 0)) return null
  const single = !showAll && year != null
  return (
    <details className="rounded-lg bg-white shadow-sm" open>
      <summary className="min-h-11 cursor-pointer select-none px-3 py-3 text-sm font-semibold text-gray-700">ÖLN-Fruchtfolge {single ? year : 'je Jahr'}</summary>
      <div className="space-y-3 border-t px-3 py-2">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-pressed={showAll}
            className={`min-h-11 rounded-lg border px-3 text-xs font-medium ${showAll ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-300 text-gray-700'}`}
          >
            alle Jahre
          </button>
        </div>
        {farms.map((f) => (
          <div key={f.id}>
            {farms.length > 1 && <div className="mb-1 text-sm font-semibold text-gray-800">{f.name}</div>}
            {single && !f.checks.some((c) => c.jahr === year) && <p className="py-1 text-xs text-gray-500">{year}: keine Ackerfläche erfasst.</p>}
            <ul className="divide-y text-sm">
              {f.checks.filter((c) => !single || c.jahr === year).map((c) => {
                const key = `${f.id}|${c.jahr}`
                // unter 3 ha offener Ackerfläche gelten die Regeln nicht
                const bad = c.applies ? c.shares.filter((s) => !s.ok) : []
                const open = single ? closedSingle !== key : openYear === key
                const toggle = () => (single ? setClosedSingle(open ? key : null) : setOpenYear(open ? null : key))
                return (
                  <li key={c.jahr}>
                    <button type="button" onClick={toggle} className="flex min-h-11 w-full items-center gap-2 py-1 text-left" aria-expanded={open}>
                      <span className="w-14 shrink-0 font-medium text-gray-800">
                        {c.jahr}
                        {lockedYears.has(key) ? (
                          <span className="ml-1" title="deklariert, Import aus GELAN" aria-label="deklariert, Import aus GELAN">
                            🔒
                          </span>
                        ) : (
                          plannedYears.has(key) && <span className="block text-[10px] font-normal text-gray-500">mit Plan</span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1 text-xs text-gray-600">
                        {ha(c.openHa)} ha offen · {ha(c.arableHa)} ha Acker · {c.cultures} {c.cultures === 1 ? 'Kultur' : 'Kulturen'}
                        {bad.length > 0 && <span className="block text-red-700">{bad.map((b) => `${b.rule.label} ${b.pct} % (max. ${b.maxPct} %)`).join(' · ')}</span>}
                        {c.applies && !c.culturesOk && <span className="block text-red-700">weniger als 4 Kulturen</span>}
                        {c.applies && c.v1Hints.length > 0 && (
                          <span className="block text-amber-800">
                            {c.v1Hints.length} {c.v1Hints.length === 1 ? 'Anbaupause' : 'Anbaupausen'} nicht eingehalten
                          </span>
                        )}
                      </span>
                      {!c.applies ? (
                        <span className={badge(false, true)}>unter 3 ha</span>
                      ) : (
                        <span className="flex shrink-0 flex-col items-end gap-0.5">
                          <span className={badge(true, c.v2Ok)} title="Variante 2: Anzahl Kulturen und Flächenanteile">V2 {c.v2Ok ? '✓' : 'prüfen'}</span>
                          <span className={badge(true, c.v1Ok)} title="Variante 1: Anbaupausen">V1 {c.v1Ok ? '✓' : 'prüfen'}</span>
                        </span>
                      )}
                    </button>
                    {open && (
                      <div className="mb-2 space-y-1 rounded bg-gray-50 p-2 text-xs text-gray-700">
                        <div className="font-semibold">Variante 2: Kulturen und Flächenanteile</div>
                        <div className={c.culturesOk || !c.applies ? '' : 'font-semibold text-red-700'}>
                          {c.cultures} {c.cultures === 1 ? 'Kultur' : 'Kulturen'} (mind. 4)
                        </div>
                        {c.shares.length === 0 && <div>Keine Hauptkultur mit Höchstanteil.</div>}
                        {c.shares.map((s) => (
                          <div key={s.rule.group}>
                            <div className="flex justify-between gap-2">
                              <span>{s.rule.label}</span>
                              <span className={s.ok || !c.applies ? 'text-gray-700' : 'font-semibold text-red-700'}>
                                {s.pct} % <span className="text-gray-400">/ max. {s.maxPct} %</span>
                              </span>
                            </div>
                            {s.note && <div className="text-gray-500">{s.note}</div>}
                          </div>
                        ))}
                        {c.familyHints.map((h) => (
                          <div key={`${h.lineage_id}|${h.text}`} className="text-red-700">
                            {parcelName(h.lineage_id)}: {h.text}
                          </div>
                        ))}
                        {c.oldMeadows > 0 && (
                          <div className="text-gray-500">
                            {c.oldMeadows} Kunstwiese{c.oldMeadows === 1 ? '' : 'n'} im 7. Jahr oder älter: zählt als Dauergrünland, nicht zur Ackerfläche.
                          </div>
                        )}
                        <div className="pt-1 font-semibold">Variante 1: Anbaupausen</div>
                        {c.v1Hints.length === 0 ? (
                          <div className="text-green-800">✓ alle Parzellen eingehalten</div>
                        ) : (
                          c.v1Hints.map((h) => (
                            <div key={`${h.lineage_id}|${h.text}`} className="text-amber-800">
                              ⚠ {parcelName(h.lineage_id)}: {h.text}
                            </div>
                          ))
                        )}
                        {c.unknown.length > 0 && <div className="text-amber-800">Ohne Kulturname, keiner Gruppe zugeordnet: {c.unknown.join(', ')}</div>}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
        <p className="text-xs text-gray-500">
          Nach den{' '}
          <a href={KIP_RICHTLINIEN.url} target="_blank" rel="noopener noreferrer" className="text-brand-700 underline">
            KIP-Richtlinien ÖLN ({KIP_RICHTLINIEN.stand}) ↗
          </a>
          , ab 3 ha offener Ackerfläche. Der Betrieb wählt Variante 1 «Anbaupausen» oder Variante 2 «Anzahl Kulturen und
          Flächenanteile» (Wechsel frühestens nach 5 Jahren) — massgebend ist nur die gewählte. V2: mindestens 4 Kulturen (ab 10 %
          der Ackerfläche; Kunstwiese bis 6 Jahre, ab 20 % doppelt, ab 30 % dreifach) und Höchstanteile. V1: Pausen je Parzelle, im
          Zeitstrahl mit ⚠. Übrige Kulturen gleicher Familie brauchen in beiden 2 Jahre Pause. Nur Hauptkulturen, ohne
          Zwischenfutter; Maisanbauform, Frühkartoffeln und Tabaksorte nur, wenn sie im Kulturnamen stehen.
        </p>
      </div>
    </details>
  )
}

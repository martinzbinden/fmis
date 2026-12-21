// Graszuwachs und Futterangebot aus dem Herbometer (seit 0.39): Grafik Zuwachs je Woche, Futteraufnahme aus dem Zuwachs,
// Weidekeil am Stichtag mit Zielband; Karte «Herbometer» für Einheit, Dichte und Zielband. Rechnung in lib/weideZuwachs.ts.
import { useState } from 'react'
import { db } from '../../db/db'
import { useQuery } from '../../hooks/useQuery'
import { fmtDate, fmtNum, todayIso } from '../../lib/format'
import { feld, zahl } from '../../lib/weideEinrichten'
import { HERBOMETER_VORGABE, KLICK_CM_STATUS } from '../../lib/weideleistung-kennwerte'
import { einheitText, futteraufnahme, futterangebot, herbometerLesen, herbometerSchreiben, zuwachsIntervalle, zuwachsWochen } from '../../lib/weideZuwachs'
import WeideGrafik, { SERIE } from './WeideGrafik'

const kurz = (iso: string) => `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}.`

export default function WeideZuwachs({ jahr }: { jahr: number }) {
  const heute = todayIso()
  const { data } = useQuery(
    (s) => {
      const e = herbometerLesen(s)
      const intervalle = zuwachsIntervalle(s, jahr, e)
      const wochen = zuwachsWochen(s, jahr, intervalle)
      const messungen = s.rows('usage_entries').filter((u) => u.usage_type === 'aufwuchshoehe' && u.entry_date.startsWith(`${jahr}-`))
      const letzte = messungen.reduce((a, u) => (u.entry_date > a ? u.entry_date : a), '')
      // Stichtag: heute in der laufenden Saison, sonst die letzte Messung
      const stichtag = letzte && (heute < letzte || !heute.startsWith(`${jahr}-`)) ? letzte : heute
      return {
        e,
        wochen,
        n: { ok: intervalle.filter((i) => i.status === 'ok').length, gestoert: intervalle.filter((i) => i.status === 'beweidet' || i.status === 'geschnitten').length },
        aufnahme: futteraufnahme(s, jahr, wochen),
        angebot: futterangebot(s, jahr, stichtag, 14, e),
        stichtag,
        messungen: messungen.length,
      }
    },
    [jahr, heute],
  )
  if (!data.messungen) return null
  const { e, wochen, aufnahme, angebot } = data
  const einheit = einheitText(e)
  const max = Math.max(e.ziel_oben * 1.2, ...angebot.parzellen.map((p) => p.hoehe))
  const x = (v: number) => `${Math.round((v / max) * 1000) / 10}%`
  return (
    <section className="card space-y-2 p-3 text-sm" aria-label="Graszuwachs" data-testid="graszuwachs">
      <h2 className="font-semibold text-gray-800">Graszuwachs und Futterangebot {jahr}</h2>
      <p className="text-xs text-gray-600">
        Aus den Höhen-Messungen ({einheit}, {fmtNum(e.dichte, 0)} kg TS je {e.je === 'klick' ? 'Klick' : 'cm'} und ha). Zuwachs zählt nur zwischen zwei Messungen
        ohne Beweidung und ohne Schnitt dazwischen: {data.n.ok} Intervalle gültig, {data.n.gestoert} mit Beweidung oder Schnitt weggelassen.
      </p>
      {wochen.length > 0 ? (
        <WeideGrafik
          testid="g-zuwachs"
          titel="Graszuwachs"
          einheit="kg TS je ha und Tag, Mittel der Weidefläche"
          x={wochen.map((w) => kurz(w.bis))}
          stellen={0}
          reihen={[{ name: 'Zuwachs', farbe: SERIE[0], werte: wochen.map((w) => w.mittel) }]}
        />
      ) : (
        <p className="text-xs text-gray-500">Noch kein Zuwachs: es braucht zwei Messungen derselben Parzelle ohne Beweidung dazwischen.</p>
      )}
      {aufnahme.saison != null && (
        <p className="text-xs text-gray-700" data-testid="aufnahme-zuwachs">
          Futteraufnahme aus dem Zuwachs: Ø <strong>{fmtNum(aufnahme.saison)} kg TS je Kuh und Tag</strong> ({aufnahme.wochen.filter((w) => w.kg_ts_kuh_tag != null).length}{' '}
          Wochen; Zuwachs × Weidefläche / Kühe). <span className="text-amber-900">Grobe Gegenprobe, zu prüfen: Weidereste und Verluste fehlen.</span>
        </p>
      )}
      {angebot.parzellen.length > 0 && (
        <div data-testid="weidekeil">
          <h3 className="mt-1 text-xs font-semibold text-gray-800">
            Weidekeil am {fmtDate(data.stichtag)} · Zielband {fmtNum(e.ziel_unten)}–{fmtNum(e.ziel_oben)} {einheit}
          </h3>
          <ul className="mt-1 space-y-0.5 text-xs">
            {angebot.parzellen.map((p) => (
              <li key={p.parcel_id} className="flex items-center gap-2" data-keil={p.name}>
                <span className="w-24 shrink-0 truncate">{p.name}</span>
                <span className="relative h-3 flex-1 rounded-sm bg-gray-100">
                  <span className="absolute inset-y-0 bg-brand-100" style={{ left: x(e.ziel_unten), width: `calc(${x(e.ziel_oben)} - ${x(e.ziel_unten)})` }} aria-hidden />
                  <span
                    className="absolute inset-y-0.5 left-0 rounded-sm"
                    style={{ width: x(p.hoehe), background: p.lage === 'im' ? SERIE[0] : SERIE[1] }}
                    aria-hidden
                  />
                </span>
                <span className="w-40 shrink-0 text-right text-gray-700">
                  {fmtNum(p.hoehe)} {einheit}
                  {p.lage !== 'im' && <span className="text-amber-900"> ({p.lage === 'unter' ? 'unter' : 'über'} Ziel)</span>}
                  <span className="text-gray-500"> · {kurz(p.datum)}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-gray-600">
            Futter über der unteren Grenze: <strong>{fmtNum(angebot.summe_kg_ts / 1000, 1)} t TS</strong> auf den gemessenen Parzellen (letzte Messung der 14 Tage
            davor).
          </p>
        </div>
      )}
    </section>
  )
}

/** Einstellung «Herbometer»: Einheit, cm je Klick, Dichte, Zielband (Vorgaben aus dem Excel von Grangeneuve, zu prüfen). */
export function HerbometerKarte() {
  const { data: e } = useQuery((s) => herbometerLesen(s), [])
  const [offen, setOffen] = useState(false)
  const je = e.je === 'klick' ? 'Klick' : 'cm'
  return (
    <section className="card space-y-2 p-3 text-sm" data-testid="herbometer-karte" aria-label="Herbometer">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-gray-800">Herbometer</h2>
        <span className="text-xs text-gray-600">
          {einheitText(e)} · {fmtNum(e.dichte, 0)} kg TS je {je} und ha · Zielband {fmtNum(e.ziel_unten)}–{fmtNum(e.ziel_oben)} {einheitText(e)}
        </span>
        <button type="button" className="ml-auto inline-flex min-h-6 items-center text-xs text-brand-800 underline" onClick={() => setOffen((o) => !o)}>
          {offen ? 'schliessen' : 'ändern'}
        </button>
      </div>
      {offen && (
        <div className="space-y-2 text-xs text-gray-700">
          <label className="flex flex-wrap items-center gap-2">
            Messung in
            <select className="inp" aria-label="Einheit der Höhe" value={e.je} onChange={(x) => herbometerSchreiben(db(), { je: x.target.value as 'klick' | 'cm' })}>
              <option value="klick">Klicks (Plattenherbometer)</option>
              <option value="cm">cm</option>
            </select>
          </label>
          <Feld key={`k${e.klick_cm}`} label="cm je Klick" wert={e.klick_cm} onWert={(v) => v && v > 0 && herbometerSchreiben(db(), { klick_cm: v })} />
          <Feld key={`d${e.je}${e.dichte}`} label={`kg TS je ${je} und ha`} wert={e.dichte} onWert={(v) => v && v > 0 && herbometerSchreiben(db(), { dichte: v })} />
          <Feld key={`u${e.je}${e.ziel_unten}`} label={`Zielband unten (${einheitText(e)})`} wert={e.ziel_unten} onWert={(v) => v != null && herbometerSchreiben(db(), { ziel_unten: v })} />
          <Feld key={`o${e.je}${e.ziel_oben}`} label={`Zielband oben (${einheitText(e)})`} wert={e.ziel_oben} onWert={(v) => v != null && herbometerSchreiben(db(), { ziel_oben: v })} />
          <button
            type="button"
            className="inline-flex min-h-6 items-center text-brand-800 underline"
            onClick={() => herbometerSchreiben(db(), HERBOMETER_VORGABE)}
          >
            Vorgaben (wie im Excel von Grangeneuve)
          </button>
          <p className="rounded bg-amber-100 px-1 text-amber-900" data-testid="zu-pruefen">
            zu prüfen: Vorgaben 120 kg TS je Klick und ha und Zielband 7–20 Klicks aus dem Excel von Grangeneuve; {KLICK_CM_STATUS}. Eine eigene Eichung (Schnitt
            und Wägung) ist besser.
          </p>
        </div>
      )}
    </section>
  )
}

function Feld({ label, wert, onWert }: { label: string; wert: number; onWert: (v: number | null) => void }) {
  const [t, setT] = useState(feld(wert))
  return (
    <label className="flex flex-wrap items-center gap-2">
      <span className="w-44">{label}</span>
      <input
        className="inp w-20 text-right"
        inputMode="decimal"
        aria-label={label}
        value={t}
        onChange={(x) => setT(x.target.value)}
        onBlur={() => onWert(zahl(t))}
      />
    </label>
  )
}

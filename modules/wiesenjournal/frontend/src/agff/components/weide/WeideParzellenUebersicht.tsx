// Übersicht je Parzelle (seit 0.37, Wunsch aus der Praxis): ha, Weidebeginn und -ende, Schnitte mit Ertrag und die letzte
// Beweidung vor jedem Schnitt – aus dem Journal abgeleitet oder je Parzelle eingetragen (eingetragen geht vor). Mähweiden
// (Schnitt und Weide) sind markiert. CSV mit allen Werten und ihrer Herkunft.
import { useState } from 'react'
import Modal from '../Modal'
import { db } from '../../db/db'
import { useQuery } from '../../hooks/useQuery'
import { fmtDate, fmtNum, todayIso, YIELD_UNIT_LABEL } from '../../lib/format'
import { feld, zahl } from '../../lib/weideEinrichten'
import { parzellenCsv } from '../../lib/weideAuswertung'
import { einheitText, herbometerLesen, zuwachsJeParzelle } from '../../lib/weideZuwachs'
import { parzellenUebersicht, schnitteLesen, weideParzelleDazu, weideParzelleSpeichern, type Herkunft, type ParzellenUebersicht } from '../../lib/weideParzellen'
import type { SchnittEingetragen, YieldUnit } from '../../types'

const kurz = (iso: string | null) => (iso ? `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}.` : '–')
const EINHEITEN: YieldUnit[] = ['rb', 'fu', 'st', 'kg', 'dt_ts']

/** Wert mit Herkunft: eingetragene Werte mit ✎ markiert */
function Wert({ text, quelle, testid }: { text: string; quelle: Herkunft | null; testid?: string }) {
  return (
    <span data-quelle={quelle ?? ''} data-testid={testid} title={quelle === 'eingetragen' ? 'eingetragen' : quelle === 'journal' ? 'aus dem Journal' : undefined}>
      {text}
      {quelle === 'eingetragen' && (
        <span className="ml-0.5 text-brand-800" aria-label="eingetragen">
          ✎
        </span>
      )}
    </span>
  )
}

export default function WeideParzellenUebersicht({ jahr }: { jahr: number }) {
  const heute = todayIso()
  const { data } = useQuery(
    (s) => {
      const zeilen = parzellenUebersicht(s, jahr, heute)
      const da = new Set(zeilen.map((z) => z.parcel_id))
      return {
        zeilen,
        // Graszuwachs und letzte Höhe je Parzelle (seit 0.39, Herbometer)
        zuwachs: zuwachsJeParzelle(s, jahr),
        hoeheEinheit: einheitText(herbometerLesen(s)),
        frei: s
          .rows('parcels')
          .filter((p) => p.season_year === jahr && !da.has(p.id))
          .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de')),
      }
    },
    [jahr, heute],
  )
  const [maske, setMaske] = useState<string | null>(null)
  const csv = () => {
    const blob = new Blob(['﻿' + parzellenCsv(db(), jahr, heute)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `weideleistung-parzellen-${jahr}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const offen = data.zeilen.find((z) => z.parcel_id === maske) ?? null
  return (
    <section className="card overflow-x-auto p-3 text-sm" aria-label="Übersicht je Parzelle" data-testid="parzellen-uebersicht" tabIndex={0}>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-gray-800">Übersicht je Parzelle {jahr}</h2>
        <button type="button" className="btn ml-auto print:hidden" onClick={csv} data-testid="csv-parzellen">
          CSV Parzellen
        </button>
      </div>
      <p className="mb-2 text-xs text-gray-600">
        Aus Herden-Aufenthalten und Schnitten im Journal; ✎ = eingetragen (geht vor). Die letzte Beweidung vor einem Schnitt ist der letzte Weidetag nach dem
        vorigen Schnitt.
      </p>
      {data.zeilen.length === 0 ? (
        <p className="text-xs text-gray-500">Noch keine Parzellen mit Weide in {jahr}.</p>
      ) : (
        <table className="w-full min-w-[40rem] text-xs">
          <thead>
            <tr className="border-b text-left text-gray-600">
              <th className="py-1 pr-2 font-medium">Parzelle</th>
              <th className="py-1 pr-2 text-right font-medium">ha</th>
              <th className="py-1 pr-2 font-medium">Weidebeginn</th>
              <th className="py-1 pr-2 font-medium">Weideende</th>
              <th className="py-1 pr-2 text-right font-medium">Weidetage</th>
              <th className="py-1 pr-2 font-medium">Schnitte (Ertrag) · letzte Beweidung davor</th>
              {data.zuwachs.size > 0 && <th className="py-1 pr-2 text-right font-medium">Zuwachs kg TS/ha/Tag · letzte Höhe</th>}
              <th className="py-1 print:hidden">
                <span className="sr-only">Aktion</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data.zeilen.map((z) => (
              <tr key={z.parcel_id} className="border-b align-top last:border-b-0" data-uebersicht={z.name}>
                <td className="py-1 pr-2 font-medium">
                  {z.name}
                  {z.maehweide && (
                    <span className="ml-1 rounded bg-brand-100 px-1 font-normal text-brand-800" data-testid="maehweide">
                      Mähweide
                    </span>
                  )}
                </td>
                <td className="py-1 pr-2 text-right">{fmtNum(z.ha, 2)}</td>
                <td className="py-1 pr-2">
                  <Wert text={kurz(z.weidebeginn)} quelle={z.weidebeginn_quelle} testid="weidebeginn" />
                </td>
                <td className="py-1 pr-2">
                  {z.weide_laeuft ? <span data-testid="weideende">läuft</span> : <Wert text={kurz(z.weideende)} quelle={z.weideende_quelle} testid="weideende" />}
                  {z.jahreswechsel && <span className="block text-gray-500">über den Jahreswechsel</span>}
                </td>
                <td className="py-1 pr-2 text-right">{z.weidetage || '–'}</td>
                <td className="py-1 pr-2" data-testid="schnitte" data-quelle={z.schnitte.length ? z.schnitte_quelle : ''}>
                  {z.schnitte.length === 0
                    ? '–'
                    : z.schnitte.map((x, i) => (
                        <span key={x.datum + i} className="block" data-schnitt={x.datum}>
                          <Wert text={kurz(x.datum)} quelle={z.schnitte_quelle} />
                          {x.ertraege.length > 0 && (
                            <span className="text-gray-600"> ({x.ertraege.map((e) => `${fmtNum(e.menge)} ${YIELD_UNIT_LABEL[e.einheit] ?? e.einheit}`).join(', ')})</span>
                          )}
                          {' · '}
                          {x.letzte_weide ? (
                            <>
                              <Wert text={kurz(x.letzte_weide)} quelle={x.letzte_weide_quelle} testid="letzte-weide" />
                              <span className="text-gray-500"> ({x.tage_seit_weide} Tage davor)</span>
                            </>
                          ) : (
                            <span className="text-gray-500" data-testid="letzte-weide">keine Weide davor</span>
                          )}
                        </span>
                      ))}
                </td>
                {data.zuwachs.size > 0 && (
                  <td className="py-1 pr-2 text-right" data-testid="zuwachs">
                    {(() => {
                      const g = data.zuwachs.get(z.parcel_id)
                      if (!g) return '–'
                      return (
                        <>
                          {fmtNum(g.mittel, 0)}
                          {g.letzte_hoehe != null && (
                            <span className="block text-gray-500">
                              {fmtNum(g.letzte_hoehe)} {data.hoeheEinheit} am {kurz(g.letzte_datum)}
                            </span>
                          )}
                        </>
                      )
                    })()}
                  </td>
                )}
                <td className="py-1 text-right print:hidden">
                  <button type="button" className="inline-flex min-h-6 items-center text-brand-800 underline" onClick={() => setMaske(z.parcel_id)} aria-label={`${z.name} eintragen`}>
                    eintragen
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data.frei.length > 0 && (
        <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-600 print:hidden">
          Parzelle dazunehmen
          <select
            className="inp"
            aria-label="Parzelle dazunehmen"
            value=""
            onChange={(e) => {
              if (!e.target.value) return
              weideParzelleDazu(db(), jahr, e.target.value)
              setMaske(e.target.value)
            }}
          >
            <option value="">wählen …</option>
            {data.frei.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {offen && <ParzelleMaske jahr={jahr} z={offen} onClose={() => setMaske(null)} />}
    </section>
  )
}

/** Angaben einer Parzelle eintragen: Weidebeginn, Weideende, Schnitte mit Ertrag und letzter Beweidung. Leer = aus dem Journal. */
function ParzelleMaske({ jahr, z, onClose }: { jahr: number; z: ParzellenUebersicht; onClose: () => void }) {
  const s = db()
  const gespeichert = s.rows('weide_parzellen').find((w) => w.jahr === jahr && w.parcel_id === z.parcel_id) ?? null
  // was das Journal allein ergibt (ohne die eingetragenen Werte), als Hinweis neben den Feldern
  const journal = parzellenUebersicht(s, jahr, todayIso(), true).find((x) => x.parcel_id === z.parcel_id)
  const [beginn, setBeginn] = useState(gespeichert?.weidebeginn ?? '')
  const [ende, setEnde] = useState(gespeichert?.weideende ?? '')
  const [schnitte, setSchnitte] = useState<SchnittEingetragen[] | null>(schnitteLesen(gespeichert?.schnitte))
  const setSchnitt = (i: number, teil: Partial<SchnittEingetragen>) => setSchnitte((l) => (l ?? []).map((x, k) => (k === i ? { ...x, ...teil } : x)))
  const ausJournal = (): SchnittEingetragen[] =>
    (journal?.schnitte ?? []).map((x) => ({ datum: x.datum, menge: x.ertraege[0]?.menge ?? null, einheit: x.ertraege[0]?.einheit ?? null, letzte_weide: null }))
  const ok = (!beginn || !ende || ende >= beginn) && (schnitte ?? []).every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.datum))
  const speichern = () => {
    weideParzelleSpeichern(s, jahr, z.parcel_id, { weidebeginn: beginn || null, weideende: ende || null, schnitte })
    onClose()
  }
  const ausJ = (q: string | null | undefined) => `aus dem Journal: ${q ? fmtDate(q) : '–'}`
  return (
    <Modal title={`${z.name}: Weide und Schnitte ${jahr}`} onClose={onClose} onSubmit={ok ? speichern : undefined} wide>
      <div className="space-y-3 text-sm" data-testid="parzelle-maske">
        <p className="text-xs text-gray-600">Leere Felder kommen aus dem Journal. Eingetragene Werte gehen vor; «zurücksetzen» nimmt wieder den Wert aus dem Journal.</p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">
            Weidebeginn
            <input type="date" className="inp" aria-label="Weidebeginn der Parzelle" value={beginn} onChange={(e) => setBeginn(e.target.value)} />
          </label>
          <span className="text-xs text-gray-500">{ausJ(journal?.weidebeginn)}</span>
          {beginn && (
            <button type="button" className="inline-flex min-h-6 items-center text-xs underline" onClick={() => setBeginn('')}>
              Weidebeginn zurücksetzen
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">
            Weideende
            <input type="date" className="inp" aria-label="Weideende der Parzelle" value={ende} onChange={(e) => setEnde(e.target.value)} />
          </label>
          <span className="text-xs text-gray-500">{journal?.weide_laeuft ? 'aus dem Journal: läuft noch' : ausJ(journal?.weideende)}</span>
          {ende && (
            <button type="button" className="inline-flex min-h-6 items-center text-xs underline" onClick={() => setEnde('')}>
              Weideende zurücksetzen
            </button>
          )}
        </div>
        <div className="rounded border border-gray-200 p-2">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-600">Schnitte</h3>
            <span className="text-xs text-gray-500">{schnitte ? 'eingetragen' : `aus dem Journal (${journal?.schnitte.length ?? 0})`}</span>
            {schnitte && (
              <button type="button" className="ml-auto inline-flex min-h-6 items-center text-xs underline" onClick={() => setSchnitte(null)}>
                Schnitte zurücksetzen
              </button>
            )}
          </div>
          {schnitte == null ? (
            <button type="button" className="btn text-xs" onClick={() => setSchnitte(ausJournal())}>
              Schnitte eintragen …
            </button>
          ) : (
            <>
              {schnitte.length === 0 && <p className="text-xs text-gray-500">Kein Schnitt eingetragen (zählt als «kein Schnitt»).</p>}
              <ul className="space-y-1">
                {schnitte.map((x, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2 text-xs" data-schnitt-zeile={i}>
                    <input type="date" className="inp" aria-label={`Schnitt ${i + 1} Datum`} value={x.datum} onChange={(e) => setSchnitt(i, { datum: e.target.value })} />
                    <input
                      className="inp w-16 text-right"
                      inputMode="decimal"
                      aria-label={`Schnitt ${i + 1} Ertrag`}
                      value={feld(x.menge)}
                      onChange={(e) => setSchnitt(i, { menge: zahl(e.target.value), einheit: x.einheit ?? 'rb' })}
                    />
                    <select className="inp" aria-label={`Schnitt ${i + 1} Einheit`} value={x.einheit ?? ''} onChange={(e) => setSchnitt(i, { einheit: (e.target.value || null) as YieldUnit | null })}>
                      <option value="">–</option>
                      {EINHEITEN.map((u) => (
                        <option key={u} value={u}>
                          {YIELD_UNIT_LABEL[u] ?? u}
                        </option>
                      ))}
                    </select>
                    <label className="flex items-center gap-1">
                      letzte Beweidung davor
                      <input
                        type="date"
                        className="inp"
                        aria-label={`Schnitt ${i + 1} letzte Beweidung`}
                        value={x.letzte_weide ?? ''}
                        max={x.datum || undefined}
                        onChange={(e) => setSchnitt(i, { letzte_weide: e.target.value || null })}
                      />
                    </label>
                    <button type="button" className="btn px-2" aria-label={`Schnitt ${i + 1} entfernen`} onClick={() => setSchnitte((l) => (l ?? []).filter((_, k) => k !== i))}>
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn mt-1 text-xs" onClick={() => setSchnitte((l) => [...(l ?? []), { datum: '', menge: null, einheit: null, letzte_weide: null }])}>
                ＋ Schnitt
              </button>
              <p className="mt-1 text-xs text-gray-500">Letzte Beweidung leer = aus den Herden-Aufenthalten.</p>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" disabled={!ok} onClick={speichern} data-testid="parzelle-speichern">
            Speichern
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </div>
    </Modal>
  )
}

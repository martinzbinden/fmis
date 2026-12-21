// Auswertung der Weideleistung (Konzept 5): Kennzahlen der Saison, Grafiken je Woche, Jahresvergleich, Tabelle der Wochen
// (zugleich Tabellenansicht der Grafiken, mit «bearbeiten»), CSV und Druck. Alles bleibt im Browser.
import { useEffect, useMemo, useState } from 'react'
import { Link } from '../../fmis/router'
import { useQuery } from '../../hooks/useQuery'
import { fmtDate, fmtNum, todayIso, YIELD_UNIT_LABEL } from '../../lib/format'
import { hinweiseOk, kontextHinweise, saisonAuswerten, saisonLesen, wochenDesJahres } from '../../lib/weideleistung'
import { TIERARTEN } from '../../lib/weideleistung-kennwerte'
import { jahresvergleich, kalenderwoche, saisonKennzahlen, wochenCsv, wochenReihen } from '../../lib/weideAuswertung'
import { faelligeWochen } from '../../lib/weideWoche'
import { temperaturAktualisieren, TEMPERATUR_QUELLE } from '../../lib/temperatur'
import { parzellenLeistung } from '../../lib/weideParzellen'
import { db } from '../../db/db'
import WeideGrafik, { KONTEXT, SERIE } from './WeideGrafik'
import { WeideWocheDialog } from './WeideWoche'
import WeideParzellenUebersicht from './WeideParzellenUebersicht'
import WeideZuwachs from './WeideZuwachs'
import WeideUmtriebe from './WeideUmtriebe'
import WeideKontrollen from './WeideKontrollen'

const kurz = (iso: string) => `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}.`
const pct = (v: number | null | undefined) => (v == null ? null : Math.round(v * 1000) / 10)

function Kachel({ titel, wert, einheit }: { titel: string; wert: string; einheit?: string }) {
  return (
    <div className="rounded-lg bg-gray-50 p-2">
      <div className="text-xs text-gray-600">{titel}</div>
      <div className="text-lg font-semibold text-gray-900">
        {wert}
        {einheit && <span className="ml-1 text-xs font-normal text-gray-600">{einheit}</span>}
      </div>
    </div>
  )
}

export default function WeideAuswertung({ jahr }: { jahr: number }) {
  const heute = todayIso()
  const { data } = useQuery(
    (s) => {
      const zeilen = saisonAuswerten(s, jahr)
      return {
        zeilen,
        kennzahlen: saisonKennzahlen(s, jahr, zeilen),
        reihen: wochenReihen(s, jahr, zeilen),
        jahre: jahresvergleich(s),
        alle: wochenDesJahres(s, jahr),
        faellig: faelligeWochen(s, heute),
        art: TIERARTEN[saisonLesen(s, jahr).tierart ?? 'milchkuehe'],
        parzellen: parzellenLeistung(s, jahr),
        // offene Warnungen je abgeschlossene Woche (ohne die mit «stimmt so» bestätigten)
        warnungen: new Map(
          zeilen.map((z) => {
            const ok = hinweiseOk(z.woche)
            const alle = [...z.ergebnis.hinweise, ...kontextHinweise(s, jahr, z.woche, z.ergebnis)]
            return [z.woche.id, alle.filter((h) => h.art === 'warnung' && !ok.has(h.code)).length] as const
          }),
        ),
      }
    },
    [jahr, heute],
  )
  const [bearbeiten, setBearbeiten] = useState<string | null>(null)
  // Temperatur von graswachstum.ch (still: fehlt die Ebene, bleibt die Grafik weg)
  useEffect(() => {
    void temperaturAktualisieren(db(), jahr)
  }, [jahr])
  const { zeilen, kennzahlen: k, reihen, jahre, warnungen, art } = data
  const einheit = art.einheit ?? 'kg ECM'
  const x = zeilen.map((z) => kurz(z.woche.bis))
  const offen = data.faellig?.jahr === jahr ? [data.faellig.aktuell, ...data.faellig.verpasst].filter((b): b is string => !!b) : []

  // Jahresvergleich: kumulierte Kurve je Kalenderwoche, Vorjahre grau
  const vergleich = useMemo(() => {
    const kws = [...new Set(jahre.flatMap((j) => j.kurve.map((p) => p.kw)))].sort((a, b) => a - b)
    const reihenJ = jahre
      .filter((j) => j.jahr <= jahr)
      .slice(0, 4)
      .map((j) => ({
        name: String(j.jahr),
        farbe: j.jahr === jahr ? SERIE[0] : KONTEXT,
        kontext: j.jahr !== jahr,
        werte: kws.map((kw) => {
          const p = j.kurve.find((x) => x.kw === kw)
          return p ? (art.milch ? p.wert : p.mj / 1000) : null
        }),
      }))
    return { x: kws.map((kw) => `KW ${kw}`), reihen: reihenJ }
  }, [jahre, jahr, art])

  const csv = () => {
    const blob = new Blob(['﻿' + wochenCsv(db(), jahr)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `weideleistung-${jahr}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  return (
    <div className="space-y-3" data-testid="weide-auswertung">
      {offen.length > 0 && (
        <section className="card p-3 text-sm print:hidden" data-testid="offene-wochen">
          <span className="text-gray-700">Offen: </span>
          {offen.map((b, i) => (
            <span key={b}>
              {i > 0 && ', '}
              <button type="button" className="inline-flex min-h-6 items-center text-brand-800 underline" onClick={() => setBearbeiten(b)}>
                Woche bis {fmtDate(b)} abschliessen
              </button>
            </span>
          ))}
        </section>
      )}
      {zeilen.length === 0 ? (
        <p className="card p-3 text-sm text-gray-600" data-testid="noch-keine-woche">
          Noch keine abgeschlossene Woche in {jahr}. Die Auswertung füllt sich mit jeder «Weidewoche abschliessen» auf «Heute»; brauchbar ist sie nach 3–4 Wochen.
        </p>
      ) : (
        <>
          <section className="card p-3" aria-label="Kennzahlen der Saison" data-testid="kennzahlen">
            <h2 className="mb-2 text-sm font-semibold text-gray-800">
              Saison {jahr} · {k.wochen} {k.wochen === 1 ? 'Woche' : 'Wochen'}, {k.weidetage} Weidetage{k.weidebeginn ? ` seit ${fmtDate(k.weidebeginn)}` : ''}
            </h2>
            <p className="mb-2 text-xs text-gray-600" data-testid="weide-dauer">
              Weidebeginn {fmtDate(k.weidebeginn)} · Weideende {k.weide_laeuft ? 'offen (Weide läuft)' : fmtDate(k.weideende)}
            </p>
            {k.wochen < 3 && <p className="mb-2 text-xs text-amber-800">Noch zu wenig Wochen für eine Aussage – ab 3–4 Wochen wird die Kurve brauchbar.</p>}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {art.milch && <Kachel titel={`Milch aus Weide (${art.tiere})`} wert={fmtNum(k.ecm_ha_kuehe, 0)} einheit={`${einheit}/ha`} />}
              {art.milch && <Kachel titel="… alle Tiere" wert={fmtNum(k.ecm_ha_alle, 0)} einheit={`${einheit}/ha`} />}
              <Kachel titel="Energie aus Weide" wert={fmtNum(k.mj_ha / 1000, 1)} einheit="GJ NEL/ha" />
              <Kachel titel="Ø Weideanteil" wert={k.weideanteil != null ? fmtNum(k.weideanteil * 100, 0) : '–'} einheit="%" />
              {art.milch && <Kachel titel={`Ø ${art.einheit === 'kg ECM' ? 'ECM' : 'Milch'} je Tier und Tag`} wert={fmtNum(k.ecm_kuh)} einheit="kg" />}
              <Kachel titel="Kraftfutter je Tier" wert={fmtNum(k.kraftfutter_kg_kuh, 0)} einheit="kg" />
              {art.milch && <Kachel titel={`Kraftfutter je ${einheit}`} wert={fmtNum(k.kraftfutter_g_je_kg_ecm, 0)} einheit="g" />}
              <Kachel titel="Ø Besatz" wert={fmtNum(k.kueh_je_ha)} einheit={`${art.tiere}/ha`} />
            </div>
          </section>

          <div className="grid gap-3 lg:grid-cols-2" data-testid="grafiken">
            <WeideGrafik testid="g-weideanteil" titel="Weideanteil" einheit="% des Bedarfs" x={x} stellen={0} reihen={[{ name: 'Weideanteil', farbe: SERIE[0], werte: zeilen.map((z) => pct(z.ergebnis.weideanteil)) }]} />
            {art.milch ? (
              <WeideGrafik testid="g-ecm" titel="Einzeltierleistung" einheit={`${einheit} je Tier und Tag`} x={x} reihen={[{ name: `${art.einheit === 'kg ECM' ? 'ECM' : 'Milch'} je Tier`, farbe: SERIE[0], werte: zeilen.map((z) => z.ergebnis.ecm_kuh) }]} />
            ) : (
              <WeideGrafik testid="g-energie" titel="Energie aus der Weide" einheit="MJ NEL je ha und Weidetag (alle Tiere)" x={x} stellen={0} reihen={[{ name: 'Energie', farbe: SERIE[0], werte: zeilen.map((z) => z.ergebnis.mj_ha_tag) }]} />
            )}
            {art.milch && (
              <WeideGrafik
                testid="g-flaeche"
                titel="Flächenleistung täglich"
                einheit={`${einheit} je ha und Weidetag`}
                x={x}
                reihen={[
                  { name: art.tiere, farbe: SERIE[0], werte: zeilen.map((z) => z.ergebnis.ecm_ha_tag_kuehe) },
                  { name: 'alle Tiere', farbe: SERIE[1], werte: zeilen.map((z) => z.ergebnis.ecm_ha_tag_alle) },
                ]}
              />
            )}
            <WeideGrafik
              testid="g-kumuliert"
              titel="Flächenleistung seit Weidebeginn"
              einheit={art.milch ? `${einheit} je ha (${art.tiere}), Vorjahre grau` : 'GJ NEL je ha (alle Tiere), Vorjahre grau'}
              x={vergleich.x}
              stellen={art.milch ? 0 : 1}
              reihen={vergleich.reihen}
            />
            {art.milch ? (
              <WeideGrafik testid="g-kraftfutter" titel="Kraftfutter" einheit={`g je ${einheit}`} x={x} stellen={0} reihen={[{ name: 'Kraftfutter', farbe: SERIE[0], werte: zeilen.map((z) => z.ergebnis.kraftfutter_g_je_kg_ecm) }]} />
            ) : (
              <WeideGrafik testid="g-kraftfutter" titel="Kraftfutter" einheit="% des Bedarfs" x={x} stellen={0} reihen={[{ name: 'Kraftfutter', farbe: SERIE[0], werte: zeilen.map((z) => pct(z.ergebnis.kraftfutter_anteil)) }]} />
            )}
            <WeideGrafik
              testid="g-hoehe"
              titel="Wuchshöhe"
              einheit="cm, Mittel der Messungen vor bzw. nach dem Beweiden"
              x={x}
              reihen={[
                { name: 'vorher', farbe: SERIE[0], werte: reihen.map((r) => r.hoehe_vor) },
                { name: 'nachher', farbe: SERIE[1], werte: reihen.map((r) => r.hoehe_nach) },
              ]}
            />
            <WeideGrafik testid="g-regen" titel="Niederschlag" einheit="mm je Woche" x={x} balken stellen={0} reihen={[{ name: 'Niederschlag', farbe: SERIE[0], werte: reihen.map((r) => r.regen_mm) }]} />
            {reihen.some((r) => r.temp_c != null) && (
              <WeideGrafik
                testid="g-temperatur"
                titel="Temperatur"
                einheit={`°C, Wochenmittel (${TEMPERATUR_QUELLE})`}
                x={x}
                reihen={[{ name: 'Temperatur', farbe: SERIE[0], werte: reihen.map((r) => r.temp_c) }]}
              />
            )}
            <WeideGrafik testid="g-besatz" titel="Besatz" einheit={`${art.tiere} je ha Weidefläche`} x={x} reihen={[{ name: 'Besatz', farbe: SERIE[0], werte: zeilen.map((z) => z.ergebnis.kueh_je_ha) }]} />
          </div>
        </>
      )}

      <WeideZuwachs jahr={jahr} />

      {data.alle.length > 0 && (
        <section className="card overflow-x-auto p-3 text-sm" aria-label="Wochen" data-testid="wochen-tabelle" tabIndex={0}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2 className="font-semibold text-gray-800">Wochen {jahr}</h2>
            <span className="ml-auto flex gap-2 print:hidden">
              <button type="button" className="btn" onClick={csv} data-testid="csv">
                CSV herunterladen
              </button>
              <button type="button" className="btn" onClick={() => window.print()}>
                Drucken
              </button>
            </span>
          </div>
          <table className="w-full min-w-[34rem] text-xs">
            <thead>
              <tr className="border-b text-left text-gray-600">
                <th className="py-1 pr-2 font-medium">Woche bis</th>
                <th className="py-1 pr-2 text-right font-medium">Weidetage</th>
                <th className="py-1 pr-2 text-right font-medium">Weideanteil</th>
                <th className="py-1 pr-2 text-right font-medium">Fett/Eiweiss</th>
                <th className="py-1 pr-2 text-right font-medium">{art.milch ? `${art.einheit === 'kg ECM' ? 'ECM' : 'Milch'}/Tier` : 'Tiere'}</th>
                <th className="py-1 pr-2 text-right font-medium">{art.milch ? `${einheit}/ha/Tag` : 'MJ NEL/ha/Tag'}</th>
                <th className="py-1 pr-2 text-right font-medium">kumuliert</th>
                <th className="py-1 print:hidden">
                  <span className="sr-only">Aktion</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.alle.map((w) => {
                const z = zeilen.find((r) => r.woche.id === w.id)
                return (
                  <tr key={w.id} className="border-b last:border-b-0" data-woche={w.bis}>
                    <td className="py-1 pr-2">
                      {fmtDate(w.bis)} <span className="text-gray-500">KW {kalenderwoche(w.bis)}</span>
                      {(warnungen.get(w.id) ?? 0) > 0 && (
                        <span className="ml-1 text-amber-800" title="offene Hinweise (Woche öffnen)" data-testid="woche-warnung">
                          ⚠️ {warnungen.get(w.id)}
                        </span>
                      )}
                    </td>
                    <td className="py-1 pr-2 text-right">{w.weidetage}</td>
                    <td className="py-1 pr-2 text-right">{z?.ergebnis.weideanteil != null ? `${fmtNum(z.ergebnis.weideanteil * 100, 0)} %` : '–'}</td>
                    <td className="py-1 pr-2 text-right">{w.fett_pct != null && w.eiweiss_pct != null ? `${fmtNum(w.fett_pct, 2)} / ${fmtNum(w.eiweiss_pct, 2)} %` : '–'}</td>
                    <td className="py-1 pr-2 text-right">{art.milch ? fmtNum(z?.ergebnis.ecm_kuh) : (w.kuehe ?? '–')}</td>
                    <td className="py-1 pr-2 text-right">{art.milch ? fmtNum(z?.ergebnis.ecm_ha_tag_kuehe) : fmtNum(z?.ergebnis.mj_ha_tag, 0)}</td>
                    <td className="py-1 pr-2 text-right">{z ? (art.milch ? fmtNum(z.kum_ecm_ha_kuehe, 0) : `${fmtNum(z.kum_mj_ha / 1000, 1)} GJ`) : w.abgeschlossen ? '–' : 'offen'}</td>
                    <td className="py-1 text-right print:hidden">
                      <button type="button" className="inline-flex min-h-6 items-center text-brand-800 underline" onClick={() => setBearbeiten(w.bis)}>
                        bearbeiten
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )}

      {data.parzellen.zeilen.length > 0 && zeilen.length > 0 && <ParzellenTabelle p={data.parzellen} milch={art.milch ? einheit : null} />}

      <WeideParzellenUebersicht jahr={jahr} />

      <WeideUmtriebe jahr={jahr} />
      <WeideKontrollen jahr={jahr} />

      {jahre.length > 1 && (
        <section className="card overflow-x-auto p-3 text-sm" aria-label="Jahresvergleich" data-testid="jahresvergleich" tabIndex={0}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2 className="font-semibold text-gray-800">Jahresvergleich</h2>
            <Link to="/jahresvergleich" className="ml-auto text-xs underline print:hidden">
              Diagramme, Vorjahresmittel und Tabelle →
            </Link>
          </div>
          <table className="w-full min-w-[30rem] text-xs">
            <thead>
              <tr className="border-b text-left text-gray-600">
                <th className="py-1 pr-2 font-medium">Saison</th>
                <th className="py-1 pr-2 text-right font-medium">Weidetage</th>
                <th className="py-1 pr-2 text-right font-medium">{art.milch ? `${einheit}/ha` : 'GJ NEL/ha'}</th>
                <th className="py-1 pr-2 text-right font-medium">Ø Weideanteil</th>
                <th className="py-1 pr-2 text-right font-medium">Kraftfutter/Tier</th>
                <th className="py-1 text-right font-medium">Niederschlag</th>
              </tr>
            </thead>
            <tbody>
              {jahre.map((j) => (
                <tr key={j.jahr} className="border-b last:border-b-0">
                  <td className="py-1 pr-2 font-medium">{j.jahr}</td>
                  <td className="py-1 pr-2 text-right">{j.kennzahlen.weidetage}</td>
                  <td className="py-1 pr-2 text-right">{art.milch ? fmtNum(j.kennzahlen.ecm_ha_kuehe, 0) : fmtNum(j.kennzahlen.mj_ha / 1000, 1)}</td>
                  <td className="py-1 pr-2 text-right">{j.kennzahlen.weideanteil != null ? `${fmtNum(j.kennzahlen.weideanteil * 100, 0)} %` : '–'}</td>
                  <td className="py-1 pr-2 text-right">{fmtNum(j.kennzahlen.kraftfutter_kg_kuh, 0)} kg</td>
                  <td className="py-1 text-right">{j.regen_mm != null ? `${fmtNum(j.regen_mm, 0)} mm` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-gray-500">Saisons mit unterschiedlich vielen Wochen sind nur bedingt vergleichbar; die Kurve «seit Weidebeginn» zeigt den Verlauf je Kalenderwoche.</p>
        </section>
      )}

      {bearbeiten && <WeideWocheDialog jahr={jahr} bis={bearbeiten} onClose={() => setBearbeiten(null)} />}
    </div>
  )
}

function ParzellenTabelle({ p, milch }: { p: ReturnType<typeof parzellenLeistung>; milch: string | null }) {
  const jeHa = (mj: number, ha: number | null) => (ha ? mj / ha : null)
  const max = Math.max(1, ...p.zeilen.map((z) => jeHa(z.weide_mj, z.ha) ?? 0))
  return (
    <section className="card overflow-x-auto p-3 text-sm" aria-label="Leistung je Parzelle" data-testid="parzellen-leistung" tabIndex={0}>
      <h2 className="mb-1 font-semibold text-gray-800">Leistung je Parzelle</h2>
      <p className="mb-2 text-xs text-gray-600">
        Die Weideenergie jeder Woche ist nach Kuh- und Tiertagen auf die beweideten Parzellen verteilt. Schnitte mit Ertrag in dt TS zählen zur
        Flächenproduktivität (Richtwert, zu prüfen).
      </p>
      <table className="w-full min-w-[40rem] text-xs">
        <thead>
          <tr className="border-b text-left text-gray-600">
            <th className="py-1 pr-2 font-medium">Parzelle</th>
            <th className="py-1 pr-2 text-right font-medium">ha</th>
            <th className="py-1 pr-2 text-right font-medium">Tiertage Gruppe</th>
            <th className="py-1 pr-2 text-right font-medium">übrige Tiertage</th>
            <th className="py-1 pr-2 font-medium">Weide GJ NEL/ha</th>
            {milch && <th className="py-1 pr-2 text-right font-medium">{milch}/ha</th>}
            <th className="py-1 pr-2 font-medium">Schnitte</th>
            <th className="py-1 text-right font-medium">gesamt GJ NEL/ha</th>
          </tr>
        </thead>
        <tbody>
          {p.zeilen.map((z) => {
            const w = jeHa(z.weide_mj, z.ha)
            return (
              <tr key={z.parcel_id} className="border-b last:border-b-0" data-parzelle={z.name}>
                <td className="py-1 pr-2 font-medium">{z.name}</td>
                <td className="py-1 pr-2 text-right">{fmtNum(z.ha, 2)}</td>
                <td className="py-1 pr-2 text-right">{z.kuhtage || '–'}</td>
                <td className="py-1 pr-2 text-right">{z.tiertage_uebrige || '–'}</td>
                <td className="py-1 pr-2">
                  <span className="flex items-center gap-1">
                    <span aria-hidden className="inline-block h-2 rounded-sm" style={{ width: `${Math.round(((w ?? 0) / max) * 60)}px`, background: SERIE[0] }} />
                    {w != null ? fmtNum(w / 1000, 1) : '–'}
                  </span>
                </td>
                {milch && <td className="py-1 pr-2 text-right">{z.ha ? fmtNum(z.weide_ecm / z.ha, 0) : '–'}</td>}
                <td className="py-1 pr-2">
                  {z.schnitte ? `${z.schnitte}×` : '–'}
                  {z.ertraege.length > 0 && <span className="text-gray-600"> ({z.ertraege.map((e) => `${fmtNum(e.menge)} ${YIELD_UNIT_LABEL[e.einheit] ?? e.einheit}`).join(', ')})</span>}
                </td>
                <td className="py-1 text-right">{z.ha ? fmtNum((z.weide_mj + z.schnitt_mj) / z.ha / 1000, 1) : '–'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {p.ohne_parzelle_mj > 0 && (
        <p className="mt-1 text-xs text-gray-600">Wochen ohne Herden-Aufenthalte (z. B. aus einem Excel-Import) lassen sich keiner Parzelle zuordnen.</p>
      )}
    </section>
  )
}

// Weideleistung (docs/konzept-weideleistung.md): Einrichten mit dem Assistenten, Ration, übrige Herden, Futtermittel,
// «Wie gerechnet?». Die Auswertung (Etappe 4) kommt oben dazu.
import { useState } from 'react'
import { Link } from '../fmis/router'
import { db } from '../db/db'
import { useQuery } from '../hooks/useQuery'
import { useYear } from '../hooks/useYear'
import { fmtDate, todayIso } from '../lib/format'
import { gleicheRation, postenLesen, rationSpeichern } from '../lib/weideEinrichten'
import { rationen, saisonLesen, saisonLg, saisonSchreiben, saisonZuschlag } from '../lib/weideleistung'
import { HERBOMETER_KENNWERTE, LAKTOSE_STANDARD, TIERARTEN, WEIDESYSTEM_LABEL } from '../lib/weideleistung-kennwerte'
import WeideAssistent, { WOCHENTAGE } from '../components/weide/WeideAssistent'
import RationEditor from '../components/weide/RationEditor'
import { BallenartenKarte, FuttermittelKarte, UebrigeHerdenKarte, WieGerechnet } from '../components/weide/WeideKarten'
import WeideAuswertung from '../components/weide/WeideAuswertung'
import WeideVerkauf from '../components/weide/WeideVerkauf'
import { HerbometerKarte } from '../components/weide/WeideZuwachs'
import { UMTRIEB_KENNWERTE } from '../lib/weideUmtriebe'
import { KONTROLLEN_KENNWERTE } from '../lib/weideKontrollen'
import { VERKAUF_KENNWERTE } from '../lib/tierverkauf'
import WeideImportKarte from '../components/weide/WeideImport'
import type { RationPosten } from '../types'

export default function WeideleistungPage() {
  const [jahr, setJahr] = useYear()
  const { data: z } = useQuery((s) => saisonLesen(s, jahr), [jahr])
  // Saisons zur Auswahl: um das gewählte Jahr und alle mit Wochen (z.B. aus einem Excel-Import)
  const { data: jahreAuswahl } = useQuery(
    (s) => [...new Set([jahr - 2, jahr - 1, jahr, jahr + 1, new Date().getFullYear(), ...s.rows('weide_wochen').map((w) => Number(w.bis.slice(0, 4)))])].sort((a, b) => b - a),
    [jahr],
  )
  const { data: saisons } = useQuery((s) => new Set(s.rows('weide_wochen').filter((w) => w.abgeschlossen).map((w) => w.bis.slice(0, 4))).size, [])
  const { data: wochen } = useQuery((s) => s.rows('weide_wochen').filter((w) => w.bis.startsWith(`${jahr}-`)).length, [jahr])
  const [einrichten, setEinrichten] = useState(false)
  // die Werte dieser Saison, oben in «Wie gerechnet?»
  const art = TIERARTEN[z.tierart ?? 'milchkuehe']
  const saisonText =
    z.schritt >= 4
      ? [
          art.kategorie === 'kuehe' && art.milch
            ? `Saison ${jahr}: ${art.label}, Anteilsmethode, Lebendgewicht ${saisonLg(z)} kg, ${WEIDESYSTEM_LABEL[z.system]}, Weg ${z.distanz_m} m${z.hoehe_m ? ` und ${z.hoehe_m} Höhenmeter` : ''} → Erhaltung + ${saisonZuschlag(z)} %${z.zuschlag_pct != null ? ' (eigener Wert)' : ''}`
            : `Saison ${jahr}: ${art.label}, Anteilsmethode, Lebendgewicht ${saisonLg(z)} kg → Erhaltung + ${saisonZuschlag(z)} %${z.zuschlag_pct != null ? ' (eigener Wert)' : ''}${art.milch ? '' : '; ohne Milch: Messgrösse Energie (MJ NEL) je ha'}`,
          art.milch
            ? `${art.einheit === 'kg ECM' ? `Laktose ${LAKTOSE_STANDARD} %, wenn in der Woche keine eingetragen ist; ` : ''}Woche endet am ${WOCHENTAGE[z.wochenende]}`
            : `Woche endet am ${WOCHENTAGE[z.wochenende]}`,
        ]
      : undefined
  const zeigeAssistent = (!z.aktiv && !z.importiert) || einrichten

  return (
    <div className="mx-auto max-w-2xl space-y-3 p-3" data-testid="weideleistung">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-gray-800">Weideleistung</h1>
        {saisons >= 2 && (
          <Link to="/jahresvergleich" className="btn ml-auto print:hidden" data-testid="zum-jahresvergleich">
            📅 Jahresvergleich
          </Link>
        )}
        <select className={`inp print:hidden ${saisons >= 2 ? '' : 'ml-auto'}`} aria-label="Saison" value={jahr} onChange={(e) => setJahr(Number(e.target.value))}>
          {jahreAuswahl.map((j) => (
            <option key={j} value={j}>
              {j}
            </option>
          ))}
        </select>
      </div>
      {(z.aktiv || wochen > 0) && !einrichten && <WeideAuswertung jahr={jahr} />}
      {!art.milch && (z.aktiv || z.importiert || wochen > 0) && !einrichten && <WeideVerkauf jahr={jahr} />}
      <div className="space-y-3 print:hidden">
        {zeigeAssistent ? (
          <>
            {!z.aktiv && (
              <p className="text-sm text-gray-700">
                Einrichten für die Saison {jahr}: sieben kurze Schritte. Der Stand bleibt gespeichert, wenn Sie unterbrechen.
              </p>
            )}
            <WeideAssistent jahr={jahr} onFertig={() => setEinrichten(false)} />
            {z.aktiv && (
              <button type="button" className="btn" onClick={() => setEinrichten(false)}>
                Schliessen
              </button>
            )}
          </>
        ) : z.importiert && !z.aktiv ? (
          <section className="card flex flex-wrap items-center gap-2 p-3 text-sm" data-testid="weide-importiert">
            <span className="min-w-0 flex-1 text-gray-700">
              Saison {jahr} aus einem Excel-Import. Rechnet mit den Vorgaben (650 kg, Umtriebsweide 200 m); ändern lässt sich das über die Einrichtung.
            </span>
            <button type="button" className="btn" onClick={() => setEinrichten(true)}>
              Einrichtung …
            </button>
          </section>
        ) : (
          <section className="card flex flex-wrap items-center gap-2 p-3 text-sm" data-testid="weide-eingerichtet">
            <span className="min-w-0 flex-1 basis-full text-gray-700 sm:basis-0">Eingerichtet für {jahr}. Jede Woche erscheint auf «Heute» die Karte «Weidewoche abschliessen».</span>
            <button type="button" className="btn" onClick={() => setEinrichten(true)}>
              Einrichtung ansehen / ändern
            </button>
            <button
              type="button"
              className="inline-flex min-h-6 items-center text-xs text-gray-600 underline"
              onClick={() =>
                confirm(`Weideleistung für ${jahr} ausschalten? Erfasste Wochen bleiben gespeichert.`) && saisonSchreiben(db(), jahr, { aktiv: false })
              }
            >
              ausschalten
            </button>
          </section>
        )}
        {(z.aktiv || z.importiert) && <RationKarte jahr={jahr} />}
        {z.schritt >= 2 && <UebrigeHerdenKarte jahr={jahr} />}
        {(z.schritt >= 5 || z.importiert) && <FuttermittelKarte />}
        {(z.schritt >= 5 || z.importiert) && <BallenartenKarte />}
        {(z.aktiv || z.importiert) && <HerbometerKarte />}
        <WeideImportKarte />
      </div>
      <WieGerechnet zusatz={saisonText} extra={[...(art.kennwerte ?? []), ...HERBOMETER_KENNWERTE, ...UMTRIEB_KENNWERTE, ...KONTROLLEN_KENNWERTE, ...(art.milch ? [] : VERKAUF_KENNWERTE)]} />
    </div>
  )
}

/** Rationen der Saison: jede gilt ab ihrem Datum bis zur nächsten. Neue Ration ab einem Datum. */
function RationKarte({ jahr }: { jahr: number }) {
  const { data } = useQuery(
    (s) => {
      const z = saisonLesen(s, jahr)
      const futter = new Map(s.rows('futtermittel', true).map((f) => [f.id, f.name]))
      return rationen(s, z)
        .filter((r) => r.gilt_ab <= `${jahr}-12-31`)
        .map((r) => ({
          r,
          posten: postenLesen(r),
          text:
            postenLesen(r)
              .map((p) => `${String(p.kg_fs).replace('.', ',')} kg ${futter.get(p.futtermittel_id) ?? '?'}${p.ballen ? ' (aus Ballen)' : ''}`)
              .join(', ') || 'keine Stallration',
        }))
    },
    [jahr],
  )
  const heute = todayIso()
  const letzte = data[data.length - 1]
  const [neu, setNeu] = useState<{ ab: string; posten: RationPosten[] } | null>(null)
  return (
    <section className="card space-y-2 p-3 text-sm" data-testid="ration-karte" aria-label="Stallration">
      <h2 className="font-semibold text-gray-800">Stallration je Kuh und Tag</h2>
      <ul className="space-y-1 text-xs text-gray-700">
        {data.map(({ r, text }) => (
          <li key={r.id}>
            <span className="text-gray-500">ab {r.gilt_ab.endsWith('-01-01') ? 'Saisonbeginn' : fmtDate(r.gilt_ab)}:</span> {text}
          </li>
        ))}
        {data.length === 0 && <li className="text-gray-500">Noch keine Ration erfasst.</li>}
      </ul>
      {neu ? (
        <div className="space-y-2 rounded border border-gray-300 p-2">
          <label className="flex flex-wrap items-center gap-2 text-xs text-gray-700">
            Neue Ration gilt ab
            <input type="date" className="inp" value={neu.ab} onChange={(e) => e.target.value && setNeu({ ...neu, ab: e.target.value })} />
          </label>
          <RationEditor posten={neu.posten} onChange={(posten) => setNeu({ ...neu, posten })} jahr={jahr} />
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-primary"
              disabled={!!letzte && gleicheRation(letzte.posten, neu.posten) && letzte.r.gilt_ab !== neu.ab}
              onClick={() => {
                rationSpeichern(db(), neu.ab, neu.posten)
                setNeu(null)
              }}
            >
              Speichern
            </button>
            <button type="button" className="btn" onClick={() => setNeu(null)}>
              Abbrechen
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="btn"
          onClick={() =>
            setNeu({
              ab: heute.startsWith(String(jahr)) ? heute : `${jahr}-01-01`,
              posten: letzte?.posten ?? [],
            })
          }
        >
          Ration ändern ab …
        </button>
      )}
    </section>
  )
}

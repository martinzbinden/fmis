// Assistent «Weideleistung einrichten» (Konzept 4.1): Schritte werden erst frei, wenn der vorige erledigt ist (wie in
// agff-app-futterwert); jeder Schritt bringt einen Vorschlag, den man bestätigt oder ändert. Der Stand liegt in der
// Saison-Einstellung (schritt), der Assistent lässt sich unterbrechen.
import { useState, type ReactNode } from 'react'
import { Link } from '../../fmis/router'
import { db } from '../../db/db'
import { useQuery } from '../../hooks/useQuery'
import { fmtDate, fmtNum, MESSART_LABEL, MESSARTEN } from '../../lib/format'
import { feld, flaecheVorschlagen, parzellenFuerAuswahl, postenLesen, rationSpeichern, zahl } from '../../lib/weideEinrichten'
import { rationAm, saisonLesen, saisonLg, saisonSchreiben, saisonZuschlag, type WeideSaison } from '../../lib/weideleistung'
import { TIERARTEN, TIERARTEN_REIHE, WEIDESYSTEM_LABEL, weidezuschlagPct, type Tierart, type Weidesystem } from '../../lib/weideleistung-kennwerte'
import type { RationPosten } from '../../types'
import RationEditor from './RationEditor'

export const WOCHENTAGE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag']
const SCHRITTE = ['Worum es geht', 'Weidegruppe', 'Weidefläche', 'Weidesystem und Weg', 'Stallration', 'Wuchshöhe', 'Wochenabschluss'] as const
export const SCHRITT_ANZAHL = SCHRITTE.length

function Schritt({
  nr,
  z,
  offen,
  onOeffnen,
  fertig,
  children,
}: {
  nr: number
  z: WeideSaison
  offen: boolean
  onOeffnen: () => void
  /** Zeile, wenn erledigt */
  fertig: ReactNode
  children: ReactNode
}) {
  const erledigt = z.schritt >= nr
  const frei = nr <= z.schritt + 1
  return (
    <section
      // gesperrt: grau statt halb durchsichtig (Kontrast bleibt lesbar, axe color-contrast)
      className={`card p-3 text-sm ${frei ? '' : 'pointer-events-none bg-gray-50'}`}
      aria-label={`Schritt ${nr}: ${SCHRITTE[nr - 1]}`}
      aria-disabled={frei ? undefined : true}
      data-schritt={nr}
      data-frei={frei ? '1' : '0'}
    >
      <div className="flex items-center gap-2">
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${erledigt ? 'bg-emerald-600 text-white' : 'bg-gray-200 text-gray-700'}`} aria-hidden>
          {erledigt ? '✓' : nr}
        </span>
        <h2 className={`font-semibold ${frei ? 'text-gray-800' : 'text-gray-600'}`}>{SCHRITTE[nr - 1]}</h2>
        {erledigt && !offen && (
          <button type="button" className="btn ml-auto px-2 text-xs" onClick={onOeffnen}>
            ändern
          </button>
        )}
      </div>
      {offen && frei ? <div className="mt-2 space-y-2">{children}</div> : erledigt ? <div className="mt-1 text-xs text-gray-600" data-testid="schritt-fertig">{fertig}</div> : null}
    </section>
  )
}

export default function WeideAssistent({ jahr, onFertig }: { jahr: number; onFertig?: () => void }) {
  const { data } = useQuery(
    (s) => {
      const z = saisonLesen(s, jahr)
      return {
        z,
        kuhherden: s.rows('herden').filter((h) => h.kategorie === TIERARTEN[z.tierart ?? 'milchkuehe'].kategorie),
        alleHerden: s.rows('herden').filter((h) => h.kategorie !== 'legehennen'),
        parzellen: parzellenFuerAuswahl(s, jahr, z.flaeche.length ? z.flaeche : flaecheVorschlagen(s, jahr, z.herden)),
        ration: postenLesen(rationAm(s, z, `${jahr}-12-31`)),
        hatRation: s.rows('stallrationen').length > 0,
      }
    },
    [jahr],
  )
  const { z } = data
  // alle erledigt: nichts offen, jeder Schritt mit «ändern»
  const [offen, setOffen] = useState<number>(() => (z.schritt >= SCHRITT_ANZAHL ? 0 : z.schritt + 1))
  const weiter = (nr: number, teil: Partial<WeideSaison> = {}) => {
    const neu = saisonSchreiben(db(), jahr, { ...teil, schritt: Math.max(z.schritt, nr) })
    if (nr >= SCHRITT_ANZAHL) {
      saisonSchreiben(db(), jahr, { aktiv: true })
      onFertig?.()
    }
    setOffen(Math.min(Math.max(neu.schritt + 1, nr + 1), SCHRITT_ANZAHL + 1))
  }
  const p = (nr: number) => ({ nr, z, offen: offen === nr, onOeffnen: () => setOffen(nr) })
  const herdenNamen = z.herden.map((id) => data.kuhherden.find((h) => h.id === id)?.name).filter(Boolean)
  const flaecheA = data.parzellen.filter((x) => z.flaeche.includes(x.id)).reduce((a, x) => a + (x.area_a ?? 0), 0)

  return (
    <div className="space-y-2" data-testid="weide-assistent">
      <Schritt {...p(1)} fertig={z.direkt ? 'Ziel und Aufwand gelesen. Journal nicht vollständig: Weidetage und Fläche direkt eintragen.' : 'Ziel und Aufwand gelesen.'}>
        <Einfuehrung />
        <DirektWahl z={z} ohneHerden={data.alleHerden.length === 0} onWeiter={(direkt) => weiter(1, { direkt })} />
      </Schritt>
      <Schritt {...p(2)} fertig={`${TIERARTEN[z.tierart ?? 'milchkuehe'].label}: ${herdenNamen.join(', ') || '–'} · ${saisonLg(z)} kg Lebendgewicht`}>
        <KuhherdeSchritt z={z} herden={data.alleHerden} onWeiter={(teil) => weiter(2, teil)} />
      </Schritt>
      <Schritt {...p(3)} fertig={`${z.flaeche.length} Parzellen · ${fmtNum(flaecheA / 100, 2)} ha`}>
        <FlaecheSchritt z={z} jahr={jahr} parzellen={data.parzellen} onWeiter={(flaeche) => weiter(3, { flaeche })} />
      </Schritt>
      <Schritt
        {...p(4)}
        fertig={
          (z.tierart ?? 'milchkuehe') === 'milchkuehe'
            ? `${WEIDESYSTEM_LABEL[z.system]} · ${z.distanz_m} m${z.hoehe_m ? `, ${z.hoehe_m} Höhenmeter` : ''} · Erhaltung + ${saisonZuschlag(z)} %${z.zuschlag_pct != null ? ' (eigener Wert)' : ''}`
            : `Erhaltung + ${saisonZuschlag(z)} %${z.zuschlag_pct != null ? ' (eigener Wert)' : ` (${TIERARTEN[z.tierart].label}, Agroscope)`}`
        }
      >
        <SystemSchritt z={z} onWeiter={(teil) => weiter(4, teil)} />
      </Schritt>
      <Schritt {...p(5)} fertig={data.ration.length ? `${data.ration.length} Futtermittel je Tier und Tag` : 'keine Stallration (nur Weide)'}>
        <RationSchritt jahr={jahr} posten={data.ration} onWeiter={() => weiter(5)} />
      </Schritt>
      <Schritt {...p(6)} fertig={z.messart ? MESSART_LABEL[z.messart] : 'ohne Messung'}>
        <MessartSchritt z={z} onWeiter={(messart) => weiter(6, { messart })} />
      </Schritt>
      <Schritt
        {...p(7)}
        fertig={`Woche endet am ${WOCHENTAGE[z.wochenende]}, Abschluss am ${WOCHENTAGE[(z.wochenende + 1) % 7]}${
          z.direkt && z.weidebeginn ? ` · Weide ab ${fmtDate(z.weidebeginn)}${z.weideende ? ` bis ${fmtDate(z.weideende)}` : ''}` : ''
        }`}
      >
        <WochentagSchritt z={z} jahr={jahr} onWeiter={(teil) => weiter(7, teil)} />
      </Schritt>
    </div>
  )
}

function Einfuehrung() {
  return (
    <div className="space-y-2 text-sm text-gray-700">
      <p>
        Die Weideleistung zeigt Woche für Woche, <b>wie viel der Ration von der Weide kommt</b> und <b>was die Weidefläche liefert</b>: bei Milchkühen kg ECM je
        ha, bei Milchschafen und -ziegen kg Milch je ha, bei Mutterkühen, Schafen und Ziegen ohne Milch die Energie (MJ NEL) je ha. Gerechnet wird mit den
        Kennwerten von Agroscope.
      </p>
      <table className="w-full text-xs">
        <tbody className="divide-y">
          <tr>
            <td className="py-1 pr-2">Einrichten (jetzt)</td>
            <td className="py-1 text-gray-600">einmal pro Saison, 20–30 Min. – Milchabrechnung und Rationsplan bereitlegen</td>
          </tr>
          <tr>
            <td className="py-1 pr-2">Weidewoche abschliessen</td>
            <td className="py-1 text-gray-600">jede Woche ca. 5 Min. auf «Heute»: Milch und Gehalte (wenn erfasst), Änderungen</td>
          </tr>
          <tr>
            <td className="py-1 pr-2">Wuchshöhe messen</td>
            <td className="py-1 text-gray-600">empfohlen, 10–15 Min. pro Woche auf dem Rundgang</td>
          </tr>
        </tbody>
      </table>
      <p className="text-xs text-gray-600">
        Was das Journal schon weiss – Weidetage und Tiere aus den Herden, Parzellen mit Fläche, Schnitte, Regen – wird nicht nochmals gefragt. Eine brauchbare Kurve
        gibt es nach 3–4 Wochen, den Jahresvergleich ab der zweiten Saison.
      </p>
    </div>
  )
}

/** Schritt 1: Journal vollständig (Vorgabe) oder Angaben direkt eintragen (seit 0.37) */
function DirektWahl({ z, ohneHerden, onWeiter }: { z: WeideSaison; ohneHerden: boolean; onWeiter: (direkt: boolean) => void }) {
  const [direkt, setDirekt] = useState(!!z.direkt)
  return (
    <>
      <label className="flex min-h-8 items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={direkt} onChange={(e) => setDirekt(e.target.checked)} data-testid="direkt-wahl" />
        <span>
          Ich führe das Journal nicht vollständig, Angaben direkt eintragen
          <span className="block text-xs text-gray-600">
            Wochen ohne Herden-Aufenthalte fragen dann Weidetage und Weidefläche (ha) direkt; Weidebeginn und -ende je Parzelle lassen sich in der Auswertung
            eintragen. Wochen mit Aufenthalten rechnen weiter aus dem Journal.
          </span>
        </span>
      </label>
      {ohneHerden && !direkt ? (
        <p className="rounded bg-amber-50 p-2 text-xs text-amber-900" data-testid="ohne-kuhherde">
          Die Weideleistung rechnet mit den Weidetagen aus den Herden. Zuerst unter <Link className="underline" to="/herden">Herden</Link> eine Herde anlegen
          (Kühe, Schafe …) – oder oben «Angaben direkt eintragen» wählen.
        </p>
      ) : (
        <button type="button" className="btn-primary" onClick={() => onWeiter(direkt)}>
          Los geht&apos;s
        </button>
      )}
    </>
  )
}

function KuhherdeSchritt({ z, herden, onWeiter }: { z: WeideSaison; herden: { id: string; name: string; anzahl: number | null; kategorie: string }[]; onWeiter: (t: Partial<WeideSaison>) => void }) {
  const [art, setArt] = useState<Tierart>(z.tierart ?? 'milchkuehe')
  const k = TIERARTEN[art]
  const passend = herden.filter((h) => h.kategorie === k.kategorie)
  const [gewaehlt, setGewaehlt] = useState<string[]>(z.herden.length ? z.herden : passend.map((h) => h.id))
  const [lg, setLg] = useState(feld(z.lg_kuh ?? k.lg))
  const lgV = zahl(lg)
  // direkt eingetragen: die Tierzahl kommt je Woche, eine Herde ist nicht nötig
  const ok = (gewaehlt.length > 0 || !!z.direkt) && lgV != null && lgV >= 20 && lgV <= 1200
  const wechseln = (a: Tierart) => {
    setArt(a)
    const kat = TIERARTEN[a].kategorie
    setGewaehlt(herden.filter((h) => h.kategorie === kat).map((h) => h.id))
    if (z.lg_kuh == null || TIERARTEN[a].kategorie !== k.kategorie) setLg(feld(TIERARTEN[a].lg))
  }
  return (
    <>
      <p className="text-xs text-gray-600">
        Welche Tiere weiden – und geben sie Milch, die erfasst wird? Mit Milch rechnet die App die Milch aus der Weide, ohne Milch die Energie (MJ NEL) je ha.
      </p>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Tierart">
        {TIERARTEN_REIHE.map((a) => (
          <button key={a} type="button" aria-pressed={a === art} className={`chip ${a === art ? 'chip-on' : 'chip-off'}`} onClick={() => wechseln(a)}>
            {TIERARTEN[a].label}
          </button>
        ))}
      </div>
      {passend.length === 0 ? (
        <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">
          Keine Herde der Kategorie «{k.kategorie === 'kuehe' ? 'Kühe' : 'Schafe'}».{' '}
          {z.direkt ? 'Die Zahl der Tiere wird dann jede Woche eingetragen.' : <>Zuerst unter <Link className="underline" to="/herden">Herden</Link> anlegen.</>}
        </p>
      ) : (
        <ul className="space-y-1">
          {passend.map((h) => (
            <li key={h.id}>
              <label className="flex min-h-8 items-center gap-2">
                <input type="checkbox" checked={gewaehlt.includes(h.id)} onChange={(e) => setGewaehlt((g) => (e.target.checked ? [...g, h.id] : g.filter((x) => x !== h.id)))} />
                {h.name} <span className="text-xs text-gray-500">({h.anzahl ?? '?'} Tiere)</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {(art === 'milchziegen' || art === 'ziegen') && (
        <p className="text-xs text-gray-600">Ziegen haben im Journal keine eigene Kategorie; ihre Herde läuft unter «Schafe» (auch beim Laufhof).</p>
      )}
      <label className="flex flex-wrap items-center gap-2 text-sm">
        Lebendgewicht je Tier
        <input className="inp w-20 text-right" inputMode="decimal" aria-label="Lebendgewicht kg" value={lg} onChange={(e) => setLg(e.target.value)} /> kg
      </label>
      <p className="text-xs text-gray-500">
        Vorgabe {k.lg} kg ({k.label}){art === 'milchkuehe' ? '; für Jersey eher 450 kg, für schwere Holstein 700 kg' : ''}{' '}
        <span className="rounded bg-amber-100 px-1 text-amber-900">Richtwerte, zu prüfen</span>
      </p>
      <p className="text-xs text-gray-500">
        Eine Weidegruppe je Saison. Weiden z. B. Kühe und Schafe getrennt, die wichtigere Gruppe wählen; andere Herden auf derselben Fläche zählen bei «übrige Herden» mit.
      </p>
      <button type="button" className="btn-primary" disabled={!ok} onClick={() => onWeiter({ tierart: art, herden: gewaehlt, lg_kuh: lgV === k.lg ? null : lgV })}>
        Weiter
      </button>
    </>
  )
}

function FlaecheSchritt({ z, jahr, parzellen, onWeiter }: { z: WeideSaison; jahr: number; parzellen: { id: string; name: string; area_a: number | null; category: string }[]; onWeiter: (ids: string[]) => void }) {
  const [gewaehlt, setGewaehlt] = useState<string[]>(() => (z.flaeche.length ? z.flaeche : flaecheVorschlagen(db(), jahr, z.herden)))
  const [alle, setAlle] = useState(false)
  const summe = parzellen.filter((p) => gewaehlt.includes(p.id)).reduce((a, p) => a + (p.area_a ?? 0), 0)
  const sichtbar = alle ? parzellen : parzellen.filter((p) => gewaehlt.includes(p.id) || p.category === 'futter')
  return (
    <>
      <p className="text-xs text-gray-600">
        Auf welchen Parzellen weiden die Kühe diese Saison? Vorgeschlagen sind die Parzellen, auf denen die Kuhherde schon war (sonst die Kuhweiden des Vorjahrs).
        Jede Woche zieht die App geschnittene Parzellen ab und nimmt neu beweidete dazu; das lässt sich dann bestätigen.
      </p>
      {parzellen.length === 0 ? (
        <p className="text-xs text-amber-800">Für {jahr} sind noch keine Parzellen erfasst.</p>
      ) : (
        <ul className="max-h-72 space-y-0.5 overflow-y-auto rounded border border-gray-200 p-1" data-testid="flaeche-liste">
          {sichtbar.map((p) => (
            <li key={p.id}>
              <label className="flex min-h-8 items-center gap-2 px-1">
                <input type="checkbox" checked={gewaehlt.includes(p.id)} onChange={(e) => setGewaehlt((g) => (e.target.checked ? [...g, p.id] : g.filter((x) => x !== p.id)))} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="text-xs text-gray-500">{fmtNum(p.area_a, 0)} a</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {!alle && sichtbar.length < parzellen.length && (
        <button type="button" className="text-xs text-brand-800 underline" onClick={() => setAlle(true)}>
          auch Parzellen ausser Futterbau zeigen
        </button>
      )}
      <p className="text-sm" data-testid="flaeche-summe">
        Weidefläche: <b>{fmtNum(summe / 100, 2)} ha</b> ({gewaehlt.length} Parzellen)
      </p>
      {z.direkt && (
        <p className="text-xs text-gray-600">
          Direkt eingetragen: Die Weidefläche der Woche steht in ha in der Wochenkarte. Gewählte Parzellen geben den Vorschlag dafür und erscheinen in der
          Übersicht je Parzelle.
        </p>
      )}
      <button type="button" className="btn-primary" disabled={!gewaehlt.length && !z.direkt} onClick={() => onWeiter(gewaehlt)}>
        Weiter
      </button>
    </>
  )
}

function SystemSchritt({ z, onWeiter }: { z: WeideSaison; onWeiter: (t: Partial<WeideSaison>) => void }) {
  if ((z.tierart ?? 'milchkuehe') !== 'milchkuehe') return <ZuschlagSchritt z={z} onWeiter={onWeiter} />
  const [system, setSystem] = useState<Weidesystem>(z.system)
  const [distanz, setDistanz] = useState(String(z.distanz_m))
  const [hoehe, setHoehe] = useState(String(z.hoehe_m))
  const [eigen, setEigen] = useState(z.zuschlag_pct != null)
  const [zuschlag, setZuschlag] = useState(feld(z.zuschlag_pct))
  const d = zahl(distanz) ?? 0
  const h = zahl(hoehe) ?? 0
  const tab = weidezuschlagPct(system, d, h)
  const eigenV = zahl(zuschlag)
  const ok = d >= 0 && h >= 0 && (!eigen || (eigenV != null && eigenV >= 0 && eigenV <= 100))
  return (
    <>
      <p className="text-xs text-gray-600">
        Weidegang braucht Energie: Agroscope schlägt je nach Weidesystem und Weg einen Zuschlag zur Erhaltung vor (Grünes Buch, Tab. 7.9). Der Weg zählt viermal am
        Tag (Hin und Zurück zu zwei Melkzeiten); Höhenmeter zählen zehnfach.
      </p>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Weidesystem">
        {(Object.keys(WEIDESYSTEM_LABEL) as Weidesystem[]).map((s) => (
          <button key={s} type="button" aria-pressed={s === system} className={`chip ${s === system ? 'chip-on' : 'chip-off'}`} onClick={() => setSystem(s)}>
            {WEIDESYSTEM_LABEL[s]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-1">
          Weg vom Stall zu den Weiden (Mittel)
          <input className="inp w-20 text-right" inputMode="numeric" aria-label="Distanz in Metern" value={distanz} onChange={(e) => setDistanz(e.target.value)} /> m
        </label>
        <label className="flex items-center gap-1">
          Höhenunterschied
          <input className="inp w-16 text-right" inputMode="numeric" aria-label="Höhenunterschied in Metern" value={hoehe} onChange={(e) => setHoehe(e.target.value)} /> m
        </label>
      </div>
      <p className="text-sm" data-testid="zuschlag">
        Zuschlag nach Agroscope: <b>Erhaltung + {tab} %</b>
      </p>
      <label className="flex min-h-6 flex-wrap items-center gap-2 text-xs text-gray-600">
        <input type="checkbox" checked={eigen} onChange={(e) => setEigen(e.target.checked)} />
        eigenen Zuschlag verwenden
        {eigen && <input className="inp w-16 text-right" inputMode="decimal" aria-label="Eigener Zuschlag in Prozent" value={zuschlag} onChange={(e) => setZuschlag(e.target.value)} />}
        {eigen && '%'}
      </label>
      <button type="button" className="btn-primary" disabled={!ok} onClick={() => onWeiter({ system, distanz_m: Math.round(d), hoehe_m: Math.round(h), zuschlag_pct: eigen ? eigenV : null })}>
        Weiter
      </button>
    </>
  )
}

/** Andere Tierarten: Zuschlag für Weidegang nach dem Grünen Buch (Schaf, Ziege, Mutterkuh), eigener Wert möglich */
function ZuschlagSchritt({ z, onWeiter }: { z: WeideSaison; onWeiter: (t: Partial<WeideSaison>) => void }) {
  const k = TIERARTEN[z.tierart]
  const [eigen, setEigen] = useState(z.zuschlag_pct != null)
  const [zuschlag, setZuschlag] = useState(feld(z.zuschlag_pct))
  const v = zahl(zuschlag)
  const ok = !eigen || (v != null && v >= 0 && v <= 100)
  return (
    <>
      <p className="text-xs text-gray-600">
        Weidegang braucht Energie. Für {k.label} schlägt das Grüne Buch von Agroscope einen Zuschlag zur Erhaltung vor:
      </p>
      <p className="text-sm" data-testid="zuschlag">
        Zuschlag: <b>Erhaltung + {k.zuschlagPct} %</b>
      </p>
      <label className="flex min-h-6 flex-wrap items-center gap-2 text-xs text-gray-600">
        <input type="checkbox" checked={eigen} onChange={(e) => setEigen(e.target.checked)} />
        eigenen Zuschlag verwenden (z. B. steiles Gelände)
        {eigen && <input className="inp w-16 text-right" inputMode="decimal" aria-label="Eigener Zuschlag in Prozent" value={zuschlag} onChange={(e) => setZuschlag(e.target.value)} />}
        {eigen && '%'}
      </label>
      <button type="button" className="btn-primary" disabled={!ok} onClick={() => onWeiter({ zuschlag_pct: eigen ? v : null })}>
        Weiter
      </button>
    </>
  )
}

function RationSchritt({ jahr, posten, onWeiter }: { jahr: number; posten: RationPosten[]; onWeiter: () => void }) {
  const [entwurf, setEntwurf] = useState<RationPosten[]>(posten)
  const speichern = (p: RationPosten[]) => {
    rationSpeichern(db(), `${jahr}-01-01`, p)
    onWeiter()
  }
  return (
    <>
      <p className="text-xs text-gray-600">
        Was bekommen die Tiere an Weidetagen im Stall, je Tier und Tag (kg Futter wie gefüttert)? Wer Kraftfutter einzeln zuteilt, nimmt den Herdenschnitt. Ändert
        sich die Ration später, lässt sie sich beim Wochenabschluss anpassen.
      </p>
      <RationEditor posten={entwurf} onChange={setEntwurf} jahr={jahr} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={!entwurf.some((p) => p.kg_fs > 0)} onClick={() => speichern(entwurf)}>
          Ration übernehmen
        </button>
        <button type="button" className="btn" onClick={() => speichern([])}>
          Keine Stallration (nur Weide)
        </button>
      </div>
    </>
  )
}

function MessartSchritt({ z, onWeiter }: { z: WeideSaison; onWeiter: (m: WeideSaison['messart']) => void }) {
  const [m, setM] = useState<WeideSaison['messart']>(z.messart ?? 'herbometer')
  return (
    <>
      <p className="text-xs text-gray-600">
        Die Wuchshöhe zeigt, ob Fläche und Tiere zusammenpassen. Gemessen wird beim Ein- und beim Austrieb (Eingangs- und Ausgangshöhe), am besten immer gleich:
        Herbometer und Zollstock ergeben verschiedene Zahlen. Erfasst wird sie als Pflege «Grasaufwuchshöhe» oder beim Wochenabschluss.
      </p>
      <p className="text-xs text-gray-500">
        Wie viele Messpunkte je Weide? Empfehlung der AGFF zur Weideführung <span className="rounded bg-amber-100 px-1 text-amber-900">zu prüfen</span>
      </p>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Messart">
        {MESSARTEN.map((x) => (
          <button key={x} type="button" aria-pressed={x === m} className={`chip ${x === m ? 'chip-on' : 'chip-off'}`} onClick={() => setM(x)}>
            {MESSART_LABEL[x]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" onClick={() => onWeiter(m)}>
          Weiter
        </button>
        <button type="button" className="btn" onClick={() => onWeiter(null)}>
          Ohne Messung weiter
        </button>
      </div>
    </>
  )
}

function WochentagSchritt({ z, jahr, onWeiter }: { z: WeideSaison; jahr: number; onWeiter: (t: Partial<WeideSaison>) => void }) {
  const [w, setW] = useState(z.wochenende)
  const [beginn, setBeginn] = useState(z.weidebeginn ?? '')
  const [ende, setEnde] = useState(z.weideende ?? '')
  // direkt eingetragen: ohne Weidebeginn weiss die App nicht, ab wann Wochen fällig sind
  const ok = !z.direkt || (beginn.startsWith(`${jahr}-`) && (!ende || ende >= beginn))
  return (
    <>
      <p className="text-xs text-gray-600">
        Eine Weidewoche hat 7 Tage. Am Tag nach dem letzten Tag steht auf «Heute» die Karte «Weidewoche abschliessen». Passend zur Milchabrechnung wählen.
      </p>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        Die Woche endet am
        <select className="inp" aria-label="Letzter Tag der Woche" value={w} onChange={(e) => setW(Number(e.target.value))}>
          {WOCHENTAGE.map((t, i) => (
            <option key={t} value={i}>
              {t}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-gray-500">Abschluss jeweils am {WOCHENTAGE[(w + 1) % 7]}.</p>
      {z.direkt && (
        <div className="space-y-1 rounded border border-gray-200 p-2 text-sm" data-testid="direkt-saison">
          <p className="text-xs text-gray-600">Direkt eingetragen: Ab Weidebeginn erscheint jede Woche die Karte «Weidewoche abschliessen», bis zum Weideende.</p>
          <label className="flex flex-wrap items-center gap-2">
            Weidebeginn
            <input type="date" className="inp" aria-label="Weidebeginn der Saison" value={beginn} min={`${jahr}-01-01`} max={`${jahr}-12-31`} onChange={(e) => setBeginn(e.target.value)} />
          </label>
          <label className="flex flex-wrap items-center gap-2">
            Weideende (wenn bekannt)
            <input type="date" className="inp" aria-label="Weideende der Saison" value={ende} min={beginn || `${jahr}-01-01`} max={`${jahr}-12-31`} onChange={(e) => setEnde(e.target.value)} />
          </label>
        </div>
      )}
      <button
        type="button"
        className="btn-primary"
        disabled={!ok}
        onClick={() => onWeiter(z.direkt ? { wochenende: w, weidebeginn: beginn || null, weideende: ende || null } : { wochenende: w })}
        data-testid="assistent-fertig"
      >
        Fertig einrichten
      </button>
    </>
  )
}

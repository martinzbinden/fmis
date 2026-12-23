import type { ReactNode } from 'react'
import Modal from '@fmis/core/Modal'
import BoardCardView from './BoardCardView'
import LactationSpark from './LactationSpark'
import type { SccLevel } from '../lib/herdContext'
import { LitterLambs } from './NursingLambs'
import type { BoardCard } from '../lib/board'
import type { CardMode } from '../lib/cardProfiles'
import type { CardSummaryModel } from '../lib/cardSummary'
import type { CardFieldKey } from '../lib/cardFields'
import type { MeatValue } from '../lib/meatValue'
import type { LactationLevel } from '../lib/lactationTrend'
import type { Lamb } from '../lib/lambs'
import type { MilkCurvePoint } from '../lib/cardInfo'
import MilkCurveSpark from './MilkCurveSpark'
import LambCurve from './LambCurve'
import { DEFAULT_GAIN_LIMITS, LEVEL_CLASS } from '../lib/lambGainLimits'

// Legende der Dashboard-Karten (Knopf ⓘ): eine Musterkarte mit erfundenen Werten, gerendert mit derselben Karte wie
// im Dashboard, darunter jedes Element mit einem Beispiel und seiner Bedeutung.

const LEVELS: LactationLevel[] = [
  { lactation_number: 1, level: 1.08, running: false, tests: 8 },
  { lactation_number: 2, level: 0.96, running: false, tests: 8 },
  { lactation_number: 3, level: 0.62, running: false, tests: 7 },
  { lactation_number: 4, level: 0.9, running: true, tests: 4 },
]
const SCC_LEVELS: SccLevel[] = [
  { lactation_number: 1, scc: 90, tests: 8 },
  { lactation_number: 2, scc: 150, tests: 8 },
  { lactation_number: 3, scc: 420, tests: 7 },
  { lactation_number: 4, scc: 300, tests: 4 },
]

const SAMPLE: BoardCard = {
  id: 'muster',
  laufNr: '123',
  earTag: 'CH113999990017',
  shortTag: '9999.9001',
  name: null,
  sex: 'w',
  birthDate: '2021-03-20',
  ageMonths: 68,
  groupId: null,
  listIds: [],
  dry: false,
  nursing: 1,
  pregnancy: null,
  expectedBirth: null,
  lastBirth: '2026-10-21',
  daysSinceBirth: 24,
  parity: 4,
  lactationNumber: 4,
  litterMean: 2.3,
  lastLitterSize: 3,
  litterAlive: 3,
  litterDead: 0,
  ltlMilk: 0.84,
  performanceRel: 1.05,
  idxPerformance: 108,
  scc12m: 245,
  idxScc: 96,
  sccRelPeers: 128,
  levels: LEVELS,
  sccLevels: SCC_LEVELS,
  trend: 'fallend',
  weighings: 4,
  lactationStart: '2026-10-21',
  lastScc: { value: 105, date: '2026-11-04' },
  lastLabTest: { date: '2026-11-04', scc: 105, lab: true, milk: 2.1, fat: 6.2, protein: 5.1, lactose: 4.8, urea: 28 },
  intervalDays: 362,
  lambMilk: { lambs: 2, missing: 1, totalKg: 52, perDay: 1.9 },
  breedingValue: 112,
  breedingEstimate: null,
  reasons: [{ area: 'euter', weight: 2, text: 'Zellzahl hoch' }],
  reasonScore: 2,
  healthDays12m: 0,
}

const SAMPLE_MEAT: MeatValue = { band: 'schaf', kind: 'Schaf', ageDays: 2087, kg: 27, pricePerKg: 6.3, gross: 170.1, net: 158.9 }
// Beispiel für die Legende (Zahlen nur zur Darstellung): nicht klassiert, daher «VK T3?»
const SAMPLE_CATTLE_MEAT: MeatValue = {
  band: 'kuh',
  kind: 'Kuh',
  ageDays: 2087,
  kg: 300,
  pricePerKg: 10,
  gross: 3000,
  net: 3000,
  basis: { classLabel: 'VK T3', classAssumed: true, classNote: 'nicht klassiert, Annahme T3', liveKg: 625, yieldPct: 0.48, weightMeasured: false, weightNote: 'Messband', priceNote: 'VK T3 10.00', priceWeek: 'Proviande', fees: 0 },
}
const ALL_FIELDS: CardFieldKey[] = ['lambMilk', 'milk', 'scc', 'spark', 'ltl', 'zw', 'litter', 'interval', 'weighings', 'contents', 'milkCurve', 'meat']
// erfundene Milch dieser Laktation: Prüfungen voll, Milchwägungen (× Melkungen) hohl
const SAMPLE_MILK: MilkCurvePoint[] = [
  { date: '2026-10-28', dim: 7, kg: 1.6, official: false },
  { date: '2026-11-04', dim: 14, kg: 2.1, official: true },
  { date: '2026-11-10', dim: 20, kg: 1.9, official: false },
]
// erfundenes Lamm mit drei Wägungen
const SAMPLE_LAMB: Lamb = {
  key: 'muster-lamm',
  offspringId: null,
  animalId: 'muster-lamm',
  earTag: 'CH113999990024',
  lauf_nr: '456',
  name: null,
  sex: 'w',
  birthDate: '2026-10-01',
  ageDays: 44,
  damId: null,
  litter: 2,
  litterIndex: 1,
  reportedAt: null,
  birthWeight: 4.2,
  weights: [
    { date: '2026-10-22', kg: 9.8 },
    { date: '2026-11-11', kg: 14.6 },
  ],
  gainPerDay: 254,
  birthEstimate: null,
  gainEstimated: null,
  weanDate: null,
  nursing: true,
  bucketFrom: null,
  suckling: true,
}
const SAMPLE_YOUNG: BoardCard = {
  ...SAMPLE,
  id: 'muster-lamm',
  laufNr: '456',
  earTag: 'CH113999990024',
  shortTag: '9999.9002',
  birthDate: '2026-10-01',
  ageMonths: 1,
  nursing: 0,
  lastBirth: null,
  daysSinceBirth: null,
  parity: null,
  lactationNumber: null,
  litterMean: null,
  lastLitterSize: null,
  litterAlive: null,
  litterDead: null,
  levels: [],
  sccLevels: [],
  trend: null,
  weighings: 0,
  lactationStart: null,
  lastScc: null,
  lastLabTest: null,
  lambMilk: null,
  reasons: [],
  reasonScore: 0,
}

const TIP = { title: '', rows: [] }
/** Kurzfassung derselben Mustertiere (lib/cardSummary.ts) */
const SHORT: CardSummaryModel = {
  phase: 'laktierend',
  figure: { text: '1 kg', lines: ['je Melkung', 'vor 4 T.'], tone: 'neutral', tip: null },
  missing: null,
  index: { value: 108, tone: 'good', trend: 'steigend', tip: TIP },
  curve: { points: SAMPLE_MILK, untilDay: 24, tip: TIP },
  lab: {
    values: [
      { key: 'scc', label: 'Zellzahl', value: "105'", high: false },
      { key: 'fat', label: 'Fett', value: '6.2 %', high: false },
      { key: 'protein', label: 'Eiweiss', value: '5.1 %', high: false },
    ],
    when: 'vor 10 T.',
    tip: TIP,
  },
  growth: null,
  gain: null,
  young: { litter: { birthDate: '', young: ['saugt', 'weg', 'weg'] }, text: '1 saugt' },
  repro: { text: 'nicht belegt', sub: null, tone: 'neutral' },
  facts: [],
  choice: null,
  showsWeight: false,
}
const SHORT_YOUNG: CardSummaryModel = {
  ...SHORT,
  phase: 'jungtier',
  figure: { text: '14.6 kg', lines: ['vor 3 T.'], tone: 'neutral', tip: null },
  index: { value: 104, tone: 'neutral', trend: null, tip: TIP },
  curve: null,
  lab: null,
  growth: { curve: SAMPLE_LAMB, tip: TIP },
  gain: { text: '254 g/Tag', since: 'seit Geburt', level: 'gut' },
  young: null,
  repro: null,
  facts: ['saugt'],
  choice: { key: 'eher_ja', label: 'eher ja' },
  showsWeight: true,
}

function Item({ sample, title, children }: { sample: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3 border-t border-gray-100 py-2.5">
      <div className="flex w-28 shrink-0 items-start justify-center pt-0.5">{sample}</div>
      <div className="min-w-0 text-sm text-gray-800">
        <div className="font-semibold text-gray-900">{title}</div>
        <div className="text-gray-700">{children}</div>
      </div>
    </li>
  )
}

const chip = (cls: string, text: string) => <span className={`rounded px-1.5 py-0.5 text-[0.73rem] font-medium ${cls}`}>{text}</span>

export default function CardLegend({ species, mode, onClose }: { species: 'sheep' | 'cattle'; /** Musterkarten so, wie die Karten gerade aussehen */ mode: CardMode; onClose: () => void }) {
  const short = mode === 'kurz'
  const sheep = species === 'sheep'
  const young = sheep ? 'Lämmer' : 'Kälber'
  return (
    <Modal title="Legende der Karten" onClose={onClose} dirty={false}>
      <p className="mb-2 text-sm text-gray-700">
        Musterkarten mit erfundenen Werten. Eine Karte antippen öffnet die Tier-Info bildschirmgross, mit ‹ › geht es zum nächsten Tier der Spalte. Was auf den Karten steht, wählst du im Menü «Karte»: <b>Kurzfassung</b> ist eine kleine Tier-Info (Vorgabe). <b>Felder nach Tier</b> zeigt jeder Karte das Wichtigste für ihr Tier (Laktierende: Wägung, Gehalte und Milch dieser Laktation; {young}: Gewicht und Zunahmen; {!sheep && 'Rinder (ab 12 Monaten, ohne Abkalbung): Gewicht, Belegung, erwartete Geburt und Fleischwert; '}Galt: erwartete Geburt und Belegung; {sheep ? 'Böcke' : 'Stiere'}: Zuchtwert und Fleischwert), je Gruppe von Tieren änderbar. <b>Eigene Auswahl</b> zeigt auf allen Karten dieselben Zeilen. Minigrafiken nennen am PC mit der Maus darauf die wichtigsten Zahlen, bei gewählten Feldern auch beim Antippen.
      </p>
      <div className="pointer-events-none mb-3 rounded-xl bg-gray-100 p-2" aria-label="Musterkarte">
        <BoardCardView
          card={SAMPLE}
          moduleKey={sheep ? 'dairy_schafe' : 'dairy'}
          today="2026-11-14"
          colors={[]}
          filterNames={[]}
          selected={false}
          expanded={false}
          pendingTo={null}
          canDrag={false}
          onSelect={() => undefined}
          onDragCard={() => undefined}
          onDragHandle={() => undefined}
          meat={short ? null : sheep ? SAMPLE_MEAT : SAMPLE_CATTLE_MEAT}
          lastMilk={{ date: '2026-11-10', kg: 0.95, perMilking: true }}
          milkPoints={SAMPLE_MILK}
          summary={short ? SHORT : null}
          fields={short ? [] : ALL_FIELDS.filter((k) => sheep || (k !== 'litter' && k !== 'lambMilk'))}
        />
        <div className="mt-2">
          <BoardCardView
            card={SAMPLE_YOUNG}
            moduleKey={sheep ? 'dairy_schafe' : 'dairy'}
            today="2026-11-14"
            colors={[]}
            filterNames={[]}
            selected={false}
            expanded={false}
            pendingTo={null}
            canDrag={false}
            onSelect={() => undefined}
            onDragCard={() => undefined}
            onDragHandle={() => undefined}
            lamb={SAMPLE_LAMB}
            summary={short ? SHORT_YOUNG : null}
            fields={short ? [] : ['growth']}
          />
        </div>
      </div>

      <ul>
        <Item title="Kopf der Karte" sample={<span className="text-lg font-bold">123</span>}>
          Laufnummer, kurze Ohrmarke, Geschlecht, Alter. Das Kästchen wählt die Karte aus (mehrere gleichzeitig), am Griff ⠿ ziehen verschiebt sie in eine andere Spalte. Antippen öffnet die Tier-Info, die unterstrichene Nummer ihre eigene Seite.
        </Item>
        <Item title="Kurzfassung" sample={<span className="text-xl font-bold text-gray-900">1 kg</span>}>
          Gross die wichtigste Zahl der Lebensphase: letzte Wägung, bei galten Tieren der Termin, sonst das Gewicht. Rechts der Index (100 = Mittel der Herde) mit Tendenz. Darunter Milchkurve und letzte Prüfung (ZZ = Zellzahl in Tausend, F = Fett %, E = Eiweiss %, <span className="font-semibold text-red-700">▲</span> über der Grenze), die Jungen und die Fortpflanzung auf einer Zeile. {sheep ? 'Lämmer' : 'Kälber'}: Gewichtsverlauf und Zunahme (▲ gut, ● mittel, ▼ tief), Aufzucht und Zuchtauswahl. Was fehlt, steht nicht auf der Karte.
        </Item>
        <Item title="Mehr" sample={<span className="text-[0.73rem] font-medium text-gray-600">▾ Mehr</span>}>
          Nur bei gewählten Feldern: klappt Geldbilanz, Punkte der Empfehlung, Trächtigkeit, Leistung und Ausmerzgründe auf. In der Kurzfassung stehen sie in der Tier-Info.
        </Item>
        <Item title="Belegung, Trächtigkeit, trocken" sample={<span className="flex flex-wrap gap-1">{chip('bg-rose-100 text-rose-900', '♥ 18')}{chip('bg-sky-100 text-sky-900', '🤰 79')}{chip('bg-orange-100 text-orange-900', 'leer')}</span>}>
          ♥ belegt, Zahl = Tage seit der Meldung. 🤰 trächtig (Untersuchung), Zahl = Tage seit der Belegung. «leer» nach der letzten Belegung festgestellt, ♥? unsicher. Es zählt nur, was seit der letzten Geburt gemeldet ist. «trocken» heisst nicht in Milch.
        </Item>
        <Item title="Ausmerzgründe" sample={chip('bg-red-100 text-red-900', '⚠ 1')}>
          Anzahl Gründe der Ausmerzliste (z.B. Zellzahl, Fruchtbarkeit). Im Klartext stehen sie in der Tier-Info.
        </Item>
        <Item title="Letzter Wurf" sample={<LitterLambs litter={{ birthDate: '', young: ['saugt', 'weg', 'tot'] }} sheep={sheep} width={21} />}>
          Ein Symbol je Junges des letzten Wurfs. Kräftig = saugt noch (läuft mit der Mutter mit, unter 120 Tagen, nicht abgesetzt), blass = abgesetzt oder am Eimer, blass und rot durchgestrichen = tot (Totgeburt oder verendet). Verkaufte oder geschlachtete gelten als abgesetzt. Antippen oder darauf zeigen nennt die Zahlen als Satz.
        </Item>
        {sheep && (
          <Item title="Fleischwert" sample={chip('bg-stone-200 text-stone-900', '≈ 159 Fr.')}>
            Geschätzter Schlachterlös am Schlachttermin und Proviande-Preis, nach Abzügen. Lämmer nach Alter (bis 120 Tage 15.8 kg, bis 210 Tage 17 kg, älter 20 kg), Schafe nach Laktationstagen (frisch abgelammt 21 kg, ab 200 Tagen 25 kg). Gewichte und Preise stellst du unter «⚙️ Einstellungen» ein (erscheint, wenn der Fleischwert auf der Karte oder in den Summen gewählt ist). Der Balken darunter hat eine feste Skala von 0 bis 330 Fr. (schweres Lamm, 21 kg Schlachtgewicht, Klasse C3). Seine Farbe geht mit dem Wert von Orange über Gelb nach Grün. Die kleinen senkrechten Striche sind Grenzen: schwere Aue (36 kg SG, SM T3) und schweres Lamm (21 kg SG) in den Klassen T3, H3 und C3, jeweils nach Abzügen. Ein Tipp auf den Balken zeigt die Werte. Aufgeklappt («Mehr») steht die Rechnung: Gewicht × Preis je kg, Abzüge, Klasse und Preiswoche. Das grüne Feld oben in der Spalte ist die Summe aller Karten (siehe «Fleischwert-Balken der Spalte»).
          </Item>
        )}
        {!sheep && (
          <Item title="Gewicht" sample={<span className="text-[0.73rem] text-gray-700">412 kg · Messband · vor 3 T.<br />≈ 780 g/Tag seit Geburt</span>}>
            Letztes Lebendgewicht, gleich ob mit der Waage, dem Messband (aus dem Brustumfang gerechnet) oder von Auge, und vor wie vielen Tagen. Schlachtgewichte von Auge zählen nicht. Die Zunahme rechnet ab dem erfassten Geburtsgewicht, sonst ab der ersten Messung («seit» mit Datum). «≈ … seit Geburt»: nur eine Messung und kein Geburtsgewicht, dann mit dem Mittel der erfassten Geburtsgewichte. Antippen (am PC: Maus darauf) nennt die letzten Messungen. Gemessen wird unter «Rinder messen».
          </Item>
        )}
        {!sheep && (
          <Item title="Fleischwert" sample={<span className="text-[0.73rem] text-gray-700">≈ 3000 Fr. · VK T3? 300 kg</span>}>
            Geschätzter Schlachterlös am Schlachttermin: Schlachtgewicht (SG) × Proviande-Wochenpreis der Klasse. Vorne die Kategorie (KV Kalb, MT/MA Muni, OB Ochse, RG Rind, VK Kuh) und die Klasse nach CH-TAX: Fleischigkeit (C, H, +T, T, −T, A, X) und Fettgewebe (1–5). Ein <b>?</b> heisst nicht klassiert: gerechnet wird dann mit T3. Das Gewicht stammt aus der jüngsten Wägung, Messband- oder Augenschätzung, sonst aus Alter und Rasse; vom Lebendgewicht zum SG mit der Ausbeute der Proviande-Tabelle. Aufgeklappt («Mehr») steht die ganze Rechnung, z.B. «ca. 625 kg LG × 48 % Ausbeute = ca. 300 kg SG» und «ca. 300 kg SG × 10.00 Fr./kg = 3’000 Fr.», mit Klasse, Preiswoche und Herkunft des Gewichts; «ca.» heisst geschätzt oder Vorgabe. Dort oder in der Tier-Info klassierst du das Tier oder erfasst ein Gewicht.
          </Item>
        )}
        {sheep && (
          <Item
            title="Fleischwert-Balken der Spalte"
            sample={
              <span className="flex h-3 w-24 overflow-hidden rounded-full ring-1 ring-gray-300">
                <span className="h-full bg-lime-300" style={{ width: '15%' }} />
                <span className="h-full bg-green-500" style={{ width: '20%' }} />
                <span className="h-full bg-green-800" style={{ width: '30%' }} />
                <span className="h-full bg-stone-500" style={{ width: '35%' }} />
              </span>
            }
          >
            Das grüne Feld oben in jeder Spalte zeigt den geschätzten Fleischwert der ganzen Spalte als Balken mit Bereichen: <span className="font-semibold text-lime-700">hellgrün</span> Lämmer bis 120 Tage, <span className="font-semibold text-green-600">grün</span> Lämmer bis 210 Tage, <span className="font-semibold text-green-900">dunkelgrün</span> ältere Lämmer, <span className="font-semibold text-stone-600">grau</span> Schafe. Die Breite ist der Anteil am Wert der Spalte, darunter stehen Anzahl und Franken je Bereich.
          </Item>
        )}
        <Item title="Milch" sample={<span className="text-[0.73rem] text-gray-700">108 Pt – 105 % <span className="font-bold text-green-700">↗</span></span>}>
          <b>Pt</b>: Leistungsindex im Vergleich mit der ganzen Herde. 100 ist der Durchschnitt, 10 Punkte sind eine Streuung. Höher ist besser.<br />
          <b>%</b>: Leistung in Prozent der gleichaltrigen Tiere. 100 % ist gleich, mehr ist besser.<br />
          <b>Pfeil</b>: Tendenz über die Laktationen, nur bei mindestens zwei bewerteten Laktationen: <span className="font-bold text-green-700">↗</span> steigend, <span className="font-bold text-gray-600">→</span> stabil, <span className="font-bold text-red-700">↘</span> fallend (ab 5 Punkten je Laktation).
        </Item>
        <Item title="Zellzahl" sample={<span className="text-[0.73rem] text-gray-700">245'000 · 96 Pt (128 %)</span>}>
          <b>Zahl</b>: Zellzahl im Mittel der letzten 12 Monate (geometrisches Mittel), Zellen/ml.<br />
          <b>Pt</b>: Zellzahl-Index im Vergleich mit der Herde. 100 ist der Durchschnitt, <i>höher ist besser</i> (tiefe Zellzahl gibt einen hohen Index).<br />
          <b>(%)</b>: Zellzahl in Prozent der Gleichaltrigen. 100 % ist gleich, <i>tiefer ist besser</i>, 128 % sind 28 % mehr Zellen als die Gleichaltrigen.
        </Item>
        <Item title="Laktationen (Minigrafik)" sample={<LactationSpark levels={LEVELS} scc={SCC_LEVELS} />}>
          Ein Balken je Laktation, die Zahl darunter ist die Laktationsnummer. Die Höhe zeigt das Leistungsniveau gegenüber der Herde, die gestrichelte Linie ist das Herdenmittel (100 %).<br />
          <span className="font-semibold text-gray-900">Dunkel</span>: abgeschlossene Laktation ab 80 % der Herde. <span className="font-semibold text-orange-600">Orange</span>: unter 80 % der Herde (hier die 3.). <span className="font-semibold text-gray-600">Hell mit gestricheltem Rand</span>: laufende Laktation, noch nicht abgeschlossen.<br />
          <span className="font-semibold text-red-600">Rote Linie</span>: Zellzahl im Mittel je Laktation (eigene Skala von 50'000 unten bis 2 Mio. oben, logarithmisch). Steigt die Linie, hat das Tier mehr Zellen. Antippen (am PC: Maus darauf) nennt je Laktation die % der Herde und die Zellzahl.
        </Item>
        {sheep && (
          <Item title="Milch der Lämmer" sample={<span className="text-[0.73rem] text-gray-700">≈ 1.9 kg/Tag · 52 kg</span>}>
            Geschätzte Milch, die die Lämmer des letzten Wurfs bei der Mutter getrunken haben: Zuwachs zwischen der ersten Wägung (Geburt oder Ohrmarke) und dem Absetzen oder Wegnehmen, mal Milchfaktor (Vorgabe 5 kg Milch je kg Zuwachs). Es zählt nur bis zum Alter von 35 Tagen und bis zur Umstellung auf Eimer. «1 ohne Wägung» heisst, bei einem Lamm fehlt eine Wägung. Eine Näherung, keine Messung.
          </Item>
        )}
        <Item title="Lebenstagleistung" sample={<span className="text-[0.73rem] text-gray-700">0.84 kg</span>}>
          Milch je Lebenstag in kg.
        </Item>
        <Item title={sheep ? 'Zuchtwert (GZW)' : 'Zuchtwert (ISET)'} sample={<span className="text-[0.73rem] text-gray-700">112</span>}>
          Gesamtzuchtwert aus dem Herdebuch, höher ist besser.
        </Item>
        <Item title="Zuchtwert aus Abstammung" sample={<span className="text-[0.73rem] font-medium italic text-violet-800">≈ 106 <span className="not-italic rounded bg-violet-100 px-1 text-[0.73rem] font-semibold">Schätzung</span></span>}>
          Tiere ohne eigenen Zuchtwert bekommen eine eigene Schätzung: das Mittel von Mutter und Vater. Ist ein Elternteil unbekannt oder ohne Zuchtwert, zählt er als 100 (Mittel), der bekannte Elternteil also nur halb. Violett und kursiv, damit sie nie mit einem gemessenen Zuchtwert verwechselt wird. Der Tooltip nennt die Elternwerte. Gemessene Werte gehen vor, die Schätzung fliesst nirgends in Ausmerzliste oder Filter ein.
        </Item>
        {sheep && (
          <Item title="Wurf" sample={<span className="text-[0.73rem] text-gray-700">letzter 3 · Ø 2.3</span>}>
            Grösse des letzten Wurfs (inklusive tot Geborene) und Mittel aller Würfe.
          </Item>
        )}
        <Item title={sheep ? 'Ablammung' : 'Abkalbung'} sample={<span className="text-[0.73rem] text-gray-700">21.10.2026 (24 Tage)</span>}>
          Datum der letzten Geburt und die Tage seither.
        </Item>
        <Item title="Letzte Wägung" sample={<span className="text-[0.73rem] text-gray-700">1.0 kg · vor 4 T. (4 W.)</span>}>
          Zuletzt gewogene Milch dieser Laktation (auch die eigene Milchwägung, dann je Melkung) und vor wie vielen Tagen. In Klammern die Anzahl offizieller Prüfungen mit Gehalten seit der letzten Geburt. Fehlt eine Wägung, steht «keine in dieser Laktation». Ohne das Feld «Gehalte» steht hier auch die Zellzahl der letzten Prüfung.
        </Item>
        <Item title="Gehalte" sample={<span className="text-[0.73rem] text-gray-700">F 6.2 · E 5.1 · ZZ 105' · vor 10 T.</span>}>
          Fett %, Eiweiss % und Zellzahl (in Tausend je ml) der letzten Prüfung mit Labor in dieser Laktation, und vor wie vielen Tagen. Laktose und Harnstoff stehen in der Info (am PC Maus darauf, sonst «Mehr»).
        </Item>
        <Item title="Milch dieser Laktation (Minigrafik)" sample={<MilkCurveSpark points={SAMPLE_MILK} width={96} />}>
          Milch in kg je Tag über die Laktationstage. <b>Volle Punkte</b>: offizielle Prüfung (Tagesmilch). <b>Hohle Punkte</b>: eigene Milchwägung mal Melkungen pro Tag (Einstellung «Milch gegen Futter»). Antippen zeigt letzte und höchste Menge mit Laktationstag, den Schnitt und die Anzahl.
        </Item>
        <Item
          title="Gewicht und Tageszunahme (Minigrafik)"
          sample={
            <span className="flex w-24 flex-col items-center gap-0.5">
              <LambCurve lamb={SAMPLE_LAMB} limits={DEFAULT_GAIN_LIMITS[species]} compact showGain={false} className="w-full" />
              <span className={`rounded px-1 text-[0.73rem] font-semibold ${LEVEL_CLASS.gut}`}>254 g/Tag</span>
            </span>
          }
        >
          Nur bei {young}: letzte Wägung und vor wie vielen Tagen, darunter der Gewichtsverlauf und die Tageszunahme seit der Geburt in der Ampelfarbe (Grenzen wie unter Jungtiere → Wägen), daneben «zuletzt» die Zunahme seit der vorletzten Wägung. «≈» heisst mit geschätztem Geburtsgewicht gerechnet. Ohne Wägung steht «noch nicht gewogen».
        </Item>
        <Item title="Erwartete Geburt" sample={<span className="text-[0.73rem] text-gray-700">12.02.2027 · in 90 T. · trächtig</span>}>
          Aus der letzten Belegung plus Tragzeit, sonst aus einer Trächtigkeitsuntersuchung mit Wochen. «trächtig» = untersucht, «belegt» = nur belegt. Ist der Termin vorbei, steht rot «überfällig». «– (leer)»: nach der Belegung leer untersucht.
        </Item>
        <Item title={sheep ? 'Zwischenablammzeit' : 'Zwischenkalbezeit'} sample={<span className="text-[0.73rem] text-gray-700">Ø 362 Tage</span>}>
          Mittlere Tage zwischen zwei Geburten, ab zwei Geburten.
        </Item>
        <Item title="Farbiger Rand" sample={<span className="h-6 w-14 rounded-md border-2 border-orange-400 bg-orange-50" />}>
          Karten sind in der Farbe der eingefärbten Filter umrandet (z.B. «Leer» orange). Mehrere Filter geben mehrere Streifen unter dem Kopf.
        </Item>
      </ul>
    </Modal>
  )
}

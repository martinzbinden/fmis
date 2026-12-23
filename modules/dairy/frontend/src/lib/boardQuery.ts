// Texteingabe im Dashboard (pages/Board.tsx): neben Nummer oder Name auch Bedingungen wie «ZZ > 200» (Zellzahl über 200 Tsd.),
// «Alter > 6 J», «leer», «Gruppe = galt». Die Engine (Zerlegen, Auswerten, Vorschläge) liegt in core/frontend/src/query/engine.ts;
// hier stehen die Felder der Dashboard-Karten. Mehrere Bedingungen trennt «und», «&» oder «;».

import { describeCondition, matchesQuery as engineMatches, norm, parseQuery as engineParse, suggest as engineSuggest, type ParsedQuery, type QueryField } from '@fmis/core/query/engine'
import type { QueryPreset } from '@fmis/core/query/presets'
import { choiceValue, serviceDue, weanedOfLastLitter, type BoardCard, type ServiceRules } from './board'
import { isOpenChoice } from './breedingChoice'
import { preselectionLabel, type Preselection } from './lambRecommendation'
import { DEFAULT_STALL_RULES } from './stallRules'

export interface QueryContext {
  /** heute (ISO) */
  today: string
  groupName: (card: BoardCard) => string | null
  listNames: (card: BoardCard) => string[]
  /** geschätzter Fleischwert nach Abzügen (null = unbekannt) */
  meat?: (card: BoardCard) => number | null
  /** Milch gegen Futter bis zur nächsten Geburt (lib/milkFeed.ts): Bilanz in Fr. und Tagesmilch heute in kg */
  milkFeed?: (card: BoardCard) => { balance: number | null; dailyKg: number | null; correctedKg: number | null } | null
  /** Stall-Regeln «Ziel Erstkalbealter» und «besamen ab» der Gruppe des Tiers (lib/stallRules.ts); ohne: Vorgaben Rindvieh */
  serviceRules?: (card: BoardCard) => ServiceRules
}

const none = <T,>(v: T | null | undefined) => (v == null ? null : v)

export const QUERY_FIELDS: QueryField<BoardCard, QueryContext>[] = [
  { kind: 'num', key: 'zz', label: 'Zellzahl Ø 12 Monate', unit: 'Tsd./ml', aliases: ['zz', 'zellzahl', 'zellen', 'scc'], example: 'ZZ > 200', get: (c) => none(c.scc12m), normalize: (v) => (v >= 5000 ? v / 1000 : v) },
  { kind: 'num', key: 'zzidx', label: 'Zellzahl-Index (Herde)', unit: '', aliases: ['zzindex', 'zellzahlindex', 'indexzz', 'indexzellzahl'], example: 'Index ZZ < 95', get: (c) => none(c.idxScc) },
  { kind: 'num', key: 'zzgl', label: 'Zellzahl in % der Gleichaltrigen', unit: '%', aliases: ['zzgleichaltrige', 'zellzahlgleichaltrige', 'zzgl'], example: 'ZZ Gleichaltrige > 150', get: (c) => none(c.sccRelPeers) },
  { kind: 'num', key: 'milch', label: 'Milch-Index (Herde)', unit: '', aliases: ['indexmilch', 'milchindex', 'leistungsindex', 'milchidx'], example: 'Index Milch < 95', get: (c) => none(c.idxPerformance) },
  { kind: 'num', key: 'milchgl', label: 'Milch in % der Gleichaltrigen', unit: '%', aliases: ['milchgleichaltrige', 'leistunggleichaltrige', 'leistung', 'milchgl'], example: 'Leistung < 90', get: (c) => (c.performanceRel == null ? null : c.performanceRel * 100) },
  { kind: 'num', key: 'lakt', label: 'Laktationsnummer', unit: '', aliases: ['laktation', 'lakt'], example: 'Laktation >= 3', get: (c) => none(c.lactationNumber) },
  { kind: 'num', key: 'abl', label: 'Anzahl Ablammungen / Abkalbungen', unit: '', aliases: ['ablammungen', 'ablammung', 'abkalbungen', 'geburten', 'abl'], example: 'Ablammungen >= 4', get: (c) => none(c.parity) },
  {
    kind: 'num',
    key: 'alter',
    label: 'Alter',
    unit: 'Jahre',
    aliases: ['alter'],
    example: 'Alter > 6 J',
    get: (c) => (c.ageMonths == null ? null : c.ageMonths / 12),
    units: { j: 1, jahr: 1, jahre: 1, m: 1 / 12, mt: 1 / 12, monat: 1 / 12, monate: 1 / 12, t: 1 / 365.25, tag: 1 / 365.25, tage: 1 / 365.25 },
    defaultUnit: 'j',
  },
  { kind: 'num', key: 'tageabl', label: 'Tage seit der letzten Geburt', unit: 'Tage', aliases: ['tageseitablammung', 'tageseitgeburt', 'tageseitabkalbung', 'laktationstag', 'tsa'], example: 'Tage seit Ablammung > 60', get: (c) => none(c.daysSinceBirth) },
  {
    kind: 'num',
    key: 'tagebisgeburt',
    label: 'Tage bis zur erwarteten Geburt',
    unit: 'Tage',
    aliases: ['tagebisgeburt', 'tagebisablammung', 'tagebisabkalbung', 'geburtin', 'tbg'],
    example: 'Tage bis Geburt <= 30',
    get: (c, ctx) => (c.expectedBirth ? Math.round((Date.parse(`${c.expectedBirth.slice(0, 10)}T00:00:00Z`) - Date.parse(`${ctx.today}T00:00:00Z`)) / 86_400_000) : null),
  },
  { kind: 'num', key: 'tagebel', label: 'Tage seit der letzten Belegung', unit: 'Tage', aliases: ['tageseitbelegung', 'tageseitbesamung', 'tageseitdeckung', 'tagebelegt', 'tsb'], example: 'Tage seit Belegung < 30', get: (c) => c.lastService?.daysAgo ?? null },
  { kind: 'num', key: 'belegungen', label: 'Belegungen seit der letzten Geburt', unit: 'Anzahl', aliases: ['belegungen', 'besamungen', 'anzahlbelegungen'], example: 'Belegungen >= 3', get: (c) => c.servicesSinceBirth ?? 0 },
  { kind: 'num', key: 'wurf', label: 'Letzter Wurf (Anzahl)', unit: '', aliases: ['wurf', 'letzterwurf', 'wurfgroesse'], example: 'Wurf >= 3', get: (c) => none(c.lastLitterSize) },
  { kind: 'num', key: 'wurfmittel', label: 'Wurfgrösse Ø', unit: '', aliases: ['wurfmittel', 'wurfschnitt'], example: 'Wurfmittel > 2', get: (c) => none(c.litterMean) },
  { kind: 'num', key: 'zw', label: 'Zuchtwert (eigener, sonst Schätzung)', unit: '', aliases: ['zuchtwert', 'zw', 'gzw', 'iset'], example: 'Zuchtwert > 105', get: (c) => c.breedingValue ?? c.breedingEstimate?.value ?? null },
  { kind: 'num', key: 'ltl', label: 'Lebenstagleistung', unit: 'kg', aliases: ['lebenstagleistung', 'ltl'], example: 'LTL > 1', get: (c) => none(c.ltlMilk) },
  { kind: 'num', key: 'zwz', label: 'Zwischenablammzeit', unit: 'Tage', aliases: ['zwischenablammzeit', 'zwischenzeit', 'zwischenkalbezeit', 'zwz'], example: 'Zwischenzeit > 400', get: (c) => none(c.intervalDays) },
  { kind: 'num', key: 'saugend', label: 'Saugende Lämmer / Kälber', unit: 'Anzahl', aliases: ['saugend', 'saugende', 'laemmer', 'kaelber'], example: 'Lämmer >= 2', get: (c) => c.nursing },
  { kind: 'num', key: 'abgesetzt', label: 'Abgesetzte Lämmer letzter Wurf', unit: 'Anzahl', aliases: ['abgesetzt', 'abgesetzte'], example: 'Abgesetzt >= 2', get: (c) => weanedOfLastLitter(c) },
  { kind: 'num', key: 'gruende', label: 'Anzahl Ausmerzgründe', unit: '', aliases: ['ausmerzgruende', 'gruende', 'ausmerzen'], example: 'Gründe >= 2', get: (c) => c.reasons.length },
  { kind: 'num', key: 'behandlung', label: 'Behandlungstage 12 Monate', unit: 'Tage', aliases: ['behandlungstage', 'behandlungen'], example: 'Behandlungstage > 0', get: (c) => c.healthDays12m },
  { kind: 'num', key: 'lambmilch', label: 'Milch der Lämmer', unit: 'kg/Tag', aliases: ['laemmermilch', 'lambmilch'], example: 'Lämmermilch > 1.5', get: (c) => (c.lambMilk && c.lambMilk.lambs > 0 ? c.lambMilk.perDay : null) },
  { kind: 'num', key: 'fleisch', label: 'Geschätzter Fleischwert', unit: 'Fr.', aliases: ['fleischwert', 'fleisch', 'fw'], example: 'Fleischwert > 150', get: (c, ctx) => ctx.meat?.(c) ?? null },
  { kind: 'num', key: 'bilanz', label: 'Milch − Futter bis Geburt', unit: 'Fr.', aliases: ['bilanz', 'milchfutter', 'milchgegenfutter', 'mf'], example: 'Bilanz < 0', get: (c, ctx) => ctx.milkFeed?.(c)?.balance ?? null },
  { kind: 'num', key: 'tagesmilch', label: 'Tagesmilch heute (Schätzung aus letzter Wägung)', unit: 'kg', aliases: ['tagesmilch', 'milchheute', 'milchkg', 'tm'], example: 'Tagesmilch < 0.8', get: (c, ctx) => ctx.milkFeed?.(c)?.dailyKg ?? null },
  { kind: 'num', key: 'tagesmilchkorr', label: 'Tagesmilch korrigiert (mit Milch der saugenden Lämmer)', unit: 'kg', aliases: ['tagesmilchkorrigiert', 'tagesmilchkorr', 'korrigiert', 'milchkorr', 'tmk'], example: 'Tagesmilch korrigiert < 2', get: (c, ctx) => ctx.milkFeed?.(c)?.correctedKg ?? null },
  { kind: 'flag', key: 'leer', label: 'leer (nicht trächtig)', aliases: ['leer', 'nichttraechtig'], test: (c) => c.pregnancy?.result === 'nein' },
  { kind: 'flag', key: 'traechtig', label: 'trächtig', aliases: ['traechtig', 'tragend'], test: (c) => c.pregnancy?.result === 'ja' },
  { kind: 'flag', key: 'unsicher', label: 'Trächtigkeit unsicher', aliases: ['unsicher'], test: (c) => c.pregnancy?.result === 'unsicher' },
  { kind: 'flag', key: 'nichtuntersucht', label: 'nicht untersucht', aliases: ['nichtuntersucht', 'ununtersucht'], test: (c) => c.pregnancy == null && c.sex !== 'm' },
  { kind: 'flag', key: 'belegt', label: 'belegt seit der letzten Geburt', aliases: ['belegt', 'besamt', 'gedeckt'], test: (c) => (c.servicesSinceBirth ?? 0) > 0 },
  { kind: 'flag', key: 'nichtbelegt', label: 'nicht belegt seit der letzten Geburt', aliases: ['nichtbelegt', 'unbelegt'], test: (c) => (c.servicesSinceBirth ?? 0) === 0 && c.sex !== 'm' },
  { kind: 'flag', key: 'kb', label: 'letzte Belegung KB', aliases: ['kb', 'besamung'], test: (c) => c.lastService?.kind === 'kb' },
  { kind: 'flag', key: 'natursprung', label: 'letzte Belegung Natursprung', aliases: ['natursprung'], test: (c) => c.lastService?.kind === 'natursprung' },
  { kind: 'flag', key: 'trocken', label: 'trocken', aliases: ['trocken', 'galt'], test: (c) => c.dry },
  { kind: 'flag', key: 'mitjungen', label: 'mit saugenden Jungen', aliases: ['mitlaemmern', 'mitjungen', 'saugend'], test: (c) => c.nursing > 0 },
  { kind: 'flag', key: 'maennlich', label: 'männlich', aliases: ['maennlich', 'widder'], test: (c) => c.sex === 'm' },
  { kind: 'flag', key: 'weiblich', label: 'weiblich', aliases: ['weiblich'], test: (c) => c.sex === 'w' },
  { kind: 'flag', key: 'ohnegruppe', label: 'ohne Gruppe', aliases: ['ohnegruppe'], test: (c) => c.groupId == null },
  { kind: 'flag', key: 'zucht', label: 'zur Zucht gewählt (Zuchtauswahl «Zucht»)', aliases: ['zuchtlaemmer', 'zuchtlamm', 'zuchtkaelber', 'zuchtkalb', 'zurzucht', 'remonte'], test: (c) => c.choice === 'zucht' },
  { kind: 'flag', key: 'mast', label: 'zur Mast gewählt (Zuchtauswahl «Mast»)', aliases: ['mastlaemmer', 'mastlamm', 'mastkaelber', 'zurmast'], test: (c) => c.choice === 'mast' },
  {
    kind: 'flag',
    key: 'auswahloffen',
    label: 'Zuchtauswahl offen (Jungtier ohne Zucht/Mast)',
    aliases: ['auswahloffen', 'zuchtauswahloffen', 'offen'],
    test: (c) => {
      const v = choiceValue(c)
      return v != null && isOpenChoice(v === 'offen' ? null : (v as Preselection))
    },
  },
  { kind: 'choice', key: 'zuchtauswahl', label: 'Zuchtauswahl (Zucht, eher ja, später, eher nein, Mast, offen)', aliases: ['zuchtauswahl', 'auswahl', 'zuchtwahl'], options: (c) => {
    const v = choiceValue(c)
    return v ? [v === 'offen' ? 'offen' : (preselectionLabel(v as Preselection) ?? v)] : []
  } },
  { kind: 'choice', key: 'gruppe', label: 'Tiergruppe', aliases: ['gruppe', 'herde'], options: (c, ctx) => [ctx.groupName(c) ?? ''] },
  { kind: 'choice', key: 'vater', label: 'Belegt mit (Vatertier)', aliases: ['belegtmit', 'vatertier', 'bock', 'stier'], options: (c) => [c.lastService?.sire ?? ''] },
  { kind: 'choice', key: 'liste', label: 'Merkliste', aliases: ['liste', 'merkliste'], options: (c, ctx) => ctx.listNames(c) },
]

/** Nur beim Rindvieh: «zu besamen» (lib/board.ts serviceDue; für Schafe vorerst nicht angeboten) und Gewichte, die nur
 * dort auf den Karten stehen (lib/weights.ts). «zu besamen»/«besamen» sind eigene Namen neben «besamt» (belegt),
 * «Besamung» (letzte Belegung KB) und «Besamungen» (Anzahl): Merkmale gelten nur mit ganzem Namen. */
const CATTLE_FIELDS: QueryField<BoardCard, QueryContext>[] = [
  {
    kind: 'flag',
    key: 'zubesamen',
    label: 'zu besamen (alt genug, nicht belegt, nicht trächtig)',
    aliases: ['zubesamen', 'besamen', 'zubelegen', 'belegen'],
    test: (c, ctx) => serviceDue(c, ctx.serviceRules?.(c) ?? DEFAULT_STALL_RULES.cattle, ctx.today),
  },
  { kind: 'num', key: 'gewicht', label: 'Gewicht (letzte Messung)', unit: 'kg', aliases: ['gewicht', 'lebendgewicht'], example: 'Gewicht > 350', get: (c) => c.weight?.latest.kg ?? null },
  { kind: 'num', key: 'zunahme', label: 'Tageszunahme', unit: 'g/Tag', aliases: ['tageszunahme', 'zunahme', 'tzn'], example: 'Zunahme < 600', units: { g: 1 }, get: (c) => c.weight?.gain?.gain ?? null },
]
const CATTLE_QUERY_FIELDS = [...QUERY_FIELDS, ...CATTLE_FIELDS]

/** Suchfelder des Dashboards dieser Tierart */
export const boardQueryFields = (sheep: boolean) => (sheep ? QUERY_FIELDS : CATTLE_QUERY_FIELDS)

export const BOARD_EXAMPLES = [
  { q: 'ZZ > 200', text: 'Zellzahl über 200 Tsd. pro ml (Ø 12 Monate)' },
  { q: 'ZZ > 200 und leer', text: 'hohe Zellzahl und nicht trächtig' },
  { q: 'Index Milch < 95', text: 'Milch-Index unter dem Herdenmittel' },
  { q: 'Alter > 6 J', text: 'älter als 6 Jahre (auch 18 Mt oder 90 T)' },
  { q: 'Laktation >= 3 und Leistung < 90', text: 'ab der 3. Laktation, Leistung unter 90 % der Gleichaltrigen' },
  { q: 'Tage seit Ablammung > 60 und leer', text: 'seit über 60 Tagen abgelammt und nicht trächtig' },
  { q: 'Tage seit Belegung < 30', text: 'in den letzten 30 Tagen belegt (KB oder Natursprung)' },
  { q: 'Gruppe = galt', text: 'Tiere der Gruppe «galt» (auch nur der Anfang des Namens)' },
  { q: 'Fleischwert > 150', text: 'geschätzter Fleischwert über 150 Franken (Schafe)' },
  { q: 'Bilanz < 0', text: 'Milch bis zur Geburt deckt das Futter nicht' },
  { q: 'Tagesmilch < 0.8', text: 'heute weniger als 0.8 kg Milch (aus der letzten Wägung)' },
  { q: 'Zuchtlämmer', text: 'Jungtiere mit Zuchtauswahl «Zucht» (auch «Auswahl offen», «Zuchtauswahl = eher ja»)' },
  { q: '101', text: 'Nummer, Ohrmarke oder Name enthält «101»' },
]

const CATTLE_BOARD_EXAMPLES = [
  ...BOARD_EXAMPLES,
  { q: 'Gewicht > 350', text: 'letzte Messung über 350 kg (schwerste zuerst)' },
  { q: 'Zunahme < 600', text: 'Tageszunahme unter 600 g (tiefste zuerst)' },
  { q: 'zu besamen', text: 'Rinder nach dem Ziel Erstkalbealter und Kühe ab der Wartezeit nach der Abkalbung, weder belegt noch trächtig (Grenzen: Kalender → «Regeln für die Hinweise»)' },
]
/** Beispiele der Hilfe zum Suchfeld */
export const boardExamples = (sheep: boolean) => (sheep ? BOARD_EXAMPLES : CATTLE_BOARD_EXAMPLES)

export const boardTexts = (c: BoardCard) => [c.laufNr, c.shortTag, c.earTag, c.name]

export type BoardParsedQuery = ParsedQuery<BoardCard, QueryContext>
export const parseQuery = (input: string): BoardParsedQuery => engineParse(QUERY_FIELDS, input)
export const matchesQuery = (c: BoardCard, q: BoardParsedQuery, ctx: QueryContext) => engineMatches(c, q, ctx, boardTexts)
export { describeCondition, norm }
export const suggest = (input: string, groupNames: string[] = [], listNames: string[] = []) => engineSuggest(QUERY_FIELDS, input, { gruppe: groupNames, liste: listNames }, BOARD_EXAMPLES.slice(0, 7).map((e) => ({ insert: e.q, label: e.text })))

/** Vorgefertigte Filtervorschläge des Dashboards als Formeln (Suchfeld) mit kurzer Beschriftung. */
export function boardPresets(sheep: boolean): QueryPreset[] {
  return [
    { id: 'p-pregnant', name: 'Trächtig', short: 'Trächt.', formula: 'trächtig', color: 'blau' },
    // nur Rindvieh, vorne (am Handy ohne «mehr…» sichtbar); alle Farben sind vergeben, violett teilt sich mit «Geburt in
    // 30 Tagen» (schliesst sich fast immer aus)
    ...(sheep ? [] : [{ id: 'p-service', name: 'Zu besamen', short: 'Besam.', formula: 'zu besamen', color: 'violett' }]),
    { id: 'p-empty', name: 'Leer (nicht trächtig)', short: 'Leer', formula: 'leer', color: 'orange' },
    { id: 'p-soon', name: 'Geburt in 30 Tagen', short: 'Geb ≤30T', formula: 'Tage bis Geburt <= 30', color: 'violett' },
    { id: 'p-nursing', name: sheep ? 'Mit saugenden Lämmern' : 'Mit saugenden Kälbern', short: sheep ? 'm.Lämm.' : 'm.Käl.', formula: 'mit Lämmern', color: 'gruen' },
    { id: 'p-recent', name: sheep ? 'Zuletzt abgelammt' : 'Zuletzt abgekalbt', short: sheep ? 'Abl ≤14T' : 'Abk ≤14T', formula: sheep ? 'Tage seit Ablammung <= 14' : 'Tage seit Abkalbung <= 14', color: 'gruen' },
    { id: 'p-dry', name: 'Trocken', short: 'Troc.', formula: 'trocken', color: 'grau' },
    { id: 'p-cull', name: 'Mit Ausmerzgründen', short: 'Ausm.', formula: 'Gründe >= 1', color: 'rot' },
    { id: 'p-old', name: sheep ? 'Über 6 Jahre alt' : 'Über 8 Jahre alt', short: sheep ? '>6 J' : '>8 J', formula: sheep ? 'Alter > 6 J' : 'Alter > 8 J', color: 'gelb' },
    { id: 'p-unchecked', name: 'Trächtigkeit nicht untersucht', short: 'n.unt.', formula: 'nicht untersucht', color: 'rosa' },
    { id: 'p-breed', name: sheep ? 'Zuchtlämmer (Zuchtauswahl «Zucht»)' : 'Zuchtkälber (Zuchtauswahl «Zucht»)', short: 'Zucht', formula: sheep ? 'Zuchtlämmer' : 'Zuchtkälber', color: 'tuerkis' },
  ].map((p) => ({ ...p, builtin: true }))
}

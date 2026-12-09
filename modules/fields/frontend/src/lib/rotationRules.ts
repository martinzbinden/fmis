// ÖLN «Geregelte Fruchtfolge» nach DZV (SR 910.13) Art. 16 und Anhang 1 Ziffer 4,
// Stand Fedlex November 2026:
// - Art. 16 Abs. 2: Betriebe mit mehr als 3 ha offener Ackerfläche brauchen jährlich
//   mindestens vier Ackerkulturen (Zählweise Ziff. 4.1) und halten die Höchstanteile
//   der Hauptkulturen ein (Ziff. 4.2.1).
// - Art. 16 Abs. 3 / Ziff. 4.3: wer stattdessen Anbaupausen einhält, braucht die vier
//   Kulturen nicht.
// - Ziff. 4.2.2: übrige Ackerkulturen der gleichen Familie: mindestens zwei Jahre Pause.
//
// Umgesetzt nach den KIP-Richtlinien (13. Aufl. Januar 2026, Kapitel Fruchtfolge,
// Buchseiten 8–11), die DZV für Deutschschweiz und Tessin konkretisieren:
// - Variante 1 «Anbaupausen» je Parzelle (parcelHints) oder Variante 2 «Anzahl
//   Kulturen und Flächenanteile» je Jahr (checkYear); der Betrieb wählt eine, Wechsel
//   frühestens nach 5 Jahren. Beide gelten ab mehr als 3 ha offener Ackerfläche.
// - Hauptkultur = belegt die Parzelle in der Vegetationszeit am längsten; hier
//   die Deklaration mit sequence_in_year 1 (Position 2+ ist Zwischenfutter).
// - «Übrige Ackerkulturen der gleichen Familie: 2 Jahre Pause» gilt in beiden Varianten.
//
// Die Zuordnung geht über den Kulturnamen aus dem GELAN-Import oder der eigenen
// Eingabe (Kulturcodes sind nicht nach diesen Gruppen nummeriert). Anbauformen, die der
// Name nicht verrät (Mais mit Untersaat/Mulchsaat, Maiswiese, Frühkartoffeln, Tabak
// Burley/Virgin), werden nach der strengeren Regel geprüft; der Hinweis nennt dann,
// was für die mildere Form gälte. Unbekannte Kulturen zählen als eigene Kultur, aber
// in keiner Gruppe — die Seite weist darauf hin.

import { classifyKultur } from './kulturCategory'

export interface SourceDoc {
  title: string
  publisher: string
  stand: string
  url: string
}

/** Grundlagen (frei verfügbar, nicht im Repo abgelegt, nur verlinkt) */
export const KIP_RICHTLINIEN: SourceDoc = {
  title: 'KIP-Richtlinien für den ökologischen Leistungsnachweis (ÖLN)',
  publisher: 'KIP / AGRIDEA',
  stand: '13. Auflage, Januar 2026',
  url: 'https://shop.agridea.ch/shop/resources/downloads/1214/1214_DE_2026_free.pdf',
}
/** Merkblatt mit Vorfruchtwerten, Anbaupausen und Höchstanteilen */
export const AGRIDEA_FRUCHTFOLGE: SourceDoc = {
  title: 'Fruchtfolge und Fruchtfolgewerte im Ackerbau (Merkblatt 1.0.1/1.0.2)',
  publisher: 'AGRIDEA',
  stand: 'März 2024',
  url: 'https://shop.agridea.ch/shop/resources/downloads/1199/1199_DE_2025_free.pdf',
}
/** Grundlage des AGRIDEA-Merkblatts */
export const OPTIMALE_FRUCHTFOLGEN: SourceDoc = {
  title: 'Optimale Fruchtfolgen im Feldbau (Jeangros, Courvoisier)',
  publisher: 'Agrarforschung Schweiz 10 (7–8)',
  stand: '2019',
  url: 'https://www.agrarforschungschweiz.ch/wp-content/uploads/2019/12/2019_0708_2488.pdf',
}
export const FRUCHTFOLGE_QUELLEN: SourceDoc[] = [KIP_RICHTLINIEN, AGRIDEA_FRUCHTFOLGE, OPTIMALE_FRUCHTFOLGEN]

export const RULE_SOURCE = 'KIP-Richtlinien 2026 (DZV Art. 16, Anhang 1 Ziff. 4)'

// ---- Einordnung der Kulturen ----

/** Kulturgruppen mit eigener Anbaupause (Variante 1); alles andere Offene ist «übrig». */
export type CropKind =
  | 'getreide' // ohne Hafer und Mais
  | 'hafer'
  | 'mais'
  | 'rueben'
  | 'kartoffel'
  | 'tabak'
  | 'soja'
  | 'ackerbohne'
  | 'proteinerbse'
  | 'erbse_getreide'
  | 'raps'
  | 'sonnenblume'
  | 'uebrig'

/** Pflanzenfamilien für «übrige Ackerkulturen der gleichen Familie». Nützlingsstreifen,
 * Buntbrache, Rotationsbrache und Säume sind laut KIP je eine eigene Familie. */
export const FAMILIES: { id: string; label: string; pattern: RegExp }[] = [
  { id: 'buntbrache', label: 'Buntbrache', pattern: /buntbrache/ },
  { id: 'rotationsbrache', label: 'Rotationsbrache', pattern: /rotationsbrache/ },
  { id: 'saum', label: 'Saum auf Ackerfläche', pattern: /saum/ },
  { id: 'nuetzlingsstreifen', label: 'Nützlingsstreifen', pattern: /nützlingsstreifen|nuetzlingsstreifen/ },
  { id: 'suessgraeser', label: 'Süssgräser', pattern: /(?<!buch)weizen|dinkel|\bkorn\b|emmer|einkorn|gerste|hafer|roggen|triticale|getreide|mischel|mais|sorghum|hirse|reis\b|chinaschilf|miscanthus|kanariensaat/ },
  { id: 'kreuzbluetler', label: 'Kreuzblütler', pattern: /raps|rübsen|senf|leindotter|ölrettich|rettich|kohl|stoppelrübe|herbstrübe|kresse|crambe/ },
  { id: 'leguminosen', label: 'Leguminosen', pattern: /soja|bohne|erbse|lupine|linse|wicke|klee|luzerne|esparsette/ },
  { id: 'nachtschatten', label: 'Nachtschattengewächse', pattern: /kartoffel|tabak|tomate|peperoni|aubergine/ },
  { id: 'korbbluetler', label: 'Korbblütler', pattern: /sonnenblume|saflor|endivie|salat|chicorée|zichorie|topinambur|ringelblume/ },
  { id: 'gaensefuss', label: 'Fuchsschwanzgewächse (Rüben)', pattern: /rübe|ruebe|randen|spinat|mangold|quinoa|amarant/ },
  { id: 'hanf', label: 'Hanfgewächse', pattern: /hanf/ },
  { id: 'lein', label: 'Leingewächse', pattern: /(^|[\s-])(öl|faser)?lein\b/ },
  { id: 'knoeterich', label: 'Knöterichgewächse', pattern: /buchweizen|rhabarber/ },
  { id: 'doldenbluetler', label: 'Doldenblütler', pattern: /karotte|rüebli|fenchel|sellerie|pastinake|kümmel|koriander|dill|petersilie/ },
  { id: 'lauch', label: 'Lauchgewächse', pattern: /zwiebel|lauch|knoblauch|schnittlauch/ },
  { id: 'kuerbis', label: 'Kürbisgewächse', pattern: /kürbis|zucchetti|gurke|melone/ },
  { id: 'mohn', label: 'Mohngewächse', pattern: /mohn/ },
]

/** Gruppen mit Höchstanteil (Variante 2) */
export type ShareGroup =
  | 'getreide'
  | 'weizen_dinkel'
  | 'hafer'
  | 'mais'
  | 'rueben'
  | 'kartoffeln'
  | 'tabak'
  | 'soja'
  | 'ackerbohnen'
  | 'proteinerbsen'
  | 'erbsen_getreide'
  | 'sonnenblume'
  | 'raps'
  | 'raps_sonnenblume'

export interface ShareRule {
  group: ShareGroup
  label: string
  /** Höchstanteil an der Ackerfläche in Prozent; Mais: «übrige Anbauformen» (siehe MAIS_MAX_PCT) */
  maxPct: number
}

/** KIP Variante 2, Tabelle «Flächenanteile von Kulturen» */
export const SHARE_RULES: ShareRule[] = [
  { group: 'getreide', label: 'Getreide (ohne Mais und Hafer)', maxPct: 66 },
  { group: 'weizen_dinkel', label: 'Weizen und Dinkel', maxPct: 50 },
  { group: 'hafer', label: 'Hafer', maxPct: 25 },
  { group: 'mais', label: 'Mais', maxPct: 40 },
  { group: 'rueben', label: 'Rüben', maxPct: 25 },
  { group: 'kartoffeln', label: 'Kartoffeln', maxPct: 25 },
  { group: 'tabak', label: 'Tabak', maxPct: 25 },
  { group: 'soja', label: 'Soja', maxPct: 25 },
  { group: 'ackerbohnen', label: 'Ackerbohnen', maxPct: 25 },
  { group: 'proteinerbsen', label: 'Proteinerbsen', maxPct: 15 },
  { group: 'erbsen_getreide', label: 'Getreide-Erbsen-Mischungen', maxPct: 15 },
  { group: 'sonnenblume', label: 'Sonnenblumen', maxPct: 25 },
  { group: 'raps', label: 'Raps', maxPct: 25 },
  { group: 'raps_sonnenblume', label: 'Raps und Sonnenblumen', maxPct: 33 },
]

/** Maisanbauform: Maiswiese (mechanische Regulierung zwischen den Reihen), mit Untersaat
 * bzw. als Mulch-, Streifenfräs- oder Direktsaat («schonend»), übrige Anbauformen. */
export type MaisForm = 'wiese' | 'schonend' | 'uebrig'
export const MAIS_MAX_PCT: Record<MaisForm, number> = { wiese: 60, schonend: 50, uebrig: 40 }

export interface CropInfo {
  /** Schlüssel für das Zählen der Kulturen: gleiche Kultur auch mit/ohne BFF-Zusatz,
   * Sommer- und Winterform als eine Kultur */
  key: string
  label: string
  groups: ShareGroup[]
  /** offene Ackerfläche (Kulturcodes 500–599) */
  open: boolean
  kunstwiese: boolean
  /** Name fehlt — keiner Gruppe zuzuordnen */
  unknown: boolean
  /** nur offene Ackerfläche */
  kind?: CropKind
  /** Getreideart für «gleiche Getreideart»: Weizen und Dinkel gleich, Sommer/Winter gleich */
  species?: string
  family?: string
  /** Mais: Anbauform; `formKnown` false = aus dem Namen nicht ersichtlich, als «übrige» geprüft */
  maisForm?: MaisForm
  /** Kartoffeln: Frühkartoffeln laut Name */
  frueh?: boolean
  /** Tabak: Sorte laut Name */
  tabak?: 'burley' | 'virgin'
  /** Anbauform bzw. Sorte nicht aus dem Namen ersichtlich (Mais, Kartoffeln, Tabak, Mischungen) */
  formUnknown?: boolean
  /** mehrjähriger Bestand (Brachen, Säume, Nützlingsstreifen): Folgejahre sind kein Neuanbau */
  perennial?: boolean
}

/** «GiwR Winterweizen (BFF)» → «Winterweizen»: Anbauform und Programm sind dieselbe Kultur. */
export function cropLabel(name: string | null, code: string): string {
  const n = (name ?? '')
    .replace(/^GiwR\s+/i, '')
    .replace(/\s*\((BFF|Biodiversitätsförderfläche)\)\s*$/i, '')
    .replace(/^insitu\s+/i, '')
    .trim()
  // «insitu übrige Dauerwiese» → «Übrige Dauerwiese»
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : `Code ${code}`
}

/** Zählschlüssel: Sommer- und Winterform derselben Kultur sind eine Kultur (KIP Variante 2). */
function cultureKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/^(winter|sommer)-?\s*/, '')
    .trim()
}

function cerealSpecies(n: string): string | undefined {
  if (/(?<!buch)weizen|dinkel|\bkorn\b/.test(n)) return 'Weizen/Dinkel'
  if (/emmer/.test(n)) return 'Emmer'
  if (/einkorn/.test(n)) return 'Einkorn'
  if (/gerste/.test(n)) return 'Gerste'
  if (/roggen/.test(n)) return 'Roggen'
  if (/triticale/.test(n)) return 'Triticale'
  if (/mischel|getreide/.test(n)) return 'Getreidemischung'
  return undefined
}

export function cropInfo(code: string, name: string | null): CropInfo {
  const label = cropLabel(name, code)
  const n = label.toLowerCase()
  const open = classifyKultur(code) === 'acker'
  const kunstwiese = /kunstwiese/.test(n)
  const info: CropInfo = { key: cultureKey(label), label, groups: [], open, kunstwiese, unknown: !name?.trim() }
  if (!open) return info
  info.family = FAMILIES.find((f) => f.pattern.test(n))?.id
  const g = info.groups
  // Mischungen von Leguminosen mit Getreide (GELAN 569: Bohnen, Wicken, Erbsen … mit Getreide
  // oder Leindotter): als Getreide-Erbsen-Mischung geprüft — die strengere Regel
  if (/mischung|gemenge/.test(n) && /erbse|bohne|wicke|lupine|leguminose/.test(n)) {
    info.kind = 'erbse_getreide'
    info.family = 'leguminosen'
    info.formUnknown = !/erbse/.test(n) || /bohne|wicke|lupine/.test(n)
    g.push('erbsen_getreide')
  } else if (/mais/.test(n)) {
    info.kind = 'mais'
    info.maisForm = /maiswiese/.test(n) ? 'wiese' : /untersaat|mulch|streifenfr|direktsaat/.test(n) ? 'schonend' : 'uebrig'
    info.formUnknown = info.maisForm === 'uebrig' && !/übrige anbau/.test(n)
    g.push('mais')
  } else if (/hafer/.test(n)) {
    info.kind = 'hafer'
    g.push('hafer')
  } else if (cerealSpecies(n)) {
    info.kind = 'getreide'
    info.species = cerealSpecies(n)
    g.push('getreide')
    if (info.species === 'Weizen/Dinkel') g.push('weizen_dinkel')
  } else if (/kartoffel/.test(n)) {
    info.kind = 'kartoffel'
    info.frueh = /früh/.test(n)
    info.formUnknown = !info.frueh && !/speise|industrie|haupt|pflanz/.test(n)
    g.push('kartoffeln')
  } else if (/tabak/.test(n)) {
    info.kind = 'tabak'
    info.tabak = /burley/.test(n) ? 'burley' : /virgin/.test(n) ? 'virgin' : undefined
    info.formUnknown = !info.tabak
    g.push('tabak')
  } else if (/zuckerrüb|futterrüb|runkel|(?<![a-zäöü])rüben?\b/.test(n) && !/stoppel|herbst|kohl/.test(n)) {
    info.kind = 'rueben'
    info.family = 'gaensefuss'
    g.push('rueben')
  } else if (/soja/.test(n)) {
    info.kind = 'soja'
    g.push('soja')
  } else if (/ackerbohne|puffbohne/.test(n)) {
    info.kind = 'ackerbohne'
    g.push('ackerbohnen')
  } else if (/eiweisserbse|proteinerbse|futtererbse|körnererbse/.test(n)) {
    info.kind = 'proteinerbse'
    g.push('proteinerbsen')
  } else if (/raps/.test(n)) {
    info.kind = 'raps'
    g.push('raps', 'raps_sonnenblume')
  } else if (/sonnenblume/.test(n)) {
    info.kind = 'sonnenblume'
    g.push('sonnenblume', 'raps_sonnenblume')
  } else {
    info.kind = 'uebrig'
    info.perennial = /brache|saum|nützlingsstreifen|nuetzlingsstreifen|mehrjährig/.test(n)
  }
  return info
}

// ---- Variante 2: je Betrieb und Jahr ----

/** Hauptkultur einer Parzelle in einem Jahr (Position 1; Position 2+ ist Zwischenfutter). */
export interface MainCrop {
  lineage_id: string
  farm_id: string
  jahr: number
  kultur_code: string
  kultur_name_de: string | null
  area_a: number | null
  sequence_in_year: number
}

export interface ShareResult {
  rule: ShareRule
  pct: number
  /** Höchstanteil in diesem Jahr (Mais nach Anbauform gewichtet) */
  maxPct: number
  ok: boolean
  /** z.B. «falls mit Untersaat/Mulchsaat: max. 50 %» */
  note?: string
}

export interface YearCheck {
  jahr: number
  /** offene Ackerfläche in ha */
  openHa: number
  /** Ackerfläche (offen + Kunstwiese bis 6 Jahre) in ha */
  arableHa: number
  /** Regeln gelten (mehr als 3 ha offene Ackerfläche) */
  applies: boolean
  cultures: number
  culturesOk: boolean
  shares: ShareResult[]
  unknown: string[]
  /** Kunstwiesen im 7. Jahr oder älter: Dauergrünland, zählen nicht (Anzahl Parzellen) */
  oldMeadows: number
  /** übrige Ackerkulturen gleicher Familie ohne 2 Jahre Pause (gilt in beiden Varianten) */
  familyHints: PauseHint[]
  /** Variante 2 erfüllt: Kulturen, Höchstanteile, Familienpausen */
  v2Ok: boolean
  /** Anbaupausen aller Parzellen in diesem Jahr (Variante 1) */
  v1Hints: PauseHint[]
  v1Ok: boolean
}

const r1 = (x: number) => Math.round(x * 10) / 10

/** Anzahl Kulturen nach Ziff. 4.1.1/4.1.2 aus den Anteilen an der Ackerfläche (0–1). */
export function countCultures(shares: { share: number; kunstwiese: boolean }[]): number {
  let n = 0
  let small = 0
  for (const s of shares) {
    if (s.kunstwiese && s.share >= 0.3) n += 3
    else if (s.kunstwiese && s.share >= 0.2) n += 2
    else if (s.share >= 0.1) n += 1
    else small += s.share
  }
  // Kulturen unter 10 % zusammen: je angefangene Tranche über 10 % eine Kultur
  return n + Math.floor(small / 0.1 + 1e-9)
}

/** Kunstwiese höchstens 6 Jahre: ab dem 7. Jahr in Folge zählt sie als Dauergrünland. */
export const KUNSTWIESE_MAX_JAHRE = 6

/** ÖLN-Prüfung eines Betriebs für ein Jahr (nur Hauptkulturen). `crops` = alle Jahre des
 * Betriebs (für das Alter der Kunstwiesen); `hints` = parcelHints(crops), falls schon gerechnet. */
export function checkYear(jahr: number, crops: MainCrop[], hints: PauseHint[] = parcelHints(crops)): YearCheck {
  const main = crops.filter((c) => c.sequence_in_year === 1)
  const kwYears = new Set(main.filter((c) => cropInfo(c.kultur_code, c.kultur_name_de).kunstwiese).map((c) => `${c.lineage_id}|${c.jahr}`))
  const kwAge = (lineage: string) => {
    let age = 0
    while (kwYears.has(`${lineage}|${jahr - age}`)) age++
    return age
  }
  const byKey = new Map<string, { area: number; kunstwiese: boolean; groups: ShareGroup[]; maisForm?: MaisForm; formUnknown?: boolean }>()
  const maisArea: Record<MaisForm, number> = { wiese: 0, schonend: 0, uebrig: 0 }
  let maisUnknown = false
  let openA = 0
  let arableA = 0
  let oldMeadows = 0
  const unknown = new Set<string>()
  for (const c of main) {
    if (c.jahr !== jahr) continue
    const info = cropInfo(c.kultur_code, c.kultur_name_de)
    if (!info.open && !info.kunstwiese) continue
    if (info.kunstwiese && kwAge(c.lineage_id) > KUNSTWIESE_MAX_JAHRE) {
      oldMeadows++
      continue
    }
    const a = c.area_a ?? 0
    arableA += a
    if (info.open) openA += a
    if (info.unknown && info.open) unknown.add(info.label)
    if (info.maisForm) {
      maisArea[info.maisForm] += a
      if (info.formUnknown) maisUnknown = true
    }
    const e = byKey.get(info.key) ?? { area: 0, kunstwiese: info.kunstwiese, groups: info.groups }
    e.area += a
    byKey.set(info.key, e)
  }
  const shareOf = (a: number) => (arableA > 0 ? a / arableA : 0)
  const cultures = countCultures([...byKey.values()].map((e) => ({ share: shareOf(e.area), kunstwiese: e.kunstwiese })))
  const shares: ShareResult[] = []
  for (const rule of SHARE_RULES) {
    const area = [...byKey.values()].filter((e) => e.groups.includes(rule.group)).reduce((s, e) => s + e.area, 0)
    if (area === 0) continue
    const pct = r1(shareOf(area) * 100)
    let maxPct = rule.maxPct
    let note: string | undefined
    if (rule.group === 'mais') {
      // bei mehreren Anbauformen nach Fläche gewichtet
      const forms = Object.entries(maisArea) as [MaisForm, number][]
      maxPct = r1(forms.reduce((s, [f, a]) => s + a * MAIS_MAX_PCT[f], 0) / area)
      if (maisUnknown && pct > maxPct) note = 'falls mit Untersaat oder Mulch-, Streifenfräs-, Direktsaat: max. 50 %, Maiswiese 60 %'
    }
    shares.push({ rule, pct, maxPct, ok: pct <= maxPct, ...(note ? { note } : {}) })
  }
  const openHa = openA / 100
  const lineages = new Set(main.filter((c) => c.jahr === jahr).map((c) => c.lineage_id))
  const v1Hints = hints.filter((h) => h.jahr === jahr && lineages.has(h.lineage_id))
  const familyHints = v1Hints.filter((h) => h.rule === 'familie')
  const culturesOk = cultures >= 4
  return {
    jahr,
    openHa,
    arableHa: arableA / 100,
    applies: openHa > 3,
    cultures,
    culturesOk,
    shares,
    unknown: [...unknown],
    oldMeadows,
    familyHints,
    v2Ok: culturesOk && shares.every((s) => s.ok) && familyHints.length === 0,
    v1Hints,
    v1Ok: v1Hints.length === 0,
  }
}

// ---- Variante 1: Anbaupausen je Parzelle ----

export type PauseRule =
  | 'getreide_art'
  | 'getreide_folge'
  | 'hafer'
  | 'mais'
  | 'rueben'
  | 'kartoffel'
  | 'tabak'
  | 'soja'
  | 'ackerbohne'
  | 'proteinerbse'
  | 'erbse_getreide'
  | 'raps_sonnenblume'
  | 'familie'

export interface PauseHint {
  lineage_id: string
  /** Jahr, in dem die Pause nicht eingehalten ist */
  jahr: number
  rule: PauseRule
  /** z.B. «Hafer: 3 Jahre Pause nötig, zuletzt 2025» */
  text: string
  /** beteiligte Jahre (früheres Anbaujahr und `jahr`) */
  years: number[]
}

const jahre = (n: number) => (n === 1 ? '1 Jahr' : `${n} Jahre`)
const jahren = (n: number) => (n === 1 ? '1 Jahr' : `${n} Jahren`)

interface PairPause {
  rule: PauseRule
  years: number
  label: string
  /** mildere Pause, falls die Anbauform anders ist als angenommen */
  ifMild?: { years: number; text: string }
}

const SIMPLE: Partial<Record<CropKind, { rule: PauseRule; years: number; label: string }>> = {
  hafer: { rule: 'hafer', years: 3, label: 'Hafer' },
  rueben: { rule: 'rueben', years: 3, label: 'Rüben' },
  soja: { rule: 'soja', years: 3, label: 'Soja' },
  ackerbohne: { rule: 'ackerbohne', years: 3, label: 'Ackerbohnen' },
  proteinerbse: { rule: 'proteinerbse', years: 6, label: 'Proteinerbsen' },
  erbse_getreide: { rule: 'erbse_getreide', years: 6, label: 'Erbsen-Getreide-Mischung' },
}

/** Mindestpause zwischen zwei Hauptkulturen derselben Parzelle (KIP Variante 1). Mais und die
 * Getreidefolge haben eigene Regeln (siehe parcelHints). */
export function pairPause(a: CropInfo, b: CropInfo): PairPause | null {
  if (!a.kind || !b.kind) return null
  if (a.kind === 'getreide' && b.kind === 'getreide') {
    return a.species && a.species === b.species ? { rule: 'getreide_art', years: 1, label: a.species } : null
  }
  if (a.kind === b.kind && SIMPLE[a.kind]) {
    const s = SIMPLE[a.kind]!
    const p: PairPause = { rule: s.rule, years: s.years, label: s.label }
    if (a.kind === 'erbse_getreide' && (a.formUnknown || b.formUnknown)) p.ifMild = { years: 0, text: 'gilt für Mischungen mit Erbsen' }
    return p
  }
  if (a.kind === 'kartoffel' && b.kind === 'kartoffel') {
    // Kartoffeln (ohne Früh) 3 Jahre, Frühkartoffeln 2, Kartoffel ↔ Frühkartoffel 2
    if (a.frueh || b.frueh) return { rule: 'kartoffel', years: 2, label: a.frueh && b.frueh ? 'Frühkartoffeln' : 'Kartoffeln/Frühkartoffeln' }
    const p: PairPause = { rule: 'kartoffel', years: 3, label: 'Kartoffeln' }
    if (a.formUnknown || b.formUnknown) p.ifMild = { years: 2, text: 'falls Frühkartoffeln: 2 Jahre' }
    return p
  }
  if (a.kind === 'tabak' && b.kind === 'tabak') {
    // Burley 3, Virgin 5; ohne Sorte im Namen die strengere
    const y = (t: CropInfo) => (t.tabak === 'burley' ? 3 : 5)
    const p: PairPause = { rule: 'tabak', years: Math.max(y(a), y(b)), label: 'Tabak' }
    if ((a.formUnknown || b.formUnknown) && a.tabak !== 'virgin' && b.tabak !== 'virgin') p.ifMild = { years: 3, text: 'falls Burley: 3 Jahre' }
    return p
  }
  const rs = (k: CropKind) => k === 'raps' || k === 'sonnenblume'
  if (rs(a.kind) && rs(b.kind)) {
    if (a.kind !== b.kind) return { rule: 'raps_sonnenblume', years: 2, label: 'Raps und Sonnenblumen' }
    return { rule: 'raps_sonnenblume', years: 3, label: a.kind === 'raps' ? 'Raps' : 'Sonnenblumen' }
  }
  if (a.kind === 'uebrig' && b.kind === 'uebrig' && a.family && a.family === b.family) {
    return { rule: 'familie', years: 2, label: FAMILIES.find((f) => f.id === a.family)?.label ?? a.family }
  }
  return null
}

/** Mais: höchstens so viele Jahre hintereinander, danach so viele Jahre Pause (KIP Variante 1). */
function maisPause(form: MaisForm, run: number): number {
  if (form === 'uebrig') return run >= 2 ? 3 : 1
  if (form === 'wiese' && run >= 3) return 2
  return run >= 2 ? 2 : 1
}
const MAIS_MAX_RUN: Record<MaisForm, number> = { wiese: 3, schonend: 2, uebrig: 2 }
const MAIS_STRICT: MaisForm[] = ['uebrig', 'schonend', 'wiese']

/** Anbaupausen je Parzelle (KIP Variante 1). Markiert das Jahr, in dem die Pause nicht
 * eingehalten ist, mit dem früheren Anbaujahr im Text. Fehlende Jahre zählen als Pause. */
export function parcelHints(crops: MainCrop[]): PauseHint[] {
  const byLineage = new Map<string, Map<number, CropInfo>>()
  for (const c of crops) {
    if (c.sequence_in_year !== 1) continue
    const info = cropInfo(c.kultur_code, c.kultur_name_de)
    if (!info.open || !info.kind) continue
    const m = byLineage.get(c.lineage_id) ?? new Map<number, CropInfo>()
    m.set(c.jahr, info)
    byLineage.set(c.lineage_id, m)
  }
  const hints = new Map<string, PauseHint>()
  const add = (lineage: string, jahr: number, rule: PauseRule, text: string, years: number[]) => {
    const k = `${lineage}|${jahr}|${text}`
    if (!hints.has(k)) hints.set(k, { lineage_id: lineage, jahr, rule, text, years })
  }
  for (const [lineage, years] of byLineage) {
    const ys = [...years.keys()].sort((a, b) => a - b)

    // Paare: je späteres Jahr das jüngste frühere Jahr mit zu kurzer Pause
    for (let j = 1; j < ys.length; j++) {
      const y2 = ys[j]
      const b = years.get(y2)!
      for (let i = j - 1; i >= 0; i--) {
        const y1 = ys[i]
        const a = years.get(y1)!
        const p = pairPause(a, b)
        if (!p || y2 - y1 - 1 >= p.years) continue
        // mehrjähriger Bestand (Brache, Saum …) ohne Unterbruch ist kein Neuanbau
        if (a.perennial && a.key === b.key && ys.slice(i, j + 1).every((y, k, arr) => (k === 0 || y === arr[k - 1] + 1) && years.get(y)!.key === a.key)) continue
        let text = `${p.label}: ${jahre(p.years)} Pause nötig, zuletzt ${y1}`
        if (p.ifMild) text += ` (${p.ifMild.text})`
        add(lineage, y2, p.rule, text, [y1, y2])
        break
      }
    }

    // Folgen: zusammenhängende Jahre mit Getreide (ohne Hafer) bzw. Mais
    const runs = (kind: CropKind) => {
      const out: number[][] = []
      for (const y of ys) {
        if (years.get(y)!.kind !== kind) continue
        const last = out[out.length - 1]
        if (last && last[last.length - 1] === y - 1) last.push(y)
        else out.push([y])
      }
      return out
    }
    const nextAfter = (kind: CropKind, y: number) => ys.find((x) => x > y && years.get(x)!.kind === kind)

    // Getreide: 3 Jahre hintereinander → 2 Jahre kein Getreide, 2 Jahre → 1 Jahr
    for (const run of runs('getreide')) {
      const e = run[run.length - 1]
      for (const y of run.slice(3)) add(lineage, y, 'getreide_folge', 'Getreide: höchstens 3 Jahre hintereinander', run.slice(0, 4))
      const pause = run.length >= 3 ? 2 : run.length === 2 ? 1 : 0
      const n = nextAfter('getreide', e)
      if (pause && n !== undefined && n - e - 1 < pause) {
        add(lineage, n, 'getreide_folge', `Getreide: nach ${jahren(Math.min(run.length, 3))} Getreide ${jahre(pause)} ohne Getreide nötig, zuletzt ${e}`, [...run, n])
      }
    }

    // Mais nach Anbauform; ohne Angabe im Namen als «übrige Anbauformen» (streng)
    for (const run of runs('mais')) {
      const infos = run.map((y) => years.get(y)!)
      const form = MAIS_STRICT.find((f) => infos.some((i) => i.maisForm === f))!
      const guessed = infos.some((i) => i.formUnknown)
      const mild = (text: string) => (guessed ? ` (falls mit Untersaat oder Mulch-, Streifenfräs-, Direktsaat: ${text})` : '')
      const max = MAIS_MAX_RUN[form]
      for (const y of run.slice(max)) {
        add(lineage, y, 'mais', `Mais: höchstens ${jahre(max)} hintereinander${guessed ? ' (Maiswiese: 3 Jahre)' : ''}`, run)
      }
      const e = run[run.length - 1]
      const pause = maisPause(form, run.length)
      const n = nextAfter('mais', e)
      if (n !== undefined && n - e - 1 < pause) {
        const soft = maisPause('schonend', run.length)
        add(lineage, n, 'mais', `Mais: nach ${jahren(run.length)} Mais ${jahre(pause)} Pause nötig, zuletzt ${e}${soft !== pause ? mild(jahre(soft)) : ''}`, [...run, n])
      }
      // übrige Anbauformen: in 2 von 5 Jahren darf Mais stehen
      if (form === 'uebrig') {
        for (const y of run) {
          const inWindow = ys.filter((x) => x > y - 5 && x <= y && years.get(x)!.kind === 'mais')
          const already = [...hints.values()].some((h) => h.lineage_id === lineage && h.jahr === y && h.rule === 'mais')
          if (inWindow.length > 2 && !already) add(lineage, y, 'mais', `Mais: höchstens in 2 von 5 Jahren${mild('erlaubt')}`, inWindow)
        }
      }
    }
  }
  return [...hints.values()]
}

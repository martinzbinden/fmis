// Vorfruchtwerte (Fruchtfolgewerte) im Ackerbau — Empfehlung, keine ÖLN-Regel.
//
// Quelle: AGRIDEA, Merkblatt 1.0.1 «Fruchtfolge und Fruchtfolgewerte im Ackerbau»,
// Stand März 2024 (PRECROP_SOURCE.url), nach Jeangros/Courvoisier «Optimale
// Fruchtfolgen im Feldbau», Agrarforschung Schweiz 10 (7–8) 2019, Tabelle 2.
// Das PDF liegt nicht im Repo, nur der Link.
//
// Ausgelesen am 9.12.2026 aus den Vektordaten von Seite 1 (mutool trace): jede
// Zelle ist ein Rechteck mit CMYK-Füllfarbe (sehr gut .75/.05/1/0, gut .375/.025/.5/0,
// mittel 0/0/.5/0, schlecht 0/.4/.3/0, ungeeignet 0/1/1/0, grau 0/0/0/.8), die
// Schraffur sind Diagonalen innerhalb einer Zelle, die Ziffern Textzeichen in der
// Zelle. Gegenprobe: Farbe jeder Zelle aus dem Rasterbild (200 dpi) gegen die
// Legende — 0 Abweichungen. Zeilen-/Spaltenköpfe aus dem Text der Seite.
// Abweichungen zur Quelle von 2019 (Tabelle 2, Rasterabgleich) stehen in
// precropValues.test.ts.
//
// Zeilen = Folgekultur, Spalten = Vorfrucht (wie im PDF). Wert je Zelle:
// '1' sehr gut, '2' gut, '3' mittel, '4' schlecht, '5' ungeeignet,
// 'x' grau = «rechtzeitige Ansaat in der Regel nicht möglich».

import { cropLabel, type MainCrop } from './rotationRules'

export const PRECROP_SOURCE = {
  title: 'Fruchtfolge und Fruchtfolgewerte im Ackerbau',
  publisher: 'AGRIDEA, Merkblatt 1.0.1/1.0.2',
  stand: 'März 2024',
  url: 'https://shop.agridea.ch/shop/resources/downloads/1199/1199_DE_2025_free.pdf',
}

export type PrecropValue = 'sehr_gut' | 'gut' | 'mittel' | 'schlecht' | 'ungeeignet' | 'grau'

export const PRECROP_VALUES: { value: PrecropValue; code: string; label: string; color: string }[] = [
  { value: 'sehr_gut', code: '1', label: 'Sehr gut', color: '#42b23c' },
  { value: 'gut', code: '2', label: 'Gut', color: '#a0d68a' },
  { value: 'mittel', code: '3', label: 'Mittel', color: '#fff880' },
  { value: 'schlecht', code: '4', label: 'Schlecht', color: '#f89a97' },
  { value: 'ungeeignet', code: '5', label: 'Ungeeignet', color: '#ed1c24' },
  { value: 'grau', code: 'x', label: 'Rechtzeitige Ansaat in der Regel nicht möglich', color: '#4f4c4d' },
]
const BY_CODE = new Map(PRECROP_VALUES.map((v) => [v.code, v]))
export const PRECROP_INFO = new Map(PRECROP_VALUES.map((v) => [v.value, v]))
/** Werte, die der Zeitstrahl markiert */
export const PRECROP_WARN: PrecropValue[] = ['schlecht', 'ungeeignet', 'grau']

export const PRECROP_COLS = [
  { id: 'weizen_w', group: 'Weizen', sub: 'Winter-' },
  { id: 'weizen_s', group: 'Weizen', sub: 'Sommer-' },
  { id: 'gerste_w', group: 'Gerste', sub: 'Winter-' },
  { id: 'gerste_s', group: 'Gerste', sub: 'Sommer-' },
  { id: 'hafer_w', group: 'Hafer', sub: 'Winter-' },
  { id: 'hafer_s', group: 'Hafer', sub: 'Sommer-' },
  { id: 'roggen', group: 'Roggen', sub: '' },
  { id: 'dinkel', group: 'Dinkel', sub: '' },
  { id: 'triticale_w', group: 'Triticale', sub: 'Winter-' },
  { id: 'triticale_s', group: 'Triticale', sub: 'Sommer-' },
  { id: 'emmer', group: 'Emmer', sub: '' },
  { id: 'mais_koerner', group: 'Mais', sub: 'Körner-' },
  { id: 'mais_silo', group: 'Mais', sub: 'Silo-' },
  { id: 'sorghum', group: 'Sorghum', sub: '' },
  { id: 'kartoffel_frueh', group: 'Kartoffeln', sub: 'Früh-' },
  { id: 'kartoffel_speise', group: 'Kartoffeln', sub: 'Ind.-/Speise-' },
  { id: 'rueben', group: 'Rüben', sub: '' },
  { id: 'raps_w', group: 'Raps', sub: 'Winter-' },
  { id: 'raps_s', group: 'Raps', sub: 'Sommer-' },
  { id: 'sonnenblume', group: 'Sonnenblumen', sub: '' },
  { id: 'hanf', group: 'Hanf', sub: '' },
  { id: 'lein', group: 'Lein', sub: '' },
  { id: 'erbsen_w', group: 'Erbsen', sub: 'Winter-' },
  { id: 'erbsen_s', group: 'Erbsen', sub: 'Sommer-' },
  { id: 'ackerbohnen_w', group: 'Bohnen', sub: 'Winter-' },
  { id: 'ackerbohnen_s', group: 'Bohnen', sub: 'Sommer-' },
  { id: 'soja', group: 'Sojabohnen', sub: '' },
  { id: 'lupinen', group: 'Lupinen', sub: '' },
  { id: 'tabak_burley', group: 'Tabak', sub: 'Burley' },
  { id: 'tabak_virgin', group: 'Tabak', sub: 'Virgin' },
  { id: 'kunstwiese', group: 'Kunstwiese', sub: '' },
  { id: 'luzerne', group: 'Luzerne', sub: '' },
  { id: 'endivien', group: 'Endivien', sub: '' },
  { id: 'karotten', group: 'Karotten', sub: '' },
  { id: 'zwiebeln', group: 'Zwiebeln', sub: '' },
] as const
export type ColId = (typeof PRECROP_COLS)[number]['id']

// «*» = vor Sommerkulturen wird eine Zwischenkultur empfohlen; ³ = siehe Weisungen VSGP
export const PRECROP_ROWS = [
  { id: 'weizen_w', group: 'Weizen', sub: 'Winter-' },
  { id: 'weizen_s', group: 'Weizen', sub: 'Sommer-*' },
  { id: 'gerste_w', group: 'Gerste', sub: 'Winter-' },
  { id: 'gerste_s', group: 'Gerste', sub: 'Sommer-*' },
  { id: 'hafer_w', group: 'Hafer', sub: 'Winter-' },
  { id: 'hafer_s', group: 'Hafer', sub: 'Sommer-*' },
  { id: 'roggen', group: 'Roggen', sub: 'Winter-' },
  { id: 'dinkel', group: 'Dinkel', sub: 'Winter-' },
  { id: 'triticale_w', group: 'Triticale', sub: 'Winter-' },
  { id: 'triticale_s', group: 'Triticale', sub: 'Sommer-*' },
  { id: 'emmer', group: 'Emmer', sub: 'Sommer-' },
  { id: 'mais_koerner', group: 'Mais', sub: 'Körner-*' },
  { id: 'mais_silo', group: 'Mais', sub: 'Silo-' },
  { id: 'sorghum', group: 'Sorghum', sub: 'Körner/Silo*' },
  { id: 'kartoffel_frueh', group: 'Kartoffeln', sub: 'Früh-*' },
  { id: 'kartoffel_speise', group: 'Kartoffeln', sub: 'Speise- & Ind.*' },
  { id: 'rueben', group: 'Rüben', sub: 'Z.- & F.-*' },
  { id: 'raps_w', group: 'Raps', sub: 'Winter-' },
  { id: 'raps_s', group: 'Raps', sub: 'Sommer-*' },
  { id: 'sonnenblume', group: 'Sonnenblumen', sub: 'Sommer-*' },
  { id: 'hanf', group: 'Hanf', sub: 'Sommer-*' },
  { id: 'lein', group: 'Lein', sub: 'Sommer-*' },
  { id: 'erbsen_w', group: 'Erbsen', sub: 'Winter-' },
  { id: 'erbsen_s', group: 'Erbsen', sub: 'Sommer-*' },
  { id: 'ackerbohnen_w', group: 'Ackerbohnen', sub: 'Winter-' },
  { id: 'ackerbohnen_s', group: 'Ackerbohnen', sub: 'Sommer-*' },
  { id: 'soja', group: 'Sojabohnen', sub: 'Sommer-*' },
  { id: 'lupinen', group: 'Lupinen', sub: 'Sommer-*' },
  { id: 'tabak_burley', group: 'Tabak', sub: 'Burley*' },
  { id: 'tabak_virgin', group: 'Tabak', sub: 'Virgin' },
  { id: 'kunstwiese_sommer', group: 'Kunstwiese', sub: 'Sommersaat' },
  { id: 'kunstwiese_fruehling', group: 'Kunstwiese', sub: 'Frühlingssaat*' },
  { id: 'luzerne_sommer', group: 'Luzerne', sub: 'Sommersaat' },
  { id: 'luzerne_fruehling', group: 'Luzerne', sub: 'Frühlingssaat*' },
  { id: 'endivien', group: 'Endivien³', sub: 'Sommer-' },
  { id: 'karotten', group: 'Karotten³', sub: 'Wi- & So-' },
  { id: 'zwiebeln', group: 'Zwiebeln³', sub: 'Wi- & So-' },
] as const
export type RowId = (typeof PRECROP_ROWS)[number]['id']

/** Krankheiten, Schädlinge und Unkräuter bei Nichteinhalten der Anbaupausen und Bemerkungen,
 * je Folgekultur (Gruppe wie in PRECROP_ROWS). Hochgestellte Ziffern → PRECROP_FOOTNOTES. */
export const PRECROP_RISKS: Record<string, { krankheiten?: string; schaedlinge?: string; bemerkung?: string }> = {
  Weizen: { krankheiten: 'Schwarzbeinigkeit, Fusariose⁴, Halmbruchkrankheit⁵', schaedlinge: 'Nematode Heterodera avenae⁶' },
  Gerste: { krankheiten: 'Halmbruchkrankheit⁵, Helminthosporium, Rhynchosporium', schaedlinge: 'Nematode Heterodera avenae⁶' },
  Hafer: { schaedlinge: 'Nematoden Heterodera avenae⁶ (Winterhafer), Pratylenchus sp. (Sommerhafer)' },
  Roggen: { krankheiten: 'Halmbruchkrankheit⁵', schaedlinge: 'Nematode Heterodera avenae⁶' },
  Mais: {
    krankheiten: 'Kopfbrand⁷, Rhizoctonia, Helminthosporium, Fusariose',
    schaedlinge: 'Nematode Pratylenchus sp., Maiswurzelbohrer Diabrotica virgifera⁷, Maiszünsler Ostrinia nubilalis',
  },
  Kartoffeln: {
    krankheiten: 'Rhizoctonia, verschiedene Schorfarten, Bakteriosen',
    schaedlinge: 'Kartoffelkäfer, Nematoden Globodera pallida und G. rostochiensis, Drahtwurm Agriotes spp.⁸',
  },
  Rüben: { krankheiten: 'Wurzelbrand, Rhizoctonia⁹, Wurzelbärtigkeit, Cercospora', schaedlinge: 'Nematoden Ditylenchus dipsaci, Heterodera schachtii' },
  Raps: {
    krankheiten: 'Kohlhernie, Rapskrebs (Sklerotinia), Phoma',
    schaedlinge: 'Nematoden Heterodera cruciferae, H. schachtii, Ästige Sommerwurz (parasitäres Unkraut)',
  },
  Sonnenblumen: { krankheiten: 'Echter Mehltau, Phomopsis, Sklerotinia, Phoma', schaedlinge: 'Nematode Ditylenchus dipsaci' },
  Hanf: { krankheiten: 'Pythium, Botrytis' },
  Lein: { krankheiten: 'Fusariose' },
  Erbsen: { krankheiten: 'Brennfleckenkrankheit, Stängel- und Wurzelwelke', schaedlinge: 'Blattrandkäfer Sitona lineatus, Erbsenwickler Cydia nigricana' },
  Ackerbohnen: { krankheiten: 'Stängel- und Wurzelwelke', schaedlinge: 'Blattrandkäfer Sitona lineatus' },
  Sojabohnen: { krankheiten: 'Sklerotinia' },
  Lupinen: { krankheiten: 'Brennfleckenkrankheit' },
  Tabak: {
    krankheiten: 'Wurzelfäule, Sklerotinia',
    schaedlinge: 'Nematode Ditylenchus dipsaci, Ästige Sommerwurz (parasitäres Unkraut)',
    bemerkung: 'Bei Virgin-Sorten hohe Nmin-Werte im Boden vermeiden',
  },
  Kunstwiese: { krankheiten: 'Kleekrebs', bemerkung: 'Mischungen von Futtergräsern und Leguminosen (ohne oder mit wenig Luzerne)' },
  Luzerne: {
    krankheiten: 'Verticilliose',
    schaedlinge: 'Nematode Ditylenchus dipsaci, Blattrandkäfer Sitona lineatus',
    bemerkung: 'Reine Luzernebestände oder Mischungen mit hohem Luzerneanteil',
  },
  'Endivien³': { krankheiten: 'Wurzelbrand, Sklerotinia' },
  'Karotten³': { krankheiten: 'Wurzelbrand, Sklerotinia', schaedlinge: 'Nematode Heterodera carotae' },
  'Zwiebeln³': { krankheiten: 'Wurzelfäule, Sklerotinia', schaedlinge: 'Nematode Ditylenchus dipsaci' },
}

/** Fussnoten des Merkblatts (Ziffern in Zellen und Texten) */
export const PRECROP_FOOTNOTES: Record<string, string> = {
  '1': 'Mit Bodenschutzmassnahmen',
  '2': 'Als zweite Kultur, je nach Länge der Vegetationsperiode',
  '3': 'Siehe auch Weisungen des Verbands Schweizer Gemüseproduzenten',
  '4': 'Hohes Risiko von Mykotoxin nach Mais, besonders bei reduzierter Bodenbearbeitung',
  '5': 'Empfindlichkeit auf Halmbruch: Weizen = Emmer = Triticale = Dinkel > Gerste > Roggen > Hafer',
  '6': 'H. avenae: Wintergetreide weniger empfindlich als Sommergetreide (Hafer > Weizen > Gerste); Risiko auf leichten Böden höher',
  '7': 'Wenn Maiswurzelbohrer vorhanden: Vorfruchtwert Mais ungeeignet (Mais nach Mais in Quarantänezonen verboten)',
  '8': 'Nach Kunstwiese',
  '9': 'Rhizoctonia von Mais übertragen, anders als bei Kartoffeln',
  '10': 'Wird in der Regel nicht gemacht, die Wiese bleibt bestehen',
}

// ---- Matrix (erzeugt aus dem PDF, siehe Kopf; nicht von Hand ändern) ----

/** je Folgekultur ein Zeichen pro Vorfrucht-Spalte (Reihenfolge PRECROP_COLS) */
export const PRECROP_GRID: Record<RowId, string> = {
  weizen_w: '44442234444431112112221111112222211',
  weizen_s: '44442234444321111111111111112211111',
  gerste_w: '33332233333x3111x11132111222xx22x21',
  gerste_s: '33333323333211111111111111112211111',
  hafer_w: '22225522222x2111x11132112222xx22x21',
  hafer_s: '22335522222211111111111111112211211',
  roggen: '33332223333x31113312121111213322x11',
  dinkel: '44442233444311111111121111112211211',
  triticale_w: '44442234444x2111x113321111212222x11',
  triticale_s: '44332234443211111112111111112211311',
  emmer: '44442234444311113112321111112222311',
  mais_koerner: '33223311222221211111111111112222112',
  mais_silo: '33223311222221211111111111112222112',
  sorghum: '11111111111112111111111111111111111',
  kartoffel_frueh: '11111111111321353332421111113322433',
  kartoffel_speise: '11111111111311551332321111112233333',
  rueben: '11111111111441225444423311114433545',
  raps_w: '23112222222xx111x55xx31333x3xx33xx3',
  raps_s: '11111111111111114554313333333322343',
  sonnenblume: '11111111111211113445313333332233433',
  hanf: '11111111111111111111211111111111111',
  lein: '11111111111331334443353333333344433',
  erbsen_w: '11111111111211223333325544442233x33',
  erbsen_s: '11111111111211223333325544441133433',
  ackerbohnen_w: '11111111111211223333324455441133x33',
  ackerbohnen_s: '11111111111211221333324455441133333',
  soja: '11111111111111111333324444441133433',
  lupinen: '11111111111111221333324444451133333',
  tabak_burley: '11111111111221444332323333333333434',
  tabak_virgin: '11111111111331455535335555553355553',
  kunstwiese_sommer: '2312232223222114x22xxx3333x32x22xx3',
  kunstwiese_fruehling: '11111111111111222112333333331122322',
  luzerne_sommer: '2312232223222134x22xxx3333x3xx22xxx',
  luzerne_fruehling: '11111111111111222112333333331122322',
  endivien: '11111111111551114331313333131151553',
  karotten: '11111111111441555443113333331155453',
  zwiebeln: '11111111111xx133x33x314444x4xx55x45',
}

/** schraffiert «Ansaat nur bei frühzeitiger Ernte der Vorfrucht möglich»: `/` = schraffiert, `.` = nicht */
export const PRECROP_HATCH: Record<RowId, string> = {
  weizen_w: '................/..................',
  weizen_s: '............................//.....',
  gerste_w: '............/............///..//...',
  gerste_s: '...................................',
  hafer_w: '............/............///..//...',
  hafer_s: '...................................',
  roggen: '................//......../........',
  dinkel: '.........../.......................',
  triticale_w: '............/......//...../........',
  triticale_s: '...................................',
  emmer: '.........../..../.............../..',
  mais_koerner: '............../....................',
  mais_silo: '............../....................',
  sorghum: '...................................',
  kartoffel_frueh: '...................................',
  kartoffel_speise: '...................................',
  rueben: '...................................',
  raps_w: '............../....../..//./..//...',
  raps_s: '...................................',
  sonnenblume: '...................................',
  hanf: '...................................',
  lein: '...................................',
  erbsen_w: '.........../..../..................',
  erbsen_s: '...................................',
  ackerbohnen_w: '.........../..../..................',
  ackerbohnen_s: '...................................',
  soja: '...................................',
  lupinen: '...................................',
  tabak_burley: '...................................',
  tabak_virgin: '...................................',
  kunstwiese_sommer: '............/../../.....//.//...../',
  kunstwiese_fruehling: '...................................',
  luzerne_sommer: '............/../../.....//./.......',
  luzerne_fruehling: '...................................',
  endivien: '...................................',
  karotten: '...................................',
  zwiebeln: '............../....................',
}

/** Zeichen in den Zellen: Fussnoten-Ziffern bzw. auf der Diagonalen (§) die minimale Anbaupause «Jahre Pause/Zyklus» */
export const PRECROP_MARKS: Partial<Record<`${RowId}|${ColId}`, string>> = {
  'weizen_w|weizen_w': '1/2',
  'weizen_w|mais_koerner': '4',
  'weizen_w|mais_silo': '4',
  'weizen_s|weizen_s': '1/2',
  'gerste_w|gerste_w': '1/3',
  'gerste_s|gerste_s': '1/3',
  'hafer_w|hafer_w': '3/4',
  'hafer_s|hafer_s': '3/4',
  'roggen|roggen': '1/3',
  'dinkel|dinkel': '1/2',
  'triticale_w|triticale_w': '1/2',
  'triticale_s|triticale_s': '1/2',
  'emmer|emmer': '1/3',
  'mais_koerner|mais_koerner': '1/2',
  'mais_koerner|mais_silo': '1,7',
  'mais_koerner|kartoffel_frueh': '2',
  'mais_silo|mais_koerner': '1,7',
  'mais_silo|mais_silo': '1/2',
  'mais_silo|kartoffel_frueh': '2',
  'sorghum|sorghum': '2/3',
  'kartoffel_frueh|kartoffel_frueh': '3/4',
  'kartoffel_speise|kartoffel_speise': '3/4',
  'rueben|rueben': '3/4',
  'raps_w|raps_w': '3/4',
  'raps_s|raps_s': '3/4',
  'sonnenblume|sonnenblume': '3/4',
  'hanf|hanf': '2/3',
  'lein|lein': '2/3',
  'erbsen_w|erbsen_w': '6/7',
  'erbsen_s|erbsen_s': '6/7',
  'ackerbohnen_w|ackerbohnen_w': '3/4',
  'ackerbohnen_s|ackerbohnen_s': '3/4',
  'soja|soja': '3/4',
  'lupinen|lupinen': '3/4',
  'tabak_burley|tabak_burley': '3/4',
  'tabak_virgin|tabak_virgin': '3/4',
  'kunstwiese_sommer|kunstwiese': '10',
  'kunstwiese_fruehling|kunstwiese': '10',
  'luzerne_sommer|luzerne': '10',
  'luzerne_fruehling|luzerne': '10',
  'endivien|endivien': '5/7',
  'karotten|karotten': '4/7',
  'zwiebeln|zwiebeln': '5/7',
}

// ---- Abfrage ----

const COL_IDX = new Map<string, number>(PRECROP_COLS.map((c, i) => [c.id, i]))
const ROW_BY_ID = new Map<string, (typeof PRECROP_ROWS)[number]>(PRECROP_ROWS.map((r) => [r.id, r]))

export interface PrecropCell {
  value: PrecropValue
  /** schraffiert: Ansaat nur bei frühzeitiger Ernte der Vorfrucht möglich */
  early: boolean
  /** Fussnoten-Ziffern bzw. Anbaupause (§) in der Zelle, z.B. '4' oder '1/2' */
  mark?: string
}

export function precropCell(row: RowId, col: ColId): PrecropCell {
  const i = COL_IDX.get(col)!
  const value = BY_CODE.get(PRECROP_GRID[row][i])!.value
  const mark = PRECROP_MARKS[`${row}|${col}`]
  return { value, early: PRECROP_HATCH[row][i] === '/', ...(mark ? { mark } : {}) }
}

/** Matrix-Zeilen (als Folgekultur) und -Spalten (als Vorfrucht) zu einem Kulturnamen
 * aus GELAN oder eigener Eingabe. Mehrere = nicht eindeutig (Winter/Sommer, Körner/Silo,
 * Früh/Speise …); leer = nicht in der Tabelle. */
export function precropIds(name: string | null): { rows: RowId[]; cols: ColId[] } {
  const n = (name ?? '').toLowerCase()
  const none = { rows: [] as RowId[], cols: [] as ColId[] }
  if (!n.trim() || /mischung|mischel|gemenge/.test(n)) return none
  const w = /winter/.test(n)
  const s = /sommer|frühling/.test(n)
  const season = <T extends string>(wi: T, so: T): T[] => (w && !s ? [wi] : s && !w ? [so] : [wi, so])
  const same = <T extends string>(ids: T[]) => ({ rows: ids as unknown as RowId[], cols: ids as unknown as ColId[] })
  if (/(?<!buch)weizen/.test(n)) return same(season('weizen_w', 'weizen_s'))
  if (/dinkel|\bkorn\b/.test(n)) return same(['dinkel'])
  if (/gerste/.test(n)) return same(season('gerste_w', 'gerste_s'))
  if (/hafer/.test(n)) return same(season('hafer_w', 'hafer_s'))
  if (/roggen/.test(n)) return same(['roggen'])
  if (/triticale/.test(n)) return same(season('triticale_w', 'triticale_s'))
  if (/emmer/.test(n)) return same(['emmer'])
  if (/mais/.test(n)) {
    if (/silo|grün/.test(n)) return same(['mais_silo'])
    if (/körner|saatmais/.test(n)) return same(['mais_koerner'])
    return same(['mais_koerner', 'mais_silo'])
  }
  if (/sorghum/.test(n)) return same(['sorghum'])
  if (/kartoffel/.test(n)) {
    if (/früh/.test(n)) return same(['kartoffel_frueh'])
    if (/speise|industrie|ind\./.test(n)) return same(['kartoffel_speise'])
    return same(['kartoffel_frueh', 'kartoffel_speise'])
  }
  if (/(zucker|futter|runkel)?rüben?\b|ruebe/.test(n) && !/stoppel|herbst|speise/.test(n)) return same(['rueben'])
  if (/raps/.test(n)) return same(season('raps_w', 'raps_s'))
  if (/sonnenblume/.test(n)) return same(['sonnenblume'])
  if (/hanf/.test(n)) return same(['hanf'])
  if (/(^|[\s-])(öl|faser)?lein\b/.test(n)) return same(['lein'])
  if (/(eiweiss|protein|futter|körner)?erbse/.test(n) && !/kicher/.test(n)) return same(season('erbsen_w', 'erbsen_s'))
  if (/ackerbohne|puffbohne/.test(n)) return same(season('ackerbohnen_w', 'ackerbohnen_s'))
  if (/soja/.test(n)) return same(['soja'])
  if (/lupine/.test(n)) return same(['lupinen'])
  if (/tabak/.test(n)) {
    if (/burley/.test(n)) return same(['tabak_burley'])
    if (/virgin/.test(n)) return same(['tabak_virgin'])
    return same(['tabak_burley', 'tabak_virgin'])
  }
  if (/luzerne/.test(n)) return { rows: ['luzerne_sommer', 'luzerne_fruehling'], cols: ['luzerne'] }
  if (/kunstwiese|kleegras/.test(n)) return { rows: ['kunstwiese_sommer', 'kunstwiese_fruehling'], cols: ['kunstwiese'] }
  if (/endivie/.test(n)) return same(['endivien'])
  if (/karotte|rüebli/.test(n)) return same(['karotten'])
  if (/zwiebel/.test(n)) return same(['zwiebeln'])
  return none
}

const RANK: PrecropValue[] = ['sehr_gut', 'gut', 'mittel', 'schlecht', 'ungeeignet']

export interface PrecropResult {
  /** eindeutiger Wert; null = je nach Anbauform/Saatzeit verschieden (siehe `values`) */
  value: PrecropValue | null
  /** alle möglichen Werte (bei eindeutig genau einer) */
  values: PrecropValue[]
  early: boolean
  marks: string[]
  /** Folgekultur-Gruppe für Krankheiten/Bemerkungen */
  group: string
}

/** Vorfruchtwert von `prev` (Vorfrucht) für `next` (Folgekultur). null = keine Wertung
 * (eine der Kulturen nicht in der Tabelle, oder dieselbe Wiese bleibt stehen). */
export function precropValue(prev: string | null, next: string | null): PrecropResult | null {
  const a = precropIds(prev)
  const b = precropIds(next)
  if (a.cols.length === 0 || b.rows.length === 0) return null
  // Kunstwiese/Luzerne über mehrere Jahre ist derselbe Bestand, keine neue Folgekultur
  if (a.cols.every((c) => c === 'kunstwiese' || c === 'luzerne') && b.rows.every((r) => /^(kunstwiese|luzerne)_/.test(r))) return null
  const cells = b.rows.flatMap((r) => a.cols.map((c) => precropCell(r, c)))
  const values = [...new Set(cells.map((c) => c.value))].sort((x, y) => order(x) - order(y))
  const marks = [...new Set(cells.flatMap((c) => (c.mark ? [c.mark] : [])))]
  return {
    value: values.length === 1 ? values[0] : null,
    values,
    early: cells.every((c) => c.early),
    marks,
    group: ROW_BY_ID.get(b.rows[0])!.group,
  }
}

function order(v: PrecropValue): number {
  return v === 'grau' ? RANK.length : RANK.indexOf(v)
}

/** Zum Markieren im Zeitstrahl: eindeutig schlecht, ungeeignet oder grau. */
export function isPrecropWarning(r: PrecropResult | null): boolean {
  return !!r?.value && PRECROP_WARN.includes(r.value)
}

/** «schlecht», «mittel bis schlecht» … */
export function precropLabel(r: PrecropResult): string {
  const l = (v: PrecropValue) => (v === 'grau' ? 'Ansaat meist nicht rechtzeitig möglich' : PRECROP_INFO.get(v)!.label.toLowerCase())
  if (r.value) return l(r.value)
  return `je nach Form ${r.values.map(l).join(' bis ')}`
}

/** Kurze Begründung: Fussnoten der Zelle, Schraffur und bei schlechtem Wert die Risiken der Folgekultur. */
export function precropReason(r: PrecropResult): string {
  const parts: string[] = []
  if (r.early) parts.push('Ansaat nur bei frühzeitiger Ernte der Vorfrucht')
  for (const m of r.marks) {
    if (m.includes('/')) continue // Anbaupause § steht in den ÖLN-Hinweisen
    for (const d of m.split(',')) if (PRECROP_FOOTNOTES[d]) parts.push(PRECROP_FOOTNOTES[d])
  }
  const bad = r.values.some((v) => v === 'schlecht' || v === 'ungeeignet')
  const risk = PRECROP_RISKS[r.group]
  if (bad && risk) {
    const t = [risk.krankheiten, risk.schaedlinge].filter(Boolean).join('; ').replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, '')
    if (t) parts.push(`Risiko: ${t}`)
  }
  return parts.join(' · ')
}

/** «Vorfrucht Körnermais → Winterweizen: schlecht (Risiko: …)» */
export function precropText(prev: string, next: string, r: PrecropResult): string {
  const reason = precropReason(r)
  return `Vorfrucht ${prev} → ${next}: ${precropLabel(r)}${reason ? ` (${reason})` : ''}`
}

export interface PrecropNote {
  lineage_id: string
  jahr: number
  result: PrecropResult
  text: string
}

/** Vorfruchtwert je Parzelle und Jahr (Hauptkultur des Vorjahres → Hauptkultur), nur wo die
 * Tabelle eine Wertung hat. */
export function precropNotes(crops: MainCrop[]): PrecropNote[] {
  const main = new Map<string, MainCrop>()
  for (const c of crops) if (c.sequence_in_year === 1) main.set(`${c.lineage_id}|${c.jahr}`, c)
  const out: PrecropNote[] = []
  for (const c of main.values()) {
    const prev = main.get(`${c.lineage_id}|${c.jahr - 1}`)
    if (!prev) continue
    const result = precropValue(prev.kultur_name_de, c.kultur_name_de)
    if (!result) continue
    const text = precropText(cropLabel(prev.kultur_name_de, prev.kultur_code), cropLabel(c.kultur_name_de, c.kultur_code), result)
    out.push({ lineage_id: c.lineage_id, jahr: c.jahr, result, text })
  }
  return out
}

// Domain-Typen — spiegeln src/db/schema/0001_init.sql.

export type Intensitaet = 'i' | 'mi' | 'wi' | 'e'
export type ParcelSource = 'gelan' | 'manual'
export type ParcelCategory = 'futter' | 'acker' | 'andere'

export interface Parcel {
  id: string
  season_year: number
  /** angezeigter Name: aus dem Import oder ein eigener (Kurzname) */
  name: string
  /** Name aus dem Import, wenn ein eigener Name gesetzt ist (sonst null); der Import führt nur ihn nach (lib/kurzname.ts) */
  name_import: string | null
  area_a: number | null
  wiesentyp: string | null
  intensitaet: Intensitaet | null
  base_geometry: string | null
  sort_order: number
  notes: string | null
  source: ParcelSource
  category: ParcelCategory
  farm_uid: string | null
  farm_name: string | null
  management_unit: string | null
  external_kultur_id: string | null
  kultur_code: string | null
  kultur_name_de: string | null
  gelan_missing: boolean
  /** auch zeigen, wenn «kleine Parzellen ausblenden» an ist und die Fläche unter der Grenze liegt */
  immer_zeigen: boolean
  /** Favorit (Stern im Finder): steht zuoberst; reist mit Cloud und Sicherung (Entscheid E3) */
  favorit: boolean
  imported_at: string | null
  updated_at: string
  deleted_at: string | null
}

export type UsageType =
  | 'weide'
  | 'eingrasen'
  | 'silage'
  | 'duerrfutter_bel'
  | 'duerrfutter_unbel'
  | 'weide_putzen'
  | 'blacken_stechen'
  | 'blacken_einzelstock'
  | 'blacken_flaeche'
  | 'uebersaat'
  | 'aufwuchshoehe'
  | 'pflug'
  | 'saat'
  | 'striegeln'
  | 'saeuberungsschnitt'
  | 'sonstig'
export type AnimalCategory = 'kuehe' | 'rinder' | 'kaelber' | 'galtkuehe' | 'schafe' | 'legehennen'
export type YieldUnit = 'rb' | 'fu' | 'st' | 'kg' | 'dt_ts'

export interface UsageEntry {
  id: string
  parcel_id: string
  entry_date: string
  usage_type: UsageType
  animal_category: AnimalCategory | null
  /** nur bei abgeleiteter Weide aus einem Herden-Aufenthalt (nie gespeichert) */
  herde_aufenthalt_id?: string
  day_only: boolean
  animal_count: number | null
  animal_group: string | null
  label: string | null
  value_num: number | null
  yield_amount: number | null
  yield_unit: YieldUnit | null
  notes: string | null
  /** nur bei Grasaufwuchshöhe: wie gemessen (Weideleistung, seit 0.27) */
  messart?: Messart | null
  /** nur bei Grasaufwuchshöhe: vor oder nach dem Beweiden (Eingangs-/Ausgangshöhe) */
  hoehe_bezug?: 'vor' | 'nach' | null
  /** nur bei Grasaufwuchshöhe mit dem Plattenherbometer: Klicks, wie abgelesen (seit 0.39); `value_num` bleibt die Höhe in cm */
  klicks?: number | null
  /** nur bei Schnitten (Eingrasen, Silage, Dürrfutter): Gewicht, TS, Futterwert (seit 0.40); null = nicht erfasst */
  ernte?: ErnteAngaben | null
  updated_at: string
  deleted_at: string | null
}

export type Messart = 'herbometer' | 'zollstock' | 'schaetzung'

/**
 * Angaben zu einem Schnitt (seit 0.40, nach dem «Rapport de récolte» von Grangeneuve). Alle Felder freiwillig; Futterwerte
 * je kg TS. APD = Schweizer Bezeichnung für PAI (APDE = PAIE, APDN = PAIN).
 */
export interface ErnteAngaben {
  /** kg Frischsubstanz je Einheit des Ertrags (Fuder/Ladewagen, Ballen, Stück); bei kg und dt TS ohne Bedeutung */
  kg_je_einheit: number | null
  /** Ballenart, aus der das Gewicht stammt (`katalog:<key>` oder ID einer eigenen Ballenart) */
  ballenart?: string | null
  /** TS-Gehalt bei der Ernte (%) */
  ts_pct: number | null
  /** geerntete Fläche (Aren), wenn nicht die ganze Parzelle; null = ganze Parzelle */
  flaeche_a: number | null
  /** Entwicklungsstadium (1–7, Agroscope) */
  stadium: number | null
  /** botanischer Typ, z.B. G, GR, ER, E (Agroscope-Tabellen) */
  botanik: string | null
  bodentrocknung: boolean | null
  /** je kg TS */
  nel_mj: number | null
  apde_g: number | null
  apdn_g: number | null
  rp_g: number | null
  rf_g: number | null
  /** Herkunft der Futterwerte: eigen (Analyse, Tabelle), aus der Futterwert-App oder Prognose aus Pratum (seit 0.52) */
  werte_quelle: 'eigen' | 'futterwert' | 'pratum' | null
  werte_ref: string | null
  /**
   * Wo der Schnitt eingelagert ist (seit 0.53): je Eintrag der Lagerort (ID aus `lagerorte`) und die Menge in der Ertragseinheit
   * des Schnitts. Ein einziger Eintrag mit `menge` null heisst «der ganze Schnitt». Fehlt das Feld, ist nichts erfasst.
   */
  lager?: LagerAnteil[]
  /**
   * Zusammenfassung der Heubelüftung dieser Futtercharge aus DryWatch (seit 0.57, Schnittstelle docs/schnittstelle-belueftung.md):
   * je Bezug `ref` (Behälter) ein Eintrag; ein neuer Rückweg mit demselben `ref` ersetzt ihn. Nur Anzeige, keine Rechnung daraus.
   */
  belueftung?: ErnteBelueftung[]
}

/** Zusammenfassung einer Belüftung (seit 0.57), so wie DryWatch sie liefert (Schnittstelle B); alles ausser von/bis/messungen freiwillig */
export interface ErnteBelueftung {
  /** Bezug im Journal `b-<Lagerort-ID>-<Element-ID>`; leer, wenn der Rückweg keinen gültigen Bezug trug */
  ref: string
  quelle: 'drywatch' | 'drywatch-ha'
  /** Stand der Auswertung in DryWatch, `YYYY-MM-DDTHH:MM` */
  stand: string
  /** Name des Lagers bei DryWatch (frei gewählt, z. B. «Box 2») */
  lager?: string
  von: string
  bis: string
  messungen: number
  /** Lüfterlaufzeit in Stunden */
  stunden?: number
  kwh?: number
  wasser_l?: number
  t_abluft_max?: number
  rf_abluft_letzt?: number
  ts_ende?: number
  hinweis?: string
}

/** Anteil eines Schnitts an einem Lagerort (seit 0.53) */
export interface LagerAnteil {
  ort: string
  /** in der Ertragseinheit des Schnitts; null = der ganze Schnitt (nur als einziger Eintrag) */
  menge: number | null
}

export type FertUnit = 'm3' | 't' | 'kg'
export type ExtentType = 'parcel' | 'parcels' | 'polygon'

export interface FertilizerType {
  id: string
  code: string
  name: string
  unit: FertUnit
  n_kg_per_unit: number
  n_avail_pct: number
  p2o5_kg_per_unit: number
  k2o_kg_per_unit: number
  mg_kg_per_unit: number | null
  dilution_default: number
  container_label: string | null
  container_size: number | null
  sort_order: number
  active: boolean
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

export interface FertilizationEntry {
  id: string
  parcel_id: string | null
  entry_date: string
  fertilizer_type_id: string | null
  code: string
  amount: number | null
  unit: FertUnit
  container_count: number | null
  container_size: number | null
  dilution: string | null
  dilution_factor: number | null
  gabe_number: number | null
  extent_type: ExtentType
  geometry: string | null
  area_a: number | null
  n_kg: number | null
  n_avail_kg: number | null
  p2o5_kg: number | null
  k2o_kg: number | null
  trip_id: string | null
  incomplete: boolean
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

export interface FertilizationShare {
  id: string
  entry_id: string
  parcel_id: string
  area_a: number
  n_kg: number | null
  n_avail_kg: number | null
  p2o5_kg: number | null
  k2o_kg: number | null
  updated_at: string
  deleted_at: string | null
}

/** Laufhof/Auslauf je Tierkategorie und Tag: null = auto (X, wenn die Kategorie an diesem Tag auf einer Weide ist),
 * 'X' Weide von Hand, 'L' Laufhof, '0' kein Auslauf. Bis Schema 1 ein boolean (true → 'L', sonst auto). */
export type LaufhofWert = 'X' | 'L' | '0' | null

/**
 * Erweiterungspunkt «Auslauf von aussen» (seit 0.65, `Store.auslaufVonAussen`, docs/einbettung.md): Eine einbettende Anwendung
 * liefert je Tag und Kategorie den massgeblichen Laufhof-Wert. Gesetzt gilt er anstelle der Auswahl und des Tagesjournals.
 */
export interface AuslaufVonAussen {
  wert: 'X' | 'L' | '0'
  /** Erklärung (Titel der Zelle, mehrzeilig möglich), z. B. welche Gruppen den Wert ergeben */
  titel: string
  /** Wert gilt nur für einen Teil der Tiere (z. B. Mehrheit): Raster bernstein statt grau */
  teilmenge: boolean
  /** Verweis dorthin, wo man den Wert ändert; `href` mit «/» am Anfang = Route der App, sonst normaler Link */
  link?: { text: string; href: string }
  /**
   * Aufschlüsselung nach Gruppen (seit 0.66, optional): Das Raster zeigt bei mehreren Gruppen Punkte in deren Farben und
   * für jede Gruppe, deren `wert` vom Kategoriewert abweicht, eine Unterzeile. Ohne `gruppen` wie 0.65 (keine Aufschlüsselung).
   */
  gruppen?: AuslaufGruppe[]
}
/** Gruppe in `AuslaufVonAussen.gruppen`: `id` einer Journal-Herde übernimmt deren Farbe und Kürzel; `farbe` = Schlüssel
 * der Palette (lib/herdenFarben.ts) oder «#rrggbb», sonst automatisch. */
export interface AuslaufGruppe {
  id?: string
  name: string
  farbe?: string | null
  wert: 'X' | 'L' | '0'
  anzahl?: number
}
export type AuslaufVonAussenFn = (datum: string, kategorie: AnimalCategory) => AuslaufVonAussen | null

export interface DailyFarmLog {
  id: string
  entry_date: string
  laufhof_kuehe: LaufhofWert
  laufhof_rinder: LaufhofWert
  laufhof_kaelber: LaufhofWert
  laufhof_galtkuehe: LaufhofWert
  laufhof_schafe: LaufhofWert
  laufhof_legehennen: LaufhofWert
  wetter_code: string | null
  niederschlag_mm: number | null
  mond_phase: string | null
  animal_counts: string | null
  /** Brix im Gras (seit 0.42), null = nicht gemessen */
  brix?: BrixTag | null
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

/** Brix-Messung eines Tages (seit 0.42, wie Blatt «BRIX» im Excel von Grangeneuve): je bis 3 Proben morgens und abends, °Brix */
export interface BrixTag {
  morgen: number[]
  abend: number[]
}

/** Entnahme aus dem Lager (seit 0.42, wie «Entnahme Stock» im Excel von Grangeneuve): kg in einem Zeitraum (meist eine Woche) */
export interface StockEntnahme {
  id: string
  /** letzter Tag des Zeitraums */
  bis: string
  /** Tage des Zeitraums (bis eingeschlossen) */
  tage: number
  /** Futtermittel aus der Liste; null = Grundfutter allgemein */
  futtermittel_id: string | null
  kg: number | null
  /** kg als Frischsubstanz (fs) oder Trockensubstanz (ts) */
  bezug: 'fs' | 'ts'
  /** eigener TS-Gehalt (%), sonst der des Futtermittels */
  ts_pct: number | null
  /** gefütterte Kühe; null = aus der Weidewoche oder der Herde */
  kuehe: number | null
  /** Lagerort, aus dem entnommen wurde (seit 0.53); null = keinem Ort zugeordnet */
  lagerort_id?: string | null
  /**
   * Art der Entnahme (seit 0.58): fehlt = 'verfuettert' (wie bisher). 'umgelagert' = Futter wird umgelagert oder gepresst:
   * zieht beim Quellort (`lagerort_id`) ab und zählt beim Zielort (`ziel_lagerort_id`) dazu, ist keine Verfütterung und
   * bleibt aus der Fütterungsauswertung. Felder dazu: lib/lagerUmlagern.ts.
   */
  art?: EntnahmeArt
  /** Umlagern: Behälter (Plan-Element) im Quellort, aus dem entnommen wurde; fehlt = keiner gewählt */
  quelle_element?: string | null
  /** Umlagern: Ursprungschargen = IDs der Schnitte (usage_entries); die kg TS verteilen sich gleichmässig (ANNAHME, ZU PRÜFEN) */
  chargen?: string[]
  /** Umlagern: Lagerort, wohin das Futter kam; null/fehlt = nirgends zugeordnet (Futter verlässt den Bestand) */
  ziel_lagerort_id?: string | null
  /** Pressen: Ballen, die entstanden sind */
  ballen?: UmlagerBallen | null
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

export type EntnahmeArt = 'verfuettert' | 'umgelagert'

/** Beim Umlagern gepresste Ballen (seit 0.58); Masse in m, kg je Ballen als Frischsubstanz, alles freiwillig ausser Anzahl und Art */
export interface UmlagerBallen {
  anzahl: number
  art: 'rund' | 'quader'
  /** Rundballen: Durchmesser */
  durchmesser_m?: number
  /** Quaderballen: Länge und Breite wie im Plan (b × t) */
  laenge_m?: number
  breite_m?: number
  kg_je_ballen?: number
}

/** Art eines Lagerorts (seit 0.53) */
export type LagerArt = 'heustock' | 'hochsilo' | 'betonsilo' | 'siloschlauch' | 'fahrsilo' | 'ballenlager' | 'box' | 'andere'

/**
 * Lagerort für Futter (seit 0.53): Heustock, Silo, Ballenlager … mit Standort (GeoJSON-Punkt als Text) und Foto (verkleinerte
 * Daten-URL). `leer_seit`: Bestand zählt nur Bewegungen nach diesem Datum. Keine Namen von Personen, keine Adressen.
 * Seit 0.54 freiwillig mit Grundriss (`plan`).
 */
export interface Lagerort {
  id: string
  name: string
  art: LagerArt
  geometry: string | null
  accuracy_m: number | null
  photo: string | null
  leer_seit: string | null
  aktiv: boolean
  sort_order: number
  notes: string | null
  /** Grundriss (seit 0.54), freiwillig; alte Zeilen haben ihn nicht */
  plan?: LagerPlan | null
  updated_at: string
  deleted_at: string | null
}

export type LagerPlanTyp = 'box' | 'rundballen' | 'quaderballen' | 'hochsilo' | 'betonsilo' | 'siloschlauch' | 'fahrsilo'

/**
 * Grundriss eines Lagerorts (seit 0.54, Rechnen: lib/lagerPlan.ts). Alle Masse in Metern. Beim Laden wird bereinigt.
 */
export interface LagerPlan {
  /** Grundfläche */
  breite_m: number
  tiefe_m: number
  /** Planbild als Hintergrund (verkleinerte Daten-URL, auf die Grundfläche gestreckt); null = keins */
  bild: string | null
  /** Herkunft des Bildes (seit 0.55): Luftbild von swisstopo oder ein eigenes Planbild; fehlt bei Plänen aus 0.54 (= eigen) */
  bild_quelle?: 'swisstopo' | 'eigen' | null
  /** Lage der Grundfläche auf der Landkarte (seit 0.55), wenn sie aus dem Luftbild gewählt wurde */
  lage?: LagerPlanLage | null
  elemente: LagerPlanElement[]
}

/**
 * Lage der Grundfläche im Landeskoordinatensystem CH1903+/LV95 (EPSG:2056, Meter): Mittelpunkt (e = Ost, n = Nord) und Drehung
 * in Grad im Uhrzeigersinn (0 bis unter 360) gegenüber Gitternord von LV95: bei 0 liegt die Oberkante des Plans im Norden, die
 * rechte Kante im Osten. Gitternord weicht in der Schweiz höchstens etwa 1,5° von Nord der Karte ab.
 */
export interface LagerPlanLage {
  e: number
  n: number
  drehung_grad: number
}

export interface LagerPlanElement {
  id: string
  typ: LagerPlanTyp
  /** linke obere Ecke des Rechtecks auf dem Plan (m) */
  x: number
  y: number
  /** Breite und Tiefe nach dem Drehen (m); Rundballen: b = Durchmesser, t = b */
  b: number
  t: number
  /** 0 oder 90: wie das Element liegt (b und t sind schon getauscht) */
  drehung: 0 | 90
  /** so viele Ballen liegen an dieser Stelle übereinander (1–9); Σ Lagen = Zahl der Ballen */
  lagen: number
  /** nur Behälter (Box, Silos, Fahrsilo), z. B. «Silo 1» */
  name: string | null
  /** ID des Schnitts (usage_entries), der hier liegt; null = keiner. Bei Behältern mit `schnitte` der erste davon. */
  schnitt: string | null
  /** nur Behälter (seit 0.55): Füllhöhe bzw. Höhe in m, freiwillig; fehlt = unbekannt */
  hoehe_m?: number
  /** nur Behälter (seit 0.55): mehrere Schnitte im selben Behälter; fehlt oder leer = gilt `schnitt` */
  schnitte?: string[]
  /**
   * nur Behälter (seit 0.56): Futterschichten in Füllreihenfolge, die erste liegt unten bzw. beim Siloschlauch hinten (zuerst gefüllt).
   * `schnitte` und `schnitt` bleiben dazu gleich (gleiche Schnitte, gleiche Reihenfolge). Fehlt das Feld (Pläne aus 0.54 und 0.55),
   * ergeben sich die Schichten aus `schnitte` ohne Dicke.
   */
  schichten?: LagerSchicht[]
  /** nur Behälter (seit 0.56): woher das Futter entnommen wird; fehlt = Vorgabe der Art (lib/lagerSchichten.ts) */
  entnahme?: LagerEntnahme
  /** nur Behälter (seit 0.56): Dichte in kg TS je m³ für die Dickenschätzung; fehlt = Vorgabe der Art, ANNAHME, ZU PRÜFEN */
  dichte_kg_ts_m3?: number
  /** nur Behälter (seit 0.56): Lagerungsdichte für Dürrfutter, gleiche Kennungen wie DryWatch (`typ` der Schicht); fehlt = `loose_m` */
  dichte_typ?: LagerDichteTyp
  /** nur Boxen (seit 0.57): Angaben zur Heubelüftung (Rost, Lüfter); fehlt = nichts hinterlegt */
  belueftung?: LagerBelueftung
  /** nur Ballen (seit 0.58): ID der Entnahme (stock_entnahmen), bei der dieser Ballen gepresst wurde; Datum und Herkunft stehen dort */
  aus_entnahme?: string
  /**
   * nur Behälter (seit 0.58): kg TS aus entfernten, ganz abgetragenen Schichten, die der Pool der Entnahmen ohne Zuordnung schon
   * gezählt hat (damit das Entfernen einer leeren Schicht die übrigen nicht verschiebt)
   */
  abgetragen_kg_ts?: number
}

/** Bauart der Belüftung (wie `bau` der Schnittstelle): Rost, Mittelkanal/Luftkanäle, anderes */
export type BelueftungBau = 'rost' | 'kanal' | 'andere'

/** Lüfter aus der Bundesliste FAT 607 (Hersteller und Modell_Nr wie in der CSV) */
export interface LagerLuefter {
  hersteller: string
  modell: string
  /** Handelsname und Motorleistung (kW) zur Zeit der Wahl, nur für die Anzeige ohne die Liste zu laden */
  handelsname?: string
  kw?: number
}

/** Eigener Lüfter: Name, Motorleistung (kW), Luftmenge (m³/s) und Druck (mbar) im Betriebspunkt */
export interface LagerLuefterEigen {
  name: string
  kw?: number
  q_m3s?: number
  p_mbar?: number
}

/** Heubelüftung einer Box (seit 0.57, Stufe A): Rost, Bauart, Lüfter */
export interface LagerBelueftung {
  /** eigene Rosthöhe in cm; fehlt oder `rost_auto` = nach Kittl aus der Stockfläche */
  rost_cm?: number
  /** true = Rosthöhe nach Kittl (folgt der Fläche, `rost_cm` zählt nicht) */
  rost_auto?: boolean
  bau?: BelueftungBau
  /** Lüfter aus der Bundesliste; schliesst `lf_eigen` aus */
  lf?: LagerLuefter | null
  lf_eigen?: LagerLuefterEigen | null
  notiz?: string
}

/** Lagerungsdichte von Dürrfutter, Kennungen und Frischdichten aus DryWatch (`DICHTE_OPTIONEN`): leicht 60, mittel 80, fest 100, Ballen 130 kg FS/m³ */
export type LagerDichteTyp = 'loose_l' | 'loose_m' | 'loose_h' | 'bales'

/** Woher aus einem Behälter entnommen wird (seit 0.56): oben, unten oder von der Stirnseite (Anschnitt) */
export type LagerEntnahme = 'oben' | 'unten' | 'stirn'

/** Eine Futterschicht im Behälter (seit 0.56): der Schnitt und seine Dicke in m (Siloschlauch: Länge in m) */
export interface LagerSchicht {
  /** ID des Schnitts (usage_entries) */
  schnitt: string
  /** von Hand gesetzte Dicke in m; fehlt = geschätzt aus kg TS, Dichte und Grundfläche */
  dicke_m?: number
}

/** Herdenstruktur an einem Tag der Milchkontrolle (seit 0.42, wie Blatt «8_STRUCTURE TROUPEAU» im Excel von Grangeneuve) */
export interface Milchkontrolle {
  id: string
  datum: string
  /** gemolkene Kühe */
  kuehe: number | null
  /** mittlere Laktationstage */
  laktationstage: number | null
  /** kg Milch je Kuh und Tag */
  milch_kg_kuh: number | null
  kuehe_unter60: number | null
  kuehe_60_200: number | null
  kuehe_ueber200: number | null
  erstlaktierende: number | null
  mehrlaktierende: number | null
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

export type AusnahmeGrund = 'einzeltier' | 'krankheit' | 'geburt' | 'eingriff' | 'transport' | 'witterung' | 'behoerde' | 'andere'

/** Ausnahme vom Auslauf (z.B. Einzeltier krank, Vogelgrippe-Stallpflicht), für eine Tierkategorie und einen Zeitraum. */
export interface AuslaufAusnahme {
  id: string
  kategorie: AnimalCategory
  grund: AusnahmeGrund
  freitext: string | null
  anzahl: number | null
  tier: string | null // Einzeltier: Name oder Ohrmarke
  von: string
  bis: string
  updated_at: string
  deleted_at: string | null
}

/** Herde: Tiere einer Kategorie, die zusammen umziehen (Etappe «Herde zieht um», docs/konzept-herden.md). */
export interface Herde {
  id: string
  name: string
  kategorie: AnimalCategory
  anzahl: number | null
  sort_order: number
  aktiv: boolean
  notes: string | null
  /** Lebendgewicht je Tier (kg); null = Richtwert (Weideleistung, seit 0.27) */
  lg_kg?: number | null
  /** Energiebedarf je Tier und Tag (MJ NEL), nur für übrige Herden; null = Richtwert der Kategorie */
  bedarf_mj?: number | null
  /** Anteil Stallfutter am Bedarf (%) an Weidetagen, nur für übrige Herden */
  stallanteil_pct?: number
  /** Laufhof-Wochentage im Stall mit Laufhof, ISO 1 = Mo … 7 = So, kommagetrennt («2,4,6» = Di, Do, Sa); null = kein Schema (seit 0.64) */
  laufhof_tage?: string | null
  /** Ergänzungstage (wie `laufhof_tage`), nur bei Bedarf für die RAUS-Vorgabe im Winter */
  laufhof_extra?: string | null
  /** Laufhoftage sind bis zu diesem Tag (inklusive) erfasst bzw. bestätigt; null = unbekannt */
  laufhof_erfasst_bis?: string | null
  /** Farbe im Raster: Schlüssel der Palette (lib/herdenFarben.ts, z. B. «blau»); null = automatisch (seit 0.66) */
  farbe?: string | null
  updated_at: string
  deleted_at: string | null
}

/** Aufenthalt einer Herde: Weide (Parzelle) oder Stall (mit Laufhof L oder ohne Auslauf 0), von–bis inklusive, bis leer = offen. */
export interface HerdenAufenthalt {
  id: string
  herde_id: string
  ort: 'weide' | 'stall'
  parcel_id: string | null
  auslauf: 'L' | '0' | null
  tagweide: boolean
  von: string
  bis: string | null
  updated_at: string
  deleted_at: string | null
}

/**
 * Einstellung des Betriebs (seit Schema 4): id = Schlüssel (z.B. «betriebsnummer», «quelle:CH123»), `wert` beliebig. Mit
 * Zeitstempel, damit sie mit der Cloud abgeglichen werden kann. Gerätebezogenes bleibt in `settings` (store.ts GERAET).
 */
export interface Einstellung {
  id: string
  wert: unknown
  updated_at: string
  deleted_at: string | null
}

export type WeedType = 'blacken' | 'disteln' | 'andere'
export type WeedSeverity = 'einzeln' | 'nest' | 'flaechig'

export interface WeedObservation {
  id: string
  season_year: number
  parcel_id: string | null
  observed_at: string
  weed_type: WeedType
  weed_name: string | null
  severity: WeedSeverity | null
  treatment: string | null
  treated_at: string | null
  source: 'karte' | 'gps'
  geometry: string
  accuracy_m: number | null
  photo: string | null
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

/** GPS-Punkt: Länge, Breite, Zeit (ms), Genauigkeit (m) */
export type TrackPoint = [number, number, number, number | null]

export interface Gap {
  from: number
  to: number
  /** hintergrund = App war nicht sichtbar · keine_punkte = GPS lieferte nichts
   * · pause = keine Punkte, aber am selben Ort (z.B. Fass füllen) – harmlos */
  reason: 'hintergrund' | 'keine_punkte' | 'pause'
  /** Strecke zwischen dem Punkt vor und nach der Lücke (m) */
  movedM?: number
}

export interface Trip {
  id: string
  source: 'live' | 'gpx'
  label: string | null
  started_at: string
  ended_at: string | null
  points: string
  gaps: string
  file_name: string | null
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

// ---------- Weideleistung (docs/konzept-weideleistung.md, seit 0.27) ----------

export type FutterGruppe = 'grund' | 'saft' | 'kraft'
/** agroscope: aus den Agroscope-Nährwerttabellen; richtwert: Näherung, zu prüfen; futterwert: aus agff-app-futterwert;
 * etikett: deklarierter Wert eines Handelsfutters; eigen: selbst eingetragen (z.B. Analyse) */
export type FutterQuelle = 'agroscope' | 'richtwert' | 'feedbase' | 'futterwert' | 'etikett' | 'eigen'

/** Futtermittel für die Stallration. Gehalte je kg Trockensubstanz. */
export interface Futtermittel {
  id: string
  name: string
  gruppe: FutterGruppe
  ts_pct: number | null
  /** MJ NEL je kg TS */
  nel_mj: number | null
  /** g Rohprotein je kg TS */
  rp_g: number | null
  /** g APDE je kg TS */
  apde_g: number | null
  quelle: FutterQuelle
  /** z.B. Code der Nährwerttabelle (E13-s), feedbase-Nummer oder Probennummer */
  quelle_ref: string | null
  aktiv: boolean
  sort_order: number
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

export interface RationPosten {
  futtermittel_id: string
  /** kg Frischsubstanz je Kuh und Tag */
  kg_fs: number
  /** eigener TS-Gehalt (%) dieses Postens statt dem des Futtermittels (z.B. aus dem Ballenrechner); fehlt = vom Futtermittel */
  ts_pct?: number | null
  /** woher die kg stammen: aus Ballen gerechnet (seit 0.37); fehlt = direkt eingetragen */
  ballen?: BallenHerkunft | null
}

/** Ballenrechner (seit 0.37): aus so vielen Ballen je Tag oder Woche für so viele Tiere ergeben sich die kg je Tier und Tag. */
export interface BallenHerkunft {
  /** Schlüssel der Richtwert-Ballenart (`katalog:<key>`) oder ID einer eigenen Ballenart */
  art: string
  /** Name zur Anzeige (bleibt, auch wenn die Ballenart später gelöscht wird) */
  name: string
  anzahl: number
  je: 'tag' | 'woche'
  tiere: number
  /** gerechnetes Gewicht je Ballen (kg Frischsubstanz), nach TS umgerechnet */
  kg_ballen: number
}

/** Eigene Ballenart (seit 0.37): Gewicht je Ballen, gewogen oder geschätzt, zum Wiederverwenden im Ballenrechner. */
export interface Ballenart {
  id: string
  name: string
  /** kg Frischsubstanz je Ballen */
  gewicht_kg: number | null
  /** TS-Gehalt (%), auf den sich das Gewicht bezieht; null = gilt so, wie gewogen (keine Umrechnung) */
  ts_pct: number | null
  bestimmt: 'gewogen' | 'geschaetzt'
  sort_order: number
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

/** Ein Schnitt, von Hand eingetragen (Übersicht je Parzelle, seit 0.37) */
export interface SchnittEingetragen {
  datum: string
  menge: number | null
  einheit: YieldUnit | null
  /** letzte Beweidung vor diesem Schnitt; null = aus dem Journal ableiten */
  letzte_weide: string | null
}

/** Ein Umtrieb (Beweidung einer Parzelle von–bis, inklusive), von Hand eingetragen (seit 0.41) */
export interface UmtriebEingetragen {
  von: string
  bis: string
}

/**
 * Angaben je Parzelle und Saison, wenn das Journal nicht vollständig geführt wird (seit 0.37). Jedes Feld null = aus dem
 * Journal ableiten (Herden-Aufenthalte, Nutzungen); eingetragene Werte gehen vor.
 */
export interface WeideParzelle {
  id: string
  parcel_id: string
  jahr: number
  weidebeginn: string | null
  weideende: string | null
  /** JSON: SchnittEingetragen[]; null = Schnitte aus dem Journal */
  schnitte: string | null
  /** JSON: UmtriebEingetragen[] (seit 0.41); null = Umtriebe aus den Herden-Aufenthalten */
  umtriebe?: string | null
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

/** Stallration je Kuh und Tag an Weidetagen, gilt ab `gilt_ab` bis zur nächsten. */
export interface Stallration {
  id: string
  gilt_ab: string
  /** null = alle Milchkühe der Weideleistung */
  herde_id: string | null
  /** JSON: RationPosten[] */
  posten: string
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

/** Eine Weidewoche (bis = letzter Tag, 7 Tage). Leere Felder: noch nicht erfasst. */
export interface WeideWoche {
  id: string
  bis: string
  weidetage: number
  kuehe: number | null
  milch_kg: number | null
  milch_tage: number | null
  kaelbermilch_kg_tag: number
  hausmilch_kg_tag: number
  fett_pct: number | null
  eiweiss_pct: number | null
  laktose_pct: number | null
  harnstoff_mg_dl: number | null
  zellzahl: number | null
  laktationstage: number | null
  weidestunden: number | null
  /** bestätigte Weidefläche der Woche (Aren) */
  flaeche_a: number | null
  abgeschlossen: boolean
  /** JSON: Codes der Hinweise, die mit «stimmt so» bestätigt wurden */
  hinweise_ok: string
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

/** Kategorie eines Tierverkaufs (seit 0.49) */
export type VerkaufKategorie = 'jungtier' | 'kuh' | 'stier' | 'andere'

/**
 * Verkauf von Tieren zur Fleischerzeugung (seit 0.49): eine Zeile je Verkauf einer Kategorie. `gewicht_kg` gilt je Tier,
 * als Schlachtgewicht (`sg`) oder Lebendgewicht (`lg`, dann mit `ausbeute_pct`). Keine Käufer, keine Namen.
 */
export interface Tierverkauf {
  id: string
  datum: string
  herde_id: string | null
  kategorie: VerkaufKategorie
  anzahl: number | null
  /** kg je Tier */
  gewicht_kg: number | null
  gewicht_art: 'sg' | 'lg'
  /** Ausbeute in % (Schlachtgewicht ÷ Lebendgewicht), nur bei `lg`; null = Richtwert der Kategorie */
  ausbeute_pct: number | null
  /** Erlös in CHF, Total des Verkaufs */
  erloes_chf: number | null
  notes: string | null
  updated_at: string
  deleted_at: string | null
}

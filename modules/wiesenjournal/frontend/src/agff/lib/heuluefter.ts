// Bundesliste der Heulüfter (FAT 607) für die Heubelüftung einer Box (seit 0.57).
// Quelle: Agroscope (früher FAT), «Heulüfterliste 607» des Bundes. Die Datei `src/daten/heuluefter-fat-607.csv` ist eine Kopie der Liste
// aus agff-app-drywatch (`public/607_Heuluefterliste_Bund_FAT.csv`, Semikolon, Dezimalpunkt, 199 Lüfter), unverändert. Spalten:
//   Hersteller;Modell_Nr;Typ;Handelsname;Nenndrehzahl_rpm;Motor_Nennleistung_kW;Max_Druck_mbar;Vol_2mbar;Pwr_2mbar;…;Vol_8mbar;Pwr_8mbar
// Vol_* = Luftmenge in m³/s, Pwr_* = Leistungsaufnahme in kW beim jeweiligen Gegendruck. Gelesen wie in agff-drywatch-hacs
// (`src/core/luefter.js`, leseLuefterliste). Die Liste wird erst bei Bedarf geladen (eigener Chunk, nicht im Hauptbündel).
// Der Schlüssel eines Lüfters in der Schnittstelle zu DryWatch ist `<Hersteller>~<Modell_Nr>`.

export interface LuefterPunkt {
  /** Gegendruck in mbar */
  p: number
  /** Luftmenge in m³/s */
  q: number
  /** Leistungsaufnahme in kW */
  kw: number
}

export interface Luefter {
  hersteller: string
  modell: string
  typ: string
  handelsname: string
  rpm: number | null
  /** Motor-Nennleistung in kW */
  kw: number | null
  pmax: number | null
  punkte: LuefterPunkt[]
}

export const LUEFTER_QUELLE = 'Agroscope (früher FAT), Heulüfterliste 607 des Bundes'

const zahl = (v: string | undefined): number | null => {
  const t = (v ?? '').trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** Liest den Text der Liste; Zeilen ohne Hersteller oder mit zu wenig Spalten fallen weg */
export function luefterListeLesen(text: string): Luefter[] {
  const aus: Luefter[] = []
  const zeilen = String(text).split(/\r?\n/)
  for (let i = 1; i < zeilen.length; i++) {
    const c = zeilen[i].split(';')
    if (c.length < 10 || !c[0].trim()) continue
    const punkte: LuefterPunkt[] = []
    for (let p = 2; p <= 8; p++) {
      const q = zahl(c[7 + (p - 2) * 2])
      const kw = zahl(c[8 + (p - 2) * 2])
      if (q != null && q > 0) punkte.push({ p, q, kw: kw ?? 0 })
    }
    aus.push({
      hersteller: c[0].trim(),
      modell: (c[1] ?? '').trim(),
      typ: (c[2] ?? '').trim(),
      handelsname: (c[3] ?? '').trim(),
      rpm: zahl(c[4]),
      kw: zahl(c[5]),
      pmax: zahl(c[6]),
      punkte,
    })
  }
  return aus
}

let geladen: Promise<Luefter[]> | null = null
/** Lädt die Liste beim ersten Aufruf (eigener Chunk) und merkt sie sich */
export function luefterListeLaden(): Promise<Luefter[]> {
  geladen ??= import('../daten/heuluefter-fat-607.csv?raw').then((m) => luefterListeLesen(m.default))
  return geladen
}

/** Schlüssel in der Schnittstelle: `<Hersteller>~<Modell_Nr>` */
export const luefterSchluessel = (l: Pick<Luefter, 'hersteller' | 'modell'>): string => `${l.hersteller}~${l.modell}`

export const luefterFinden = (liste: readonly Luefter[], hersteller: string, modell: string): Luefter | null =>
  liste.find((l) => l.hersteller === hersteller && l.modell === modell) ?? null

/** Anzeigename: «Lanker/Aebi BL 19 (Nr. 1067)» */
export function luefterName(l: Pick<Luefter, 'hersteller' | 'modell' | 'handelsname'>): string {
  return `${l.hersteller}${l.handelsname ? ` ${l.handelsname}` : ''}${l.modell ? ` (Nr. ${l.modell})` : ''}`
}

/** Luftmenge bei 3 mbar, sonst beim nächstliegenden Gegendruck der Liste */
export function luefterLuftmenge(l: Pick<Luefter, 'punkte'>, p = 3): { p: number; q: number } | null {
  if (!l.punkte.length) return null
  const best = [...l.punkte].sort((a, b) => Math.abs(a.p - p) - Math.abs(b.p - p) || a.p - b.p)[0]
  return { p: best.p, q: best.q }
}

const dez = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')

/** Kennzahlen kurz: «7,5 kW · 8 m³/s bei 3 mbar» */
export function luefterKennzahlen(l: Pick<Luefter, 'kw' | 'punkte'>): string {
  const q = luefterLuftmenge(l)
  return [l.kw != null ? `${dez(l.kw)} kW` : null, q ? `${dez(q.q)} m³/s bei ${q.p} mbar` : null].filter(Boolean).join(' · ')
}

const norm = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Suche in Hersteller, Modell, Handelsname und Typ; alle Wörter müssen vorkommen. Leere Suche: keine Treffer. */
export function luefterSuchen(liste: readonly Luefter[], suche: string, max = 40): Luefter[] {
  const w = norm(suche).split(/\s+/).filter(Boolean)
  if (!w.length) return []
  const treffer = liste.filter((l) => {
    const heu = norm(`${l.hersteller} ${l.modell} ${l.handelsname} ${l.typ} ${l.kw ?? ''}`)
    return w.every((x) => heu.includes(x))
  })
  return treffer.slice(0, max)
}

// Kleiner Leser für .xlsx im Browser (Excel-Import der Weideleistung): Blätter mit Zellwerten. Eine .xlsx ist ein ZIP
// mit XML; jszip ist schon da, darum keine weitere Bibliothek. Formeln zählen mit ihrem gespeicherten Wert (Excel legt ihn
// beim Speichern ab). Ohne DOMParser, damit es auch in den Tests (Node) läuft.

import JSZip from 'jszip'

export type Zellwert = string | number | null

export interface Blatt {
  name: string
  /** Zeilen und Spalten ab 1: zelle(r, c) */
  zelle: (r: number, c: number) => Zellwert
  maxZeile: number
  maxSpalte: number
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const text = (s: string) =>
  s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENT[e] ?? m)))

/** Spaltenbuchstaben → Nummer (A = 1) */
export function spalteNr(b: string): number {
  let n = 0
  for (const ch of b) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n
}

/** Excel-Seriennummer (1900-System) → ISO-Datum */
export function excelDatum(n: number): string {
  return new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10)
}

function teile(xml: string, tag: string): string[] {
  const out: string[] = []
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) out.push(m[1])
  return out
}

const tTexte = (xml: string) => teile(xml, 't').map(text).join('')

export async function xlsxLesen(datei: Blob | ArrayBuffer | Uint8Array): Promise<Blatt[]> {
  const zip = await JSZip.loadAsync(datei instanceof Blob ? await datei.arrayBuffer() : datei)
  const lies = async (pfad: string) => (await zip.file(pfad)?.async('string')) ?? null
  const wb = await lies('xl/workbook.xml')
  if (!wb) throw new Error('Keine Excel-Datei (.xlsx).')
  const rels = (await lies('xl/_rels/workbook.xml.rels')) ?? ''
  const ziele = new Map<string, string>()
  for (const m of rels.matchAll(/<Relationship\s[^>]*?Id="([^"]+)"[^>]*?Target="([^"]+)"/g)) ziele.set(m[1], m[2])
  for (const m of rels.matchAll(/<Relationship\s[^>]*?Target="([^"]+)"[^>]*?Id="([^"]+)"/g)) ziele.set(m[2], m[1])
  const ss = await lies('xl/sharedStrings.xml')
  const strings = ss ? teile(ss, 'si').map(tTexte) : []
  const blaetter: Blatt[] = []
  for (const m of wb.matchAll(/<sheet\s([^>]*?)\/?>/g)) {
    const attr = m[1]
    const name = text(/name="([^"]*)"/.exec(attr)?.[1] ?? '')
    const rid = /r:id="([^"]*)"/.exec(attr)?.[1] ?? ''
    let ziel = ziele.get(rid) ?? ''
    if (!ziel) continue
    ziel = ziel.startsWith('/') ? ziel.slice(1) : `xl/${ziel.replace(/^\.\//, '')}`
    const xml = await lies(ziel)
    if (!xml) continue
    const werte = new Map<string, Zellwert>()
    let maxZeile = 0
    let maxSpalte = 0
    for (const c of xml.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = c[1]
      const ref = /r="([A-Z]+)(\d+)"/.exec(a)
      if (!ref) continue
      const t = /\st="([^"]*)"/.exec(' ' + a)?.[1] ?? 'n'
      const inhalt = c[2] ?? ''
      const v = /<v>([\s\S]*?)<\/v>/.exec(inhalt)?.[1]
      let wert: Zellwert = null
      if (t === 's' && v != null) wert = strings[Number(v)] ?? null
      else if (t === 'inlineStr') wert = tTexte(inhalt)
      else if (t === 'str' || t === 'e') wert = v != null ? text(v) : null
      else if (t === 'b') wert = v === '1' ? 1 : 0
      else if (v != null && v !== '') wert = Number(v)
      if (wert === null || wert === '') continue
      const r = Number(ref[2])
      const s = spalteNr(ref[1])
      werte.set(`${r}:${s}`, wert)
      if (r > maxZeile) maxZeile = r
      if (s > maxSpalte) maxSpalte = s
    }
    blaetter.push({ name, zelle: (r, c) => werte.get(`${r}:${c}`) ?? null, maxZeile, maxSpalte })
  }
  return blaetter
}

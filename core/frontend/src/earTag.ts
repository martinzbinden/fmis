/**
 * Normalisierter Schlüssel einer Tier-ID für Abstammung, Belegungen und
 * Geburten. Schweizer Schafe tragen im Herdebuch-Export die Langform
 * "CH113" + 8 Ziffern + Prüfziffer, auf der Ohrmarke (und in der TVD) aber die
 * Kurzform "CH" + dieselben 8 Ziffern, gedruckt oft mit Punkt ("CH9000.0130").
 * Beide ergeben hier "CH90000130" — gleiche Regel wie
 * core/backend/fmis_core/agrident.py:sheep_short_tag. Alle anderen IDs
 * (Rinder "CH120…", ausländische Stiere/Widder "FR0099…") bleiben unverändert,
 * nur Leerzeichen und Punkte fallen weg. Von Hand ohne «CH» getippte
 * Nummern ("9000.0130", "120900000203") bekommen das «CH» dazu — sonst würde
 * die eigene Mutter als neues Lamm nicht erkannt.
 */
export function animalKey(id: string | null | undefined): string | null {
  if (!id) return null
  let compact = id.replace(/[\s.]/g, '').toUpperCase()
  if (compact === '' || /^[A-Z]{2}0*$/.test(compact)) return null
  if (/^\d{8}$/.test(compact) || /^120\d{9}$/.test(compact)) compact = `CH${compact}`
  const sheepLong = /^CH113(\d{8})\d$/.exec(compact)
  if (sheepLong) return `CH${sheepLong[1]}`
  return compact
}

/** Ist eine von Hand eingetragene Ohrmarke vollständig? Gibt den Grund
 * zurück, wenn nicht — Ländercode und mindestens 8 Ziffern (Schafe "9000.0130",
 * Rinder "120 9000 0020 3"); nur die letzten Ziffern oder Buchstaben reichen nicht. */
export function earTagProblem(input: string | null | undefined): string | null {
  const key = animalKey(input)
  if (!key) return 'Ohrmarke fehlt.'
  if (!/^[A-Z]{2}\d{8,14}$/.test(key)) return `Ohrmarke «${(input ?? '').trim()}» ist unvollständig – die ganze Nummer eintragen, z.B. 9000.0130.`
  return null
}

/**
 * Ohrmarke für Listen: nur die Nummer, die auf der Marke steht — bei
 * Schafen die 8 Ziffern der TVD-Nummer ("9000.0130" aus CH113900001305 oder
 * CH9000.0130), bei Rindern die 9 Ziffern nach "CH120" ("9000.0020.3", wie im
 * Prüfbericht ohne den Länder-/Artcode). Andere IDs (z.B. ausländische
 * KB-Stiere) bleiben unverändert.
 */
export function shortEarTag(id: string | null | undefined): string {
  if (!id) return ''
  const key = animalKey(id)
  if (!key) return id
  const sheep = /^CH(\d{8})$/.exec(key)
  if (sheep) return `${sheep[1].slice(0, 4)}.${sheep[1].slice(4)}`
  const cattle = /^CH120(\d{9})$/.exec(key)
  if (cattle) return `${cattle[1].slice(0, 4)}.${cattle[1].slice(4, 8)}.${cattle[1].slice(8)}`
  return id
}

/** Bezeichnung in Listen: Ohrmarke (kurz) und Name, falls vorhanden. */
export function animalLabel(a: { ear_tag: string; name: string | null }): string {
  const tag = shortEarTag(a.ear_tag)
  return a.name ? `${tag} ${a.name}` : tag
}

/** TVD-Nummer zerlegt für die Anzeige «4 Ziffern klein, 4 gross»: Schafe "9000" + "0130", Rinder "9000" + "0020" und
 * die Prüfziffer ("3", klein dahinter). Andere IDs (ausländische Tiere, unvollständige Nummern) lassen sich nicht
 * zerlegen: null, angezeigt wird dann die Nummer wie eingetragen. */
export function tvdParts(id: string | null | undefined): { head: string; tail: string; check: string } | null {
  const key = animalKey(id)
  if (!key) return null
  const sheep = /^CH(\d{4})(\d{4})$/.exec(key)
  if (sheep) return { head: sheep[1], tail: sheep[2], check: '' }
  const cattle = /^CH120(\d{4})(\d{4})(\d)$/.exec(key)
  if (cattle) return { head: cattle[1], tail: cattle[2], check: cattle[3] }
  return null
}

/** Ziffern der Ohrmarke wie auf der Marke, ohne Prüfziffer: bei Schafen und Rindern die 8 Ziffern ("90000130",
 * "90000020" aus CH120900000203), bei anderen IDs (ausländische Tiere, unvollständige Nummern) alle Ziffern. */
export function tagDigits(id: string | null | undefined): string {
  const p = tvdParts(id)
  return p ? p.head + p.tail : (id ?? '').replace(/\D/g, '')
}

/** Die vier grossen Ziffern der Marke: bei Schafen die letzten vier, bei Rindern die vier vor der Prüfziffer
 * ("0020" aus CH120900000203); bei anderen IDs die letzten vier Ziffern. */
export function bigDigits(id: string | null | undefined): string {
  return tvdParts(id)?.tail ?? (id ?? '').replace(/\D/g, '').slice(-4)
}

/** Endet die Ohrmarke auf die Eingabe `q` (Punkte und Leerzeichen zählen nicht)? Massgebend sind die Ziffern auf
 * der Marke ohne Prüfziffer: vier Ziffern meinen bei Rindern wie bei Schafen die grossen vier. Wer die Nummer samt
 * Prüfziffer tippt oder einfügt ("9000.0020.3", "120900000203"), trifft auch — aber erst ab 5 Ziffern, sonst träfe
 * «0203» neben dem Rind …0203 auch das Rind …0020.3. Mit Buchstaben ("CH…") zählt die ganze Nummer. */
export function earTagEndsWith(id: string | null | undefined, q: string): boolean {
  const t = q.replace(/[\s.]/g, '').toUpperCase()
  if (!id || !t) return false
  if (!/^\d+$/.test(t)) return id.replace(/[\s.]/g, '').toUpperCase().endsWith(t) || (animalKey(t) != null && animalKey(t) === animalKey(id))
  if (tagDigits(id).endsWith(t)) return true
  if (t.length <= 4) return false
  const all = id.replace(/\D/g, '')
  // Rinder: Ende samt Prüfziffer; sonst (Schafe in der Langform CH113…) nur die ganze Nummer wie gespeichert
  return tvdParts(id)?.check ? all.endsWith(t) : all === t
}

/** Tier als reiner Text (Meldungen, Auswahlfelder, Druck, Titel): «2212 · 9000.0130 Berta» — Laufnummer, falls
 * vorhanden, immer mit der TVD-Nummer; der Name zuletzt. Für die Anzeige auf Seiten: Komponente AnimalTag. */
export function animalText(a: { ear_tag?: string | null; lauf_nr?: string | null; name?: string | null }): string {
  const tag = shortEarTag(a.ear_tag)
  const nr = [a.lauf_nr?.trim() || null, tag || null].filter(Boolean).join(' · ')
  return [nr || null, a.name?.trim() || null].filter(Boolean).join(' ')
}

/** Lange Ohrmarke vom Gerät («CH» + 12 Ziffern, auch aus gespeicherten Datenpools) → Ohrmarke wie in der
 * App: bei Schafen «CH» + 8 Ziffern (Gerät liefert 4 Nullen davor bzw. die Langform «CH113…» mit Prüfziffer),
 * alles andere unverändert. Gegenstück zu agrident.py:reader_tag_candidates (Live-Lesungen). */
export function readerTagToEarTag(long: string): string {
  const padded = /^CH0000(\d{8})$/.exec(long)
  if (padded) return `CH${padded[1]}`
  const sheep = /^CH113(\d{8})\d$/.exec(long)
  if (sheep) return `CH${sheep[1]}`
  return long
}

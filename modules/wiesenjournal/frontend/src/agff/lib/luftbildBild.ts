// Luftbild-Ausschnitt laden und gerade gestellt als JPEG zeichnen (seit 0.55). Die Rechnung (Zoom, Kacheln, Abbildung) steckt in
// lib/luftbild.ts; hier nur das, was einen Browser braucht: Kacheln laden (CORS, damit die Leinwand nicht «verschmutzt» und der
// Service Worker sie speichern kann) und zeichnen. Die Kacheln kommen von swisstopo wie in der übrigen Karte; nichts wird hochgeladen.
import { PLAN_BILD } from './lagerPlan'
import { KACHEL_PX, bildMatrix, bildPlanen, kachelAdresse, type BildPlan, type LuftRechteck } from './luftbild'
import { swisstopoUrl } from './swisstopo'

export interface LuftbildErgebnis {
  /** JPEG als Daten-URL; null bei Fehler */
  bild: string | null
  /** klare Meldung, wenn das Bild fehlt */
  meldung: string | null
  plan: BildPlan
}

const KACHEL_FRIST_MS = 15000

function kachelLaden(url: string): Promise<HTMLImageElement | null> {
  return new Promise((ok) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const t = setTimeout(() => {
      img.src = ''
      ok(null)
    }, KACHEL_FRIST_MS)
    img.onload = () => {
      clearTimeout(t)
      ok(img)
    }
    img.onerror = () => {
      clearTimeout(t)
      ok(null)
    }
    img.src = url
  })
}

/**
 * Lädt die nötigen Kacheln (höchstens 6 gleichzeitig) und zeichnet den Ausschnitt um die Drehung gerade gestellt. Fehlt auch nur
 * eine Kachel (offline, Zeitüberschreitung), gibt es kein Bild und eine Meldung: ein Bild mit Löchern wäre irreführend.
 */
export async function luftbildZeichnen(r: LuftRechteck, fortschritt?: (geladen: number, von: number) => void): Promise<LuftbildErgebnis> {
  const plan = bildPlanen(r)
  const url = swisstopoUrl('swissimage')
  const geladen: { k: (typeof plan.kacheln)[number]; img: HTMLImageElement }[] = []
  let fehlen = 0
  let fertig = 0
  const warteschlange = [...plan.kacheln]
  const arbeiter = async () => {
    for (let k = warteschlange.shift(); k; k = warteschlange.shift()) {
      const img = await kachelLaden(kachelAdresse(url, k))
      if (img) geladen.push({ k, img })
      else fehlen++
      fortschritt?.(++fertig, plan.kacheln.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, plan.kacheln.length) }, arbeiter))
  if (fehlen > 0) {
    return {
      bild: null,
      plan,
      meldung: `Das Luftbild konnte nicht geladen werden: ${fehlen} von ${plan.kacheln.length} Kacheln fehlen (keine Verbindung?). Der Plan hat Grösse und Lage, aber kein Bild; zum Nachholen «Aus dem Luftbild …» wiederholen, sobald das Gerät online ist.`,
    }
  }
  const leinwand = document.createElement('canvas')
  leinwand.width = plan.w
  leinwand.height = plan.h
  const c = leinwand.getContext('2d')
  if (!c) return { bild: null, plan, meldung: 'Der Browser kann das Luftbild nicht zeichnen (keine Leinwand).' }
  c.fillStyle = '#e5e7eb'
  c.fillRect(0, 0, plan.w, plan.h)
  c.imageSmoothingEnabled = true
  c.imageSmoothingQuality = 'high'
  const [a, b, cc, d, e, f] = bildMatrix(r, plan.zoom, plan.w, plan.h)
  c.setTransform(a, b, cc, d, e, f)
  for (const { k, img } of geladen) c.drawImage(img, k.x * KACHEL_PX, k.y * KACHEL_PX, KACHEL_PX + 0.6, KACHEL_PX + 0.6) // 0,6 px Überlappung gegen Nähte
  c.setTransform(1, 0, 0, 1, 0, 0)
  try {
    return { bild: leinwand.toDataURL('image/jpeg', PLAN_BILD.qualitaet), plan, meldung: null }
  } catch {
    return { bild: null, plan, meldung: 'Das Luftbild konnte nicht gespeichert werden (die Leinwand ist gesperrt).' }
  }
}

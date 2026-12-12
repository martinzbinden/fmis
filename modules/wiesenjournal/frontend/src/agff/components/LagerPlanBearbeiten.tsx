// Grundriss bearbeiten (seit 0.54): eine Schicht über der Seite, wie die Karte (KartenSchicht): Eintrag im Verlauf, «✕ Zurück»,
// Escape und Browser-Zurück schliessen nur die Schicht; mit ungeänderten Daten sofort, sonst nach Rückfrage.
// Bedienung: Element antippen wählt es, ziehen verschiebt (Raster 0,1 m), Eckgriff zieht Boxen in der Grösse; auf leerer Fläche
// ziehen verschiebt die Ansicht (zwei Finger: zoomen und verschieben, Mausrad zoomt). «Box zeichnen» schaltet das Ziehen auf
// leerer Fläche zum Aufziehen einer Box um, damit es nicht mit dem Verschieben der Ansicht kollidiert; «Reihe ziehen» (seit 0.55)
// tut dasselbe für eine Linie, die mit Ballen (oder einem Siloschlauch, Fahrsilo) gefüllt wird. Es ist immer nur ein Modus aktiv,
// er wird angezeigt, und Escape (oder «Beenden») schaltet ihn ab.
// Pfeiltasten verschieben das gewählte Element (Umschalt: 1 m). Alles Rechnen steckt in lib/lagerPlan.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { db } from '../db/db'
import { ballenDetail } from '../lib/lagerHerkunft'
import { downscalePhoto } from '../lib/photo'
import {
  FLAECHE_MAX_M, FLAECHE_MIN_M, HOEHE_MAX_M, LINIEN_TYPEN, MASS_MIN_M, MAX_LAGEN, PLAN_BILD, PLAN_TYPEN, PLAN_TYP_LABEL, RASTER_M, RUNDBALLEN_D_KEY, behaelterVolumen, rundballenDurchmesser, vorgabeMasse, elementDrehen,
  elementDuplizieren, elementGroesse, elementHoehe, elementLagen, elementLoeschen, elementName as setzeName, elementNeu, elementPasst, elementRuecken, elementSchnitt,
  elementSuchen, elementVerschieben, fang, flaecheSetzen, hatLuftbild, istBallen, istBehaelter, istRund, lagerPlanSpeichern, linieBerechnen, linieEinzeln, planAusLuftbild, planBildSetzen, planGleich,
  planZaehlen, reiheEinfuegen, schnittReihenfolge, volumenText, zaehlText, zeileZuGross, type LagerPlan, type LagerPlanElement, type LagerPlanTyp, type LinienTyp, type PlanSchnitt, type Punkt,
} from '../lib/lagerPlan'
import type { Lagerort } from '../types'
import { Nummer, schnittBeschriftung, LuftbildVermerk } from './LagerGrundriss'
import { SchichtenEditor } from './SchichtenStapel'
import { BelueftungEditor } from './BelueftungBox'
import { behaelterSchichten, type SchichtKontext } from '../lib/lagerSchichten'
import LuftbildWahl, { type LuftbildAuswahl } from './LuftbildWahl'
import { NumFeld, fmtM, nz } from './NumFeld'
import { ANSICHT_EINGEPASST, Griff, PlanSvg, ZOOM_MAX, ZOOM_MIN, ansichtFuer, elementName, lageVon, nrVon, useGroesse, type Ansicht } from './LagerPlanSvg'

const UNDO_MAX = 60

function SchnittAuswahl({ wert, schnitte, nummern, onWahl, label, bekannt }: { wert: string | null; schnitte: PlanSchnitt[]; nummern: Map<string, number>; onWahl: (id: string | null) => void; label: string; bekannt: boolean }) {
  return (
    <label className="block min-w-0">
      <span className="mb-0.5 block text-sm font-medium text-gray-700">{label}</span>
      <select className="inp h-11 w-full text-base" aria-label={label} value={wert ?? ''} onChange={(e) => onWahl(e.target.value || null)}>
        <option value="">kein Schnitt</option>
        {schnitte.map((x) => (
          <option key={x.id} value={x.id}>
            {(nummern.get(x.id) ?? 0) + 1}. {schnittBeschriftung(x)}
          </option>
        ))}
        {wert && !bekannt && <option value={wert}>Schnitt nicht mehr eingelagert</option>}
      </select>
    </label>
  )
}

type Geste =
  | { typ: 'el'; id: string; sx: number; sy: number; x0: number; y0: number; vorher: LagerPlan; bewegt: boolean }
  | { typ: 'resize'; id: string; sx: number; sy: number; b0: number; t0: number; vorher: LagerPlan; bewegt: boolean }
  | { typ: 'pan'; sx: number; sy: number; a0: Ansicht; bewegt: boolean }
  | { typ: 'zeichnen'; mx: number; my: number }
  | { typ: 'linie'; von: Punkt }
  | { typ: 'pinch'; d0: number; k0: number; m: { x: number; y: number } }
  | { typ: 'nichts' }

/** Zahlenfeld für die freiwillige Höhe: leer = keine Höhe */
function HoeheFeld({ wert, onWert, label }: { wert: number | null; onWert: (v: number | null) => void; label: string }) {
  const [text, setText] = useState(wert == null ? '' : fmtM(wert))
  const [fokus, setFokus] = useState(false)
  useEffect(() => {
    if (!fokus) setText(wert == null ? '' : fmtM(wert))
  }, [wert, fokus])
  const gueltig = text.trim() === '' || (Number.isFinite(nz(text)) && nz(text) > 0 && nz(text) <= HOEHE_MAX_M)
  return (
    <label className="block">
      <span className="mb-0.5 block text-sm font-medium text-gray-700">{label}</span>
      <input
        className={`inp h-11 w-24 text-base ${gueltig ? '' : 'border-red-700'}`}
        inputMode="decimal"
        aria-label={label}
        aria-invalid={!gueltig}
        placeholder="–"
        value={text}
        onFocus={() => setFokus(true)}
        onBlur={() => setFokus(false)}
        onChange={(e) => {
          setText(e.target.value)
          if (e.target.value.trim() === '') onWert(null)
          else if (Number.isFinite(nz(e.target.value)) && nz(e.target.value) > 0 && nz(e.target.value) <= HOEHE_MAX_M) onWert(nz(e.target.value))
        }}
        data-testid="plan-hoehe"
      />
    </label>
  )
}

type Modus = 'aus' | 'box' | 'reihe'
type Blatt = null | 'reihe' | 'flaeche' | 'einfuegen' | 'linie' | 'gross'
const ART_KURZ: Record<LagerPlanTyp, string> = {
  rundballen: 'Ø 1,25 m',
  quaderballen: '2 × 1,2 m',
  box: '4 × 4 m',
  hochsilo: 'Ø 3,5 m',
  betonsilo: 'Ø 5 m',
  siloschlauch: '60 × 2,7 m',
  fahrsilo: '30 × 8 m',
}

export default function LagerPlanBearbeiten({ ort, start, startMeldung = null, schnitte, kontext, onClose }: { ort: Lagerort; start: LagerPlan; startMeldung?: string | null; schnitte: PlanSchnitt[]; kontext: SchichtKontext; onClose: () => void }) {
  const [plan, setPlan] = useState<LagerPlan>(start)
  // Rundballen-Durchmesser des Betriebs (Einstellung, seit 0.61) für neue Ballen
  const rundD = rundballenDurchmesser(db().getSetting<unknown>(RUNDBALLEN_D_KEY, null))
  const planRef = useRef(plan)
  planRef.current = plan
  const [undo, setUndo] = useState<LagerPlan[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [modus, setModus] = useState<Modus>('aus')
  const modusRef = useRef(modus)
  modusRef.current = modus
  const zeichnen = modus === 'box'
  const [blatt, setBlatt] = useState<Blatt>(null)
  const [linie, setLinie] = useState<{ von: Punkt; bis: Punkt } | null>(null)
  const [luft, setLuft] = useState(false)
  const luftRef = useRef(false)
  luftRef.current = luft
  const [luftNotiz, setLuftNotiz] = useState<string | null>(startMeldung)
  const [bildAn, setBildAn] = useState(true)
  const [gross, setGross] = useState<{ typ: LagerPlanTyp; b: number; t: number; flaeche: { breite_m: number; tiefe_m: number }; zuGross: boolean; verkleinert: { b: number; t: number } } | null>(null)
  const [ansicht, setAnsicht] = useState<Ansicht>(ANSICHT_EINGEPASST)
  const ansichtRef = useRef(ansicht)
  ansichtRef.current = ansicht
  const [vorschau, setVorschau] = useState<{ x: number; y: number; b: number; t: number } | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)
  const [frage, setFrage] = useState(false)
  const frageRef = useRef(false)
  frageRef.current = frage
  const [bildBusy, setBildBusy] = useState(false)
  const [flaecheText, setFlaecheText] = useState<string | null>(null)
  const [areaRef, g] = useGroesse<HTMLDivElement>()
  const svgRef = useRef<SVGSVGElement | null>(null)
  const geste = useRef<Geste>({ typ: 'nichts' })
  const zeiger = useRef(new Map<number, { x: number; y: number }>())
  const zuletzt = useRef<{ key: string; t: number } | null>(null)
  const erlaubt = useRef(false)
  const wurzel = useRef<HTMLDivElement>(null)

  // ein Plan, der noch nicht im Lagerort steht (neu angelegt, aus dem Luftbild), zählt als geändert
  const dirty = !planGleich(plan, start) || !planGleich(start, ort.plan ?? null)
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  const nummern = useMemo(() => new Map(schnittReihenfolge(plan, schnitte).map((id, i) => [id, i])), [plan, schnitte])
  const schnittMap = useMemo(() => new Map(schnitte.map((x) => [x.id, x])), [schnitte])
  const schnittText = useCallback((id: string) => schnittBeschriftung(schnittMap.get(id)), [schnittMap])
  const gewaehlt = elementSuchen(plan, sel)
  const lage = lageVon(g.w, g.h, plan, ansicht)
  const z = planZaehlen(plan)

  // ---------- Verlauf, Schliessen ----------

  useEffect(() => {
    let gepusht = false
    try {
      history.pushState({ ...(history.state ?? {}), planSchicht: true }, '')
      gepusht = true
    } catch {
      // ohne Verlaufseintrag: Zurück verlässt dann die Seite, die Schicht lässt sich trotzdem schliessen
    }
    const vorher = document.activeElement instanceof HTMLElement ? document.activeElement : null
    wurzel.current?.focus({ preventScroll: true })
    const pop = () => {
      if (luftRef.current) return // «Zurück» gilt der Luftbild-Karte
      if (dirtyRef.current && !erlaubt.current) {
        // Zurück mit ungespeicherten Änderungen: Eintrag wieder anlegen und fragen
        try {
          history.pushState({ ...(history.state ?? {}), planSchicht: true }, '')
        } catch {
          // egal
        }
        setFrage(true)
        return
      }
      onClose()
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || luftRef.current) return
      e.stopPropagation()
      e.preventDefault()
      if (frageRef.current) setFrage(false)
      else if (modusRef.current !== 'aus') modusBeenden()
      else zurueck()
    }
    window.addEventListener('popstate', pop)
    document.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('popstate', pop)
      document.removeEventListener('keydown', esc, true)
      if (vorher && document.contains(vorher)) vorher.focus({ preventScroll: true })
      void gepusht
    }
    // einmal beim Öffnen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function modusBeenden() {
    setModus('aus')
    setLinie(null)
    setVorschau(null)
    setBlatt((b) => (b === 'linie' ? null : b))
  }
  function modusWechseln(m: Modus) {
    if (modusRef.current === m) return modusBeenden()
    setLinie(null)
    setVorschau(null)
    setSel(null)
    setBlatt(null)
    setModus(m)
  }

  function schliessen() {
    erlaubt.current = true
    if (history.state?.planSchicht) history.back()
    else onClose()
  }
  function zurueck() {
    if (dirtyRef.current) setFrage(true)
    else schliessen()
  }

  function speichern() {
    setFehler(null)
    const r = lagerPlanSpeichern(db(), ort.id, planRef.current)
    if (!r.ok) {
      setFehler(r.meldung)
      return
    }
    schliessen()
  }

  // ---------- Ändern mit Rückgängig ----------

  /** Änderung übernehmen; mit `key` werden schnelle Folgen (Tippen, Pfeiltasten) zu einem Schritt zusammengefasst */
  function aendern(neu: LagerPlan, key?: string) {
    if (neu === planRef.current || planGleich(neu, planRef.current)) return // nichts geändert: kein leerer Rückgängig-Schritt
    const jetzt = Date.now()
    const zu = key && zuletzt.current && zuletzt.current.key === key && jetzt - zuletzt.current.t < 1200
    zuletzt.current = key ? { key, t: jetzt } : null
    const alt = planRef.current // der Updater läuft später: bis dahin ist planRef schon der neue Stand
    if (!zu) setUndo((u) => [...u.slice(-(UNDO_MAX - 1)), alt])
    planRef.current = neu
    setPlan(neu)
  }
  function rueckgaengig() {
    setUndo((u) => {
      if (!u.length) return u
      const p = u[u.length - 1]
      planRef.current = p
      setPlan(p)
      setSel((s) => (s && p.elemente.some((e) => e.id === s) ? s : null))
      return u.slice(0, -1)
    })
    zuletzt.current = null
  }
  const meldung = (t: string | null) => {
    setStatus(t)
  }
  useEffect(() => {
    if (!status) return
    const t = setTimeout(() => setStatus(null), 4500)
    return () => clearTimeout(t)
  }, [status])

  function einfuegen(typ: LagerPlanTyp, wie: 'pruefen' | 'vergroessern' | 'verkleinern' = 'pruefen') {
    let pl = planRef.current
    const pass = elementPasst(pl, typ, vorgabeMasse(typ, rundD))
    if (wie === 'pruefen' && !pass.passt) {
      setGross({ typ, ...pass })
      setBlatt('gross')
      return
    }
    let text = `${PLAN_TYP_LABEL[typ]} eingefügt.`
    let o: { b?: number; t?: number } = typ === 'rundballen' ? vorgabeMasse(typ, rundD) : {}
    if (wie === 'vergroessern') {
      pl = flaecheSetzen(pl, pass.flaeche.breite_m, pass.flaeche.tiefe_m).plan
      text = `Fläche auf ${fmtM(pass.flaeche.breite_m)} × ${fmtM(pass.flaeche.tiefe_m)} m vergrössert, ${PLAN_TYP_LABEL[typ]} eingefügt.${planRef.current.bild_quelle === 'swisstopo' ? ' Das Luftbild passt nicht mehr zur Fläche: «Aus dem Luftbild …» wiederholen.' : ''}`
    } else if (wie === 'verkleinern') {
      o = { b: pass.verkleinert.b, t: pass.verkleinert.t }
      text = `${PLAN_TYP_LABEL[typ]} auf ${fmtM(pass.verkleinert.b)} × ${fmtM(pass.verkleinert.t)} m verkleinert eingefügt (Vorgabe ${fmtM(pass.b)} × ${fmtM(pass.t)} m).`
    }
    const r = elementNeu(pl, typ, o)
    if (!r.id) return meldung('Mehr Elemente passen nicht auf den Plan.')
    aendern(r.plan)
    setSel(r.id)
    setModus('aus')
    setBlatt(null)
    setGross(null)
    meldung(text)
  }

  // ---------- Ansicht ----------

  function zoomUm(cx: number, cy: number, faktor: number) {
    const a = ansichtRef.current
    const l = lageVon(g.w, g.h, planRef.current, a)
    const mx = (cx - l.ox) / l.s
    const my = (cy - l.oy) / l.s
    setAnsicht(ansichtFuer(g.w, g.h, planRef.current, a.k * faktor, mx, my, cx, cy))
  }
  const zoomMitte = (f: number) => zoomUm(g.w / 2, g.h / 2, f)

  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const rad = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomUm(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15)
    }
    el.addEventListener('wheel', rad, { passive: false })
    return () => el.removeEventListener('wheel', rad)
  })

  // ---------- Zeigerereignisse ----------

  const punkt = (e: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const inMeter = (p: { x: number; y: number }) => {
    const l = lageVon(g.w, g.h, planRef.current, ansichtRef.current)
    return { x: (p.x - l.ox) / l.s, y: (p.y - l.oy) / l.s, s: l.s }
  }

  function runter(e: React.PointerEvent<SVGSVGElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    const p = punkt(e)
    zeiger.current.set(e.pointerId, p)
    try {
      svgRef.current?.setPointerCapture(e.pointerId)
    } catch {
      // egal
    }
    if (zeiger.current.size === 2) {
      beenden(false)
      const [a, b] = [...zeiger.current.values()]
      const mitte = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const m = inMeter(mitte)
      geste.current = { typ: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, k0: ansichtRef.current.k, m: { x: m.x, y: m.y } }
      return
    }
    if (zeiger.current.size > 2) return
    if (modus === 'reihe') {
      const m = inMeter(p)
      const von = { x: fang(Math.min(Math.max(m.x, 0), planRef.current.breite_m)), y: fang(Math.min(Math.max(m.y, 0), planRef.current.tiefe_m)) }
      geste.current = { typ: 'linie', von }
      setLinie({ von, bis: von })
      setBlatt(null)
      setSel(null)
      return
    }
    const ziel = (e.target as Element).closest('[data-griff],[data-el]') as HTMLElement | null
    const pl = planRef.current
    if (ziel?.dataset.griff) {
      const el = elementSuchen(pl, ziel.dataset.griff)
      if (el) geste.current = { typ: 'resize', id: el.id, sx: p.x, sy: p.y, b0: el.b, t0: el.t, vorher: pl, bewegt: false }
      return
    }
    if (ziel?.dataset.el) {
      const el = elementSuchen(pl, ziel.dataset.el)
      if (el) {
        setSel(el.id)
        setBlatt((b) => (b === 'flaeche' || b === 'reihe' ? null : b))
        geste.current = { typ: 'el', id: el.id, sx: p.x, sy: p.y, x0: el.x, y0: el.y, vorher: pl, bewegt: false }
      }
      return
    }
    if (zeichnen) {
      const m = inMeter(p)
      geste.current = { typ: 'zeichnen', mx: fang(Math.min(Math.max(m.x, 0), pl.breite_m)), my: fang(Math.min(Math.max(m.y, 0), pl.tiefe_m)) }
      setVorschau({ x: geste.current.mx, y: geste.current.my, b: 0, t: 0 })
      return
    }
    geste.current = { typ: 'pan', sx: p.x, sy: p.y, a0: ansichtRef.current, bewegt: false }
  }

  function bewegt(e: React.PointerEvent<SVGSVGElement>) {
    if (!zeiger.current.has(e.pointerId)) return
    const p = punkt(e)
    zeiger.current.set(e.pointerId, p)
    const ge = geste.current
    const pl = planRef.current
    if (ge.typ === 'pinch' && zeiger.current.size >= 2) {
      const [a, b] = [...zeiger.current.values()]
      const mitte = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1
      setAnsicht(ansichtFuer(g.w, g.h, pl, ge.k0 * (d / ge.d0), ge.m.x, ge.m.y, mitte.x, mitte.y))
      return
    }
    if (ge.typ === 'el' || ge.typ === 'resize') {
      if (!ge.bewegt && Math.hypot(p.x - ge.sx, p.y - ge.sy) < 4) return
      ge.bewegt = true
      const s = lageVon(g.w, g.h, pl, ansichtRef.current).s
      const dx = (p.x - ge.sx) / s
      const dy = (p.y - ge.sy) / s
      if (ge.typ === 'el') {
        const neu = elementVerschieben(ge.vorher, ge.id, ge.x0 + dx, ge.y0 + dy)
        planRef.current = neu
        setPlan(neu)
      } else {
        const el = elementSuchen(ge.vorher, ge.id)!
        const ecke = (v: number, max: number) => Math.min(fang(v), max)
        const b = ecke(el.x + ge.b0 + dx, ge.vorher.breite_m) - el.x
        const t = ecke(el.y + ge.t0 + dy, ge.vorher.tiefe_m) - el.y
        const neu = elementGroesse(ge.vorher, ge.id, Math.max(MASS_MIN_M, b), Math.max(MASS_MIN_M, t))
        planRef.current = neu
        setPlan(neu)
      }
      return
    }
    if (ge.typ === 'pan') {
      if (!ge.bewegt && Math.hypot(p.x - ge.sx, p.y - ge.sy) < 4) return
      ge.bewegt = true
      setAnsicht({ ...ge.a0, px: ge.a0.px + (p.x - ge.sx), py: ge.a0.py + (p.y - ge.sy) })
      return
    }
    if (ge.typ === 'linie') {
      const m = inMeter(p)
      setLinie({ von: ge.von, bis: { x: fang(Math.min(Math.max(m.x, 0), pl.breite_m)), y: fang(Math.min(Math.max(m.y, 0), pl.tiefe_m)) } })
      return
    }
    if (ge.typ === 'zeichnen') {
      const m = inMeter(p)
      const x1 = fang(Math.min(Math.max(m.x, 0), pl.breite_m))
      const y1 = fang(Math.min(Math.max(m.y, 0), pl.tiefe_m))
      setVorschau({ x: Math.min(ge.mx, x1), y: Math.min(ge.my, y1), b: Math.abs(x1 - ge.mx), t: Math.abs(y1 - ge.my) })
    }
  }

  /** Geste abschliessen; `abheben`: der Finger ist wirklich weg (sonst nur Wechsel zu zwei Fingern) */
  function beenden(abheben: boolean) {
    const ge = geste.current
    if ((ge.typ === 'el' || ge.typ === 'resize') && ge.bewegt && !planGleich(ge.vorher, planRef.current)) setUndo((u) => [...u.slice(-(UNDO_MAX - 1)), ge.vorher])
    if (ge.typ === 'pan' && !ge.bewegt && abheben) setSel(null)
    if (ge.typ === 'linie') {
      if (abheben && linie && Math.hypot(linie.bis.x - linie.von.x, linie.bis.y - linie.von.y) >= 0.3) setBlatt('linie')
      else {
        setLinie(null)
        if (abheben) meldung('Zu kurz: ziehe eine längere Linie.')
      }
    }
    if (ge.typ === 'zeichnen') {
      if (abheben && vorschau && vorschau.b >= MASS_MIN_M && vorschau.t >= MASS_MIN_M) {
        const r = elementNeu(planRef.current, 'box', { x: vorschau.x, y: vorschau.y, b: vorschau.b, t: vorschau.t })
        if (r.id) {
          aendern(r.plan)
          setSel(r.id)
          setModus('aus')
          meldung('Box gezeichnet.')
        }
      } else if (abheben) meldung('Zu klein: ziehe die Box grösser auf.')
      setVorschau(null)
    }
    geste.current = { typ: 'nichts' }
  }

  function hoch(e: React.PointerEvent<SVGSVGElement>) {
    if (!zeiger.current.has(e.pointerId)) return
    zeiger.current.delete(e.pointerId)
    try {
      svgRef.current?.releasePointerCapture(e.pointerId)
    } catch {
      // egal
    }
    if (geste.current.typ === 'pinch') {
      if (zeiger.current.size < 2) geste.current = { typ: 'nichts' }
      return
    }
    beenden(e.type !== 'pointercancel')
  }

  // ---------- Tastatur ----------

  function taste(e: React.KeyboardEvent) {
    const t = e.target as HTMLElement
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) || !sel) return
    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (!dx && !dy) return
    e.preventDefault()
    const st = e.shiftKey ? 1 : RASTER_M
    aendern(elementRuecken(planRef.current, sel, dx * st, dy * st), `pfeil-${sel}`)
  }

  // ---------- Bearbeiten des gewählten Elements ----------

  const el = gewaehlt
  const mit = (f: (p: LagerPlan, id: string) => LagerPlan, key?: string) => {
    if (el) aendern(f(planRef.current, el.id), key)
  }

  function loeschen() {
    if (!el) return
    aendern(elementLoeschen(planRef.current, el.id))
    setSel(null)
    meldung(`${PLAN_TYP_LABEL[el.typ]} gelöscht (Rückgängig holt es zurück).`)
  }
  function duplizieren() {
    if (!el) return
    const r = elementDuplizieren(planRef.current, el.id)
    if (!r.id) return meldung('Mehr Elemente passen nicht auf den Plan.')
    aendern(r.plan)
    setSel(r.id)
  }

  // ---------- Reihe einfügen ----------

  const [rTyp, setRTyp] = useState<LagerPlanTyp>('rundballen')
  const [rAnzahl, setRAnzahl] = useState('6')
  const [rReihen, setRReihen] = useState('1')
  const [rLagen, setRLagen] = useState('1')
  const [rSchnitt, setRSchnitt] = useState<string | null>(null)
  const [rB, setRB] = useState(String(rundD).replace('.', ','))
  const [rT, setRT] = useState(String(rundD).replace('.', ','))
  const [rMeldung, setRMeldung] = useState<string | null>(null)
  const ganzzahl = (v: string, min: number, max: number) => /^\d+$/.test(v.trim()) && Number(v) >= min && Number(v) <= max
  const rOk = ganzzahl(rAnzahl, 1, 100) && ganzzahl(rReihen, 1, 100) && ganzzahl(rLagen, 1, MAX_LAGEN) && nz(rB) >= MASS_MIN_M && (rTyp === 'rundballen' || nz(rT) >= MASS_MIN_M)
  function typWaehlen(t: LagerPlanTyp) {
    setRTyp(t)
    setRB(String(vorgabeMasse(t, rundD).b).replace('.', ','))
    setRT(String(vorgabeMasse(t, rundD).t).replace('.', ','))
  }
  function reiheMachen() {
    if (!rOk) return
    const r = reiheEinfuegen(planRef.current, { typ: rTyp, anzahl: Number(rAnzahl), reihen: Number(rReihen), lagen: Number(rLagen), b: nz(rB), t: rTyp === 'rundballen' ? nz(rB) : nz(rT), schnitt: rSchnitt })
    if (r.eingefuegt > 0) aendern(r.plan)
    const text = r.meldung ?? `${r.eingefuegt} ${PLAN_TYP_LABEL[rTyp]} eingefügt.`
    setRMeldung(text)
    meldung(text)
    if (r.eingefuegt > 0 && r.passt) setBlatt(null)
  }

  // ---------- Reihe entlang einer Linie ----------

  const [lTyp, setLTyp] = useState<LinienTyp>('rundballen')
  const [lB, setLB] = useState(String(rundD).replace('.', ','))
  const [lT, setLT] = useState(String(rundD).replace('.', ','))
  const [lReihen, setLReihen] = useState('1')
  const [lLagen, setLLagen] = useState('1')
  const [lSchnitt, setLSchnitt] = useState<string | null>(null)
  const lOk = ganzzahl(lReihen, 1, 100) && ganzzahl(lLagen, 1, MAX_LAGEN) && nz(lB) >= MASS_MIN_M && (istRund(lTyp) || nz(lT) >= MASS_MIN_M)
  function linienTypWaehlen(t: LinienTyp) {
    setLTyp(t)
    setLB(String(vorgabeMasse(t, rundD).b).replace('.', ','))
    setLT(String(vorgabeMasse(t, rundD).t).replace('.', ','))
  }
  const linieErg = useMemo(() => {
    if (!linie || blatt !== 'linie' || !lOk) return null
    return linieBerechnen(plan, { typ: lTyp, von: linie.von, bis: linie.bis, b: nz(lB), t: istRund(lTyp) ? nz(lB) : nz(lT), reihen: Number(lReihen), lagen: Number(lLagen), schnitt: istBallen(lTyp) ? lSchnitt : null })
  }, [linie, blatt, lOk, plan, lTyp, lB, lT, lReihen, lLagen, lSchnitt])
  function linieEinfuegen() {
    if (!linieErg || linieErg.eingefuegt === 0) return
    aendern(linieErg.plan) // ein Schritt: «Rückgängig» nimmt die ganze Reihe zurück
    setSel(linieErg.ids.length === 1 ? linieErg.ids[0] : null)
    modusBeenden()
    setBlatt(null)
    meldung([`${linieErg.text}${linieErg.weggelassen ? '' : ' eingefügt'}.`, ...linieErg.hinweise].join(' '))
  }

  // ---------- Luftbild ----------

  const lageRechteck = plan.lage ? { e: plan.lage.e, n: plan.lage.n, b: plan.breite_m, t: plan.tiefe_m, grad: plan.lage.drehung_grad } : null
  function luftUebernommen(r: LuftbildAuswahl) {
    setLuft(false)
    const { plan: neu, geschoben } = planAusLuftbild(planRef.current, r)
    const gr = zeileZuGross({ ...ort, plan: neu })
    if (gr) {
      setFehler(gr)
      return
    }
    setFehler(null)
    aendern(neu)
    setAnsicht(ANSICHT_EINGEPASST)
    setBildAn(true)
    const teile = [
      r.bild ? `Fläche ${fmtM(r.breite_m)} × ${fmtM(r.tiefe_m)} m und Luftbild übernommen.` : `Fläche ${fmtM(r.breite_m)} × ${fmtM(r.tiefe_m)} m und Lage übernommen, aber ohne Luftbild.`,
      r.meldung,
      geschoben ? 'Elemente ausserhalb wurden in die Fläche geschoben.' : null,
      r.ohneStandort && !ort.geometry ? 'Der Lagerort hat noch keinen Standort: beim Speichern wird der Mittelpunkt des Rechtecks zum Standort.' : null,
    ].filter(Boolean)
    setLuftNotiz(teile.join(' '))
  }

  // ---------- Fläche ----------

  function flaecheAendern(breite: number, tiefe: number) {
    const pl = planRef.current
    const b = Math.min(Math.max(Math.round(breite * 100) / 100, FLAECHE_MIN_M), FLAECHE_MAX_M)
    const t = Math.min(Math.max(Math.round(tiefe * 100) / 100, FLAECHE_MIN_M), FLAECHE_MAX_M)
    // Elemente zurück in die Fläche; geprüft und bereinigt wie beim Laden
    const { plan: neu, geschoben: bewegt } = flaecheSetzen(pl, b, t)
    aendern(neu, 'flaeche')
    const luftAlt = pl.bild_quelle === 'swisstopo' && (b !== pl.breite_m || t !== pl.tiefe_m)
    setFlaecheText([bewegt ? 'Elemente ausserhalb wurden in die Fläche geschoben.' : null, luftAlt ? 'Das Luftbild wird auf die neue Fläche gestreckt und passt dann nicht mehr: «Aus dem Luftbild …» wiederholen.' : null].filter(Boolean).join(' ') || null)
  }
  async function bildWaehlen(f: File | undefined) {
    if (!f) return
    setBildBusy(true)
    setFehler(null)
    try {
      const bild = await downscalePhoto(f, PLAN_BILD.max, PLAN_BILD.qualitaet)
      const gross = zeileZuGross({ ...ort, plan: { ...planRef.current, bild } })
      if (gross) setFehler(gross)
      else aendern(planBildSetzen(planRef.current, bild))
    } catch (x) {
      setFehler(x instanceof Error ? x.message : String(x))
    } finally {
      setBildBusy(false)
    }
  }

  // ---------- Darstellung ----------

  const bekannt = !!el?.schnitt && schnittMap.has(el.schnitt)
  const brText = el ? (istRund(el.typ) ? 'Durchmesser (m)' : 'Breite (m)') : ''

  const griff = el && el.typ === 'box' ? (
    <Griff cx={lage.ox + (el.x + el.b) * lage.s} cy={lage.oy + (el.y + el.t) * lage.s} data-griff={el.id} aria-hidden="true" />
  ) : null
  const linieZeichnung = linie && (
    <g pointerEvents="none" data-testid="plan-linie-zeichnung">
      {linieErg && (
        <g opacity={0.55}>
          {linieErg.elemente.map((e) => {
            const x = lage.ox + e.x * lage.s
            const y = lage.oy + e.y * lage.s
            const w = e.b * lage.s
            const h = e.t * lage.s
            return istRund(e.typ) ? (
              <circle key={e.id} cx={x + w / 2} cy={y + h / 2} r={w / 2} fill="#fbbf24" stroke="#92400e" strokeWidth={1.5} />
            ) : (
              <rect key={e.id} x={x} y={y} width={w} height={h} rx={e.typ === 'siloschlauch' ? Math.min(w, h) / 2 : 2} fill="#fbbf24" stroke="#92400e" strokeWidth={1.5} />
            )
          })}
        </g>
      )}
      <line x1={lage.ox + linie.von.x * lage.s} y1={lage.oy + linie.von.y * lage.s} x2={lage.ox + linie.bis.x * lage.s} y2={lage.oy + linie.bis.y * lage.s} stroke="#fff" strokeWidth={6} strokeLinecap="round" />
      <line x1={lage.ox + linie.von.x * lage.s} y1={lage.oy + linie.von.y * lage.s} x2={lage.ox + linie.bis.x * lage.s} y2={lage.oy + linie.bis.y * lage.s} stroke="#b45309" strokeWidth={3} strokeLinecap="round" strokeDasharray={linieErg?.eingerastet ? '1 7' : undefined} />
      {linieErg?.eingerastet && (
        <line x1={lage.ox + linieErg.linie.von.x * lage.s} y1={lage.oy + linieErg.linie.von.y * lage.s} x2={lage.ox + linieErg.linie.bis.x * lage.s} y2={lage.oy + linieErg.linie.bis.y * lage.s} stroke="#b45309" strokeWidth={3} strokeLinecap="round" />
      )}
      <circle cx={lage.ox + linie.von.x * lage.s} cy={lage.oy + linie.von.y * lage.s} r={6} fill="#b45309" stroke="#fff" strokeWidth={2} />
      <circle cx={lage.ox + linie.bis.x * lage.s} cy={lage.oy + linie.bis.y * lage.s} r={6} fill="#b45309" stroke="#fff" strokeWidth={2} />
    </g>
  )
  const vorschauZeichnung = vorschau && (
    <rect x={lage.ox + vorschau.x * lage.s} y={lage.oy + vorschau.y * lage.s} width={vorschau.b * lage.s} height={vorschau.t * lage.s} fill="#93c5fd" fillOpacity={0.4} stroke="#1d4ed8" strokeWidth={2} strokeDasharray="6 3" pointerEvents="none" />
  )

  return (
    <div
      ref={wurzel}
      role="dialog"
      aria-modal="true"
      aria-label={`Grundriss ${ort.name}`}
      tabIndex={-1}
      data-testid="plan-schicht"
      onKeyDown={taste}
      className="fixed inset-0 z-[3000] !m-0 flex h-[100dvh] flex-col bg-white outline-none"
    >
      <div className="flex items-center gap-2 border-b bg-white px-2 pb-2 pt-[calc(env(safe-area-inset-top,0px)+0.5rem)]">
        <button type="button" className="btn min-h-12 shrink-0 px-3 text-base" onClick={zurueck} data-testid="plan-zurueck">
          ✕ Zurück
        </button>
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-gray-800 max-sm:sr-only">
          <span className="sr-only">Grundriss </span>
          {ort.name}
        </h2>
        <button type="button" className="btn ml-auto min-h-12 shrink-0 px-3 sm:ml-0" disabled={undo.length === 0} onClick={rueckgaengig} data-testid="plan-rueckgaengig">
          Rückgängig
        </button>
        <button type="button" className="btn-primary min-h-12 shrink-0 px-4 text-base" onClick={speichern} data-testid="plan-speichern">
          Speichern
        </button>
      </div>
      {fehler && (
        <p role="alert" className="border-b bg-red-50 px-3 py-2 text-sm text-red-900" data-testid="plan-fehler">
          {fehler}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5 border-b bg-gray-50 px-2 py-1.5" role="toolbar" aria-label="Einfügen">
        <button type="button" className="btn px-3" aria-expanded={blatt === 'einfuegen'} onClick={() => setBlatt(blatt === 'einfuegen' ? null : 'einfuegen')} data-testid="plan-einfuegen">
          ＋ Einfügen …
        </button>
        <button type="button" className="btn px-3" aria-expanded={blatt === 'reihe'} onClick={() => setBlatt(blatt === 'reihe' ? null : 'reihe')} data-testid="plan-reihe">
          Reihe einfügen …
        </button>
        <button type="button" className={`btn px-3 ${zeichnen ? 'ring-2 ring-brand-700' : ''}`} aria-pressed={zeichnen} onClick={() => modusWechseln('box')} data-testid="plan-zeichnen">
          Box zeichnen
        </button>
        <button type="button" className={`btn px-3 ${modus === 'reihe' ? 'ring-2 ring-brand-700' : ''}`} aria-pressed={modus === 'reihe'} onClick={() => modusWechseln('reihe')} data-testid="plan-linie">
          Reihe ziehen
        </button>
        <button type="button" className="btn px-3" aria-expanded={blatt === 'flaeche'} onClick={() => setBlatt(blatt === 'flaeche' ? null : 'flaeche')} data-testid="plan-flaeche">
          Fläche
        </button>
      </div>
      {luftNotiz && (
        <div className="flex items-start gap-2 border-b bg-amber-50 px-3 py-1.5 text-sm text-amber-900" role="status" data-testid="plan-luftbild-meldung">
          <p className="min-w-0 flex-1">{luftNotiz}</p>
          <button type="button" className="btn min-h-11 shrink-0 px-3" onClick={() => setLuftNotiz(null)}>
            OK
          </button>
        </div>
      )}
      <div ref={areaRef} className="relative min-h-[180px] flex-1 overflow-hidden bg-gray-100" data-testid="plan-flaeche-bereich">
        {g.w > 0 && (
          <PlanSvg
            plan={plan}
            bildAn={bildAn}
            nummern={nummern}
            w={g.w}
            h={g.h}
            lage={lage}
            gewaehlt={sel}
            schnittText={schnittText}
            detail={(e) => ballenDetail(db(), e)}
            svgRef={svgRef}
            bedienbar
            titel={`Grundriss ${ort.name}, ${zaehlText(z)}`}
            svgProps={{ onPointerDown: runter, onPointerMove: bewegt, onPointerUp: hoch, onPointerCancel: hoch, style: { touchAction: 'none', cursor: modus !== 'aus' ? 'crosshair' : 'default', userSelect: 'none' } }}
            oben={
              <>
                {vorschauZeichnung}
                {linieZeichnung}
                {griff}
              </>
            }
          />
        )}
        <div className="absolute right-2 top-2 flex flex-col gap-1.5">
          <button type="button" className="btn h-11 w-11 bg-white/95 p-0 text-xl" aria-label="Vergrössern" onClick={() => zoomMitte(1.3)} disabled={ansicht.k >= ZOOM_MAX} data-testid="plan-zoom-plus">
            ＋
          </button>
          <button type="button" className="btn h-11 w-11 bg-white/95 p-0 text-xl" aria-label="Verkleinern" onClick={() => zoomMitte(1 / 1.3)} disabled={ansicht.k <= ZOOM_MIN} data-testid="plan-zoom-minus">
            −
          </button>
          <button type="button" className="btn h-11 w-11 bg-white/95 p-0 text-xl" aria-label="Ansicht einpassen" onClick={() => setAnsicht(ANSICHT_EINGEPASST)} data-testid="plan-einpassen">
            ⤢
          </button>
        </div>
        {modus !== 'aus' && (
          <div className="pointer-events-none absolute left-2 top-2 flex max-w-[calc(100%-4.5rem)] items-center gap-2 rounded bg-brand-700 py-0.5 pl-2 pr-0.5 text-sm text-white" data-testid="plan-modus">
            <span>{modus === 'box' ? 'Box zeichnen: auf der Fläche ziehen' : 'Reihe ziehen: Linie auf der Fläche ziehen (Esc beendet)'}</span>
            <button type="button" className="pointer-events-auto min-h-11 shrink-0 rounded bg-white/20 px-3 font-semibold" onClick={modusBeenden} data-testid="plan-modus-ende">
              Beenden
            </button>
          </div>
        )}
        {status && (
          <p role="status" className="absolute bottom-0.5 right-2 max-w-[62%] rounded bg-gray-900/90 px-2 py-1 text-sm leading-tight text-white" data-testid="plan-status">
            {status}
          </p>
        )}
      </div>
      {hatLuftbild(plan) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t bg-white px-3 py-1 text-sm" data-testid="plan-luftbild-leiste">
          <button type="button" className="btn min-h-11 shrink-0 px-3" aria-pressed={bildAn} onClick={() => setBildAn(!bildAn)} data-testid="plan-luftbild-schalter">
            Luftbild ein/aus
          </button>
          <LuftbildVermerk />
        </div>
      )}
      <div className="max-h-[46dvh] shrink-0 overflow-y-auto border-t bg-white px-3 pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+0.5rem)]" data-testid="plan-blatt">
        {blatt === 'einfuegen' ? (
          <div className="space-y-2 text-sm" data-testid="plan-einfuegen-blatt">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-gray-800">Einfügen</h3>
              <button type="button" className="btn px-3" onClick={() => setBlatt(null)}>
                Schliessen
              </button>
            </div>
            {[
              ['Ballen', ['rundballen', 'quaderballen']],
              ['Behälter (mit Name, Höhe, Volumen)', ['box', 'hochsilo', 'betonsilo', 'siloschlauch', 'fahrsilo']],
            ].map(([titel, typen]) => (
              <div key={titel as string}>
                <p className="mb-1 font-medium text-gray-700">{titel as string}</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {PLAN_TYPEN.filter((t) => (typen as string[]).includes(t)).map((t) => (
                    <button key={t} type="button" className="btn min-h-12 flex-col items-start justify-center px-3 py-1 text-left leading-tight" onClick={() => einfuegen(t)} data-testid={`plan-neu-${t}`}>
                      <span className="font-semibold">{PLAN_TYP_LABEL[t]}</span>
                      <span className="text-sm font-normal text-gray-600">{t === 'rundballen' ? `Ø ${fmtM(rundD)} m` : ART_KURZ[t]}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <p className="text-gray-600">Vorgabemasse sind eine Annahme (zu prüfen); je Element änderbar.</p>
          </div>
        ) : blatt === 'gross' && gross ? (
          <div className="space-y-2 text-sm" data-testid="plan-gross-blatt" role="alert">
            <h3 className="font-semibold text-gray-800">{PLAN_TYP_LABEL[gross.typ]} passt nicht in die Fläche</h3>
            <p className="text-gray-700">
              {PLAN_TYP_LABEL[gross.typ]} {fmtM(gross.b)} × {fmtM(gross.t)} m ist grösser als die Fläche ({fmtM(plan.breite_m)} × {fmtM(plan.tiefe_m)} m). Es wird nichts gestaucht: wähle, was geschehen soll.
            </p>
            <div className="flex flex-wrap gap-2">
              {!gross.zuGross && (
                <button type="button" className="btn-primary min-h-12 px-4 text-base" onClick={() => einfuegen(gross.typ, 'vergroessern')} data-testid="plan-gross-flaeche">
                  Fläche vergrössern auf {fmtM(gross.flaeche.breite_m)} × {fmtM(gross.flaeche.tiefe_m)} m
                </button>
              )}
              <button type="button" className="btn min-h-12 px-4 text-base" onClick={() => einfuegen(gross.typ, 'verkleinern')} data-testid="plan-gross-klein">
                Element auf {fmtM(gross.verkleinert.b)} × {fmtM(gross.verkleinert.t)} m verkleinern
              </button>
              <button type="button" className="btn min-h-12 px-4 text-base" onClick={() => { setGross(null); setBlatt(null) }}>
                Abbrechen
              </button>
            </div>
            {gross.zuGross && <p className="text-amber-900">Die Fläche kann höchstens {FLAECHE_MAX_M} m lang sein.</p>}
            {plan.bild_quelle === 'swisstopo' && <p className="text-gray-600">Ein grösseres Feld passt nicht mehr zum Luftbild: «Aus dem Luftbild …» danach wiederholen.</p>}
          </div>
        ) : blatt === 'linie' && linie ? (
          <div className="space-y-2 text-sm" data-testid="plan-linie-blatt">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-gray-800">Reihe entlang der Linie</h3>
              <span className="flex gap-2">
                <button type="button" className="btn-primary px-4" disabled={!linieErg || linieErg.eingefuegt === 0} onClick={linieEinfuegen} data-testid="plan-linie-los">
                  Einfügen
                </button>
                <button type="button" className="btn px-3" onClick={() => { setLinie(null); setBlatt(null) }} data-testid="plan-linie-abbruch">
                  Verwerfen
                </button>
              </span>
            </div>
            <p className="rounded bg-gray-100 p-2 text-base font-semibold text-gray-900" data-testid="plan-linie-zahl" role="status">
              {linieErg ? linieErg.text : 'Masse prüfen'}
            </p>
            {linieErg?.hinweise.map((h) => (
              <p key={h} className="rounded bg-amber-50 p-2 text-amber-900" data-testid="plan-linie-hinweis">
                {h}
              </p>
            ))}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Art entlang der Linie">
              {LINIEN_TYPEN.map((t) => (
                <button key={t} type="button" aria-pressed={lTyp === t} className={`chip ${lTyp === t ? 'chip-on' : 'chip-off'} min-h-11 px-4 text-sm`} onClick={() => linienTypWaehlen(t)} data-testid={`plan-linie-typ-${t}`}>
                  {PLAN_TYP_LABEL[t]}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              {!linieEinzeln(lTyp) && (
                <label className="block">
                  <span className="mb-0.5 block font-medium text-gray-700">{lTyp === 'rundballen' ? 'Durchmesser (m)' : 'Länge in Linienrichtung (m)'}</span>
                  <input className="inp h-11 w-24 text-base" inputMode="decimal" aria-label="Mass der Ballen in Linienrichtung" value={lB} onChange={(e) => setLB(e.target.value)} />
                </label>
              )}
              {!istRund(lTyp) && (
                <label className="block">
                  <span className="mb-0.5 block font-medium text-gray-700">{lTyp === 'quaderballen' ? 'Breite quer (m)' : lTyp === 'siloschlauch' ? 'Durchmesser (m)' : 'Breite (m)'}</span>
                  <input className="inp h-11 w-24 text-base" inputMode="decimal" aria-label="Mass quer zur Linie" value={lT} onChange={(e) => setLT(e.target.value)} />
                </label>
              )}
              {istBallen(lTyp) && (
                <>
                  <label className="block">
                    <span className="mb-0.5 block font-medium text-gray-700">Reihen</span>
                    <input className="inp h-11 w-20 text-base" inputMode="numeric" aria-label="Reihen nebeneinander" value={lReihen} onChange={(e) => setLReihen(e.target.value)} />
                  </label>
                  <label className="block">
                    <span className="mb-0.5 block font-medium text-gray-700">Lagen</span>
                    <input className="inp h-11 w-20 text-base" inputMode="numeric" aria-label="Lagen der Reihe" value={lLagen} onChange={(e) => setLLagen(e.target.value)} />
                  </label>
                </>
              )}
            </div>
            {istBallen(lTyp) && <SchnittAuswahl wert={lSchnitt} schnitte={schnitte} nummern={nummern} onWahl={setLSchnitt} label="Schnitt der Reihe" bekannt />}
            <p className="text-gray-600">
              {linieEinzeln(lTyp)
                ? 'Die Linie gibt die Länge vor: es entsteht ein Element entlang der Linie (nur waagrecht oder senkrecht). Schnitte, Name und Höhe stellst du danach ein.'
                : 'Die Linie ist die Mittellinie der ersten Reihe; weitere Reihen liegen rechtwinklig rechts davon (in Zeichenrichtung). Anzahl = Länge ÷ Mass, gerundet.'}{' '}
              Vorgabemasse sind eine Annahme (zu prüfen).
            </p>
          </div>
        ) : blatt === 'reihe' ? (
          <div className="space-y-2 text-sm" data-testid="plan-reihe-blatt">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-gray-800">Reihe einfügen</h3>
              <span className="flex gap-2">
                <button type="button" className="btn-primary px-4" disabled={!rOk} onClick={reiheMachen} data-testid="plan-reihe-los">
                  Einfügen
                </button>
                <button type="button" className="btn px-3" onClick={() => setBlatt(null)}>
                  Schliessen
                </button>
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Typ der Reihe">
              {PLAN_TYPEN.map((t) => (
                <button key={t} type="button" aria-pressed={rTyp === t} className={`chip ${rTyp === t ? 'chip-on' : 'chip-off'} min-h-11 px-4 text-sm`} onClick={() => typWaehlen(t)}>
                  {PLAN_TYP_LABEL[t]}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="block">
                <span className="mb-0.5 block font-medium text-gray-700">Je Reihe</span>
                <input className="inp h-11 w-20 text-base" inputMode="numeric" aria-label="Anzahl in der Reihe" value={rAnzahl} onChange={(e) => setRAnzahl(e.target.value)} />
              </label>
              <label className="block">
                <span className="mb-0.5 block font-medium text-gray-700">Reihen</span>
                <input className="inp h-11 w-20 text-base" inputMode="numeric" aria-label="Anzahl Reihen" value={rReihen} onChange={(e) => setRReihen(e.target.value)} />
              </label>
              {rTyp !== 'box' && (
                <label className="block">
                  <span className="mb-0.5 block font-medium text-gray-700">Lagen</span>
                  <input className="inp h-11 w-20 text-base" inputMode="numeric" aria-label="Lagen je Stelle" value={rLagen} onChange={(e) => setRLagen(e.target.value)} />
                </label>
              )}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="block">
                <span className="mb-0.5 block font-medium text-gray-700">{rTyp === 'rundballen' ? 'Durchmesser (m)' : 'Breite (m)'}</span>
                <input className="inp h-11 w-24 text-base" inputMode="decimal" aria-label="Masse Breite der Reihe" value={rB} onChange={(e) => setRB(e.target.value)} />
              </label>
              {rTyp !== 'rundballen' && (
                <label className="block">
                  <span className="mb-0.5 block font-medium text-gray-700">Tiefe (m)</span>
                  <input className="inp h-11 w-24 text-base" inputMode="decimal" aria-label="Masse Tiefe der Reihe" value={rT} onChange={(e) => setRT(e.target.value)} />
                </label>
              )}
            </div>
            <SchnittAuswahl wert={rSchnitt} schnitte={schnitte} nummern={nummern} onWahl={setRSchnitt} label="Schnitt der Reihe" bekannt />
            <p className="text-gray-600">Vorgabemasse sind eine Annahme (zu prüfen); sie lassen sich hier und je Element ändern.</p>
            {rMeldung && (
              <p className="rounded bg-amber-50 p-2 text-amber-900" role="status" data-testid="plan-reihe-meldung">
                {rMeldung}
              </p>
            )}
          </div>
        ) : blatt === 'flaeche' ? (
          <div className="space-y-2 text-sm" data-testid="plan-flaeche-blatt">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-gray-800">Fläche</h3>
              <button type="button" className="btn px-3" onClick={() => setBlatt(null)}>
                Schliessen
              </button>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <NumFeld label="Breite der Fläche (m)" wert={plan.breite_m} min={FLAECHE_MIN_M} max={FLAECHE_MAX_M} erst onWert={(v) => flaecheAendern(v, planRef.current.tiefe_m)} />
              <NumFeld label="Tiefe der Fläche (m)" wert={plan.tiefe_m} min={FLAECHE_MIN_M} max={FLAECHE_MAX_M} erst onWert={(v) => flaecheAendern(planRef.current.breite_m, v)} />
            </div>
            {flaecheText && <p className="text-amber-900">{flaecheText}</p>}
            <div>
              <button type="button" className="btn mb-2 min-h-11 px-3" onClick={() => setLuft(true)} data-testid="plan-aus-luftbild">
                🛰️ Aus dem Luftbild …
              </button>
              <p className="mb-2 text-gray-600">Wählt die Fläche auf dem Luftbild von swisstopo (Ort, Grösse, Drehung) und legt den Ausschnitt als Planbild hinter die Elemente. Die Elemente bleiben erhalten.</p>
              <span className="mb-1 block font-medium text-gray-700">Planbild (Hintergrund, z. B. ein fotografierter Bauplan oder das Luftbild)</span>
              {plan.bild ? (
                <div className="flex items-start gap-3">
                  <img src={plan.bild} alt={hatLuftbild(plan) ? 'Luftbild' : 'Planbild'} className="h-20 w-28 rounded object-cover ring-1 ring-gray-300" data-testid="plan-bild-vorschau" />
                  <button type="button" className="btn px-3 text-red-800" onClick={() => aendern(planBildSetzen(planRef.current, null))} data-testid="plan-bild-weg">
                    {hatLuftbild(plan) ? 'Luftbild entfernen' : 'Planbild entfernen'}
                  </button>
                </div>
              ) : (
                <label className="btn inline-flex cursor-pointer items-center px-3">
                  {bildBusy ? 'Bild wird verkleinert …' : '🖼️ Planbild einfügen'}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={bildBusy}
                    className="sr-only"
                    aria-label="Planbild wählen"
                    data-testid="plan-bild-datei"
                    onChange={(e) => {
                      void bildWaehlen(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                </label>
              )}
              <p className="mt-1 text-gray-600">Das Bild wird auf die Grundfläche gestreckt, blass hinter die Elemente gelegt und auf {PLAN_BILD.max} px verkleinert.</p>
            </div>
          </div>
        ) : el ? (
          <div className="space-y-2 text-sm" data-testid="plan-auswahl" aria-label="Gewähltes Element">
            <div className="flex items-center gap-2">
              <h3 className="min-w-0 flex-1 break-words text-base font-semibold text-gray-800" data-testid="plan-auswahl-name">
                {elementName(el, nummern, schnittText)}
              </h3>
              <button type="button" className="btn shrink-0 px-3 text-red-800" onClick={loeschen} data-testid="plan-loeschen">
                Löschen
              </button>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <NumFeld label={brText} wert={el.b} min={MASS_MIN_M} max={plan.breite_m} onWert={(v) => mit((p, id) => elementGroesse(p, id, v, istRund(el.typ) ? v : el.t), `b-${el.id}`)} />
              {!istRund(el.typ) && <NumFeld label="Tiefe (m)" wert={el.t} min={MASS_MIN_M} max={plan.tiefe_m} onWert={(v) => mit((p, id) => elementGroesse(p, id, el.b, v), `t-${el.id}`)} />}
              {!istRund(el.typ) && (
                <button type="button" className="btn px-3" onClick={() => mit(elementDrehen)} data-testid="plan-drehen">
                  ↻ Drehen
                </button>
              )}
              <button type="button" className="btn px-3" onClick={duplizieren} data-testid="plan-duplizieren">
                Duplizieren
              </button>
            </div>
            {!istBehaelter(el.typ) && (
              <div className="flex items-center gap-2" role="group" aria-label="Lagen">
                <span className="font-medium text-gray-700">Lagen</span>
                <button type="button" className="btn w-11 px-0 text-lg" aria-label="Eine Lage weniger" disabled={el.lagen <= 1} onClick={() => mit((p, id) => elementLagen(p, id, el.lagen - 1))} data-testid="plan-lagen-minus">
                  −
                </button>
                <output className="min-w-6 text-center text-base font-semibold" data-testid="plan-lagen" aria-live="polite">
                  {el.lagen}
                </output>
                <button type="button" className="btn w-11 px-0 text-lg" aria-label="Eine Lage mehr" disabled={el.lagen >= MAX_LAGEN} onClick={() => mit((p, id) => elementLagen(p, id, el.lagen + 1))} data-testid="plan-lagen-plus">
                  ＋
                </button>
                <span className="text-gray-600">übereinander</span>
              </div>
            )}
            {istBehaelter(el.typ) && (
              <div className="flex flex-wrap items-end gap-3">
                <label className="block min-w-0 flex-1">
                  <span className="mb-0.5 block font-medium text-gray-700">Name</span>
                  <input className="inp h-11 w-full text-base" aria-label="Name des Behälters" value={el.name ?? ''} maxLength={40} onChange={(e) => mit((p, id) => setzeName(p, id, e.target.value), `name-${el.id}`)} data-testid="plan-name" />
                </label>
                {el.typ !== 'siloschlauch' && <HoeheFeld label="Füllhöhe (m)" wert={el.hoehe_m ?? null} onWert={(v) => mit((p, id) => elementHoehe(p, id, v), `h-${el.id}`)} />}
              </div>
            )}
            {istBehaelter(el.typ) && (
              <p className="text-gray-700" data-testid="plan-volumen" role="status">
                {behaelterVolumen(el) != null ? (
                  <>
                    Volumen <b>{volumenText(behaelterVolumen(el)!)}</b>
                  </>
                ) : (
                  'Mit einer Füllhöhe steht hier das Volumen.'
                )}{' '}
                <span className="text-gray-600">Das Volumen ist nur Geometrie. Die Dicke der Schichten rechnet mit einer Dichte (Annahme, zu prüfen), siehe unten.</span>
              </p>
            )}
            {el.typ === 'box' && <BelueftungEditor el={el} mit={mit} />}
            {istBehaelter(el.typ) ? (
              (() => {
                const r = behaelterSchichten(plan, el.id, kontext)
                return r ? (
                  <SchichtenEditor
                    el={el}
                    r={r}
                    nummern={nummern}
                    schnitteWahl={schnitte.map((x) => ({ id: x.id, text: schnittBeschriftung(x) as string }))}
                    datumVon={(id) => schnittMap.get(id)?.datum ?? kontext.info.get(id)?.datum ?? null}
                    mit={mit}
                  />
                ) : null
              })()
            ) : (
              <SchnittAuswahl wert={el.schnitt} schnitte={schnitte} nummern={nummern} onWahl={(id) => mit((p, i) => elementSchnitt(p, i, id))} label="Schnitt" bekannt={bekannt} />
            )}
            {schnitte.length === 0 && <p className="text-gray-600">Keine Schnitte an diesem Lagerort eingelagert (unter «Ernte» → «Angaben» → «Eingelagert in»).</p>}
            <p className="text-gray-600">Lage: {fmtM(el.x)} m von links, {fmtM(el.y)} m von oben. Pfeiltasten verschieben, Umschalt = 1 m.</p>
          </div>
        ) : (
          <p className="pb-1 text-sm text-gray-700" data-testid="plan-hilfe">
            {plan.elemente.length === 0 ? 'Noch nichts auf dem Plan. Oben «Einfügen …», «Reihe ziehen» oder «Box zeichnen».' : 'Element antippen zum Wählen, ziehen zum Verschieben. Auf leerer Fläche ziehen verschiebt die Ansicht.'} <b data-testid="plan-summe">{zaehlText(z)}</b>
          </p>
        )}
        <details className="mt-1 text-sm" data-testid="plan-liste">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-gray-800">Elemente als Liste ({plan.elemente.length})</summary>
          {plan.elemente.length === 0 ? (
            <p className="text-gray-600">Keine.</p>
          ) : (
            <ul className="divide-y rounded-lg ring-1 ring-gray-200" aria-label="Elemente auf dem Plan">
              {plan.elemente.map((e: LagerPlanElement) => {
                const nr = nrVon(e, nummern)
                return (
                  <li key={e.id} className="flex min-h-11 flex-wrap items-center gap-x-2 px-2 py-1" data-liste-el={e.id}>
                    <Nummer index={e.schnitt && nummern.has(e.schnitt) ? nummern.get(e.schnitt)! : -1} text={nr ? String(nr) : '–'} />
                    <span className="min-w-0 flex-1 break-words">
                      {elementName(e, nummern, schnittText)} <span className="text-gray-600">· {fmtM(e.x)} / {fmtM(e.y)} m</span>
                    </span>
                    <button type="button" className="btn px-3" aria-pressed={e.id === sel} aria-label={`${elementName(e, nummern, schnittText)} auswählen`} onClick={() => { setSel(e.id); setBlatt(null) }}>
                      auswählen
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </details>
      </div>
      {luft && (
        <LuftbildWahl
          ort={ort}
          start={lageRechteck}
          breite={plan.breite_m}
          tiefe={plan.tiefe_m}
          anzahlElemente={plan.elemente.length}
          onFertig={luftUebernommen}
          onClose={() => setLuft(false)}
        />
      )}
      {frage && (
        <div className="absolute inset-0 z-10 grid place-items-center bg-black/40 p-4" role="alertdialog" aria-modal="true" aria-label="Änderungen verwerfen?" data-testid="plan-frage">
          <div className="w-full max-w-sm space-y-3 rounded-lg bg-white p-4 shadow-lg">
            <p className="text-base font-semibold text-gray-900">Änderungen am Grundriss verwerfen?</p>
            <p className="text-sm text-gray-700">Sie sind noch nicht gespeichert.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn min-h-11 px-4" autoFocus onClick={() => setFrage(false)} data-testid="plan-weiter">
                Weiter bearbeiten
              </button>
              <button type="button" className="btn min-h-11 px-4 text-red-800" onClick={schliessen} data-testid="plan-verwerfen">
                Verwerfen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

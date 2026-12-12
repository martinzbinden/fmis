// Zeichnung eines Grundrisses (seit 0.54) als SVG in Bildschirm-Pixeln (nicht skaliert, damit die Schrift immer 14 px hat).
// Gemeinsam für die Leseansicht (LagerGrundriss) und das Bearbeiten (LagerPlanBearbeiten). Rechnen: lib/lagerPlan.ts.
// Form: Rundballen = Kreis mit Kern, Quaderballen = Rechteck mit zwei Bändern, Box = gestricheltes Rechteck mit Namen. Farbe und
// Nummer zeigen den Schnitt, «×2» die Lagen; so hängt nichts nur an der Farbe.
// Seit 0.55 dazu: Hochsilo = Kreis mit Dach und Kreuz, Betonsilo = Kreis mit dicker Doppelwand, Siloschlauch = lange Kapsel mit
// Querringen, Fahrsilo = Rechteck mit dicken Längswänden. Mehrere Schnitte in einem Behälter: Streifen in den Farben der Schnitte,
// dazu «Schnitt 1+2».
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject, type SVGProps } from 'react'
import { PLAN_TYP_LABEL, elementSchnitte, istBehaelter, istRund, schnittFarbe, type LagerPlan, type LagerPlanElement } from '../lib/lagerPlan'

/** Ränder um die Fläche für Aussenmasse und Massstab (px) */
export const PAD = { l: 34, t: 30, r: 12, b: 30 }
export const SCHRIFT = 14

export interface Ansicht {
  /** Zoom gegenüber «eingepasst» */
  k: number
  /** Verschiebung in px gegenüber der Mitte */
  px: number
  py: number
}
export const ANSICHT_EINGEPASST: Ansicht = { k: 1, px: 0, py: 0 }
export const ZOOM_MIN = 0.5
export const ZOOM_MAX = 12

export interface Lage {
  /** Pixel je Meter */
  s: number
  /** Pixel-Lage der oberen linken Ecke der Fläche */
  ox: number
  oy: number
}

/** Pixel je Meter beim Einpassen in w × h px */
export function einpassMass(w: number, h: number, plan: Pick<LagerPlan, 'breite_m' | 'tiefe_m'>): number {
  return Math.max(1, Math.min((w - PAD.l - PAD.r) / plan.breite_m, (h - PAD.t - PAD.b) / plan.tiefe_m))
}

export function lageVon(w: number, h: number, plan: Pick<LagerPlan, 'breite_m' | 'tiefe_m'>, a: Ansicht): Lage {
  const s = einpassMass(w, h, plan) * a.k
  return {
    s,
    ox: PAD.l + (w - PAD.l - PAD.r - plan.breite_m * s) / 2 + a.px,
    oy: PAD.t + (h - PAD.t - PAD.b - plan.tiefe_m * s) / 2 + a.py,
  }
}

/** Ansicht, bei der der Punkt (mx, my) in Metern an der Bildschirmstelle (cx, cy) liegt, mit Zoom k */
export function ansichtFuer(w: number, h: number, plan: Pick<LagerPlan, 'breite_m' | 'tiefe_m'>, k: number, mx: number, my: number, cx: number, cy: number): Ansicht {
  const kk = Math.min(Math.max(k, ZOOM_MIN), ZOOM_MAX)
  const s = einpassMass(w, h, plan) * kk
  const ox0 = PAD.l + (w - PAD.l - PAD.r - plan.breite_m * s) / 2
  const oy0 = PAD.t + (h - PAD.t - PAD.b - plan.tiefe_m * s) / 2
  return { k: kk, px: cx - mx * s - ox0, py: cy - my * s - oy0 }
}

/** Grösse eines Elements messen (ResizeObserver); vor der ersten Messung 0 */
export function useGroesse<T extends HTMLElement>(): [RefObject<T>, { w: number; h: number }] {
  const ref = useRef<T>(null)
  const [g, setG] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const messen = () => setG((alt) => (Math.abs(alt.w - el.clientWidth) < 0.5 && Math.abs(alt.h - el.clientHeight) < 0.5 ? alt : { w: el.clientWidth, h: el.clientHeight }))
    messen()
    const ro = new ResizeObserver(messen)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, g]
}

/** Nummer (1-based) des Schnitts eines Elements, 0 ohne Schnitt */
export const nrVon = (e: LagerPlanElement, nummern: Map<string, number>): number => (e.schnitt && nummern.has(e.schnitt) ? nummern.get(e.schnitt)! + 1 : 0)
const farbeVon = (e: LagerPlanElement, nummern: Map<string, number>) => schnittFarbe(e.schnitt && nummern.has(e.schnitt) ? nummern.get(e.schnitt)! : -1)
/** Nummern (1-based) aller Schnitte eines Elements, soweit eingelagert */
export const nrsVon = (e: LagerPlanElement, nummern: Map<string, number>): number[] =>
  elementSchnitte(e)
    .filter((q) => nummern.has(q))
    .map((q) => nummern.get(q)! + 1)

/** Name des Elements für Hilfstechnik und Listen */
export function elementName(e: LagerPlanElement, nummern: Map<string, number>, schnittText?: (id: string) => string | null): string {
  const t = PLAN_TYP_LABEL[e.typ] + (istBehaelter(e.typ) && e.name ? ` «${e.name}»` : '')
  const teile = [t]
  if (!istBehaelter(e.typ) && e.lagen > 1) teile.push(`${e.lagen} Lagen`)
  const ids = elementSchnitte(e)
  if (ids.length > 1) teile.push(`Schnitte ${ids.map((q) => (nummern.has(q) ? nummern.get(q)! + 1 : '?')).join(' und ')}`)
  else if (ids.length === 1) {
    const nr = nrVon(e, nummern)
    teile.push(nr ? `Schnitt ${nr}${schnittText?.(ids[0]) ? ` (${schnittText(ids[0])})` : ''}` : 'Schnitt nicht mehr eingelagert')
  }
  return teile.join(', ')
}

const meter = (v: number) => `${String(Math.round(v * 100) / 100).replace('.', ',')}`

/** Zeilen der Beschriftung, die in das Element passen (leer, wenn es zu klein ist) */
function beschriftung(e: LagerPlanElement, w: number, h: number, nrs: number[]): string[] {
  const breit = (t: string) => t.length * 8.6
  const nr = nrs[0] ?? 0
  const nrText = nrs.join('+')
  const ballenText = [nr ? String(nr) : '', e.lagen > 1 && !istBehaelter(e.typ) ? `×${e.lagen}` : ''].filter(Boolean)
  if (istBehaelter(e.typ)) {
    const zeilen: string[] = []
    if (e.name && w >= 40 && h >= 20) {
      const max = Math.floor((w - 8) / 8.6)
      zeilen.push(e.name.length > max ? `${e.name.slice(0, Math.max(1, max - 1))}…` : e.name)
    }
    if (nr && w >= 24 && h >= (zeilen.length ? 40 : 20)) zeilen.push(`Schnitt ${nrText}`.length * 8.6 <= w - 8 ? `Schnitt ${nrText}` : nrText)
    return zeilen
  }
  const eins = ballenText.join(' ')
  if (!eins) return []
  if (breit(eins) <= w - 6 && h >= 18) return [eins]
  if (ballenText.length === 2 && h >= 34 && breit(ballenText[0]) <= w - 4 && breit(ballenText[1]) <= w - 4) return ballenText
  if (ballenText[0] && !ballenText[0].startsWith('×') && breit(ballenText[0]) <= w - 4 && h >= 18) return [ballenText[0]]
  return []
}

function Gitter({ plan, l, w, h }: { plan: LagerPlan; l: Lage; w: number; h: number }) {
  // kleinster Abstand der Linien, der mindestens 16 px auseinander liegt
  const schritt = [1, 2, 5, 10, 20, 50, 100].find((x) => x * l.s >= 16) ?? 100
  const linien: ReactNode[] = []
  for (let m = schritt; m < plan.breite_m - 1e-9; m += schritt) {
    const x = l.ox + m * l.s
    if (x < -2 || x > w + 2) continue
    linien.push(<line key={`x${m}`} x1={x} y1={l.oy} x2={x} y2={l.oy + plan.tiefe_m * l.s} stroke={m % 5 === 0 ? '#aeb6c2' : '#dde1e7'} strokeWidth={1} />)
  }
  for (let m = schritt; m < plan.tiefe_m - 1e-9; m += schritt) {
    const y = l.oy + m * l.s
    if (y < -2 || y > h + 2) continue
    linien.push(<line key={`y${m}`} x1={l.ox} y1={y} x2={l.ox + plan.breite_m * l.s} y2={y} stroke={m % 5 === 0 ? '#aeb6c2' : '#dde1e7'} strokeWidth={1} />)
  }
  return <g aria-hidden="true">{linien}</g>
}

function Aussenmasse({ plan, l }: { plan: LagerPlan; l: Lage }) {
  const bw = plan.breite_m * l.s
  const bh = plan.tiefe_m * l.s
  const st = { stroke: '#4b5563', strokeWidth: 1 }
  return (
    <g aria-hidden="true" fontSize={SCHRIFT} fill="#374151" textAnchor="middle" dominantBaseline="central">
      <line x1={l.ox} y1={l.oy - 8} x2={l.ox + bw} y2={l.oy - 8} {...st} />
      <line x1={l.ox} y1={l.oy - 12} x2={l.ox} y2={l.oy - 4} {...st} />
      <line x1={l.ox + bw} y1={l.oy - 12} x2={l.ox + bw} y2={l.oy - 4} {...st} />
      <text x={l.ox + bw / 2} y={l.oy - 19} stroke="#fff" strokeWidth={3} paintOrder="stroke">{`${meter(plan.breite_m)} m`}</text>
      <line x1={l.ox - 8} y1={l.oy} x2={l.ox - 8} y2={l.oy + bh} {...st} />
      <line x1={l.ox - 12} y1={l.oy} x2={l.ox - 4} y2={l.oy} {...st} />
      <line x1={l.ox - 12} y1={l.oy + bh} x2={l.ox - 4} y2={l.oy + bh} {...st} />
      <text transform={`translate(${l.ox - 19} ${l.oy + bh / 2}) rotate(-90)`} stroke="#fff" strokeWidth={3} paintOrder="stroke">{`${meter(plan.tiefe_m)} m`}</text>
    </g>
  )
}

function Massstab({ s, h }: { s: number; h: number }) {
  const m = [1, 5, 10, 50, 100].find((x) => x * s >= 40) ?? 100
  const y = h - 12
  return (
    <g aria-hidden="true" fontSize={SCHRIFT} fill="#374151" dominantBaseline="central">
      <line x1={PAD.l} y1={y} x2={PAD.l + m * s} y2={y} stroke="#111827" strokeWidth={3} />
      <line x1={PAD.l} y1={y - 5} x2={PAD.l} y2={y + 5} stroke="#111827" strokeWidth={2} />
      <line x1={PAD.l + m * s} y1={y - 5} x2={PAD.l + m * s} y2={y + 5} stroke="#111827" strokeWidth={2} />
      <text x={PAD.l + m * s + 8} y={y}>{`${m} m`}</text>
    </g>
  )
}

/** Umriss eines Elements als SVG-Form (auch für den Zuschnitt der Streifen) */
function Umriss({ e, l, dx = 0, dy = 0, ...rest }: { e: LagerPlanElement; l: Lage; dx?: number; dy?: number } & SVGProps<SVGElement>) {
  const x = l.ox + e.x * l.s + dx
  const y = l.oy + e.y * l.s + dy
  const w = e.b * l.s
  const h = e.t * l.s
  if (istRund(e.typ)) return <circle cx={x + w / 2} cy={y + w / 2} r={w / 2} {...(rest as SVGProps<SVGCircleElement>)} />
  if (e.typ === 'siloschlauch') return <rect x={x} y={y} width={w} height={h} rx={Math.min(w, h) / 2} {...(rest as SVGProps<SVGRectElement>)} />
  return <rect x={x} y={y} width={w} height={h} rx={e.typ === 'box' ? 4 : 2} {...(rest as SVGProps<SVGRectElement>)} />
}

function Form({ e, l, farbe, dx = 0, dy = 0, gewaehlt = false, streifen = [] }: { e: LagerPlanElement; l: Lage; farbe: string; dx?: number; dy?: number; gewaehlt?: boolean; streifen?: string[] }) {
  const x = l.ox + e.x * l.s + dx
  const y = l.oy + e.y * l.s + dy
  const w = e.b * l.s
  const h = e.t * l.s
  const strich = gewaehlt ? '#1d4ed8' : '#374151'
  const sw = gewaehlt ? 3 : 1.5
  const grau = { stroke: '#374151', strokeOpacity: 0.5 }
  // mehrere Schnitte: Streifen in den Farben, zugeschnitten auf den Umriss (längs der längeren Seite, runde nach links/rechts)
  const mehr =
    streifen.length > 1 ? (
      <>
        <defs>
          <clipPath id={`clip-${e.id}`}>
            <Umriss e={e} l={l} dx={dx} dy={dy} />
          </clipPath>
        </defs>
        <g clipPath={`url(#clip-${e.id})`} pointerEvents="none">
          {streifen.map((f, i) => {
            const quer = w >= h
            const n = streifen.length
            return quer ? <rect key={i} x={x + (w * i) / n} y={y} width={w / n + 0.5} height={h} fill={f} /> : <rect key={i} x={x} y={y + (h * i) / n} width={w} height={h / n + 0.5} fill={f} />
          })}
        </g>
      </>
    ) : null
  if (e.typ === 'rundballen') {
    const r = w / 2
    return (
      <>
        <circle cx={x + r} cy={y + r} r={r} fill={farbe} stroke={strich} strokeWidth={sw} />
        <circle cx={x + r} cy={y + r} r={r * 0.5} fill="none" stroke="#374151" strokeOpacity={0.45} strokeWidth={1} />
      </>
    )
  }
  if (e.typ === 'hochsilo' || e.typ === 'betonsilo') {
    const r = w / 2
    const c = [x + r, y + r]
    return (
      <>
        <Umriss e={e} l={l} dx={dx} dy={dy} fill={farbe} stroke={strich} strokeWidth={sw + 1.5} />
        {mehr}
        {e.typ === 'hochsilo' ? (
          <>
            <circle cx={c[0]} cy={c[1]} r={r * 0.62} fill="none" {...grau} strokeWidth={1.5} />
            <circle cx={c[0]} cy={c[1]} r={Math.max(2, r * 0.14)} fill="#374151" fillOpacity={0.55} pointerEvents="none" />
            <line x1={c[0] - r * 0.62} y1={c[1]} x2={c[0] + r * 0.62} y2={c[1]} {...grau} />
            <line x1={c[0]} y1={c[1] - r * 0.62} x2={c[0]} y2={c[1] + r * 0.62} {...grau} />
          </>
        ) : (
          <>
            <circle cx={c[0]} cy={c[1]} r={Math.max(1, r - 5)} fill="none" stroke="#374151" strokeWidth={2.5} />
            <line x1={c[0] - r * 0.6} y1={c[1] - r * 0.6} x2={c[0] + r * 0.6} y2={c[1] + r * 0.6} {...grau} />
            <line x1={c[0] - r * 0.6} y1={c[1] + r * 0.6} x2={c[0] + r * 0.6} y2={c[1] - r * 0.6} {...grau} />
          </>
        )}
        {gewaehlt && <Umriss e={e} l={l} dx={dx} dy={dy} fill="none" stroke="#1d4ed8" strokeWidth={3} />}
      </>
    )
  }
  if (e.typ === 'siloschlauch') {
    const laengs = w >= h
    const n = Math.max(2, Math.min(40, Math.round((laengs ? w : h) / Math.max(1, (laengs ? h : w)) / 1.2)))
    const ringe = Array.from({ length: n - 1 }, (_, i) => (i + 1) / n)
    return (
      <>
        <Umriss e={e} l={l} dx={dx} dy={dy} fill={farbe} stroke={strich} strokeWidth={sw + 0.5} />
        {mehr}
        {ringe.map((f) => (laengs ? <line key={f} x1={x + w * f} y1={y + 1} x2={x + w * f} y2={y + h - 1} {...grau} /> : <line key={f} x1={x + 1} y1={y + h * f} x2={x + w - 1} y2={y + h * f} {...grau} />))}
        {laengs ? <line x1={x + h / 2} y1={y + h / 2} x2={x + w - h / 2} y2={y + h / 2} {...grau} strokeDasharray="6 4" /> : <line x1={x + w / 2} y1={y + w / 2} x2={x + w / 2} y2={y + h - w / 2} {...grau} strokeDasharray="6 4" />}
        {gewaehlt && <Umriss e={e} l={l} dx={dx} dy={dy} fill="none" stroke="#1d4ed8" strokeWidth={3} />}
      </>
    )
  }
  if (e.typ === 'fahrsilo') {
    const laengs = w >= h
    const wand = 5
    return (
      <>
        <Umriss e={e} l={l} dx={dx} dy={dy} fill={farbe} stroke={strich} strokeWidth={sw} />
        {mehr}
        {laengs ? (
          <>
            <line x1={x} y1={y + wand / 2} x2={x + w} y2={y + wand / 2} stroke="#374151" strokeWidth={wand} />
            <line x1={x} y1={y + h - wand / 2} x2={x + w} y2={y + h - wand / 2} stroke="#374151" strokeWidth={wand} />
          </>
        ) : (
          <>
            <line x1={x + wand / 2} y1={y} x2={x + wand / 2} y2={y + h} stroke="#374151" strokeWidth={wand} />
            <line x1={x + w - wand / 2} y1={y} x2={x + w - wand / 2} y2={y + h} stroke="#374151" strokeWidth={wand} />
          </>
        )}
        {gewaehlt && <Umriss e={e} l={l} dx={dx} dy={dy} fill="none" stroke="#1d4ed8" strokeWidth={3} />}
      </>
    )
  }
  if (e.typ === 'quaderballen') {
    const laengs = w >= h
    return (
      <>
        <rect x={x} y={y} width={w} height={h} rx={2} fill={farbe} stroke={strich} strokeWidth={sw} />
        {laengs ? (
          <>
            <line x1={x + w / 3} y1={y} x2={x + w / 3} y2={y + h} stroke="#374151" strokeOpacity={0.45} />
            <line x1={x + (2 * w) / 3} y1={y} x2={x + (2 * w) / 3} y2={y + h} stroke="#374151" strokeOpacity={0.45} />
          </>
        ) : (
          <>
            <line x1={x} y1={y + h / 3} x2={x + w} y2={y + h / 3} stroke="#374151" strokeOpacity={0.45} />
            <line x1={x} y1={y + (2 * h) / 3} x2={x + w} y2={y + (2 * h) / 3} stroke="#374151" strokeOpacity={0.45} />
          </>
        )}
      </>
    )
  }
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx={4} fill={farbe} fillOpacity={0.5} stroke={strich} strokeWidth={sw + 0.5} strokeDasharray="7 4" />
      {mehr}
    </>
  )
}

export interface PlanSvgProps {
  plan: LagerPlan
  /** Schnitt-ID → Index (0-based) für Farbe und Nummer */
  nummern: Map<string, number>
  /** Breite und Höhe der Zeichenfläche in px */
  w: number
  h: number
  lage: Lage
  gewaehlt?: string | null
  /** für den Namen der Elemente (Hilfstechnik) */
  schnittText?: (id: string) => string | null
  /** Einzelheiten eines Elements (seit 0.58: Herkunft gepresster Ballen) für Tooltip und Hilfstechnik; null = keine */
  detail?: (e: LagerPlanElement) => string | null
  /** nur beim Bearbeiten: Ereignisse und Stil des SVG */
  svgProps?: SVGProps<SVGSVGElement>
  svgRef?: React.Ref<SVGSVGElement>
  /** wird über die Elemente gezeichnet (Griffe, Vorschau) */
  oben?: ReactNode
  /** Bild des Plans zeigen (Schalter «Luftbild ein/aus»); Vorgabe ja */
  bildAn?: boolean
  /** Tippflächen an den Elementen (data-el) */
  bedienbar?: boolean
  titel: string
}

export function PlanSvg({ plan, nummern, w, h, lage: l, gewaehlt, schnittText, detail, svgProps, svgRef, oben, bedienbar, titel, bildAn = true }: PlanSvgProps) {
  // die gewählte Form zuletzt zeichnen, damit sie oben liegt
  const reihe = gewaehlt ? [...plan.elemente.filter((e) => e.id !== gewaehlt), ...plan.elemente.filter((e) => e.id === gewaehlt)] : plan.elemente
  const { style, ...rest } = svgProps ?? {}
  return (
    <svg ref={svgRef} width={w} height={h} role="img" aria-label={titel} data-testid="plan-svg" {...rest} style={{ display: 'block', maxWidth: 'none', ...style }}>
      <rect x={l.ox} y={l.oy} width={plan.breite_m * l.s} height={plan.tiefe_m * l.s} fill="#fff" />
      {plan.bild && bildAn && <image href={plan.bild} x={l.ox} y={l.oy} width={plan.breite_m * l.s} height={plan.tiefe_m * l.s} preserveAspectRatio="none" opacity={0.35} aria-hidden="true" />}
      <Gitter plan={plan} l={l} w={w} h={h} />
      <rect x={l.ox} y={l.oy} width={plan.breite_m * l.s} height={plan.tiefe_m * l.s} fill="none" stroke="#4b5563" strokeWidth={2} />
      <Aussenmasse plan={plan} l={l} />
      {reihe.map((e) => {
        const nrs = nrsVon(e, nummern)
        const farbe = farbeVon(e, nummern)
        const wp = e.b * l.s
        const hp = e.t * l.s
        const zeilen = beschriftung(e, wp, hp, nrs)
        const streifen = istBehaelter(e.typ) && nrs.length > 1 ? nrs.map((n) => schnittFarbe(n - 1)) : []
        const cx = l.ox + (e.x + e.b / 2) * l.s
        const cy = l.oy + (e.y + e.t / 2) * l.s
        const info = detail?.(e) ?? null
        const name = elementName(e, nummern, schnittText) + (info ? `, ${info}` : '')
        return (
          <g key={e.id} data-el={bedienbar ? e.id : undefined} data-typ={e.typ} data-lagen={e.lagen} data-x={e.x} data-y={e.y} data-b={e.b} data-t={e.t} role="img" aria-label={`${name}, bei ${meter(e.x)} m von links und ${meter(e.y)} m von oben, ${meter(e.b)} × ${meter(e.t)} m`} style={bedienbar ? { cursor: 'grab' } : undefined} data-aus-entnahme={e.aus_entnahme}>
            {info && <title>{name}</title>}
            {!istBehaelter(e.typ) && e.lagen >= 3 && <Form e={e} l={l} farbe={farbe} dx={6} dy={-6} />}
            {!istBehaelter(e.typ) && e.lagen >= 2 && <Form e={e} l={l} farbe={farbe} dx={3} dy={-3} />}
            <Form e={e} l={l} farbe={farbe} gewaehlt={e.id === gewaehlt} streifen={streifen} />
            {zeilen.length > 0 && (
              <text x={cx} y={cy} textAnchor="middle" fontSize={SCHRIFT} fontWeight={700} fill="#111827" stroke="#fff" strokeWidth={3} paintOrder="stroke" style={{ pointerEvents: 'none' }} aria-hidden="true">
                {zeilen.map((z, i) => (
                  <tspan key={i} x={cx} dy={i === 0 ? `${-(zeilen.length - 1) * 0.6 + 0.35}em` : '1.2em'}>
                    {z}
                  </tspan>
                ))}
              </text>
            )}
          </g>
        )
      })}
      {oben}
      <Massstab s={l.s} h={h} />
    </svg>
  )
}

/** Unsichtbarer Griff mit 44 × 44 px Tippfläche und kleinem sichtbaren Punkt */
export function Griff({ cx, cy, ...rest }: { cx: number; cy: number } & SVGProps<SVGGElement>) {
  return (
    <g {...rest} style={{ cursor: 'nwse-resize', ...rest.style }}>
      <rect x={cx - 22} y={cy - 22} width={44} height={44} fill="transparent" />
      <circle cx={cx} cy={cy} r={8} fill="#1d4ed8" stroke="#fff" strokeWidth={2} pointerEvents="none" />
    </g>
  )
}

// Kleine Grafiken der Weideleistung (eigenes SVG, keine Bibliothek). Nach dem Dataviz-Leitfaden: eine y-Achse je Grafik
// (nie zwei Massstäbe), 2-px-Linien, Punkte ≥ 8 px, zurückhaltendes Raster, Legende ab zwei Reihen und Namen am Linienende,
// Fadenkreuz mit Tooltip beim Zeigen. Farben in fester Reihenfolge (Slot 1 Blau, Slot 2 Orange), Vorjahre grau als Kontext.
// Die Tabelle der Wochen auf derselben Seite ist die Tabellenansicht.
import { useEffect, useRef, useState } from 'react'

export const SERIE = ['#2a78d6', '#eb6834'] as const
export const KONTEXT = '#a3a3a3'

export interface Reihe {
  name: string
  farbe: string
  werte: (number | null)[]
  /** dünner, ohne Punkte (Vorjahre) */
  kontext?: boolean
}

export function useBreite(): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [b, setB] = useState(600)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setB(Math.max(240, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, b]
}

/** «schöne» Grenzen und Schritte für die y-Achse (unten 0, bei negativen Werten tiefer, z.B. Temperatur) */
export function skala(max: number, min = 0): { top: number; unten: number; ticks: number[] } {
  const spanne = Math.max(max, 0) - Math.min(min, 0)
  if (!(spanne > 0)) return { top: 1, unten: 0, ticks: [0, 1] }
  const roh = spanne / 4
  const p = Math.pow(10, Math.floor(Math.log10(roh)))
  const schritt = [1, 2, 2.5, 5, 10].map((f) => f * p).find((s) => s >= roh) ?? 10 * p
  const top = Math.max(schritt, Math.ceil(Math.max(max, 0) / schritt) * schritt)
  const unten = Math.floor(Math.min(min, 0) / schritt) * schritt
  const ticks: number[] = []
  for (let v = unten; v <= top + 1e-9; v += schritt) ticks.push(Math.round(v * 1000) / 1000)
  return { top, unten, ticks }
}

export const zahl = (v: number, stellen: number) => v.toLocaleString('de-CH', { maximumFractionDigits: stellen, minimumFractionDigits: 0 })

export default function WeideGrafik({
  titel,
  einheit,
  x,
  reihen,
  balken = false,
  stellen = 1,
  testid,
}: {
  titel: string
  einheit: string
  /** Beschriftung der x-Werte (gleich lang wie die Werte) */
  x: string[]
  reihen: Reihe[]
  balken?: boolean
  stellen?: number
  testid?: string
}) {
  const [ref, breite] = useBreite()
  const [zeiger, setZeiger] = useState<number | null>(null)
  const H = 170
  const L = 44
  const R = reihen.length > 1 && !balken ? 70 : 12
  const O = 10
  const U = 24
  const w = breite - L - R
  const h = H - O - U
  const n = x.length
  const alle = reihen.flatMap((r) => r.werte.filter((v): v is number => v != null && Number.isFinite(v)))
  const { top, unten, ticks } = skala(Math.max(0, ...alle), Math.min(0, ...alle))
  const xp = (i: number) => L + (n <= 1 ? w / 2 : balken ? ((i + 0.5) * w) / n : (i * w) / (n - 1))
  const yp = (v: number) => O + h - ((v - unten) / (top - unten)) * h
  const jede = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(w / 56))))
  const haupt = reihen.filter((r) => !r.kontext)
  const leer = alle.length === 0

  const pfad = (werte: (number | null)[]) => {
    let d = ''
    let offen = false
    werte.forEach((v, i) => {
      if (v == null || !Number.isFinite(v)) {
        offen = false
        return
      }
      d += `${offen ? 'L' : 'M'}${xp(i).toFixed(1)},${yp(v).toFixed(1)}`
      offen = true
    })
    return d
  }

  return (
    <figure className="card min-w-0 p-3" data-testid={testid} aria-label={titel}>
      <figcaption className="mb-1 flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm font-semibold text-gray-800">{titel}</span>
        <span className="text-xs text-gray-600">{einheit}</span>
      </figcaption>
      {haupt.length + reihen.filter((r) => r.kontext).length > 1 && (
        <ul className="mb-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-700" aria-label="Legende">
          {reihen.map((r) => (
            <li key={r.name} className="flex items-center gap-1">
              <span aria-hidden className="inline-block h-0.5 w-4" style={{ background: r.farbe, height: r.kontext ? 1 : 2 }} />
              {r.name}
            </li>
          ))}
        </ul>
      )}
      <div ref={ref} className="relative w-full min-w-0 overflow-hidden">
        {leer ? (
          <p className="py-6 text-center text-xs text-gray-500">Noch keine Werte.</p>
        ) : (
          <svg
            width={breite}
            height={H}
            role="img"
            aria-label={`${titel}: ${haupt.map((r) => `${r.name} zuletzt ${(() => { const l = r.werte.filter((v) => v != null); return l.length ? zahl(l[l.length - 1] as number, stellen) : '–' })()} ${einheit}`).join(', ')}`}
            onPointerMove={(e) => {
              const box = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
              const px = e.clientX - box.left
              let best = 0
              for (let i = 1; i < n; i++) if (Math.abs(xp(i) - px) < Math.abs(xp(best) - px)) best = i
              setZeiger(best)
            }}
            onPointerLeave={() => setZeiger(null)}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={L} x2={L + w} y1={yp(t)} y2={yp(t)} stroke="#e5e5e5" strokeWidth={1} />
                <text x={L - 6} y={yp(t) + 4} textAnchor="end" fontSize={11} fill="#52514e">
                  {zahl(t, Math.abs(t) < 10 ? 1 : 0)}
                </text>
              </g>
            ))}
            {x.map((lab, i) =>
              i % jede === 0 ? (
                <text key={i} x={xp(i)} y={H - 6} textAnchor="middle" fontSize={11} fill="#52514e">
                  {lab}
                </text>
              ) : null,
            )}
            {balken
              ? reihen.map((r) =>
                  r.werte.map((v, i) => {
                    if (v == null || v <= 0) return null
                    const bw = Math.max(3, Math.min(18, (w / n) * 0.6))
                    const y = yp(v)
                    return <rect key={`${r.name}${i}`} x={xp(i) - bw / 2} y={y} width={bw} height={yp(0) - y} rx={2} fill={r.farbe} />
                  }),
                )
              : reihen.map((r) => (
                  <g key={r.name}>
                    <path d={pfad(r.werte)} fill="none" stroke={r.farbe} strokeWidth={r.kontext ? 1.5 : 2} strokeLinejoin="round" strokeLinecap="round" />
                    {/* Kontext (Vorjahre) mit kleinen Punkten, damit auch eine einzelne Woche sichtbar ist */}
                    {r.werte.map((v, i) => (v == null ? null : <circle key={i} cx={xp(i)} cy={yp(v)} r={r.kontext ? 3 : 4} fill={r.farbe} stroke="#fff" strokeWidth={r.kontext ? 1 : 2} />))}
                  </g>
                ))}
            {!balken &&
              reihen.length > 1 &&
              haupt.map((r) => {
                let i = r.werte.length - 1
                while (i >= 0 && r.werte[i] == null) i--
                if (i < 0) return null
                return (
                  <text key={r.name} x={xp(i) + 7} y={yp(r.werte[i] as number) + 4} fontSize={11} fill="#0b0b0b">
                    {r.name.length > 10 ? r.name.slice(0, 9) + '…' : r.name}
                  </text>
                )
              })}
            {zeiger != null && <line x1={xp(zeiger)} x2={xp(zeiger)} y1={O} y2={O + h} stroke="#52514e" strokeWidth={1} strokeDasharray="3 3" />}
            <rect x={L} y={O} width={w} height={h} fill="transparent" />
          </svg>
        )}
        {zeiger != null && !leer && (
          <div
            className="pointer-events-none absolute top-0 z-10 rounded bg-white px-2 py-1 text-xs text-gray-800 shadow ring-1 ring-black/10"
            style={{ left: Math.min(Math.max(0, xp(zeiger) - 60), breite - 140) }}
            aria-hidden
          >
            <div className="font-semibold">{x[zeiger]}</div>
            {reihen.map((r) => (
              <div key={r.name} className="flex items-center gap-1">
                <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: r.farbe }} />
                {r.name}: {r.werte[zeiger] != null ? `${zahl(r.werte[zeiger] as number, stellen)} ${einheit}` : '–'}
              </div>
            ))}
          </div>
        )}
      </div>
    </figure>
  )
}

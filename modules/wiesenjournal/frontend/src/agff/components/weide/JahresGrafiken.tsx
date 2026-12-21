// Diagramme des Jahresvergleichs (eigenes SVG wie WeideGrafik, keine Bibliothek). Regeln: eine y-Achse je Diagramm, dünne
// Marken, zurückhaltendes Raster, gleiche Jahresachse in allen kleinen Diagrammen, Identität nie nur über Farbe:
// gewählte Saison = kräftiges Blau, fette Jahreszahl und Marke unter der Zahl; laufende Saison = gestrichelter Rand mit
// Beschriftung «läuft»; ergänzte (erfundene) Angaben = Schraffur. Tooltip beim Zeigen oder Tippen mit Wert und Einheit.
import { useState } from 'react'
import { KONTEXT, SERIE, skala, useBreite, zahl } from './WeideGrafik'

/** Nachkommastellen der Achsenbeschriftung nach dem Schritt (0,5 → 1, 0,25 → 2) */
const tickStellen = (ticks: number[]) => {
  const s = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : 1
  return s >= 1 ? 0 : s >= 0.1 ? 1 : 2
}
/** Breite der y-Achse (px) für die längste Beschriftung bei 11 px Schrift */
const achsenBreite = (ticks: number[], stellen: number) => Math.max(...ticks.map((t) => zahl(t, stellen).length)) * 6.3 + 12

const ACHSE = '#52514e'
const RASTER = '#e5e5e5'
/** übrige Jahre: helleres Blau derselben Farbfamilie wie die gewählte Saison */
const ANDERE = '#8fb3e3'

export interface BalkenJahr {
  jahr: number
  wert: number | null
  laufend: boolean
  ergaenzt: boolean
}

/** Kleines Balkendiagramm: ein Balken je Saison auf der gemeinsamen Jahresachse */
export function JahresBalken({
  titel,
  einheit,
  stellen,
  achse,
  jahre,
  gewaehlt,
  mittel,
  onWahl,
  testid,
}: {
  titel: string
  einheit: string
  stellen: number
  /** alle Jahre der Achse (gleich in jedem Diagramm) */
  achse: number[]
  jahre: BalkenJahr[]
  gewaehlt: number
  /** Mittel der Vorjahre der gewählten Saison (gestrichelte Linie) */
  mittel: { wert: number; von: number; bis: number } | null
  onWahl?: (jahr: number) => void
  testid?: string
}) {
  const [ref, breite] = useBreite()
  const [zeiger, setZeiger] = useState<number | null>(null)
  const H = 150
  const R = 10
  const O = 16
  const U = 22
  const h = H - O - U
  const n = achse.length
  const je = new Map(jahre.map((j) => [j.jahr, j]))
  const alle = jahre.map((j) => j.wert).filter((v): v is number => v != null && Number.isFinite(v))
  const { top, ticks } = skala(Math.max(0, ...alle, mittel?.wert ?? 0))
  const ts = tickStellen(ticks)
  const L = achsenBreite(ticks, ts)
  const w = breite - L - R
  const yp = (v: number) => O + h - (v / top) * h
  const slot = w / n
  const xm = (i: number) => L + (i + 0.5) * slot
  const bw = Math.max(5, Math.min(22, slot * 0.64))
  const knapp = slot < 30
  const id = `schraff-${testid ?? titel.replace(/\W/g, '')}`
  const index = (e: { clientX: number; currentTarget: Element }) => {
    const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - L) / slot)
    return i >= 0 && i < n ? i : null
  }
  const hatTooltip = zeiger != null && je.get(achse[zeiger])?.wert != null
  const tj = zeiger != null ? je.get(achse[zeiger]) : undefined

  return (
    <figure className="card p-3" data-testid={testid} aria-label={titel}>
      <figcaption className="mb-1 flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm font-semibold text-gray-800">{titel}</span>
        <span className="text-xs text-gray-600">{einheit}</span>
      </figcaption>
      <div ref={ref} className="relative">
        {alle.length === 0 ? (
          <p className="py-6 text-center text-xs text-gray-500">Noch keine Werte.</p>
        ) : (
          <svg
            width={breite}
            height={H}
            role="img"
            style={{ touchAction: 'pan-y' }}
            aria-label={`${titel}, ${einheit}: ${jahre.filter((j) => j.wert != null).map((j) => `${j.jahr} ${zahl(j.wert as number, stellen)}${j.laufend ? ' (läuft)' : ''}${j.ergaenzt ? ' (ergänzt)' : ''}`).join(', ')}`}
            onPointerMove={(e) => setZeiger(index(e))}
            onPointerDown={(e) => setZeiger(index(e))}
            onPointerLeave={() => setZeiger(null)}
            onClick={(e) => {
              const i = index(e)
              if (i != null && je.get(achse[i])?.wert != null) onWahl?.(achse[i])
            }}
          >
            <defs>
              <pattern id={id} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="5" height="5" fill="#fff" />
                <rect width="2.2" height="5" fill={ANDERE} />
              </pattern>
              <pattern id={`${id}-w`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="5" height="5" fill="#fff" />
                <rect width="2.2" height="5" fill={SERIE[0]} />
              </pattern>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={L} x2={L + w} y1={yp(t)} y2={yp(t)} stroke={RASTER} strokeWidth={1} />
                <text x={L - 5} y={yp(t) + 4} textAnchor="end" fontSize={11} fill={ACHSE}>
                  {zahl(t, ts)}
                </text>
              </g>
            ))}
            {achse.map((jahr, i) => {
              const d = je.get(jahr)
              const sel = jahr === gewaehlt
              const v = d?.wert
              const farbe = sel ? SERIE[0] : ANDERE
              return (
                <g key={jahr} data-jahr={jahr}>
                  {v != null && v > 0 && (
                    <rect
                      x={xm(i) - bw / 2}
                      y={yp(v)}
                      width={bw}
                      height={Math.max(1, yp(0) - yp(v))}
                      rx={2}
                      fill={d?.laufend ? '#fff' : d?.ergaenzt ? `url(#${id}${sel ? '-w' : ''})` : farbe}
                      stroke={d?.laufend || d?.ergaenzt ? farbe : 'none'}
                      strokeWidth={1.5}
                      strokeDasharray={d?.laufend ? '3 2' : undefined}
                    />
                  )}
                  {v != null && v > 0 && d?.laufend && (
                    <text x={i === n - 1 ? xm(i) + bw / 2 + 2 : xm(i)} y={yp(v) - 4} textAnchor={i === n - 1 ? 'end' : 'middle'} fontSize={11} fill={ACHSE}>
                      läuft
                    </text>
                  )}
                  {sel && v != null && !d?.laufend && (
                    <text x={xm(i)} y={yp(v) - 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="#0b0b0b">
                      {zahl(v, stellen)}
                    </text>
                  )}
                  {(slot >= 24 || i % 2 === 0 || sel) && (
                    <text x={xm(i)} y={H - 6} textAnchor="middle" fontSize={11} fontWeight={sel ? 700 : 400} fill={sel ? '#0b0b0b' : ACHSE}>
                      {knapp ? `’${String(jahr).slice(2)}` : jahr}
                    </text>
                  )}
                  {sel && <rect x={xm(i) - 8} y={H - 3} width={16} height={2} fill={SERIE[0]} />}
                </g>
              )
            })}
            {mittel && (
              <line x1={L} x2={L + w} y1={yp(mittel.wert)} y2={yp(mittel.wert)} stroke="#0b0b0b" strokeWidth={1} strokeDasharray="4 3" opacity={0.7} data-mittel />
            )}
            {zeiger != null && <rect x={L + zeiger * slot} y={O} width={slot} height={h} fill="#000" opacity={0.04} />}
          </svg>
        )}
        {hatTooltip && tj && (
          <div
            className="pointer-events-none absolute top-0 z-10 rounded bg-white px-2 py-1 text-xs text-gray-800 shadow ring-1 ring-black/10"
            style={{ left: Math.min(Math.max(0, xm(zeiger as number) - 60), Math.max(0, breite - 150)) }}
            aria-hidden
            data-testid="jv-tooltip"
          >
            <div className="font-semibold">
              {tj.jahr}
              {tj.laufend ? ' (läuft)' : ''}
            </div>
            <div>
              {zahl(tj.wert as number, stellen)} {einheit}
            </div>
            {tj.ergaenzt && <div className="text-gray-600">enthält ergänzte Angaben</div>}
          </div>
        )}
      </div>
      {mittel && (
        <p className="mt-0.5 text-xs text-gray-600">
          <span aria-hidden className="mr-1 inline-block w-4 border-t border-dashed border-gray-800 align-middle" />
          Mittel {mittel.von === mittel.bis ? mittel.von : `${mittel.von}–${mittel.bis}`}: {zahl(mittel.wert, stellen)}
        </p>
      )}
    </figure>
  )
}

export interface KurveJahr {
  jahr: number
  /** Wert je Kalenderwoche 1–53 (Index 0 = KW 1) */
  werte: (number | null)[]
  laufend?: boolean
}

/** Wochenkurve der gewählten Saison; die übrigen Jahre als graues Band (kleinster bis grösster Wert) und dünne graue Linien */
export function WochenKurve({
  titel,
  einheit,
  stellen,
  gewaehlt,
  andere,
  testid,
}: {
  titel: string
  einheit: string
  stellen: number
  gewaehlt: KurveJahr
  andere: KurveJahr[]
  testid?: string
}) {
  const [ref, breite] = useBreite()
  const [zeiger, setZeiger] = useState<number | null>(null)
  const H = 210
  const R = 10
  const O = 10
  const U = 26
  const h = H - O - U
  const alle = [gewaehlt, ...andere]
  const belegt = alle.flatMap((r) => r.werte.map((v, i) => (v != null ? i : -1)).filter((i) => i >= 0))
  const von = belegt.length ? Math.min(...belegt) : 0
  const bis = belegt.length ? Math.max(...belegt) : 52
  const n = bis - von + 1
  const werte = alle.flatMap((r) => r.werte.filter((v): v is number => v != null && Number.isFinite(v)))
  const { top, ticks } = skala(Math.max(0, ...werte))
  const ts = tickStellen(ticks)
  const L = Math.max(30, achsenBreite(ticks, ts))
  const w = breite - L - R
  const xp = (kwIndex: number) => L + (n <= 1 ? w / 2 : ((kwIndex - von) / (n - 1)) * w)
  const yp = (v: number) => O + h - (v / top) * h
  const pfad = (l: (number | null)[]) => {
    let d = ''
    let offen = false
    for (let i = von; i <= bis; i++) {
      const v = l[i]
      if (v == null) {
        offen = false
        continue
      }
      d += `${offen ? 'L' : 'M'}${xp(i).toFixed(1)},${yp(v).toFixed(1)}`
      offen = true
    }
    return d
  }
  // Band: je Woche kleinster und grösster Wert der übrigen Jahre (mindestens zwei Jahre mit Wert)
  const bandWerte = Array.from({ length: bis - von + 1 }, (_, k) => {
    const i = von + k
    const l = andere.map((r) => ({ jahr: r.jahr, v: r.werte[i] })).filter((x): x is { jahr: number; v: number } => x.v != null)
    if (l.length < 2) return null
    const mn = l.reduce((a, b) => (b.v < a.v ? b : a))
    const mx = l.reduce((a, b) => (b.v > a.v ? b : a))
    return { i, mn, mx }
  })
  let flaeche = ''
  {
    const zusammen: { i: number; mn: number; mx: number }[][] = []
    let akt: { i: number; mn: number; mx: number }[] = []
    for (const b of bandWerte) {
      if (!b) {
        if (akt.length) zusammen.push(akt)
        akt = []
      } else akt.push({ i: b.i, mn: b.mn.v, mx: b.mx.v })
    }
    if (akt.length) zusammen.push(akt)
    for (const st of zusammen) {
      const oben = st.map((p) => `${xp(p.i).toFixed(1)},${yp(p.mx).toFixed(1)}`)
      const unten = [...st].reverse().map((p) => `${xp(p.i).toFixed(1)},${yp(p.mn).toFixed(1)}`)
      flaeche += `M${[...oben, ...unten].join('L')}Z`
    }
  }
  const jede = Math.max(1, Math.ceil(n / Math.max(3, Math.floor(w / 48))))
  const kwLabels: number[] = []
  for (let i = von; i <= bis; i++) if ((i - von) % jede === 0) kwLabels.push(i)
  const nA = andere.filter((r) => r.werte.some((v) => v != null)).length
  const z = zeiger
  const zb = z != null ? bandWerte[z - von] : null

  return (
    <figure className="card p-3" data-testid={testid} aria-label={titel}>
      <figcaption className="mb-1 flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm font-semibold text-gray-800">{titel}</span>
        <span className="text-xs text-gray-600">{einheit} je Kalenderwoche</span>
      </figcaption>
      <ul className="mb-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-700" aria-label="Legende">
        <li className="flex items-center gap-1">
          <span aria-hidden className="inline-block w-4" style={{ borderTop: `2px solid ${SERIE[0]}` }} />
          <b>{gewaehlt.jahr}</b>
          {gewaehlt.laufend ? ' (läuft)' : ''}
        </li>
        <li className="flex items-center gap-1">
          <span aria-hidden className="inline-block h-2.5 w-4 rounded-sm" style={{ background: '#e2e2e2', border: `1px solid ${KONTEXT}` }} />
          Band der übrigen {nA} Jahre (kleinster bis grösster Wert)
        </li>
        <li className="flex items-center gap-1">
          <span aria-hidden className="inline-block w-4" style={{ borderTop: `1px solid ${KONTEXT}` }} />
          einzelne Jahre
        </li>
      </ul>
      <div ref={ref} className="relative">
        {werte.length === 0 ? (
          <p className="py-6 text-center text-xs text-gray-500">Noch keine Werte.</p>
        ) : (
          <svg
            width={breite}
            height={H}
            role="img"
            style={{ touchAction: 'pan-y' }}
            aria-label={`${titel}, ${einheit}: Saison ${gewaehlt.jahr} im Vergleich mit ${nA} anderen Jahren; die Werte stehen in der Tabelle darunter`}
            onPointerMove={(e) => {
              const k = Math.round(((e.clientX - e.currentTarget.getBoundingClientRect().left - L) / w) * (n - 1))
              setZeiger(Math.min(bis, Math.max(von, von + k)))
            }}
            onPointerDown={(e) => {
              const k = Math.round(((e.clientX - e.currentTarget.getBoundingClientRect().left - L) / w) * (n - 1))
              setZeiger(Math.min(bis, Math.max(von, von + k)))
            }}
            onPointerLeave={() => setZeiger(null)}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={L} x2={L + w} y1={yp(t)} y2={yp(t)} stroke={RASTER} strokeWidth={1} />
                <text x={L - 5} y={yp(t) + 4} textAnchor="end" fontSize={11} fill={ACHSE}>
                  {zahl(t, ts)}
                </text>
              </g>
            ))}
            {kwLabels.map((i) => (
              <text key={i} x={xp(i)} y={H - 7} textAnchor="middle" fontSize={11} fill={ACHSE}>
                {i + 1}
              </text>
            ))}
            <path d={flaeche} fill="#d9d9d9" opacity={0.75} data-band />
            {andere.map((r) => (
              <path key={r.jahr} d={pfad(r.werte)} fill="none" stroke={KONTEXT} strokeWidth={1} strokeLinejoin="round" opacity={0.9} />
            ))}
            <path d={pfad(gewaehlt.werte)} fill="none" stroke={SERIE[0]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" data-gewaehlt />
            {gewaehlt.werte.map((v, i) => (v != null && i >= von && i <= bis ? <circle key={i} cx={xp(i)} cy={yp(v)} r={2.5} fill={SERIE[0]} /> : null))}
            {z != null && <line x1={xp(z)} x2={xp(z)} y1={O} y2={O + h} stroke={ACHSE} strokeWidth={1} strokeDasharray="3 3" />}
          </svg>
        )}
        {z != null && werte.length > 0 && (
          <div
            className="pointer-events-none absolute top-0 z-10 rounded bg-white px-2 py-1 text-xs text-gray-800 shadow ring-1 ring-black/10"
            style={{ left: Math.min(Math.max(0, xp(z) - 70), Math.max(0, breite - 190)) }}
            aria-hidden
            data-testid="jv-tooltip"
          >
            <div className="font-semibold">KW {z + 1}</div>
            <div>
              {gewaehlt.jahr}: {gewaehlt.werte[z] != null ? `${zahl(gewaehlt.werte[z] as number, stellen)} ${einheit}` : '–'}
            </div>
            {zb && (
              <>
                <div className="text-gray-600">
                  kleinster Wert {zahl(zb.mn.v, stellen)} ({zb.mn.jahr})
                </div>
                <div className="text-gray-600">
                  grösster Wert {zahl(zb.mx.v, stellen)} ({zb.mx.jahr})
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </figure>
  )
}

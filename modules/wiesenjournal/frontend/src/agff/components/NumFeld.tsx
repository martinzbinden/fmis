// Zahlenfeld in Metern (Grundriss und Luftbild, seit 0.54): übernimmt beim Tippen, was sich lesen lässt, und zeigt nach dem Verlassen
// den gerundeten Wert. Mit `erst` zählt nur Enter oder Verlassen des Feldes.
import { useEffect, useState } from 'react'

export const fmtM = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')
export const nz = (v: string) => Number(v.replace(',', '.'))

/** Zahlenfeld, das beim Tippen übernimmt, was sich lesen lässt, und nach dem Verlassen den gerundeten Wert zeigt */
export function NumFeld({ label, wert, onWert, min, max, erst = false }: { label: string; wert: number; onWert: (v: number) => void; min: number; max: number; erst?: boolean }) {
  const [text, setText] = useState(fmtM(wert))
  const [fokus, setFokus] = useState(false)
  useEffect(() => {
    if (!fokus) setText(fmtM(wert))
  }, [wert, fokus])
  const gueltig = text.trim() !== '' && Number.isFinite(nz(text)) && nz(text) >= min && nz(text) <= max
  return (
    <label className="block">
      <span className="mb-0.5 block text-sm font-medium text-gray-700">{label}</span>
      <input
        className={`inp h-11 w-24 text-base ${gueltig ? '' : 'border-red-700'}`}
        inputMode="decimal"
        aria-label={label}
        aria-invalid={!gueltig}
        value={text}
        onFocus={() => setFokus(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && erst && gueltig) onWert(nz(text))
        }}
        onBlur={() => {
          setFokus(false)
          if (erst && gueltig) onWert(nz(text))
          else setText(fmtM(wert))
        }}
        onChange={(e) => {
          setText(e.target.value)
          const v = nz(e.target.value)
          if (!erst && e.target.value.trim() !== '' && Number.isFinite(v) && v >= min && v <= max) onWert(v)
        }}
      />
    </label>
  )
}


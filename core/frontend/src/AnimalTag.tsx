import type { MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { shortEarTag, tvdParts } from './earTag'

/** TVD-Nummer, überall gleich: die ersten vier Ziffern klein, die letzten vier gross (bei Rindern die Prüfziffer klein
 * dahinter). Mit `to` unterstrichen und Link zur Tier-Info des Tiers; ohne `to` (Tier nicht im Bestand, Auswahlzeile,
 * Druck) dieselbe Schrift ohne Strich. Schriftgrösse und Farbe kommen von der Umgebung (em-Masse).
 *
 * Steht die Nummer in einer Zeile, die als Ganzes antippbar ist (Karte, Tabellenzeile mit eigenem Ziel), hält der
 * Link den Tipp für sich (stopPropagation) — bei einer Zeile mit überdecktem Link (`after:absolute after:inset-0`)
 * liegt er dank `relative z-10` darüber. Nie in ein anderes <a> oder <button> schachteln.
 * Das Tippziel ist grösser als die Schrift (Polster mit gleich grossem negativem Rand, verschiebt nichts). */
export function TvdNr({ earTag, to, className = '' }: { earTag: string | null | undefined; to?: string | null; className?: string }) {
  if (!earTag) return null
  const p = tvdParts(earTag)
  const body = p ? (
    <>
      <span className="text-[0.78em] font-normal opacity-70">{p.head}</span>
      <span className="font-semibold">{p.tail}</span>
      {p.check && <span className="text-[0.78em] font-normal opacity-70">{p.check}</span>}
    </>
  ) : (
    <span className="font-semibold">{shortEarTag(earTag)}</span>
  )
  const label = `TVD ${shortEarTag(earTag)}`
  if (!to) {
    return (
      <span className={`whitespace-nowrap tabular-nums ${className}`} title={label}>
        {body}
      </span>
    )
  }
  return (
    <Link
      to={to}
      onClick={(e: MouseEvent) => e.stopPropagation()}
      title={`${label} – zum Tier`}
      aria-label={`${label}, Tier öffnen`}
      className={`relative z-10 -mx-1 -my-3 whitespace-nowrap px-1 py-3 tabular-nums touch:-my-3.5 touch:py-3.5 underline underline-offset-2 ${className}`}
    >
      {body}
    </Link>
  )
}

export interface AnimalTagData {
  ear_tag?: string | null
  lauf_nr?: string | null
  name?: string | null
}

/** Tier-Bezeichnung auf Seiten, überall gleich: Laufnummer (falls vorhanden, fett), TVD-Nummer (TvdNr, mit `to`
 * verlinkt auf die Tier-Info) und der Name. `name={false}` lässt den Name weg (enge Tabellen), `fallback` steht für
 * Tiere ohne Ohrmarke (z.B. provisorische Nummer eines Lamms). Als reiner Text: animalText (earTag.ts). */
export default function AnimalTag({
  animal,
  to,
  name = true,
  fallback,
  className = '',
}: {
  animal: AnimalTagData
  to?: string | null
  name?: boolean
  fallback?: string
  className?: string
}) {
  const lauf = animal.lauf_nr?.trim()
  if (!animal.ear_tag && !lauf) {
    return <span className={className}>{fallback ?? (animal.name?.trim() || '–')}</span>
  }
  return (
    <span className={`inline-flex min-w-0 max-w-full items-baseline gap-x-1.5 ${className}`}>
      {lauf && <span className="shrink-0 font-bold tabular-nums">{lauf}</span>}
      <TvdNr earTag={animal.ear_tag} to={to} className="shrink-0" />
      {name && animal.name?.trim() && <span className="min-w-0 truncate">{animal.name.trim()}</span>}
    </span>
  )
}

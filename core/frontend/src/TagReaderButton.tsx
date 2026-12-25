import { useState } from 'react'
import { WAY_LABEL, type ReaderWay } from './directReader/choice'
import { useDirectState } from './directReader/connection'
import TagReaderGroupsDialog from './TagReaderGroupsDialog'
import TagReaderWayDialog from './TagReaderWayDialog'
import type { TagReader } from './tagReader'

const TONE = { ok: 'text-gray-900', warn: 'text-amber-900', error: 'text-red-700' } as const
const DOT = { off: 'bg-gray-400', connecting: 'bg-amber-400 animate-pulse', ready: 'bg-green-500', error: 'bg-red-500' } as const

/** Knopf «📡 Leser» (nur sichtbar, wenn ein Lesegerät aktiviert ist), daneben «Neuste lesen» und in Masken für mehrere
 * Tiere «Gruppe lesen». «Verbindung» (Weg zum Gerät) steht auch da, wenn der Leser über den Server nicht verfügbar ist. Verbindungsstatus, letzte Lesung und «trotzdem übernehmen» klappen erst auf, wenn der Leser ein
 * ist oder ein Abruf etwas gemeldet hat. */
export default function TagReaderButton({ reader, hint }: { reader: TagReader; hint?: string }) {
  if (!reader.available && !reader.canChooseWay) return null
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <TagReaderToggle reader={reader} />
        <TagReaderFetchButtons reader={reader} />
        {/* «Leser ein» ist breiter: dann nur das Symbol, sonst bricht die Zeile am Handy um und alles springt */}
        <TagReaderWayButton reader={reader} compact={reader.on} />
      </div>
      <TagReaderPanel reader={reader} hint={hint} />
    </div>
  )
}

/** Nur der Knopf — für Layouts, in denen der Status (TagReaderPanel) an anderer Stelle aufklappt. */
export function TagReaderToggle({ reader, className = '' }: { reader: TagReader; className?: string }) {
  if (!reader.available) return null
  const { on } = reader
  return (
    <button
      type="button"
      onClick={() => reader.setOn(!on)}
      disabled={reader.fetching}
      aria-pressed={on}
      className={`flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border-2 px-3 text-sm font-semibold disabled:opacity-50 ${
        on ? 'border-green-700 bg-green-700 text-white' : 'border-gray-400 bg-white text-gray-800'
      } ${className}`}
    >
      📡 {on ? 'Leser ein' : 'Leser'}
    </button>
  )
}

const iconButton = 'grid min-h-11 w-11 shrink-0 place-items-center rounded-lg border-2 border-brand-700 bg-white text-brand-700 disabled:opacity-50'
const icon = { 'aria-hidden': true, viewBox: '0 0 24 24', className: 'h-6 w-6', fill: 'none', stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** Aus dem Speicher des Geräts holen (gleiche Symbole wie in der Milchwägung): ⬇ neuste Lesungen, ☰↓ ganze Gruppen
 * (nur in Masken für mehrere Tiere). Eigenständig für Layouts, die TagReaderToggle und TagReaderPanel getrennt setzen. */
export function TagReaderFetchButtons({ reader }: { reader: TagReader }) {
  const [showGroups, setShowGroups] = useState(false)
  if (!reader.available) return null
  const stops = reader.way === 'server' ? ' Ein laufender Leser wird dafür ausgeschaltet.' : ''
  return (
    <>
      <button
        type="button"
        onClick={() => void reader.fetchNewest()}
        disabled={reader.fetching}
        aria-label="Neuste Lesungen holen"
        title={
          reader.multi
            ? `Neuste lesen: holt die letzten (höchstens 12) Lesungen der letzten Gruppe aus dem Gerät.${stops}`
            : `Neuste lesen: holt die letzte Lesung aus dem Gerät.${stops}`
        }
        className={iconButton}
      >
        <svg {...icon}>
          <path d="M12 4v12m0 0-5-5m5 5 5-5M5 20h14" />
        </svg>
      </button>
      {reader.multi && (
        <button
          type="button"
          onClick={() => setShowGroups(true)}
          disabled={reader.fetching}
          aria-label="Gruppe vom Gerät lesen"
          title={`Gruppe lesen: Gruppen auf dem Gerät auswählen und ganz holen.${stops}`}
          className={iconButton}
        >
          <svg {...icon}>
            <path d="M3 6h9M3 11h9M3 16h6M18 5v13m0 0-3.5-3.5m3.5 3.5 3.5-3.5" />
          </svg>
        </button>
      )}
      {showGroups && <TagReaderGroupsDialog reader={reader} onClose={() => setShowGroups(false)} />}
    </>
  )
}

const WAY_ICON: Record<ReaderWay, string> = {
  server: 'M4 11 12 4l8 7v9H4zM10 20v-5h4v5',
  bluetooth: 'm7 7.5 10 9-5 4.5V3l5 4.5-10 9',
  wlan: 'M3.5 9.5a12 12 0 0 1 17 0M7 13a7 7 0 0 1 10 0M10.3 16.4a2.4 2.4 0 0 1 3.4 0M12 19.5v.01',
}

/** Knopf «Verbindung»: zeigt den Weg zum Lesegerät (Hofnetz, Bluetooth, WLAN direkt) und öffnet die Auswahl. Nur wo
 * dieser Browser eine Wahl hat. `compact`: nur das Symbol, für enge Zeilen. */
export function TagReaderWayButton({ reader, compact = false }: { reader: Pick<TagReader, 'way' | 'canChooseWay' | 'available'>; compact?: boolean }) {
  const [open, setOpen] = useState(false)
  const { phase } = useDirectState()
  if (!reader.canChooseWay) return null
  const { way } = reader
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Verbindung zum Lesegerät: ${WAY_LABEL[way]}`}
        title={`Verbindung zum Lesegerät: ${WAY_LABEL[way]}`}
        className={`relative flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border-2 border-gray-400 bg-white text-left text-gray-800 ${compact ? 'w-11' : 'px-2.5'}`}
      >
        <svg {...icon} className="h-5 w-5 shrink-0" strokeWidth={2}>
          <path d={WAY_ICON[way]} />
        </svg>
        {!compact && (
          <span className="whitespace-nowrap leading-tight">
            <span className="block text-xs text-gray-600">Verbindung</span>
            <span className="block text-sm font-semibold">{WAY_LABEL[way]}</span>
          </span>
        )}
        {way !== 'server' && phase !== 'off' && <span className={`absolute right-1 top-1 h-2 w-2 rounded-full ${DOT[phase]}`} aria-hidden />}
      </button>
      {open && <TagReaderWayDialog reader={reader} onClose={() => setOpen(false)} />}
    </>
  )
}

function TakeIgnored({ reader }: { reader: TagReader }) {
  if (!reader.ignored) return null
  return (
    <button type="button" onClick={reader.takeIgnored} className="min-h-11 rounded-lg border-2 border-amber-600 bg-white px-3 text-sm font-semibold text-amber-900">
      {reader.ignored.read.earTag} trotzdem übernehmen
    </button>
  )
}

/** Status des eingeschalteten Lesers; ist er aus, nur die Meldung eines Abrufs oder ein Verbindungsfehler. */
export function TagReaderPanel({ reader, hint }: { reader: TagReader; hint?: string }) {
  if (!reader.available) return null
  const { on, phase, message, reads } = reader
  if (!on) {
    if (!message) return null
    return (
      <div className="space-y-1.5 rounded-lg border border-gray-300 bg-white py-1 pl-3 text-sm" role="status" aria-live="polite">
        <div className="flex items-center gap-1">
          <span className={`min-w-0 flex-1 break-words font-medium ${TONE[message.tone ?? 'ok']}`}>{message.text}</span>
          {!reader.fetching && (
            <button type="button" onClick={() => reader.setOn(false)} aria-label="Meldung schliessen" className="grid h-11 w-11 shrink-0 place-items-center text-lg text-gray-600">
              ✕
            </button>
          )}
        </div>
        <TakeIgnored reader={reader} />
      </div>
    )
  }
  return (
    <div className="space-y-1.5 rounded-lg border border-green-700/40 bg-green-50 px-3 py-2 text-sm" role="status" aria-live="polite">
      <div className="flex items-center gap-2">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[phase]}`} aria-hidden />
        <span className={`min-w-0 flex-1 font-medium ${TONE[message?.tone ?? 'ok']}`}>{message?.text ?? 'Verbinde …'}</span>
        {reads > 0 && <span className="shrink-0 tabular-nums text-xs text-gray-600">{reads} gelesen</span>}
      </div>
      <TakeIgnored reader={reader} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-700">
        <label className="flex min-h-11 items-center gap-1.5">
          <input type="checkbox" checked={reader.allowDuplicates} onChange={(e) => reader.setAllowDuplicates(e.target.checked)} />
          Doppelte zulassen
        </label>
        {hint && <span>{hint}</span>}
      </div>
    </div>
  )
}

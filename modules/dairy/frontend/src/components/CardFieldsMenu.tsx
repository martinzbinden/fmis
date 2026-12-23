import { useEffect, useRef, useState } from 'react'
import { CARD_FIELDS, type CardFieldKey } from '../lib/cardFields'
import { cardProfiles, profileDefaults, profileLabel, type CardMode, type CardProfile } from '../lib/cardProfiles'

/** Aufklappmenü «Karte»: was steht auf den Dashboard-Karten. «Kurzfassung»: kleine Tier-Info, nichts zu wählen
 * (components/animalInfo/CardSummary.tsx). «Nach Tier»: je Profil (laktierend,
 * Lamm, Rind, galt, Bock; lib/cardProfiles.ts) eine eigene Auswahl mit Vorgabe; «Eigene Auswahl»: eine für alle Karten. */
export default function CardFieldsMenu({
  species,
  mode,
  onMode,
  selected,
  onChange,
  profileFields,
  onProfileChange,
  onProfileReset,
  profileCounts,
}: {
  species: 'sheep' | 'cattle'
  mode: CardMode
  onMode: (m: CardMode) => void
  /** eigene Auswahl (Modus «eigene») */
  selected: CardFieldKey[]
  onChange: (next: CardFieldKey[]) => void
  /** Felder je Profil (Modus «tier») */
  profileFields: Record<CardProfile, CardFieldKey[]>
  onProfileChange: (p: CardProfile, next: CardFieldKey[]) => void
  onProfileReset: (p: CardProfile) => void
  /** Anzahl Tiere je Profil (Reiter) */
  profileCounts?: Record<CardProfile, number>
}) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<CardProfile>('laktierend')
  const root = useRef<HTMLDivElement>(null)
  const fields = CARD_FIELDS.filter((f) => !f.species || f.species === species)
  const current = mode === 'tier' ? profileFields[tab] : selected
  const set = (next: CardFieldKey[]) => (mode === 'tier' ? onProfileChange(tab, next) : onChange(next))
  const chosen = fields.filter((f) => selected.includes(f.key))
  const isDefault = mode === 'tier' && (() => {
    const d = profileDefaults(tab, species)
    return d.length === current.length && d.every((k) => current.includes(k))
  })()

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const toggle = (k: CardFieldKey) => set(current.includes(k) ? current.filter((x) => x !== k) : [...current, k])
  const seg = (on: boolean) => `min-h-11 flex-1 px-2 text-sm leading-tight ${on ? 'bg-brand-700 font-semibold text-white' : 'bg-white text-gray-800 active:bg-gray-100'}`

  return (
    <div ref={root} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="true" className="min-h-11 rounded-lg border-2 border-gray-300 bg-white px-3 text-sm">
        {mode === 'kurz' ? 'Karte: Kurzfassung' : mode === 'tier' ? 'Karte: nach Tier' : `Karte (${chosen.length}/${fields.length})`} ▾
      </button>
      {open && (
        <div role="group" aria-label="Eigenschaften auf der Karte" className="absolute right-0 z-30 mt-1 max-h-[75vh] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-gray-300 bg-white p-2 shadow-xl">
          <div role="radiogroup" aria-label="Auswahl der Felder" className="mb-2 flex overflow-hidden rounded-lg border-2 border-gray-300">
            <button type="button" role="radio" aria-checked={mode === 'kurz'} onClick={() => onMode('kurz')} className={seg(mode === 'kurz')}>
              Kurzfassung
            </button>
            <button type="button" role="radio" aria-checked={mode === 'tier'} onClick={() => onMode('tier')} className={seg(mode === 'tier')}>
              Felder nach Tier
            </button>
            <button type="button" role="radio" aria-checked={mode === 'eigene'} onClick={() => onMode('eigene')} className={seg(mode === 'eigene')}>
              Eigene Auswahl
            </button>
          </div>
          {mode === 'kurz' ? (
            <div className="space-y-1.5 px-1 pb-1 text-sm text-gray-700">
              <p>
                Kleine Tier-Info: das Wichtigste nach Lebensphase. Laktierend: letzte Wägung, Index, Milchkurve, Gehalte; {species === 'sheep' ? 'Lämmer' : 'Kälber'}: Gewicht und Zunahme; galt: Termin und letzte Laktation
                {species === 'cattle' && '; Rinder: Gewicht, Fortpflanzung, Schlachtwert'}. Antippen zeigt alles.
              </p>
              <p className="text-xs text-gray-600">Der Export (⋮ in der Spalte) enthält die Felder von «Felder nach Tier».</p>
            </div>
          ) : (
            <>
              {mode === 'tier' && (
                <>
                  <p className="mb-1 px-1 text-xs text-gray-600">Jede Karte zeigt die Felder ihres Tiers: laktierend, {species === 'sheep' ? 'Lamm' : 'Kalb/Jungvieh'} (unter 12 Monaten, ohne Geburt), {species === 'cattle' && 'Rind (weiblich ab 12 Monaten, ohne Abkalbung), '}galt oder {species === 'sheep' ? 'Bock' : 'Stier'}.</p>
                  <div role="tablist" aria-label="Tiere" className={`mb-2 grid gap-1 ${species === 'cattle' ? 'grid-cols-3' : 'grid-cols-[1.35fr_1.2fr_0.9fr_0.9fr]'}`}>
                    {cardProfiles(species).map((p) => (
                      <button
                        key={p}
                        type="button"
                        role="tab"
                        aria-selected={tab === p}
                        onClick={() => setTab(p)}
                        className={`min-h-11 rounded-lg border-2 px-0.5 text-xs leading-tight ${tab === p ? 'border-brand-700 bg-brand-50 font-semibold text-brand-900' : 'border-gray-200 text-gray-800 active:bg-gray-100'}`}
                      >
                        {profileLabel(p, species)}
                        {profileCounts && <span className="block text-[0.7rem] font-normal text-gray-600">{profileCounts[p]}</span>}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="mb-1 flex gap-2">
                <button type="button" onClick={() => set(fields.map((f) => f.key))} className="min-h-11 flex-1 rounded-lg border-2 border-gray-300 px-2 text-sm font-semibold">
                  Alle
                </button>
                <button type="button" onClick={() => set([])} className="min-h-11 flex-1 rounded-lg border-2 border-gray-300 px-2 text-sm font-semibold">
                  Keine
                </button>
              </div>
              {mode === 'tier' && (
                <button type="button" onClick={() => onProfileReset(tab)} disabled={isDefault} className="mb-1 min-h-11 w-full rounded-lg border-2 border-gray-300 px-2 text-sm disabled:opacity-40">
                  Vorgabe wiederherstellen
                </button>
              )}
              <ul role={mode === 'tier' ? 'tabpanel' : undefined} aria-label={mode === 'tier' ? profileLabel(tab, species) : undefined}>
                {fields.map((f) => (
                  <li key={f.key}>
                    <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded px-1 py-1.5 active:bg-gray-100">
                      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700" checked={current.includes(f.key)} onChange={() => toggle(f.key)} />
                      <span className="text-sm text-gray-900">
                        {f.label}
                        <span className="block text-xs text-gray-600">{f.hint}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  )
}

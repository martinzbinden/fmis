import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { PGlite } from '@electric-sql/pglite'
import { getDbOpenStep, STEP_TEXT } from './dbOpenStep'
import { errorText } from './toast'

/** Ab dann ist es kein normales Öffnen mehr (sonst 1–4 s auch auf dem Handy). */
const SLOW_AFTER_S = 8

/** Dauert das Öffnen ungewöhnlich lange: sagen woran es liegt und was hilft, statt endlos zu drehen. */
function SlowOpenHint() {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const t = setInterval(() => setSeconds(Math.round((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(t)
  }, [])
  if (seconds < SLOW_AFTER_S) return null
  return (
    <div role="status" className="mx-auto mt-5 max-w-sm rounded-xl border border-amber-300 bg-amber-50 p-4 text-left text-sm text-amber-900">
      <p className="font-semibold">Das dauert länger als üblich.</p>
      <p className="mt-1">
        Meist ist fmis noch in einem anderen Fenster offen, zum Beispiel in Chrome neben der App vom Startbildschirm. Schliesse die
        anderen fmis-Fenster, dann geht es hier weiter. Sonst neu laden. Gespeicherte Daten bleiben erhalten.
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="mt-3 min-h-11 w-full rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white active:bg-brand-700"
      >
        Neu laden
      </button>
      <p className="mt-2 text-xs text-amber-800">
        Schritt: {STEP_TEXT[getDbOpenStep()]} · seit {seconds} s
      </p>
    </div>
  )
}

/**
 * Generischer pglite-Context — nimmt eine beliebige getDb()-Funktion entgegen
 * (jedes Modul liefert seine eigene, siehe modules/<name>/frontend/src/db/pglite.ts).
 * Alle Module teilen sich EINE pglite-Datenbank mit je einem eigenen
 * Postgres-Schema (siehe core/frontend/src/db.ts) — für Konsumenten dieses
 * Contexts unsichtbar, jedes Modul sieht weiterhin nur seine eigenen
 * Tabellen. Ein <DbProvider> wird pro aktiver Modul-Route gemountet (siehe
 * module.tsx je Modul), nicht global — initialisiert (Migrationen, Übernahme
 * alter Lokaldaten) wird dadurch nur das Schema, das gerade besucht wird.
 */
const DbContext = createContext<PGlite | null>(null)

export function DbProvider({
  getDb,
  children,
}: {
  getDb: () => Promise<PGlite>
  children: ReactNode
}) {
  const [db, setDb] = useState<PGlite | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getDb()
      .then((pg) => {
        if (!cancelled) setDb(pg)
      })
      .catch((err) => {
        console.error('pglite Initialisierung fehlgeschlagen', err)
        if (!cancelled) setError(errorText(err))
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getDb])

  if (error) {
    return (
      <div className="flex h-screen items-center justify-center p-6 text-center">
        <div>
          <p className="text-lg font-semibold text-red-700">Datenbank-Fehler</p>
          <p className="mt-2 text-sm text-gray-600">{error}</p>
        </div>
      </div>
    )
  }

  if (!db) {
    return (
      <div className="flex h-screen items-center justify-center p-4">
        <div className="text-center">
          <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-4 border-brand-200 border-t-brand-600" />
          <p className="text-sm text-gray-500">Datenbank wird initialisiert…</p>
          <SlowOpenHint />
        </div>
      </div>
    )
  }

  return <DbContext.Provider value={db}>{children}</DbContext.Provider>
}

export function useDb(): PGlite {
  const db = useContext(DbContext)
  if (!db) throw new Error('useDb() ausserhalb von <DbProvider> verwendet')
  return db
}

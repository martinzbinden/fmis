import { useCallback, useEffect, useState } from 'react'
import { createKiSchluessel, KiUebersicht, loadKiZugang, NeuerKiSchluessel, revokeKiSchluessel, setupLines, shortDateTime } from './kiZugang'
import { errorText, notifyError, notifyInfo } from './toast'

/** Text in die Zwischenablage; ohne Clipboard-API (http, alter Browser) Hinweis statt Fehler. */
async function copy(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    notifyInfo(`${what} kopiert.`)
  } catch {
    notifyError('Kopieren ging nicht. Bitte den Text markieren und von Hand kopieren.')
  }
}

function CopyBlock({ label, text, what }: { label: string; text: string; what: string }) {
  return (
    <div className="mt-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-gray-700">{label}</span>
        <button type="button" onClick={() => void copy(text, what)} className="min-h-11 rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium text-gray-900 active:bg-gray-100">
          Kopieren
        </button>
      </div>
      <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-gray-900 p-2 font-mono text-xs text-gray-100">{text}</pre>
    </div>
  )
}

/** Einmalige Anzeige eines neuen Schlüssels mit den Zeilen für Claude Code und Gemini CLI. */
function NewKeyBox({ created, onClose }: { created: NeuerKiSchluessel; onClose: () => void }) {
  const lines = setupLines(window.location.origin, created.schluessel)
  return (
    <div className="mt-2 rounded-lg border-2 border-amber-400 bg-amber-50 p-3">
      <p className="text-sm font-semibold text-gray-900">Schlüssel «{created.name}»: jetzt kopieren, er wird nur dieses eine Mal angezeigt.</p>
      <p className="mt-1 text-xs text-gray-700">Gültig bis {shortDateTime(created.ablauf)}. Wie ein Passwort behandeln: nicht in Chats, Tickets oder Repos.</p>
      <CopyBlock label="Schlüssel" text={created.schluessel} what="Schlüssel" />
      <CopyBlock label="Claude Code (Terminal)" text={lines.claude} what="Befehl für Claude Code" />
      <CopyBlock label="Gemini CLI (Terminal)" text={lines.geminiCommand} what="Befehl für Gemini CLI" />
      <CopyBlock label="Gemini CLI: oder Eintrag in ~/.gemini/settings.json" text={lines.geminiSettings} what="Eintrag für Gemini CLI" />
      <button type="button" onClick={onClose} className="mt-3 min-h-11 w-full rounded-lg bg-brand-700 px-4 font-semibold text-white">
        Kopiert, ausblenden
      </button>
    </div>
  )
}

/** KI-Zugang im Profil (nur Admins mit persönlicher Anmeldung, siehe ProfilePanel): Schlüssel für /mcp. */
export default function KiZugang() {
  const [data, setData] = useState<KiUebersicht | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [tage, setTage] = useState(90)
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<NeuerKiSchluessel | null>(null)

  const reload = useCallback(async () => {
    try {
      setData(await loadKiZugang())
      setFailed(null)
    } catch (e) {
      setFailed(errorText(e))
    }
  }, [])
  useEffect(() => {
    void reload()
  }, [reload])

  async function create() {
    setBusy(true)
    try {
      const n = await createKiSchluessel(name.trim(), tage)
      setCreated(n)
      setName('')
      await reload()
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function revoke(id: string, label: string) {
    if (!window.confirm(`Schlüssel «${label}» widerrufen?\n\nDie KI kommt damit sofort nicht mehr an die Daten. Das lässt sich nicht rückgängig machen; für einen neuen Zugang einen neuen Schlüssel anlegen.`)) return
    try {
      await revokeKiSchluessel(id)
      notifyInfo('Widerrufen.')
      await reload()
    } catch (e) {
      notifyError(errorText(e))
    }
  }

  const input = 'min-h-11 w-full rounded-lg border border-gray-300 px-3 text-base'
  const maxTage = data?.max_tage ?? 365
  return (
    <>
      <h3 className="mb-1 mt-4 text-sm font-bold text-gray-800">KI-Zugang</h3>
      <p className="mb-2 text-xs text-gray-600">
        Persönliche Schlüssel, mit denen Claude Code oder Gemini CLI am Laptop die Daten lesen kann (nur lesen, nie ändern). Nur aus dem Heimnetz erreichbar.
      </p>
      {failed && <p className="mb-2 rounded bg-red-50 p-2 text-sm text-red-800">{failed}</p>}
      {data && !data.aktiv && <p className="mb-2 rounded bg-amber-50 p-2 text-sm text-amber-900">Die Schnittstelle ist auf diesem Server nicht in Betrieb{data.grund ? ` (${data.grund})` : ''}.</p>}

      {created && <NewKeyBox created={created} onClose={() => setCreated(null)} />}

      <ul className="my-2 divide-y rounded-lg bg-white text-sm">
        {(data?.schluessel ?? []).map((k) => (
          <li key={k.id} className="flex items-center gap-2 px-3 py-1.5">
            <span className="min-w-0 flex-1">
              <span className={`block font-medium ${k.gilt ? 'text-gray-900' : 'text-gray-500 line-through'}`}>{k.name}</span>
              <span className="block text-xs text-gray-600">
                angelegt {shortDateTime(k.angelegt)} · {k.widerrufen ? `widerrufen ${shortDateTime(k.widerrufen)}` : `läuft ab ${shortDateTime(k.ablauf)}`}
              </span>
              <span className="block text-xs text-gray-600">zuletzt benutzt {k.zuletzt ? shortDateTime(k.zuletzt) : 'nie'}</span>
            </span>
            {k.gilt && (
              <button type="button" onClick={() => void revoke(k.id, k.name)} className="min-h-11 shrink-0 rounded-lg px-3 text-sm font-medium text-red-700 active:bg-red-50">
                Widerrufen
              </button>
            )}
          </li>
        ))}
        {data && data.schluessel.length === 0 && <li className="px-3 py-2 text-gray-600">Noch keine.</li>}
      </ul>

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          void create()
        }}
      >
        <label className="block text-xs text-gray-700">
          Name (wofür, z.B. «Laptop Claude»)
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={input} autoComplete="off" />
        </label>
        <label className="block text-xs text-gray-700">
          Laufzeit in Tagen (höchstens {maxTage})
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={maxTage}
            value={tage}
            onChange={(e) => setTage(Math.max(1, Math.min(maxTage, Math.round(Number(e.target.value) || 1))))}
            className={input}
          />
        </label>
        <button type="submit" disabled={busy || !name.trim()} className="min-h-11 rounded-lg bg-brand-700 px-4 font-semibold text-white disabled:bg-gray-400">
          Neuer Schlüssel
        </button>
      </form>

      {data && data.zugriffe.length > 0 && (
        <>
          <h4 className="mb-1 mt-3 text-xs font-bold text-gray-800">Letzte Zugriffe</h4>
          <ul className="divide-y rounded-lg bg-white text-xs">
            {data.zugriffe.map((z, i) => (
              <li key={`${z.zeit}-${i}`} className="px-3 py-1.5">
                <div className="flex flex-wrap justify-between gap-x-2">
                  <span className="font-medium text-gray-900">
                    {z.ok ? '✓' : '✕'} {z.werkzeug}
                    {z.zeilen != null ? ` · ${z.zeilen} Zeilen` : ''}
                    {z.dauer_ms != null ? ` · ${z.dauer_ms} ms` : ''}
                  </span>
                  <span className="text-gray-600">
                    {shortDateTime(z.zeit)} · {z.schluessel}
                  </span>
                </div>
                {z.abfrage && <code className="mt-0.5 block truncate text-gray-700" title={z.abfrage}>{z.abfrage}</code>}
                {z.fehler && <span className="mt-0.5 block text-red-700">{z.fehler}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

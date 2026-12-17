import { useCallback, useEffect, useRef, useState } from 'react'
import DeviceScanner from './DeviceScanner'
import SidePanel from './SidePanel'
import { useOpenPanel } from './headerPanel'
import {
  DeviceApiError,
  IDLE_OPTIONS,
  MAX_READ_DAYS,
  MAX_WRITE_HOURS,
  approveDevice,
  clockText,
  codeFromScan,
  deviceErrorText,
  endRemoteDevice,
  formatCode,
  listDevices,
  lookupDevice,
  normalizeCode,
  type DeviceRow,
  type Level,
  type Lookup,
} from './deviceSession'
import { errorText, notifyError, notifyInfo } from './toast'

const LEVEL_TEXT: Record<string, string> = { alles: 'Alles ausser Verwaltung', alltag: 'Stall und Feld', lesen: 'Nur lesen' }
const LEVEL_HELP: Record<Level, string> = {
  alles: 'Wie du, aber ohne Verwaltung und Import.',
  alltag: 'Was die Rolle «Mitarbeit» darf, höchstens wie du.',
  lesen: 'Ansehen, nichts ändern.',
}

const dateText = (iso: string) => {
  const d = new Date(iso)
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`
}
const dateTimeText = (iso: string) => clockText(Date.parse(iso)) + (new Date().toDateString() === new Date(iso).toDateString() ? '' : ` (${dateText(iso)})`)

type Step = { name: 'scan' } | { name: 'review'; code: string; info: Lookup } | { name: 'done'; deviceName: string; until: string; pending: number }

/**
 * Gerät freigeben (Handy): 1. QR-Code scannen oder Code eintippen, 2. prüfen und Umfang wählen, 3. Bestätigung.
 * Freigegeben wird nie von selbst, nur mit dem Knopf. `initialCode`: Code aus der Adresse (/freigabe#CODE).
 */
export default function DeviceApproval({ initialCode, onFinished }: { initialCode?: string; onFinished?: () => void }) {
  const [step, setStep] = useState<Step>({ name: 'scan' })
  const [camera, setCamera] = useState(false)
  const [typed, setTyped] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  const look = useCallback(async (code: string) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setMessage(null)
    try {
      const info = await lookupDevice(code)
      setCamera(false)
      setStep({ name: 'review', code, info })
    } catch (e) {
      setMessage(deviceErrorText(e))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [])

  // Code aus der Adresse: nachschlagen (nicht freigeben)
  const started = useRef(false)
  useEffect(() => {
    if (initialCode && !started.current) {
      started.current = true
      void look(initialCode)
    }
  }, [initialCode, look])

  const onScanned = useCallback(
    (text: string) => {
      if (busyRef.current) return
      const code = codeFromScan(text, window.location.origin)
      if (!code) {
        setMessage('Das ist kein FMIS-Code.')
        return
      }
      void look(code)
    },
    [look],
  )

  if (step.name === 'review') {
    return (
      <Review
        code={step.code}
        info={step.info}
        onBack={() => {
          setStep({ name: 'scan' })
          setMessage(null)
        }}
        onApproved={(deviceName, until) => setStep({ name: 'done', deviceName, until, pending: step.info.pending_rows })}
        onLost={(text) => {
          setStep({ name: 'scan' })
          setMessage(text)
        }}
      />
    )
  }

  if (step.name === 'done') {
    return (
      <div className="space-y-3 text-sm">
        <div className="rounded-xl bg-emerald-50 p-4 text-emerald-900">
          <p className="text-base font-bold">Gerät freigegeben</p>
          <p className="mt-1">
            «{step.deviceName}» geht jetzt von selbst weiter. Ohne Bedienung endet die Freigabe: {dateTimeText(step.until)}.
          </p>
          {step.pending > 0 && <p className="mt-1">{step.pending} {step.pending === 1 ? 'Eingabe' : 'Eingaben'} von vorher {step.pending === 1 ? 'wird' : 'werden'} jetzt gesendet.</p>}
        </div>
        <button type="button" onClick={() => setStep({ name: 'scan' })} className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-4 font-semibold text-gray-800 active:bg-gray-100">
          Weiteres Gerät freigeben
        </button>
        {onFinished && (
          <button type="button" onClick={onFinished} className="min-h-11 w-full rounded-lg bg-brand-700 px-4 font-semibold text-white active:bg-brand-800">
            Fertig
          </button>
        )}
      </div>
    )
  }

  const code = normalizeCode(typed)
  return (
    <div className="space-y-3 text-sm">
      <p className="text-gray-700">Auf dem Gerät erscheint ein QR-Code. Hier scannen oder den Code eintippen.</p>
      {camera ? (
        <>
          <DeviceScanner onText={onScanned} />
          <button type="button" onClick={() => setCamera(false)} className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-4 font-semibold text-gray-800 active:bg-gray-100">
            Kamera ausschalten
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setCamera(true)} disabled={busy} className="min-h-12 w-full rounded-lg bg-brand-700 px-4 font-semibold text-white active:bg-brand-800 disabled:opacity-50">
          📷 QR-Code scannen
        </button>
      )}
      {message && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
          {message}
        </p>
      )}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (code) void look(code)
          else setMessage('Der Code hat 8 Zeichen, zum Beispiel ABCD-2345.')
        }}
      >
        <label className="block text-xs text-gray-700">
          Oder Code eintippen
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value.toUpperCase())}
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={12}
            placeholder="ABCD-2345"
            className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 px-3 font-mono text-base tracking-widest"
          />
        </label>
        <button type="submit" disabled={busy || !typed.trim()} className="min-h-11 w-full rounded-lg border border-brand-700 bg-white px-4 font-semibold text-brand-800 active:bg-brand-50 disabled:opacity-50">
          {busy ? 'Suche…' : 'Weiter'}
        </button>
      </form>
    </div>
  )
}

/** Schritt 2: Was wird freigegeben? Hinweise, Umfang, Dauer. */
function Review({ code, info, onBack, onApproved, onLost }: { code: string; info: Lookup; onBack: () => void; onApproved: (name: string, until: string) => void; onLost: (text: string) => void }) {
  const [level, setLevel] = useState<Level>((['alles', 'alltag', 'lesen'] as const).find((l) => l === info.level) ?? 'alles')
  const [idle, setIdle] = useState<number>(IDLE_OPTIONS.find((h) => h === info.idle_hours) ?? 6)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function approve() {
    setBusy(true)
    setError(null)
    try {
      const r = await approveDevice(code, level, idle)
      onApproved(r.device_name, r.active_until)
    } catch (e) {
      // Code inzwischen abgelaufen oder von jemand anderem freigegeben: zurück zum Scannen
      if (e instanceof DeviceApiError && e.status === 404) onLost(deviceErrorText(e))
      else setError(deviceErrorText(e))
    } finally {
      setBusy(false)
    }
  }

  const limit = level === 'lesen' ? `${MAX_READ_DAYS} Tagen` : `${MAX_WRITE_HOURS} Stunden`
  const radio = 'flex min-h-11 items-start gap-2 rounded-lg bg-white px-3 py-2 text-gray-900'
  return (
    <div className="space-y-3 text-sm">
      <div className="rounded-xl bg-white p-3 shadow-sm">
        <p className="text-xs text-gray-600">Gerät</p>
        <p className="text-lg font-bold text-gray-900">{info.device_name}</p>
        <p className="mt-1 text-xs text-gray-600">Code zum Vergleichen mit dem Bildschirm</p>
        <p className="font-mono text-2xl font-bold tracking-widest text-gray-900">{formatCode(code)}</p>
        <p className="mt-2 text-gray-700">
          {info.last_approved_at
            ? `Zuletzt freigegeben am ${dateText(info.last_approved_at)} von ${info.last_approved_by ?? 'unbekannt'}.`
            : <strong className="text-gray-900">Dieses Gerät wurde noch nie freigegeben.</strong>}
        </p>
      </div>

      {info.same_network === false && (
        <p role="alert" className="rounded-lg bg-amber-100 p-3 font-semibold text-amber-950">
          Das Gerät ist in einem anderen Netz als dieses Handy. Nur freigeben, wenn du es vor dir siehst.
        </p>
      )}
      {info.pending_rows > 0 && (
        <p className="rounded-lg bg-sky-50 p-3 text-sky-900">
          {info.pending_rows} {info.pending_rows === 1 ? 'Eingabe' : 'Eingaben'} von vorher {info.pending_rows === 1 ? 'wird' : 'werden'} nach der Freigabe gesendet. Im Verlauf bleibt der Name der Person, unter der sie erfasst wurden.
        </p>
      )}

      <fieldset className="space-y-1">
        <legend className="mb-1 font-bold text-gray-800">Umfang</legend>
        {(['alles', 'alltag', 'lesen'] as const).map((l) => (
          <label key={l} className={radio}>
            <input type="radio" name="dev-level" checked={level === l} onChange={() => setLevel(l)} className="mt-1" />
            <span>
              <span className="block font-medium">{LEVEL_TEXT[l]}</span>
              <span className="block text-xs text-gray-600">{LEVEL_HELP[l]}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="mb-1 font-bold text-gray-800">Dauer ohne Bedienung</legend>
        <div className="flex gap-2">
          {IDLE_OPTIONS.map((h) => (
            <label key={h} className={`${radio} flex-1 items-center justify-center`}>
              <input type="radio" name="dev-idle" checked={idle === h} onChange={() => setIdle(h)} />
              <span className="font-medium">{h} h</span>
            </label>
          ))}
        </div>
        <p className="text-xs text-gray-600">Spätestens nach {limit} braucht es einen neuen Scan.</p>
      </fieldset>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
          {error}
        </p>
      )}
      <button type="button" onClick={() => void approve()} disabled={busy} className="min-h-12 w-full rounded-lg bg-brand-700 px-4 font-semibold text-white active:bg-brand-800 disabled:opacity-50">
        {busy ? 'Gebe frei…' : 'Gerät freigeben'}
      </button>
      <button type="button" onClick={onBack} disabled={busy} className="min-h-11 w-full rounded-lg px-4 font-semibold text-gray-700 underline active:bg-gray-100">
        Abbrechen
      </button>
    </div>
  )
}

/** Laufende Freigaben: die eigenen, mit Benutzerverwaltung alle. «Beenden» mit Rückfrage. */
function RunningDevices({ reload }: { reload: number }) {
  const [rows, setRows] = useState<DeviceRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let active = true
    listDevices()
      .then((r) => active && (setRows(r), setError(null)))
      .catch((e) => active && setError(errorText(e)))
    return () => {
      active = false
    }
  }, [reload, tick])

  async function end(r: DeviceRow) {
    if (!window.confirm(`Freigabe von «${r.device_name}» (${r.email}) beenden? Das Gerät ist dann gesperrt, bis jemand es neu freigibt.`)) return
    try {
      await endRemoteDevice(r.id)
      notifyInfo('Freigabe beendet. Das Gerät merkt es bei der nächsten Anfrage.')
      setTick((n) => n + 1)
    } catch (e) {
      notifyError(deviceErrorText(e))
    }
  }

  return (
    <>
      <h3 className="mb-1 mt-6 text-sm font-bold text-gray-800">Freigegebene Geräte</h3>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {rows && rows.length === 0 && <p className="text-sm text-gray-600">Im Moment ist kein Gerät freigegeben.</p>}
      <ul className="divide-y rounded-lg bg-white text-sm">
        {(rows ?? []).map((r) => (
          <li key={r.id} className="flex items-start gap-2 px-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-gray-900">{r.device_name}</span>
              <span className="block truncate text-xs text-gray-600">{r.email}</span>
              <span className="block text-xs text-gray-600">
                {r.readonly ? 'Nur lesen' : LEVEL_TEXT[r.level] ?? r.level} · bis {dateTimeText(r.active_until)}
                {r.last_active_at ? ` · zuletzt benutzt ${dateTimeText(r.last_active_at)}` : ''}
              </span>
            </span>
            <button type="button" onClick={() => void end(r)} className="min-h-11 shrink-0 rounded-lg border border-red-300 px-3 font-semibold text-red-800 active:bg-red-50">
              Beenden
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

/** Seitenfenster «Gerät freigeben» aus dem Profil-Menü: Freigabe und darunter die laufenden Freigaben. */
export function DevicesPanel() {
  const open = useOpenPanel() === 'geraete'
  const [round, setRound] = useState(0)
  return (
    <SidePanel panel="geraete" title="Gerät freigeben">
      {/* beim erneuten Öffnen frisch beginnen (Kamera aus, Liste neu) */}
      {open && (
        <>
          <DeviceApproval key={round} onFinished={() => setRound((n) => n + 1)} />
          <RunningDevices reload={round} />
        </>
      )}
    </SidePanel>
  )
}

import { useEffect, useRef, useState } from 'react'
import { localTodayIso } from '@fmis/core/dates'
import MilkTankFields, { Field, fieldClass } from '../components/MilkTankFields'
import { addDays } from '../lib/format'
import { alreadyMilked, PUBLIC_BACK_DAYS, readMemory, rememberReport, sendReport } from '../lib/milkReport'
import { checkInput, emptyInput, kgText, PUBLIC_WITHDRAWAL_MAX, purposeLabel, type TankInput, type TankKind, type TankValues } from '../lib/milkTank'

const dayLabel = (iso: string, back: number) => `${['Heute', 'Gestern', 'Vorgestern'][back] ?? ''} (${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.)`

/** /milchmeldung/<instanz>/<token>: Milch melden ohne Anmeldung (QR-Code beim Melkstand). Ohne AppShell und ohne
 * lokale Datenbank (frontend/src/App.tsx, main.tsx); die Seite kann nur senden, nichts lesen. */
export default function MilkReport({ link }: { link: { moduleKey: string; token: string } }) {
  const { moduleKey, token } = link
  const [today, setToday] = useState(() => localTodayIso())
  const [date, setDate] = useState(today)
  const [input, setInput] = useState<TankInput>(() => emptyInput('gemolken', readMemory(moduleKey).name))
  const [error, setError] = useState<string | null>(null)
  /** Rückfragen, bevor gesendet wird */
  const [doubts, setDoubts] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ values: TankValues; date: string } | null>(null)
  // dieselben Angaben nochmals gesendet (Netzunterbruch): gleiche Kennung, damit nichts doppelt zählt
  const attempt = useRef({ body: '', id: '' })

  useEffect(() => {
    document.title = 'Milch melden'
  }, [])
  // Seite blieb über Mitternacht offen: «Heute» nachführen
  useEffect(() => {
    const onVisible = () => {
      const now = localTodayIso()
      if (document.visibilityState !== 'visible' || now === today) return
      setToday(now)
      setDate(now)
      setDoubts(null)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [today])

  const patch = (p: Partial<TankInput>) => {
    setInput((i) => ({ ...i, ...p }))
    setError(null)
    setDoubts(null)
  }
  const choose = (kind: TankKind) => {
    patch({ kind })
    // Bezug gilt immer für heute (ohne Datumsfeld)
    if (kind === 'bezug') setDate(today)
  }

  async function submit(confirmed: boolean) {
    if (busy) return
    const checked = checkInput(input, PUBLIC_WITHDRAWAL_MAX)
    if ('error' in checked) {
      setError(checked.error)
      return
    }
    const v = checked.values
    const ask: string[] = []
    if (v.kind === 'gemolken' && v.tank_kg === 0) ask.push('Milch in Tank ist 0 kg. Stimmt das?')
    if (v.kind === 'gemolken' && alreadyMilked(moduleKey, date, v.reporter_name!)) ask.push(date === today ? 'Heute schon gemeldet – nochmals?' : 'Für diesen Tag schon gemeldet – nochmals?')
    if (ask.length > 0 && !confirmed) {
      setDoubts(ask)
      return
    }
    const body = JSON.stringify([date, v])
    if (attempt.current.body !== body) attempt.current = { body, id: crypto.randomUUID() }
    setBusy(true)
    setError(null)
    try {
      await sendReport(link, attempt.current.id, date, v)
      rememberReport(moduleKey, { kind: v.kind, date, name: v.reporter_name! }, today)
      attempt.current = { body: '', id: '' }
      setSent({ values: v, date })
      setDoubts(null)
      window.scrollTo(0, 0)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Nicht gespeichert. Bitte nochmals versuchen.')
    } finally {
      setBusy(false)
    }
  }

  function another() {
    const now = localTodayIso()
    setToday(now)
    setDate(now)
    setInput((i) => emptyInput(i.kind, i.name.trim()))
    setSent(null)
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <main className="mx-auto w-full max-w-md space-y-4 p-4 pb-[calc(2rem+env(safe-area-inset-bottom,0px))] pt-[calc(1rem+env(safe-area-inset-top,0px))]">
        <h1 className="text-2xl font-bold text-brand-800">
          Milch melden
          {moduleKey && <span className="block text-base font-semibold text-gray-600">{moduleKey === 'dairy_schafe' ? 'Milchschafe' : 'Milchkühe'}</span>}
        </h1>

        {!token ? (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
            Dieser Link ist unvollständig. Bitte den QR-Code nochmals scannen.
          </p>
        ) : sent ? (
          <section role="status" className="space-y-4 rounded-xl border-2 border-green-600 bg-green-50 p-5 text-center">
            <p className="text-6xl font-bold text-green-700" aria-hidden>
              ✓
            </p>
            <p className="text-2xl font-bold text-green-900">Gespeichert</p>
            <p className="text-lg text-gray-900">
              {sent.values.kind === 'gemolken'
                ? `Milch gesamt ${kgText(sent.values.total_kg!)}, davon in Tank ${kgText(sent.values.tank_kg!)}`
                : `${kgText(sent.values.withdrawn_kg!)} aus dem Tank, ${purposeLabel(sent.values.purpose)}`}
            </p>
            <p className="text-gray-700">
              {Number(sent.date.slice(8, 10))}.{Number(sent.date.slice(5, 7))}.{sent.date.slice(0, 4)} · {sent.values.reporter_name}
            </p>
            {sent.values.notes && <p className="whitespace-pre-line break-words italic text-gray-700">{sent.values.notes}</p>}
            <button type="button" onClick={another} className="min-h-14 w-full rounded-lg bg-brand-700 px-4 text-lg font-semibold text-white active:bg-brand-800">
              Noch eine Meldung
            </button>
          </section>
        ) : (
          <>
            <div role="radiogroup" aria-label="Art der Meldung" className="grid grid-cols-2 gap-2">
              {(['gemolken', 'bezug'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={input.kind === k}
                  onClick={() => choose(k)}
                  className={`min-h-14 rounded-lg border-2 px-2 font-semibold ${input.kind === k ? 'border-brand-700 bg-brand-700 text-white' : 'border-gray-400 bg-white text-gray-800'}`}
                >
                  {k === 'gemolken' ? 'Gemolken' : 'Aus dem Tank bezogen'}
                </button>
              ))}
            </div>
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault()
                void submit(false)
              }}
              className="space-y-4 rounded-xl bg-white p-4 shadow-sm"
            >
              <MilkTankFields input={input} onChange={patch} maxWithdrawal={PUBLIC_WITHDRAWAL_MAX}>
                {input.kind === 'gemolken' && (
                  <Field label="Datum">
                    <select
                      value={date}
                      onChange={(e) => {
                        setDate(e.target.value)
                        setDoubts(null)
                      }}
                      className={fieldClass}
                    >
                      {Array.from({ length: PUBLIC_BACK_DAYS + 1 }, (_, back) => addDays(today, -back)).map((d, back) => (
                        <option key={d} value={d}>
                          {dayLabel(d, back)}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </MilkTankFields>
              {error && (
                <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
                  {error}
                </p>
              )}
              {doubts ? (
                <div role="alert" className="space-y-3 rounded-lg border-2 border-amber-500 bg-amber-50 p-3 text-amber-950">
                  {doubts.map((d) => (
                    <p key={d} className="font-semibold">
                      {d}
                    </p>
                  ))}
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setDoubts(null)} className="min-h-12 rounded-lg border-2 border-gray-400 bg-white px-2 font-semibold text-gray-800">
                      Zurück
                    </button>
                    <button type="button" disabled={busy} onClick={() => void submit(true)} className="min-h-12 rounded-lg bg-brand-700 px-2 font-semibold text-white disabled:opacity-50">
                      {busy ? 'Sendet…' : 'Ja, senden'}
                    </button>
                  </div>
                </div>
              ) : (
                <button type="submit" disabled={busy} className="min-h-14 w-full rounded-lg bg-brand-700 px-4 text-lg font-semibold text-white active:bg-brand-800 disabled:opacity-50">
                  {busy ? 'Sendet…' : 'Senden'}
                </button>
              )}
            </form>
          </>
        )}
      </main>
    </div>
  )
}

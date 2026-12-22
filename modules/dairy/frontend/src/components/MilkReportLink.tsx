import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import AsyncButton from '@fmis/core/AsyncButton'
import PortalGate from '@fmis/core/PortalGate'
import Switch from '@fmis/core/Switch'
import { errorText, notifyError, notifySuccess } from '@fmis/core/toast'
import { loadReportLink, renewReportLink, setReportLinkEnabled, type ReportLink } from '../lib/milkReport'

// Aushang A4 oder A5: allein auf dem Papier (wie components/YogurtPrint.tsx), Grösse nach dem gewählten Blatt
const PRINT_CSS = `
#milchmeldung-print { display: none; }
@media print {
  @page { margin: 10mm; }
  html, body { background: #fff !important; }
  body > *:not(#milchmeldung-print) { display: none !important; }
  #milchmeldung-print { display: block; text-align: center; color: #000; font-family: Helvetica, Arial, sans-serif; }
  #milchmeldung-print h1 { font-size: 32pt; margin: 0 0 2mm; font-weight: bold; }
  #milchmeldung-print h2 { font-size: 18pt; margin: 0 0 6mm; font-weight: normal; }
  #milchmeldung-print p { font-size: 14pt; margin: 6mm 0 0; }
  #milchmeldung-print .qr { width: min(110mm, 100%); margin: 0 auto; }
  #milchmeldung-print .qr svg { width: 100%; height: auto; display: block; }
}
`

/** Abschnitt «Öffentliche Meldung» der Seite «Milch» (nur Admins): Link für die Meldung ohne Anmeldung ein-/ausschalten,
 * anzeigen, als QR-Code drucken, erneuern. Geändert wird erst nach dem Stift. */
export default function MilkReportLink({ moduleKey, title }: { moduleKey: string; title: string }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="rounded-xl bg-white shadow-sm">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-12 w-full items-center justify-between gap-2 px-4 py-2 text-left font-semibold text-gray-800">
        Öffentliche Meldung (QR-Code)
        <span aria-hidden>{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <PortalGate>
          <LinkPanel moduleKey={moduleKey} title={title} />
        </PortalGate>
      )}
    </section>
  )
}

function LinkPanel({ moduleKey, title }: { moduleKey: string; title: string }) {
  const [link, setLink] = useState<ReportLink | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Schalterstellung beim Bearbeiten; null = nicht am Bearbeiten */
  const [draft, setDraft] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    loadReportLink(moduleKey).then(
      (l) => live && setLink(l),
      (e) => live && setError(errorText(e)),
    )
    return () => {
      live = false
    }
  }, [moduleKey])

  const url = link?.enabled && link.path ? `${window.location.origin}${link.path}` : null
  const [qr, setQr] = useState<string | null>(null)
  useEffect(() => {
    setQr(null)
    if (!url) return
    let live = true
    // Bibliothek erst bei Bedarf laden (wie core/DeviceCode.tsx)
    void import('qr').then(({ default: encodeQR }) => live && setQr(encodeQR(url, 'svg', { ecc: 'medium', border: 2 })))
    return () => {
      live = false
    }
  }, [url])

  async function finish() {
    if (draft == null || !link) return
    setBusy(true)
    try {
      if (draft !== link.enabled) setLink(await setReportLinkEnabled(moduleKey, draft))
      setDraft(null)
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  async function renew() {
    if (!window.confirm('Neuen Link erzeugen? Der bisherige Link und der aufgehängte QR-Code gelten dann sofort nicht mehr.')) return
    setBusy(true)
    try {
      setLink(await renewReportLink(moduleKey))
      notifySuccess('Neuer Link erzeugt. Aushang neu drucken.')
    } catch (e) {
      notifyError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  if (error) return <p role="alert" className="p-4 pt-0 text-sm text-red-700">Einstellung nicht geladen: {error}</p>
  if (!link) return <p className="p-4 pt-0 text-sm text-gray-600">Lädt…</p>
  const icon = 'grid h-11 w-11 shrink-0 place-items-center rounded-lg text-xl'
  return (
    <div className="space-y-3 px-4 pb-4">
      <p className="text-sm text-gray-700">Wer den Link hat, kann ohne Anmeldung melden, was gemolken oder aus dem Tank bezogen wurde. Zu sehen bekommt man dort nichts.</p>
      <div className="flex min-h-11 items-center gap-2">
        <span className="flex-1 text-gray-900">
          Melden ohne Anmeldung: <b>{(draft ?? link.enabled) ? 'ein' : 'aus'}</b>
        </span>
        {draft == null ? (
          <button type="button" onClick={() => setDraft(link.enabled)} aria-label="Öffentliche Meldung bearbeiten" className={`${icon} border-2 border-gray-300 bg-white`}>
            ✏️
          </button>
        ) : (
          <>
            <Switch checked={draft} onChange={setDraft} label="Melden ohne Anmeldung" disabled={busy} />
            <button type="button" onClick={() => setDraft(null)} disabled={busy} aria-label="Abbrechen" className={`${icon} border-2 border-gray-300 bg-white text-gray-700`}>
              ✕
            </button>
            <button type="button" onClick={() => void finish()} disabled={busy} aria-label="Übernehmen" className={`${icon} bg-brand-700 font-bold text-white disabled:opacity-50`}>
              ✓
            </button>
          </>
        )}
      </div>
      {draft != null && link.path && (
        <button type="button" onClick={() => void renew()} disabled={busy} className="min-h-11 w-full rounded-lg border-2 border-red-300 px-3 font-semibold text-red-800 disabled:opacity-50">
          Neuen Link erzeugen
        </button>
      )}
      {url && (
        <>
          <div
            role="img"
            aria-label="QR-Code zur Milchmeldung"
            className="mx-auto aspect-square w-full max-w-[17rem] rounded-2xl border-4 border-gray-900 bg-white p-1 [&>svg]:h-full [&>svg]:w-full"
            // von der eigenen QR-Bibliothek erzeugt, enthält nur Pfade
            dangerouslySetInnerHTML={qr ? { __html: qr } : undefined}
          />
          <p className="select-all break-all rounded-lg bg-gray-100 p-2 text-xs text-gray-800">{url}</p>
          <div className="grid grid-cols-2 gap-2">
            <AsyncButton
              doneLabel="✓ kopiert"
              busyLabel="Kopiert…"
              onClick={() =>
                navigator.clipboard.writeText(url).catch(() => {
                  throw new Error('Kopieren nicht möglich – Link antippen und von Hand kopieren')
                })
              }
              className="min-h-11 rounded-lg border-2 border-gray-300 px-3 font-semibold text-gray-800"
            >
              Link kopieren
            </AsyncButton>
            <button type="button" disabled={!qr} onClick={() => window.print()} className="min-h-11 rounded-lg border-2 border-gray-300 px-3 font-semibold text-gray-800 disabled:opacity-50">
              Zum Drucken
            </button>
          </div>
          {qr && (
            <>
              <style>{PRINT_CSS}</style>
              {createPortal(
                <div id="milchmeldung-print">
                  <h1>Milch melden</h1>
                  <h2>{title}</h2>
                  <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} />
                  <p>QR-Code mit dem Handy scannen, Menge und Name eintragen, senden.</p>
                </div>,
                document.body,
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}

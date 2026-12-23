import { useEffect, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useHasPermission } from '@fmis/core/AuthContext'
import { downloadFile } from '@fmis/core/download'
import PageTitle from '@fmis/core/PageTitle'
import { errorText, notifyError, notifySuccess } from '@fmis/core/toast'
import { useQuery } from '../hooks/useQuery'
import { fetchFile, findForm, loadDocuments, storedDocuments, type TierDocument } from '../lib/documents'
import { FLOCK_CATEGORIES, reportDefaults, reportProblems, type HealthReport as Report, type ReportHolder } from '../lib/flock'
import { loadDestinations, rememberHolder, reportHolder, saveReport } from '../lib/flocks'
import { buildHealthReportPdf, GESUNDHEITSMELDUNG_FORM } from '../lib/healthReportPdf'
import { loadHerdData } from '../lib/herds'

const field = 'min-h-11 w-full rounded-lg border border-gray-300 px-2 py-1.5 text-base sm:text-sm'

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-2 rounded-lg bg-white p-3 shadow-sm">
    <h2 className="text-sm font-semibold text-gray-800">{title}</h2>
    {children}
  </section>
)

function Text({ label, value, onChange, wide, placeholder }: { label: string; value: string; onChange: (v: string) => void; wide?: boolean; placeholder?: string }) {
  return (
    <label className={`block ${wide ? 'sm:col-span-2' : ''}`}>
      <span className="mb-1 block text-xs text-gray-600">{label}</span>
      <input className={field} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

/** Ja/Nein; mit `optional` lässt sich die Wahl durch nochmaliges Antippen aufheben (nichts angekreuzt). */
function YesNo({ label, value, onChange, optional }: { label: string; value: boolean | null; onChange: (v: boolean | null) => void; optional?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm sm:col-span-2">
      <span className="min-w-40 text-gray-700">{label}</span>
      {[true, false].map((v) => (
        <button
          key={String(v)}
          type="button"
          onClick={() => onChange(optional && value === v ? null : v)}
          className={`min-h-11 min-w-16 rounded-lg px-3 ${value === v ? 'bg-brand-700 text-white' : 'border border-gray-300 text-gray-700'}`}
        >
          {v ? 'Ja' : 'Nein'}
        </button>
      ))}
    </div>
  )
}

function Confirm({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-11 items-start gap-3 py-1 text-sm">
      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

/** Gesundheitsmeldung für Hausgeflügel zur Schlachtung (BLV oder AVET Bern 820x37) aus einer Ausstallung «Schlachtung»:
 * vorausgefüllt aus den Ereignissen der Herde und den Betriebsdaten, alles änderbar; die Bestätigungen 5 und 6 sind
 * nie vorangekreuzt. Liegt das Formular in den Merkblättern, wird es ausgefüllt, sonst ein eigenes Blatt gedruckt. */
export default function HealthReport() {
  const { eventId = '' } = useParams()
  const canWrite = useHasPermission('tiere:herden:write')
  const { data, loading } = useQuery(async () => {
    const [herds, destinations, holder] = await Promise.all([loadHerdData(undefined, false), loadDestinations(), reportHolder()])
    return { herds, destinations, holder }
  }, [eventId])
  const [docs, setDocs] = useState<TierDocument[]>(() => storedDocuments())
  const [r, setR] = useState<Report | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    loadDocuments()
      .then((list) => {
        setDocs(list)
        const f = findForm(list, GESUNDHEITSMELDUNG_FORM)
        // gleich in den Cache holen: Drucken geht dann auch ohne Netz
        if (f) void fetchFile(f.id).catch(() => undefined)
      })
      .catch(() => undefined)
  }, [])

  const ev = data?.herds.flockEvents.find((e) => e.id === eventId)
  const group = ev && data?.herds.groups.find((g) => g.id === ev.group_id)
  useEffect(() => {
    if (data && ev && !r) setR(reportDefaults(data.herds.flockEvents, ev, data.destinations, data.holder))
  }, [data, ev, r])

  if (loading && !data) return <p className="p-4 text-sm text-gray-500">Lade …</p>
  if (!data || !ev || !group || ev.kind !== 'ausstallung')
    return (
      <p className="p-4 text-sm text-gray-600">
        Ausstallung nicht gefunden. <Link to="/tiere/gefluegel" className="text-brand-700 underline">Zurück zum Geflügel</Link>
      </p>
    )
  if (!r) return null

  const form = findForm(docs, GESUNDHEITSMELDUNG_FORM)
  const problems = reportProblems(r)
  const set = (p: Partial<Report>) => setR({ ...r, ...p })
  const setH = (p: Partial<ReportHolder>) => setR({ ...r, holder: { ...r.holder, ...p } })

  async function print() {
    if (!r || !ev) return
    setBusy(true)
    try {
      const template = form ? await fetchFile(form.id).then((b) => b.arrayBuffer()) : null
      const { bytes, used } = await buildHealthReportPdf(r, template)
      const done: Report = { ...r, createdAt: new Date().toISOString() }
      rememberHolder(r.holder)
      if (canWrite) await saveReport(ev, done)
      setR(done)
      downloadFile(`Gesundheitsmeldung-${r.category}-${ev.event_date}.pdf`, bytes, 'application/pdf')
      notifySuccess(used !== 'eigen' ? 'Formular ausgefüllt' : form ? 'Meldung als eigenes Blatt erstellt: Das Formular in den Merkblättern ist keine bekannte Fassung.' : 'Meldung erstellt (eigenes Blatt)')
    } catch (e) {
      notifyError(`PDF nicht erstellt: ${errorText(e)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-3 p-3 pb-24 sm:p-4">
      <div>
        <Link to={`/tiere/gefluegel#herde-${group.id}`} className="text-sm text-brand-700 underline touch:inline-flex touch:min-h-12 touch:items-center">
          ← {group.name}
        </Link>
        <PageTitle icon="huhn" className="mt-1">
          Gesundheitsmeldung zur Schlachtung
        </PageTitle>
        <p className="text-sm text-gray-600">Hausgeflügel, Schlachtbetrieb mit geringer Kapazität — 24 h bis 72 h vor der Schlachtung (BLV-Fassung: 12 h bis 72 h).</p>
      </div>

      <p className={`rounded-lg p-3 text-sm ${form ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}>
        {form ? (
          <>Formular «{form.title}» aus den Merkblättern wird ausgefüllt (Fassung des BLV oder kantonales Formular AVET 820x37). Unterschriften, Verladehinweis und besondere Vorkommnisse von Hand ergänzen.</>
        ) : (
          <>
            Das Formular (BLV «Gesundheitsmeldung für Hausgeflügel» oder kantonal AVET 820x37) liegt nicht in den <Link to="/tiere/merkblaetter" className="underline">Merkblättern</Link> — FMIS druckt ein
            eigenes Blatt mit denselben Angaben. Formular dort als PDF ablegen, dann füllt FMIS es aus. Liegt es schon dort: mit ✎ die Art «Formular: Gesundheitsmeldung …» wählen.
          </>
        )}
        {r.createdAt && <span className="block text-xs">Zuletzt erstellt am {new Date(r.createdAt).toLocaleString('de-CH', { dateStyle: 'medium', timeStyle: 'short' })}.</span>}
      </p>

      <Section title="1. Herkunftsbetrieb">
        <div className="grid gap-2 sm:grid-cols-2">
          <Text label="Name, Vorname" value={r.holder.name} onChange={(v) => setH({ name: v })} />
          <Text label="Telefon/Mobile" value={r.holder.phone} onChange={(v) => setH({ phone: v })} />
          <Text label="Adresse" value={r.holder.address} onChange={(v) => setH({ address: v })} />
          <Text label="PLZ, Ort" value={r.holder.place} onChange={(v) => setH({ place: v })} />
          <Text label="TVD/BUR-Nr." value={r.holder.tvd} onChange={(v) => setH({ tvd: v })} />
          <Text label="Interne Nr." value={r.holder.internal} onChange={(v) => setH({ internal: v })} />
        </div>
        <p className="text-xs text-gray-500">Aus den Stammdaten des Betriebs (Betrieb → <Link to="/betrieb/betriebsdaten" className="underline">Betriebsdaten</Link>: «TVD-Betriebsnummer», «Tierhalter», «Adresse», «PLZ, Wohnort», «Telefon»), sonst die zuletzt verwendeten.</p>
      </Section>

      <Section title="2. Tierart">
        <div className="flex flex-wrap gap-2">
          {FLOCK_CATEGORIES.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => set({ category: c.key, injuries: c.key === 'legehennen' ? (r.injuries ?? false) : null })}
              className={`min-h-11 flex-1 rounded-lg px-3 text-sm ${r.category === c.key ? 'bg-brand-700 text-white' : 'border border-gray-300 text-gray-700'}`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </Section>

      <Section title="3. Bestimmungsort">
        <div className="grid gap-2 sm:grid-cols-2">
          <Text label="Schlachtbetrieb" value={r.destination} onChange={(v) => set({ destination: v })} wide />
          <Text label="Vorgesehenes Datum der Schlachtung" value={r.slaughterDate} onChange={(v) => set({ slaughterDate: v })} />
          <span />
          <Text label="Anzahl Tiere zur Schlachtung" value={r.count} onChange={(v) => set({ count: v })} />
          <Text label="Alter" value={r.age} onChange={(v) => set({ age: v })} placeholder="Alter beim Einstallen erfassen" />
        </div>
      </Section>

      <Section title="4. Informationen zur Lebensmittelkette">
        <div className="grid gap-2 sm:grid-cols-2">
          <Text label="Anzahl Tiere eingestallt" value={r.placedCount} onChange={(v) => set({ placedCount: v })} />
          <Text label="Datum" value={r.placedDate} onChange={(v) => set({ placedDate: v })} />
          <YesNo label="Teilausstallung" value={r.partial} optional onChange={(v) => set({ partial: v })} />
          {r.partial === true ? (
            <Text label="Datum der Teilausstallung" value={r.partialDates} onChange={(v) => set({ partialDates: v })} wide />
          ) : (
            <p className="text-xs text-gray-500 sm:col-span-2">
              {r.partial == null ? 'Nichts angekreuzt (Vorgabe). ' : ''}
              {r.partialDates ? `Frühere Ausstallung dieser Herde: ${r.partialDates}.` : ''}
            </p>
          )}
          <Text label="Sterblichkeit während der Mast/Legezeit in %" value={r.mortality} onChange={(v) => set({ mortality: v })} />
          <span />
          <YesNo label="Salmonellenuntersuchung" value={r.salmonella} onChange={(v) => set({ salmonella: !!v })} />
          {r.salmonella && (
            <>
              <Text label="Datum" value={r.salmonellaDate} onChange={(v) => set({ salmonellaDate: v })} />
              <Text label="Befund" value={r.salmonellaResult} onChange={(v) => set({ salmonellaResult: v })} />
            </>
          )}
          <Text label="Krankheiten während der Mast/Legezeit" value={r.diseases} onChange={(v) => set({ diseases: v })} wide />
          {r.injuries != null && (
            <>
              <YesNo label="Legehühner: Verletzungen" value={r.injuries} onChange={(v) => set({ injuries: !!v })} />
              {r.injuries && <Text label="welche" value={r.injuriesText} onChange={(v) => set({ injuriesText: v })} wide />}
            </>
          )}
          <Text label="Bemerkungen zu Auffälligkeiten während der Mast/Legezeit (kurz, höchstens zwei Zeilen)" value={r.remarks} onChange={(v) => set({ remarks: v })} wide />
        </div>
      </Section>

      <Section title="5. Bestätigung der Seuchenfreiheit">
        <Confirm label="Der Herkunftsbetrieb ist keinen seuchenpolizeilichen Massnahmen unterworfen." value={r.diseaseFree} onChange={(v) => set({ diseaseFree: v })} />
      </Section>

      <Section title="6. Medikamenteneinsatz, Futtermittel mit Wirkstoffen, Tiergesundheit">
        <Confirm label="Die Herde ist gesund und in den letzten 10 Tagen nicht krank gewesen." value={r.healthy} onChange={(v) => set({ healthy: v })} />
        <Confirm label="Alle Absetzfristen nach einer allfälligen Behandlung mit Arzneimitteln sind abgelaufen." value={r.withdrawal} onChange={(v) => set({ withdrawal: v })} />
        <Confirm
          label="Die Herde hat keine Medikamente/Futtermittel mit Wirkstoffen erhalten, die im Fleisch Rückstände in unzulässigen Konzentrationen verursachen können."
          value={r.noResidues}
          onChange={(v) => set({ noResidues: v })}
        />
        <Text label="Grund, falls diese Angaben nicht bestätigt werden können" value={r.reason} onChange={(v) => set({ reason: v })} />
      </Section>

      <Section title="7. Transport und 8. Unterschrift">
        <div className="grid gap-2 sm:grid-cols-3">
          <Text label="Abfahrtszeit" value={r.departure} onChange={(v) => set({ departure: v })} />
          <Text label="Ankunftszeit" value={r.arrival} onChange={(v) => set({ arrival: v })} />
          <Text label="Fahrtdauer" value={r.duration} onChange={(v) => set({ duration: v })} />
        </div>
        <Text label="Ort, Datum, Zeit" value={r.signedAt} onChange={(v) => set({ signedAt: v })} />
        <p className="text-xs text-gray-500">Unterschrift von Hand auf dem Ausdruck.</p>
      </Section>

      {problems.length > 0 && (
        <ul className="list-disc rounded-lg bg-amber-50 p-3 pl-8 text-sm text-amber-900">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      <div className="sticky bottom-16 z-[15] sm:bottom-2">
        <button type="button" disabled={busy || problems.length > 0} onClick={() => void print()} className="min-h-12 w-full rounded-lg bg-brand-600 py-2 font-semibold text-white shadow disabled:opacity-50">
          📄 PDF erstellen{canWrite ? ' und Angaben speichern' : ''}
        </button>
      </div>
    </div>
  )
}

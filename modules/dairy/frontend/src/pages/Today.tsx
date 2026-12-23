import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { animalText } from '@fmis/core/earTag'
import AnimalTag from '@fmis/core/AnimalTag'
import { tierInfoPath } from '../lib/animalLinks'
import { SessionUndoList } from '@fmis/core/UndoBar'
import { undoAction } from '@fmis/core/undo'
import { useDb } from '@fmis/core/DbContext'
import { errorText, notifyError } from '@fmis/core/toast'
import { useQuery } from '../hooks/useQuery'
import { completeReminder, dueText, type Reminder } from '../lib/reminders'
import { pendingPhotoCount, uploadPendingPhotos } from '../lib/photos'
import { loadToday, type TodayAnimal } from '../lib/today'
import { fmtDate, localTodayIso } from '../lib/format'
import { shiftText } from '../lib/gestationHint'
import { speciesOf } from '../lib/species'
import { useHandoverOpen } from '../components/HandoverPanel'
import PageTitle from '@fmis/core/PageTitle'

const who = (a: TodayAnimal | Reminder) => animalText(a)

/** Laufende Durchgänge dieses Geräts (Trächtigkeit, Klauen — localStorage der Erfassungsseiten). */
function runningRound(key: string): { date?: string; examiner?: string | null } | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as { date?: string; examiner?: string | null } | null
  } catch {
    return null
  }
}

// Links relativ zur Modulwurzel (diese Seite IST die Wurzel /<modul>)

/** Startseite für den Stall: was heute ansteht, die häufigsten Wege und die
 * letzten Schritte dieser Sitzung. Die Auswertung «Leistung» hat eine eigene Seite. */
export default function Today({ moduleKey }: { moduleKey: string }) {
  const species = speciesOf(moduleKey)
  const sheep = species === 'sheep'
  const today = localTodayIso()
  const { data } = useQuery((pg) => loadToday(pg, species, today), [species, today])
  const word = sheep ? { birth: 'Ablammungen', young: 'Lämmer' } : { birth: 'Abkalbungen', young: 'Kälber' }
  const pregnancy = runningRound(`fmis_${moduleKey}_pregnancy_round`)
  const claws = runningRound(`fmis_${moduleKey}_claw_round`)

  const db = useDb()
  // Fotos aus dem Stall ohne Empfang: beim Öffnen nachschieben
  const [waitingPhotos, setWaitingPhotos] = useState(pendingPhotoCount)
  useEffect(() => {
    void uploadPendingPhotos().then(setWaitingPhotos)
  }, [])
  // Übergabe-Checkliste zwischen den Diensten (Stall → Übergabe)
  const handoverOpen = useHandoverOpen(sheep, today)
  const todo: ReactNode[] = []
  if (waitingPhotos > 0)
    todo.push(
      <li key="photos" className="flex min-h-14 items-center gap-3 px-4 py-2">
        <span className="text-xl" aria-hidden>
          📷
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-gray-900">
            {waitingPhotos} {waitingPhotos === 1 ? 'Foto wartet' : 'Fotos warten'} auf das Hochladen
          </span>
          <span className="block text-sm text-gray-600">geht automatisch, sobald das Handy Verbindung hat</span>
        </span>
      </li>,
    )
  for (const r of data?.reminders ?? []) {
    const late = r.due_date < today
    todo.push(
      <li key={r.id} className="relative flex items-center">
        {/* überdeckter Link aufs Journal; die TVD-Nummer liegt als eigener Link darüber */}
        <Link to={`tiere/${r.animal_id}#journal`} aria-label={`${who(r)}: ${r.title}`} className="absolute inset-0 active:bg-gray-900/5" />
        <div className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 pl-4">
          <span className="text-xl" aria-hidden>
            {late ? '⏰' : '💉'}
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block font-medium ${late ? 'text-red-800' : 'text-gray-900'}`}>
              <AnimalTag animal={r} to={tierInfoPath(moduleKey, r.animal_id)} />: {r.title}
            </span>
            <span className="block text-sm text-gray-600">
              {fmtDate(r.due_date)} · {dueText(r.due_date, today)}
            </span>
          </span>
        </div>
        <button
          type="button"
          onClick={() => void undoAction(`Pendenz erledigt: ${r.title}`, () => completeReminder(db, r.id)).catch((e) => notifyError(errorText(e)))}
          className="relative z-10 mx-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg border-2 border-green-700 text-lg font-bold text-green-800 active:bg-green-50"
          aria-label={`${who(r)}: ${r.title} erledigt`}
        >
          ✓
        </button>
      </li>,
    )
  }
  if (data?.openBank) {
    todo.push(
      <Row key="bank" to="milchwaegung" icon="⚖️" title={`Milchwägung läuft: Bank ${data.openBank.bank_number}`} detail={`${fmtDate(data.openBank.session_date)} · ${data.openBank.slots} Tiere aufgenommen`} />,
    )
  }
  if (pregnancy) todo.push(<Row key="preg" to="traechtigkeit" icon="🤰" title="Trächtigkeits-Durchgang läuft" detail={[pregnancy.date && fmtDate(pregnancy.date), pregnancy.examiner].filter(Boolean).join(' · ')} />)
  if (claws) todo.push(<Row key="claw" to="klauen" icon="🐾" title="Klauen-Durchgang läuft" detail={[claws.date && fmtDate(claws.date), claws.examiner].filter(Boolean).join(' · ')} />)
  if (handoverOpen > 0) {
    todo.push(<Row key="handover" to="stall?fokus=uebergabe" icon="📋" title={`${handoverOpen} Übergabe-${handoverOpen === 1 ? 'Punkt' : 'Punkte'} offen`} detail="in der aktuellen Schicht" badge={handoverOpen} />)
  }
  if (data && data.movementsOpen.docs > 0) {
    const m = data.movementsOpen
    todo.push(<Row key="abgang" to="tvd#abgaenge" icon="🚚" title={`TVD: Abgang von ${m.animals} ${m.animals === 1 ? 'Tier' : 'Tieren'} melden`} detail={`${m.docs} Begleitdokument${m.docs === 1 ? '' : 'e'} auf Papier`} badge={m.docs} />)
  }
  if (data && data.pendingEarTags > 0) {
    todo.push(<Row key="tags" to="ohrmarken" icon="🏷️" title={`${data.pendingEarTags} ${data.pendingEarTags === 1 ? (sheep ? 'Lamm' : 'Kalb') : word.young} ohne Ohrmarke`} detail="nachtragen" badge={data.pendingEarTags} />)
  }

  return (
    <div className="mx-auto max-w-lg space-y-4 p-4 pb-24">
      <PageTitle icon="home">Heute, {fmtDate(today)}</PageTitle>

      <div className="grid grid-cols-2 gap-3">
        <Link to="mehr" className="flex min-h-20 flex-col items-center justify-center rounded-xl bg-brand-700 p-3 text-white shadow-sm active:bg-brand-800">
          <span className="text-2xl">✏️</span>
          <span className="font-semibold">Erfassen</span>
        </Link>
        <Link to="tierinfo" className="flex min-h-20 flex-col items-center justify-center rounded-xl bg-white p-3 text-gray-900 shadow-sm active:bg-gray-50">
          <span className="text-2xl">🔎</span>
          <span className="font-semibold">Tier-Info</span>
        </Link>
      </div>

      {todo.length > 0 && (
        <Section title="Pendenzen">
          <ul className="divide-y rounded-xl bg-white shadow-sm">{todo}</ul>
        </Section>
      )}

      {data && data.withdrawals.length > 0 && (
        <Section title={`Absetzfrist Milch (${data.withdrawals.length})`}>
          <ul className="divide-y rounded-xl bg-white shadow-sm">
            {data.withdrawals.map((w) => (
              <Row key={w.id} to={`tiere/${w.id}#journal`} icon="🚫" title={<AnimalTag animal={w} to={tierInfoPath(moduleKey, w.id)} />} label={who(w)} detail={`Milch nicht abliefern bis und mit ${fmtDate(w.until)}`} tone="red" />
            ))}
          </ul>
        </Section>
      )}

      {data && data.expected.length > 0 && (
        <Section title={`${word.birth} erwartet, nächste 14 Tage (${data.expected.length})`}>
          <ul className="divide-y rounded-xl bg-white shadow-sm">
            {data.expected.map((e) => (
              <Row
                key={e.animal.id}
                to={`tierinfo?tier=${e.animal.id}`}
                icon={e.to < today ? '⏰' : '📅'}
                title={<AnimalTag animal={e.animal} to={tierInfoPath(moduleKey, e.animal.id)} />}
                label={who(e.animal)}
                detail={`${e.from === e.to ? fmtDate(e.from) : `${fmtDate(e.from)} – ${fmtDate(e.to)}`}${e.to < today ? ' · überfällig' : ''} (aus der Belegung${e.shift ? `; ${shiftText(e.shift, e.from, fmtDate)}` : ''})`}
              />
            ))}
          </ul>
        </Section>
      )}

      {data && data.markedLists.length > 0 && (
        <Section title="Merklisten mit Markierungen">
          <ul className="divide-y rounded-xl bg-white shadow-sm">
            {data.markedLists.map((l) => (
              <Row key={l.id} to="merklisten" icon="🔖" title={l.name} detail={`${l.marked} markiert · ${l.open} offen`} />
            ))}
          </ul>
        </Section>
      )}

      {data && todo.length === 0 && data.withdrawals.length === 0 && data.expected.length === 0 && (
        <p className="rounded-xl bg-white p-4 text-sm text-gray-700 shadow-sm">Nichts Offenes. 👍</p>
      )}

      <SessionUndoList source={moduleKey} title="Zuletzt gespeichert (diese Sitzung)" />

      <Section title="Weitere Seiten">
        <div className="grid grid-cols-2 gap-2 text-sm">
          {[
            ['leistung', '🥛', 'Leistung'],
            ['laemmer', '🍼', speciesOf(moduleKey) === 'sheep' ? 'Lämmer' : 'Kälber'],
            ['milchwaegung', '⚖️', 'Milchwägung'],
            ['ausmerzen', '📋', 'Ausmerzliste'],
            ['merklisten', '🔖', 'Merklisten'],
          ].map(([to, icon, label]) => (
            <Link key={to} to={to} className="flex min-h-12 items-center gap-2 rounded-lg bg-white px-3 font-medium text-gray-800 shadow-sm active:bg-gray-50">
              <span aria-hidden>{icon}</span>
              {label}
            </Link>
          ))}
        </div>
      </Section>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-gray-700">{title}</h2>
      {children}
    </section>
  )
}

function Row({ to, icon, title, label, detail, badge, tone }: { to: string; icon: string; title: ReactNode; label?: string; detail?: string; badge?: number; tone?: 'red' }) {
  return (
    <li className="relative">
      {/* überdeckter Link; Tier-Nummern im Titel liegen als eigene Links darüber */}
      <Link to={to} aria-label={label ?? (typeof title === 'string' ? title : undefined)} className="absolute inset-0 active:bg-gray-900/5" />
      <div className="flex min-h-14 items-center gap-3 px-4 py-2">
        <span className="text-xl" aria-hidden>
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block font-medium ${tone === 'red' ? 'text-red-800' : 'text-gray-900'}`}>{title}</span>
          {detail && <span className="block text-sm text-gray-600">{detail}</span>}
        </span>
        {badge != null && <span className="shrink-0 rounded-full bg-amber-700 px-2.5 py-1 text-sm font-bold text-white">{badge}</span>}
        <span className="text-gray-500" aria-hidden>
          ›
        </span>
      </div>
    </li>
  )
}

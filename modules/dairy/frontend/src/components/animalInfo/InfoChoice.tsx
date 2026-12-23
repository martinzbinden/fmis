import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDb } from '@fmis/core/DbContext'
import { errorText } from '@fmis/core/toast'
import { preselectionLabel, type Preselection, type Recommendation } from '../../lib/lambRecommendation'
import { choiceOfKey, saveDecision, type LambSelectionData } from '../../lib/lambSelectionData'
import ChoiceScale from '../ChoiceScale'

/** Zuchtauswahl in der Tier-Info: Empfehlung mit Begründung und die Skala wie nach der Geburt; ein Tipp speichert. */
export default function InfoChoice({ moduleKey, animalId, lambKey, sel, rec, today }: { moduleKey: string; animalId: string; lambKey: string; sel: LambSelectionData; rec: Recommendation | null; today: string }) {
  const db = useDb()
  const saved = choiceOfKey(sel, lambKey)
  // sofort anzeigen; die Tier-Info lädt danach neu
  const [shown, setShown] = useState<Preselection | null>(saved)
  useEffect(() => setShown(saved), [saved])
  const [error, setError] = useState<string | null>(null)
  function choose(next: Preselection | null) {
    setShown(next)
    setError(null)
    saveDecision(db, lambKey, next, sel.decisions.get(lambKey), today).catch((e) => {
      setShown(saved)
      setError(errorText(e, 'Speichern fehlgeschlagen'))
    })
  }
  return (
    <section className="space-y-1.5 rounded-lg bg-white p-2 shadow-sm">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Zuchtauswahl</h2>
        <Link to={`/${moduleKey}/selektion?tier=${animalId}`} className="relative text-xs text-brand-700 before:absolute before:-inset-3">
          Selektion ›
        </Link>
      </div>
      {rec && (
        <p className="text-sm text-gray-800">
          Empfehlung: <b>{preselectionLabel(rec.choice)}</b>
          {rec.reasons.length > 0 && <span className="text-gray-600"> ({rec.reasons.join(', ')})</span>}
        </p>
      )}
      <ChoiceScale value={shown} recommended={rec?.choice} onChoose={choose} label="Zuchtauswahl" />
      {error && <p className="text-sm text-red-600">{error}</p>}
    </section>
  )
}

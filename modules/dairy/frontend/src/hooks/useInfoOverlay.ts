import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { COLUMN_PARAM, INFO_PARAM, withInfo, withoutInfo } from '../lib/boardNeighbors'

export interface InfoOverlay {
  /** Tier im offenen Blatt, null = geschlossen */
  animalId: string | null
  /** Schlüssel der Spalte, aus der es geöffnet wurde */
  columnKey: string | null
  /** seit dem Öffnen der Seite schon einmal offen */
  used: boolean
  open: (animalId: string, columnKey: string) => void
  /** anderes Tier im offenen Blatt */
  show: (animalId: string) => void
  close: () => void
  linkTo: (animalId: string) => string
}

/** Tier-Info über dem Dashboard in der Adresse (?info=&spalte=): Öffnen legt einen Verlaufseintrag an, die Zurück-Taste
 * schliesst also; Blättern ersetzt ihn. Alle übrigen Angaben der Adresse bleiben. */
export function useInfoOverlay(): InfoOverlay {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  // Vermerk am Verlaufseintrag: davor steht das Dashboard ohne Blatt (nicht bei direkt aufgerufener Adresse)
  const pushed = (useLocation().state as { overlay?: boolean } | null)?.overlay === true
  const animalId = params.get(INFO_PARAM)
  const [opened, setOpened] = useState(false)
  // ein zweiter Tipp auf ← während des Schliessens ginge sonst zwei Seiten zurück
  const closing = useRef(false)
  useEffect(() => {
    closing.current = false
  }, [animalId])
  return {
    animalId,
    columnKey: animalId ? params.get(COLUMN_PARAM) : null,
    used: opened || animalId != null,
    open: (id, columnKey) => {
      setOpened(true)
      setParams(withInfo(params, id, columnKey), { state: { overlay: true } })
    },
    show: (id) => setParams(withInfo(params, id), { replace: true, state: { overlay: pushed } }),
    close: () => {
      if (closing.current) return
      closing.current = true
      if (pushed) navigate(-1)
      else setParams(withoutInfo(params), { replace: true })
    },
    linkTo: (id) => `?${withInfo(params, id).toString()}`,
  }
}

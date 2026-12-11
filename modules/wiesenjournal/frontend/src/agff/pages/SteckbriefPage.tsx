// Parzellen-Steckbrief als eigene Seite (/parzelle/:id); am breiten Bildschirm steht er auch rechts neben der Parzellenliste.
import { useParams } from '../fmis/router'
import Steckbrief from '../components/Steckbrief'

export default function SteckbriefPage() {
  const { id } = useParams()
  return <Steckbrief id={id} />
}

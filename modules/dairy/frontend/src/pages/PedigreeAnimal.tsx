import { Navigate, useParams } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import AnimalTag from '@fmis/core/AnimalTag'
import { useQuery } from '../hooks/useQuery'
import { loadHerdContext } from '../lib/herdContext'
import { fmtDate, todayIso } from '../lib/format'
import { fmtInbreeding } from '../lib/inbreeding'
import { hasCertificateDetails, loadCertificateDetails } from '../lib/certificateData'
import { speciesOf } from '../lib/species'
import PedigreeTree, { DescendantList, loadPedigreeData, pedigreeLink } from '../components/PedigreeTree'
import { tierInfoPath } from '../lib/animalLinks'
import { descendantsOf, type RelBirth } from '../lib/relatives'
import CertificateDetailsView from '../components/CertificateDetails'
import BackLink from '../components/BackLink'

async function load(pg: PGlite, key: string, species: 'cattle' | 'sheep') {
  const herd = await loadHerdContext(pg, species, todayIso())
  const [pedigree, certificate] = await Promise.all([loadPedigreeData(pg, herd, species), loadCertificateDetails(pg, key)])
  // Geburten aller Mütter: Nachkommen dieses Tiers (meist ein Widder oder Stier ausserhalb des Bestands)
  const births = [...herd.values()].flatMap((c) => c.births.map((b): RelBirth => ({ ...b, dam_id: c.animal.id })))
  return { ...pedigree, certificate, births }
}

/** Tier aus dem Stammbaum, das nicht (mehr) im Bestand ist — z.B. ein
 * Widder oder Vorfahr: Abstammung und Angaben aus dem Leistungsausweis. */
export default function PedigreeAnimal({ moduleKey }: { moduleKey: string }) {
  const { key = '' } = useParams()
  const species = speciesOf(moduleKey)
  const { data, loading } = useQuery((pg) => load(pg, key, species), [key, species])

  const back = <BackLink allLabel="← Tiere" to={`/${moduleKey}/tiere`} />
  // ohne Daten (noch nicht geladen oder Fehler) nie eine leere Seite: Ladezustand bzw. Weg zurück
  const notice = (text: string) => (
    <div className="mx-auto max-w-2xl p-4">
      {back}
      <p className="mt-2 text-center text-gray-500">{text}</p>
    </div>
  )
  if (!data) return loading ? <p className="p-4 text-center text-gray-500">Lädt…</p> : notice('Stammbaum konnte nicht geladen werden.')
  const herdId = data.herdIdByKey.get(key)
  if (herdId) return <Navigate to={`/${moduleKey}/tiere/${herdId}`} replace />
  const node = data.pedigreeByKey.get(key)
  if (!node) return notice('Tier nicht im Stammbaum.')
  const f = data.inbreeding.inbreeding(key)
  const descendants = descendantsOf({ animalId: '', key, births: data.births, pedigree: data.pedigreeByKey.values(), herdByKey: data.herdByKey })

  return (
    <div className="mx-auto max-w-2xl space-y-5 p-4 pb-24">
      <div>
        {back}
        <h1 className="mt-1 text-xl font-bold text-gray-800">
          <AnimalTag animal={node} />
        </h1>
        <p className="text-sm text-gray-500">
          {node.ear_tag}
          {node.breed_code ? ` · ${node.breed_code}` : ''}
          {node.birth_date ? ` · geb. ${fmtDate(node.birth_date)}` : ''} · nicht im Bestand
        </p>
      </div>

      <section className="rounded-lg bg-white p-4 shadow-sm">
        <h2 className="mb-2 text-sm font-semibold text-gray-700">Abstammung</h2>
        <PedigreeTree rootKey={key} pedigreeByKey={data.pedigreeByKey} linkFor={(k) => pedigreeLink(moduleKey, data.herdIdByKey, k)} herdByKey={data.herdByKey} />
        <p className="mt-2 text-xs text-gray-500">
          Inzucht {fmtInbreeding(f)} · {data.inbreeding.completeness(key).toLocaleString('de-CH', { maximumFractionDigits: 1 })} vollständige
          Generationen bekannt
        </p>
      </section>

      {descendants.length > 0 && (
        <section className="rounded-lg bg-white p-4 shadow-sm">
          <h2 className="mb-1 text-sm font-semibold text-gray-700">Nachkommen · {descendants.length}</h2>
          <DescendantList list={descendants} moduleKey={moduleKey} infoLink={(id) => tierInfoPath(moduleKey, id)} label="Nachkommen" />
        </section>
      )}

      <section className="rounded-lg bg-white p-4 shadow-sm">
        <h2 className="mb-2 text-sm font-semibold text-gray-700">Leistungsausweis</h2>
        {hasCertificateDetails(data.certificate) ? (
          <CertificateDetailsView details={data.certificate} />
        ) : (
          <p className="text-sm text-gray-500">
            Keine Angaben. Den SMG-Abstammungs- und Leistungsausweis (PDF) unter Tiere → Herdebuch-Export importieren.
          </p>
        )}
      </section>
    </div>
  )
}

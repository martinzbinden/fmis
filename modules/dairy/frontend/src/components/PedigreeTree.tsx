import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { PGlite } from '@electric-sql/pglite'
import AnimalTag from '@fmis/core/AnimalTag'
import { animalKey } from '@fmis/core/earTag'
import { tierInfoPath } from '../lib/animalLinks'
import { visibleDescendants, type Descendant, type HerdAnimalRef } from '../lib/relatives'
import { SIRE_TRAIT } from '../lib/breedingTraits'
import { fmtDate, isoDate, num } from '../lib/format'
import type { AnimalContext } from '../lib/herdContext'
import { Inbreeding, type PedigreeLink } from '../lib/inbreeding'

export interface PedigreeNode {
  animal_key: string
  ear_tag: string
  sire_key: string | null
  dam_key: string | null
  name: string | null
  breed_code: string | null
  birth_date: string | null
  /** Gesamtzuchtwert (Schafe GZW, Kühe ISET) aus Export oder Leistungsausweis. */
  bv: { value: number; reliability: number | null; label: string } | null
}

export interface PedigreeData {
  pedigreeByKey: Map<string, PedigreeNode>
  herdIdByKey: Map<string, string>
  /** Tiere im Bestand (auch abgegangene) je Schlüssel: Laufnummer und Name für die Anzeige */
  herdByKey: Map<string, HerdAnimalRef>
  inbreeding: Inbreeding
}

/** Stammbaum der Instanz inkl. Gesamtzuchtwert je Tier: eigene Tiere aus
 * dem Herdebuch-Export (K09), übrige aus importierten Leistungsausweisen. */
export async function loadPedigreeData(pg: PGlite, herd: Map<string, AnimalContext>, species: 'cattle' | 'sheep'): Promise<PedigreeData> {
  const { trait, label } = SIRE_TRAIT[species]
  const [pedigree, externalBvs] = await Promise.all([
    pg.query<Record<string, unknown>>('select * from pedigree where deleted_at is null'),
    pg.query<{ animal_key: string; value: unknown; reliability: unknown }>(
      'select animal_key, value, reliability from pedigree_breeding_values where deleted_at is null and trait = $1 order by eval_date',
      [trait],
    ),
  ])
  const bvByKey = new Map<string, PedigreeNode['bv']>(
    externalBvs.rows.map((r) => [r.animal_key, { value: num(r.value)!, reliability: num(r.reliability), label }]),
  )
  for (const c of herd.values()) {
    const own = c.breedingValues[trait]
    const key = animalKey(c.animal.ear_tag)
    if (own && key) bvByKey.set(key, { value: own.value, reliability: own.reliability, label })
  }
  const pedigreeByKey = new Map<string, PedigreeNode>(
    pedigree.rows.map((p) => [
      String(p.animal_key),
      {
        animal_key: String(p.animal_key),
        ear_tag: String(p.ear_tag),
        sire_key: (p.sire_key as string) ?? null,
        dam_key: (p.dam_key as string) ?? null,
        name: (p.name as string) ?? null,
        breed_code: (p.breed_code as string) ?? null,
        birth_date: isoDate(p.birth_date),
        bv: bvByKey.get(String(p.animal_key)) ?? null,
      },
    ]),
  )
  return {
    pedigreeByKey,
    herdIdByKey: new Map([...herd.values()].map((c) => [animalKey(c.animal.ear_tag) ?? c.animal.ear_tag, c.animal.id])),
    herdByKey: new Map([...herd.values()].map((c) => [animalKey(c.animal.ear_tag) ?? c.animal.ear_tag, c.animal])),
    inbreeding: new Inbreeding(
      new Map<string, PedigreeLink>([...pedigreeByKey.values()].map((p) => [p.animal_key, { sire: p.sire_key, dam: p.dam_key }])),
    ),
  }
}

/** Ziel eines Stammbaum-Tiers: eigene Tiere (auch abgegangene) auf ihre Tier-Info, alle übrigen auf die
 * Stammbaum-Ansicht (pages/PedigreeAnimal.tsx). */
export function pedigreeLink(moduleKey: string, herdIdByKey: Map<string, string>, key: string): string {
  const herdId = herdIdByKey.get(key)
  return herdId ? tierInfoPath(moduleKey, herdId) : `/${moduleKey}/stammbaum/${encodeURIComponent(key)}`
}

/** Tier aus dem Stammbaum mit Laufnummer, TVD-Nummer und Name: im Bestand die TVD-Nummer als Link zur Tier-Info
 * (`linkFor`), sonst die ganze Bezeichnung als Link zur Stammbaum-Ansicht. */
export function PedigreeName({ node, herd, to, className = '' }: { node: Pick<PedigreeNode, 'ear_tag' | 'name'>; herd: HerdAnimalRef | undefined; to: string; className?: string }) {
  if (herd) return <AnimalTag animal={herd} to={to} className={`text-gray-900 ${className}`} />
  return (
    <Link to={to} className={`relative z-10 inline-flex max-w-full text-brand-700 ${className}`}>
      <AnimalTag animal={node} className={className} />
    </Link>
  )
}

function PedigreeCell({ node, role, linkFor, herdByKey }: { node: PedigreeNode | undefined; role: string; linkFor: (key: string) => string; herdByKey?: Map<string, HerdAnimalRef> }) {
  if (!node) {
    return <div className="rounded border border-dashed border-gray-200 p-2 text-xs text-gray-500">{role}: unbekannt</div>
  }
  return (
    <div className="min-w-0 rounded border border-gray-200 p-2 text-xs">
      <div className="text-gray-500">{role}</div>
      {/* schmale Zellen (Grosseltern): umbrechen statt abschneiden, lange ausländische Nummern notfalls mitten drin */}
      <div className="min-w-0 font-medium text-gray-800 [&_.truncate]:whitespace-normal [&_.truncate]:break-words [&_.whitespace-nowrap]:whitespace-normal [&_.whitespace-nowrap]:break-all">
        <PedigreeName node={node} herd={herdByKey?.get(node.animal_key)} to={linkFor(node.animal_key)} className="flex-wrap" />
      </div>
      <div className="break-all text-gray-500">
        {node.breed_code ?? ''}
        {node.birth_date ? ` · ${node.birth_date.slice(0, 4)}` : ''}
      </div>
      {node.bv && (
        <div className="text-gray-700">
          {node.bv.label} <span className="font-semibold">{node.bv.value}</span>
          {node.bv.reliability != null ? ` (${node.bv.reliability} %)` : ''}
        </div>
      )}
    </div>
  )
}

export default function PedigreeTree({
  rootKey,
  pedigreeByKey,
  linkFor,
  herdByKey,
}: {
  rootKey: string
  pedigreeByKey: Map<string, PedigreeNode>
  linkFor: (key: string) => string
  /** Tiere im Bestand: mit Laufnummer, TVD-Nummer verlinkt (loadPedigreeData) */
  herdByKey?: Map<string, HerdAnimalRef>
}) {
  const root = pedigreeByKey.get(rootKey)
  const at = (k: string | null | undefined) => (k ? pedigreeByKey.get(k) : undefined)
  const sire = at(root?.sire_key)
  const dam = at(root?.dam_key)
  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="space-y-2">
        <PedigreeCell node={sire} role="Vater" linkFor={linkFor} herdByKey={herdByKey} />
        <div className="grid grid-cols-2 gap-2 pl-2">
          <PedigreeCell node={at(sire?.sire_key)} role="Vatersvater" linkFor={linkFor} herdByKey={herdByKey} />
          <PedigreeCell node={at(sire?.dam_key)} role="Vatersmutter" linkFor={linkFor} herdByKey={herdByKey} />
        </div>
      </div>
      <div className="space-y-2">
        <PedigreeCell node={dam} role="Mutter" linkFor={linkFor} herdByKey={herdByKey} />
        <div className="grid grid-cols-2 gap-2 pl-2">
          <PedigreeCell node={at(dam?.sire_key)} role="Muttersvater" linkFor={linkFor} herdByKey={herdByKey} />
          <PedigreeCell node={at(dam?.dam_key)} role="Muttersmutter" linkFor={linkFor} herdByKey={herdByKey} />
        </div>
      </div>
    </div>
  )
}

/** Nachkommen bzw. Wurfgeschwister als Liste (Tier-Info, Tierdetail, Stammbaum-Ansicht): je Zeile Geschlecht, Tier
 * (Laufnummer, TVD-Nummer, Name) und Geburtsdatum; die ganze Zeile ist antippbar (überdeckter Link), die TVD-Nummer
 * eines Bestandstiers liegt als eigener Link darüber. Ziele: im Bestand `infoLink` (Tier-Info), sonst die
 * Stammbaum-Ansicht; Jungtiere ohne Ohrmarke mit provisorischer Nummer zur Ohrmarken-Erfassung; tot ohne Link.
 * Abgegangene Tiere gedämpft, aber mit Tier-Info (dort steht der Status). */
export function DescendantList({
  list,
  moduleKey,
  infoLink,
  provNr,
  mast,
  label,
  limit = 8,
}: {
  list: Descendant[]
  moduleKey: string
  /** Ziel der Tier-Info eines Bestandstiers (eingebettet im Stall nur ?tier=) */
  infoLink: (herdId: string) => string
  /** provisorische Nummer je birth_offspring.id (lib/relatives.ts provisionalNumbers) */
  provNr?: Map<string, string>
  /** Masttier im Mastplaner je Schlüssel: Ziel des kleinen Links «Mast» */
  mast?: Map<string, string>
  /** Liste für Screenreader, z.B. «Lämmer von 101» */
  label: string
  limit?: number
}) {
  const [expanded, setExpanded] = useState(false)
  const { shown, hidden } = visibleDescendants(list, expanded, limit)
  return (
    <>
      <ul className="divide-y divide-gray-100" aria-label={label}>
        {shown.map((d) => {
          const gone = d.dead || !d.herd || d.herd.status !== 'aktiv'
          const nr = d.offspringId ? provNr?.get(d.offspringId) : undefined
          const target = d.herd
            ? infoLink(d.herd.id)
            : d.key
              ? `/${moduleKey}/stammbaum/${encodeURIComponent(d.key)}`
              : d.offspringId && !d.dead
                ? `/${moduleKey}/ohrmarken?lamm=${encodeURIComponent(d.offspringId)}`
                : null
          const mastTo = d.key ? mast?.get(d.key) : undefined
          const text = d.earTag ? null : `${nr ? `prov. ${nr}` : 'ohne Ohrmarke'}${d.dead ? '' : ' · Ohrmarke offen'}`
          return (
            <li key={d.id} className={`relative flex min-h-11 items-center gap-2 py-0.5 text-sm ${gone ? 'text-gray-500' : 'text-gray-900'}`}>
              {target && (
                <Link
                  to={target}
                  // mit eigenem TVD-Link nur Tippfläche (der TVD-Link ist der zugängliche), sonst der Link der Zeile
                  {...(d.herd ? { 'aria-hidden': true, tabIndex: -1 } : { 'aria-label': d.earTag ? `${d.name ?? d.earTag}, Stammbaum` : `${text}, Ohrmarke erfassen` })}
                  className="absolute inset-0 rounded active:bg-gray-100"
                />
              )}
              <span className="w-4 shrink-0 text-center" aria-label={d.sex === 'w' ? 'weiblich' : d.sex === 'm' ? 'männlich' : 'Geschlecht offen'}>
                {d.sex === 'w' ? '♀' : d.sex === 'm' ? '♂' : '?'}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {d.earTag ? (
                  <AnimalTag animal={d.herd ?? { ear_tag: d.earTag, name: d.name }} to={d.herd ? infoLink(d.herd.id) : undefined} />
                ) : (
                  <span className={d.dead ? '' : 'text-amber-800'}>{text}</span>
                )}
                {d.dead && <span className="ml-1">† verendet</span>}
                {!d.dead && d.herd && d.herd.status !== 'aktiv' && <span className="ml-1 text-xs">{d.herd.status}</span>}
              </span>
              {mastTo && (
                <Link to={mastTo} className="relative z-10 flex min-h-11 shrink-0 items-center px-1 text-xs font-medium text-brand-700">
                  Mast ›
                </Link>
              )}
              <span className="shrink-0 text-xs tabular-nums text-gray-500">{d.birthDate ? fmtDate(d.birthDate) : ''}</span>
            </li>
          )
        })}
      </ul>
      {hidden > 0 && (
        <button type="button" onClick={() => setExpanded(true)} className="min-h-11 w-full text-sm font-medium text-brand-700">
          alle {list.length} anzeigen
        </button>
      )}
    </>
  )
}

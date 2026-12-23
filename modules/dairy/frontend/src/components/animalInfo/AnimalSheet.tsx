import { useMemo, useState, type ReactNode } from 'react'
import { useHasPermission } from '@fmis/core/AuthContext'
import AnimalTag from '@fmis/core/AnimalTag'
import { animalProvider } from '@fmis/core/animals'
import { animalKey, shortEarTag } from '@fmis/core/earTag'
import type { HerdCalc } from '@fmis/tiere/hooks/useHerdCalc'
import { useCalcSet } from '../../hooks/useCalcSet'
import { useMilkFeed } from '../../hooks/useMilkFeed'
import { animalSummary, sireUse, type SummaryBlock } from '../../lib/animalSummary'
import { eventsOf } from '../../lib/animalWarnings'
import { buildCards } from '../../lib/board'
import { SIRE_TRAIT } from '../../lib/breedingTraits'
import { CULLING_SPEC } from '../../lib/cullingSettings'
import { fmtDate } from '../../lib/format'
import type { AnimalContext } from '../../lib/herdContext'
import { GAIN_LIMITS_SPEC } from '../../lib/lambGainLimits'
import { choiceOfKey } from '../../lib/lambSelectionData'
import { descendantsOf, litterOf } from '../../lib/relatives'
import { speciesOf, speciesTerms } from '../../lib/species'
import { STALL_RULES_SPEC } from '../../lib/stallRules'
import { withdrawalUntil } from '../../lib/treatments'
import type { Animal } from '../../types'
import AnimalTimeline from '../AnimalTimeline'
import { WatchlistPicker } from '../AnimalWarnings'
import CaptureMenu from '../CaptureMenu'
import GroupChangePicker from '../GroupChangePicker'
import GroupJump from '../GroupJump'
import { DescendantList, PedigreeName } from '../PedigreeTree'
import SlaughterBox from '../SlaughterBox'
import { ActionBar, IconBar, type ActionKey } from './Bars'
import type { InfoData } from './data'
import Header from './Header'
import InfoChoice from './InfoChoice'
import { ClawPanel, Parents, PedigreePanel, ReasonsPanel, TreatmentPanel } from './InfoPanels'
import MilkBlock, { LactationsBlock } from './MilkBlock'
import { Block, IndexChip, MoreLink, Panel } from './parts'
import ReproBlock from './ReproTimeline'
import WeightBlock from './WeightBlock'
import YoungBlock from './YoungBlock'

export const nameOf = (a: Pick<Animal, 'lauf_nr' | 'ear_tag' | 'name'>) => `${a.lauf_nr ? `${a.lauf_nr} · ` : ''}${shortEarTag(a.ear_tag)}${a.name ? ` ${a.name}` : ''}`

/** Zusammenfassung eines Tiers: Kopf, Blöcke seiner Lebensphase (lib/animalSummary.ts), Symbolleiste, Knopfzeile.
 * Es ist immer höchstens ein Abschnitt aufgeklappt. Mit `key={Tier}` verwenden. */
export default function AnimalSheet({
  moduleKey,
  ctx,
  data,
  calc,
  infoLink,
  initialOpen = null,
  onGroupChanged,
}: {
  moduleKey: string
  ctx: AnimalContext
  data: InfoData
  /** Rechenwerte je Tiergruppe (useHerdCalc mit `members`) */
  calc: HerdCalc
  infoLink: (animalId: string) => string
  initialOpen?: ActionKey | null
  /** Gruppenwechsel gespeichert (das Dashboard liest seine Spalten neu) */
  onGroupChanged?: () => void
}) {
  const species = speciesOf(moduleKey)
  const sheep = species === 'sheep'
  const youngPl = sheep ? 'Lämmer' : 'Kälber'
  const a = ctx.animal
  const today = data.today
  const inactive = a.status !== 'aktiv'
  const key = animalKey(a.ear_tag) ?? a.ear_tag
  const [open, setOpen] = useState<string | null>(initialOpen)
  const toggle = (k: string) => {
    setOpen((o) => (o === k ? null : k))
    setMsg(null)
  }
  const [msg, setMsg] = useState<string | null>(null)
  // nach einem Gruppenwechsel die Marke der Gruppe neu lesen
  const [groupVersion, setGroupVersion] = useState(0)
  const canMove = useHasPermission('tiere:herden:write') && !!animalProvider(moduleKey)

  // Werte der heutigen Gruppe des Tiers, sonst Grundwert der Tierart
  const thresholds = useCalcSet(CULLING_SPEC, moduleKey, species, calc).forAnimal(a.id)
  const gainLimits = useCalcSet(GAIN_LIMITS_SPEC, moduleKey, species, calc).forAnimal(a.id)
  const rules = useCalcSet(STALL_RULES_SPEC, moduleKey, species, calc).forAnimal(a.id)
  const milkingsPerDay = useMilkFeed(moduleKey, species, calc).forAnimal(a.id).milkingsPerDay

  const ranked = data.lambByAnimal.get(a.id)
  const journal = useMemo(() => data.journalByAnimal.get(a.id) ?? [], [data, a.id])
  const ev = eventsOf(data.events, a.id)
  const until = (kind: 'milk' | 'meat') =>
    journal
      .map((j) => withdrawalUntil(j, kind))
      .filter((d): d is string => d != null && d >= today)
      .sort()
      .at(-1)
  const milkUntil = until('milk')
  const meatUntil = until('meat')

  // Eltern: Stammbaum, sonst die Geburt, aus der das Tier stammt (dort auch die Wurfgeschwister)
  const { pedigreeByKey } = data.pedigree
  const node = pedigreeByKey.get(key)
  const litter = useMemo(() => litterOf(key, data.births, data.herdByKey), [key, data])
  const sireKey = node?.sire_key ?? litter?.birth.sire_key ?? animalKey(litter?.birth.sire_ear_tag) ?? null
  const damKey = node?.dam_key ?? (litter ? animalKey(data.context.get(litter.birth.dam_id)?.animal.ear_tag) : null)
  const descendants = useMemo(() => descendantsOf({ animalId: a.id, key, births: data.births, pedigree: data.pedigree.pedigreeByKey.values(), herdByKey: data.herdByKey }), [a.id, key, data])

  const { card, summary: s } = useMemo(() => {
    const [c] = buildCards({
      species,
      today,
      thresholds,
      context: data.context,
      refs: [
        {
          moduleKey,
          id: a.id,
          ear_tag: a.ear_tag,
          lauf_nr: a.lauf_nr,
          name: a.name,
          label: nameOf(a),
          sex: a.sex,
          birth_date: a.birth_date,
          species: sheep ? 'schafe' : 'rinder',
          parity: Math.max(ctx.lactationNumber ?? 0, ctx.births.length),
          dry: data.milk.dry.has(a.id),
        },
      ],
      groupOf: calc.groupToday ?? new Map(),
      entries: [],
      nursing: data.nursing,
      bucket: data.bucket,
      breedingTrait: SIRE_TRAIT[species].trait,
      choices: new Map([[key, choiceOfKey(data.sel, key)] as const].flatMap(([k, v]) => (v ? [[k, v] as const] : []))),
      marks: data.marks,
      weights: data.weights,
    })
    return {
      card: c,
      summary: animalSummary({
        species,
        today,
        card: c,
        ctx,
        inactive,
        calving: speciesTerms(moduleKey).calving,
        series: data.milk.series.get(a.id),
        milkingsPerDay,
        thresholds,
        gainLimits,
        rules: sheep ? null : rules,
        checks: eventsOf(data.events, a.id).checks.map((k) => ({ ...k, weeks: ctx.pregnancy?.date === k.check_date ? ctx.pregnancy.weeks : null })),
        lamb: data.lambEntry.get(a.id) ?? null,
        weight: data.weights.get(a.id) ?? null,
        pedigreeIndex: ranked?.index ?? null,
        lastTreatment: journal[0]?.entry_date ?? null,
        withdrawal: !!(milkUntil || meatUntil),
        claw: data.claws.get(a.id),
        hasPedigree: !!(sireKey || damKey),
      }),
    }
  }, [species, sheep, today, thresholds, gainLimits, rules, milkingsPerDay, data, ctx, a, key, inactive, moduleKey, calc.groupToday, ranked, journal, milkUntil, meatUntil, sireKey, damKey])

  const detail = `/${moduleKey}/tiere/${a.id}`

  // Elterntier: im Bestand mit Tier-Info, sonst Stammbaum-Ansicht (falls dort bekannt), sonst nur die Nummer
  const parent = (k: string | null, fallback: { ear_tag: string | null; name?: string | null } | null): ReactNode => {
    if (!k) return '?'
    const herd = data.herdByKey.get(k)
    const pn = pedigreeByKey.get(k)
    if (herd || pn) return <PedigreeName node={pn ?? { ear_tag: herd!.ear_tag, name: herd!.name }} herd={herd} to={herd ? infoLink(herd.id) : `/${moduleKey}/stammbaum/${encodeURIComponent(k)}`} />
    return <AnimalTag animal={fallback ?? { ear_tag: k }} />
  }
  const sireBv = sireKey ? pedigreeByKey.get(sireKey)?.bv : undefined
  const sire = (
    <>
      {parent(sireKey, litter ? { ear_tag: litter.birth.sire_ear_tag, name: litter.birth.sire_name } : null)}
      {sireBv && (
        <span className="text-xs tabular-nums text-gray-600">
          {sireBv.label} {sireBv.value}
        </span>
      )}
    </>
  )
  const dam = parent(damKey, null)

  // Rind in Aufzucht: Schlachtwert offen; sonst hinter dem Knopf. Schafe: nur weibliche ausserhalb der Jungtiere vormerken
  const slaughterInline = s.blocks.includes('schlachtwert')
  const canSlaughter = !inactive && (sheep ? !ranked && a.sex !== 'm' : true)
  const slaughterBox = <SlaughterBox moduleKey={moduleKey} animalId={a.id} label={nameOf(a)} cattle={!sheep} markable={a.sex !== 'm'} />
  const choice = ranked && !ctx.lactationNumber && !inactive ? <InfoChoice key={ranked.key} moduleKey={moduleKey} animalId={a.id} lambKey={ranked.key} sel={data.sel} rec={data.recommendations.get(ranked.key) ?? null} today={today} /> : null

  const young = (text: string, total: string | null, withLitter: boolean) => (
    <YoungBlock key="junge" label={youngPl} litter={withLitter ? (s.young?.litter ?? null) : null} text={text} total={total} sheep={sheep} open={open === 'junge'} onToggle={() => toggle('junge')}>
      {descendants.length > 0 ? (
        <DescendantList list={descendants} moduleKey={moduleKey} infoLink={infoLink} provNr={data.provNr} mast={data.mast} label={`${youngPl} von ${nameOf(a)}`} />
      ) : (
        <p className="text-sm text-gray-700">Keine {youngPl} erfasst.</p>
      )}
      <MoreLink to={`${detail}#geburten`}>Geburten</MoreLink>
    </YoungBlock>
  )

  const block = (b: SummaryBlock): ReactNode => {
    switch (b) {
      case 'milch':
        return s.milk && <MilkBlock key={b} milk={s.milk} index={s.index} lactations={s.lactations} />
      case 'laktationen':
        return (s.lactations || s.index) && <LactationsBlock key={b} lactations={s.lactations ?? { levels: [], scc: [], tip: { title: '', rows: [] }, last: null, scc12m: null }} index={s.index} />
      case 'fortpflanzung':
        return <ReproBlock key={b} headline={s.repro.headline} marks={s.repro.marks} big={s.phase === 'galt'} />
      case 'junge':
        return s.young ? young(s.young.text || `${descendants.length} ${youngPl}`, s.young.total, true) : null
      case 'gewicht': {
        // ausgewachsene Schafe werden kaum gewogen: ohne Gewicht kein leerer Block
        const index = s.phase === 'aufzucht' && s.index ? <IndexChip index={s.index} /> : null
        return s.weight || index || s.phase === 'jungtier' || !sheep ? <WeightBlock key={b} weight={s.weight} limits={gainLimits} young={s.phase === 'jungtier'} extra={index} height={slaughterInline ? 88 : 112} /> : null
      }
      case 'aufzucht':
        return (
          <Block key={b} label="Aufzucht">
            {(s.rearing || s.index) && (
              <div className="flex items-baseline justify-between gap-2">
                <b className="text-sm text-gray-900">{s.rearing ? `${s.rearing.state === 'abgesetzt' ? '✓' : '🍼'} ${s.rearing.text}` : ''}</b>
                {s.index && <IndexChip index={s.index} />}
              </div>
            )}
            <Parents sire={sire} dam={dam} />
          </Block>
        )
      case 'schlachtwert':
        return !inactive && <div key={b}>{slaughterBox}</div>
      case 'zucht': {
        const use = sireUse(data.context.values(), key, today)
        const bv = card.breedingValue ?? data.sel.sireValues.get(key) ?? null
        const facts = [bv != null ? `${SIRE_TRAIT[species].label} ${Math.round(bv)}` : null, use.lastMating ? `letzter Einsatz ${fmtDate(use.lastMating)}` : null, use.matings12m ? `${use.matings12m} in 12 Mt.` : null].filter(Boolean)
        return (
          <div key={b} className="space-y-1.5">
            {facts.length > 0 && (
              <Block label="Zucht">
                <p className="text-sm font-semibold tabular-nums text-gray-900">{facts.join(' · ')}</p>
              </Block>
            )}
            {descendants.length > 0 && young(`${descendants.length} Nachkommen`, null, false)}
          </div>
        )
      }
    }
  }

  const actions: ActionKey[] = [...(inactive ? [] : (['erfassen'] as const)), 'merken', ...(!inactive && canMove ? (['gruppe'] as const) : []), ...(canSlaughter && !slaughterInline ? (['schlachten'] as const) : [])]

  return (
    <article className="space-y-1.5">
      <Header animal={a} summary={s} milkUntil={milkUntil} meatUntil={meatUntil} lists={ev.lists} group={<GroupJump key={groupVersion} compact moduleKey={moduleKey} animalId={a.id} />} />
      {s.blocks.map(block)}
      {/* Nachkommen aus dem Stammbaum bei einem Tier ohne eigene Geburt im Betrieb */}
      {!s.young && descendants.length > 0 && s.phase !== 'maennlich' && young(`${descendants.length} ${youngPl}`, null, false)}
      {s.phase === 'jungtier' && choice}

      <IconBar icons={s.icons} open={open} onToggle={toggle} />
      {open === 'behandlung' && (
        <Panel id="tierinfo-behandlung">
          <TreatmentPanel entries={journal} today={today} to={`${detail}#journal`} />
        </Panel>
      )}
      {open === 'klauen' && (
        <Panel id="tierinfo-klauen">
          <ClawPanel claw={data.claws.get(a.id)} species={species} to={`${detail}#klauen`} />
        </Panel>
      )}
      {open === 'abstammung' && (
        <Panel id="tierinfo-abstammung">
          <PedigreePanel
            sire={sire}
            dam={dam}
            inbreeding={data.pedigree.inbreeding.inbreeding(key)}
            siblings={
              litter && litter.siblings.length > 0 ? (
                <>
                  <h2 className="mt-1 text-xs font-semibold text-gray-600">Geschwister im Wurf · {fmtDate(litter.birth.birth_date)}</h2>
                  <DescendantList list={litter.siblings} moduleKey={moduleKey} infoLink={infoLink} provNr={data.provNr} mast={data.mast} label={`Geschwister von ${nameOf(a)}`} />
                </>
              ) : null
            }
            to={`${detail}#abstammung`}
          />
        </Panel>
      )}
      {open === 'gruende' && (
        <Panel id="tierinfo-gruende">
          <ReasonsPanel reasons={s.reasons} to={`/${moduleKey}/ausmerzen?tier=${a.id}`} />
        </Panel>
      )}
      {open === 'verlauf' && (
        <Panel id="tierinfo-verlauf">
          <AnimalTimeline animal={a} species={species} moduleKey={moduleKey} />
        </Panel>
      )}

      <ActionBar actions={actions} open={open} onToggle={toggle} marked={card.cullMark === 'schlachten'} detailsTo={detail} />
      {msg && (
        <p role="status" className="text-sm font-semibold text-green-800">
          ✓ {msg}
        </p>
      )}
      {open === 'erfassen' && !inactive && (
        <Panel id="tierinfo-erfassen">
          <CaptureMenu moduleKey={moduleKey} animal={a} />
        </Panel>
      )}
      {open === 'merken' && (
        <Panel id="tierinfo-merken">
          <WatchlistPicker
            animalIds={[a.id]}
            reason={null}
            onDone={(m) => {
              setOpen(null)
              setMsg(m)
            }}
          />
        </Panel>
      )}
      {open === 'gruppe' && (
        <Panel id="tierinfo-gruppe">
          <GroupChangePicker
            moduleKey={moduleKey}
            animalId={a.id}
            sheep={sheep}
            onDone={(m) => {
              setOpen(null)
              setGroupVersion((v) => v + 1)
              setMsg(m)
              onGroupChanged?.()
            }}
          />
        </Panel>
      )}
      {open === 'schlachten' && <Panel id="tierinfo-schlachten">{slaughterBox}</Panel>}
      {s.phase !== 'jungtier' && choice}
    </article>
  )
}

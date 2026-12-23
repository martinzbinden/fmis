import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { areaLabel, type BoardCard } from '../lib/board'
import { VERDICT_LABEL, type VerdictResult } from '../lib/cardVerdict'
import { fmtDate } from '../lib/format'
import { likelyBirth, shiftText } from '../lib/gestationHint'
import type { MeatValue } from '../lib/meatValue'
import { METHOD_LABEL, RESULT_LABEL } from '../lib/pregnancy'
import { speciesTerms } from '../lib/species'

export type CardMoney = { slaughter: number; keep: number; diff: number }

const n1 = (v: number | null, d = 1) => (v == null ? '–' : v.toLocaleString('de-CH', { minimumFractionDigits: d, maximumFractionDigits: d }))
const n0 = (v: number | null) => (v == null ? '–' : Math.round(v).toLocaleString('de-CH'))

/** Weitere Werte eines Tiers aus dem Dashboard: Geldbilanz, Punkte der Empfehlung, Trächtigkeit, Geburt, Leistung und
 * Ausmerzgründe. Steht auf der aufgeklappten Karte («Mehr») und unter der Tier-Info über dem Dashboard; dort (`inSheet`)
 * ohne die Abschnitte, die das Blatt selbst zeigt. */
export default function CardDetails({
  card,
  moduleKey,
  meat,
  verdict,
  money,
  onCarcass,
  lambValue,
  inSheet = false,
}: {
  card: BoardCard
  moduleKey: string
  /** geschätzter Schlachtwert als Satz */
  meat?: MeatValue | null
  verdict?: VerdictResult | null
  money?: CardMoney | null
  /** Rindvieh: klassieren (CH-TAX) oder Gewicht erfassen */
  onCarcass?: (kind: 'chtax' | 'gewicht') => void
  /** Zucht-Mehrwert eines Jungtiers mit Herleitung */
  lambValue?: { francs: number; tip: string } | null
  inSheet?: boolean
}) {
  const terms = speciesTerms(moduleKey)
  // im Blatt keine leeren Abschnitte (Jungtier, Rind, Stier)
  const births = !inSheet || !!card.lastBirth || !!card.parity
  const performance = !inSheet || card.lactationNumber != null || card.ltlMilk != null || card.breedingValue != null || !!card.breedingEstimate
  const empty = inSheet && !births && !performance && !money && !meat && !lambValue && !verdict?.parts.length
  return (
    <div className="space-y-2 text-gray-700">
      {empty && <p>Keine weiteren Werte.</p>}
      {money && <MoneyBalance money={money} />}
      {onCarcass && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[0.73rem] text-gray-600">Fleischwert genauer:</span>
          <button type="button" onClick={() => onCarcass('chtax')} className="min-h-10 rounded-lg border border-gray-300 bg-white px-2.5 text-[0.8rem] font-medium text-gray-800 active:bg-gray-50">
            🏷️ Klassieren
          </button>
          <button type="button" onClick={() => onCarcass('gewicht')} className="min-h-10 rounded-lg border border-gray-300 bg-white px-2.5 text-[0.8rem] font-medium text-gray-800 active:bg-gray-50">
            ⚖️ Gewicht
          </button>
        </div>
      )}
      {/* was im Kopf nur als title steht (am Handy unsichtbar): aufgeklappt als Text */}
      {meat && (
        <p className="text-[0.73rem] text-gray-600">
          Schlachtwert ≈ {Math.round(meat.net)} Fr.: {meat.kind}, {meat.ageDays} Tage am Schlachttermin, ca. {meat.kg} kg SG, {meat.pricePerKg.toFixed(2)} Fr./kg, nach Abzügen
        </p>
      )}
      {meat?.boundary && <p className="text-[0.73rem] text-amber-900">⏳ Preisgrenze: {meat.boundary.text}</p>}
      {verdict && verdict.parts.length > 0 && (
        <p className="text-[0.73rem] text-gray-600">
          {VERDICT_LABEL[verdict.verdict]}: {verdict.points} Punkte ({verdict.parts.map((p) => `${p.label} ${p.points > 0 ? '+' : ''}${p.points}`).join(', ')})
        </p>
      )}
      {!inSheet && (
        <>
          <Section title="Tier">
            <Row k="ID-Nummer" v={card.earTag} />
            {card.name && <Row k="Name" v={card.name} />}
            <Row k="Laufnummer" v={card.laufNr ?? '–'} />
          </Section>
          <Section title="Trächtigkeit">
            {card.pregnancy ? (
              <>
                <Row k="Ergebnis" v={`${RESULT_LABEL[card.pregnancy.result]} (${fmtDate(card.pregnancy.date)})`} />
                {card.pregnancy.method && <Row k="Methode" v={METHOD_LABEL[card.pregnancy.method]} />}
                {card.pregnancy.weeks != null && <Row k="Dauer" v={`${card.pregnancy.weeks} Wochen`} />}
              </>
            ) : (
              <Row k="Ergebnis" v={card.sex === 'w' ? `seit der letzten ${terms.calving} nicht untersucht` : '–'} />
            )}
            {card.expectedBirth && <Row k="Erwartete Geburt" v={`${fmtDate(card.expectedBirth)}${card.gestationShift ? ` (eher ${fmtDate(likelyBirth(card.expectedBirth, card.gestationShift))})` : ''}`} />}
            {card.expectedBirth && card.gestationShift && <p className="text-[0.73rem] text-gray-600">{shiftText(card.gestationShift, card.expectedBirth, fmtDate)}</p>}
          </Section>
        </>
      )}
      {lambValue && (
        <div>
          <Row k="Zucht-Mehrwert" v={`${lambValue.francs > 0 ? '+' : lambValue.francs < 0 ? '−' : '±'}${Math.abs(lambValue.francs).toLocaleString('de-CH')} Fr.`} />
          <p className="text-[0.73rem] text-gray-600">{lambValue.tip}</p>
        </div>
      )}
      {births && (
        <Section title={terms.calving}>
          <Row k="Letzte" v={card.lastBirth ? `${fmtDate(card.lastBirth)}${card.daysSinceBirth != null ? ` (vor ${card.daysSinceBirth} Tagen)` : ''}` : '–'} />
          <Row k="Anzahl" v={n0(card.parity)} />
          {card.lastLitterSize != null && <Row k="Letzter Wurf" v={`${card.lastLitterSize} Tiere`} />}
          {card.litterMean != null && <Row k="Wurfgrösse Ø" v={n1(card.litterMean)} />}
          {card.nursing > 0 && <Row k="Saugend" v={String(card.nursing)} />}
          {card.intervalDays != null && <Row k="Abstand der Geburten Ø" v={`${card.intervalDays} Tage`} />}
        </Section>
      )}
      {performance && (
        <Section title="Leistung">
          <Row k="Laktation Nr." v={n0(card.lactationNumber)} />
          <Row k="Ggü. Gleichaltrigen" v={card.performanceRel == null ? '–' : `${n0(card.performanceRel * 100)} %`} />
          <Row k="Lebenstagleistung" v={card.ltlMilk == null ? '–' : `${n1(card.ltlMilk, 2)} kg`} />
          <Row k="Zellzahl Ø 12 Mt." v={card.scc12m == null ? '–' : `${n0(card.scc12m)} (1000/ml)`} />
          {card.breedingValue != null ? <Row k="Zuchtwert" v={n0(card.breedingValue)} /> : card.breedingEstimate && <Row k="Zuchtwert (Schätzung)" v={`≈ ${n0(card.breedingEstimate.value)} aus Abstammung`} />}
        </Section>
      )}
      {!inSheet && (
        <>
          <Section title="Ausmerzgründe">
            {card.reasons.length === 0 ? (
              <p className="text-gray-500">keine</p>
            ) : (
              <ul className="space-y-0.5">
                {card.reasons.map((r, i) => (
                  <li key={i}>
                    <span className="mr-1 rounded bg-red-50 px-1 text-[0.73rem] text-red-900">{areaLabel(r.area)}</span>
                    {r.text}
                  </li>
                ))}
              </ul>
            )}
            {card.healthDays12m > 0 && <Row k="Behandlungstage 12 Mt." v={String(card.healthDays12m)} />}
          </Section>
          <Link to={`/${moduleKey}/tiere/${card.id}`} className="flex min-h-11 items-center font-medium text-brand-700 underline">
            Tierdetail öffnen →
          </Link>
        </>
      )}
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="mb-0.5 text-[0.73rem] font-semibold uppercase tracking-wide text-gray-500">{title}</h4>
      <div className="space-y-0.5">{children}</div>
    </div>
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-gray-500">{k}</span>
      <span className="text-right text-gray-900">{v}</span>
    </div>
  )
}

/** Geldbilanz: schlachten jetzt gegen behalten bis zur Geburt; der Balken kippt zur besseren Seite. */
function MoneyBalance({ money }: { money: { slaughter: number; keep: number; diff: number } }) {
  const fr = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v)).toLocaleString('de-CH')} Fr.`
  const max = Math.max(Math.abs(money.slaughter), Math.abs(money.keep), 1)
  const w = (v: number) => `${Math.min(100, (Math.abs(v) / max) * 100)}%`
  const slaughterBetter = money.diff > 0
  return (
    <div className="rounded-lg bg-gray-50 p-2" aria-label="Geldbilanz">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-gray-700">🥩 Schlachten jetzt</span>
        <span className={`font-semibold tabular-nums ${money.slaughter >= 0 ? 'text-emerald-800' : 'text-red-800'}`}>{fr(money.slaughter)}</span>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-gray-700">🥛 Behalten bis zur Geburt</span>
        <span className={`font-semibold tabular-nums ${money.keep >= 0 ? 'text-emerald-800' : 'text-red-800'}`}>{fr(money.keep)}</span>
      </div>
      <div className="mt-1.5 flex h-2.5 items-stretch" aria-hidden>
        <div className="flex flex-1 justify-end rounded-l-full bg-white">
          <div className={`h-full rounded-l-full ${money.keep >= 0 ? 'bg-emerald-500' : 'bg-red-500'}`} style={{ width: w(money.keep) }} />
        </div>
        <div className="w-0.5 bg-gray-500" />
        <div className="flex-1 rounded-r-full bg-white">
          <div className={`h-full rounded-r-full ${money.slaughter >= 0 ? 'bg-emerald-500' : 'bg-red-500'}`} style={{ width: w(money.slaughter) }} />
        </div>
      </div>
      <div className="flex justify-between text-[0.73rem] text-gray-500">
        <span>behalten</span>
        <span>schlachten</span>
      </div>
      <p className={`mt-1 rounded px-1.5 py-0.5 text-[0.73rem] font-medium ${slaughterBetter ? 'bg-emerald-100 text-emerald-900' : 'bg-sky-100 text-sky-900'}`}>
        {slaughterBetter ? `Schlachten bringt ≈ ${Math.round(money.diff).toLocaleString('de-CH')} Fr. mehr` : `Behalten bringt ≈ ${Math.round(-money.diff).toLocaleString('de-CH')} Fr. mehr`} (ohne Wert der nächsten Lämmer)
      </p>
    </div>
  )
}

import { useMemo, useState } from 'react'
import NumberInput from '@fmis/core/NumberInput'
import { errorText, notifySuccess } from '@fmis/core/toast'
import { undoAction } from '@fmis/core/undo'
import Modal from './Modal'
import { softDeleteRow, upsertRows } from '../db/write'
import { parcelHints, type MainCrop } from '../lib/rotationRules'
import { PRECROP_INFO, precropNotes, type PrecropValue } from '../lib/precropValues'
import { lockKey } from '../lib/rotationYears'
import type { FieldDeclaration, FieldLineageSummary } from '../types'

export interface CropOption {
  code: string
  name: string
}

/** Eine Kultur für mehrere Parzellen und auf Wunsch wiederkehrend planen
 * («alle n Jahre bis …»). Deklarierte Jahre (Import aus GELAN, lib/rotationYears.ts)
 * lassen sich nicht planen und werden übersprungen; eine schon
 * geplante Hauptkultur im selben Jahr wird ersetzt. Vorschau der
 * Anbaupausen vor dem Speichern. Mit `initial` ändert der Dialog eine bestehende
 * Planung (eine Parzelle, ohne Wiederholen): gleiche Zeile, bei anderem Jahr wird
 * die alte Zeile entfernt (Soft-Delete, im selben Rückgängig-Schritt). */
export default function PlanDialog({
  lineages,
  byLineage,
  allCrops,
  cropOptions,
  initial,
  locked,
  onClose,
}: {
  lineages: FieldLineageSummary[]
  byLineage: Map<string, FieldDeclaration[]>
  allCrops: MainCrop[]
  cropOptions: CropOption[]
  /** bestehende Planung ändern (source 'plan') */
  initial?: FieldDeclaration
  /** deklarierte Jahre je Betrieb, `${farm_id}|${jahr}` — nicht planbar */
  locked: Set<string>
  onClose: (saved: boolean) => void
}) {
  const maxYear = Math.max(new Date().getFullYear(), ...lineages.flatMap((l) => (byLineage.get(l.lineage_id) ?? []).map((d) => d.jahr)))
  const initialKnown = initial ? cropOptions.some((o) => o.code === initial.kultur_code) : false
  const [year, setYear] = useState(String(initial?.jahr ?? maxYear + 1))
  const [kulturCode, setKulturCode] = useState(initial ? (initialKnown ? initial.kultur_code : '__custom__') : '')
  const [customName, setCustomName] = useState(initial && !initialKnown ? (initial.kultur_name_de ?? initial.kultur_code) : '')
  const [sorte, setSorte] = useState(initial?.sorte ?? '')
  const [zwischenfutter, setZwischenfutter] = useState(initial ? initial.sequence_in_year > 1 : false)
  const [repeat, setRepeat] = useState(false)
  const [every, setEvery] = useState('4')
  const [until, setUntil] = useState(String(maxYear + 8))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isCustom = kulturCode === '__custom__'
  const code = isCustom ? customName.trim() : kulturCode
  const name = isCustom ? customName.trim() : cropOptions.find((o) => o.code === kulturCode)?.name

  const years = useMemo(() => {
    const start = Number(year)
    if (!Number.isInteger(start)) return []
    if (!repeat) return [start]
    const step = Number(every)
    const end = Number(until)
    if (!Number.isInteger(step) || step < 1 || !Number.isInteger(end) || end < start) return [start]
    const out: number[] = []
    for (let y = start; y <= end && out.length < 30; y += step) out.push(y)
    return out
  }, [year, repeat, every, until])

  // gewählte Jahre, die für alle gewählten Parzellen deklariert sind
  const lockedChosen = years.filter((y) => lineages.length > 0 && lineages.every((l) => locked.has(lockKey(l.farm_id, y))))

  // Was geschrieben würde: je Parzelle und Jahr eine Zeile (neu oder ersetzt), deklarierte und importierte Jahre übersprungen
  const plan = useMemo(() => {
    const rows: FieldDeclaration[] = []
    const skipped: string[] = []
    if (!code) return { rows, skipped }
    for (const l of lineages) {
      const decls = byLineage.get(l.lineage_id) ?? []
      const latest = [...decls].sort((a, b) => b.jahr - a.jahr || a.sequence_in_year - b.sequence_in_year)[0]
      for (const y of years) {
        if (locked.has(lockKey(l.farm_id, y))) {
          skipped.push(`${l.flurname ?? l.kultur_name_de ?? l.kultur_code} ${y}`)
          continue
        }
        const sameYear = decls.filter((d) => d.jahr === y)
        const main = sameYear.find((d) => d.sequence_in_year === 1)
        if (!zwischenfutter && main?.source === 'import') {
          skipped.push(`${l.flurname ?? l.kultur_name_de ?? l.kultur_code} ${y}`)
          continue
        }
        // beim Ändern eines Zwischenfutters dieselbe Zeile (gleiches Jahr) weiterführen
        const keepInitial = initial && zwischenfutter && initial.sequence_in_year > 1 && initial.lineage_id === l.lineage_id && initial.jahr === y ? initial : null
        const base = keepInitial ?? (!zwischenfutter && main ? main : null)
        rows.push({
          ...(base ?? {}),
          id: base?.id ?? crypto.randomUUID(),
          farm_id: l.farm_id,
          lineage_id: l.lineage_id,
          management_unit_external_id: latest?.management_unit_external_id ?? null,
          external_kultur_id: null,
          jahr: y,
          sequence_in_year: keepInitial ? keepInitial.sequence_in_year : zwischenfutter ? sameYear.length + 1 : 1,
          kultur_code: code,
          kultur_name_de: name ?? code,
          kultur_name_fr: null,
          flurname: latest?.flurname ?? l.flurname ?? null,
          area_a: latest?.area_a ?? null,
          baeume: null,
          geometry: latest?.geometry ?? null,
          source: 'plan',
          notes: base?.notes ?? null,
          // Saat/Ernte einer schon geplanten Zeile bleiben
          start_date: base?.start_date ?? null,
          end_date: base?.end_date ?? null,
          sorte: sorte.trim() || null,
        } as FieldDeclaration)
      }
    }
    return { rows, skipped }
  }, [code, name, sorte, zwischenfutter, years, lineages, byLineage, initial, locked])

  // Vorschau mit dem Plan: Anbaupausen (KIP Variante 1) und Vorfruchtwerte (AGRIDEA, Empfehlung)
  const { preview, precrop } = useMemo(() => {
    if (zwischenfutter || plan.rows.length === 0) return { preview: [], precrop: [] }
    const ids = new Set(lineages.map((l) => l.lineage_id))
    const replaced = new Set(plan.rows.map((r) => `${r.lineage_id}|${r.jahr}`))
    const crops = [
      ...allCrops.filter((c) => ids.has(c.lineage_id) && !(c.sequence_in_year === 1 && replaced.has(`${c.lineage_id}|${c.jahr}`))),
      ...plan.rows,
    ]
    const label = new Map(lineages.map((l) => [l.lineage_id, l.flurname ?? l.kultur_name_de ?? l.kultur_code]))
    // gleiche Meldung für mehrere Parzellen zusammenfassen
    const group = <T,>(items: { lineage: string; key: string; item: T }[]) => {
      const m = new Map<string, { item: T; parcels: string[] }>()
      for (const i of items) {
        const g = m.get(i.key) ?? { item: i.item, parcels: [] }
        g.parcels.push(label.get(i.lineage) ?? '')
        m.set(i.key, g)
      }
      return [...m.values()]
    }
    const planned = (lineage: string, jahr: number) => replaced.has(`${lineage}|${jahr}`)
    const pause = parcelHints(crops)
      .filter((h) => h.years.some((y) => planned(h.lineage_id, y)))
      .map((h) => ({ lineage: h.lineage_id, key: `${h.jahr}: ${h.text}`, item: `${h.jahr}: ${h.text}` }))
    const vf = precropNotes(crops)
      .filter((n) => planned(n.lineage_id, n.jahr) || planned(n.lineage_id, n.jahr - 1))
      .map((n) => ({ lineage: n.lineage_id, key: `${n.jahr}: ${n.text}`, item: { text: `${n.jahr}: ${n.text}`, value: n.result.value } }))
    const multi = lineages.length > 1
    return {
      preview: group(pause).map((g) => (multi ? `${g.item} — ${g.parcels.join(', ')}` : g.item)),
      precrop: group<{ text: string; value: PrecropValue | null }>(vf).map((g) => ({ ...g.item, text: multi ? `${g.item.text} — ${g.parcels.join(', ')}` : g.item.text })),
    }
  }, [plan.rows, allCrops, lineages, zwischenfutter])

  async function save() {
    if (!code) {
      setError('Bitte eine Kultur wählen oder eingeben.')
      return
    }
    // der Hinweis beim Jahr sagt es schon, der Knopf ist dann gesperrt
    if (!repeat && lockedChosen.length > 0) return
    if (plan.rows.length === 0) {
      setError('Nichts zu planen — alle gewählten Jahre sind deklariert (Import aus GELAN).')
      return
    }
    setBusy(true)
    setError(null)
    try {
      // geänderte Planung in ein anderes Jahr oder auf eine andere Zeile: die alte Zeile entfernen
      const dropInitial = initial && !plan.rows.some((r) => r.id === initial.id)
      await undoAction(initial ? `Planung geändert: ${name ?? code}` : `Fruchtfolge geplant: ${name ?? code}`, async () => {
        await upsertRows('field_declarations', plan.rows as never)
        if (dropInitial) await softDeleteRow('field_declarations', initial.id)
      })
      notifySuccess(initial ? 'Planung geändert' : `${plan.rows.length} ${plan.rows.length === 1 ? 'Eintrag' : 'Einträge'} geplant`)
      onClose(true)
    } catch (e) {
      setError(errorText(e, 'Planen fehlgeschlagen'))
    } finally {
      setBusy(false)
    }
  }

  const input = 'mt-1 min-h-11 w-full rounded border border-gray-300 px-2 text-base'

  return (
    <Modal title={initial ? `Planung ändern: ${initial.jahr}` : `Planen: ${lineages.length} ${lineages.length === 1 ? 'Parzelle' : 'Parzellen'}`} onClose={() => onClose(false)}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <p className="text-xs text-gray-500">{lineages.map((l) => l.flurname ?? l.kultur_name_de ?? l.kultur_code).join(', ')}</p>
        <label className="block text-sm">
          Kultur
          <select value={kulturCode} onChange={(e) => setKulturCode(e.target.value)} className={`${input} bg-white`}>
            <option value="" disabled>
              Kultur wählen…
            </option>
            {cropOptions.map((o) => (
              <option key={o.code} value={o.code}>
                {o.name}
              </option>
            ))}
            <option value="__custom__">— eigene Eingabe —</option>
          </select>
        </label>
        {isCustom && (
          <input type="text" placeholder="Kulturname" value={customName} onChange={(e) => setCustomName(e.target.value)} className={input} />
        )}
        <div className="flex flex-wrap items-end gap-3">
          <label className="w-28 text-sm">
            {repeat ? 'Ab Jahr' : 'Jahr'}
            <NumberInput value={year} onChange={(e) => setYear(e.target.value)} className={input} />
          </label>
          <label className="flex min-h-11 items-center gap-1.5 text-sm">
            <input type="checkbox" checked={zwischenfutter} onChange={(e) => setZwischenfutter(e.target.checked)} />
            Zwischenfutter
          </label>
          {!initial && (
            <label className="flex min-h-11 items-center gap-1.5 text-sm">
              <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
              wiederholen
            </label>
          )}
        </div>
        {!repeat && lockedChosen.length > 0 && (
          <p className="text-sm text-amber-800">🔒 {lockedChosen[0]} ist deklariert – Planung nicht mehr möglich.</p>
        )}
        {repeat && (
          <div className="flex flex-wrap items-end gap-3">
            <label className="w-28 text-sm">
              alle … Jahre
              <NumberInput value={every} onChange={(e) => setEvery(e.target.value)} className={input} />
            </label>
            <label className="w-28 text-sm">
              bis Jahr
              <NumberInput value={until} onChange={(e) => setUntil(e.target.value)} className={input} />
            </label>
            <span className="pb-3 text-xs text-gray-500">{years.join(', ')}</span>
          </div>
        )}
        <label className="block text-sm">
          Sorte (optional)
          <input type="text" value={sorte} onChange={(e) => setSorte(e.target.value)} className={input} />
        </label>

        {code && (
          <div className="space-y-1 rounded bg-gray-50 p-2 text-xs">
            <div className="text-gray-700">
              {plan.rows.length} {plan.rows.length === 1 ? 'Eintrag' : 'Einträge'}
              {plan.rows.some((r) => (byLineage.get(r.lineage_id) ?? []).some((d) => d.id === r.id)) && ' (bestehende Planung im selben Jahr wird ersetzt)'}
            </div>
            {plan.skipped.length > 0 && <div className="text-gray-500">Übersprungen, deklariert (Import aus GELAN): {plan.skipped.join(', ')}</div>}
            {preview.length === 0 ? (
              !zwischenfutter && <div className="text-green-800">✓ Anbaupausen eingehalten</div>
            ) : (
              preview.map((p) => (
                <div key={p} className="text-amber-800">
                  ⚠ {p}
                </div>
              ))
            )}
            {precrop.map((p) => (
              <div key={p.text} className="flex items-start gap-1.5 text-gray-700">
                <span
                  className="mt-0.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-gray-300"
                  style={{ backgroundColor: p.value ? PRECROP_INFO.get(p.value)?.color : 'transparent' }}
                  aria-hidden
                />
                <span>{p.text}</span>
              </div>
            ))}
          </div>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" disabled={busy || (!repeat && lockedChosen.length > 0)} className="min-h-11 rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white disabled:opacity-50">
            {busy ? 'Speichere…' : initial ? 'Speichern' : 'Planen'}
          </button>
          <button type="button" onClick={() => onClose(false)} className="min-h-11 px-3 text-sm text-gray-500">
            Abbrechen
          </button>
        </div>
      </form>
    </Modal>
  )
}

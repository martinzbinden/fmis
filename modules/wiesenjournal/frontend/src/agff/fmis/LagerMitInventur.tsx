// FMIS: Lager-Seite des AGFF-Journals (unverändert) mit dem Bestand ab Inventur darüber. Die Karten des Spiegels kennen die
// Inventur nicht; solange es dort keinen Erweiterungspunkt gibt, steht der massgebliche Bestand hier (docs/wiesenjournal-agff.md).
import { useState } from 'react'
import { useHasPermission } from '@fmis/core/AuthContext'
import { useQuery } from '../../hooks/useQuery'
import { useQuery as useStore } from '../hooks/useQuery'
import { fmtDate, fmtNum } from '../lib/format'
import LagerPage from '../pages/LagerPage'
import { bestandMitInventur, inventurVonDb, type BestandMitInventur, type Inventur } from './inventur'
import InventurDialog from './InventurDialog'

const dt = (kg: number) => fmtNum(kg / 100, 1)
const KEINE: Inventur[] = []

function Zeile({ b, onInventur }: { b: BestandMitInventur; onInventur: (() => void) | null }) {
  const { seither: s, inventur } = b
  const ein = s.eingelagert_kg_ts + s.umgelagert_ein_kg_ts
  const aus = s.entnommen_kg_ts + s.umgelagert_aus_kg_ts
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-inventur-ort={s.ort.name}>
      <span className="min-w-0 grow basis-full sm:basis-40">
        <span className="block break-words font-semibold text-gray-800">{s.ort.name}</span>
        <span className="block text-sm text-gray-700">
          {inventur ? `Inventur ${fmtDate(inventur.datum)}: ${dt(inventur.kg_ts)} dt${ein ? `, seither +${dt(ein)}` : ''}${aus ? `${ein ? '' : ', seither'} −${dt(aus)}` : ''}` : 'ohne Inventur'}
        </span>
      </span>
      <span className={`whitespace-nowrap text-lg font-semibold ${b.bestand_kg_ts < 0 ? 'text-red-800' : 'text-gray-900'}`} data-testid="inventur-bestand">
        {dt(b.bestand_kg_ts)} <span className="text-sm font-normal">dt TS</span>
      </span>
      {onInventur && (
        <button type="button" className="btn ml-auto min-h-12 px-4 text-base sm:min-h-11" onClick={onInventur} aria-label={`Inventur ${s.ort.name}`}>
          Inventur
        </button>
      )}
    </li>
  )
}

export default function LagerMitInventur() {
  const darf = useHasPermission('wiesenjournal:nutzung:write')
  const { data: inventuren } = useQuery(async (pg) => (await pg.query<Record<string, unknown>>('select * from lager_inventuren where deleted_at is null')).rows.map(inventurVonDb))
  const { data: bestand } = useStore((s) => bestandMitInventur(s, inventuren ?? KEINE), [inventuren])
  const [offen, setOffen] = useState<string | null>(null)
  const [meldung, setMeldung] = useState<string | null>(null)
  const ort = bestand.find((b) => b.seither.ort.id === offen)?.seither.ort ?? null
  const mitInventur = bestand.some((b) => b.inventur)

  return (
    <>
      {inventuren && bestand.length > 0 && (
        <section className="mx-auto max-w-5xl p-3 pb-0" aria-label="Bestand mit Inventur" data-testid="lager-inventur">
          <div className="card">
            <h2 className="px-3 pt-3 text-lg font-bold text-gray-800">Bestand mit Inventur</h2>
            {mitInventur && <p className="px-3 text-sm text-gray-700">Dieser Bestand gilt, auch für die Buchhaltung. Die Karten unten rechnen ohne Inventur.</p>}
            {meldung && (
              <p className="px-3 pt-1 text-sm font-medium text-green-800" role="status">
                {meldung}
              </p>
            )}
            <ul className="mt-1 divide-y">
              {bestand.map((b) => (
                <Zeile
                  key={b.seither.ort.id}
                  b={b}
                  onInventur={
                    darf
                      ? () => {
                          setMeldung(null)
                          setOffen(b.seither.ort.id)
                        }
                      : null
                  }
                />
              ))}
            </ul>
          </div>
        </section>
      )}
      <LagerPage />
      {ort && inventuren && (
        <InventurDialog
          ort={ort}
          inventuren={inventuren}
          onClose={() => setOffen(null)}
          onFertig={(text) => {
            setOffen(null)
            setMeldung(`${ort.name}: ${text}`)
          }}
        />
      )}
    </>
  )
}

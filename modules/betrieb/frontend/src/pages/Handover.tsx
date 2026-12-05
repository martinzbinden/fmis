import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import ShiftHandover from '../components/ShiftHandover'
import HandoverTargetSearch from '../components/HandoverTargetSearch'
import { shiftFromParams, shiftParams } from '../lib/shiftView'
import PageTitle from '@fmis/core/PageTitle'

/** Übergabe zwischen den Diensten, nach Schicht: /betrieb/uebergabe?standort=<id|ohne>&datum=YYYY-MM-DD&teil=morgen|abend */
export default function Handover() {
  const [params, setParams] = useSearchParams()
  const shift = useMemo(() => shiftFromParams(params), [params])
  return (
    <div className="mx-auto max-w-3xl space-y-3 p-4 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle icon="dienste">Übergabe</PageTitle>
        <Link to="/betrieb/dienste" className="inline-flex min-h-11 items-center rounded-lg border border-gray-300 bg-white px-3 text-sm">
          🗓️ Dienstplan
        </Link>
      </div>
      <ShiftHandover
        shift={shift}
        // Umschalten ersetzt den Eintrag im Verlauf des Browsers, «zurück» führt aus der Übergabe hinaus
        onShiftChange={(s) => setParams(shiftParams(s, params), { replace: true })}
        renderTargets={(targets, setTargets) => <HandoverTargetSearch targets={targets} onChange={setTargets} />}
        showHistory
      />
    </div>
  )
}

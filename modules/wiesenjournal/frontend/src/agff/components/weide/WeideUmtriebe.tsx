// Besatz- und Ruhedauer je Parzelle und Umtrieb (seit 0.41, wie Blatt «6_DURéE PATURE» im Excel von Grangeneuve):
// Tabelle, Vorgabe der längsten Besatzdauer, CSV; Umtriebe je Parzelle eintragen, wenn das Journal sie nicht kennt.
import { useState } from 'react'
import Modal from '../Modal'
import { db } from '../../db/db'
import { useQuery } from '../../hooks/useQuery'
import { fmtNum } from '../../lib/format'
import { besatzMaxLesen, besatzMaxSchreiben, umtriebeCsv, umtriebeJahr, umtriebeSpeichern, type UmtriebeParzelle } from '../../lib/weideUmtriebe'
import type { UmtriebEingetragen } from '../../types'

const kurz = (iso: string) => `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}.`

export default function WeideUmtriebe({ jahr }: { jahr: number }) {
  const { data } = useQuery((s) => ({ max: besatzMaxLesen(s), l: umtriebeJahr(s, jahr) }), [jahr])
  const [maske, setMaske] = useState<UmtriebeParzelle | null>(null)
  if (!data.l.length) return null
  const csv = () => {
    const blob = new Blob(['﻿' + umtriebeCsv(db(), jahr)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `weide-umtriebe-${jahr}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const alle = data.l.flatMap((p) => p.umtriebe)
  const ruhe = alle.filter((u) => u.ruhe != null)
  return (
    <section className="card overflow-x-auto p-3 text-sm" aria-label="Besatz- und Ruhedauer" data-testid="umtriebe" tabIndex={0}>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-gray-800">Besatz- und Ruhedauer {jahr}</h2>
        <label className="ml-auto flex items-center gap-1 text-xs text-gray-600 print:hidden">
          Hinweis ab mehr als
          <select className="inp" aria-label="längste Besatzdauer" value={data.max} onChange={(e) => besatzMaxSchreiben(db(), Number(e.target.value))}>
            {[1, 2, 3, 4, 5, 6, 7, 10, 14].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          Tagen
        </label>
        <button type="button" className="btn print:hidden" onClick={csv} data-testid="csv-umtriebe">
          CSV Umtriebe
        </button>
      </div>
      <p className="mb-2 text-xs text-gray-600" data-testid="umtriebe-saison">
        {alle.length} Umtriebe · Ø Besatzdauer {fmtNum(alle.reduce((a, u) => a + u.tage, 0) / alle.length)} Tage · Ø Ruhedauer{' '}
        {ruhe.length ? `${fmtNum(ruhe.reduce((a, u) => a + (u.ruhe ?? 0), 0) / ruhe.length, 0)} Tage` : '–'}. Weidetage am Stück auf einer Parzelle sind ein Umtrieb
        (alle Herden); ✎ = eingetragen.
      </p>
      <table className="w-full min-w-[40rem] text-xs">
        <thead>
          <tr className="border-b text-left text-gray-600">
            <th className="py-1 pr-2 font-medium">Parzelle</th>
            <th className="py-1 pr-2 text-right font-medium">Umtriebe</th>
            <th className="py-1 pr-2 text-right font-medium">Ø Besatz</th>
            <th className="py-1 pr-2 text-right font-medium">Ø Ruhe</th>
            <th className="py-1 pr-2 font-medium">Umtriebe (Besatzdauer · Ruhe davor)</th>
            <th className="py-1 print:hidden">
              <span className="sr-only">Aktion</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {data.l.map((p) => (
            <tr key={p.parcel_id} className="border-b align-top last:border-b-0" data-umtriebe={p.name}>
              <td className="py-1 pr-2 font-medium">
                {p.name}
                {p.quelle === 'eingetragen' && <span className="ml-0.5 text-brand-800" aria-label="eingetragen">✎</span>}
              </td>
              <td className="py-1 pr-2 text-right">{p.umtriebe.length}</td>
              <td className="py-1 pr-2 text-right">{fmtNum(p.besatz_mittel)} T.</td>
              <td className="py-1 pr-2 text-right">{p.ruhe_mittel != null ? `${fmtNum(p.ruhe_mittel, 0)} T.` : '–'}</td>
              <td className="py-1 pr-2">
                {p.umtriebe.map((u) => (
                  <span key={u.nr} className={`mr-2 inline-block ${u.zu_lang ? 'text-amber-900' : ''}`} data-umtrieb={u.nr}>
                    {kurz(u.von)}
                    {u.bis !== u.von && `–${kurz(u.bis)}`} ({u.tage} T.{u.zu_lang ? ' ⚠️' : ''})
                    {u.ruhe != null && <span className="text-gray-500"> · Ruhe {u.ruhe} T.{u.schnitte.length ? ', Schnitt' : ''}</span>}
                  </span>
                ))}
              </td>
              <td className="py-1 text-right print:hidden">
                <button type="button" className="inline-flex min-h-6 items-center text-brand-800 underline" onClick={() => setMaske(p)} aria-label={`Umtriebe ${p.name} eintragen`}>
                  eintragen
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {maske && <UmtriebeMaske jahr={jahr} p={maske} onClose={() => setMaske(null)} />}
    </section>
  )
}

function UmtriebeMaske({ jahr, p, onClose }: { jahr: number; p: UmtriebeParzelle; onClose: () => void }) {
  const [l, setL] = useState<UmtriebEingetragen[]>(p.umtriebe.map((u) => ({ von: u.von, bis: u.bis })))
  const ok = l.every((u) => u.von && u.bis && u.von <= u.bis)
  const speichern = () => {
    umtriebeSpeichern(db(), jahr, p.parcel_id, l)
    onClose()
  }
  return (
    <Modal title={`${p.name}: Umtriebe ${jahr}`} onClose={onClose} onSubmit={ok ? speichern : undefined}>
      <div className="space-y-2 text-sm" data-testid="umtriebe-maske">
        <p className="text-xs text-gray-600">
          Je Umtrieb erster und letzter Weidetag. Eingetragene Umtriebe gehen vor den Herden-Aufenthalten; «aus dem Journal» nimmt wieder diese.
        </p>
        {l.map((u, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <span className="w-6 text-right text-xs text-gray-500">{i + 1}.</span>
            <input type="date" className="inp" aria-label={`Umtrieb ${i + 1} von`} value={u.von} onChange={(e) => setL(l.map((x, j) => (j === i ? { ...x, von: e.target.value } : x)))} />
            –
            <input type="date" className="inp" aria-label={`Umtrieb ${i + 1} bis`} value={u.bis} onChange={(e) => setL(l.map((x, j) => (j === i ? { ...x, bis: e.target.value } : x)))} />
            <button type="button" className="inline-flex min-h-6 items-center text-xs text-gray-600 underline" onClick={() => setL(l.filter((_, j) => j !== i))}>
              entfernen
            </button>
          </div>
        ))}
        <button type="button" className="btn" onClick={() => setL([...l, { von: `${jahr}-05-01`, bis: `${jahr}-05-01` }])}>
          ＋ Umtrieb
        </button>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" disabled={!ok} onClick={speichern} data-testid="umtriebe-speichern">
            Speichern
          </button>
          {p.quelle === 'eingetragen' && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                umtriebeSpeichern(db(), jahr, p.parcel_id, null)
                onClose()
              }}
            >
              aus dem Journal
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </div>
    </Modal>
  )
}

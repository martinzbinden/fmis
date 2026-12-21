// Karte «Verkaufte Tiere» auf der Weideleistung (Tierarten ohne Milch): verkauftes Fleisch des Jahres je ha Futterfläche.
import { useState } from 'react'
import { Link } from '../../fmis/router'
import { VerkaufDialog } from '../Tierverkauf'
import { useQuery } from '../../hooks/useQuery'
import { fmtNum } from '../../lib/format'
import { saisonLesen } from '../../lib/weideleistung'
import { VERKAUF_LABEL_MEHRZAHL, verkaufKennzahlen } from '../../lib/tierverkauf'

export default function WeideVerkauf({ jahr }: { jahr: number }) {
  const { data } = useQuery(
    (s) => {
      const z = saisonLesen(s, jahr)
      const herden = s.rows('herden').filter((h) => h.aktiv && h.kategorie !== 'legehennen')
      // die Herden der Saison zuerst: der Verkauf gehört meist zu ihnen
      herden.sort((a, b) => Number(z.herden.includes(b.id)) - Number(z.herden.includes(a.id)))
      return { k: verkaufKennzahlen(s, jahr), herden }
    },
    [jahr],
  )
  const [offen, setOffen] = useState(false)
  const { k } = data
  return (
    <section className="card space-y-2 p-3 text-sm" aria-label={`Verkaufte Tiere ${jahr}`} data-testid="verkauf-karte">
      <h2 className="font-semibold text-gray-800">Verkaufte Tiere {jahr}</h2>
      {k.zeilen.length === 0 ? (
        <p className="text-gray-700">Noch kein Tierverkauf in {jahr} erfasst.</p>
      ) : (
        <>
          <ul className="divide-y text-gray-800" data-testid="verkauf-summen">
            {k.je_kategorie.map((x) => (
              <li key={x.kategorie} className="flex gap-2 py-1.5">
                <span>
                  {x.anzahl} {VERKAUF_LABEL_MEHRZAHL[x.kategorie]}
                </span>
                <span className="ml-auto font-medium">{fmtNum(x.kg_sg, 0)} kg SG</span>
              </li>
            ))}
            <li className="flex gap-2 py-1.5 font-semibold">
              <span>
                Zusammen, {k.tiere} {k.tiere === 1 ? 'Tier' : 'Tiere'}
              </span>
              <span className="ml-auto" data-testid="verkauf-total">
                {fmtNum(k.kg_sg, 0)} kg SG
              </span>
            </li>
          </ul>
          <div className="grid grid-cols-2 gap-2" data-testid="verkauf-kennzahlen">
            <div className="rounded-lg bg-gray-50 p-2">
              <div className="text-xs text-gray-600">kg SG je ha Futterfläche</div>
              <div className="text-lg font-semibold text-gray-900" data-testid="verkauf-je-ha">
                {k.kg_sg_ha != null ? fmtNum(k.kg_sg_ha, 0) : '–'}
                <span className="ml-1 text-xs font-normal text-gray-600">kg SG/ha</span>
              </div>
              <div className="text-xs text-gray-600">{k.flaeche_ha != null ? `${fmtNum(k.flaeche_ha, 1)} ha Futterfläche` : 'keine Futterfläche erfasst'}</div>
            </div>
            <div className="rounded-lg bg-gray-50 p-2">
              <div className="text-xs text-gray-600">kg SG je Muttertier</div>
              <div className="text-lg font-semibold text-gray-900" data-testid="verkauf-je-tier">
                {k.kg_sg_muttertier != null ? fmtNum(k.kg_sg_muttertier, 0) : '–'}
                <span className="ml-1 text-xs font-normal text-gray-600">kg SG</span>
              </div>
              <div className="text-xs text-gray-600">{k.muttertiere != null ? `${fmtNum(k.muttertiere, 0)} Tiere der Herde` : 'Anzahl der Herde fehlt'}</div>
            </div>
          </div>
        </>
      )}
      <p className="text-xs text-gray-600">
        Das ist das verkaufte Fleisch des ganzen Jahres (Schlachtgewicht, SG) je ha Futterfläche des Betriebs, nicht der Zuwachs auf der Weide. Die Energie aus der Weide steht
        bei den Kennzahlen der Saison.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary" onClick={() => setOffen(true)}>
          Tierverkauf erfassen
        </button>
        {k.zeilen.length > 0 && (
          <Link to="/herden" className="inline-flex min-h-11 items-center text-brand-800 underline">
            Verkäufe ändern: Herden
          </Link>
        )}
      </div>
      {offen && <VerkaufDialog herden={data.herden} jahr={jahr} onClose={() => setOffen(false)} />}
    </section>
  )
}

// Welche Parzelle liegt am Standort? Reine Entscheidung für den GPS-Knopf (Kopf, Masken, Karte); der Standort wird hier nur
// gerechnet, nie gespeichert oder gesendet.
import { toLv } from './geo'
import { inDerNaehe } from './tageskarte'
import type { Parcel } from '../types'

export const UMKREIS_M = 300

export type Treffer = { parcel: Parcel; m: number }
export type StandortErgebnis =
  /** der Standort liegt in genau dieser Parzelle */
  | { art: 'drin'; parcel: Parcel }
  /** nicht (eindeutig) drin, aber Parzellen im Umkreis: die nächste zuerst (auch bei überlappenden Parzellen) */
  | { art: 'naehe'; liste: Treffer[] }
  /** nichts im Umkreis; die nächste Parzelle (Name, Abstand) wenn eine bekannt ist */
  | { art: 'keine'; naechste: Treffer | null }
  /** keine der Parzellen hat einen Umriss */
  | { art: 'ohneUmriss' }

const hatUmriss = (p: Parcel) => {
  const g = toLv(p.base_geometry)
  return !!g && g.length > 0
}

export function parzelleAmStandort(parcels: Parcel[], lat: number, lng: number, umkreis = UMKREIS_M, max = 6): StandortErgebnis {
  if (!parcels.some(hatUmriss)) return { art: 'ohneUmriss' }
  const nah = inDerNaehe(parcels, lat, lng, umkreis, max)
  const drin = nah.filter((x) => x.m === 0)
  if (drin.length === 1) return { art: 'drin', parcel: drin[0].parcel }
  if (nah.length > 0) return { art: 'naehe', liste: nah }
  return { art: 'keine', naechste: inDerNaehe(parcels, lat, lng, Infinity, 1)[0] ?? null }
}

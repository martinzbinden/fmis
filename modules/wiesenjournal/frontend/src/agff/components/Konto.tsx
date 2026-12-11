// FMIS-Fassung (HERKUNFT.json «lokal»): Im FMIS gibt es kein AGFF-Konto (Anmeldung, Sperre und Cloud macht das FMIS
// selbst). Gespiegelte Seiten fragen nur `useKonto()` ab (components/Ansicht.tsx: Login-Angebot); hier immer «ohne Tor»,
// also nie Login-Angebot und nie Cloud.

export type KontoStatus = { art: 'pruefen' } | { art: 'gast' } | { art: 'ohne-tor' }

const OHNE_TOR: KontoStatus = { art: 'ohne-tor' }

export function useKonto(): KontoStatus {
  return OHNE_TOR
}

// FMIS-Fassung (HERKUNFT.json «lokal»): kein AGFF-Login im FMIS. components/Ansicht.tsx zeigt das Angebot nur für Gäste;
// components/Konto.tsx (FMIS) meldet nie einen Gast. Diese Fassung zeigt darum nichts und zieht lib/konto.ts nicht mit.
export default function LoginAngebot() {
  return null
}

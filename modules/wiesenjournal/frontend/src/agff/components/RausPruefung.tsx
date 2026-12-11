// FMIS-Fassung (HERKUNFT.json «lokal»): Die RAUS-Monatsprüfung der AGFF-App (seit 0.64) rechnet mit dem Laufhof-Schema der
// AGFF-Herden und trägt fehlende Tage als «L» in die Tagesmeldung ein. Im FMIS kommt der Auslauf ab dem Stichtag aus den
// Tiergruppen (Store.auslaufVonAussen, agff/fmis/auslaufAussen.ts), das Laufhof-Schema steht an der Tiergruppe
// (tiere.herd_groups.laufhof_days) und die RAUS-Prüfung mit «Ergänzen» im Auslaufjournal (Tiere → Auslauf). Eine zweite
// Prüfung hier würde an anderer Stelle schreiben; darum zeigt diese Fassung nichts.

export default function RausPruefung(_: { monat: string; onErfasst: (text: string, rueck: () => void) => void }) {
  return null
}

// FMIS-Fassung (HERKUNFT.json «lokal»): Die AGFF-Erinnerung «Laufhof nachtragen» (seit 0.64) rechnet mit dem Laufhof-Schema
// der AGFF-Herden und schreibt «L» in die Tagesmeldung. Im FMIS steht das Schema an der Tiergruppe
// (tiere.herd_groups.laufhof_days/extra_days/checked_until) und die Gänge im Auslaufjournal. Darum zeigt «Heute» hier die
// Erinnerung des Moduls Tiere (dieselbe Karte wie auf der Startseite): eine Wahrheit, ein Schreibweg.
import LaufhofReminder from '@fmis/tiere/components/LaufhofReminder'

export default function LaufhofErinnerung(_: { onToast: (text: string, rueck: () => void) => void }) {
  return <LaufhofReminder />
}

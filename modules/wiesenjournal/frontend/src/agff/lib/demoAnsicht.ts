// FMIS-Fassung (HERKUNFT.json «lokal»): Die Demo-Ansicht der AGFF-App (Demo-Betrieb in einem eigenen Tab, `?demoansicht=…`)
// gibt es im FMIS nicht. Gespiegelte Dateien fragen nur ab, ob sie läuft (lib/speicher.ts, components/Ansicht.tsx): nie.
// So kommen auch die Demo-Betriebe (lib/demos.ts) nicht mit.

export const istDemoAnsicht = (): boolean => false
export const demoAnsichtBetrieb = (): { jahr?: number } | null => null

// FMIS: Bau-Konstante, die gespiegelte AGFF-Dateien lesen (in der AGFF-App src/vite-env.d.ts). Gesetzt in
// frontend/vite.config.ts und frontend/vitest.config.ts auf true: Die AGFF-Seiten zeigen dann wie im Offline-Paket keine
// Knöpfe zu den Nachbar-Apps (Qualität schätzen mit Pratum/Futterwert, DryWatch), denn diese liegen nicht unter der
// Adresse des FMIS (lib/qualitaet.ts rechnet mit <origin>/pratum/ und <origin>/futter/).
declare const __OFFLINE__: boolean

import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Bauzeit für die Status-Anzeige (core/frontend/src/SyncStatusPanel.tsx); Commit kommt vom Deploy
process.env.VITE_BUILD_TIME ??= new Date().toISOString()
const VERSION = {
  commit: process.env.VITE_FMIS_COMMIT || null,
  commit_date: process.env.VITE_FMIS_COMMIT_DATE || null,
  build_time: process.env.VITE_BUILD_TIME,
}

// https://vite.dev/config/
export default defineConfig({
  resolve: {
    alias: {
      // Gemeinsame Shell (Login/Auth/Layout/Sync-Client/...), siehe core/frontend/src.
      '@fmis/core': fileURLToPath(new URL('../core/frontend/src', import.meta.url)),
      // Je Modul dessen eigenes, unverändertes frontend/src (Seiten, Komponenten,
      // pglite/Sync-Anbindung) — module.tsx dort baut daraus den ModuleDescriptor.
      '@fmis/livestock': fileURLToPath(new URL('../modules/livestock/frontend/src', import.meta.url)),
      '@fmis/dairy': fileURLToPath(new URL('../modules/dairy/frontend/src', import.meta.url)),
      '@fmis/fields': fileURLToPath(new URL('../modules/fields/frontend/src', import.meta.url)),
      '@fmis/wiesenjournal': fileURLToPath(new URL('../modules/wiesenjournal/frontend/src', import.meta.url)),
      '@fmis/betrieb': fileURLToPath(new URL('../modules/betrieb/frontend/src', import.meta.url)),
      '@fmis/tiere': fileURLToPath(new URL('../modules/tiere/frontend/src', import.meta.url)),
      '@fmis/bau': fileURLToPath(new URL('../modules/bau/frontend/src', import.meta.url)),
    },
  },
  // AGFF-Spiegel (modules/wiesenjournal/frontend/src/agff/): wie im Offline-Paket der AGFF-App keine Knöpfe zu den
  // Nachbar-Apps (Pratum, Futterwert, DryWatch); die liegen nicht unter der Adresse des FMIS (agff/fmis/globals.d.ts)
  define: { __OFFLINE__: 'true' },
  plugins: [
    react(),
    // version.json neben der App: die Status-Anzeige vergleicht damit, ob auf dem Server schon eine neuere
    // Fassung liegt als die, die im Browser läuft (nicht im Service-Worker-Cache, siehe globPatterns)
    {
      name: 'fmis-version',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(VERSION) })
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      // Eigene Registrierung (src/UpdatePrompt.tsx) statt des injizierten
      // Minimal-Skripts: das würde nur bei einem vollen Seiten-Neuladen neu
      // nach einer Version suchen — eine als Homescreen-App weiterlaufende
      // PWA wird aber oft nie neu geladen, nur in den Vordergrund geholt.
      injectRegister: null,
      // Only precache the app shell (JS/CSS/HTML/icons). Data lives in
      // pglite/IndexedDB and must never be handled by the service worker.
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'FMIS',
        short_name: 'FMIS',
        description: 'Farm-Management-Informationssystem',
        theme_color: '#334155',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
      workbox: {
        // App shell only — never cache API/sync calls. Modul-Key-Pattern statt
        // fester Liste, damit weitere Modul-INSTANZEN (z.B. "dairy_schafe",
        // siehe module_registry.py ModuleSpec.source) automatisch mit-denylistet
        // werden, ohne diese Datei anfassen zu müssen.
        navigateFallbackDenylist: [/^\/auth\//, /^\/[a-z_]+\/sync\//, /^\/core\//, /^\/admin\//],
        // pglite's wasm/data assets are large (~10MB) but are part of the
        // app shell (not user data) and must be cached for offline use.
        // Der Standard ('**/*.{js,wasm,css,html}') erfasst pglite-*.data NICHT —
        // ohne den Eintrag 'data' holte die App die Datei bei jedem Start aus
        // dem Netz und scheiterte offline bzw. ohne Portal-Sitzung mit
        // "Datenbank-Fehler: Failed to fetch".
        globPatterns: ['**/*.{js,wasm,data,css,html,svg,png,ico}'],
        maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
      },
    }),
  ],
  server: {
    fs: {
      // core/frontend, modules/*/frontend/src und modules/*/schema liegen
      // zwei Ebenen über frontend/ (Repo-Root), nicht nur eine.
      allow: ['../..'],
    },
    // Erlaubt den Zugriff über eine `*.localhost`-Subdomain (z.B.
    // fmis.localhost:5173) statt nur "localhost" — Browser lösen JEDE
    // *.localhost-Subdomain automatisch auf 127.0.0.1 auf (kein
    // /etc/hosts-Eintrag nötig), aber als EIGENE Origin: eigener
    // Service-Worker-/Cache-/LocalStorage-Namensraum, der nicht mit
    // anderen, unabhängigen Projekten kollidiert, die zufällig denselben
    // Port unter dem blossen "localhost" benutzt haben. Vites
    // DNS-Rebinding-Schutz (server.allowedHosts) würde einen Request mit
    // Host-Header "fmis.localhost" sonst ablehnen.
    allowedHosts: ['.localhost'],
  },
  optimizeDeps: {
    exclude: ['@electric-sql/pglite'],
  },
})

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.tsx'
import UpdatePrompt from './UpdatePrompt.tsx'
import './index.css'
import { requestPersistentStorage } from '@fmis/core/storagePersist'
import { checkInstance, datenstandText } from '@fmis/core/instance'
import { initStallMode } from '@fmis/core/stallMode'
import { dbLock } from '@fmis/core/dbLock'
import DbHandoffOverlay from '@fmis/core/DbHandoffOverlay'
import { parseReportPath } from '@fmis/dairy/lib/milkReport'

// Milchmeldung ohne Anmeldung (App.tsx): braucht keine lokale Datenbank und soll einem offenen fmis-Tab nichts wegnehmen
const publicPage = parseReportPath(window.location.pathname) != null

if (!publicPage) void requestPersistentStorage()
initStallMode()

// Testumgebung: vor dem Öffnen der lokalen Datenbank den Datenstand prüfen (core/instance.ts)
void checkInstance().then((info) => {
  // Lokale Datenbank für diesen Tab beanspruchen: ältere fmis-Tabs halten sofort an (core/dbLock.ts)
  if (!publicPage) void dbLock().acquire().catch((err) => console.error('Sperre der lokalen Datenbank', err))
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <DbHandoffOverlay />
      {info.instanz && (
        <div className="bg-amber-300 px-3 py-1 text-center text-xs font-semibold text-amber-950">
          🧪 Testumgebung — Daten von Prod{datenstandText(info.datenstand) ? ` (Stand ${datenstandText(info.datenstand)})` : ''}. Änderungen hier gehen beim
          nächsten Update verloren.
        </div>
      )}
      <BrowserRouter>
        <App />
      </BrowserRouter>
      {/* öffentliche Seite: keine Offline-App (mehrere MB) auf fremde Handys laden */}
      {!publicPage && <UpdatePrompt />}
    </StrictMode>,
  )
})

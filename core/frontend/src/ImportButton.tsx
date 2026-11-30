import { closeImport, openImport, useImportModal } from './importModal'
import AppIcon from './AppIcon'
import { DraftDot, panelDomId } from './SidePanel'

/** 📥: klappt den Datenimport als Seitenfenster auf und zu. Läuft im Hintergrund ein Import, pulsiert ein Punkt;
 * liegt im geschlossenen Fenster Angefangenes (eingefügte Daten, erkannte Dateien), steht ein ruhiger Punkt. */
export default function ImportButton({ className = '', children }: { className?: string; children?: React.ReactNode }) {
  const { busy, open, draft } = useImportModal()
  const label = busy ? 'Daten importieren – Import läuft im Hintergrund' : draft && !open ? 'Daten importieren – angefangener Import' : 'Daten importieren'
  return (
    <button
      type="button"
      onClick={() => (open ? closeImport() : openImport())}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? panelDomId('import') : undefined}
      data-panel-button="import"
      className={`relative ${open ? 'bg-gray-200' : ''} ${className}`}
      title={label}
      aria-label={label}
    >
      {children ?? <AppIcon icon="import" size={30} />}
      {busy && <span aria-hidden className="absolute right-1.5 top-1.5 h-2.5 w-2.5 animate-pulse rounded-full bg-amber-500 ring-2 ring-white" />}
      {!busy && draft && !open && <DraftDot />}
    </button>
  )
}

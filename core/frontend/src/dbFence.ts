import type { IdbFs } from '@electric-sql/pglite'

/**
 * Letzte Schranke in der IndexedDB selbst: Schreiben darf nur der Tab, dessen Kennung dort steht.
 *
 * Warum: Android friert Hintergrund-Tabs jederzeit ein, auch mitten im Wegschreiben. Der übernehmende Tab
 * kann darauf nicht ewig warten und entzieht nach einer Frist auch die Sperre zum Wegschreiben (dbLock.ts).
 * Taut der alte Tab danach auf, liefe sein angefangenes Wegschreiben einfach weiter und überschriebe die
 * Daten des neuen. Darum trägt jeder Tab vor dem Laden seine Kennung ein, und jede schreibende Transaktion
 * liest sie als Erstes: Steht eine andere drin, bricht die ganze Transaktion ab. IndexedDB führt schreibende
 * Transaktionen nacheinander aus, dazwischen gibt es keine Lücke. Hatte der alte Tab seine Transaktion schon
 * begonnen, wartet der Eintrag hier, bis sie fertig ist, und geladen wird erst danach.
 *
 * Der Eintrag hat kein Feld `timestamp`: Emscriptens IDBFS findet Dateien nur über den Index darauf und
 * sieht ihn darum nie (weder als Datei noch zum Löschen).
 */
export const FENCE_KEY = 'fmis:halter'
const STORE = 'FILE_DATA' // IDBFS.DB_STORE_NAME

interface IdbfsLike {
  getDB(name: string, callback: (err: unknown, db: IDBDatabase | null) => void): void
}

/** Kennung eintragen und ab dann jede schreibende Transaktion dieser Verbindung prüfen. */
export async function fenceDatabase(db: IDBDatabase, owner: string, onLost: () => void): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE], 'readwrite')
    tx.objectStore(STORE).put({ owner }, FENCE_KEY)
    tx.oncomplete = () => resolve()
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Lokale Datenbank: Kennung nicht gespeichert'))
  })
  const open = db.transaction.bind(db)
  db.transaction = (stores, mode, options) => {
    const tx = open(stores, mode, options)
    if (mode === 'readwrite') {
      const check = tx.objectStore(STORE).get(FENCE_KEY) as IDBRequest<{ owner?: string } | undefined>
      check.onsuccess = () => {
        if (check.result?.owner === owner) return
        onLost()
        tx.abort()
      }
    }
    return tx
  }
}

/** Vor dem ersten Laden von pglite: dieselbe Verbindung, die IDBFS danach selbst benutzt. */
export async function installFence(fs: IdbFs, name: string, owner: string, onLost: () => void): Promise<void> {
  const { pg } = fs as unknown as { pg: { Module: { FS: { filesystems: { IDBFS: IdbfsLike } } } } }
  const db = await new Promise<IDBDatabase>((resolve, reject) =>
    pg.Module.FS.filesystems.IDBFS.getDB(`/pglite/${name}`, (err, handle) => (handle ? resolve(handle) : reject(err))),
  )
  await fenceDatabase(db, owner, onLost)
}

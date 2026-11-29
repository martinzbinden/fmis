// Node 18 (lokale Entwicklung) kennt crypto und File noch nicht als Globale —
// im Browser und ab Node 20 gibt es sie. navigator gibt es erst ab Node 21; der
// Abgleich (core sync.ts) liest beim Laden navigator.onLine, ohne ihn scheitern
// alle Tests, die ihn mittelbar einbinden. Nur ergänzen, wenn sie fehlen.
import { File } from 'node:buffer'
import { webcrypto } from 'node:crypto'

const g = globalThis as Record<string, unknown>
g.crypto ??= webcrypto
g.File ??= File
g.navigator ??= { onLine: true }

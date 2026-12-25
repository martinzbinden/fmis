// Bytewege vom Browser zum Lesegerät: Bluetooth SPP über Web Serial und das Hilfsprogramm auf demselben Gerät über
// WebSocket (tools/apr600_bruecke.py; ein Browser kann kein TCP). Beide liefern einen reinen Bytestrom.
//
// Web Serial auf Android (Bluetooth SPP) meldet connect/disconnect und SerialPort.connected nicht verlässlich. Darum
// zählt hier nur, ob Lesen und Schreiben gelingt; tote Verbindungen findet connection.ts mit seinen Anfragen.

import { bluetoothSupported, type DirectWay } from './choice'

/** Fehler, bei dem ein weiterer Versuch von selbst nichts bringt (nichts gewählt, Browser kann es nicht, belegt). */
export class NeedsPersonError extends Error {}

export interface TransportHandlers {
  onBytes: (bytes: Uint8Array) => void
  /** Verbindung ist von selbst zu Ende (nicht nach `close`), höchstens einmal */
  onClose: (reason: Error) => void
}

export interface Transport {
  send(bytes: Uint8Array): Promise<void>
  /** sauber trennen; wirft nie und wartet höchstens CLOSE_WAIT_MS */
  close(): Promise<void>
}

/** Öffnet die Verbindung. Bricht `signal` ab, wird sie auch dann wieder geschlossen, wenn sie erst später aufgeht. */
export type OpenTransport = (handlers: TransportHandlers, signal: AbortSignal) => Promise<Transport>

export interface PickOptions {
  /** aus einem Antippen heraus: nur dann darf der Browser die Geräteauswahl zeigen */
  gesture: boolean
  /** Geräteauswahl auch dann zeigen, wenn schon ein Gerät bekannt ist */
  choose?: boolean
}

export interface TransportSource {
  /** so lange darf das Öffnen dauern (ohne Geräteauswahl) */
  openTimeoutMs: number
  /** vorab nachsehen, was der Browser schon kennt (damit `pick` im Antippen nicht warten muss) */
  prepare(): void
  /** Gerät bestimmen; muss im Antippen ohne vorheriges `await` aufgerufen werden */
  pick(opts: PickOptions): Promise<OpenTransport>
}

const CLOSE_WAIT_MS = 3_000

const quiet = async (job: () => unknown): Promise<void> => {
  try {
    await job()
  } catch {
    // beim Trennen ist jeder Fehler gleichgültig
  }
}

const atMost = (ms: number, job: Promise<unknown>): Promise<void> => {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([job.then(() => undefined), new Promise<void>((r) => (timer = setTimeout(r, ms)))]).finally(() => clearTimeout(timer))
}

const errorName = (e: unknown) => (e as { name?: string } | null)?.name ?? ''
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

// ---- Bluetooth (Web Serial) ----

// TypeScript bringt für Web Serial keine Typen mit: nur was hier gebraucht wird
export interface SerialPortLike {
  readonly readable: ReadableStream<Uint8Array> | null
  readonly writable: WritableStream<Uint8Array> | null
  open(options: { baudRate: number; bufferSize?: number }): Promise<void>
  close(): Promise<void>
  forget?(): Promise<void>
  getInfo(): { bluetoothServiceClassId?: string | number }
}
export interface SerialLike {
  getPorts(): Promise<SerialPortLike[]>
  requestPort(options?: { filters?: { bluetoothServiceClassId: string | number }[] }): Promise<SerialPortLike>
}

/** Bluetooth-Dienst «Serial Port Profile» (SPP) */
export const SPP_UUID = '00001101-0000-1000-8000-00805f9b34fb'

export function isSppPort(port: Pick<SerialPortLike, 'getInfo'>): boolean {
  const id = port.getInfo().bluetoothServiceClassId
  return typeof id === 'number' ? id === 0x1101 : id?.toLowerCase() === SPP_UUID
}

function openError(e: unknown): Error {
  // Chrome nennt den Grund nicht («Failed to open serial port»)
  if (errorName(e) === 'NetworkError') return new Error('Lesegerät über Bluetooth nicht erreichbar (eingeschaltet, in der Nähe, Modus «Slave», sonst nirgends verbunden?)')
  return new Error(`Bluetooth-Verbindung nicht möglich (${errorMessage(e)})`)
}

const BT_LOST = 'Bluetooth-Verbindung zum Lesegerät unterbrochen'

export function openSerialPort(port: SerialPortLike): OpenTransport {
  return async (handlers, signal) => {
    // Die Geschwindigkeit ist Pflicht, bei Bluetooth aber ohne Bedeutung
    const options = { baudRate: 115_200, bufferSize: 16_384 }
    const opening = port.open(options).catch(async (e: unknown) => {
      if (errorName(e) !== 'InvalidStateError') throw e
      // noch von einem früheren Versuch offen
      await quiet(() => port.close())
      await port.open(options)
    })
    await new Promise<void>((resolve, reject) => {
      const aborted = () => {
        reject(new Error('Abgebrochen'))
        // geht der Anschluss doch noch auf, gleich wieder freigeben: das Gerät lässt nur eine Verbindung zu
        opening.then(
          () => quiet(() => port.close()),
          () => undefined,
        )
      }
      if (signal.aborted) return aborted()
      signal.addEventListener('abort', aborted, { once: true })
      const settle = () => signal.removeEventListener('abort', aborted)
      opening.then(
        () => (settle(), resolve()),
        (e: unknown) => (settle(), reject(openError(e))),
      )
    })
    if (!port.readable || !port.writable) {
      await quiet(() => port.close())
      throw new Error('Bluetooth-Verbindung nicht möglich (kein Datenweg)')
    }

    const reader = port.readable.getReader()
    const writer = port.writable.getWriter()
    void writer.closed.catch(() => undefined) // sonst «unhandled rejection» beim Freigeben
    let closing: Promise<void> | null = null

    const loop = (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          if (value?.length && !closing) handlers.onBytes(value)
        }
      } catch {
        // Auch bei einem Lesefehler, nach dem man weiterlesen könnte, sind Bytes verloren: neu verbinden statt eine
        // lückenhafte Gruppe übernehmen
      } finally {
        reader.releaseLock()
      }
    })()

    const close = () =>
      (closing ??= atMost(
        CLOSE_WAIT_MS,
        (async () => {
          await quiet(() => reader.cancel())
          await loop
          await quiet(() => writer.releaseLock())
          await quiet(() => port.close())
        })(),
      ))

    const lost = () => {
      if (closing) return
      void close()
      handlers.onClose(new Error(BT_LOST))
    }
    void loop.then(lost)

    return {
      async send(bytes) {
        if (closing) throw new Error('Bluetooth-Verbindung ist getrennt')
        try {
          await writer.write(bytes)
        } catch {
          lost()
          throw new Error(BT_LOST)
        }
      },
      close,
    }
  }
}

const browserSerial = () => (bluetoothSupported() ? (navigator as unknown as { serial: SerialLike }).serial : undefined)

/** Bluetooth über Web Serial. `getSerial` für Tests. */
export function bluetoothSource(getSerial: () => SerialLike | undefined = browserSerial): TransportSource {
  /** zuletzt gewählter Anschluss, sonst ein passender, den der Browser noch kennt */
  let known: SerialPortLike | null = null
  let looking: Promise<void> | null = null

  const look = (): Promise<void> => {
    const serial = getSerial()
    if (known || !serial) return Promise.resolve()
    return (looking ??= serial
      .getPorts()
      .then((ports) => {
        known ??= ports.find(isSppPort) ?? null
      })
      .catch(() => undefined)
      .finally(() => (looking = null)))
  }

  async function request(serial: SerialLike): Promise<OpenTransport> {
    let port: SerialPortLike
    try {
      port = await serial.requestPort({ filters: [{ bluetoothServiceClassId: SPP_UUID }] })
    } catch (e) {
      if (errorName(e) === 'NotFoundError') throw new NeedsPersonError('Kein Lesegerät gewählt')
      if (errorName(e) === 'SecurityError') throw new NeedsPersonError('Der Browser hat die Geräteauswahl nicht gezeigt: nochmals antippen')
      throw new NeedsPersonError(`Geräteauswahl nicht möglich (${errorMessage(e)})`)
    }
    known = port
    // Früher gewählte Geräte vergessen, sonst wäre nach dem Neuladen unklar, welches gemeint ist
    void serial
      .getPorts()
      .then((ports) => Promise.all(ports.filter((p) => p !== port && isSppPort(p)).map((p) => p.forget?.())))
      .catch(() => undefined)
    return openSerialPort(port)
  }

  return {
    openTimeoutMs: 20_000,
    prepare: () => void look(),
    async pick({ gesture, choose }) {
      const serial = getSerial()
      if (!serial) throw new NeedsPersonError('Dieser Browser kann kein Bluetooth')
      if (choose && gesture) return request(serial)
      // Mit prepare() ist die Antwort schon da. Sonst nur kurz warten: das Antippen gilt dem Browser nicht lange.
      if (!known) await atMost(gesture ? 500 : 5_000, look())
      if (known) return openSerialPort(known)
      if (!gesture) throw new NeedsPersonError('Das Lesegerät muss neu gewählt werden: nochmals «Leser» oder «Verbinden» antippen')
      return request(serial)
    },
  }
}

// ---- Hilfsprogramm (WebSocket) ----

export const HELPER_URL = 'ws://127.0.0.1:2011/'

/** Schliesscodes des Hilfsprogramms. 4001 und 4003 kommen unmittelbar NACH dem Öffnen: «verbunden» gilt darum erst nach
 * der ersten Antwort des Geräts (connection.ts). */
function helperClosed(code: number): Error {
  if (code === 4001) return new Error('Das Hilfsprogramm erreicht das Lesegerät nicht (eingeschaltet, im gleichen WLAN, sonst nirgends verbunden?)')
  if (code === 4002) return new Error('Verbindung zum Lesegerät verloren')
  if (code === 4003) return new NeedsPersonError('Das Hilfsprogramm hat schon eine andere Verbindung offen: zuerst dort trennen (anderes Fenster?)')
  if (code === 1001) return new Error('Das Hilfsprogramm wurde beendet')
  return new Error('Verbindung zum Hilfsprogramm unterbrochen')
}

export function openHelper(url = HELPER_URL): OpenTransport {
  return (handlers, signal) =>
    new Promise((resolve, reject) => {
      let ws: WebSocket
      try {
        ws = new WebSocket(url)
      } catch {
        return reject(new NeedsPersonError('Dieser Browser lässt die Verbindung zum Hilfsprogramm nicht zu'))
      }
      ws.binaryType = 'arraybuffer'
      let opened = false
      let closing: Promise<void> | null = null
      let gone: () => void = () => undefined
      const closed = new Promise<void>((r) => (gone = r))

      const close = () => {
        if (!closing) {
          closing = atMost(CLOSE_WAIT_MS, closed)
          void quiet(() => ws.close())
        }
        return closing
      }
      const aborted = () => {
        reject(new Error('Abgebrochen'))
        void close()
      }
      if (signal.aborted) return aborted()
      signal.addEventListener('abort', aborted, { once: true })

      ws.onmessage = (e: MessageEvent) => {
        if (!closing && e.data instanceof ArrayBuffer) handlers.onBytes(new Uint8Array(e.data))
      }
      ws.onclose = (e: CloseEvent) => {
        gone()
        signal.removeEventListener('abort', aborted)
        if (closing) return
        closing = Promise.resolve()
        if (opened) handlers.onClose(helperClosed(e.code))
        // nicht gestartet oder Adresse nicht erlaubt: der Browser unterscheidet das nicht (beides 1006)
        else reject(new Error('Hilfsprogramm nicht erreichbar: läuft es auf diesem Gerät, und ist diese Adresse dort erlaubt?'))
      }
      ws.onopen = () => {
        signal.removeEventListener('abort', aborted)
        if (closing) return
        opened = true
        resolve({
          async send(bytes) {
            if (closing || ws.readyState !== 1) throw new Error('Verbindung zum Hilfsprogramm ist getrennt')
            ws.send(bytes as Uint8Array<ArrayBuffer>)
          },
          close,
        })
      }
    })
}

export const helperSource = (url = HELPER_URL): TransportSource => ({
  // das Hilfsprogramm versucht es seinerseits bis 8 s beim Lesegerät, bevor es den WebSocket öffnet
  openTimeoutMs: 10_000,
  prepare: () => undefined,
  pick: async () => openHelper(url),
})

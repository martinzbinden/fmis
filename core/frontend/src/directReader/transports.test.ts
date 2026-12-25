import { afterEach, describe, expect, it, vi } from 'vitest'
import { bluetoothSource, isSppPort, NeedsPersonError, openHelper, openSerialPort, SPP_UUID, type SerialLike, type SerialPortLike } from './transports'

const named = (name: string) => Object.assign(new Error(name), { name })
const never = new AbortController().signal

/** Anschluss mit echten Streams (Node), verhält sich bei close() mit Sperren wie Chrome */
class FakePort implements SerialPortLike {
  readable: ReadableStream<Uint8Array> | null = null
  writable: WritableStream<Uint8Array> | null = null
  written: string[] = []
  log: string[] = []
  source!: ReadableStreamDefaultController<Uint8Array>
  openGate: Promise<void> = Promise.resolve()
  openError: Error | null = null
  constructor(private id: string | number | undefined = SPP_UUID) {}
  getInfo = () => ({ bluetoothServiceClassId: this.id })
  forget = async () => void this.log.push('forget')
  async open() {
    this.log.push('open')
    if (this.readable) throw named('InvalidStateError')
    await this.openGate
    if (this.openError) throw this.openError
    this.readable = new ReadableStream({ start: (c) => void (this.source = c) })
    this.writable = new WritableStream({ write: (b) => void this.written.push(String.fromCharCode(...b)) })
  }
  async close() {
    if (!this.readable) throw named('InvalidStateError')
    if (this.readable.locked || this.writable!.locked) throw new TypeError('locked')
    this.readable = this.writable = null
    this.log.push('close')
  }
}
const handlers = () => ({ onBytes: vi.fn(), onClose: vi.fn() })
const serial = (ports: SerialPortLike[], chosen?: SerialPortLike | Error) => {
  const s = {
    getPorts: vi.fn(async () => ports),
    requestPort: vi.fn(async () => {
      if (!chosen || chosen instanceof Error) throw chosen ?? named('NotFoundError')
      return chosen
    }),
  }
  return s satisfies SerialLike
}

describe('Bluetooth: Gerät bestimmen', () => {
  it('erkennt SPP als Text und als Zahl', () => {
    expect(isSppPort(new FakePort(SPP_UUID.toUpperCase()))).toBe(true)
    expect(isSppPort(new FakePort(0x1101))).toBe(true)
    expect(isSppPort(new FakePort(0x1102))).toBe(false)
    const usb = new FakePort()
    usb.getInfo = () => ({ bluetoothServiceClassId: undefined })
    expect(isSppPort(usb)).toBe(false)
  })
  it('bekanntes Gerät ohne Auswahl, auch ohne Antippen', async () => {
    const s = serial([new FakePort(0x1102), new FakePort()])
    const src = bluetoothSource(() => s)
    src.prepare()
    await src.pick({ gesture: false })
    await src.pick({ gesture: true })
    expect(s.requestPort).not.toHaveBeenCalled()
    expect(s.getPorts).toHaveBeenCalledTimes(1)
  })
  it('unbekannt: Auswahl mit Filter auf SPP, ohne Antippen nie', async () => {
    const port = new FakePort()
    const s = serial([], port)
    const src = bluetoothSource(() => s)
    await expect(src.pick({ gesture: false })).rejects.toBeInstanceOf(NeedsPersonError)
    expect(s.requestPort).not.toHaveBeenCalled()
    await src.pick({ gesture: true })
    expect(s.requestPort).toHaveBeenCalledWith({ filters: [{ bluetoothServiceClassId: SPP_UUID }] })
    await src.pick({ gesture: false }) // jetzt bekannt
    expect(s.requestPort).toHaveBeenCalledTimes(1)
  })
  it('anderes Gerät: Auswahl noch im Antippen (synchron), das frühere wird vergessen', async () => {
    const [old, next] = [new FakePort(), new FakePort()]
    const s = serial([old, next], next)
    const picked = bluetoothSource(() => s).pick({ gesture: true, choose: true })
    expect(s.requestPort).toHaveBeenCalledTimes(1)
    await picked
    await vi.waitFor(() => expect(old.log).toEqual(['forget']))
    expect(next.log).toEqual([])
  })
  it('Auswahl abgebrochen oder Browser ohne Bluetooth', async () => {
    await expect(bluetoothSource(() => serial([])).pick({ gesture: true })).rejects.toThrow('Kein Lesegerät gewählt')
    await expect(bluetoothSource(() => undefined).pick({ gesture: true })).rejects.toThrow('kein Bluetooth')
  })
})

describe('Bluetooth: Verbindung', () => {
  it('Bytes in beide Richtungen, sauber getrennt und wieder zu öffnen', async () => {
    const port = new FakePort()
    const h = handlers()
    const t = await openSerialPort(port)(h, never)
    port.source.enqueue(Uint8Array.of(1, 2))
    await vi.waitFor(() => expect(h.onBytes).toHaveBeenCalledWith(Uint8Array.of(1, 2)))
    await t.send(Uint8Array.of(65))
    expect(port.written).toEqual(['A'])
    await t.close()
    await t.close()
    expect(port.log).toEqual(['open', 'close'])
    expect(h.onClose).not.toHaveBeenCalled()
    await expect(t.send(Uint8Array.of(65))).rejects.toThrow('getrennt')
    await openSerialPort(port)(h, never)
  })
  it('Abbruch durch das Gerät: einmal gemeldet, Anschluss freigegeben', async () => {
    const port = new FakePort()
    const h = handlers()
    await openSerialPort(port)(h, never)
    port.source.error(named('NetworkError'))
    await vi.waitFor(() => expect(port.log).toEqual(['open', 'close']))
    expect(h.onClose).toHaveBeenCalledTimes(1)
    expect(h.onClose.mock.calls[0][0].message).toContain('unterbrochen')
  })
  it('noch offener Anschluss wird zuerst geschlossen', async () => {
    const port = new FakePort()
    await port.open()
    await openSerialPort(port)(handlers(), never)
    expect(port.log).toEqual(['open', 'open', 'close', 'open'])
  })
  it('nicht erreichbar', async () => {
    const port = new FakePort()
    port.openError = named('NetworkError')
    await expect(openSerialPort(port)(handlers(), never)).rejects.toThrow('nicht erreichbar')
  })
  it('abgebrochen, bevor er aufging: geht er später auf, wird er gleich geschlossen', async () => {
    const port = new FakePort()
    let go = () => undefined as void
    port.openGate = new Promise((r) => (go = r))
    const abort = new AbortController()
    const opening = openSerialPort(port)(handlers(), abort.signal)
    abort.abort()
    await expect(opening).rejects.toThrow('Abgebrochen')
    go()
    await vi.waitFor(() => expect(port.log).toEqual(['open', 'close']))
  })
})

describe('Hilfsprogramm', () => {
  class FakeSocket {
    static last: FakeSocket
    binaryType = ''
    readyState = 0
    sent: unknown[] = []
    onopen = () => undefined as void
    onmessage = (_e: { data: unknown }) => undefined as void
    onclose = (_e: { code: number; reason: string }) => undefined as void
    constructor(readonly url: string) {
      FakeSocket.last = this
    }
    send = (b: unknown) => void this.sent.push(b)
    close = vi.fn(() => this.end(1000))
    start() {
      this.readyState = 1
      this.onopen()
    }
    end(code: number) {
      this.readyState = 3
      this.onclose({ code, reason: '' })
    }
  }
  afterEach(() => void vi.unstubAllGlobals())
  const open = (signal = never) => {
    vi.stubGlobal('WebSocket', FakeSocket)
    const h = handlers()
    return { h, opening: openHelper()(h, signal), ws: FakeSocket.last }
  }

  it('reiner Bytestrom über ws://127.0.0.1:2011/', async () => {
    const { h, opening, ws } = open()
    expect([ws.url, ws.binaryType]).toEqual(['ws://127.0.0.1:2011/', 'arraybuffer'])
    ws.start()
    const t = await opening
    ws.onmessage({ data: Uint8Array.of(1, 2).buffer })
    ws.onmessage({ data: 'Text zählt nicht' })
    expect(h.onBytes.mock.calls).toEqual([[Uint8Array.of(1, 2)]])
    await t.send(Uint8Array.of(65))
    expect(ws.sent).toEqual([Uint8Array.of(65)])
    await t.close()
    expect(ws.close).toHaveBeenCalledTimes(1)
    expect(h.onClose).not.toHaveBeenCalled()
  })
  it('läuft nicht (oder Adresse nicht erlaubt)', async () => {
    const { opening, ws } = open()
    ws.end(1006)
    await expect(opening).rejects.toThrow('Hilfsprogramm nicht erreichbar')
  })
  it('Schliesscodes; belegt (4003) braucht eine Person', async () => {
    for (const [code, text, final] of [
      [4001, 'erreicht das Lesegerät nicht', false],
      [4002, 'verloren', false],
      [4003, 'schon eine andere Verbindung', true],
      [1001, 'beendet', false],
      [1009, 'unterbrochen', false],
    ] as const) {
      const { h, opening, ws } = open()
      ws.start()
      ws.end(code)
      await opening
      const e = h.onClose.mock.calls[0][0]
      expect(e.message).toContain(text)
      expect(e instanceof NeedsPersonError).toBe(final)
    }
  })
  it('abgebrochen während des Aufbaus', async () => {
    const abort = new AbortController()
    const { opening, ws } = open(abort.signal)
    abort.abort()
    await expect(opening).rejects.toThrow('Abgebrochen')
    expect(ws.close).toHaveBeenCalled()
  })
})

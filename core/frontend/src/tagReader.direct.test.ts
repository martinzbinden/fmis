// useTagReader auf dem direkten Weg: mit echter Verbindung (directReader/connection.ts) und einem falschen Gerät hinter
// navigator.serial. Der Weg über den Server steht in tagReader.test.ts.
import { createElement, useState } from 'react'
import { createRoot, type Container } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./auth', () => ({ API_URL: 'http://api.test', getToken: () => 'tok' }))

import { setReaderWay } from './directReader/choice'
import { directReader } from './directReader/connection'
import { FakeDevice } from './directReader/fakeDevice.testhelper'
import { SPP_UUID } from './directReader/transports'
import { READER_FEEDBACK_EVENT, useTagReader, type TagReader } from './tagReader'

describe('useTagReader ohne Server', () => {
  let device: FakeDevice
  let reader: TagReader
  let list: string[]
  let events: { text: string; reads: number }[]
  let requestPort: ReturnType<typeof vi.fn>
  let opened: number
  const fetched = vi.fn(async () => new Response('{"enabled": false}'))
  const roots: ReturnType<typeof createRoot>[] = []

  beforeEach(() => {
    device = new FakeDevice()
    reader = undefined as unknown as TagReader // nicht den der vorigen Prüfung abfragen
    events = []
    opened = 0
    fetched.mockClear()
    const port = {
      readable: null as ReadableStream | null,
      writable: null as WritableStream | null,
      getInfo: () => ({ bluetoothServiceClassId: SPP_UUID }),
      async open() {
        opened++
        port.readable = new ReadableStream({ start: (c) => void (device.emit = (b) => c.enqueue(b)) })
        port.writable = new WritableStream({ write: (b: Uint8Array) => device.receive(b) })
      },
      async close() {
        port.readable = port.writable = null
      },
    }
    requestPort = vi.fn(async () => port)
    vi.stubGlobal('navigator', { onLine: false, serial: { getPorts: async () => [], requestPort } })
    vi.stubGlobal('fetch', fetched)
    vi.stubGlobal('window', { dispatchEvent: (e: CustomEvent) => (e.type === READER_FEEDBACK_EVENT && events.push(e.detail), true), HTMLIFrameElement: class {} })
    vi.stubGlobal('document', { activeElement: null, visibilityState: 'visible' })
    setReaderWay('bluetooth')
  })
  afterEach(async () => {
    roots.splice(0).forEach((r) => r.unmount())
    await directReader.disconnect()
    setReaderWay('server')
    vi.unstubAllGlobals()
  })

  function mount(moduleKey = 'dairy_schafe') {
    let mine: TagReader | undefined
    function Probe() {
      const [ids, setIds] = useState<string[]>([])
      list = ids
      mine = reader = useTagReader({
        moduleKey,
        multi: true,
        duplicate: (r) => (ids.includes(r.earTag) ? 'schon gewählt' : null),
        onRead: (r) => {
          setIds([...ids, r.earTag])
          return `${r.earTag} gewählt`
        },
      })
      return null
    }
    const container = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', addEventListener() {}, removeEventListener() {}, ownerDocument: { nodeType: 9, addEventListener() {}, activeElement: null }, textContent: '' }
    const root = createRoot(container as unknown as Container)
    roots.push(root)
    root.render(createElement(Probe))
    return { root, reader: () => mine! }
  }
  async function live() {
    const m = mount()
    await vi.waitFor(() => expect(m.reader()?.available).toBe(true))
    m.reader().setOn(true)
    await vi.waitFor(() => expect(m.reader().phase).toBe('ready'))
    return m
  }

  it('verfügbar ohne Netz und ohne Abfrage; ohne Modul bleibt alles unsichtbar', async () => {
    mount()
    await vi.waitFor(() => expect(reader?.available).toBe(true))
    expect(reader.canChooseWay).toBe(true)
    mount('')
    await vi.waitFor(() => expect(reader.canChooseWay).toBe(false))
    expect(reader.available).toBe(false)
    expect(fetched).not.toHaveBeenCalled()
    expect(requestPort).not.toHaveBeenCalled()
  })

  it('Lesungen mit Doppel- und 5-Sekunden-Regel, Meldung an die Sperre', async () => {
    await live()
    expect(reader.message?.text).toBe('Bereit: Ohrmarke lesen')
    device.read('000099990001')
    device.read('000099990001') // festgehalten: still verworfen
    device.read('000099990002') // im selben Augenblick: keine geht verloren
    await vi.waitFor(() => expect(list).toEqual(['CH99990001', 'CH99990002']))
    expect(reader.ignored).toBeNull()
    device.read('000099990001')
    await vi.waitFor(() => expect(reader.ignored?.reason).toBe('schon gewählt'))
    expect(events.map((e) => e.text)).toContain('CH99990002 gewählt')
    expect(reader.reads).toBe(2)
  })

  it('Abrufe lassen den Live-Leser an', async () => {
    await live()
    await reader.fetchNewest()
    await vi.waitFor(() => expect(reader.message?.text).toBe('Aus «Morgen»: 12 Tiere geholt'))
    expect(await reader.loadGroups()).toHaveLength(3)
    await vi.waitFor(() => expect(reader.message?.text).toBe('Bereit: Ohrmarke lesen'))
    const r = await reader.fetchGroups(['3', '8'])
    expect(r.summary.text).toBe('2 Tiere geholt, 1 Gruppe liegt nicht mehr auf dem Gerät')
    expect(reader.on).toBe(true)
    device.read('000099990001')
    await vi.waitFor(() => expect(list).toContain('CH99990001'))
    expect(opened).toBe(1)
  })

  it('nächste Maske: dieselbe Verbindung, aber Lesungen erst mit «Leser ein»', async () => {
    const first = await live()
    first.root.unmount()
    mount()
    await vi.waitFor(() => expect(list).toEqual([]))
    device.read('000099990001')
    await new Promise((r) => setTimeout(r, 20))
    expect(list).toEqual([])
    expect(reader.on).toBe(false)
    reader.setOn(true)
    await vi.waitFor(() => expect(reader.phase).toBe('ready'))
    device.read('000099990002')
    await vi.waitFor(() => expect(list).toEqual(['CH99990002']))
    expect(opened).toBe(1)
  })

  it('zweite Maske übernimmt, die erste sagt es', async () => {
    const first = await live()
    const second = await live()
    await vi.waitFor(() => expect(first.reader().on).toBe(false))
    expect(first.reader().message?.text).toContain('an einer anderen Stelle')
    expect(second.reader().on).toBe(true)
  })

  it('Fehler, der eine Person braucht: Leser geht aus und sagt warum', async () => {
    mount()
    await vi.waitFor(() => expect(reader?.available).toBe(true))
    vi.stubGlobal('navigator', { onLine: false })
    reader.setOn(true)
    await vi.waitFor(() => expect(reader.message).toEqual({ text: 'Dieser Browser kann kein Bluetooth', tone: 'error' }))
    await vi.waitFor(() => expect(reader.on).toBe(false))
    expect(reader.phase).toBe('error')
    await reader.fetchNewest()
    await vi.waitFor(() => expect(reader.fetching).toBe(false))
    expect(reader.message?.text).toBe('Dieser Browser kann kein Bluetooth')
  })

  it('Weg gewechselt: Leser aus, Verbindung getrennt, Server wird gefragt', async () => {
    await live()
    setReaderWay('server')
    await vi.waitFor(() => expect(reader.way).toBe('server'))
    expect(reader.on).toBe(false)
    expect(directReader.getState().phase).toBe('off')
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(reader.available).toBe(false))
    expect(reader.canChooseWay).toBe(true) // Knopf «Verbindung» bleibt
  })
})

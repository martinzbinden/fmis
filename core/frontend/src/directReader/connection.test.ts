import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DirectWay, ReaderWay } from './choice'
import { createDirectConnection, IDLE_MS, KEEPALIVE_MS } from './connection'
import { FakeDevice, liveFrame } from './fakeDevice.testhelper'
import { NeedsPersonError, type PickOptions, type TransportHandlers, type TransportSource } from './transports'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

function setup(first: ReaderWay = 'bluetooth') {
  const device = new FakeDevice()
  const log: string[] = []
  const picks: PickOptions[] = []
  let way = first
  let wayChanged = () => undefined as void
  let visible = () => undefined as void
  /** Verbindungen gleichzeitig offen: nie mehr als eine */
  let openNow = 0
  let mostOpen = 0
  const ctl = { openError: null as Error | null, pickError: null as Error | null, hang: false, handlers: null as TransportHandlers | null }
  const source = (name: DirectWay): TransportSource => ({
    openTimeoutMs: 10_000,
    prepare: () => void log.push(`prepare ${name}`),
    pick: async (opts) => {
      picks.push(opts)
      if (ctl.pickError) throw ctl.pickError
      return async (handlers, signal) => {
        log.push(`open ${name}`)
        if (ctl.hang) await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('Abgebrochen'))))
        if (ctl.openError) throw ctl.openError
        mostOpen = Math.max(mostOpen, ++openNow)
        ctl.handlers = handlers
        device.emit = handlers.onBytes
        let open = true
        return {
          send: async (b) => device.receive(b),
          close: async () => {
            await new Promise((r) => setTimeout(r, 50))
            if (open) openNow--
            open = false
            log.push(`close ${name}`)
          },
        }
      }
    },
  })
  const conn = createDirectConnection({
    sources: { bluetooth: source('bluetooth'), wlan: source('wlan') },
    getWay: () => way,
    subscribeWay: (cb) => (wayChanged = cb),
    onVisible: (cb) => (visible = cb),
  })
  const phases: string[] = []
  conn.subscribe(() => phases.push(conn.getState().phase))
  const got: string[] = []
  const listen = () => conn.onRead((r) => got.push(r.ear_tag))
  const opens = () => log.filter((l) => l.startsWith('open')).length
  const lose = (e = new Error('weg')) => {
    openNow--
    ctl.handlers!.onClose(e)
  }
  return { device, conn, log, picks, ctl, phases, got, listen, opens, lose, mostOpen: () => mostOpen, setWay: (w: ReaderWay) => ((way = w), wayChanged()), show: () => visible() }
}

describe('Verbinden', () => {
  it('bereit erst nach der Antwort des Geräts; mehrfaches Verbinden ergibt eine Verbindung', async () => {
    const t = setup()
    const both = [t.conn.connect(), t.conn.connect()]
    expect(t.conn.getState()).toMatchObject({ phase: 'connecting', way: 'bluetooth' })
    await Promise.all(both)
    await t.conn.connect()
    expect(t.phases).toEqual(['connecting', 'ready'])
    expect(t.device.commands).toEqual(['XGMEMINFO'])
    expect(t.opens()).toBe(1)
  })
  it('Geräteauswahl wird synchron im Antippen verlangt', () => {
    const t = setup()
    void t.conn.connect()
    expect(t.picks).toEqual([{ gesture: true, choose: false }])
  })
  it('ohne direkten Weg wird nichts verbunden', async () => {
    const t = setup('server')
    await expect(t.conn.connect()).rejects.toThrow('Kein direkter Weg')
    await expect(t.conn.readRecent()).rejects.toThrow('Kein direkter Weg')
    expect(t.log).toEqual([])
  })
  it('Gerät stumm: Fehler, Anschluss freigegeben, ohne Zuhörer kein neuer Versuch', async () => {
    const t = setup()
    t.device.silent = true
    const failed = expect(t.conn.connect()).rejects.toThrow('keine Antwort innert 5 s')
    await pass(5_100)
    await failed
    expect(t.conn.getState()).toMatchObject({ phase: 'error', retrying: false })
    await pass(60_000)
    expect(t.log).toEqual(['open bluetooth', 'close bluetooth'])
  })
  it('Zeitlimit für den Aufbau', async () => {
    const t = setup()
    t.ctl.hang = true
    const failed = expect(t.conn.connect()).rejects.toThrow('innert 10 s')
    await pass(10_000)
    await failed
  })
  it('gleich nach dem Öffnen geschlossen (Hilfsprogramm 4001/4003): der Grund steht in der Meldung', async () => {
    const t = setup('wlan')
    t.device.silent = true
    const stop = t.listen()
    const failed = expect(t.conn.connect()).rejects.toThrow('belegt')
    await pass(0)
    t.lose(new NeedsPersonError('belegt'))
    await failed
    expect(t.conn.getState()).toMatchObject({ phase: 'error', message: 'belegt', retrying: false })
    await pass(60_000)
    expect(t.opens()).toBe(1) // bleibt stehen
    stop()
  })
  it('trennen während des Aufbaus lässt nichts offen', async () => {
    const t = setup()
    t.device.silent = true
    const failed = expect(t.conn.connect()).rejects.toThrow()
    await pass(0)
    void t.conn.disconnect()
    await failed
    await pass(100)
    expect(t.log).toEqual(['open bluetooth', 'close bluetooth'])
    expect(t.conn.getState().phase).toBe('off')
  })
})

describe('Neuaufbau', () => {
  it('Pausen 2, 5, 10, 20, 20 s, solange jemand zuhört; nie mit Geräteauswahl', async () => {
    const t = setup()
    t.listen()
    await t.conn.connect()
    t.ctl.openError = new Error('ausser Reichweite')
    t.lose()
    expect(t.conn.getState()).toMatchObject({ phase: 'error', retrying: true, message: 'weg – neuer Versuch in 2 s' })
    let n = 1
    for (const s of [2, 5, 10, 20, 20]) {
      await pass(s * 1000 - 200)
      expect(t.opens(), `vor ${s} s`).toBe(n)
      await pass(200)
      expect(t.opens(), `nach ${s} s`).toBe(++n)
    }
    expect(t.picks.slice(1).every((p) => !p.gesture)).toBe(true)
    t.ctl.openError = null
    await pass(20_000)
    expect(t.conn.getState().phase).toBe('ready')
    t.device.read('000099990001')
    expect(t.got).toEqual(['CH99990001'])
    expect(t.mostOpen()).toBe(1)
  })
  it('wieder sichtbare Seite: sofort und nur einmal', async () => {
    const t = setup()
    t.listen()
    await t.conn.connect()
    t.lose()
    await pass(100)
    t.show()
    t.show()
    await pass(0)
    expect(t.conn.getState().phase).toBe('ready')
    await pass(10_000)
    expect(t.opens()).toBe(2)
  })
  it('hört niemand mehr zu, endet der Neuaufbau', async () => {
    const t = setup()
    const stop = t.listen()
    await t.conn.connect()
    t.lose()
    stop()
    expect(t.conn.getState().phase).toBe('off')
    await pass(60_000)
    expect(t.opens()).toBe(1)
  })
  it('Gerät muss neu gewählt werden: Fehler, kein weiterer Versuch', async () => {
    const t = setup()
    t.listen()
    await t.conn.connect()
    t.ctl.pickError = new NeedsPersonError('neu wählen')
    t.lose()
    await pass(60_000)
    expect(t.conn.getState()).toMatchObject({ phase: 'error', message: 'neu wählen', retrying: false })
    expect(t.picks).toHaveLength(2)
  })
  it('scheitert der Versuch, bevor die Maske zuhört, geht es trotzdem weiter', async () => {
    const t = setup()
    t.ctl.openError = new Error('aus')
    await expect(t.conn.connect()).rejects.toThrow('aus')
    t.listen()
    expect(t.conn.getState().retrying).toBe(true)
    t.ctl.openError = null
    await pass(2_100)
    expect(t.conn.getState().phase).toBe('ready')
  })
})

describe('Keep-alive', () => {
  it('fragt alle 20 s nach', async () => {
    const t = setup()
    t.listen()
    await t.conn.connect()
    await pass(3 * KEEPALIVE_MS + 100)
    expect(t.device.commands).toHaveLength(4)
    expect(t.conn.getState().phase).toBe('ready')
  })
  it('eine ausgebliebene Antwort schadet nicht, zwei bedeuten Neuaufbau', async () => {
    const t = setup()
    t.listen()
    await t.conn.connect()
    t.device.silent = true
    await pass(KEEPALIVE_MS + 5_100)
    expect(t.conn.getState().phase).toBe('ready')
    t.device.silent = false
    await pass(10_000)
    expect(t.conn.getState().phase).toBe('ready')
    t.device.silent = true
    await pass(30_500) // nächste Frage nach 15 s, 5 s warten, nach 5 s nochmals fragen, 5 s warten
    expect(t.conn.getState()).toMatchObject({ phase: 'error', retrying: true })
    t.device.silent = false
    await pass(2_100)
    expect(t.conn.getState().phase).toBe('ready')
    expect(t.mostOpen()).toBe(1)
  })
  it('bei wieder sichtbarer Seite gleich nachfragen', async () => {
    const t = setup()
    t.listen()
    await t.conn.connect()
    t.show()
    await pass(0)
    expect(t.device.commands).toHaveLength(2)
  })
})

describe('Zuhören und Halten', () => {
  it('ohne Zuhörer gehen Lesungen an niemanden; nach 5 Min. wird getrennt', async () => {
    const t = setup()
    const stop = t.listen()
    await t.conn.connect()
    t.device.read('000099990001')
    stop()
    t.device.read('000099990002')
    expect(t.got).toEqual(['CH99990001'])
    await pass(IDLE_MS - 1_000)
    expect(t.conn.getState().phase).toBe('ready')
    await pass(2_000)
    expect(t.conn.getState().phase).toBe('off')
    expect(t.log.slice(-1)).toEqual(['close bluetooth'])
  })
  it('nächste Maske innert 5 Min. übernimmt dieselbe Verbindung', async () => {
    const t = setup()
    t.listen()()
    await t.conn.connect()
    await pass(IDLE_MS / 2)
    t.listen()
    await t.conn.connect()
    await pass(2 * IDLE_MS)
    expect(t.conn.getState().phase).toBe('ready')
    expect(t.opens()).toBe(1)
  })
  it('nur einer hört zu, der vorige erfährt es', async () => {
    const t = setup()
    const first = vi.fn()
    const taken = vi.fn()
    const stopFirst = t.conn.onRead(first, taken)
    await t.conn.connect()
    t.listen()
    expect(taken).toHaveBeenCalledTimes(1)
    stopFirst()
    t.device.read('000099990001')
    expect(first).not.toHaveBeenCalled()
    expect(t.got).toEqual(['CH99990001'])
  })
  it('anderer Weg gewählt: die Verbindung wird getrennt', async () => {
    const t = setup()
    await t.conn.connect()
    t.setWay('server')
    expect(t.conn.getState().phase).toBe('off')
    await pass(100)
    expect(t.log).toEqual(['open bluetooth', 'close bluetooth'])
  })
  it('anderes Gerät: Auswahl abgebrochen lässt die Verbindung stehen, sonst wird sie abgelöst', async () => {
    const t = setup()
    await t.conn.connect()
    t.ctl.pickError = new NeedsPersonError('Kein Lesegerät gewählt')
    await expect(t.conn.connect({ choose: true })).rejects.toThrow('Kein Lesegerät')
    expect(t.conn.getState().phase).toBe('ready')
    t.ctl.pickError = null
    const again = t.conn.connect({ choose: true })
    await pass(100)
    await again
    expect(t.log).toEqual(['open bluetooth', 'close bluetooth', 'open bluetooth'])
    expect(t.mostOpen()).toBe(1)
  })
})

describe('Abrufe', () => {
  it('verbinden selbst und stören die Live-Lesungen nicht', async () => {
    const t = setup()
    t.listen()
    const recent = t.conn.readRecent()
    await pass(0)
    t.device.emit(liveFrame('000099990001'))
    expect((await recent).tags).toHaveLength(12)
    expect(t.got).toEqual(['CH99990001'])
    expect((await t.conn.readGroups()).map((g) => g.group_id)).toEqual(['3', '4', '5'])
    expect((await t.conn.readGroupTags(['3', '9'])).missing).toEqual(['9'])
    expect(t.opens()).toBe(1)
    expect(t.conn.getState().phase).toBe('ready')
  })
  it('Verbindung bricht mittendrin ab: Fehler statt halber Gruppe', async () => {
    const t = setup()
    await t.conn.connect()
    t.device.silent = true
    const failed = expect(t.conn.readGroups()).rejects.toThrow('weg')
    await pass(0)
    t.lose()
    await failed
    expect(t.conn.getState().phase).toBe('off') // niemand hört zu
  })
})

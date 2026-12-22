import { createElement, useState } from 'react'
import { createRoot, type Container } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./auth', () => ({ API_URL: 'http://api.test', getToken: () => 'tok' }))

import { earTagToReaderIso, matchRead, readDigits, readerTagToEarTag, useTagReader, type TagReader } from './tagReader'
import { animalKey } from './earTag'

const read = (earTag: string) => ({ earTag, key: animalKey(earTag) })

describe('matchRead', () => {
  const animals = [
    { id: 'a', ear_tag: 'CH113900002101' }, // Schaf in Langform
    { id: 'b', ear_tag: 'CH90000220' }, // Schaf in Kurzform
    { id: 'c', ear_tag: 'CH120.1234.5678.9' }, // Rind
  ]
  it('findet Schafe in Lang- und Kurzform', () => {
    expect(matchRead(read('CH90000210'), animals)?.id).toBe('a')
    expect(matchRead(read('CH90000220'), animals)?.id).toBe('b')
  })
  it('findet Rinder', () => {
    expect(matchRead(read('CH120123456789'), animals)?.id).toBe('c')
  })
  it('unbekannte Marke', () => {
    expect(matchRead(read('CH99999999'), animals)).toBeUndefined()
  })
})

describe('readDigits', () => {
  it('Schaf: 8 Ziffern, Rind: 9 Ziffern nach CH120', () => {
    expect(readDigits({ earTag: 'CH90000210' })).toBe('90000210')
    expect(readDigits({ earTag: 'CH120123456789' })).toBe('123456789')
  })
})

describe('readerTagToEarTag', () => {
  it('Schaf mit vier Nullen und Langform werden zur Kurzform, der Rest bleibt', () => {
    expect(readerTagToEarTag('CH000090000010')).toBe('CH90000010')
    expect(readerTagToEarTag('CH113900002101')).toBe('CH90000210')
    expect(readerTagToEarTag('CH120900000203')).toBe('CH120900000203')
  })
  it('trifft dasselbe Tier wie eine Live-Lesung', () => {
    const animals = [{ id: 'a', ear_tag: 'CH113900001035' }]
    const fromPool = readerTagToEarTag('CH000090000103')
    expect(matchRead({ key: animalKey(fromPool) }, animals)?.id).toBe('a')
  })
})

describe('earTagToReaderIso', () => {
  it('Schaf: Langform und Kurzform ergeben dieselbe 15-stellige Nummer (wie am Gerät: 756 + 0000 + 8 Ziffern)', () => {
    expect(earTagToReaderIso('CH113900000103')).toBe('756000090000010')
    expect(earTagToReaderIso('CH90000010')).toBe('756000090000010')
    expect(earTagToReaderIso('9000.0010')).toBe('756000090000010')
  })
  it('Rind: 12 Ziffern nach CH', () => {
    expect(earTagToReaderIso('CH120900000203')).toBe('756120900000203')
  })
  it('Unbrauchbares gibt null', () => {
    expect(earTagToReaderIso('FR0099')).toBeNull()
    expect(earTagToReaderIso('')).toBeNull()
  })
  it('ist das Gegenstück zu readerTagToEarTag', () => {
    const iso = earTagToReaderIso('CH90000010')!
    expect(readerTagToEarTag(`CH${iso.slice(3)}`)).toBe('CH90000010')
  })
})

// Der Hook selbst, mit echtem React: die Probe-Komponente zeichnet nichts, darum genügt ein Container ohne echtes DOM.
describe('useTagReader: Abrufe vom Gerät', () => {
  type Handler = () => Response | Promise<Response>
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  const tags = (...nr: string[]) => nr.map((n) => ({ tag: `CH0000${n}`, ear_tag: `CH${n}` }))
  const group = { group_id: '5', name: 'Morgen', count: 3 }
  let routes: Record<string, Handler>
  let calls: string[]
  let reader: TagReader
  let list: string[]
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    calls = []
    reader = undefined as unknown as TagReader // nicht den der vorigen Prüfung abfragen
    routes = { status: () => json({ enabled: true }) }
    vi.stubGlobal('fetch', async (url: string) => {
      const name = /reader\/([a-z/]+)\?/.exec(url)![1]
      calls.push(name)
      return routes[name]()
    })
    vi.stubGlobal('window', { dispatchEvent: () => true, HTMLIFrameElement: class {} })
    vi.stubGlobal('document', { activeElement: null, visibilityState: 'visible' })
  })
  afterEach(() => {
    root.unmount()
    vi.unstubAllGlobals()
  })

  async function mount(multi: boolean, start: string[] = []) {
    // wie AnimalPicker: rechnet mit dem gezeichneten Stand («[...ids, neu]»)
    function Probe() {
      const [ids, setIds] = useState(start)
      list = ids
      reader = useTagReader({
        moduleKey: 'dairy_schafe',
        multi,
        duplicate: (r) => (ids.includes(r.earTag) ? 'schon gewählt' : null),
        onRead: (r) => {
          if (r.earTag === 'CH99990009') return { text: 'nicht in der Auswahl', tone: 'error' }
          setIds(multi ? [...ids, r.earTag] : [r.earTag])
          return `${r.earTag} gewählt`
        },
      })
      return null
    }
    const container = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', addEventListener() {}, removeEventListener() {}, ownerDocument: { nodeType: 9, addEventListener() {}, activeElement: null }, textContent: '' }
    root = createRoot(container as unknown as Container)
    root.render(createElement(Probe))
    await vi.waitFor(() => expect(reader?.available).toBe(true))
  }

  it('Neuste lesen (mehrere): alle in Gerätereihenfolge, keine geht verloren', async () => {
    await mount(true, ['CH99990002'])
    routes.recent = () => json({ group, tags: tags('99990003', '99990002', '99990001', '99990009') })
    await reader.fetchNewest()
    expect(list).toEqual(['CH99990002', 'CH99990003', 'CH99990001'])
    await vi.waitFor(() => expect(reader.message).toEqual({ text: 'Aus «Morgen»: 2 Tiere geholt, 1 schon da, 1 nicht übernommen (nicht in der Auswahl)', tone: 'warn' }))
    expect(reader.fetching).toBe(false)
  })

  it('zweimal holen innert 5 s: die 5-Sekunden-Regel greift nicht, das Formular meldet «schon da»', async () => {
    await mount(true)
    routes.recent = () => json({ group, tags: tags('99990001') })
    await reader.fetchNewest()
    await reader.fetchNewest()
    await vi.waitFor(() => expect(reader.message?.text).toBe('Aus «Morgen»: 0 Tiere geholt, 1 schon da'))
    expect(list).toEqual(['CH99990001'])
  })

  it('Neuste lesen (ein Tier): nur die allerletzte Lesung, doppelte lässt sich übernehmen', async () => {
    await mount(false, ['CH99990003'])
    routes.recent = () => json({ group, tags: tags('99990001', '99990003') })
    await reader.fetchNewest()
    await vi.waitFor(() => expect(reader.ignored?.reason).toBe('schon gewählt'))
    routes.recent = () => json({ group, tags: tags('99990003', '99990001') })
    await reader.fetchNewest()
    await vi.waitFor(() => expect(reader.message?.text).toBe('CH99990001 gewählt'))
    expect(list).toEqual(['CH99990001'])
  })

  it('leeres Gerät und Gerätefehler werden gemeldet', async () => {
    await mount(true)
    routes.recent = () => json({ group: null, tags: [] })
    await reader.fetchNewest()
    await vi.waitFor(() => expect(reader.message?.text).toBe('Auf dem Gerät ist keine Gruppe mit Lesungen'))
    routes.recent = () => json({ detail: 'Lesegerät ist belegt' }, 409)
    await reader.fetchNewest()
    await vi.waitFor(() => expect(reader.message).toEqual({ text: 'Lesegerät ist belegt', tone: 'error' }))
  })

  it('Gruppe lesen schaltet den Live-Leser aus, wartet auf die Freigabe und sagt es', async () => {
    await mount(true)
    let live = false
    routes.scan = () => {
      live = true
      return new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('data: {"ready": true}\n\n')) }))
    }
    let busy = 1
    routes.groups = () => (busy-- > 0 ? json({ detail: 'belegt' }, 409) : json({ groups: [group] }))
    routes['groups/tags'] = () => json({ groups: [{ group_id: '4', name: null, tags: tags('99990001') }, { ...group, tags: tags('99990001', '99990002') }], missing: ['8'] })
    reader.setOn(true)
    await vi.waitFor(() => expect(reader.phase).toBe('ready'))
    expect(live).toBe(true)
    expect(await reader.loadGroups()).toEqual([group])
    await vi.waitFor(() => expect(reader.on).toBe(false))
    const r = await reader.fetchGroups(['4', '5', '8'])
    expect(r.summary.text).toBe('2 Tiere geholt, 1 Gruppe liegt nicht mehr auf dem Gerät')
    expect(list).toEqual(['CH99990001', 'CH99990002'])
    await vi.waitFor(() => expect(reader.message?.text).toContain('Live-Lesen ist jetzt aus'))
    expect(calls).toEqual(expect.arrayContaining(['groups', 'groups/tags']))
    expect(calls.filter((c) => c === 'scan')).toHaveLength(1) // nicht von selbst wieder eingeschaltet
  })
})

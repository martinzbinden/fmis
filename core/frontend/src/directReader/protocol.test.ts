import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAnswer, liveFrame } from './fakeDevice.testhelper'
import {
  encodeCommand,
  fetchGroupTags,
  fetchRecent,
  lastFilled,
  normalizePoolTag,
  parseDeviceTime,
  parseLiveRead,
  parsePoolList,
  parsePoolRecords,
  ReaderSession,
  ReaderStream,
  recentTags,
  tagEvent,
  uniqueTags,
  type SendCommand,
  type StreamEvent,
} from './protocol'

const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))
const joined = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]))

// ---- gleiche Fälle wie core/backend/fmis_core/test_agrident_pools.py und test_reader_groups.py, Nummern erfunden ----

const GROUPS = '[0|1|ML|0]\r\n[1|2|Mw 1|0]\r\n[2|3|Mw .1|3]\r\n[7|8|mwneu|42]\r\n[37|38|m5|257]'
const GROUP_3 = [
  '[XGGROUP|3]',
  '[0|18042026|003014|0|0|FDX|0756000099990967||]',
  '[1|18042026|004059|0|0|FDX|0756000099990968|9999|]',
  '[2|18042026|004216|0|0|FDX|0756000099990969|9999|]',
].join('\r\n')
const raw = (...numbers: number[]) => ['[XGGROUP|1]', ...numbers.map((n, i) => `[${i + 1}|01122026|0800${String(i + 1).padStart(2, '0')}|0|0|FDX|07560000${n}||]`)].join('\r\n')
const group = (group_id: string, count: number | null) => ({ group_id, name: null, count })
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

describe('Auswertung wie agrident.py', () => {
  it('normalizePoolTag', () => {
    for (const t of ['CH000099990967', 'ch000099990967', '0756000099990967', '756000099990967', '000099990967', ' 756 0000 9999 0967 ']) expect(normalizePoolTag(t), t).toBe('CH000099990967')
    for (const t of ['', 'abc', '250000099990967', 'CH12345', '75600009999096', 'CH0000999909671', 'Gruppen-Separator']) expect(normalizePoolTag(t), t).toBeNull()
  })
  it('parseLiveRead', () => {
    expect(parseLiveRead(`${'0'.repeat(10)}000099990001${'0'.repeat(12)}`)).toBe('CH000099990001')
    expect(parseLiveRead('zu kurz')).toBeNull()
  })
  it('parsePoolList', () => {
    expect(parsePoolList(GROUPS).map((g) => [g.group_id, g.name, g.count])).toEqual([['1', 'ML', 0], ['2', 'Mw 1', 0], ['3', 'Mw .1', 3], ['8', 'mwneu', 42], ['38', 'm5', 257]])
    expect(parsePoolList('[0|7]\n\n[1||x|3]\nkein record\n[2|9|Nur Name]').map((g) => [g.group_id, g.name, g.count])).toEqual([['7', null, null], ['9', 'Nur Name', null]])
    expect(parsePoolList('')).toEqual([])
  })
  it('parseDeviceTime', () => {
    expect(parseDeviceTime('18042026', '003014')).toBe('2026-04-18T00:30:14')
    expect(parseDeviceTime('1804', '003014')).toBeNull()
    expect(parseDeviceTime('18042026', 'xx')).toBeNull()
  })
  it('parsePoolRecords: Reihenfolge, Zeiten, Wiederholungen', () => {
    const recs = parsePoolRecords(`${GROUP_3}\r\n[3|18042026|004300|0|0|FDX|0756000099990967||]`)
    expect(recs.map((r) => r.tag)).toEqual(['CH000099990967', 'CH000099990968', 'CH000099990969', 'CH000099990967'])
    expect(recs[0].time).toBe('2026-04-18T00:30:14')
    expect(recs[3].time).toBe('2026-04-18T00:43:00')
    expect(parsePoolRecords('[XGGROUP|3]\r\n[0|18042026|003014|0|0|FDX|keine nummer||]')).toEqual([])
    expect(parsePoolRecords('')).toEqual([])
  })
  it('lastFilled überspringt leere', () => {
    expect(lastFilled([group('1', 3), group('2', 5), group('3', 0)])?.group_id).toBe('2')
    expect(lastFilled([])).toBeNull()
    expect(lastFilled([group('1', 0)])).toBeNull()
  })
  it('uniqueTags und recentTags', () => {
    expect(uniqueTags(raw(99990002, 99990001, 99990002))).toEqual(['CH000099990002', 'CH000099990001'])
    const tags = recentTags(raw(...range(99990001, 99990021)))
    expect([tags.length, tags[0], tags[11]]).toEqual([12, 'CH000099990009', 'CH000099990020'])
    expect(recentTags(raw(99990001, 99990002, 99990001))).toEqual(['CH000099990002', 'CH000099990001'])
  })
  it('tagEvent wie eine Live-Lesung vom Server', () => {
    expect(tagEvent('CH000099990001')).toEqual({ tag: 'CH000099990001', ear_tag: 'CH99990001' })
    expect(tagEvent('CH120999909010')).toEqual({ tag: 'CH120999909010', ear_tag: 'CH120999909010' })
  })
})

describe('Positivliste', () => {
  it('nur die drei lesenden Befehle', () => {
    const text = (b: Uint8Array) => String.fromCharCode(...b)
    expect(text(encodeCommand('XGMEMINFO'))).toBe('[XGMEMINFO]')
    expect(text(encodeCommand('XGGROUPS'))).toBe('[XGGROUPS]')
    expect(text(encodeCommand('XGGROUP', '38'))).toBe('[XGGROUP|38]')
  })
  it('alles andere wird abgewiesen', () => {
    const bad: [string, string?][] = [['XGGROUP'], ['XGGROUP', ''], ['XGGROUP', '1]'], ['XGGROUP', '1|2'], ['XGGROUP', '1\n'], ['XGGROUP', 'a'], ['XGGROUP', '１'], ['XGMEMINFO', '1'], ['XGGROUPS', '1'], ['XGMEM', '1'], ['XGDBDEL'], ['XSCLRMEM'], ['xgmeminfo'], ['XGMEMINFO][XSCLRMEM'], ['']]
    for (const [c, a] of bad) expect(() => encodeCommand(c, a), `${c}|${a}`).toThrow('nicht erlaubt')
  })
  it('die Sitzung schreibt nichts Unerlaubtes', async () => {
    const write = vi.fn(async () => undefined)
    const s = new ReaderSession(write, () => undefined)
    await expect(s.send('XGGROUP', '1][XGMEM')).rejects.toThrow('nicht erlaubt')
    await expect(s.send('XSCLRMEM' as 'XGGROUPS')).rejects.toThrow('nicht erlaubt')
    expect(write).not.toHaveBeenCalled()
  })
})

// ---- Stromzerleger ----

/** alle Ereignisse, einmal am Stück, Byte für Byte und in krummen Stücken; müssen gleich sein */
function events(stream: Uint8Array): StreamEvent[] {
  const run = (size: number) => {
    const s = new ReaderStream()
    const out: StreamEvent[] = []
    for (let i = 0; i < stream.length; i += size) out.push(...s.push(stream.subarray(i, i + size)))
    return out
  }
  const whole = run(stream.length)
  for (const size of [1, 2, 3, 7, 36, 37, 38]) {
    const cut = run(size)
    // Reihenfolge von Lesungen und Antworten untereinander darf vom Stückeln nicht abhängen
    expect(cut, `Stücke zu ${size}`).toEqual(whole)
  }
  return whole
}
const reads = (e: StreamEvent[]) => e.flatMap((x) => ('read' in x ? [x.read] : []))
const answers = (e: StreamEvent[]) => e.flatMap((x) => ('answer' in x ? [x.answer] : []))

describe('Stromzerleger', () => {
  const sheep = liveFrame('000099990001')
  const cow = liveFrame('120999909010')

  it('Antwort und Lesungen getrennt', () => {
    const e = events(joined(sheep, bytes(fakeAnswer('XGMEMINFO')), cow))
    expect(reads(e)).toEqual(['CH000099990001', 'CH120999909010'])
    expect(answers(e)).toEqual([{ command: 'XGMEMINFO', arg: null, ok: true, text: '448|1000000|113|10000|0|0' }])
  })
  it('eine Lesung an jeder Stelle mitten in der Antwort beschädigt nichts', () => {
    const clean = bytes(fakeAnswer('XGGROUP|3'))
    const expected = answers(events(clean))[0]
    expect(uniqueTags(expected.text)).toEqual(['CH000099990901', 'CH120999909010'])
    for (let at = 0; at <= clean.length; at++) {
      const s = new ReaderStream()
      const e = [...joined(clean.subarray(0, at), sheep, clean.subarray(at))].flatMap((b) => s.push(Uint8Array.of(b)))
      expect(reads(e), `an Stelle ${at}`).toEqual(['CH000099990001'])
      expect(answers(e), `an Stelle ${at}`).toEqual([expected])
    }
  })
  it('zwei Lesungen direkt nacheinander', () => {
    expect(reads(events(joined(sheep, cow, sheep)))).toEqual(['CH000099990001', 'CH120999909010', 'CH000099990001'])
  })
  it('verirrtes oder abgerissenes STX verschluckt weder Antwort noch nächste Lesung', () => {
    const e = events(joined(bytes('\x02'), bytes(fakeAnswer('XGMEMINFO')), sheep.subarray(0, 20), cow, bytes('\x02\x02'), sheep))
    expect(answers(e)).toHaveLength(1)
    expect(answers(e)[0].text).toBe('448|1000000|113|10000|0|0')
    expect(reads(e)).toEqual(['CH120999909010', 'CH000099990001'])
  })
  it('Fehler, mit und ohne Echo', () => {
    expect(answers(events(bytes('[XGGROUPERROR]')))).toEqual([{ command: 'XGGROUP', arg: null, ok: false, text: '' }])
    expect(answers(events(bytes('[XGGROUP|9][XGGROUPERROR]')))[0]).toMatchObject({ arg: '9', ok: false })
  })
  it('Antwort mit beiden Echos oder ganz ohne', () => {
    expect(answers(events(bytes('[XGGROUP]\r\n[XGGROUP|3]\r\nx\r\n[XGGROUPOK]')))[0]).toMatchObject({ arg: '3', text: 'x' })
    expect(answers(events(bytes('[0|1|ML|0]\r\n[1|2|Mw|4]\r\n[XGGROUPSOK]')))[0].text).toBe('[0|1|ML|0]\r\n[1|2|Mw|4]')
  })
  it('abgerissene Antwort: die nächste gilt trotzdem und bekommt keine fremden Zeilen', () => {
    const e = answers(events(bytes('[XGGROUP|3]\r\n[0|18042026|003014|0|0|FDX|0756000099990967||]\r\n[XGGROUP|4]\r\n[0|18042026|003014|0|0|FDX|0756000099990968||]\r\n[XGGROUPOK]')))
    expect(e).toHaveLength(1)
    expect(e[0].arg).toBe('4')
    expect(uniqueTags(e[0].text)).toEqual(['CH000099990968'])
  })

  describe('Short ASCII 15', () => {
    it('eigene Zeile zählt, auch gleich nach einer Antwort', () => {
      expect(reads(events(bytes('756000099990001\r\n756120999909010\r\n')))).toEqual(['CH000099990001', 'CH120999909010'])
      const e = events(bytes(`${fakeAnswer('XGMEMINFO')}756000099990001\r\n${fakeAnswer('XGGROUPS')}`))
      expect(reads(e)).toEqual(['CH000099990001'])
      expect(answers(e)).toHaveLength(2)
    })
    it('nur wenn die Zeile genau so aussieht', () => {
      for (const t of ['0756000099990002\r\n', '75600009999000\r\n', '250000099990002\r\n', 'x756000099990001\r\n', '756000099990001 \r\n', '756000099990001\n', '756000099990001']) expect(reads(events(bytes(t))), t).toEqual([])
    })
    it('nicht innerhalb einer Antwort', () => {
      expect(reads(events(bytes('[XGGROUP|3]\r\n756000099990001\r\n[XGGROUPOK]')))).toEqual([])
    })
  })
})

// ---- Befehle nacheinander ----

describe('Sitzung', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  function open() {
    const sent: string[] = []
    const got: string[] = []
    const session = new ReaderSession(
      async (b) => void sent.push(String.fromCharCode(...b)),
      (r) => got.push(r.ear_tag),
    )
    return { session, sent, got, reply: (text: string) => session.push(bytes(text)) }
  }

  it('sendet erst, wenn die vorige Antwort da ist', async () => {
    const { session, sent, reply } = open()
    const a = session.send('XGMEMINFO')
    const b = session.send('XGGROUPS')
    expect(sent).toEqual(['[XGMEMINFO]'])
    expect(session.busy).toBe(true)
    reply(fakeAnswer('XGMEMINFO'))
    expect(await a).toBe('448|1000000|113|10000|0|0')
    expect(sent).toEqual(['[XGMEMINFO]', '[XGGROUPS]'])
    reply(fakeAnswer('XGGROUPS'))
    expect(parsePoolList(await b)).toHaveLength(3)
    expect(session.busy).toBe(false)
  })
  it('Lesung während eines Befehls kommt sofort an', async () => {
    const { session, got, reply } = open()
    const a = session.send('XGGROUP', '3')
    const [head, tail] = [fakeAnswer('XGGROUP|3').slice(0, 40), fakeAnswer('XGGROUP|3').slice(40)]
    reply(head)
    session.push(liveFrame('000099990001'))
    expect(got).toEqual(['CH99990001'])
    reply(tail)
    expect(parsePoolRecords(await a)).toHaveLength(3)
  })
  it('Zeitlimit 5 s bzw. 30 s; ein Nachzügler gilt nicht als Antwort auf die nächste Gruppe', async () => {
    const { session, sent, reply } = open()
    const info = expect(session.send('XGMEMINFO')).rejects.toThrow('keine Antwort innert 5 s')
    await vi.advanceTimersByTimeAsync(5_000)
    await info
    const three = expect(session.send('XGGROUP', '3')).rejects.toThrow('keine Antwort innert 30 s')
    const five = session.send('XGGROUP', '5')
    await vi.advanceTimersByTimeAsync(29_999)
    expect(sent).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    await three
    reply(fakeAnswer('XGGROUP|3'))
    reply(fakeAnswer('XGGROUP|5'))
    expect(parsePoolRecords(await five)).toHaveLength(13)
  })
  it('[BEFEHLERROR] wirft, danach geht es weiter', async () => {
    const { session, reply } = open()
    const a = expect(session.send('XGGROUP', '99')).rejects.toThrow('Gruppe 99')
    reply('[XGGROUPERROR]')
    await a
    const b = session.send('XGMEMINFO')
    reply(fakeAnswer('XGMEMINFO'))
    await expect(b).resolves.toContain('448')
  })
  it('Trennung beendet Laufendes, Wartendes und Späteres', async () => {
    const { session } = open()
    const all = [session.send('XGMEMINFO'), session.send('XGGROUPS')].map((p) => expect(p).rejects.toThrow('weg'))
    session.fail(new Error('weg'))
    await Promise.all(all)
    await expect(session.send('XGMEMINFO')).rejects.toThrow('weg')
  })
  it('Fehler beim Schreiben', async () => {
    const session = new ReaderSession(async () => Promise.reject(new Error('Funkloch')), () => undefined)
    await expect(session.send('XGMEMINFO')).rejects.toThrow('Funkloch')
  })
})

describe('Abrufe wie reader_groups.py', () => {
  const asked: string[] = []
  const send: SendCommand = async (c, a) => {
    asked.push(a ? `${c}|${a}` : c)
    return answers(new ReaderStream().push(bytes(fakeAnswer(a ? `${c}|${a}` : c))))[0].text
  }
  it('neuste Lesungen', async () => {
    const r = await fetchRecent(send)
    expect(r.group).toEqual({ group_id: '5', name: 'Morgen', count: 13 })
    expect(r.tags).toHaveLength(12)
    expect(r.tags[0]).toEqual({ tag: 'CH000099990951', ear_tag: 'CH99990951' })
    expect(await fetchRecent(async () => '')).toEqual({ group: null, tags: [] })
  })
  it('ganze Gruppen in Gerätereihenfolge, leere ohne Abfrage, fehlende gemeldet', async () => {
    asked.length = 0
    const r = await fetchGroupTags(send, ['5', '99', '4', '3', '5'])
    expect(r.groups.map((g) => [g.group_id, g.tags.length])).toEqual([['3', 2], ['4', 0], ['5', 13]])
    expect(r.missing).toEqual(['99'])
    expect(asked).toEqual(['XGGROUPS', 'XGGROUP|3', 'XGGROUP|5'])
  })
  it('keine oder zu viele Gruppen', async () => {
    await expect(fetchGroupTags(send, [' '])).rejects.toThrow('Keine Gruppe gewählt')
    await expect(fetchGroupTags(send, range(1, 22).map(String))).rejects.toThrow('Höchstens 20')
  })
})

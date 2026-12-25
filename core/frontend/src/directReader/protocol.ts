// Protokoll des Ohrmarken-Lesegeräts APR600 im Browser: für die direkte Verbindung ohne Server (Bluetooth oder
// Hilfsprogramm). Gegenstück zu core/backend/fmis_core/agrident.py und reader_groups.py, dort steht auch die Herleitung.
// Reine Funktionen und Klassen ohne Browser-Schnittstellen; Bytes liefert connection.ts.
//
// Auf derselben Verbindung laufen zwei Dinge durcheinander:
// - Antworten auf Befehle: `[BEFEHL]Text[BEFEHLOK]` bzw. `[BEFEHLERROR]`; bei XGGROUP beginnt die Antwort mit dem Echo
//   der Anfrage `[XGGROUP|<Kennung>]`.
// - Live-Lesungen, unaufgefordert und auch mitten in einer Antwort: STX + 34 Zeichen + CRLF. Dazu das Werksformat
//   «Short ASCII 15»: eine Zeile mit 756 + 12 Ziffern, ohne STX.
//
// Anders als der Server trennt der Zerleger hier beides, darum muss der Live-Leser für einen Abruf nicht aus sein.

import { readerTagToEarTag } from '../earTag'
import type { DeviceGroup, FetchedGroup, FetchedTag } from '../readerGroups'

export const LIVE_READ_LEN = 34
/** «Neuste lesen»: so viele Lesungen vom Ende der letzten Gruppe (wie RECENT_MAX in reader_groups.py) */
export const RECENT_MAX = 12
/** so viele Gruppen auf einmal (wie GROUPS_MAX in reader_groups.py) */
export const GROUPS_MAX = 20
export const COMMAND_TIMEOUT_MS = 5_000
export const GROUP_TIMEOUT_MS = 30_000

// ---- Befehle ----

/** Feste Positivliste: nur lesende Befehle. Alles andere wird nie gesendet (das Gerät kennt auch löschende). */
const READ_ONLY = /^\[(?:XGMEMINFO|XGGROUPS|XGGROUP\|[0-9]{1,10})\]$/

export type ReadCommand = 'XGMEMINFO' | 'XGGROUPS' | 'XGGROUP'

/** Befehl fürs Gerät als Bytes; wirft bei allem, was nicht auf der Positivliste steht. */
export function encodeCommand(command: string, arg?: string): Uint8Array {
  const text = arg === undefined ? `[${command}]` : `[${command}|${arg}]`
  if (!READ_ONLY.test(text)) throw new Error('Dieser Befehl ans Lesegerät ist nicht erlaubt')
  return Uint8Array.from(text, (c) => c.charCodeAt(0))
}

// ---- Auswertung (gleich wie agrident.py) ----

/** 34 Zeichen einer Live-Lesung → «CH» + 12-stellige nationale Nummer; null bei falscher Länge. */
export function parseLiveRead(payload: string): string | null {
  return payload.length === LIVE_READ_LEN ? `CH${payload.slice(10, 22)}` : null
}

/** Ohrmarke aus einer Zeile des Speichers → «CH» + 12 Ziffern. Verstanden werden «CH» + 12 Ziffern, die ISO-Nummer mit
 * Ländercode 756 (am Gerät mit einer 0 davor) und die blosse 12-stellige Nummer. */
export function normalizePoolTag(token: string): string | null {
  const t = token.replace(/[\s.-]/g, '').toUpperCase()
  if (/^CH\d{12}$/.test(t)) return t
  const m = /^(?:0?756)?(\d{12})$/.exec(t)
  return m ? `CH${m[1]}` : null
}

const lines = (raw: string) =>
  raw
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter(Boolean)

/** `[a|b|c]` → ['a', 'b', 'c'] */
const fields = (line: string) =>
  line
    .replace(/^\[/, '')
    .replace(/\]$/, '')
    .split('|')
    .map((f) => f.trim())

const isNumber = (s: string | undefined): s is string => !!s && /^\d+$/.test(s)

/** Antwort von XGGROUPS: `[Index|Kennung|Name|Anzahl]` oder ohne Klammern `Kennung|Name|Anzahl`. Zeilen ohne Kennung
 * werden übergangen. */
export function parsePoolList(raw: string): DeviceGroup[] {
  const out: DeviceGroup[] = []
  for (const line of lines(raw)) {
    const f = line.startsWith('[') ? fields(line).slice(1) : fields(line)
    if (!isNumber(f[0])) continue
    out.push({ group_id: f[0], name: f[1] || null, count: isNumber(f[2]) ? Number(f[2]) : null })
  }
  return out
}

/** `18042026` + `003014` → «2026-04-18T00:30:14» (Uhr des Geräts, geht oft falsch), sonst null. */
export function parseDeviceTime(date: string, time: string): string | null {
  const d = /^(\d{2})(\d{2})(\d{4})$/.exec(date)
  const t = /^(\d{2})(\d{2})(\d{2})$/.exec(time)
  return d && t ? `${d[3]}-${d[2]}-${d[1]}T${t[1]}:${t[2]}:${t[3]}` : null
}

export interface PoolRecord {
  tag: string
  time: string | null
}

/** Antwort von XGGROUP → Lesungen in Gerätereihenfolge, auch Wiederholungen. Echo und Unverstandenes fallen weg. */
export function parsePoolRecords(raw: string): PoolRecord[] {
  const out: PoolRecord[] = []
  for (const line of lines(raw)) {
    const f = fields(line)
    if (!isNumber(f[0]) || f.length <= 5) continue
    let tag: string | null = null
    for (const x of f.slice(1)) if ((tag = normalizePoolTag(x))) break
    if (tag) out.push({ tag, time: parseDeviceTime(f[1], f[2]) })
  }
  return out
}

/** Letzte (= neueste) Gruppe mit mindestens einer Lesung. */
export function lastFilled(groups: readonly DeviceGroup[]): DeviceGroup | null {
  return [...groups].reverse().find((g) => g.count) ?? null
}

/** Ohrmarken einer Gruppe in Gerätereihenfolge, jede einmal (erste Lesung zählt). */
export function uniqueTags(raw: string): string[] {
  return [...new Set(parsePoolRecords(raw).map((r) => r.tag))]
}

/** Ohrmarken der letzten RECENT_MAX Lesungen, jede einmal. Hier zählt die letzte Lesung eines Tiers: Masken für ein
 * einzelnes Tier nehmen den letzten Eintrag, und der muss das zuletzt gelesene Tier sein. */
export function recentTags(raw: string): string[] {
  const newestFirst = parsePoolRecords(raw)
    .slice(-RECENT_MAX)
    .reverse()
    .map((r) => r.tag)
  return [...new Set(newestFirst)].reverse()
}

/** Lesung in derselben Form wie vom Server. */
export const tagEvent = (longTag: string): FetchedTag => ({ tag: longTag, ear_tag: readerTagToEarTag(longTag) })

// ---- Stromzerleger ----

export interface ReaderAnswer {
  command: ReadCommand
  /** Kennung aus dem Echo `[XGGROUP|<Kennung>]`, falls das Gerät eines schickt */
  arg: string | null
  ok: boolean
  /** Text zwischen Echo und Abschluss, ohne Zeilenenden aussen */
  text: string
}

export type StreamEvent = { read: string } | { answer: ReaderAnswer }

const STX = 0x02
const FRAME_LEN = 1 + LIVE_READ_LEN + 2
/** mehr Text ohne Abschluss kommt nie vor; schützt vor endlosem Rauschen */
const MAX_TEXT = 1_000_000

const OPENER = /\[(XGMEMINFO|XGGROUPS|XGGROUP)(?:\|([^\]\r\n]*))?\]/g
const CLOSER = /\[(XGMEMINFO|XGGROUPS|XGGROUP)(OK|ERROR)\]/
const SHORT_ASCII = /^756\d{12}$/

/** Kann das Byte an dieser Stelle (0 = STX) zu einer Live-Lesung gehören? Klammern und Striche stehen nur in Antworten. */
function fitsFrame(byte: number, at: number): boolean {
  if (at === FRAME_LEN - 2) return byte === 0x0d
  if (at === FRAME_LEN - 1) return byte === 0x0a
  return byte >= 0x20 && byte <= 0x7e && byte !== 0x5b && byte !== 0x5d && byte !== 0x7c
}

/** Trennt den Bytestrom in Live-Lesungen und Antworten, egal wie er zerstückelt ankommt. */
export class ReaderStream {
  /** angefangene Live-Lesung (beginnt mit STX) */
  private frame: number[] = []
  private text = ''
  /** schon verarbeitete Zeilen ausserhalb einer Antwort, falls eine Antwort ganz ohne Echo kommt */
  private loose = ''

  push(bytes: Uint8Array): StreamEvent[] {
    const out: StreamEvent[] = []
    let plain = ''
    const queue: number[] = []
    const take = (b: number) => {
      if (!this.frame.length) {
        if (b === STX) this.frame.push(b)
        // Latin-1 wie AgriLink: Umlaute in Gruppennamen, und jedes Byte bleibt ein Zeichen
        else plain += String.fromCharCode(b)
        return
      }
      if (!fitsFrame(b, this.frame.length)) {
        // doch keine Live-Lesung: nur das STX fällt weg, der Rest wird nochmals angeschaut
        const rest = [...this.frame.slice(1), b]
        this.frame = []
        queue.unshift(...rest)
        return
      }
      this.frame.push(b)
      if (this.frame.length === FRAME_LEN) {
        const tag = parseLiveRead(String.fromCharCode(...this.frame.slice(1, 1 + LIVE_READ_LEN)))
        this.frame = []
        this.addText(plain, out)
        plain = ''
        if (tag) out.push({ read: tag })
      }
    }
    for (const b of bytes) {
      take(b)
      while (queue.length) take(queue.shift()!)
    }
    this.addText(plain, out)
    return out
  }

  /** Vor dem Senden eines Befehls: was vorher lose hereinkam, gehört nicht zur Antwort. */
  forgetLoose(): void {
    this.loose = ''
  }

  private addText(plain: string, out: StreamEvent[]): void {
    if (!plain) return
    this.text += plain
    // Abschluss nur suchen, wenn einer dazugekommen sein kann (lange Antworten kommen in vielen Stücken)
    if (plain.includes(']')) {
      for (let m = CLOSER.exec(this.text); m; m = CLOSER.exec(this.text)) {
        const before = this.text.slice(0, m.index)
        this.text = this.text.slice(m.index + m[0].length)
        this.finish(before, m[1] as ReadCommand, m[2] === 'OK', out)
      }
    }
    this.takeOutsideLines(out)
    if (this.text.length > MAX_TEXT) this.text = ''
  }

  private finish(before: string, command: ReadCommand, ok: boolean, out: StreamEvent[]): void {
    const openers = [...before.matchAll(OPENER)]
    const outside = this.shortReads(openers.length ? before.slice(0, openers[0].index) : before, out)
    // letztes Echo dieses Befehls: davor kann der Rest einer abgerissenen Antwort stehen
    const own = openers.filter((o) => o[1] === command)
    const start = own[own.length - 1]
    const text = start ? before.slice(start.index + start[0].length) : openers.length ? '' : this.loose + outside
    this.loose = ''
    out.push({ answer: { command, arg: start?.[2] ?? null, ok, text: text.replace(/^[\r\n]+|[\r\n]+$/g, '') } })
  }

  /** Ganze Zeilen vor dem nächsten Echo: dort (und nur dort) kann eine Lesung im Format «Short ASCII 15» stehen. */
  private takeOutsideLines(out: StreamEvent[]): void {
    const opener = this.text.search(OPENER)
    const outsideEnd = opener < 0 ? this.text.length : opener
    const cut = this.text.lastIndexOf('\r\n', outsideEnd - 2)
    if (cut < 0 || cut + 2 > outsideEnd) return
    this.loose = (this.loose + this.shortReads(this.text.slice(0, cut + 2), out)).slice(-MAX_TEXT)
    this.text = this.text.slice(cut + 2)
  }

  /** Meldet Short-ASCII-Lesungen und gibt den übrigen Text zurück. */
  private shortReads(text: string, out: StreamEvent[]): string {
    const parts = text.split('\r\n')
    const tail = parts.pop() ?? ''
    const rest = parts.filter((line) => {
      if (!SHORT_ASCII.test(line)) return true
      out.push({ read: `CH${line.slice(3)}` })
      return false
    })
    return rest.map((l) => `${l}\r\n`).join('') + tail
  }
}

// ---- Befehle nacheinander ----

interface Job {
  command: ReadCommand
  arg?: string
  timeoutMs: number
  resolve: (text: string) => void
  reject: (e: Error) => void
}

export type SendCommand = (command: ReadCommand, arg?: string) => Promise<string>

/** Eine Sitzung mit dem Gerät über einen beliebigen Byteweg: Befehle nacheinander, Lesungen sofort an `onRead`. */
export class ReaderSession {
  private stream = new ReaderStream()
  private waiting: Job[] = []
  private active: Job | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private broken: Error | null = null
  /** Zähler empfangener Bytes: ein Lebenszeichen, auch wenn eine Antwort ausbleibt */
  received = 0

  constructor(
    private readonly write: (bytes: Uint8Array) => Promise<void>,
    private readonly onRead: (read: FetchedTag) => void,
  ) {}

  /** ein Befehl läuft oder wartet */
  get busy(): boolean {
    return !!this.active || this.waiting.length > 0
  }

  push(bytes: Uint8Array): void {
    if (this.broken) return
    this.received += bytes.length
    for (const e of this.stream.push(bytes)) {
      if ('read' in e) this.onRead(tagEvent(e.read))
      else this.answer(e.answer)
    }
  }

  /** Lesenden Befehl senden; gibt den Text der Antwort. Wirft bei [BEFEHLERROR], Zeitüberschreitung und Trennung. */
  readonly send: SendCommand = (command, arg) =>
    new Promise((resolve, reject) => {
      if (this.broken) return reject(this.broken)
      encodeCommand(command, arg) // unerlaubtes gleich abweisen, nicht erst wenn es an der Reihe ist
      this.waiting.push({ command, arg, timeoutMs: command === 'XGGROUP' ? GROUP_TIMEOUT_MS : COMMAND_TIMEOUT_MS, resolve, reject })
      this.next()
    })

  /** Verbindung ist weg: alles Laufende und Wartende mit dem Grund beenden. */
  fail(reason: Error): void {
    if (this.broken) return
    this.broken = reason
    const jobs = [...(this.active ? [this.active] : []), ...this.waiting]
    this.waiting = []
    this.done()
    for (const j of jobs) j.reject(reason)
  }

  private done(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.active = null
  }

  private next(): void {
    if (this.active || this.broken) return
    const job = this.waiting.shift()
    if (!job) return
    this.active = job
    const end = (error: Error) => {
      if (this.active !== job) return
      this.done()
      job.reject(error)
      this.next()
    }
    this.timer = setTimeout(() => end(new Error(`Lesegerät: keine Antwort innert ${job.timeoutMs / 1000} s`)), job.timeoutMs)
    this.stream.forgetLoose()
    this.write(encodeCommand(job.command, job.arg)).catch((e: unknown) => end(e instanceof Error ? e : new Error(String(e))))
  }

  private answer(a: ReaderAnswer): void {
    const job = this.active
    // Nachzügler eines Befehls, dessen Zeit abgelaufen war, nie als Antwort auf einen anderen nehmen
    if (!job || a.command !== job.command || (a.arg !== null && a.arg !== (job.arg ?? null))) return
    this.done()
    if (a.ok) job.resolve(a.text)
    else job.reject(new Error(job.command === 'XGGROUP' ? `Das Lesegerät gibt Gruppe ${job.arg} nicht heraus` : 'Das Lesegerät meldet einen Fehler'))
    this.next()
  }
}

// ---- Abrufe (gleiche Rückgaben wie die Server-Aufrufe in readerGroups.ts) ----

/** Gruppen in Gerätereihenfolge (die letzte ist die neueste), auch leere. */
export async function fetchGroupList(send: SendCommand): Promise<DeviceGroup[]> {
  return parsePoolList(await send('XGGROUPS'))
}

/** Die letzten RECENT_MAX Lesungen der letzten Gruppe mit Inhalt. */
export async function fetchRecent(send: SendCommand): Promise<{ group: DeviceGroup | null; tags: FetchedTag[] }> {
  const group = lastFilled(await fetchGroupList(send))
  if (!group) return { group: null, tags: [] }
  return { group, tags: recentTags(await send('XGGROUP', group.group_id)).map(tagEvent) }
}

/** Gewählte Gruppen ganz, in Gerätereihenfolge; `missing`: Kennungen, die es am Gerät nicht mehr gibt. */
export async function fetchGroupTags(send: SendCommand, groupIds: readonly string[]): Promise<{ groups: FetchedGroup[]; missing: string[] }> {
  const wanted = [...new Set(groupIds.map((g) => g.trim()).filter(Boolean))]
  if (!wanted.length) throw new Error('Keine Gruppe gewählt')
  if (wanted.length > GROUPS_MAX) throw new Error(`Höchstens ${GROUPS_MAX} Gruppen auf einmal`)
  const groups: FetchedGroup[] = []
  for (const g of await fetchGroupList(send)) {
    if (!wanted.includes(g.group_id)) continue
    // leere Gruppe nicht abfragen; unbekannte Anzahl schon
    const raw = g.count === 0 ? '' : await send('XGGROUP', g.group_id)
    groups.push({ group_id: g.group_id, name: g.name, tags: uniqueTags(raw).map(tagEvent) })
  }
  return { groups, missing: wanted.filter((id) => !groups.some((g) => g.group_id === id)) }
}

// Falsches APR600 für die Tests der direkten Verbindung, Antworten wie tools/apr600_fake.py. Alle Nummern erfunden.

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))

/** Live-Lesung: STX + 34 Zeichen + CRLF, Zeichen 10–22 = nationale Nummer (12 Ziffern) */
export const liveFrame = (national: string) => ascii(`\x02${('0'.repeat(10) + national).padEnd(34, '0')}\r\n`)

export const FAKE_GROUPS: { id: string; name: string; tags: string[] }[] = [
  { id: '3', name: 'Abend', tags: ['0756000099990901', '0756120999909010', '0756000099990901'] },
  { id: '4', name: 'Leer', tags: [] },
  { id: '5', name: 'Morgen', tags: Array.from({ length: 13 }, (_, i) => `07560000999909${50 + i}`) },
]

export function fakeAnswer(command: string): string {
  const [cmd, arg] = command.split('|')
  if (cmd === 'XGMEMINFO') return '[XGMEMINFO]448|1000000|113|10000|0|0[XGMEMINFOOK]'
  if (cmd === 'XGGROUPS') return `[XGGROUPS]\r\n${FAKE_GROUPS.map((g, i) => `[${i}|${g.id}|${g.name}|${g.tags.length}]`).join('\r\n')}\r\n[XGGROUPSOK]`
  const group = FAKE_GROUPS.find((g) => g.id === arg)
  if (cmd === 'XGGROUP' && group) return `[XGGROUP|${arg}]\r\n${group.tags.map((t, i) => `[${i}|01122026|0800${String(i).padStart(2, '0')}|0|0|FDX|${t}||]\r\n`).join('')}[XGGROUPOK]`
  return `[${cmd}ERROR]`
}

/** Gerät am anderen Ende eines Bytewegs: `receive` nimmt Befehle, `emit` schickt Bytes zurück. */
export class FakeDevice {
  commands: string[] = []
  /** antwortet nicht mehr (Verbindung steht scheinbar noch) */
  silent = false
  emit: (bytes: Uint8Array) => void = () => undefined

  receive(bytes: Uint8Array): void {
    const command = String.fromCharCode(...bytes).slice(1, -1)
    this.commands.push(command)
    if (!this.silent) queueMicrotask(() => this.emit(ascii(fakeAnswer(command))))
  }
  read(national: string): void {
    this.emit(liveFrame(national))
  }
}

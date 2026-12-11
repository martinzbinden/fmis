import { describe, expect, it } from 'vitest'
import { speicherHuelle } from './speicher'

function echterSpeicher() {
  const m = new Map<string, string>()
  const aufrufe: string[] = []
  const s = {
    get length() {
      return m.size
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => (aufrufe.push(`get ${k}`), m.get(k) ?? null),
    setItem: (k: string, v: string) => (aufrufe.push(`set ${k}`), void m.set(k, v)),
    removeItem: (k: string) => (aufrufe.push(`del ${k}`), void m.delete(k)),
    clear: () => (aufrufe.push('clear'), m.clear()),
  } as unknown as Storage
  return { s, m, aufrufe }
}

describe('Speicher-Hülle', () => {
  it('normal: reicht alles an den echten Speicher weiter', () => {
    const e = echterSpeicher()
    const h = speicherHuelle(() => e.s, false)
    h.setItem('a', '1')
    expect(h.getItem('a')).toBe('1')
    expect(e.m.get('a')).toBe('1')
    expect(h.length).toBe(1)
    expect(h.key(0)).toBe('a')
    h.removeItem('a')
    expect(e.m.size).toBe(0)
  })
  it('normal: holt den echten Speicher erst beim Aufruf (kein Zugriff beim Erzeugen)', () => {
    let geholt = 0
    const h = speicherHuelle(() => (geholt++, echterSpeicher().s), false)
    expect(geholt).toBe(0)
    h.getItem('x')
    expect(geholt).toBe(1)
  })
  it('Demo: liest und schreibt nur im Arbeitsspeicher, der echte Speicher wird nie berührt', () => {
    let geholt = 0
    const e = echterSpeicher()
    e.m.set('journal_season_year', '2019')
    const h = speicherHuelle(() => (geholt++, e.s), true, { journal_season_year: '2026' })
    expect(h.getItem('journal_season_year')).toBe('2026') // Vorbelegung, nicht der Wert des echten Tabs
    h.setItem('journal_season_year', '2024')
    h.setItem('journal_gesperrt', 'abc')
    h.removeItem('journal_season_year')
    expect(h.getItem('journal_season_year')).toBeNull()
    expect(h.getItem('journal_gesperrt')).toBe('abc')
    expect(h.length).toBe(1)
    expect(h.key(0)).toBe('journal_gesperrt')
    h.clear()
    expect(h.length).toBe(0)
    expect(geholt).toBe(0)
    expect(e.aufrufe).toEqual([])
    expect(e.m.get('journal_season_year')).toBe('2019')
  })
  it('Demo: zwei Hüllen teilen nichts', () => {
    const a = speicherHuelle(() => echterSpeicher().s, true)
    const b = speicherHuelle(() => echterSpeicher().s, true)
    a.setItem('k', 'v')
    expect(b.getItem('k')).toBeNull()
  })
})

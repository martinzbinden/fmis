import { describe, expect, it } from 'vitest'
import { mcpUrl, setupLines, shortDateTime } from './kiZugang'

describe('KI-Zugang', () => {
  it('Adresse der Schnittstelle', () => {
    expect(mcpUrl('https://fmis.example.test')).toBe('https://fmis.example.test/mcp')
    expect(mcpUrl('https://fmis.example.test/')).toBe('https://fmis.example.test/mcp')
  })

  it('Zeilen für Claude Code und Gemini CLI', () => {
    const key = 'fmis_ki_TEST'
    const l = setupLines('https://fmis.example.test', key)
    expect(l.claude).toBe('claude mcp add --transport http fmis https://fmis.example.test/mcp --header "Authorization: Bearer fmis_ki_TEST"')
    expect(l.geminiCommand).toBe('gemini mcp add --transport http --header "Authorization: Bearer fmis_ki_TEST" fmis https://fmis.example.test/mcp')
    expect(JSON.parse(l.geminiSettings)).toEqual({
      mcpServers: { fmis: { httpUrl: 'https://fmis.example.test/mcp', headers: { Authorization: `Bearer ${key}` } } },
    })
  })

  it('Datum kurz', () => {
    expect(shortDateTime(null)).toBe('–')
    expect(shortDateTime('kaputt')).toBe('–')
    expect(shortDateTime('2026-12-19T13:05:00Z')).toMatch(/19\.12\.2026/)
  })
})
